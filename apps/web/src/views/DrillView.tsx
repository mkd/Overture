import {
  START_CANONICAL_FEN,
  applyMove,
  evaluateDrillAttempt,
  type CanonicalFen,
  type DrillSequence,
  type SessionDurationMinutes,
  type Side,
} from '@overture/core';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Flame,
  HelpCircle,
  Play,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chessboard } from '../components/board/Chessboard';
import { ApiError, api } from '../lib/api';
import {
  playErrorSound,
  playLineCompleteSound,
  playMoveSound,
  playSessionCompleteSound,
} from '../lib/sound';
import { REPERTOIRE_STARTERS, importStarterRepertoire } from '../lib/starters';
import type {
  BoardOverlayArrow,
  BoardPreset,
  PieceStyle,
  RepertoireDetailResponse,
  RepertoireSummary,
} from '../lib/types';

interface DrillViewProps {
  repertoires: RepertoireSummary[];
  boardPreset: BoardPreset;
  pieceStyle: PieceStyle;
  defaultDuration: SessionDurationMinutes;
  dailyStreakDays: number;
  initialTarget: {
    repertoireId?: string;
    chapterId?: string;
    durationMinutes?: SessionDurationMinutes;
  } | null;
  onFinishedSession: () => Promise<void>;
  onOpenBoard: () => void;
  onSelectRepertoire: (id: string | null) => void;
  onExit: () => void;
  onOpenBilling: () => void;
  onToast: (message: string, tone?: 'brass' | 'sage' | 'crimson') => void;
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDays(days: number): string {
  if (days < 1) return 'later today';
  if (days === 1) return '1 day';
  return `${Math.round(days)} days`;
}

function MasteryRing({ pct }: { pct: number }) {
  const r = 13;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const offset = circ * (1 - clamped / 100);

  return (
    <span className="mastery-ring" aria-label={`${clamped}% mastered`}>
      <svg width="34" height="34" viewBox="0 0 34 34" style={{ transform: 'rotate(-90deg)' }}>
        <circle
          cx="17"
          cy="17"
          r={r}
          fill="none"
          stroke="var(--border-strong)"
          strokeWidth="2.8"
        />
        <circle
          cx="17"
          cy="17"
          r={r}
          fill="none"
          stroke={clamped >= 90 ? 'var(--sage)' : 'var(--accent)'}
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="mastery-ring-text tabular">{clamped}%</span>
    </span>
  );
}

const SPARKLE_POSITIONS = [
  { top: '6%', left: '12%', delay: '0s' },
  { top: '14%', left: '84%', delay: '0.4s' },
  { top: '34%', left: '4%', delay: '0.8s' },
  { top: '40%', left: '94%', delay: '1.1s' },
  { top: '76%', left: '8%', delay: '0.3s' },
  { top: '82%', left: '88%', delay: '0.9s' },
  { top: '4%', left: '50%', delay: '1.4s' },
  { top: '92%', left: '48%', delay: '0.6s' },
] as const;

export function DrillView({
  repertoires,
  boardPreset,
  pieceStyle,
  defaultDuration,
  dailyStreakDays,
  initialTarget,
  onFinishedSession,
  onOpenBoard,
  onSelectRepertoire,
  onExit,
  onOpenBilling,
  onToast,
}: DrillViewProps) {
  const [selectedRepId, setSelectedRepId] = useState<string>(
    initialTarget?.repertoireId ?? repertoires[0]?.id ?? ''
  );
  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(
    initialTarget?.chapterId ?? null
  );
  const [sideFilter, setSideFilter] = useState<'all' | Side>('all');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    repertoires[0]?.id ? new Set([repertoires[0].id]) : new Set()
  );
  const [detailsCache, setDetailsCache] = useState<Record<string, RepertoireDetailResponse>>({});

  const [durationMinutes, setDurationMinutes] = useState<SessionDurationMinutes>(
    initialTarget?.durationMinutes ?? defaultDuration
  );
  const [includeNew, setIncludeNew] = useState(true);

