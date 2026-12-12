import { isPlayerTurn, toCanonicalFen } from './fen';
import { isCardDue } from './fsrs';
import type { RepertoireGraph } from './graph';
import type {
  CanonicalFen,
  DrillSequence,
  DrillStep,
  PlayedMoveInfo,
  RepertoireMoveEdge,
  SessionDurationMinutes,
  SrsCardRecord,
} from './types';

function edgeKey(fromFen: CanonicalFen, uci: string): string {
  return `${fromFen}|${uci.toLowerCase()}`;
}

export function estimateTargetReps(durationMinutes: SessionDurationMinutes): number {
  switch (durationMinutes) {
    case 5:
      return 18;
    case 10:
      return 36;
    case 15:
      return 54;
  }
}

export function evaluateDrillAttempt(
  step: DrillStep,
  playedUci: string
): 'correct' | 'alternate' | 'wrong' {
  const normalized = playedUci.trim().toLowerCase();
  if (normalized === step.targetUci.toLowerCase()) {
    return 'correct';
  }
  if (step.acceptableUcis.some(uci => uci.toLowerCase() === normalized)) {
    return 'alternate';
  }
  return 'wrong';
}

export interface BuildDrillSessionParams {
  graph: RepertoireGraph;
  cards: SrsCardRecord[];
  now?: Date;
  durationMinutes?: SessionDurationMinutes;
  maxReps?: number;
  chapterEntryFen?: CanonicalFen;
  includeNew?: boolean;
  leadInPlies?: number;
  maxChainLength?: 1 | 2 | 3;
}

interface Candidate {
  card: SrsCardRecord;
  edge: RepertoireMoveEdge;
  depthFromEntry: number;
  isNew: boolean;
  dueMs: number;
}

function computeDepthsFromEntry(graph: RepertoireGraph, entryFen: CanonicalFen): Map<CanonicalFen, number> {
  const depths = new Map<CanonicalFen, number>([[entryFen, 0]]);
  const queue: CanonicalFen[] = [entryFen];

  let idx = 0;
  while (idx < queue.length) {
    const fen = queue[idx++];
    if (!fen) continue;
    const d = depths.get(fen) ?? 0;
    for (const edge of graph.getOutgoingMoves(fen)) {
      if (!depths.has(edge.toFen)) {
        depths.set(edge.toFen, d + 1);
        queue.push(edge.toFen);
      }
    }
  }
  return depths;
}

function toPlayedMoveInfo(edge: RepertoireMoveEdge): PlayedMoveInfo {
  return {
    uci: edge.uci,
    san: edge.san,
    fromFen: edge.fromFen,
    toFen: edge.toFen,
  };
}

