import { applyMove, sideToMove, toCanonicalFen } from '@overture/core';
import type { EngineAnalysisLine, EngineAnalysisResult, WdlStats } from '../context';

export interface ParsedUciInfo {
  multipv: number;
  depth: number;
  seldepth: number;
  scoreSideCp: number | null;
  scoreSideMate: number | null;
  scoreWhiteCp: number | null;
  scoreWhiteMate: number | null;
  isBound: boolean;
  wdlSide: WdlStats | null;
  wdlWhite: WdlStats | null;
  nodes: number;
  nps: number;
  timeMs: number;
  pvUci: string[];
}

function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

export function parseUciInfoLine(line: string, canonicalFen: string): ParsedUciInfo | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('info ')) return null;

  const tokens = trimmed.split(/\s+/);
  let depth: number | null = null;
  let seldepth = 0;
  let multipv = 1;
  let scoreSideCp: number | null = null;
  let scoreSideMate: number | null = null;
  let isBound = false;
  let wdlSide: WdlStats | null = null;
  let nodes = 0;
  let nps = 0;
  let timeMs = 0;
  let pvUci: string[] = [];

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;

    if (tok === 'string') {
      return null;
    }
    if (tok === 'depth' && i + 1 < tokens.length) {
      const val = Number.parseInt(tokens[++i] ?? '', 10);
      if (Number.isFinite(val)) depth = val;
    } else if (tok === 'seldepth' && i + 1 < tokens.length) {
      const val = Number.parseInt(tokens[++i] ?? '', 10);
      if (Number.isFinite(val)) seldepth = val;
    } else if (tok === 'multipv' && i + 1 < tokens.length) {
      const val = Number.parseInt(tokens[++i] ?? '', 10);
      if (Number.isFinite(val) && val >= 1) multipv = val;
    } else if (tok === 'nodes' && i + 1 < tokens.length) {
      const val = Number.parseInt(tokens[++i] ?? '', 10);
      if (Number.isFinite(val)) nodes = val;
    } else if (tok === 'nps' && i + 1 < tokens.length) {
      const val = Number.parseInt(tokens[++i] ?? '', 10);
      if (Number.isFinite(val)) nps = val;
    } else if (tok === 'time' && i + 1 < tokens.length) {
      const val = Number.parseInt(tokens[++i] ?? '', 10);
      if (Number.isFinite(val)) timeMs = val;
    } else if (tok === 'score' && i + 2 < tokens.length) {
      const kind = tokens[i + 1];
      const rawScore = Number.parseInt(tokens[i + 2] ?? '', 10);
      if (Number.isFinite(rawScore)) {
        if (kind === 'cp') {
          scoreSideCp = rawScore;
          scoreSideMate = null;
        } else if (kind === 'mate') {
          scoreSideMate = rawScore;
          scoreSideCp = null;
        }
      }
      i += 2;
      while (
        i + 1 < tokens.length &&
        (tokens[i + 1] === 'lowerbound' || tokens[i + 1] === 'upperbound')
      ) {
        isBound = true;
        i++;
      }
    } else if (tok === 'lowerbound' || tok === 'upperbound') {
      isBound = true;
    } else if (tok === 'wdl' && i + 3 < tokens.length) {
      const w = Number.parseInt(tokens[i + 1] ?? '', 10);
      const d = Number.parseInt(tokens[i + 2] ?? '', 10);
      const l = Number.parseInt(tokens[i + 3] ?? '', 10);
      if (Number.isFinite(w) && Number.isFinite(d) && Number.isFinite(l)) {
        wdlSide = { win: w, draw: d, loss: l };
      }
      i += 3;
    } else if (tok === 'pv') {
      pvUci = tokens.slice(i + 1).filter(Boolean);
      break;
    }
  }

  if (depth === null || (scoreSideCp === null && scoreSideMate === null)) {
    return null;
  }

  const isWhiteTurn = sideToMove(canonicalFen) === 'white';
  const scoreWhiteCp =
    scoreSideCp === null ? null : isWhiteTurn ? scoreSideCp : normalizeZero(-scoreSideCp);
  const scoreWhiteMate =
    scoreSideMate === null ? null : isWhiteTurn ? scoreSideMate : normalizeZero(-scoreSideMate);

  const wdlWhite: WdlStats | null = wdlSide
    ? isWhiteTurn
      ? { ...wdlSide }
      : { win: wdlSide.loss, draw: wdlSide.draw, loss: wdlSide.win }
    : null;

  return {
    multipv,
    depth,
    seldepth: seldepth || depth,
    scoreSideCp,
    scoreSideMate,
    scoreWhiteCp,
    scoreWhiteMate,
    isBound,
    wdlSide,
    wdlWhite,
    nodes,
    nps,
    timeMs,
    pvUci,
  };
}

