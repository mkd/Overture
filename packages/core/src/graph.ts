import { START_CANONICAL_FEN, applyMove, isPlayerTurn, sideToMove, toCanonicalFen, toFullFen } from './fen';
import type {
  CanonicalFen,
  RepertoireChapter,
  RepertoireGraphData,
  RepertoireMetrics,
  RepertoireMoveEdge,
  Side,
  SrsCardRecord,
} from './types';

function edgeKey(fromFen: CanonicalFen, uci: string): string {
  return `${fromFen}|${uci.toLowerCase()}`;
}

export class RepertoireGraph {
  readonly id: string;
  readonly name: string;
  readonly side: Side;
  readonly startFen: CanonicalFen;
  readonly chapters: RepertoireChapter[];
  readonly moves: RepertoireMoveEdge[];

  private readonly outgoing = new Map<CanonicalFen, RepertoireMoveEdge[]>();
  private readonly incoming = new Map<CanonicalFen, RepertoireMoveEdge[]>();
  private readonly edgeByKey = new Map<string, RepertoireMoveEdge>();

  constructor(data: RepertoireGraphData) {
    this.id = data.id;
    this.name = data.name;
    this.side = data.side;
    this.startFen = toCanonicalFen(data.startFen ?? START_CANONICAL_FEN);
    this.chapters = (data.chapters ?? []).map(chapter => ({
      ...chapter,
      entryFen: toCanonicalFen(chapter.entryFen),
      entryMovesUci: chapter.entryMovesUci.map(u => u.toLowerCase()),
    }));

    for (const rawEdge of data.moves) {
      const fromFen = toCanonicalFen(rawEdge.fromFen);
      const toFen = toCanonicalFen(rawEdge.toFen);
      const uci = rawEdge.uci.trim().toLowerCase();
      const key = edgeKey(fromFen, uci);

      const normalized: RepertoireMoveEdge = {
        ...rawEdge,
        repertoireId: rawEdge.repertoireId || this.id,
        fromFen,
        toFen,
        uci,
      };

      const existing = this.edgeByKey.get(key);
      if (!existing) {
        this.edgeByKey.set(key, normalized);
      } else {
        const preferred = normalized.priority < existing.priority ? normalized : existing;
        const secondary = preferred === normalized ? existing : normalized;
        this.edgeByKey.set(key, {
          ...preferred,
          comment: preferred.comment || secondary.comment,
          nags: preferred.nags?.length ? preferred.nags : secondary.nags,
          arrows: preferred.arrows?.length ? preferred.arrows : secondary.arrows,
        });
      }
    }

    this.moves = Array.from(this.edgeByKey.values()).sort(
      (a, b) => a.priority - b.priority || a.san.localeCompare(b.san)
    );

    for (const edge of this.moves) {
      const outList = this.outgoing.get(edge.fromFen);
      if (outList) {
        outList.push(edge);
      } else {
        this.outgoing.set(edge.fromFen, [edge]);
      }

      const inList = this.incoming.get(edge.toFen);
      if (inList) {
        inList.push(edge);
      } else {
        this.incoming.set(edge.toFen, [edge]);
      }
    }
  }

  getEdge(fromFen: string, uci: string): RepertoireMoveEdge | undefined {
    return this.edgeByKey.get(edgeKey(toCanonicalFen(fromFen), uci));
  }

  getOutgoingMoves(fen: string): RepertoireMoveEdge[] {
    return this.outgoing.get(toCanonicalFen(fen)) ?? [];
  }

  getIncomingMoves(fen: string): RepertoireMoveEdge[] {
    return this.incoming.get(toCanonicalFen(fen)) ?? [];
  }

  getPlayerMoves(fen: string): RepertoireMoveEdge[] {
    const canon = toCanonicalFen(fen);
    if (!isPlayerTurn(canon, this.side)) return [];
    return this.outgoing.get(canon) ?? [];
  }

  getAcceptableUcis(fen: string): string[] {
    return this.getPlayerMoves(fen).map(edge => edge.uci);
  }