  const [loading, setLoading] = useState(false);
  const [loadingStarter, setLoadingStarter] = useState<string | null>(null);
  const [sequences, setSequences] = useState<DrillSequence[] | null>(null);
  const [seqIndex, setSeqIndex] = useState(0);
  const [stepIndex, setStepIndex] = useState(0);

  const [boardFen, setBoardFen] = useState<CanonicalFen>('');
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [animating, setAnimating] = useState(false);
  const [usedHint, setUsedHint] = useState(false);
  const [hintArrow, setHintArrow] = useState<BoardOverlayArrow | null>(null);
  const [lineCompleteSquare, setLineCompleteSquare] = useState<string | null>(null);
  const [lineCompleteBanner, setLineCompleteBanner] = useState(false);
  const [shakeSquare, setShakeSquare] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{
    tone: 'sage' | 'brass' | 'crimson';
    title: string;
    detail?: string;
    square?: string;
    awaitContinue?: boolean;
  } | null>(null);

  const [secondsRemaining, setSecondsRemaining] = useState(durationMinutes * 60);
  const [summary, setSummary] = useState({
    completed: 0,
    clean: 0,
    alternates: 0,
    mistakes: 0,
    done: false,
  });

  const stepStartRef = useRef<number>(Date.now());
  const autoLaunchDoneRef = useRef(false);

  const totalMoves = useMemo(
    () => repertoires.reduce((sum, r) => sum + r.moveCount, 0),
    [repertoires]
  );

  const totalDue = useMemo(
    () => repertoires.reduce((sum, r) => sum + r.metrics.movesDue, 0),
    [repertoires]
  );

  const starterOptions = useMemo(
    () => REPERTOIRE_STARTERS.filter(s => s.id !== 'empty').slice(0, 3),
    []
  );

  const filteredRepertoires = useMemo(
    () =>
      sideFilter === 'all'
        ? repertoires
        : repertoires.filter(r => r.side === sideFilter),
    [repertoires, sideFilter]
  );

  const ensureDetailLoaded = useCallback(
    async (repId: string) => {
      if (!repId || detailsCache[repId]) return;
      try {
        const res = await api.getRepertoire(repId);
        setDetailsCache(prev => ({ ...prev, [repId]: res }));
      } catch {
        // ignore preview fetch error
      }
    },
    [detailsCache]
  );

  // Sync default preview selection when repertoires load or filter changes
  useEffect(() => {
    const active = filteredRepertoires.find(r => r.id === selectedRepId) ?? filteredRepertoires[0];
    if (active) {
      if (active.id !== selectedRepId) {
        setSelectedRepId(active.id);
        setSelectedChapterId(null);
      }
      void ensureDetailLoaded(active.id);
    }
  }, [filteredRepertoires, selectedRepId, ensureDetailLoaded]);

  const previewTarget = useMemo(() => {
    const rep =
      filteredRepertoires.find(r => r.id === selectedRepId) ??
      filteredRepertoires[0] ??
      repertoires[0] ??
      null;
    if (!rep) {
      return {
        fen: START_CANONICAL_FEN,
        orientation: 'white' as Side,
        label: 'Opening Preview',
        lastMove: null as { from: string; to: string } | null,
      };
    }

    const detail = detailsCache[rep.id];
    if (!detail) {
      return {
        fen: rep.startFen,
        orientation: rep.side,
        label: rep.name,
        lastMove: null,
      };
    }

    if (selectedChapterId) {
      const ch = detail.chapters.find(c => c.id === selectedChapterId);
      if (ch) {
        const lastUci = ch.entryMovesUci[ch.entryMovesUci.length - 1];
        return {
          fen: ch.entryFen,
          orientation: rep.side,
          label: `${rep.name} · ${ch.name}`,
          lastMove: lastUci ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) } : null,
        };
      }
    }

