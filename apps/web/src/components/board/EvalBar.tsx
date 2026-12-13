import type { Side } from '@overture/core';
import type { EngineAnalysisLine } from '../../lib/types';

interface EvalBarProps {
  line: EngineAnalysisLine | null;
  orientation: Side;
}

export function formatEvalScore(line: EngineAnalysisLine | null): string {
  if (!line) return '0.0';
  if (line.scoreWhiteMate !== null) {
    return line.scoreWhiteMate > 0 ? `#${line.scoreWhiteMate}` : `-#${Math.abs(line.scoreWhiteMate)}`;
  }
  if (line.scoreWhiteCp !== null) {
    const pawns = line.scoreWhiteCp / 100;
    const prefix = pawns > 0.05 ? '+' : '';
    return `${prefix}${pawns.toFixed(1)}`;
  }
  return '0.0';
}

function computeWhiteSharePercent(line: EngineAnalysisLine | null): number {
  if (!line) return 50;
  if (line.scoreWhiteMate !== null) {
    return line.scoreWhiteMate > 0 ? 98 : 2;
  }
  if (line.wdlWhite) {
    const total = line.wdlWhite.win + line.wdlWhite.draw + line.wdlWhite.loss;
    if (total > 0) {
      const expected = (line.wdlWhite.win + 0.5 * line.wdlWhite.draw) / total;
      return Math.min(97, Math.max(3, Math.round(expected * 100)));
    }
  }
  if (line.scoreWhiteCp !== null) {
    const winProb = 50 + 50 * (2 / (1 + Math.exp(-0.004 * line.scoreWhiteCp)) - 1);
    return Math.min(97, Math.max(3, Math.round(winProb)));
  }
  return 50;
}

export function EvalBar({ line, orientation }: EvalBarProps) {
  const whitePercent = computeWhiteSharePercent(line);
  const blackPercent = 100 - whitePercent;
  const scoreText = formatEvalScore(line);

  return (
    <div className="eval-bar-shell" aria-label={`Evaluation ${scoreText}`}>
      <div className="eval-score-pill">{scoreText}</div>
      <div className="eval-bar-track">
        {orientation === 'white' ? (
          <>
            <div className="eval-bar-black" style={{ height: `${blackPercent}%` }} />
            <div className="eval-bar-white" style={{ height: `${whitePercent}%` }} />
          </>
        ) : (
          <>
            <div className="eval-bar-white" style={{ height: `${whitePercent}%` }} />
            <div className="eval-bar-black" style={{ height: `${blackPercent}%` }} />
          </>
        )}
      </div>
    </div>
  );
}