export function pvUciToSan(canonicalFen: string, pvUci: readonly string[]): string[] {
  const pvSan: string[] = [];
  let cursorFen = toCanonicalFen(canonicalFen);

  for (const uci of pvUci) {
    const moved = applyMove(cursorFen, uci);
    if (!moved) break;
    pvSan.push(moved.san);
    cursorFen = moved.toFen;
  }

  return pvSan;
}

export function parseBestMoveLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('bestmove ')) return null;
  const move = trimmed.split(/\s+/)[1];
  if (!move || move === '(none)' || move === '0000') return null;
  return move.toLowerCase();
}

export function collectBestLines(params: {
  infoLines: readonly string[];
  bestmoveLine: string;
  canonicalFen: string;
  engineVersion: string;
  requestedDepth: number;
  requestedMultiPv: number;
}): EngineAnalysisResult {
  const canonicalFen = toCanonicalFen(params.canonicalFen);
  const exactByMultiPv = new Map<number, ParsedUciInfo>();
  const anyByMultiPv = new Map<number, ParsedUciInfo>();

  for (const rawLine of params.infoLines) {
    const parsed = parseUciInfoLine(rawLine, canonicalFen);
    if (!parsed || parsed.multipv > params.requestedMultiPv) continue;

    const prevAny = anyByMultiPv.get(parsed.multipv);
    if (!prevAny || parsed.depth >= prevAny.depth) {
      anyByMultiPv.set(parsed.multipv, parsed);
    }

    if (!parsed.isBound) {
      const prevExact = exactByMultiPv.get(parsed.multipv);
      if (!prevExact || parsed.depth >= prevExact.depth) {
        exactByMultiPv.set(parsed.multipv, parsed);
      }
    }
  }

  const lines: EngineAnalysisLine[] = [];
  for (let pvIdx = 1; pvIdx <= params.requestedMultiPv; pvIdx++) {
    const chosen = exactByMultiPv.get(pvIdx) ?? anyByMultiPv.get(pvIdx);
    if (!chosen) continue;

    lines.push({
      multipv: chosen.multipv,
      depth: chosen.depth,
      seldepth: chosen.seldepth,
      scoreWhiteCp: chosen.scoreWhiteCp,
      scoreWhiteMate: chosen.scoreWhiteMate,
      scoreSideCp: chosen.scoreSideCp,
      scoreSideMate: chosen.scoreSideMate,
      wdlWhite: chosen.wdlWhite,
      wdlSide: chosen.wdlSide,
      nodes: chosen.nodes,
      nps: chosen.nps,
      timeMs: chosen.timeMs,
      pvUci: chosen.pvUci,
      pvSan: pvUciToSan(canonicalFen, chosen.pvUci),
    });
  }

  const parsedBestMove = parseBestMoveLine(params.bestmoveLine);
  const primaryLine = lines[0] ?? null;
  const bestMoveUci = primaryLine?.pvUci[0] ?? parsedBestMove;
  const bestMoveSan =
    primaryLine?.pvSan[0] ?? (bestMoveUci ? applyMove(canonicalFen, bestMoveUci)?.san ?? null : null);

  return {
    canonicalFen,
    engineVersion: params.engineVersion,
    depth: primaryLine?.depth ?? params.requestedDepth,
    multipv: lines.length || params.requestedMultiPv,
    bestMoveUci,
    bestMoveSan,
    wdlWhite: primaryLine?.wdlWhite ?? null,
    lines,
  };
}
