import { describe, expect, test } from 'bun:test';
import {
  START_CANONICAL_FEN,
  createNewSrsCard,
  getRetrievability,
  isCardDue,
  previewSrsIntervals,
  reviewSrsCard,
  suggestRating,
} from '../src';

describe('FSRS-6 scheduling', () => {
  test('new card progresses cleanly through Good reviews and increases stability', () => {
    const t0 = new Date('2026-06-01T08:00:00.000Z');
    const card = createNewSrsCard({
      id: 'c1',
      repertoireId: 'rep1',
      fromFen: START_CANONICAL_FEN,
      targetUci: 'e2e4',
      now: t0,
    });

    expect(card.state).toBe('new');
    expect(card.reps).toBe(0);
    expect(isCardDue(card, t0)).toBe(true);
    expect(getRetrievability(card, t0)).toBe(0);

    const step1 = reviewSrsCard(card, 3, t0); // Good
    expect(step1.card.state).toBe('learning');
    expect(step1.card.reps).toBe(1);
    expect(step1.card.stability).toBeGreaterThan(0);

    const t1 = new Date(step1.card.dueAt);
    const step2 = reviewSrsCard(step1.card, 3, t1); // Good again -> graduates to review
    expect(step2.card.state).toBe('review');
    expect(step2.scheduledDays).toBeGreaterThanOrEqual(1);

    const t2 = new Date(step2.card.dueAt);
    const step3 = reviewSrsCard(step2.card, 3, t2);
    expect(step3.card.stability).toBeGreaterThan(step2.card.stability);
    expect(step3.scheduledDays).toBeGreaterThan(step2.scheduledDays);
  });

  test('lapsing a review card with Again increments lapses and lowers stability', () => {
    const t0 = new Date('2026-06-01T08:00:00.000Z');
    let card = createNewSrsCard({
      id: 'c2',
      repertoireId: 'rep1',
      fromFen: START_CANONICAL_FEN,
      targetUci: 'd2d4',
      now: t0,
    });

    card = reviewSrsCard(card, 4, t0).card; // Easy -> review
    const reviewTime = new Date(card.dueAt);
    const beforeStability = card.stability;

    const lapsed = reviewSrsCard(card, 1, reviewTime); // Again
    expect(lapsed.card.lapses).toBe(1);
    expect(lapsed.card.state).toBe('relearning');
    expect(lapsed.card.stability).toBeLessThan(beforeStability);
  });

  test('previewSrsIntervals & retrievability behave monotonically', () => {
    const t0 = new Date('2026-06-01T08:00:00.000Z');
    const card = createNewSrsCard({
      id: 'c3',
      repertoireId: 'rep1',
      fromFen: START_CANONICAL_FEN,
      targetUci: 'c2c4',
      now: t0,
    });

    const graduated = reviewSrsCard(card, 4, t0).card;
    const preview = previewSrsIntervals(graduated, new Date(graduated.dueAt));

    expect(preview[1]).toBeDefined();
    expect(preview[2]).toBeDefined();
    expect(preview[3]).toBeDefined();
    expect(preview[4]).toBeDefined();
    expect(preview[4].scheduledDays).toBeGreaterThanOrEqual(preview[3].scheduledDays);
    expect(preview[3].scheduledDays).toBeGreaterThanOrEqual(preview[2].scheduledDays);

    const r1 = getRetrievability(graduated, new Date(t0.getTime() + 86400_000));
    const r5 = getRetrievability(graduated, new Date(t0.getTime() + 5 * 86400_000));
    expect(r1).toBeGreaterThan(r5);
  });

  test('suggestRating maps response quality cleanly', () => {
    expect(suggestRating({ correct: false, usedHint: false, elapsedMs: 1000, previousState: 'review' })).toBe(1);
    expect(suggestRating({ correct: true, usedHint: true, elapsedMs: 1500, previousState: 'review' })).toBe(2);
    expect(suggestRating({ correct: true, usedHint: false, elapsedMs: 15000, previousState: 'learning' })).toBe(2);
    expect(suggestRating({ correct: true, usedHint: false, elapsedMs: 3000, previousState: 'learning' })).toBe(3);
    expect(suggestRating({ correct: true, usedHint: false, elapsedMs: 1800, previousState: 'review' })).toBe(4);
  });
});
