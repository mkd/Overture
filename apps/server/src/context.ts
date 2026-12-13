import type { ServerConfig } from './config';
import type { DbClient } from './db/client';

export class HttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    code?: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const VALID_THEME_PREFS = [
  'dark',
  'midnight',
  'forest',
  'espresso',
  'light',
  'nordic',
  'system',
] as const;
export type ThemePref = (typeof VALID_THEME_PREFS)[number];

export const VALID_BOARD_PRESETS = [
  'walnut',
  'slate',
  'olive',
  'tournament',
  'midnight',
  'mahogany',
  'marble',
] as const;
export type BoardPreset = (typeof VALID_BOARD_PRESETS)[number];

export const VALID_PIECE_STYLES = ['classic', 'neo', 'merida', 'mono'] as const;
export type PieceStyle = (typeof VALID_PIECE_STYLES)[number];

export interface UserRow {
  id: string;
  email: string;
  password_hash: string | null;
  display_name: string;
  role: 'user' | 'admin';
  preferred_session_minutes: 5 | 10 | 15;
  avatar_url?: string | null;
  theme_pref?: ThemePref;
  board_preset?: BoardPreset;
  piece_style?: PieceStyle;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  role: 'user' | 'admin';
  preferredSessionMinutes: 5 | 10 | 15;
  hasPassword: boolean;
  avatarUrl: string | null;
  themePref: ThemePref;
  boardPreset: BoardPreset;
  pieceStyle: PieceStyle;
  createdAt: string;
}

export function toIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

export function parseJsonField<T>(value: T | string | null | undefined, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value;
}

export function toPublicUser(row: UserRow): PublicUser {
  const themePref: ThemePref =
    row.theme_pref && (VALID_THEME_PREFS as readonly string[]).includes(row.theme_pref)
      ? row.theme_pref
      : 'dark';
  const boardPreset: BoardPreset =
    row.board_preset && (VALID_BOARD_PRESETS as readonly string[]).includes(row.board_preset)
      ? row.board_preset
      : 'walnut';
  const pieceStyle: PieceStyle =
    row.piece_style && (VALID_PIECE_STYLES as readonly string[]).includes(row.piece_style)
      ? row.piece_style
      : 'classic';

  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    preferredSessionMinutes: row.preferred_session_minutes,
    hasPassword: Boolean(row.password_hash),
    avatarUrl: row.avatar_url ?? null,
    themePref,
    boardPreset,
    pieceStyle,
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
  };
}

export interface WdlStats {
  win: number;
  draw: number;
  loss: number;
}

export interface EngineAnalysisLine {
  multipv: number;
  depth: number;
  seldepth: number;
  scoreWhiteCp: number | null;
  scoreWhiteMate: number | null;
  scoreSideCp: number | null;
  scoreSideMate: number | null;
  wdlWhite: WdlStats | null;
  wdlSide: WdlStats | null;
  nodes: number;
  nps: number;
  timeMs: number;
  pvUci: string[];
  pvSan: string[];
}

export interface EngineAnalysisResult {
  canonicalFen: string;
  engineVersion: string;
  depth: number;
  multipv: number;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  wdlWhite: WdlStats | null;
  lines: EngineAnalysisLine[];
}

export interface HyperionPoolStatus {
  available: boolean;
  version: string;
  maxWorkers: number;
  activeWorkers: number;
  busyWorkers: number;
  queuedJobs: number;
}

export interface HyperionEngine {
  probe(): Promise<HyperionPoolStatus>;
  analyze(params: {
    canonicalFen: string;
    depth: number;
    multipv: number;
    movetimeMs?: number;
    onProgress?: (partial: EngineAnalysisResult) => void;
    signal?: AbortSignal;
  }): Promise<EngineAnalysisResult>;
  getStatus(): HyperionPoolStatus;
  shutdown(): Promise<void>;
}

export interface ServerContext {
  config: ServerConfig;
  db: DbClient;
  hyperion: HyperionEngine;
}
