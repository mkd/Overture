import {
  RepertoireGraph,
  START_CANONICAL_FEN,
  applyMove,
  toCanonicalFen,
  type BoardArrow,
  type CanonicalFen,
  type RepertoireMoveEdge,
  type Side,
} from '@overture/core';
import {
  ArrowUpDown,
  BookmarkPlus,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  Cpu,
  Globe,
  GitBranch,
  Play,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Chessboard } from '../components/board/Chessboard';
import { EvalBar, formatEvalScore } from '../components/board/EvalBar';
import { HyperionBadge } from '../components/HyperionBadge';
import { ApiError, api } from '../lib/api';
import type {
  BoardOverlayArrow,
  BoardPreset,
  EffectiveEntitlement,
  HealthResponse,
  HyperionAnalysisResponse,
  LichessExplorerResponse,
  RepertoireDetailResponse,
} from '../lib/types';

interface StudioViewProps {
  repertoireId: string | null;
  sandboxMode: boolean;
  boardPreset: BoardPreset;
  entitlement: EffectiveEntitlement | null;
  health: HealthResponse | null;
  onStartDrill: (opts: { repertoireId: string; chapterId?: string }) => void;
  onOpenSettings: () => void;
  onRequestAuth: () => void;
  onToast: (message: string, tone?: 'brass' | 'sage' | 'crimson') => void;
}

interface HistoryNode {
  fen: CanonicalFen;
  san?: string;
  uci?: string;
  from?: string;
  to?: string;
}

const NAG_OPTIONS = [
  { code: 1, label: '!' },
  { code: 2, label: '?' },
  { code: 3, label: '!!' },
  { code: 5, label: '!?' },
  { code: 6, label: '?!' },
] as const;