    if (detail.chapters[0]) {
      const ch = detail.chapters[0];
      const lastUci = ch.entryMovesUci[ch.entryMovesUci.length - 1];
      return {
        fen: ch.entryFen,
        orientation: rep.side,
        label: `${rep.name} · ${ch.name}`,
        lastMove: lastUci ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) } : null,
      };
    }

    // Preview the first player move or opening ply if no chapters are bookmarked
    const firstMove = detail.moves[0];
    if (firstMove) {
      return {
        fen: firstMove.toFen,
        orientation: rep.side,
        label: rep.name,
        lastMove: { from: firstMove.uci.slice(0, 2), to: firstMove.uci.slice(2, 4) },
      };
    }

    return {
      fen: detail.repertoire.startFen,
      orientation: rep.side,
      label: rep.name,
      lastMove: null,
    };
  }, [filteredRepertoires, repertoires, selectedRepId, selectedChapterId, detailsCache]);

  const startSession = useCallback(
    async (opts?: { repId?: string; chapterId?: string; mins?: SessionDurationMinutes }) => {
      const mins = opts?.mins ?? durationMinutes;
      const repId = opts?.repId !== undefined ? opts.repId : selectedRepId;
      setLoading(true);
      try {
        const res = await api.createDrillSession({
          repertoireId: repId || undefined,
          chapterId: opts?.chapterId,
          durationMinutes: mins,
          includeNew,
        });
        setSequences(res.sequences);
        setSeqIndex(0);
        setStepIndex(0);
        setSecondsRemaining(mins * 60);
        setSummary({
          completed: 0,
          clean: 0,
          alternates: 0,
          mistakes: 0,
          done: res.sequences.length === 0,
        });
        setFeedback(null);
        setHintArrow(null);
        setLineCompleteSquare(null);
        setLineCompleteBanner(false);
        setUsedHint(false);
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Could not start practice session.', 'crimson');
      } finally {
        setLoading(false);
      }
    },
    [durationMinutes, selectedRepId, includeNew, onToast]
  );

  const handleQuickStartStarter = async (starterId: string) => {
    setLoadingStarter(starterId);
    try {
      const loaded = await importStarterRepertoire(starterId, repertoires);
      if (!loaded) return;
      setSelectedRepId(loaded.repertoireId);
      onSelectRepertoire(loaded.repertoireId);
      await onFinishedSession();
      onToast(`Loaded ${loaded.label}.`, 'sage');
      await startSession({ repId: loaded.repertoireId, mins: durationMinutes });
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        onToast(err.message, 'brass');
        onOpenBilling();
      } else {
        onToast(err instanceof Error ? err.message : 'Could not load starter.', 'crimson');
      }
    } finally {
      setLoadingStarter(null);
    }
  };

  // Auto-start if launched directly with initialTarget (e.g., Practice button on Build or Repertoires)
  useEffect(() => {
    if (initialTarget && !autoLaunchDoneRef.current) {
      autoLaunchDoneRef.current = true;
      void startSession({
        repId: initialTarget.repertoireId ?? '',
        chapterId: initialTarget.chapterId,
        mins: initialTarget.durationMinutes ?? defaultDuration,
      });
    }
  }, [initialTarget, defaultDuration, startSession]);

  // Countdown timer
  useEffect(() => {
    if (!sequences || summary.done) return;
    const id = setInterval(() => {
      setSecondsRemaining(s => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [sequences, summary.done]);

  const currentSeq = sequences?.[seqIndex] ?? null;
  const currentStep = currentSeq?.steps[stepIndex] ?? null;

  // Animate lead-in moves or opponent reply smoothly using Chessboard's piece glide
  useEffect(() => {
    if (!currentSeq || !currentStep || summary.done) return;

    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];

    setFeedback(null);
    setHintArrow(null);
    setLineCompleteSquare(null);
    setLineCompleteBanner(false);
    setUsedHint(false);

    if (stepIndex === 0) {
      setBoardFen(currentSeq.startFen);
      setLastMove(null);

      if (currentSeq.leadInMoves.length === 0) {
        setAnimating(false);
        setBoardFen(currentStep.fromFen);
        stepStartRef.current = Date.now();
        return;
      }

      setAnimating(true);
      currentSeq.leadInMoves.forEach((move, idx) => {
        const t = setTimeout(() => {
          if (cancelled) return;
          setBoardFen(move.toFen);
          setLastMove({ from: move.uci.slice(0, 2), to: move.uci.slice(2, 4) });
          playMoveSound(move.san);
          if (idx === currentSeq.leadInMoves.length - 1) {
            setAnimating(false);
            stepStartRef.current = Date.now();
          }
        }, (idx + 1) * 340);
        timers.push(t);
      });
    } else if (currentStep.opponentReplyBefore) {
      const opp = currentStep.opponentReplyBefore;
      setAnimating(true);
      const t = setTimeout(() => {
        if (cancelled) return;
        setBoardFen(opp.toFen);
        setLastMove({ from: opp.uci.slice(0, 2), to: opp.uci.slice(2, 4) });
        playMoveSound(opp.san);
        setAnimating(false);
        stepStartRef.current = Date.now();
      }, 320);
      timers.push(t);
    } else {
      setBoardFen(currentStep.fromFen);
      setAnimating(false);
      stepStartRef.current = Date.now();
    }

    return () => {
      cancelled = true;
      for (const t of timers) clearTimeout(t);
    };
  }, [currentSeq, currentStep, stepIndex, seqIndex, summary.done]);

  const advancePointer = useCallback(
    (seqs: DrillSequence[]) => {
      const seq = seqs[seqIndex];
      if (seq && stepIndex + 1 < seq.steps.length) {
        setStepIndex(stepIndex + 1);
      } else if (seqIndex + 1 < seqs.length) {
        setSeqIndex(seqIndex + 1);
        setStepIndex(0);
      } else {
        setSummary(prev => ({ ...prev, done: true }));
        if (seqs.length > 0) {
          playSessionCompleteSound();
        }
        void onFinishedSession();
      }
    },
    [seqIndex, stepIndex, onFinishedSession]
  );

  const handleDrillMove = async (move: {
    from: string;
    to: string;
    promotion?: 'q' | 'r' | 'b' | 'n';
  }) => {
    if (!currentSeq || !currentStep || !sequences || animating || feedback?.awaitContinue) return;

    const played = applyMove(boardFen, move);
    if (!played) return;

    const verdict = evaluateDrillAttempt(currentStep, played.uci);
    const elapsedMs = Math.max(0, Date.now() - stepStartRef.current);

    if (verdict === 'alternate') {
      setSummary(prev => ({ ...prev, alternates: prev.alternates + 1 }));
      setFeedback({
        tone: 'brass',
        title: 'Also in your repertoire — try the other line',
        detail: `${played.san} is saved here, but this drill expects a different variation.`,
        square: played.uci.slice(2, 4),
      });
      return;
    }

    if (verdict === 'wrong') {
      playErrorSound();
      setSummary(prev => ({ ...prev, mistakes: prev.mistakes + 1 }));
      const destSq = played.uci.slice(2, 4);
      setShakeSquare(destSq);
      setTimeout(() => setShakeSquare(null), 300);

      setHintArrow({
        from: currentStep.targetUci.slice(0, 2),
        to: currentStep.targetUci.slice(2, 4),
        color: 'brass',
      });
      setFeedback({
        tone: 'crimson',
        title: `Not ${played.san} — the move is ${currentStep.targetSan}`,
        detail: "We'll practice this move again shortly.",
        square: destSq,
        awaitContinue: true,
      });

      void api
        .submitDrillReview({
          cardId: currentStep.cardId,
          rating: 1,
          correct: false,
          usedHint: false,
          elapsedMs,
          chainLength: Math.min(3, Math.max(1, currentSeq.steps.length)) as 1 | 2 | 3,
        })
        .catch(() => {});

      const retrySeq: DrillSequence = {
        id: `${currentSeq.id}_retry_${Date.now()}`,
        repertoireId: currentSeq.repertoireId,
        side: currentSeq.side,
        startFen: currentStep.fromFen,
        leadInMoves: [],
        steps: [
          {
            cardId: currentStep.cardId,
            fromFen: currentStep.fromFen,
            targetUci: currentStep.targetUci,
            targetSan: currentStep.targetSan,
            acceptableUcis: currentStep.acceptableUcis,
          },
        ],
      };
      setSequences(prev => (prev ? [...prev, retrySeq] : [retrySeq]));
      return;
    }

    // Correct!
    const destSq = played.uci.slice(2, 4);
    const isFinalStep = stepIndex + 1 >= currentSeq.steps.length;

    setBoardFen(played.toFen);
    setLastMove({ from: played.uci.slice(0, 2), to: destSq });
    setHintArrow(null);
    if (isFinalStep) {
      playLineCompleteSound();
      setLineCompleteSquare(destSq);
      setLineCompleteBanner(true);
    } else {
      playMoveSound(played.san);
    }

    setSummary(prev => ({
      ...prev,
      completed: prev.completed + 1,
      clean: prev.clean + (usedHint ? 0 : 1),
    }));

    try {
      const reviewed = await api.submitDrillReview({
        cardId: currentStep.cardId,
        correct: true,
        usedHint,
        elapsedMs,
        chainLength: Math.min(3, Math.max(1, currentSeq.steps.length)) as 1 | 2 | 3,
      });
      setFeedback({
        tone: 'sage',
        title: `${played.san} · Correct`,
        detail: `Next review: ${formatDays(reviewed.scheduledDays)}`,
        square: destSq,
      });
    } catch {
      setFeedback({
        tone: 'sage',
        title: `${played.san} · Correct`,
        square: destSq,
      });
    }

    const activeSeqs = sequences;
    setTimeout(() => {
      advancePointer(activeSeqs);
    }, isFinalStep ? 850 : 520);
  };

  const totalStepsCount = useMemo(
    () => (sequences ?? []).reduce((acc, s) => acc + s.steps.length, 0),
    [sequences]
  );
  const completedStepOrdinal = useMemo(() => {
    if (!sequences) return 0;
    let count = 0;
    for (let i = 0; i < seqIndex; i++) {
      count += sequences[i]?.steps.length ?? 0;
    }
    return count + stepIndex + 1;
  }, [sequences, seqIndex, stepIndex]);

  const progressPct = totalStepsCount > 0 ? Math.min(100, (summary.completed / totalStepsCount) * 100) : 0;

  if (!sequences && totalMoves === 0) {
    return (
      <div className="card" style={{ maxWidth: 520, margin: '28px auto', padding: 30 }}>
        <h1 className="home-title" style={{ fontSize: 32, marginBottom: 6 }}>
          No moves to practice yet
        </h1>
        <p className="home-subtitle" style={{ marginBottom: 20 }}>
          Add moves on the board or load a starter opening to start practicing.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <button type="button" className="btn btn-primary" onClick={onOpenBoard}>
            Open Board
          </button>

          <div
            style={{
              paddingTop: 12,
              borderTop: '1px solid var(--border-hairline)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <span className="field-label">Or start practicing with an opening</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {starterOptions.map(starter => (
                <button
                  key={starter.id}
                  type="button"
                  className="btn btn-sm btn-pill"
                  disabled={loadingStarter !== null}
                  onClick={() => void handleQuickStartStarter(starter.id)}
                >
                  <Plus size={12} />
                  {loadingStarter === starter.id
                    ? 'Loading…'
                    : starter.label.replace(/\s*\((White|Black)\)$/, '')}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Option B+ Pre-Practice Screen: Summary Top Bar + Live Preview Board + Opening Tree
  if (!sequences) {
    return (
      <div>
        <div className="card practice-top-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <Flame size={17} color={totalDue > 0 ? 'var(--accent)' : 'var(--sage)'} />
            <span style={{ fontWeight: 600, fontSize: 15 }}>
              {totalDue > 0 ? `${totalDue} moves due today` : 'All caught up'}
            </span>
            <span style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
              · {dailyStreakDays}d streak
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="preset-btn-group">
              {([5, 10, 15] as SessionDurationMinutes[]).map(mins => (
                <button
                  key={mins}
                  type="button"
                  className={`btn btn-sm btn-pill ${durationMinutes === mins ? 'btn-primary' : ''}`}
                  onClick={() => setDurationMinutes(mins)}
                >
                  {mins}m
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`btn btn-sm btn-pill ${includeNew ? 'btn-primary' : ''}`}
              onClick={() => setIncludeNew(v => !v)}
              title="Include moves you haven't practiced yet"
            >
              {includeNew ? 'New: Included' : 'Due only'}
            </button>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={loading}
              onClick={() => void startSession({ repId: '' })}
            >
              <Play size={13} />
              {loading ? 'Starting…' : 'Practice All Due'}
            </button>
          </div>
        </div>

        <div className="studio-layout">
          <div className="board-column">
            <div className="board-stage">
              <Chessboard
                fen={previewTarget.fen}
                orientation={previewTarget.orientation}
                preset={boardPreset}
                pieceStyle={pieceStyle}
                interactive={false}
                lastMove={previewTarget.lastMove}
              />
            </div>

            <div className="board-transport">
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 500,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {previewTarget.label}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                  Playing {previewTarget.orientation === 'white' ? 'White' : 'Black'}
                </div>
              </div>

              {selectedRepId && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary btn-pill"
                  disabled={loading}
                  onClick={() =>
                    void startSession({
                      repId: selectedRepId,
                      chapterId: selectedChapterId ?? undefined,
                    })
                  }
                >
                  <Play size={12} />
                  Practice This
                </button>
              )}
            </div>
          </div>

          <div className="study-rail">
            <div className="study-header">
              <span style={{ fontSize: 16, fontWeight: 600 }}>Opening Tree</span>

              <div className="side-toggle" role="group" aria-label="Filter side">
                {(['all', 'white', 'black'] as const).map(side => (
                  <button
                    key={side}
                    type="button"
                    className={`side-toggle-btn ${sideFilter === side ? 'active' : ''}`}
                    onClick={() => setSideFilter(side)}
                  >
                    {side === 'white' ? '♔ White' : side === 'black' ? '♚ Black' : 'All'}
                  </button>
                ))}
              </div>
            </div>

            <div className="study-body">
              {filteredRepertoires.length === 0 ? (
                <div
                  style={{
                    padding: 16,
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--surface-secondary)',
                    color: 'var(--text-secondary)',
                    fontSize: 13,
                  }}
                >
                  No {sideFilter} repertoires yet. Switch to All or create one on the board.
                </div>
              ) : (
                <div className="move-list">
                  {filteredRepertoires.map(rep => {
                    const isSelected = selectedRepId === rep.id;
                    const isExpanded = expandedIds.has(rep.id);
                    const pct =
                      rep.metrics.totalPlayerMoves > 0
                        ? Math.round(
                            (rep.metrics.positionsMastered / rep.metrics.totalPlayerMoves) * 100
                          )
                        : 0;
                    const repDetail = detailsCache[rep.id];

                    return (
                      <div
                        key={rep.id}
                        className={`practice-tree-item ${isSelected ? 'selected' : ''}`}
                      >
                        <div className="practice-tree-row">
                          <button
                            type="button"
                            className="practice-tree-main"
                            onClick={() => {
                              setSelectedRepId(rep.id);
                              setSelectedChapterId(null);
                              setExpandedIds(prev => {
                                const next = new Set(prev);
                                if (next.has(rep.id)) next.delete(rep.id);
                                else next.add(rep.id);
                                return next;
                              });
                              void ensureDetailLoaded(rep.id);
                            }}
                          >
                            {isExpanded ? (
                              <ChevronDown size={15} color="var(--text-secondary)" />
                            ) : (
                              <ChevronRight size={15} color="var(--text-secondary)" />
                            )}
                            <MasteryRing pct={pct} />
                            <div style={{ minWidth: 0 }}>
                              <div
                                style={{
                                  fontWeight: 600,
                                  fontSize: 13,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {rep.name}
                              </div>
                              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                                {rep.side === 'white' ? 'White' : 'Black'} · {rep.moveCount} moves
                              </div>
                            </div>
                          </button>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                            {rep.metrics.movesDue > 0 ? (
                              <span className="badge badge-brass tabular">
                                {rep.metrics.movesDue} due
                              </span>
                            ) : (
                              <span className="badge badge-sage">
                                <Check size={10} />
                                Caught up
                              </span>
                            )}
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={loading}
                              onClick={() => void startSession({ repId: rep.id })}
                            >
                              Practice
                            </button>
                          </div>
                        </div>

                        {isExpanded && repDetail && repDetail.chapters.length > 0 && (
                          <div className="practice-tree-children">
                            {repDetail.chapters.map(ch => (
                              <div key={ch.id} className="practice-branch-row">
                                <button
                                  type="button"
                                  className="move-row-main"
                                  onClick={() => {
                                    setSelectedRepId(rep.id);
                                    setSelectedChapterId(ch.id);
                                  }}
                                >
                                  <span style={{ fontSize: 12, fontWeight: 500 }}>{ch.name}</span>
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  disabled={loading}
                                  onClick={() =>
                                    void startSession({ repId: rep.id, chapterId: ch.id })
                                  }
                                >
                                  Practice
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenBoard}>
                  Add or edit lines on the Board →
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Option C Upgraded Session Complete Card (Minimal Luxury, Zero Clutter)
  if (summary.done || !currentSeq || !currentStep) {
    const attempts = summary.completed + summary.mistakes;
    const accuracy = attempts > 0 ? Math.round((summary.clean / attempts) * 100) : 100;
    const ringCircumference = 326.73;
    const ringOffset = ringCircumference * (1 - accuracy / 100);

    return (
      <div className="card completion-card">
        <div className="completion-ring-wrap">
          <div className="completion-sparkles" aria-hidden="true">
            {SPARKLE_POSITIONS.map((pos, idx) => (
              <span
                key={idx}
                style={{
                  top: pos.top,
                  left: pos.left,
                  animationDelay: pos.delay,
                }}
              />
            ))}
          </div>

          <svg className="completion-ring-svg" width="124" height="124" viewBox="0 0 124 124">
            <circle
              cx="62"
              cy="62"
              r="52"
              fill="none"
              stroke="var(--border-strong)"
              strokeWidth="6"
            />
            <circle
              className="completion-ring-arc"
              cx="62"
              cy="62"
              r="52"
              fill="none"
              stroke={sequences.length === 0 ? 'var(--sage)' : 'var(--accent)'}
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={sequences.length === 0 ? 0 : ringOffset}
            />
          </svg>

          <div className="completion-ring-label">
            <span className="tabular" style={{ fontSize: 28, fontWeight: 600 }}>
              {sequences.length === 0 ? '100%' : `${accuracy}%`}
            </span>
          </div>
        </div>

        <h2 className="wordmark" style={{ fontSize: 34, margin: '0 0 6px' }}>
          {sequences.length === 0 ? 'All Caught Up' : 'Session Complete'}
        </h2>
        <p style={{ color: 'var(--text-secondary)', margin: '0 0 6px' }}>
          {sequences.length === 0
            ? 'No moves are due right now.'
            : `All ${summary.completed} due moves locked in.`}
        </p>

        {sequences.length > 0 && (
          <div className="completion-metrics-row">
            <div className="completion-metric-pill">
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Reviewed</div>
              <div className="tabular" style={{ fontSize: 17, fontWeight: 600 }}>
                {summary.completed}
              </div>
            </div>
            <div className="completion-metric-pill">
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Clean</div>
              <div className="tabular" style={{ fontSize: 17, fontWeight: 600 }}>
                {accuracy}%
              </div>
            </div>
            <div className="completion-metric-pill">
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Streak</div>
              <div className="tabular" style={{ fontSize: 17, fontWeight: 600 }}>
                {dailyStreakDays}d
              </div>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'center', gap: 10, marginTop: 18 }}>
          <button type="button" className="btn btn-primary" onClick={() => void startSession()}>
            <RotateCcw size={14} />
            Practice Again
          </button>
          <button type="button" className="btn" onClick={onExit}>
            Back to Board
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="card drill-banner" style={{ marginBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="badge badge-brass tabular">
            {completedStepOrdinal} / {totalStepsCount}
          </span>
          <span className="badge">{currentSeq.side === 'white' ? 'White' : 'Black'}</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="tabular" style={{ fontSize: 16, fontWeight: 500 }}>
            {formatClock(secondsRemaining)}
          </span>
          <button type="button" className="btn btn-sm" onClick={onExit}>
            End
          </button>
        </div>
      </div>

      <div className="practice-progress-track" aria-hidden="true">
        <div className="practice-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      <div className="studio-layout">
        <div className="board-column" style={{ position: 'relative' }}>
          {lineCompleteBanner && (
            <div className="line-complete-pill">
              <Check size={14} color="var(--sage)" />
              Line Complete
            </div>
          )}

          <div className="board-stage">
            <Chessboard
              fen={boardFen || currentStep.fromFen}
              orientation={currentSeq.side}
              preset={boardPreset}
              pieceStyle={pieceStyle}
              interactive={!animating && !feedback?.awaitContinue}
              lastMove={lastMove}
              feedbackSquare={
                feedback?.square ? { square: feedback.square, tone: feedback.tone } : null
              }
              lineCompleteSquare={lineCompleteSquare}
              shakeSquare={shakeSquare}
              arrows={hintArrow ? [hintArrow] : []}
              onMove={m => void handleDrillMove(m)}
            />
          </div>
        </div>

        <div className="study-rail">
          <div className="study-header">
            <div>
              <div style={{ fontSize: 16, fontWeight: 600 }}>
                {animating ? 'Opponent moving…' : `Play your ${currentSeq.side} move`}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Drag or tap a piece on the board
              </div>
            </div>

            <button
              type="button"
              className="btn btn-sm"
              disabled={animating || Boolean(feedback?.awaitContinue)}
              onClick={() => {
                setUsedHint(true);
                setHintArrow({
                  from: currentStep.targetUci.slice(0, 2),
                  to: currentStep.targetUci.slice(2, 4),
                  color: 'brass',
                });
              }}
            >
              <HelpCircle size={14} />
              Hint
            </button>
          </div>

          <div className="study-body">
            {feedback ? (
              <div className={`drill-feedback-box ${feedback.tone}`}>
                <div style={{ fontWeight: 600, marginBottom: feedback.detail ? 4 : 0 }}>
                  {feedback.title}
                </div>
                {feedback.detail && (
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    {feedback.detail}
                  </div>
                )}
                {feedback.awaitContinue && (
                  <div style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => advancePointer(sequences)}
                    >
                      Continue
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div
                style={{
                  padding: 16,
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--surface-secondary)',
                  color: 'var(--text-secondary)',
                  fontSize: 13,
                }}
              >
                {currentSeq.leadInMoves.length > 0
                  ? `Line: ${currentSeq.leadInMoves.map(m => m.san).join(' ')}`
                  : 'Find your prepared response.'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
