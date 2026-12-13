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

export interface UserRow {
  id: string;
  email: string;
  password_hash: string | null;
  display_name: string;
  role: 'user' | 'admin';
  preferred_session_minutes: 5 | 10 | 15;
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
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    preferredSessionMinutes: row.preferred_session_minutes,
    hasPassword: Boolean(row.password_hash),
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
  }): Promise<EngineAnalysisResult>;
  getStatus(): HyperionPoolStatus;
  shutdown(): Promise<void>;
}

export interface ServerContext {
  config: ServerConfig;
  db: DbClient;
  hyperion: HyperionEngine;
}
