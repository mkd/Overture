import { dateChrono, defineScheduler, Rating, State, type Grade } from 'ts-fsrs';
import {
  schedulerDesiredRetentionMiddleware,
  schedulerFuzzingMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
} from 'ts-fsrs/middlewares';
import { FSRS6_DEFAULT_WEIGHTS, FSRS6Model } from 'ts-fsrs/models/fsrs-6';
import { toCanonicalFen } from './fen';
import type { CanonicalFen, SrsCardRecord, SrsRating, SrsState } from './types';

export interface SchedulerOptions {
  desiredRetention?: number;
  maximumInterval?: number;
  enableFuzz?: boolean;
}

const DEFAULT_DESIRED_RETENTION = 0.9;
const DEFAULT_MAX_INTERVAL = 36500;
const DEFAULT_LEARNING_STEPS = ['1m', '10m'] as const;
const DEFAULT_RELEARNING_STEPS = ['10m'] as const;

const baseSchedulerDef = defineScheduler({
  model: FSRS6Model,
  chrono: dateChrono,
})
  .use(schedulerDesiredRetentionMiddleware)
  .use(schedulerLearningStepsMiddleware)
  .use(schedulerMaximumIntervalMiddleware)
  .use(schedulerMonotonicIntervalMiddleware)
  .use(schedulerScheduledDaysMiddleware)
  .use(schedulerStatsMiddleware);

const fuzzSchedulerDef = baseSchedulerDef.use(schedulerFuzzingMiddleware);

export function createOvertureScheduler(overrides?: SchedulerOptions) {
  const enableFuzz = overrides?.enableFuzz ?? false;
  const baseConfig = {
    weights: [...FSRS6_DEFAULT_WEIGHTS],
    enableShortTerm: true,
    numRelearningSteps: DEFAULT_RELEARNING_STEPS.length,
    fractionalDays: false,
    desiredRetention: overrides?.desiredRetention ?? DEFAULT_DESIRED_RETENTION,
    learningSteps: [...DEFAULT_LEARNING_STEPS],
    relearningSteps: [...DEFAULT_RELEARNING_STEPS],
    maximumInterval: overrides?.maximumInterval ?? DEFAULT_MAX_INTERVAL,
  };

  if (enableFuzz) {
    return fuzzSchedulerDef.create({
      config: {
        ...baseConfig,
        enableFuzz: true,
      },
    });
  }

  return baseSchedulerDef.create({
    config: baseConfig,
  });
}

const defaultScheduler = createOvertureScheduler();

function stateToTsFsrs(state: SrsState): State {
  switch (state) {
    case 'new':
      return State.New;
    case 'learning':
      return State.Learning;
    case 'review':
      return State.Review;
    case 'relearning':
      return State.Relearning;
  }
}

function tsFsrsToState(state: State): SrsState {
  switch (state) {
    case State.New:
      return 'new';
    case State.Learning:
      return 'learning';
    case State.Review:
      return 'review';
    case State.Relearning:
      return 'relearning';
    default:
      return 'new';
  }
}

function toTsFsrsCard(card: SrsCardRecord) {
  return {
    cardId: card.id,
    stability: card.stability,
    difficulty: card.difficulty,
    state: stateToTsFsrs(card.state),
    scheduleStatus: (card.state === 'new'
      ? 'new'
      : card.state === 'review'
        ? 'review'
        : 'learning') as 'new' | 'learning' | 'review',
    dueAt: new Date(card.dueAt),
    lastReviewAt: card.lastReviewedAt ? new Date(card.lastReviewedAt) : null,
    learningStep: card.learningSteps,
    scheduledDays: card.scheduledDays,
    reps: card.reps,
    lapses: card.lapses,
  };
}

function toElapsedDays(card: SrsCardRecord, now: Date): number {
  if (!card.lastReviewedAt) return 0;
  return Math.max(0, defaultScheduler.chrono.difference(new Date(card.lastReviewedAt), now));
}

