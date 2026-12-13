import {
  RepertoireGraph,
  START_CANONICAL_FEN,
  applyMove,
  isPlayerTurn,
  type BoardArrow,
  type CanonicalFen,
  type RepertoireMoveEdge,
  type Side,
} from '@overture/core';
import {
  ArrowUpDown,
  ArrowUpRight,
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  Compass,
  Copy,
  Cpu,
  FileText,
  Play,
  Plus,
  Save,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SettingsTab } from '../components/SettingsModal';
import { HyperionBadge } from '../components/HyperionBadge';
import { Chessboard } from '../components/board/Chessboard';
import { EvalBar, formatEvalScore } from '../components/board/EvalBar';
import { ApiError, api } from '../lib/api';
import { playMoveSound, playNavTickSound } from '../lib/sound';
import { REPERTOIRE_STARTERS, importStarterRepertoire } from '../lib/starters';
import type {
  BoardOverlayArrow,
  BoardPreset,
  ChapterItem,
  EffectiveEntitlement,
  HealthResponse,
  HyperionAnalysisResponse,
  LichessExplorerResponse,
  PieceStyle,
  RepertoireDetailResponse,
  RepertoireSummary,
} from '../lib/types';

interface StudioViewProps {
  repertoires: RepertoireSummary[];
  activeRepertoireId: string | null;
  pendingChapterJump?: { repertoireId: string; chapterId: string; nonce: number } | null;
  onConsumeChapterJump?: () => void;
  onSelectRepertoire: (id: string | null) => void;
  onWorkspaceChanged: () => Promise<void>;
  sandboxMode: boolean;
  boardPreset: BoardPreset;
  pieceStyle: PieceStyle;
  entitlement: EffectiveEntitlement | null;
  health: HealthResponse | null;
  onStartDrill: (opts: { repertoireId?: string; chapterId?: string }) => void;
  onOpenSettings: (tab?: SettingsTab) => void;
  onRequestAuth: () => void;
  onToast: (message: string, tone?: 'brass' | 'sage' | 'crimson') => void;
}

interface NextDepthStep {
  targetDepth: number;
  tier: 'free' | 'pro' | 'ultra';
  requiresUpgrade: boolean;
  costsCredit: boolean;
}

const PRO_DEPTH_STEPS = [22, 26, 30, 35, 40] as const;
const ULTRA_DEPTH_STEPS = [44, 48] as const;

function getInitialTargetDepth(entitlement: EffectiveEntitlement | null): number {
  return entitlement?.isPro ? 22 : 20;
}

function getNextDepthStep(
  analysis: HyperionAnalysisResponse,
  entitlement: EffectiveEntitlement | null
): NextDepthStep | null {
  const basisDepth = analysis.cappedByTime
    ? Math.max(analysis.depth, analysis.requestedDepth ?? analysis.depth)
    : analysis.depth;

  if (!entitlement?.isPro) {
    if (basisDepth < 20) {
      return { targetDepth: 20, tier: 'free', requiresUpgrade: false, costsCredit: false };
    }
    const nextPro = PRO_DEPTH_STEPS.find(d => d > basisDepth);
    if (nextPro) {
      const hasCredit = (entitlement?.creditsBalance ?? 0) >= 1;
      return {
        targetDepth: nextPro,
        tier: 'pro',
        requiresUpgrade: !hasCredit,
        costsCredit: hasCredit,
      };
    }
    return null;
  }

  const nextPro = PRO_DEPTH_STEPS.find(d => d > basisDepth);
  if (nextPro) {
    return { targetDepth: nextPro, tier: 'pro', requiresUpgrade: false, costsCredit: false };
  }

  const nextUltra = ULTRA_DEPTH_STEPS.find(d => d > basisDepth);
  if (nextUltra) {
    const needsCredit = !entitlement.isLifetime;
    return {
      targetDepth: nextUltra,
      tier: 'ultra',
      requiresUpgrade: needsCredit && entitlement.creditsBalance < 1,
      costsCredit: needsCredit,
    };
  }

  return null;
}

function formatStepButtonLabel(step: NextDepthStep): string {
  if (step.tier === 'pro' && step.requiresUpgrade) {
    return `+ d${step.targetDepth} · Pro`;
  }
  if (step.tier === 'ultra' && step.requiresUpgrade) {
    return `+ d${step.targetDepth} · Credits`;
  }
  if (step.costsCredit) {
    return `+ d${step.targetDepth} · 1 cr`;
  }
  return `+ d${step.targetDepth}`;
}

interface HistoryNode {
  fen: CanonicalFen;
  san?: string;
  uci?: string;
  from?: string;
  to?: string;
}

const SYMBOL_OPTIONS = [
  { code: 1, label: '!' },
  { code: 2, label: '?' },
  { code: 3, label: '!!' },
  { code: 5, label: '!?' },
  { code: 6, label: '?!' },
] as const;

