export type Side = 'white' | 'black';

export type CanonicalFen = string;

export type ArrowColor = 'brass' | 'sage' | 'crimson';

export interface BoardArrow {
  from: string;
  to: string;
  color?: ArrowColor;
}

export interface RepertoireMoveEdge {
  id: string;
  repertoireId: string;
  fromFen: CanonicalFen;
  uci: string;
  san: string;
  toFen: CanonicalFen;
  priority: number;
  comment?: string;
  nags?: number[];
  arrows?: BoardArrow[];
}

export interface RepertoireChapter {
  id: string;
  repertoireId: string;
  name: string;
  entryFen: CanonicalFen;
  entryMovesUci: string[];
  entryPly: number;
}

export interface RepertoireGraphData {
  id: string;
  name: string;
  side: Side;
  startFen?: CanonicalFen;
  moves: RepertoireMoveEdge[];
  chapters?: RepertoireChapter[];
}

export type SrsState = 'new' | 'learning' | 'review' | 'relearning';

export type SrsRating = 1 | 2 | 3 | 4;

export interface SrsCardRecord {
  id: string;
  repertoireId: string;
  fromFen: CanonicalFen;
  targetUci: string;
  state: SrsState;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  learningSteps: number;
  dueAt: string;
  lastReviewedAt: string | null;
}

export type SessionDurationMinutes = 5 | 10 | 15;

export interface PlayedMoveInfo {
  uci: string;
  san: string;
  fromFen: CanonicalFen;
  toFen: CanonicalFen;
}

export interface DrillStep {
  cardId: string;
  fromFen: CanonicalFen;
  targetUci: string;
  targetSan: string;
  acceptableUcis: string[];
  opponentReplyBefore?: PlayedMoveInfo;
}

export interface DrillSequence {
  id: string;
  repertoireId: string;
  side: Side;
  startFen: CanonicalFen;
  leadInMoves: PlayedMoveInfo[];
  steps: DrillStep[];
}

export interface RepertoireMetrics {
  totalPlayerMoves: number;
  movesDue: number;
  newMoves: number;
  positionsMastered: number;
  linesTotal: number;
  linesMemorized: number;
}