function fromTsFsrsResult(
  base: SrsCardRecord,
  next: ReturnType<typeof defaultScheduler.newCard>,
  now: Date
): SrsCardRecord {
  return {
    id: base.id,
    repertoireId: base.repertoireId,
    fromFen: base.fromFen,
    targetUci: base.targetUci,
    state: tsFsrsToState(next.state),
    stability: next.stability,
    difficulty: next.difficulty,
    elapsedDays: toElapsedDays(base, now),
    scheduledDays: next.scheduledDays,
    reps: next.reps,
    lapses: next.lapses,
    learningSteps: next.learningStep,
    dueAt: next.dueAt.toISOString(),
    lastReviewedAt: next.lastReviewAt ? next.lastReviewAt.toISOString() : now.toISOString(),
  };
}

export function createNewSrsCard(params: {
  id: string;
  repertoireId: string;
  fromFen: CanonicalFen;
  targetUci: string;
  now?: Date;
}): SrsCardRecord {
  const now = params.now ?? new Date();
  const created = defaultScheduler.newCard({ now });

  return {
    id: params.id,
    repertoireId: params.repertoireId,
    fromFen: toCanonicalFen(params.fromFen),
    targetUci: params.targetUci.trim().toLowerCase(),
    state: 'new',
    stability: created.stability,
    difficulty: created.difficulty,
    elapsedDays: 0,
    scheduledDays: created.scheduledDays,
    reps: created.reps,
    lapses: created.lapses,
    learningSteps: created.learningStep,
    dueAt: created.dueAt.toISOString(),
    lastReviewedAt: null,
  };
}

export function getRetrievability(card: SrsCardRecord, now = new Date()): number {
  if (card.state === 'new' || !card.lastReviewedAt || card.stability <= 0) {
    return 0;
  }
  const elapsedDays = Math.max(
    0,
    defaultScheduler.chrono.difference(new Date(card.lastReviewedAt), now)
  );
  return defaultScheduler.model.forgettingCurve(
    { stability: card.stability, difficulty: card.difficulty },
    elapsedDays
  );
}

export function isCardDue(card: SrsCardRecord, now = new Date()): boolean {
  return new Date(card.dueAt).getTime() <= now.getTime();
}

export function reviewSrsCard(
  card: SrsCardRecord,
  rating: SrsRating,
  now = new Date(),
  options?: SchedulerOptions
): { card: SrsCardRecord; scheduledDays: number; retrievability: number } {
  const scheduler = options ? createOvertureScheduler(options) : defaultScheduler;
  const retrievability = getRetrievability(card, now);
  const result = scheduler.review({
    card: toTsFsrsCard(card),
    grade: rating as Grade,
    now,
  });

  const updated = fromTsFsrsResult(card, result.card, now);
  return {
    card: updated,
    scheduledDays: updated.scheduledDays,
    retrievability,
  };
}

export function previewSrsIntervals(
  card: SrsCardRecord,
  now = new Date(),
  options?: SchedulerOptions
): Record<SrsRating, { dueAt: string; scheduledDays: number }> {
  const scheduler = options ? createOvertureScheduler(options) : defaultScheduler;
  const preview = scheduler.preview({
    card: toTsFsrsCard(card),
    now,
  });

  const out = {} as Record<SrsRating, { dueAt: string; scheduledDays: number }>;
  for (const item of preview) {
    if (
      item.grade === Rating.Again ||
      item.grade === Rating.Hard ||
      item.grade === Rating.Good ||
      item.grade === Rating.Easy
    ) {
      out[item.grade as SrsRating] = {
        dueAt: item.card.dueAt.toISOString(),
        scheduledDays: item.card.scheduledDays,
      };
    }
  }
  return out;
}

export function suggestRating(input: {
  correct: boolean;
  usedHint: boolean;
  elapsedMs: number;
  previousState: SrsState;
}): SrsRating {
  if (!input.correct) return 1; // Again
  if (input.usedHint || input.elapsedMs > 12000) return 2; // Hard
  if (input.previousState === 'review' && input.elapsedMs <= 2500) return 4; // Easy
  return 3; // Good
}