export function StudioView({
  repertoires,
  activeRepertoireId,
  pendingChapterJump,
  onConsumeChapterJump,
  onSelectRepertoire,
  onWorkspaceChanged,
  sandboxMode,
  boardPreset,
  pieceStyle,
  entitlement,
  health,
  onStartDrill,
  onOpenSettings,
  onRequestAuth,
  onToast,
}: StudioViewProps) {
  const [detail, setDetail] = useState<RepertoireDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const initialSide =
    repertoires.find(r => r.id === activeRepertoireId)?.side ?? 'white';
  const [selectedSide, setSelectedSide] = useState<Side>(initialSide);
  const [orientation, setOrientation] = useState<Side>(initialSide);
  const [autoSave, setAutoSave] = useState(false);
  const [showSavedArrows, setShowSavedArrows] = useState<boolean>(() => {
    try {
      return localStorage.getItem('overture_saved_arrows_v1') !== 'off';
    } catch {
      return true;
    }
  });
  const [activeTab, setActiveTab] = useState<'explorer' | 'hyperion' | 'notes'>('explorer');

  const [history, setHistory] = useState<HistoryNode[]>([{ fen: START_CANONICAL_FEN }]);
  const [cursor, setCursor] = useState(0);

  // Annotation editing for active edge
  const [commentDraft, setCommentDraft] = useState('');
  const [savingAnnotation, setSavingAnnotation] = useState(false);
  const [savingLine, setSavingLine] = useState(false);

  // Chapter creation inline
  const [chapterInputOpen, setChapterInputOpen] = useState(false);
  const [chapterTitle, setChapterTitle] = useState('');

  // Hyperion state
  const [analysis, setAnalysis] = useState<HyperionAnalysisResponse | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [streamingDepth, setStreamingDepth] = useState<number | null>(null);
  const [targetAnalysisDepth, setTargetAnalysisDepth] = useState<number | null>(null);
  const [showEngineArrow, setShowEngineArrow] = useState(true);
  const analysisAbortRef = useRef<AbortController | null>(null);

  // Lichess explorer state
  const [lichessSource, setLichessSource] = useState<'masters' | 'lichess'>('masters');
  const [lichessData, setLichessData] = useState<LichessExplorerResponse | null>(null);
  const [loadingLichess, setLoadingLichess] = useState(false);

  const skipNextResetRef = useRef<string | null>(null);
  const savingLockRef = useRef(false);

  const sideRepertoires = useMemo(
    () => repertoires.filter(r => r.side === selectedSide),
    [repertoires, selectedSide]
  );

  const sideStarters = useMemo(
    () => REPERTOIRE_STARTERS.filter(s => s.id !== 'empty' && s.side === selectedSide),
    [selectedSide]
  );

  useEffect(() => {
    try {
      localStorage.setItem('overture_saved_arrows_v1', showSavedArrows ? 'on' : 'off');
    } catch {
      // ignore storage errors
    }
  }, [showSavedArrows]);

  const jumpToChapter = useCallback(
    (ch: ChapterItem, repStartFen?: CanonicalFen, quiet = false) => {
      const rootFen = repStartFen ?? detail?.repertoire.startFen ?? START_CANONICAL_FEN;
      const trail: HistoryNode[] = [{ fen: rootFen }];
      let current = rootFen;
      for (const uci of ch.entryMovesUci) {
        const played = applyMove(current, uci);
        if (!played) break;
        trail.push({
          fen: played.toFen,
          san: played.san,
          uci: played.uci,
          from: played.uci.slice(0, 2),
          to: played.uci.slice(2, 4),
        });
        current = played.toFen;
      }
      if (trail.length === 1 && ch.entryFen !== rootFen) {
        setHistory([{ fen: ch.entryFen }]);
        setCursor(0);
      } else {
        setHistory(trail);
        setCursor(trail.length - 1);
      }
      if (!quiet) {
        playNavTickSound();
      }
    },
    [detail?.repertoire.startFen]
  );

  const loadRepertoire = useCallback(
    async (id: string, preserveCursor = false) => {
      setLoading(true);
      try {
        const data = await api.getRepertoire(id);
        setDetail(data);
        if (!preserveCursor) {
          setSelectedSide(data.repertoire.side);
          setOrientation(data.repertoire.side);
          setHistory([{ fen: data.repertoire.startFen }]);
          setCursor(0);
        }
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Failed to load repertoire.', 'crimson');
      } finally {
        setLoading(false);
      }
    },
    [onToast]
  );

  useEffect(() => {
    if (sandboxMode || !detail || !pendingChapterJump) return;
    if (detail.repertoire.id !== pendingChapterJump.repertoireId) return;
    const ch = detail.chapters.find(c => c.id === pendingChapterJump.chapterId);
    if (ch) {
      jumpToChapter(ch, detail.repertoire.startFen, true);
    }
    onConsumeChapterJump?.();
  }, [sandboxMode, detail, pendingChapterJump, jumpToChapter, onConsumeChapterJump]);

  useEffect(() => {
    if (sandboxMode || !activeRepertoireId) {
      setDetail(null);
      return;
    }

    if (activeRepertoireId === skipNextResetRef.current) {
      skipNextResetRef.current = null;
      void loadRepertoire(activeRepertoireId, true);
      return;
    }

    void loadRepertoire(activeRepertoireId, false);
  }, [activeRepertoireId, sandboxMode, loadRepertoire]);

  const graph = useMemo(() => {
    if (!detail) return null;
    return new RepertoireGraph({
      id: detail.repertoire.id,
      name: detail.repertoire.name,
      side: detail.repertoire.side,
      startFen: detail.repertoire.startFen,
      moves: detail.moves,
      chapters: detail.chapters,
    });
  }, [detail]);

  const cardByEdge = useMemo(() => {
    const map = new Map<string, RepertoireDetailResponse['cards'][number]>();
    for (const card of detail?.cards ?? []) {
      map.set(`${card.fromFen}|${card.targetUci}`, card);
    }
    return map;
  }, [detail]);

  const currentNode = history[cursor] ?? history[0] ?? { fen: START_CANONICAL_FEN };
  const currentFen = currentNode.fen;
  const previousNode = cursor > 0 ? history[cursor - 1] ?? null : null;

  const activeEdge: RepertoireMoveEdge | undefined = useMemo(() => {
    if (!graph || !previousNode || !currentNode.uci) return undefined;
    return graph.getEdge(previousNode.fen, currentNode.uci);
  }, [graph, previousNode, currentNode.uci]);

  useEffect(() => {
    setCommentDraft(activeEdge?.comment ?? '');
  }, [activeEdge?.id, activeEdge?.comment]);

  const outgoingMoves = useMemo(() => {
    if (!graph) return [];
    return graph.getOutgoingMoves(currentFen);
  }, [graph, currentFen]);

  const outgoingMoveUcis = useMemo(
    () => new Set(outgoingMoves.map(m => m.uci)),
    [outgoingMoves]
  );

  const hasUnsavedInCurrentLine = useMemo(() => {
    if (sandboxMode || cursor === 0) return false;
    for (let i = 1; i <= cursor; i++) {
      const prev = history[i - 1];
      const curr = history[i];
      if (!prev || !curr?.uci) continue;
      if (!graph || !graph.getEdge(prev.fen, curr.uci)) {
        return true;
      }
    }
    return false;
  }, [sandboxMode, cursor, history, graph]);

  // Cancel active search and clear stale Hyperion result when position changes
  useEffect(() => {
    analysisAbortRef.current?.abort();
    analysisAbortRef.current = null;
    setAnalyzing(false);
    setStreamingDepth(null);
    setTargetAnalysisDepth(null);
    setAnalysis(prev => (prev?.canonicalFen === currentFen ? prev : null));
  }, [currentFen]);

  useEffect(() => {
    return () => {
      analysisAbortRef.current?.abort();
    };
  }, []);

  // Always fetch Lichess Explorer for the current board position
  useEffect(() => {
    let cancelled = false;
    setLoadingLichess(true);
    const timer = setTimeout(() => {
      void api
        .getLichessExplorer({ fen: currentFen, source: lichessSource })
        .then(res => {
          if (!cancelled) setLichessData(res);
        })
        .catch(() => {
          if (!cancelled) setLichessData(null);
        })
        .finally(() => {
          if (!cancelled) setLoadingLichess(false);
        });
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [currentFen, lichessSource]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setCursor(c => {
          const next = Math.max(0, c - 1);
          if (next !== c) playNavTickSound();
          return next;
        });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setCursor(c => {
          const next = Math.min(history.length - 1, c + 1);
          if (next !== c) playNavTickSound();
          return next;
        });
      } else if (e.key === 'Home') {
        e.preventDefault();
        setCursor(c => {
          if (c !== 0) playNavTickSound();
          return 0;
        });
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setOrientation(o => (o === 'white' ? 'black' : 'white'));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [history.length]);

  const ensureRepertoireForSide = useCallback(
    async (side: Side): Promise<{ id: string; name: string; existingMoves: RepertoireMoveEdge[] }> => {
      if (detail && detail.repertoire.side === side) {
        return {
          id: detail.repertoire.id,
          name: detail.repertoire.name,
          existingMoves: detail.moves,
        };
      }

      const existing = repertoires.find(r => r.side === side);
      if (existing) {
        const fetched = await api.getRepertoire(existing.id);
        skipNextResetRef.current = existing.id;
        onSelectRepertoire(existing.id);
        return {
          id: existing.id,
          name: existing.name,
          existingMoves: fetched.moves,
        };
      }

      const defaultName = side === 'white' ? 'White Repertoire' : 'Black Repertoire';
      const created = await api.createRepertoire({ name: defaultName, side });
      skipNextResetRef.current = created.repertoire.id;
      onSelectRepertoire(created.repertoire.id);
      return {
        id: created.repertoire.id,
        name: created.repertoire.name,
        existingMoves: [],
      };
    },
    [detail, repertoires, onSelectRepertoire]
  );

  const saveHistoryPath = useCallback(
    async (targetHistory: HistoryNode[], targetCursor: number, quiet = false) => {
      if (sandboxMode) {
        onRequestAuth();
        return;
      }
      if (targetCursor <= 0 || savingLockRef.current) return;

      savingLockRef.current = true;
      setSavingLine(true);
      try {
        const ensured = await ensureRepertoireForSide(selectedSide);
        const existingKeys = new Set(ensured.existingMoves.map(m => `${m.fromFen}|${m.uci}`));
        const outgoingCount = new Map<string, number>();
        for (const m of ensured.existingMoves) {
          outgoingCount.set(m.fromFen, (outgoingCount.get(m.fromFen) ?? 0) + 1);
        }

        let added = 0;
        for (let i = 1; i <= targetCursor; i++) {
          const prev = targetHistory[i - 1];
          const curr = targetHistory[i];
          if (!prev || !curr?.uci) continue;
          const key = `${prev.fen}|${curr.uci}`;
          if (!existingKeys.has(key)) {
            const priority = outgoingCount.get(prev.fen) ?? 0;
            await api.addMove(ensured.id, {
              fromFen: prev.fen,
              move: curr.uci,
              priority,
            });
            existingKeys.add(key);
            outgoingCount.set(prev.fen, priority + 1);
            added++;
          }
        }

        await loadRepertoire(ensured.id, true);
        await onWorkspaceChanged();

        if (!quiet) {
          if (added === 1) {
            const lastSan = targetHistory[targetCursor]?.san ?? 'move';
            onToast(`Added ${lastSan} to ${ensured.name}.`, 'sage');
          } else if (added > 1) {
            onToast(`Saved ${added} moves to ${ensured.name}.`, 'sage');
          } else {
            onToast('Already in your repertoire.', 'brass');
          }
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 402) {
          onToast(err.message, 'brass');
          onOpenSettings('billing');
        } else {
          onToast(err instanceof Error ? err.message : 'Failed to save move.', 'crimson');
        }
      } finally {
        savingLockRef.current = false;
        setSavingLine(false);
      }
    },
    [
      sandboxMode,
      onRequestAuth,
      ensureRepertoireForSide,
      selectedSide,
      loadRepertoire,
      onWorkspaceChanged,
      onToast,
      onOpenSettings,
    ]
  );

  const playMoveInput = useCallback(
    async (
      moveInput: string | { from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' },
      forceSave = false
    ) => {
      const played = applyMove(currentFen, moveInput);
      if (!played) return;

      const nextNode: HistoryNode = {
        fen: played.toFen,
        san: played.san,
        uci: played.uci,
        from: played.uci.slice(0, 2),
        to: played.uci.slice(2, 4),
      };

      const nextHistory = [...history.slice(0, cursor + 1), nextNode];
      const nextCursor = cursor + 1;
      playMoveSound(played.san);
      setHistory(nextHistory);
      setCursor(nextCursor);

      if (!sandboxMode && (autoSave || forceSave)) {
        await saveHistoryPath(nextHistory, nextCursor, autoSave && !forceSave);
      }
    },
    [currentFen, history, cursor, sandboxMode, autoSave, saveHistoryPath]
  );

  const handleSwitchSide = (side: Side) => {
    setSelectedSide(side);
    setOrientation(side);
    setHistory([{ fen: START_CANONICAL_FEN }]);
    setCursor(0);
    setAnalysis(null);

    if (sandboxMode) return;

    const match = repertoires.find(r => r.side === side);
    onSelectRepertoire(match?.id ?? null);
    if (!match) {
      setDetail(null);
    }
  };

  const handleQuickLoadStarter = async (starterId: string) => {
    if (sandboxMode) {
      onRequestAuth();
      return;
    }
    setLoading(true);
    try {
      const result = await importStarterRepertoire(starterId, repertoires, detail?.repertoire.id);
      if (!result) return;
      const fresh = await api.getRepertoire(result.repertoireId);
      setDetail(fresh);
      setSelectedSide(result.side);
      setOrientation(result.side);
      skipNextResetRef.current = result.repertoireId;
      onSelectRepertoire(result.repertoireId);
      if (result.chapterId) {
        const ch = fresh.chapters.find(c => c.id === result.chapterId);
        if (ch) jumpToChapter(ch, fresh.repertoire.startFen, true);
      } else {
        setHistory([{ fen: fresh.repertoire.startFen }]);
        setCursor(0);
      }
      await onWorkspaceChanged();
      onToast(`Loaded ${result.label}.`, 'sage');
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        onToast(err.message, 'brass');
        onOpenSettings('billing');
      } else {
        onToast(err instanceof Error ? err.message : 'Failed to load opening.', 'crimson');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCopyFen = async () => {
    try {
      await navigator.clipboard.writeText(currentFen);
      onToast('Position FEN copied.', 'sage');
    } catch {
      onToast('Could not copy to clipboard.', 'crimson');
    }
  };

  const handleSaveComment = async () => {
    if (!detail || !activeEdge) return;
    setSavingAnnotation(true);
    try {
      await api.updateMove(detail.repertoire.id, activeEdge.id, {
        comment: commentDraft.trim() || null,
      });
      await loadRepertoire(detail.repertoire.id, true);
      onToast('Note saved.', 'sage');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save note.', 'crimson');
    } finally {
      setSavingAnnotation(false);
    }
  };

  const handleToggleSymbol = async (code: number) => {
    if (!detail || !activeEdge) return;
    const current = activeEdge.nags ?? [];
    const next = current.includes(code) ? current.filter(n => n !== code) : [...current, code];
    try {
      await api.updateMove(detail.repertoire.id, activeEdge.id, { nags: next });
      await loadRepertoire(detail.repertoire.id, true);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update symbol.', 'crimson');
    }
  };

  const handleToggleArrow = async (arrow: { from: string; to: string }) => {
    if (!detail || !activeEdge) return;
    const existing = activeEdge.arrows ?? [];
    const has = existing.some(a => a.from === arrow.from && a.to === arrow.to);
    const next: BoardArrow[] = has
      ? existing.filter(a => !(a.from === arrow.from && a.to === arrow.to))
      : [...existing, { from: arrow.from, to: arrow.to, color: 'brass' }];
    try {
      await api.updateMove(detail.repertoire.id, activeEdge.id, { arrows: next });
      await loadRepertoire(detail.repertoire.id, true);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save arrow.', 'crimson');
    }
  };

  const handleDeleteEdge = async (edgeId: string) => {
    if (!detail) return;
    try {
      await api.deleteMove(detail.repertoire.id, edgeId);
      await loadRepertoire(detail.repertoire.id, true);
      await onWorkspaceChanged();
      onToast('Move removed.', 'brass');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed.', 'crimson');
    }
  };

  const handleCreateChapter = async () => {
    if (!detail || !chapterTitle.trim()) return;
    try {
      const entryMovesUci = history
        .slice(1, cursor + 1)
        .map(node => node.uci)
        .filter((u): u is string => Boolean(u));
      await api.createChapter(detail.repertoire.id, {
        name: chapterTitle.trim(),
        entryFen: currentFen,
        entryPly: cursor,
        entryMovesUci,
      });
      setChapterTitle('');
      setChapterInputOpen(false);
      await loadRepertoire(detail.repertoire.id, true);
      await onWorkspaceChanged();
      onToast('Bookmark saved.', 'sage');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create bookmark.', 'crimson');
    }
  };

  const handleDeleteChapter = async (chapterId: string) => {
    if (!detail) return;
    try {
      await api.deleteChapter(detail.repertoire.id, chapterId);
      await loadRepertoire(detail.repertoire.id, true);
      await onWorkspaceChanged();
      onToast('Bookmark removed.', 'brass');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove bookmark.', 'crimson');
    }
  };

  const handleFindGap = () => {
    if (!detail || !graph) return;
    const visited = new Set<string>([detail.repertoire.startFen]);
    const queue: Array<{ fen: CanonicalFen; path: HistoryNode[] }> = [
      { fen: detail.repertoire.startFen, path: [{ fen: detail.repertoire.startFen }] },
    ];

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) break;
      const outgoing = graph.getOutgoingMoves(current.fen);

      if (
        current.path.length > 1 &&
        isPlayerTurn(current.fen, detail.repertoire.side) &&
        outgoing.length === 0
      ) {
        setHistory(current.path);
        setCursor(current.path.length - 1);
        setActiveTab('explorer');
        const moveNum = Math.ceil((current.path.length - 1) / 2);
        onToast(`Gap at move ${moveNum} — pick your ${detail.repertoire.side} reply.`, 'brass');
        return;
      }

      for (const edge of outgoing) {
        if (visited.has(edge.toFen)) continue;
        visited.add(edge.toFen);
        queue.push({
          fen: edge.toFen,
          path: [
            ...current.path,
            {
              fen: edge.toFen,
              san: edge.san,
              uci: edge.uci,
              from: edge.uci.slice(0, 2),
              to: edge.uci.slice(2, 4),
            },
          ],
        });
      }
    }

    onToast('No open gaps found in your saved lines.', 'sage');
  };

  const stopHyperion = useCallback(() => {
    analysisAbortRef.current?.abort();
    analysisAbortRef.current = null;
    setAnalyzing(false);
    setStreamingDepth(null);
    setTargetAnalysisDepth(null);
  }, []);

  const runHyperion = async (targetDepth: number) => {
    if (sandboxMode) {
      onToast('Sign in to run Hyperion analysis.', 'brass');
      onRequestAuth();
      return;
    }
    analysisAbortRef.current?.abort();
    const ac = new AbortController();
    analysisAbortRef.current = ac;

    setAnalyzing(true);
    setStreamingDepth(0);
    setTargetAnalysisDepth(targetDepth);

    try {
      const res = await api.streamHyperionAnalysis({
        fen: currentFen,
        depth: targetDepth,
        multipv: entitlement?.isPro ? 3 : 1,
        signal: ac.signal,
        onProgress: partial => {
          setStreamingDepth(partial.depth);
          setAnalysis(prev =>
            prev && prev.canonicalFen === partial.canonicalFen && prev.depth > partial.depth
              ? prev
              : partial
          );
        },
      });
      setAnalysis(res);
      if (res.creditConsumed || !entitlement?.isPro) {
        void onWorkspaceChanged();
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (err instanceof ApiError && err.status === 402) {
        onToast(err.message, 'brass');
        onOpenSettings('billing');
      } else {
        onToast(err instanceof Error ? err.message : 'Hyperion analysis failed.', 'crimson');
      }
    } finally {
      if (analysisAbortRef.current === ac) {
        analysisAbortRef.current = null;
      }
      setAnalyzing(false);
      setStreamingDepth(null);
      setTargetAnalysisDepth(null);
    }
  };

  const handleNextStepClick = (step: NextDepthStep) => {
    if (step.requiresUpgrade) {
      onToast(
        step.tier === 'ultra'
          ? 'Ultra-deep analysis above depth 40 uses Analysis Credits (€0.99 for 50).'
          : 'Depth above 20 requires Overture Pro or Analysis Credits.',
        'brass'
      );
      onOpenSettings('billing');
      return;
    }
    void runHyperion(step.targetDepth);
  };

  const isSavedPlayerTurn = useMemo(
    () => isPlayerTurn(currentFen, selectedSide),
    [currentFen, selectedSide]
  );

  const boardArrows: BoardOverlayArrow[] = useMemo(() => {
    const out: BoardOverlayArrow[] = [];
    const seen = new Set<string>();
    for (const arrow of activeEdge?.arrows ?? []) {
      out.push(arrow);
      seen.add(`${arrow.from}-${arrow.to}`);
    }
    if (showSavedArrows) {
      outgoingMoves.slice(0, 4).forEach((edge, idx) => {
        const from = edge.uci.slice(0, 2);
        const to = edge.uci.slice(2, 4);
        const key = `${from}-${to}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push({
          from,
          to,
          color: isSavedPlayerTurn ? (idx === 0 ? 'brass' : 'brass-muted') : 'sage',
        });
      });
    }
    if (showEngineArrow && analysis?.bestMoveUci) {
      out.push({
        from: analysis.bestMoveUci.slice(0, 2),
        to: analysis.bestMoveUci.slice(2, 4),
        color: 'engine',
      });
    }
    return out;
  }, [activeEdge?.arrows, showSavedArrows, outgoingMoves, isSavedPlayerTurn, showEngineArrow, analysis?.bestMoveUci]);

  const primaryEvalLine = analysis?.lines[0] ?? null;
  const nextDepthStep = analysis ? getNextDepthStep(analysis, entitlement) : null;

  return (
    <div className="studio-layout">
      <div className="board-column">
        <div className="board-stage">
          <EvalBar line={primaryEvalLine} orientation={orientation} />
          <Chessboard
            fen={currentFen}
            orientation={orientation}
            preset={boardPreset}
            pieceStyle={pieceStyle}
            lastMove={
              currentNode.from && currentNode.to
                ? { from: currentNode.from, to: currentNode.to }
                : null
            }
            arrows={boardArrows}
            onMove={m => void playMoveInput(m, false)}
            onToggleArrow={!sandboxMode && activeEdge ? a => void handleToggleArrow(a) : undefined}
          />
        </div>

        {/* Always-Visible Saved Moves Dock directly beneath the board */}
        {!sandboxMode && (
          <div className="saved-moves-dock">
            <div className="saved-moves-dock-left">
              <span
                className={`dock-status-label ${isSavedPlayerTurn ? 'brass' : 'sage'}`}
                title={isSavedPlayerTurn ? 'Saved replies for your side' : 'Covered opponent responses'}
              >
                <span className="dock-dot" aria-hidden="true" />
                {isSavedPlayerTurn ? 'Your move' : 'Covered'}
              </span>

              <div className="saved-moves-strip">
                {outgoingMoves.length > 0 ? (
                  outgoingMoves.map((edge, idx) => (
                    <button
                      key={edge.id}
                      type="button"
                      className={`saved-move-chip ${idx === 0 ? 'main' : ''} ${
                        isSavedPlayerTurn ? 'brass' : 'sage'
                      }`}
                      onClick={() => void playMoveInput(edge.uci, false)}
                    >
                      {idx === 0 && <span className="chip-star">★</span>}
                      <span className="tabular">{edge.san}</span>
                    </button>
                  ))
                ) : (
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {cursor === 0 ? 'Play first move' : 'End of line'}
                  </span>
                )}
              </div>
            </div>

            <div className="saved-moves-dock-actions">
              {hasUnsavedInCurrentLine && !autoSave && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary btn-pill"
                  disabled={savingLine}
                  onClick={() => void saveHistoryPath(history, cursor)}
                >
                  <Plus size={12} />
                  {savingLine ? 'Saving…' : 'Save'}
                </button>
              )}
              <button
                type="button"
                className={`btn btn-sm btn-pill ${showSavedArrows ? 'btn-primary' : ''}`}
                title="Toggle saved move arrows on the board"
                onClick={() => setShowSavedArrows(v => !v)}
              >
                <ArrowUpRight size={13} />
                Arrows
              </button>
            </div>
          </div>
        )}

        <div className="board-transport">
          <div className="transport-group">
            <button
              type="button"
              className="icon-btn"
              title="Start position (Home)"
              disabled={cursor === 0}
              onClick={() => {
                setCursor(0);
                playNavTickSound();
              }}
            >
              <ChevronsLeft size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Back (←)"
              disabled={cursor === 0}
              onClick={() => {
                setCursor(c => Math.max(0, c - 1));
                playNavTickSound();
              }}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Forward (→)"
              disabled={cursor >= history.length - 1}
              onClick={() => {
                setCursor(c => Math.min(history.length - 1, c + 1));
                playNavTickSound();
              }}
            >
              <ChevronRight size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Flip board (F)"
              onClick={() => setOrientation(o => (o === 'white' ? 'black' : 'white'))}
            >
              <ArrowUpDown size={15} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Copy position FEN"
              onClick={() => void handleCopyFen()}
            >
              <Copy size={14} />
            </button>
          </div>

          {!sandboxMode ? (
            <div className="transport-group" style={{ gap: 6 }}>
              {hasUnsavedInCurrentLine && !autoSave && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary btn-pill"
                  disabled={savingLine}
                  onClick={() => void saveHistoryPath(history, cursor)}
                >
                  <Plus size={13} />
                  {savingLine
                    ? 'Saving…'
                    : `Save to ${selectedSide === 'white' ? 'White' : 'Black'}`}
                </button>
              )}
              <button
                type="button"
                className={`btn btn-sm btn-pill ${autoSave ? 'btn-primary' : ''}`}
                title="Automatically add played moves to your repertoire"
                onClick={() => setAutoSave(v => !v)}
              >
                {autoSave ? 'Auto-save ON' : 'Auto-save OFF'}
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-sm btn-pill btn-primary" onClick={onRequestAuth}>
              Sign In to Save
            </button>
          )}
        </div>
      </div>

      <div className="study-rail">
        <div className="study-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div className="side-toggle" role="group" aria-label="Repertoire side">
              <button
                type="button"
                className={`side-toggle-btn ${selectedSide === 'white' ? 'active' : ''}`}
                onClick={() => handleSwitchSide('white')}
              >
                <span aria-hidden="true">♔</span>
                White
              </button>
              <button
                type="button"
                className={`side-toggle-btn ${selectedSide === 'black' ? 'active' : ''}`}
                onClick={() => handleSwitchSide('black')}
              >
                <span aria-hidden="true">♚</span>
                Black
              </button>
            </div>

            {!sandboxMode && detail && detail.chapters.length > 0 && (
              <select
                className="select select-compact"
                aria-label="Jump to saved opening"
                value=""
                onChange={e => {
                  const id = e.target.value;
                  if (id === '__start__') {
                    setHistory([{ fen: detail.repertoire.startFen }]);
                    setCursor(0);
                    playNavTickSound();
                    return;
                  }
                  const ch = detail.chapters.find(c => c.id === id);
                  if (ch) jumpToChapter(ch, detail.repertoire.startFen);
                }}
              >
                <option value="" disabled>
                  Openings ({detail.chapters.length})
                </option>
                <option value="__start__">Starting Position</option>
                {detail.chapters.map(ch => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {!sandboxMode && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() =>
                onStartDrill(detail ? { repertoireId: detail.repertoire.id } : {})
              }
            >
              <Play size={13} />
              Practice
            </button>
          )}
        </div>

        <div className="study-trail">
          <div className="opening-title-row">
            {lichessData?.data.opening ? (
              <span className="opening-name-label">
                {lichessData.data.opening.eco} · {lichessData.data.opening.name}
              </span>
            ) : (
              <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
                {cursor === 0 ? 'Starting Position' : `Move ${Math.ceil(cursor / 2)}`}
              </span>
            )}
          </div>

          <div className="breadcrumb-line">
            <button
              type="button"
              className={`crumb-btn ${cursor === 0 ? 'active' : ''}`}
              onClick={() => {
                setCursor(0);
                playNavTickSound();
              }}
            >
              Start
            </button>
            {history.slice(1).map((node, idx) => {
              const stepIdx = idx + 1;
              return (
                <button
                  key={`${node.fen}-${stepIdx}`}
                  type="button"
                  className={`crumb-btn ${cursor === stepIdx ? 'active' : ''}`}
                  onClick={() => {
                    setCursor(stepIdx);
                    playNavTickSound();
                  }}
                >
                  {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ` : ''}
                  {node.san}
                </button>
              );
            })}
          </div>
        </div>

        {/* Slim 1-line Lichess-style Hyperion bar */}
        <div className="hyperion-strip">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
            {analyzing && <span className="live-pulse-dot" aria-hidden="true" />}
            {primaryEvalLine ? (
              <>
                <span className="badge badge-brass tabular">
                  {formatEvalScore(primaryEvalLine)}
                </span>
                <span className="tabular" style={{ fontSize: 11, color: 'var(--text-secondary)', flexShrink: 0 }}>
                  {analyzing && targetAnalysisDepth
                    ? `d${streamingDepth || analysis?.depth || '…'}/${targetAnalysisDepth}`
                    : `d${analysis?.depth}`}
                </span>
                <button
                  type="button"
                  className="hyperion-pv-btn tabular"
                  title="Play top Hyperion move"
                  onClick={() => {
                    const first = primaryEvalLine.pvUci[0];
                    if (first) void playMoveInput(first, false);
                  }}
                >
                  {primaryEvalLine.pvSan.slice(0, 4).join(' ')}
                </button>
              </>
            ) : analyzing ? (
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Hyperion thinking{targetAnalysisDepth ? ` to d${targetAnalysisDepth}` : ''}…
              </span>
            ) : (
              <HyperionBadge version={health?.hyperion.version ?? 'Hyperion'} compact />
            )}
          </div>

          <div style={{ display: 'inline-flex', gap: 6, flexShrink: 0 }}>
            {analyzing ? (
              <button type="button" className="btn btn-sm" onClick={stopHyperion}>
                <Square size={11} />
                Stop
              </button>
            ) : !analysis ? (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => void runHyperion(getInitialTargetDepth(entitlement))}
              >
                Analyze
              </button>
            ) : nextDepthStep ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => handleNextStepClick(nextDepthStep)}
              >
                {formatStepButtonLabel(nextDepthStep)}
              </button>
            ) : (
              <span className="badge badge-sage tabular">Max d{analysis.depth}</span>
            )}
          </div>
        </div>

        <div className="segmented-tabs">
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'explorer' ? 'active' : ''}`}
            onClick={() => setActiveTab('explorer')}
          >
            <Compass size={14} />
            Explorer
          </button>
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'hyperion' ? 'active' : ''}`}
            onClick={() => setActiveTab('hyperion')}
          >
            <Cpu size={14} />
            Engine
          </button>
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'notes' ? 'active' : ''}`}
            onClick={() => setActiveTab('notes')}
          >
            <FileText size={14} />
            Notes
          </button>
        </div>

        <div className="study-body">
          {activeTab === 'explorer' && (
            <>
              {!sandboxMode && (
                <div>
                  <div className="explorer-section-header">
                    <span>
                      Your Moves ({outgoingMoves.length})
                    </span>
                    <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      {detail && detail.moves.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Jump to an opponent line missing your reply"
                          onClick={handleFindGap}
                        >
                          <Search size={12} />
                          Find Gap
                        </button>
                      )}
                      {hasUnsavedInCurrentLine && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={savingLine}
                          onClick={() => void saveHistoryPath(history, cursor)}
                        >
                          <Plus size={12} />
                          Save line
                        </button>
                      )}
                    </div>
                  </div>

                  {loading && !detail ? (
                    <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
                      Loading your moves…
                    </div>
                  ) : outgoingMoves.length > 0 ? (
                    <div className="move-list">
                      {outgoingMoves.map((edge, idx) => {
                        const card = cardByEdge.get(`${edge.fromFen}|${edge.uci}`);
                        const statusLabel =
                          card && card.state === 'review' && card.stability >= 7
                            ? 'Mastered'
                            : card && card.reps > 0
                              ? 'Practicing'
                              : null;

                        return (
                          <div key={edge.id} className="move-row">
                            <button
                              type="button"
                              className="move-row-main"
                              onClick={() => void playMoveInput(edge.uci, false)}
                            >
                              <span className="tabular" style={{ fontWeight: 600, minWidth: 46 }}>
                                {edge.san}
                              </span>
                              {idx === 0 && <span className="badge badge-brass">Main</span>}
                              {statusLabel && (
                                <span
                                  className={`badge ${
                                    statusLabel === 'Mastered' ? 'badge-sage' : ''
                                  }`}
                                >
                                  {statusLabel}
                                </span>
                              )}
                              {edge.comment && (
                                <span
                                  style={{
                                    fontSize: 12,
                                    color: 'var(--text-secondary)',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    maxWidth: 180,
                                  }}
                                >
                                  {edge.comment}
                                </span>
                              )}
                            </button>

                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              title="Remove move"
                              onClick={() => void handleDeleteEdge(edge.id)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : !detail || detail.moves.length === 0 ? (
                    <div className="starter-empty-strip">
                      <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                        Play moves on the board, click <strong style={{ color: 'var(--text-primary)' }}>+</strong> below, or load a starter:
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {sideStarters.map(st => (
                          <button
                            key={st.id}
                            type="button"
                            className="btn btn-sm btn-pill"
                            onClick={() => void handleQuickLoadStarter(st.id)}
                          >
                            <Plus size={12} />
                            {st.label.replace(/\s*\((White|Black)\)$/, '')}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      End of your saved line — play on the board or click + below.
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="explorer-section-header">
                  <span>Opening Explorer</span>
                  <div style={{ display: 'inline-flex', gap: 6 }}>
                    <button
                      type="button"
                      className={`btn btn-sm btn-pill ${lichessSource === 'masters' ? 'btn-primary' : ''}`}
                      onClick={() => setLichessSource('masters')}
                    >
                      Masters
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm btn-pill ${lichessSource === 'lichess' ? 'btn-primary' : ''}`}
                      onClick={() => setLichessSource('lichess')}
                    >
                      Club
                    </button>
                  </div>
                </div>

                {loadingLichess && !lichessData ? (
                  <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
                    Loading explorer moves…
                  </div>
                ) : !lichessData || lichessData.data.moves.length === 0 ? (
                  <div
                    style={{
                      padding: 14,
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--surface-secondary)',
                      color: 'var(--text-secondary)',
                      fontSize: 13,
                    }}
                  >
                    No recorded games from this position.
                  </div>
                ) : (
                  <div className="move-list">
                    {lichessData.data.moves.slice(0, 10).map(move => {
                      const total = move.white + move.draws + move.black;
                      const wPct = total ? (move.white / total) * 100 : 0;
                      const dPct = total ? (move.draws / total) * 100 : 0;
                      const bPct = total ? (move.black / total) * 100 : 0;
                      const inRep = !sandboxMode && outgoingMoveUcis.has(move.uci);

                      return (
                        <div key={move.uci} className="move-row">
                          <button
                            type="button"
                            className="move-row-main"
                            onClick={() => void playMoveInput(move.uci, false)}
                          >
                            <span
                              className="tabular"
                              style={{ fontWeight: 600, minWidth: 46, textAlign: 'left' }}
                            >
                              {move.san}
                            </span>
                            <span
                              className="tabular"
                              style={{ fontSize: 12, color: 'var(--text-secondary)', flex: 1 }}
                            >
                              {total.toLocaleString()}
                            </span>
                            <div style={{ width: 96, flexShrink: 0 }}>
                              <div className="wdl-strip">
                                <div className="wdl-w" style={{ width: `${wPct}%` }} />
                                <div className="wdl-d" style={{ width: `${dPct}%` }} />
                                <div className="wdl-l" style={{ width: `${bPct}%` }} />
                              </div>
                            </div>
                          </button>

                          {!sandboxMode &&
                            (inRep ? (
                              <span
                                className="explorer-in-rep"
                                title="Saved in your repertoire"
                                aria-label="In repertoire"
                              >
                                <Check size={14} />
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="explorer-add-btn"
                                title={`Add ${move.san} to repertoire`}
                                disabled={savingLine}
                                onClick={() => void playMoveInput(move.uci, true)}
                              >
                                <Plus size={14} />
                              </button>
                            ))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {activeTab === 'hyperion' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 8,
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12,
                    color: 'var(--text-secondary)',
                  }}
                >
                  <HyperionBadge version={health?.hyperion.version ?? 'Hyperion'} />
                  {entitlement && !entitlement.isPro && (
                    <span>
                      Free depth 20 ({entitlement.quickAnalysesRemainingToday ?? 0} left) ·{' '}
                      {entitlement.creditsBalance} credits
                    </span>
                  )}
                </div>

                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12,
                    color: 'var(--text-secondary)',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={showEngineArrow}
                    onChange={e => setShowEngineArrow(e.target.checked)}
                  />
                  Show arrow
                </label>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {analyzing ? (
                  <>
                    <button type="button" className="btn btn-sm" onClick={stopHyperion}>
                      <Square size={12} />
                      Stop
                    </button>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12,
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <span className="live-pulse-dot" />
                      Searching depth {streamingDepth || '…'}
                      {targetAnalysisDepth ? ` / ${targetAnalysisDepth}` : ''}
                    </span>
                  </>
                ) : !analysis ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void runHyperion(getInitialTargetDepth(entitlement))}
                  >
                    Analyze (Depth {getInitialTargetDepth(entitlement)})
                  </button>
                ) : nextDepthStep ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => handleNextStepClick(nextDepthStep)}
                  >
                    {nextDepthStep.tier === 'pro' && nextDepthStep.requiresUpgrade
                      ? `Go Deeper · Depth ${nextDepthStep.targetDepth} (Pro)`
                      : nextDepthStep.tier === 'ultra' && nextDepthStep.requiresUpgrade
                        ? `Ultra-Deep · Depth ${nextDepthStep.targetDepth} (Get Credits)`
                        : nextDepthStep.costsCredit
                          ? `Go Deeper · Depth ${nextDepthStep.targetDepth} (1 credit)`
                          : `+ Go Deeper · Depth ${nextDepthStep.targetDepth}`}
                  </button>
                ) : (
                  <span className="badge badge-sage tabular">
                    Maximum Depth Reached ({analysis.depth})
                  </span>
                )}
              </div>

              {analysis ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <span className="badge badge-brass tabular">Depth {analysis.depth}</span>
                    <span className={`badge ${analysis.cached ? 'badge-sage' : ''}`}>
                      {analysis.cached ? 'Cached' : 'Live'}
                    </span>
                    {analysis.wdlWhite && (
                      <span className="badge tabular">
                        W {(analysis.wdlWhite.win / 10).toFixed(0)}% · D{' '}
                        {(analysis.wdlWhite.draw / 10).toFixed(0)}% · B{' '}
                        {(analysis.wdlWhite.loss / 10).toFixed(0)}%
                      </span>
                    )}
                  </div>

                  {analysis.wdlWhite && (
                    <div className="wdl-strip" aria-label="Win Draw Loss bar">
                      <div className="wdl-w" style={{ width: `${analysis.wdlWhite.win / 10}%` }} />
                      <div className="wdl-d" style={{ width: `${analysis.wdlWhite.draw / 10}%` }} />
                      <div className="wdl-l" style={{ width: `${analysis.wdlWhite.loss / 10}%` }} />
                    </div>
                  )}

                  <div className="move-list">
                    {analysis.lines.map(line => {
                      const firstUci = line.pvUci[0];
                      const firstSan = line.pvSan[0];
                      const inRep = Boolean(!sandboxMode && firstUci && outgoingMoveUcis.has(firstUci));

                      return (
                        <div key={line.multipv} className="move-row">
                          <button
                            type="button"
                            className="move-row-main"
                            onClick={() => {
                              if (firstUci) void playMoveInput(firstUci, false);
                            }}
                          >
                            <span
                              className="badge badge-brass tabular"
                              style={{ minWidth: 52, justifyContent: 'center' }}
                            >
                              {formatEvalScore(line)}
                            </span>
                            <span className="tabular" style={{ fontSize: 13 }}>
                              {line.pvSan.slice(0, 8).join(' ')}
                            </span>
                          </button>

                          {!sandboxMode &&
                            firstUci &&
                            (inRep ? (
                              <span
                                className="explorer-in-rep"
                                title="Saved in your repertoire"
                                aria-label="In repertoire"
                              >
                                <Check size={14} />
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="explorer-add-btn"
                                title={firstSan ? `Add ${firstSan} to repertoire` : 'Add to repertoire'}
                                disabled={savingLine}
                                onClick={() => void playMoveInput(firstUci, true)}
                              >
                                <Plus size={14} />
                              </button>
                            ))}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    padding: 14,
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--surface-secondary)',
                    color: 'var(--text-secondary)',
                    fontSize: 13,
                  }}
                >
                  Click Analyze to evaluate this position with Hyperion, then step deeper on demand.
                </div>
              )}
            </div>
          )}

          {activeTab === 'notes' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {sandboxMode ? (
                <div
                  style={{
                    padding: 14,
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--surface-secondary)',
                    color: 'var(--text-secondary)',
                    fontSize: 13,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <span>Sign in to bookmark positions and save notes.</span>
                  <button type="button" className="btn btn-sm btn-primary" onClick={onRequestAuth}>
                    Sign In
                  </button>
                </div>
              ) : (
                <>
                  {detail && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      {detail.chapters.map(ch => (
                        <span
                          key={ch.id}
                          className={`chapter-pill-group ${ch.entryFen === currentFen ? 'active' : ''}`}
                        >
                          <button
                            type="button"
                            className="chapter-pill-main"
                            onClick={() => jumpToChapter(ch)}
                          >
                            {ch.name}
                          </button>
                          <button
                            type="button"
                            className="chapter-delete-btn"
                            title={`Remove bookmark ${ch.name}`}
                            aria-label={`Remove bookmark ${ch.name}`}
                            onClick={() => void handleDeleteChapter(ch.id)}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                      <button
                        type="button"
                        className="btn btn-sm btn-pill"
                        onClick={() => setChapterInputOpen(o => !o)}
                      >
                        <BookmarkPlus size={13} />
                        Bookmark Position
                      </button>
                    </div>
                  )}

                  {chapterInputOpen && detail && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        className="input"
                        placeholder="Bookmark title (e.g. Tabiya 6.Be3)"
                        value={chapterTitle}
                        onChange={e => setChapterTitle(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleCreateChapter()}
                      >
                        <Plus size={14} />
                        Save
                      </button>
                    </div>
                  )}

                  {activeEdge ? (
                    <div
                      style={{
                        borderTop: '1px solid var(--border-hairline)',
                        paddingTop: 14,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span className="field-label">
                          Note for <strong className="tabular">{activeEdge.san}</strong> · right-drag board for arrows
                        </span>
                        <div style={{ display: 'flex', gap: 4 }}>
                          {SYMBOL_OPTIONS.map(sym => {
                            const active = activeEdge.nags?.includes(sym.code);
                            return (
                              <button
                                key={sym.code}
                                type="button"
                                className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                                onClick={() => void handleToggleSymbol(sym.code)}
                              >
                                {sym.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <textarea
                        className="textarea"
                        rows={4}
                        placeholder="Add strategic ideas, plans, or reminders for this move…"
                        value={commentDraft}
                        onChange={e => setCommentDraft(e.target.value)}
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={savingAnnotation}
                          onClick={() => void handleSaveComment()}
                        >
                          <Save size={13} />
                          {savingAnnotation ? 'Saving…' : 'Save Note'}
                        </button>
                      </div>
                    </div>
                  ) : cursor > 0 ? (
                    <div
                      style={{
                        padding: 14,
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--surface-secondary)',
                        color: 'var(--text-secondary)',
                        fontSize: 13,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                      }}
                    >
                      <span>Save this move to attach notes, symbols, or board arrows.</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={savingLine}
                        onClick={() => void saveHistoryPath(history, cursor)}
                      >
                        <Plus size={13} />
                        Save Move
                      </button>
                    </div>
                  ) : (
                    <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                      Play and save a move to add notes, symbols, or board arrows.
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