  getTranspositionParents(fen: string): RepertoireMoveEdge[] {
    const inc = this.getIncomingMoves(fen);
    return inc.length > 1 ? inc : [];
  }

  getReachableFens(entryFen?: string): Set<CanonicalFen> {
    const start = toCanonicalFen(entryFen ?? this.startFen);
    const visited = new Set<CanonicalFen>([start]);
    const queue: CanonicalFen[] = [start];

    let idx = 0;
    while (idx < queue.length) {
      const fen = queue[idx++];
      if (!fen) continue;
      for (const edge of this.outgoing.get(fen) ?? []) {
        if (!visited.has(edge.toFen)) {
          visited.add(edge.toFen);
          queue.push(edge.toFen);
        }
      }
    }
    return visited;
  }

  getAllPlayerEdges(entryFen?: string): RepertoireMoveEdge[] {
    const reachable = this.getReachableFens(entryFen);
    return this.moves.filter(
      edge => reachable.has(edge.fromFen) && isPlayerTurn(edge.fromFen, this.side)
    );
  }

  findShortestPathToFen(targetFen: string, entryFen?: string): RepertoireMoveEdge[] | null {
    const start = toCanonicalFen(entryFen ?? this.startFen);
    const target = toCanonicalFen(targetFen);
    if (start === target) return [];

    const visited = new Set<CanonicalFen>([start]);
    const parentEdge = new Map<CanonicalFen, RepertoireMoveEdge>();
    const queue: CanonicalFen[] = [start];

    let idx = 0;
    while (idx < queue.length) {
      const current = queue[idx++];
      if (!current) continue;
      for (const edge of this.outgoing.get(current) ?? []) {
        if (visited.has(edge.toFen)) continue;
        visited.add(edge.toFen);
        parentEdge.set(edge.toFen, edge);
        if (edge.toFen === target) {
          const path: RepertoireMoveEdge[] = [];
          let cursor = target;
          while (cursor !== start) {
            const step = parentEdge.get(cursor);
            if (!step) break;
            path.push(step);
            cursor = step.fromFen;
          }
          return path.reverse();
        }
        queue.push(edge.toFen);
      }
    }
    return null;
  }

  enumerateLeafLines(entryFen?: string, maxDepth = 40): RepertoireMoveEdge[][] {
    const start = toCanonicalFen(entryFen ?? this.startFen);
    if ((this.outgoing.get(start) ?? []).length === 0) {
      return [];
    }

    const lines: RepertoireMoveEdge[][] = [];
    const visitedInPath = new Set<CanonicalFen>([start]);
    const stack: RepertoireMoveEdge[] = [];

    const dfs = (currentFen: CanonicalFen): void => {
      const candidates = (this.outgoing.get(currentFen) ?? []).filter(
        edge => !visitedInPath.has(edge.toFen)
      );

      if (candidates.length === 0 || stack.length >= maxDepth) {
        if (stack.length > 0) {
          lines.push([...stack]);
        }
        return;
      }

      for (const edge of candidates) {
        visitedInPath.add(edge.toFen);
        stack.push(edge);
        dfs(edge.toFen);
        stack.pop();
        visitedInPath.delete(edge.toFen);
      }
    };

    dfs(start);
    return lines;
  }