export function StudioView({
  repertoireId,
  sandboxMode,
  boardPreset,
  entitlement,
  health,
  onStartDrill,
  onOpenSettings,
  onRequestAuth,
  onToast,
}: StudioViewProps) {
  const [detail, setDetail] = useState<RepertoireDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [orientation, setOrientation] = useState<Side>('white');
  const [recordMode, setRecordMode] = useState(true);
  const [activeTab, setActiveTab] = useState<'dag' | 'hyperion' | 'lichess'>(
    sandboxMode ? 'lichess' : 'dag'
  );

  const [history, setHistory] = useState<HistoryNode[]>([{ fen: START_CANONICAL_FEN }]);
  const [cursor, setCursor] = useState(0);

  // Annotation editing for active edge
  const [commentDraft, setCommentDraft] = useState('');
  const [savingAnnotation, setSavingAnnotation] = useState(false);

  // Chapter creation inline
  const [chapterInputOpen, setChapterInputOpen] = useState(false);
  const [chapterTitle, setChapterTitle] = useState('');

  // Hyperion state
  const [analysis, setAnalysis] = useState<HyperionAnalysisResponse | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [showEngineArrow, setShowEngineArrow] = useState(true);

  // Lichess explorer state
  const [lichessSource, setLichessSource] = useState<'masters' | 'lichess'>('masters');
  const [lichessData, setLichessData] = useState<LichessExplorerResponse | null>(null);
  const [loadingLichess, setLoadingLichess] = useState(false);

  const loadRepertoire = useCallback(async (id: string, preserveCursor = false) => {
    setLoading(true);
    try {
      const data = await api.getRepertoire(id);
      setDetail(data);
      if (!preserveCursor) {
        setOrientation(data.repertoire.side);
        setHistory([{ fen: data.repertoire.startFen }]);
        setCursor(0);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load repertoire.', 'crimson');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    if (sandboxMode || !repertoireId) {
      setDetail(null);
      setHistory([{ fen: START_CANONICAL_FEN }]);
      setCursor(0);
      setActiveTab('lichess');
      return;
    }
    void loadRepertoire(repertoireId, false);
  }, [repertoireId, sandboxMode, loadRepertoire]);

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

  const transpositionParents = useMemo(() => {
    if (!graph) return [];
    return graph.getTranspositionParents(currentFen);
  }, [graph, currentFen]);

  // Clear stale Hyperion result when position changes
  useEffect(() => {
    setAnalysis(prev => (prev?.canonicalFen === currentFen ? prev : null));
  }, [currentFen]);

  // Fetch Lichess Explorer when tab is open
  useEffect(() => {
    if (activeTab !== 'lichess') return;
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
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeTab, currentFen, lichessSource]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setCursor(c => Math.max(0, c - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setCursor(c => Math.min(history.length - 1, c + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setCursor(0);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setOrientation(o => (o === 'white' ? 'black' : 'white'));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [history.length]);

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

      setHistory(prev => {
        const sliced = prev.slice(0, cursor + 1);
        return [...sliced, nextNode];
      });
      setCursor(cursor + 1);

      if (!sandboxMode && detail && (recordMode || forceSave)) {
        const alreadySaved = graph?.getEdge(played.fromFen, played.uci);
        if (!alreadySaved) {
          try {
            await api.addMove(detail.repertoire.id, {
              fromFen: played.fromFen,
              move: played.uci,
              priority: graph ? graph.getOutgoingMoves(played.fromFen).length : 0,
            });
            await loadRepertoire(detail.repertoire.id, true);
          } catch (err) {
            if (err instanceof ApiError && err.status === 402) {
              onToast(err.message, 'brass');
              onOpenSettings();
            } else {
              onToast(err instanceof Error ? err.message : 'Failed to save move.', 'crimson');
            }
          }
        }
      }
    },
    [
      currentFen,
      cursor,
      sandboxMode,
      detail,
      recordMode,
      graph,
      loadRepertoire,
      onToast,
      onOpenSettings,
    ]
  );

  const handleSaveCurrentLine = async () => {
    if (sandboxMode || !detail || !graph || history.length <= 1) return;
    let added = 0;
    try {
      for (let i = 1; i <= cursor; i++) {
        const prev = history[i - 1];
        const curr = history[i];
        if (!prev || !curr?.uci) continue;
        if (!graph.getEdge(prev.fen, curr.uci)) {
          await api.addMove(detail.repertoire.id, {
            fromFen: prev.fen,
            move: curr.uci,
          });
          added++;
        }
      }
      if (added > 0) {
        await loadRepertoire(detail.repertoire.id, true);
        onToast(`Saved ${added} move(s) to repertoire.`, 'sage');
      } else {
        onToast('All moves in this line are already saved.', 'brass');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save line.', 'crimson');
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

  const handleToggleNag = async (code: number) => {
    if (!detail || !activeEdge) return;
    const current = activeEdge.nags ?? [];
    const next = current.includes(code) ? current.filter(n => n !== code) : [...current, code];
    try {
      await api.updateMove(detail.repertoire.id, activeEdge.id, { nags: next });
      await loadRepertoire(detail.repertoire.id, true);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update NAG.', 'crimson');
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
      onToast('Move removed from repertoire.', 'brass');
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
      onToast('Chapter bookmarked.', 'sage');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create chapter.', 'crimson');
    }
  };

  const runHyperion = async (mode: 'quick' | 'deep') => {
    if (sandboxMode) {
      onToast('Sign in to run server-side Hyperion analysis.', 'brass');
      onRequestAuth();
      return;
    }
    setAnalyzing(true);
    try {
      const res = await api.analyzeHyperion({
        fen: currentFen,
        mode,
        depth: mode === 'quick' ? 16 : 22,
        multipv: mode === 'quick' ? 1 : 3,
      });
      setAnalysis(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        onToast(err.message, 'brass');
        onOpenSettings();
      } else {
        onToast(err instanceof Error ? err.message : 'Hyperion analysis failed.', 'crimson');
      }
    } finally {
      setAnalyzing(false);
    }
  };

  const boardArrows: BoardOverlayArrow[] = useMemo(() => {
    const out: BoardOverlayArrow[] = [];
    for (const arrow of activeEdge?.arrows ?? []) {
      out.push(arrow);
    }
    // Highlight outgoing repertoire candidate moves delicately in sage/brass when on DAG tab
    if (activeTab === 'dag') {
      outgoingMoves.slice(0, 2).forEach((edge, idx) => {
        out.push({
          from: edge.uci.slice(0, 2),
          to: edge.uci.slice(2, 4),
          color: idx === 0 ? 'sage' : 'brass',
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
  }, [activeEdge?.arrows, activeTab, outgoingMoves, showEngineArrow, analysis?.bestMoveUci]);

  const primaryEvalLine = analysis?.lines[0] ?? null;

  return (
    <div className="studio-layout">
      <div className="board-column">
        <div className="board-stage">
          <EvalBar line={primaryEvalLine} orientation={orientation} />
          <Chessboard
            fen={currentFen}
            orientation={orientation}
            preset={boardPreset}
            lastMove={
              currentNode.from && currentNode.to
                ? { from: currentNode.from, to: currentNode.to }
                : null
            }
            arrows={boardArrows}
            onMove={m => void playMoveInput(m)}
            onToggleArrow={!sandboxMode && activeEdge ? a => void handleToggleArrow(a) : undefined}
          />
        </div>

        <div className="board-transport">
          <div className="transport-group">
            <button
              type="button"
              className="icon-btn"
              title="Start position (Home)"
              disabled={cursor === 0}
              onClick={() => setCursor(0)}
            >
              <ChevronsLeft size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Back (←)"
              disabled={cursor === 0}
              onClick={() => setCursor(c => Math.max(0, c - 1))}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Forward (→)"
              disabled={cursor >= history.length - 1}
              onClick={() => setCursor(c => Math.min(history.length - 1, c + 1))}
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
          </div>

          {!sandboxMode && detail ? (
            <div className="transport-group">
              <button
                type="button"
                className={`btn btn-sm btn-pill ${recordMode ? 'btn-primary' : ''}`}
                onClick={() => setRecordMode(r => !r)}
              >
                {recordMode ? 'Recording Moves' : 'Explore Only'}
              </button>
              {!recordMode && cursor > 0 && (
                <button
                  type="button"
                  className="btn btn-sm btn-pill"
                  onClick={() => void handleSaveCurrentLine()}
                >
                  <Save size={13} />
                  Save Line
                </button>
              )}
            </div>
          ) : (
            <button type="button" className="btn btn-sm btn-pill btn-primary" onClick={onRequestAuth}>
              Sign in to Save & Drill
            </button>
          )}
        </div>
      </div>

      <div className="study-rail">
        <div className="study-header">
          <div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>
              {sandboxMode ? 'Sandbox Analysis Board' : detail?.repertoire.name || 'Loading…'}
            </div>
            <div className="tabular" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
              {currentFen}
            </div>
          </div>

          {!sandboxMode && detail && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => onStartDrill({ repertoireId: detail.repertoire.id })}
            >
              <Play size={13} />
              Drill Line
            </button>
          )}
        </div>

        <div className="segmented-tabs">
          {!sandboxMode && (
            <button
              type="button"
              className={`segmented-tab ${activeTab === 'dag' ? 'active' : ''}`}
              onClick={() => setActiveTab('dag')}
            >
              <GitBranch size={14} />
              Repertoire
            </button>
          )}
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'hyperion' ? 'active' : ''}`}
            onClick={() => setActiveTab('hyperion')}
          >
            <Cpu size={14} />
            Hyperion
          </button>
          <button
            type="button"
            className={`segmented-tab ${activeTab === 'lichess' ? 'active' : ''}`}
            onClick={() => setActiveTab('lichess')}
          >
            <Globe size={14} />
            Lichess
          </button>
        </div>

        <div className="study-body">
          {/* Move breadcrumb */}
          <div className="breadcrumb-line">
            <button
              type="button"
              className={`crumb-btn ${cursor === 0 ? 'active' : ''}`}
              onClick={() => setCursor(0)}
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
                  onClick={() => setCursor(stepIdx)}
                >
                  {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ` : ''}
                  {node.san}
                </button>
              );
            })}
          </div>

          {activeTab === 'dag' && !sandboxMode && detail && (
            <>
              {transpositionParents.length > 1 && (
                <div className="badge badge-brass">
                  Transposition · Unified from {transpositionParents.length} incoming move orders
                </div>
              )}

              {/* Chapters bar */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                {detail.chapters.map(ch => (
                  <button
                    key={ch.id}
                    type="button"
                    className={`btn btn-sm btn-pill ${ch.entryFen === currentFen ? 'btn-primary' : ''}`}
                    onClick={() => {
                      setHistory([{ fen: ch.entryFen }]);
                      setCursor(0);
                    }}
                  >
                    {ch.name}
                  </button>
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

              {chapterInputOpen && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="input"
                    placeholder="Chapter title (e.g. Tabiya 6.Be3)"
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

              <div>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--text-secondary)',
                    marginBottom: 8,
                    display: 'flex',
                    justifyContent: 'space-between',
                  }}
                >
                  <span>Candidate Moves ({outgoingMoves.length})</span>
                  <span>{recordMode ? 'Play on board to record' : 'Explore mode'}</span>
                </div>

                {loading && !detail ? (
                  <div style={{ color: 'var(--text-secondary)' }}>Loading graph…</div>
                ) : outgoingMoves.length === 0 ? (
                  <div
                    style={{
                      padding: 14,
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--surface-secondary)',
                      color: 'var(--text-secondary)',
                      fontSize: 13,
                    }}
                  >
                    End of line — make a move on the chessboard or consult Hyperion / Lichess to
                    extend this branch.
                  </div>
                ) : (
                  <div className="move-list">
                    {outgoingMoves.map((edge, idx) => {
                      const card = cardByEdge.get(`${edge.fromFen}|${edge.uci}`);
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
                            {card && (
                              <span
                                className={`badge ${
                                  card.state === 'review' && card.stability >= 7
                                    ? 'badge-sage'
                                    : ''
                                }`}
                              >
                                {card.state}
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
                            title="Delete move from repertoire"
                            onClick={() => void handleDeleteEdge(edge.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {activeEdge && (
                <div
                  style={{
                    borderTop: '1px solid var(--border-hairline)',
                    paddingTop: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="field-label">
                      Annotation for <strong className="tabular">{activeEdge.san}</strong> (right-drag board for arrows)
                    </span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {NAG_OPTIONS.map(nag => {
                        const active = activeEdge.nags?.includes(nag.code);
                        return (
                          <button
                            key={nag.code}
                            type="button"
                            className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                            onClick={() => void handleToggleNag(nag.code)}
                          >
                            {nag.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <textarea
                    className="textarea"
                    rows={3}
                    placeholder="Add strategic idea, pawn structure plan, or tactical reminder…"
                    value={commentDraft}
                    onChange={e => setCommentDraft(e.target.value)}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={savingAnnotation}
                      onClick={() => void handleSaveComment()}
                    >
                      <Save size={13} />
                      {savingAnnotation ? 'Saving…' : 'Save Note'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {activeTab === 'hyperion' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
                  <HyperionBadge version={health?.hyperion.version ?? 'Hyperion'} />
                  {entitlement && !entitlement.isPro && (
                    <span>{entitlement.quickAnalysesRemainingToday ?? 0} quick left today · {entitlement.creditsBalance} deep credits</span>
                  )}
                </div>

                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={showEngineArrow}
                    onChange={e => setShowEngineArrow(e.target.checked)}
                  />
                  Arrow
                </label>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={analyzing}
                  onClick={() => void runHyperion('quick')}
                >
                  {analyzing ? 'Analyzing…' : 'Quick Check (d16)'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={analyzing}
                  onClick={() => void runHyperion('deep')}
                >
                  Deep MultiPV (d22 · 3 PV)
                </button>
              </div>

              {analysis ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <span className="badge badge-brass tabular">depth {analysis.depth}</span>
                    <span className={`badge ${analysis.cached ? 'badge-sage' : ''}`}>
                      {analysis.cached ? 'Cached (<10ms)' : 'Live Search'}
                    </span>
                    {analysis.wdlWhite && (
                      <span className="badge tabular">
                        WDL {(analysis.wdlWhite.win / 10).toFixed(1)}% /{' '}
                        {(analysis.wdlWhite.draw / 10).toFixed(1)}% /{' '}
                        {(analysis.wdlWhite.loss / 10).toFixed(1)}%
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
                    {analysis.lines.map(line => (
                      <button
                        key={line.multipv}
                        type="button"
                        className="move-row"
                        style={{ textAlign: 'left', width: '100%' }}
                        onClick={() => {
                          const first = line.pvUci[0];
                          if (first) void playMoveInput(first, false);
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span className="badge badge-brass tabular" style={{ minWidth: 52, justifyContent: 'center' }}>
                            {formatEvalScore(line)}
                          </span>
                          <span className="tabular" style={{ fontSize: 13 }}>
                            {line.pvSan.slice(0, 8).join(' ')}
                          </span>
                        </div>
                      </button>
                    ))}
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
                  Run Quick or Deep MultiPV analysis on this position using server-side Hyperion.
                </div>
              )}
            </div>
          )}

          {activeTab === 'lichess' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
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
                    Lichess Club
                  </button>
                </div>

                {lichessData?.data.opening && (
                  <span className="badge badge-brass">
                    {lichessData.data.opening.eco} · {lichessData.data.opening.name}
                  </span>
                )}
              </div>

              {loadingLichess && !lichessData ? (
                <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
                  Querying Lichess Opening Explorer…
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
                  No recorded master games from this position.
                </div>
              ) : (
                <div className="move-list">
                  {lichessData.data.moves.slice(0, 10).map(move => {
                    const total = move.white + move.draws + move.black;
                    const wPct = total ? (move.white / total) * 100 : 0;
                    const dPct = total ? (move.draws / total) * 100 : 0;
                    const bPct = total ? (move.black / total) * 100 : 0;
                    return (
                      <button
                        key={move.uci}
                        type="button"
                        className="move-row"
                        style={{ width: '100%' }}
                        onClick={() => void playMoveInput(move.uci, false)}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span className="tabular" style={{ fontWeight: 600, minWidth: 46, textAlign: 'left' }}>
                            {move.san}
                          </span>
                          <span className="tabular" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                            {total.toLocaleString()}
                          </span>
                        </div>

                        <div style={{ width: 120 }}>
                          <div className="wdl-strip">
                            <div className="wdl-w" style={{ width: `${wPct}%` }} />
                            <div className="wdl-d" style={{ width: `${dPct}%` }} />
                            <div className="wdl-l" style={{ width: `${bPct}%` }} />
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