export function buildDrillSession(params: BuildDrillSessionParams): DrillSequence[] {
  const {
    graph,
    cards,
    now = new Date(),
    durationMinutes = 10,
    includeNew = true,
    leadInPlies = 2,
  } = params;

  const entryFen = toCanonicalFen(params.chapterEntryFen ?? graph.startFen);
  const maxChain = Math.min(3, Math.max(1, params.maxChainLength ?? 3));
  const targetReps = Math.max(1, params.maxReps ?? estimateTargetReps(durationMinutes));
  const safeLeadIn = Math.max(0, leadInPlies);

  const depths = computeDepthsFromEntry(graph, entryFen);
  const cardByKey = new Map<string, SrsCardRecord>();
  for (const card of cards) {
    if (card.repertoireId !== graph.id) continue;
    cardByKey.set(edgeKey(toCanonicalFen(card.fromFen), card.targetUci), card);
  }

  const dueReviewCandidates: Candidate[] = [];
  const newCandidates: Candidate[] = [];

  for (const [key, card] of cardByKey.entries()) {
    const [fromFen, targetUci] = key.split('|');
    if (!fromFen || !targetUci) continue;

    const depth = depths.get(fromFen);
    if (depth === undefined) continue;
    if (!isPlayerTurn(fromFen, graph.side)) continue;

    const edge = graph.getEdge(fromFen, targetUci);
    if (!edge) continue;

    if (!isCardDue(card, now)) continue;

    const candidate: Candidate = {
      card,
      edge,
      depthFromEntry: depth,
      isNew: card.state === 'new',
      dueMs: new Date(card.dueAt).getTime(),
    };

    if (candidate.isNew) {
      if (includeNew) {
        newCandidates.push(candidate);
      }
    } else {
      dueReviewCandidates.push(candidate);
    }
  }

  // Due reviews first (most overdue first), then new cards (shallowest ply first)
  dueReviewCandidates.sort(
    (a, b) => a.dueMs - b.dueMs || a.depthFromEntry - b.depthFromEntry || a.edge.priority - b.edge.priority
  );
  newCandidates.sort(
    (a, b) => a.depthFromEntry - b.depthFromEntry || a.edge.priority - b.edge.priority || a.edge.san.localeCompare(b.edge.san)
  );

  const orderedCandidates = [...dueReviewCandidates, ...newCandidates];
  if (orderedCandidates.length === 0) return [];

  const candidateByKey = new Map<string, Candidate>();
  const candidateListByFen = new Map<CanonicalFen, Candidate[]>();

  for (const candidate of orderedCandidates) {
    const key = edgeKey(candidate.edge.fromFen, candidate.edge.uci);
    candidateByKey.set(key, candidate);
    const list = candidateListByFen.get(candidate.edge.fromFen);
    if (list) {
      list.push(candidate);
    } else {
      candidateListByFen.set(candidate.edge.fromFen, [candidate]);
    }
  }

  const consumed = new Set<string>();
  const sequences: DrillSequence[] = [];
  let totalSteps = 0;

  for (const seed of orderedCandidates) {
    if (totalSteps >= targetReps) break;

    const seedKey = edgeKey(seed.edge.fromFen, seed.edge.uci);
    if (consumed.has(seedKey)) continue;

    consumed.add(seedKey);

    const shortestPath = graph.findShortestPathToFen(seed.edge.fromFen, entryFen) ?? [];
    const leadInEdges = safeLeadIn > 0 ? shortestPath.slice(-safeLeadIn) : [];
    const leadInMoves = leadInEdges.map(toPlayedMoveInfo);
    const startFen = leadInMoves[0]?.fromFen ?? seed.edge.fromFen;

    const steps: DrillStep[] = [
      {
        cardId: seed.card.id,
        fromFen: seed.edge.fromFen,
        targetUci: seed.edge.uci,
        targetSan: seed.edge.san,
        acceptableUcis: graph.getAcceptableUcis(seed.edge.fromFen),
      },
    ];
    totalSteps++;

    let lastPlayerEdge = seed.edge;

    while (steps.length < maxChain && totalSteps < targetReps) {
      const oppReplies = graph.getOutgoingMoves(lastPlayerEdge.toFen);
      let nextCandidate: Candidate | undefined;
      let matchingOppEdge: RepertoireMoveEdge | undefined;

      for (const oppEdge of oppReplies) {
        const followUps = candidateListByFen.get(oppEdge.toFen) ?? [];
        const available = followUps.find(c => !consumed.has(edgeKey(c.edge.fromFen, c.edge.uci)));
        if (available) {
          nextCandidate = available;
          matchingOppEdge = oppEdge;
          break;
        }
      }

      if (!nextCandidate || !matchingOppEdge) {
        break;
      }

      consumed.add(edgeKey(nextCandidate.edge.fromFen, nextCandidate.edge.uci));
      steps.push({
        cardId: nextCandidate.card.id,
        fromFen: nextCandidate.edge.fromFen,
        targetUci: nextCandidate.edge.uci,
        targetSan: nextCandidate.edge.san,
        acceptableUcis: graph.getAcceptableUcis(nextCandidate.edge.fromFen),
        opponentReplyBefore: toPlayedMoveInfo(matchingOppEdge),
      });
      totalSteps++;
      lastPlayerEdge = nextCandidate.edge;
    }

    sequences.push({
      id: `seq_${seed.card.id}`,
      repertoireId: graph.id,
      side: graph.side,
      startFen,
      leadInMoves,
      steps,
    });
  }

  return sequences;
}