  computeMetrics(
    cards: SrsCardRecord[],
    now = new Date(),
    masteryStabilityDays = 7
  ): RepertoireMetrics {
    const nowMs = now.getTime();
    const cardByKey = new Map<string, SrsCardRecord>();

    for (const card of cards) {
      if (card.repertoireId !== this.id) continue;
      cardByKey.set(edgeKey(toCanonicalFen(card.fromFen), card.targetUci), card);
    }

    const playerEdges = this.getAllPlayerEdges(this.startFen);
    let movesDue = 0;
    let newMoves = 0;
    let positionsMastered = 0;

    for (const edge of playerEdges) {
      const card = cardByKey.get(edgeKey(edge.fromFen, edge.uci));
      if (!card) {
        movesDue++;
        newMoves++;
        continue;
      }
      if (new Date(card.dueAt).getTime() <= nowMs) {
        movesDue++;
      }
      if (card.state === 'new') {
        newMoves++;
      }
      if (card.state === 'review' && card.stability >= masteryStabilityDays) {
        positionsMastered++;
      }
    }

    const lines = this.enumerateLeafLines(this.startFen);
    let linesMemorized = 0;

    for (const line of lines) {
      const playerLineEdges = line.filter(edge => isPlayerTurn(edge.fromFen, this.side));
      if (playerLineEdges.length === 0) continue;

      const allMastered = playerLineEdges.every(edge => {
        const card = cardByKey.get(edgeKey(edge.fromFen, edge.uci));
        return (
          card !== undefined &&
          card.state === 'review' &&
          card.stability >= masteryStabilityDays
        );
      });

      if (allMastered) {
        linesMemorized++;
      }
    }

    return {
      totalPlayerMoves: playerEdges.length,
      movesDue,
      newMoves,
      positionsMastered,
      linesTotal: lines.length,
      linesMemorized,
    };
  }
}

type PgnToken =
  | { type: 'comment'; value: string }
  | { type: 'nag'; value: number }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'result' }
  | { type: 'san'; value: string; suffixNags: number[] };

const SUFFIX_NAG_MAP: Record<string, number> = {
  '!': 1,
  '?': 2,
  '!!': 3,
  '??': 4,
  '!?': 5,
  '?!': 6,
};

const RESULT_MARKERS = new Set(['1-0', '0-1', '1/2-1/2', '*']);
const MOVE_NUMBER_RE = /^\d+\.+$/;

function tokenizePgnMovetext(movetext: string): PgnToken[] {
  const tokens: PgnToken[] = [];
  let i = 0;

  while (i < movetext.length) {
    const ch = movetext[i];
    if (!ch) break;

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '{') {
      const end = movetext.indexOf('}', i + 1);
      if (end === -1) {
        tokens.push({ type: 'comment', value: movetext.slice(i + 1).trim() });
        break;
      }
      const comment = movetext.slice(i + 1, end).trim();
      if (comment) {
        tokens.push({ type: 'comment', value: comment });
      }
      i = end + 1;
      continue;
    }

    if (ch === ';') {
      const end = movetext.indexOf('\n', i + 1);
      i = end === -1 ? movetext.length : end + 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }

    if (ch === '$') {
      let j = i + 1;
      while (j < movetext.length && /\d/.test(movetext[j] ?? '')) {
        j++;
      }
      const num = Number.parseInt(movetext.slice(i + 1, j), 10);
      if (Number.isFinite(num)) {
        tokens.push({ type: 'nag', value: num });
      }
      i = j;
      continue;
    }

    let j = i;
    while (j < movetext.length && !/[\s{}();$]/.test(movetext[j] ?? '')) {
      j++;
    }
    const word = movetext.slice(i, j);
    i = j;

    if (!word || MOVE_NUMBER_RE.test(word)) {
      continue;
    }

    if (RESULT_MARKERS.has(word)) {
      tokens.push({ type: 'result' });
      continue;
    }

    // Handle attached move numbers like "1.e4" or "12...Nf6"
    const strippedMoveNum = word.replace(/^\d+\.+/, '');
    if (!strippedMoveNum) continue;

    const suffixMatch = strippedMoveNum.match(/([!?]+)$/);
    const suffix = suffixMatch?.[1] ?? '';
    const san = suffix ? strippedMoveNum.slice(0, -suffix.length) : strippedMoveNum;
    const suffixNag = suffix ? SUFFIX_NAG_MAP[suffix] : undefined;

    if (san) {
      tokens.push({
        type: 'san',
        value: san,
        suffixNags: suffixNag ? [suffixNag] : [],
      });
    }
  }

  return tokens;
}

