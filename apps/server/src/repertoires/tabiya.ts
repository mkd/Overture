import {
  RepertoireGraph,
  START_CANONICAL_FEN,
  toCanonicalFen,
  type CanonicalFen,
  type RepertoireMoveEdge,
} from '@overture/core';

export interface ComputedTabiya {
  entryFen: CanonicalFen;
  entryPly: number;
  entryMovesUci: string[];
}

/**
 * Finds the defining tabiya position for an imported opening PGN:
 * walks from the root while there is a single continuation, stopping at the
 * first mainline branch (e.g. Najdorf ply 10 after 5...a6, Ruy Lopez ply 5
 * after 3.Bb5) or capping unbranched single-line imports at ply 6 (move 3).
 */
export function computePgnEntryPosition(
  startFen: string,
  moves: RepertoireMoveEdge[]
): ComputedTabiya {
  let rootFen: CanonicalFen = START_CANONICAL_FEN;
  try {
    rootFen = toCanonicalFen(startFen);
  } catch {
    rootFen = START_CANONICAL_FEN;
  }

  const graph = new RepertoireGraph({
    id: 'tabiya',
    name: 'tabiya',
    side: 'white',
    startFen: rootFen,
    moves,
  });

  const visited = new Set<string>([graph.startFen]);
  let path: Array<{ fen: CanonicalFen; uci: string }> = [];
  let curFen: CanonicalFen = graph.startFen;
  let hitBranch = false;

  while (path.length < 12) {
    const outgoing = graph.getOutgoingMoves(curFen);
    if (outgoing.length === 0) {
      break;
    }
    if (outgoing.length > 1) {
      hitBranch = true;
      break;
    }
    const edge = outgoing[0]!;
    if (visited.has(edge.toFen)) {
      break;
    }
    path.push({ fen: edge.toFen, uci: edge.uci });
    visited.add(edge.toFen);
    curFen = edge.toFen;
  }

  if (!hitBranch && path.length > 6) {
    path = path.slice(0, 6);
  }

  const entryFen = path[path.length - 1]?.fen ?? graph.startFen;
  return {
    entryFen,
    entryPly: path.length,
    entryMovesUci: path.map(p => p.uci),
  };
}
