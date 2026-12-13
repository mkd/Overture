import {
  applyMove,
  evaluateDrillAttempt,
  type CanonicalFen,
  type DrillSequence,
  type SessionDurationMinutes,
} from '@overture/core';
import { CheckCircle2, HelpCircle, Play, Plus, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chessboard } from '../components/board/Chessboard';
import { ApiError, api } from '../lib/api';
import { REPERTOIRE_STARTERS, importStarterRepertoire } from '../lib/starters';
import type { BoardOverlayArrow, BoardPreset, RepertoireSummary } from '../lib/types';

interface DrillViewProps {
  repertoires: RepertoireSummary[];
  boardPreset: BoardPreset;
  defaultDuration: SessionDurationMinutes;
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

export function DrillView({
  repertoires,
  boardPreset,
  defaultDuration,
  initialTarget,
  onFinishedSession,
  onOpenBoard,
  onSelectRepertoire,
  onExit,
  onOpenBilling,
  onToast,
}: DrillViewProps) {
  const [selectedRepId, setSelectedRepId] = useState<string>(initialTarget?.repertoireId ?? '');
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

  const starterOptions = useMemo(
    () => REPERTOIRE_STARTERS.filter(s => s.id !== 'empty').slice(0, 3),
    []
  );

  const startSession = useCallback(
    async (opts?: { repId?: string; chapterId?: string; mins?: SessionDurationMinutes }) => {
      const mins = opts?.mins ?? durationMinutes;
      const repId = opts?.repId ?? selectedRepId;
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

  // Auto-start if user clicked Practice from Build or Repertoires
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

  // Animate lead-in moves or opponent reply before each step
  useEffect(() => {
    if (!currentSeq || !currentStep || summary.done) return;

    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];

    setFeedback(null);
    setHintArrow(null);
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
          if (idx === currentSeq.leadInMoves.length - 1) {
            setAnimating(false);
            stepStartRef.current = Date.now();
          }
        }, (idx + 1) * 270);
        timers.push(t);
      });
    } else if (currentStep.opponentReplyBefore) {
      const opp = currentStep.opponentReplyBefore;
      setAnimating(true);
      const t = setTimeout(() => {
        if (cancelled) return;
        setBoardFen(opp.toFen);
        setLastMove({ from: opp.uci.slice(0, 2), to: opp.uci.slice(2, 4) });
        setAnimating(false);
        stepStartRef.current = Date.now();
      }, 280);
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
      setSummary(prev => ({ ...prev, mistakes: prev.mistakes + 1 }));
      const targetArrow: BoardOverlayArrow = {
        from: currentStep.targetUci.slice(0, 2),
        to: currentStep.targetUci.slice(2, 4),
        color: 'brass',
      };
      setHintArrow(targetArrow);
      setFeedback({
        tone: 'crimson',
        title: `Not ${played.san} — the move is ${currentStep.targetSan}`,
        detail: "We'll practice this move again shortly.",
        square: played.uci.slice(2, 4),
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
    setBoardFen(played.toFen);
    setLastMove({ from: played.uci.slice(0, 2), to: played.uci.slice(2, 4) });
    setHintArrow(null);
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
        square: played.uci.slice(2, 4),
      });
    } catch {
      setFeedback({
        tone: 'sage',
        title: `${played.san} · Correct`,
        square: played.uci.slice(2, 4),
      });
    }

    const activeSeqs = sequences;
    setTimeout(() => {
      advancePointer(activeSeqs);
    }, 520);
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

  if (!sequences) {
    return (
      <div className="card" style={{ maxWidth: 520, margin: '24px auto', padding: 28 }}>
        <h1 className="home-title" style={{ fontSize: 32 }}>
          Practice
        </h1>
        <p className="home-subtitle" style={{ marginBottom: 20 }}>
          Test your opening memory with short timed drills.
        </p>

        <div className="auth-form">
          <label className="field">
            <span className="field-label">Opening</span>
            <select
              className="select"
              value={selectedRepId}
              onChange={e => setSelectedRepId(e.target.value)}
            >
              <option value="">All Openings</option>
              {repertoires.map(rep => (
                <option key={rep.id} value={rep.id}>
                  {rep.name} ({rep.metrics.movesDue} due)
                </option>
              ))}
            </select>
          </label>

          <div className="field">
            <span className="field-label">Duration</span>
            <div className="preset-btn-group">
              {([5, 10, 15] as SessionDurationMinutes[]).map(mins => (
                <button
                  key={mins}
                  type="button"
                  className={`btn btn-pill ${durationMinutes === mins ? 'btn-primary' : ''}`}
                  onClick={() => setDurationMinutes(mins)}
                >
                  {mins} min
                </button>
              ))}
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={includeNew}
              onChange={e => setIncludeNew(e.target.checked)}
            />
            Include new moves
          </label>

          <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={loading}
              onClick={() => void startSession()}
            >
              <Play size={14} />
              {loading ? 'Starting…' : 'Start Practice'}
            </button>
            <button type="button" className="btn" onClick={onExit}>
              Back to Board
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (summary.done || !currentSeq || !currentStep) {
    const attempts = summary.completed + summary.mistakes;
    const accuracy = attempts > 0 ? Math.round((summary.clean / attempts) * 100) : 100;

    return (
      <div className="card" style={{ maxWidth: 520, margin: '28px auto', padding: 32, textAlign: 'center' }}>
        <CheckCircle2 size={34} color="var(--sage)" style={{ marginBottom: 10 }} />
        <h2 className="wordmark" style={{ fontSize: 34, margin: '0 0 6px' }}>
          {sequences.length === 0 ? 'All Caught Up' : 'Practice Complete'}
        </h2>
        <p style={{ color: 'var(--text-secondary)', margin: '0 0 22px' }}>
          {sequences.length === 0
            ? 'No moves are due right now.'
            : 'Great session — your review schedule is updated.'}
        </p>

        {sequences.length > 0 && (
          <div className="rep-stats-row" style={{ marginBottom: 22 }}>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Reviewed</div>
              <div className="tabular" style={{ fontSize: 18, fontWeight: 600 }}>
                {summary.completed}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Accuracy</div>
              <div className="tabular" style={{ fontSize: 18, fontWeight: 600 }}>
                {accuracy}%
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>To Retry</div>
              <div className="tabular" style={{ fontSize: 18, fontWeight: 600 }}>
                {summary.mistakes}
              </div>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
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
      <div className="card drill-banner">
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

      <div className="studio-layout">
        <div className="board-column">
          <div className="board-stage">
            <Chessboard
              fen={boardFen || currentStep.fromFen}
              orientation={currentSeq.side}
              preset={boardPreset}
              interactive={!animating && !feedback?.awaitContinue}
              lastMove={lastMove}
              feedbackSquare={
                feedback?.square ? { square: feedback.square, tone: feedback.tone } : null
              }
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