export function parsePgnToEdges(
  pgn: string,
  repertoireId: string
): { startFen: CanonicalFen; moves: RepertoireMoveEdge[]; warnings: string[] } {
  const warnings: string[] = [];
  const cleaned = pgn.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

  // Split multi-game PGN text into chunks when header blocks start mid-file, or parse single/multi-result games
  const chunks = cleaned
    .split(/\n(?=\s*\[Event\s+")/i)
    .map(chunk => chunk.trim())
    .filter(Boolean);

  let primaryStartFen: CanonicalFen = START_CANONICAL_FEN;
  const edges = new Map<string, RepertoireMoveEdge>();
  const siblingCount = new Map<CanonicalFen, number>();
  let edgeSeq = 0;

  interface Frame {
    currentFen: CanonicalFen;
    lastFromFen: CanonicalFen | null;
    lastEdgeKey: string | null;
    broken: boolean;
  }

  chunks.forEach((chunk, chunkIdx) => {
    let chunkStartFen: CanonicalFen = START_CANONICAL_FEN;
    const headerRe = /^\s*\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm;
    let lastHeaderEnd = 0;

    for (const match of chunk.matchAll(headerRe)) {
      const tag = match[1];
      const value = match[2]?.replace(/\\"/g, '"') ?? '';
      lastHeaderEnd = (match.index ?? 0) + match[0].length;
      if (tag === 'FEN') {
        try {
          chunkStartFen = toCanonicalFen(value);
        } catch {
          warnings.push(`Invalid [FEN] header "${value}", falling back to standard starting position.`);
          chunkStartFen = START_CANONICAL_FEN;
        }
      }
    }

    if (chunkIdx === 0) {
      primaryStartFen = chunkStartFen;
    }

    const movetext = chunk.slice(lastHeaderEnd);
    const tokens = tokenizePgnMovetext(movetext);

    const stack: Frame[] = [
      { currentFen: chunkStartFen, lastFromFen: null, lastEdgeKey: null, broken: false },
    ];

    for (const token of tokens) {
      const top = stack[stack.length - 1];
      if (!top) break;

      if (token.type === 'result') {
        // Reset stack cleanly so multiple un-headered games in one PGN file also merge into the DAG
        stack.length = 0;
        stack.push({
          currentFen: chunkStartFen,
          lastFromFen: null,
          lastEdgeKey: null,
          broken: false,
        });
        continue;
      }

      if (token.type === 'lparen') {
        const branchStartFen = top.lastFromFen ?? top.currentFen;
        stack.push({
          currentFen: branchStartFen,
          lastFromFen: null,
          lastEdgeKey: null,
          broken: false,
        });
        continue;
      }

      if (token.type === 'rparen') {
        if (stack.length > 1) {
          stack.pop();
        } else {
          warnings.push('Unmatched closing parenthesis ")" in PGN.');
        }
        continue;
      }

      if (top.broken) {
        continue;
      }

      if (token.type === 'comment') {
        if (top.lastEdgeKey) {
          const edge = edges.get(top.lastEdgeKey);
          if (edge) {
            edge.comment = edge.comment ? `${edge.comment}\n${token.value}` : token.value;
          }
        }
        continue;
      }

      if (token.type === 'nag') {
        if (top.lastEdgeKey) {
          const edge = edges.get(top.lastEdgeKey);
          if (edge) {
            const existingNags = edge.nags ?? [];
            if (!existingNags.includes(token.value)) {
              edge.nags = [...existingNags, token.value];
            }
          }
        }
        continue;
      }

      const played = applyMove(top.currentFen, token.value);
      if (!played) {
        warnings.push(`Illegal or unrecognized move "${token.value}" from "${top.currentFen}".`);
        top.broken = true;
        continue;
      }

      const key = edgeKey(played.fromFen, played.uci);
      let edge = edges.get(key);
      if (!edge) {
        const priority = siblingCount.get(played.fromFen) ?? 0;
        siblingCount.set(played.fromFen, priority + 1);
        edgeSeq++;
        edge = {
          id: `${repertoireId}_e_${edgeSeq}`,
          repertoireId,
          fromFen: played.fromFen,
          uci: played.uci,
          san: played.san,
          toFen: played.toFen,
          priority,
        };
        if (token.suffixNags.length > 0) {
          edge.nags = [...token.suffixNags];
        }
        edges.set(key, edge);
      } else if (token.suffixNags.length > 0) {
        const existingNags = edge.nags ?? [];
        for (const nag of token.suffixNags) {
          if (!existingNags.includes(nag)) {
            existingNags.push(nag);
          }
        }
        edge.nags = existingNags;
      }

      top.lastFromFen = played.fromFen;
      top.lastEdgeKey = key;
      top.currentFen = played.toFen;
    }
  });

  return {
    startFen: primaryStartFen,
    moves: Array.from(edges.values()).sort(
      (a, b) => a.priority - b.priority || a.san.localeCompare(b.san)
    ),
    warnings,
  };
}

export function exportGraphToPgn(
  graph: RepertoireGraph,
  options?: { event?: string; entryFen?: CanonicalFen }
): string {
  const entryFen = toCanonicalFen(options?.entryFen ?? graph.startFen);
  const eventName = (options?.event ?? graph.name).replace(/"/g, '\\"');
  const headers: string[] = [`[Event "${eventName}"]`];

  if (entryFen !== START_CANONICAL_FEN) {
    headers.push('[SetUp "1"]');
    headers.push(`[FEN "${toFullFen(entryFen)}"]`);
  }

  const visited = new Set<CanonicalFen>([entryFen]);

  const formatSingleEdge = (
    edge: RepertoireMoveEdge,
    moveNumber: number,
    isWhite: boolean,
    forceNumber: boolean
  ): string => {
    const parts: string[] = [];
    if (isWhite) {
      parts.push(`${moveNumber}. ${edge.san}`);
    } else if (forceNumber) {
      parts.push(`${moveNumber}... ${edge.san}`);
    } else {
      parts.push(edge.san);
    }

    if (edge.nags?.length) {
      for (const nag of edge.nags) {
        parts.push(`$${nag}`);
      }
    }
    if (edge.comment?.trim()) {
      const sanitizedComment = edge.comment.trim().replace(/[{}]/g, '');
      parts.push(`{ ${sanitizedComment} }`);
    }
    return parts.join(' ');
  };

  const renderLine = (
    fen: CanonicalFen,
    moveNumber: number,
    forceNumber: boolean
  ): string => {
    const candidates = graph
      .getOutgoingMoves(fen)
      .filter(edge => !visited.has(edge.toFen));

    const main = candidates[0];
    if (!main) return '';

    const isWhite = sideToMove(fen) === 'white';
    const nextMoveNumber = isWhite ? moveNumber : moveNumber + 1;

    const tokens: string[] = [formatSingleEdge(main, moveNumber, isWhite, forceNumber)];
    const hasMainComment = Boolean(main.comment?.trim());
    const sidelines = candidates.slice(1);

    for (const alt of sidelines) {
      visited.add(alt.toFen);
      const altHead = formatSingleEdge(alt, moveNumber, isWhite, true);
      const altTail = renderLine(alt.toFen, nextMoveNumber, false);
      visited.delete(alt.toFen);
      tokens.push(altTail ? `(${altHead} ${altTail})` : `(${altHead})`);
    }

    visited.add(main.toFen);
    const shouldForceNext = !isWhite ? false : sidelines.length > 0 || hasMainComment;
    const continuation = renderLine(main.toFen, nextMoveNumber, shouldForceNext);
    visited.delete(main.toFen);

    if (continuation) {
      tokens.push(continuation);
    }

    return tokens.join(' ');
  };

  const body = renderLine(entryFen, 1, true);
  const movetext = body ? `${body} *` : '*';
  return `${headers.join('\n')}\n\n${movetext}`;
}
