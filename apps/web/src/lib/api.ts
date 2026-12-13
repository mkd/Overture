import type { BoardArrow, SessionDurationMinutes, Side, SrsRating } from '@overture/core';
import type {
  AccountResponse,
  AuthSessionResponse,
  BillingStatusResponse,
  BoardPreset,
  ChapterItem,
  DeleteAccountResponse,
  DrillReviewResponse,
  DrillSessionResponse,
  HealthResponse,
  HyperionAnalysisResponse,
  LichessExplorerResponse,
  PieceStyle,
  PublicUser,
  RepertoireDetailResponse,
  RepertoireSummary,
  StatsOverviewResponse,
  ThemePref,
} from './types';

const TOKENS_KEY = 'overture_tokens_v1';

interface StoredTokens {
  accessToken: string;
  refreshToken: string;
}

const BASE_PREFIX = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
export const API_ROOT = `${BASE_PREFIX}/api/v1`;

export function resolveAvatarUrl(avatarUrl: string | null | undefined): string | null {
  if (!avatarUrl) return null;
  if (avatarUrl.startsWith('/api/')) {
    return `${BASE_PREFIX}${avatarUrl}`;
  }
  return avatarUrl;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function loadTokens(): StoredTokens | null {
  try {
    const raw = localStorage.getItem(TOKENS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredTokens>;
    if (typeof parsed.accessToken === 'string' && typeof parsed.refreshToken === 'string') {
      return { accessToken: parsed.accessToken, refreshToken: parsed.refreshToken };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveTokens(tokens: StoredTokens | null): void {
  try {
    if (!tokens) {
      localStorage.removeItem(TOKENS_KEY);
    } else {
      localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function hasStoredSession(): boolean {
  return loadTokens() !== null;
}

let unauthorizedHandler: (() => void) | null = null;
export function setOnUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

let refreshInFlight: Promise<StoredTokens | null> | null = null;

async function refreshSessionTokens(): Promise<StoredTokens | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const current = loadTokens();
    try {
      const res = await fetch(`${API_ROOT}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: current?.refreshToken ? JSON.stringify({ refreshToken: current.refreshToken }) : '{}',
      });
      if (!res.ok) {
        saveTokens(null);
        return null;
      }
      const data = (await res.json()) as AuthSessionResponse;
      const nextTokens = {
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
      };
      saveTokens(nextTokens);
      return nextTokens;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

async function requestJson<T>(
  path: string,
  options?: {
    method?: string;
    body?: unknown;
    auth?: boolean;
    retryOn401?: boolean;
    silent401?: boolean;
  }
): Promise<T> {
  const auth = options?.auth ?? true;
  const retryOn401 = options?.retryOn401 ?? true;
  const tokens = loadTokens();

  const headers: Record<string, string> = {};
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (auth && tokens?.accessToken) {
    headers.Authorization = `Bearer ${tokens.accessToken}`;
  }

  const res = await fetch(`${API_ROOT}${path}`, {
    method: options?.method ?? 'GET',
    credentials: 'include',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401 && auth && retryOn401) {
    const refreshed = await refreshSessionTokens();
    if (refreshed) {
      return requestJson<T>(path, { ...options, retryOn401: false });
    }
    saveTokens(null);
    if (!options?.silent401) {
      unauthorizedHandler?.();
    }
  }

  const raw = await res.text();
  let parsed: Record<string, unknown> = {};
  if (raw) {
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      // non-JSON error
    }
  }

  if (!res.ok) {
    const msg =
      typeof parsed.error === 'string'
        ? parsed.error
        : `Request failed with HTTP ${res.status}`;
    const code = typeof parsed.code === 'string' ? parsed.code : undefined;
    throw new ApiError(res.status, msg, code);
  }

  return parsed as T;
}

export const api = {
  getGoogleStartUrl(): string {
    return `${API_ROOT}/auth/google/start`;
  },

  async getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/health', { auth: false, retryOn401: false });
  },

  async register(params: {
    email: string;
    password: string;
    displayName?: string;
  }): Promise<AuthSessionResponse> {
    const res = await requestJson<AuthSessionResponse>('/auth/register', {
      method: 'POST',
      auth: false,
      retryOn401: false,
      body: params,
    });
    saveTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
    return res;
  },

  async login(params: { email: string; password: string }): Promise<AuthSessionResponse> {
    const res = await requestJson<AuthSessionResponse>('/auth/login', {
      method: 'POST',
      auth: false,
      retryOn401: false,
      body: params,
    });
    saveTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
    return res;
  },

  async forgotPassword(email: string): Promise<{
    ok: boolean;
    smtpConfigured: boolean;
    message: string;
  }> {
    return requestJson('/auth/forgot-password', {
      method: 'POST',
      auth: false,
      retryOn401: false,
      body: { email },
    });
  },

  async resetPassword(params: {
    email: string;
    code: string;
    newPassword: string;
  }): Promise<AuthSessionResponse> {
    const res = await requestJson<AuthSessionResponse>('/auth/reset-password', {
      method: 'POST',
      auth: false,
      retryOn401: false,
      body: params,
    });
    saveTokens({ accessToken: res.accessToken, refreshToken: res.refreshToken });
    return res;
  },

  async logout(): Promise<void> {
    const tokens = loadTokens();
    try {
      await requestJson('/auth/logout', {
        method: 'POST',
        auth: false,
        retryOn401: false,
        body: tokens?.refreshToken ? { refreshToken: tokens.refreshToken } : {},
      });
    } finally {
      saveTokens(null);
    }
  },

  async getAccount(options?: { silent401?: boolean }): Promise<AccountResponse> {
    return requestJson<AccountResponse>('/account', {
      silent401: options?.silent401,
    });
  },

  async updateAccount(params: {
    displayName?: string;
    preferredSessionMinutes?: SessionDurationMinutes;
    themePref?: ThemePref;
    boardPreset?: BoardPreset;
    pieceStyle?: PieceStyle;
  }): Promise<{ user: PublicUser; entitlement: AccountResponse['entitlement'] }> {
    return requestJson('/account', { method: 'PATCH', body: params });
  },

  async changePassword(params: {
    currentPassword?: string;
    newPassword: string;
  }): Promise<{ ok: boolean; hasPassword: boolean }> {
    return requestJson('/account/password', { method: 'POST', body: params });
  },

  async uploadAvatar(dataUrl: string): Promise<{ user: PublicUser }> {
    return requestJson('/account/avatar', { method: 'POST', body: { dataUrl } });
  },

  async deleteAvatar(): Promise<{ user: PublicUser }> {
    return requestJson('/account/avatar', { method: 'DELETE' });
  },

  async deleteAccount(): Promise<DeleteAccountResponse> {
    const res = await requestJson<DeleteAccountResponse>('/account', { method: 'DELETE' });
    saveTokens(null);
    return res;
  },

  async listRepertoires(): Promise<{ repertoires: RepertoireSummary[] }> {
    return requestJson('/repertoires');
  },

  async createRepertoire(params: {
    name: string;
    side: Side;
    startFen?: string;
  }): Promise<{ repertoire: RepertoireDetailResponse['repertoire'] }> {
    return requestJson('/repertoires', { method: 'POST', body: params });
  },

  async getRepertoire(id: string): Promise<RepertoireDetailResponse> {
    return requestJson(`/repertoires/${encodeURIComponent(id)}`);
  },

  async renameRepertoire(id: string, name: string): Promise<void> {
    await requestJson(`/repertoires/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { name },
    });
  },

  async deleteRepertoire(id: string): Promise<void> {
    await requestJson(`/repertoires/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  async createChapter(
    repertoireId: string,
    params: {
      name: string;
      entryFen: string;
      entryPly: number;
      entryMovesUci: string[];
    }
  ): Promise<{ chapter: ChapterItem }> {
    return requestJson(`/repertoires/${encodeURIComponent(repertoireId)}/chapters`, {
      method: 'POST',
      body: params,
    });
  },

  async deleteChapter(repertoireId: string, chapterId: string): Promise<void> {
    await requestJson(
      `/repertoires/${encodeURIComponent(repertoireId)}/chapters/${encodeURIComponent(chapterId)}`,
      { method: 'DELETE' }
    );
  },

  async addMove(
    repertoireId: string,
    params: {
      fromFen: string;
      move: string;
      priority?: number;
      comment?: string;
      nags?: number[];
      arrows?: BoardArrow[];
    }
  ) {
    return requestJson<{ move: RepertoireDetailResponse['moves'][number] }>(
      `/repertoires/${encodeURIComponent(repertoireId)}/moves`,
      { method: 'POST', body: params }
    );
  },

  async updateMove(
    repertoireId: string,
    moveId: string,
    params: {
      priority?: number;
      comment?: string | null;
      nags?: number[];
      arrows?: BoardArrow[];
    }
  ) {
    return requestJson<{ move: RepertoireDetailResponse['moves'][number] }>(
      `/repertoires/${encodeURIComponent(repertoireId)}/moves/${encodeURIComponent(moveId)}`,
      { method: 'PATCH', body: params }
    );
  },

  async deleteMove(repertoireId: string, moveId: string): Promise<void> {
    await requestJson(
      `/repertoires/${encodeURIComponent(repertoireId)}/moves/${encodeURIComponent(moveId)}`,
      { method: 'DELETE' }
    );
  },

  async importPgn(
    repertoireId: string,
    params: { pgn: string; chapterName?: string }
  ): Promise<{
    importedMoves: number;
    newMoves: number;
    warnings: string[];
    chapter?: ChapterItem | null;
  }> {
    return requestJson(`/repertoires/${encodeURIComponent(repertoireId)}/import-pgn`, {
      method: 'POST',
      body: params,
    });
  },

  async exportPgn(
    repertoireId: string,
    chapterId?: string
  ): Promise<{ pgn: string; event: string }> {
    const qs = new URLSearchParams({ format: 'json' });
    if (chapterId) qs.set('chapterId', chapterId);
    return requestJson(`/repertoires/${encodeURIComponent(repertoireId)}/export-pgn?${qs.toString()}`);
  },

  async createDrillSession(params: {
    repertoireId?: string;
    chapterId?: string;
    durationMinutes?: SessionDurationMinutes;
    includeNew?: boolean;
  }): Promise<DrillSessionResponse> {
    return requestJson('/drills/session', { method: 'POST', body: params });
  },

  async submitDrillReview(params: {
    cardId: string;
    rating?: SrsRating;
    correct?: boolean;
    usedHint?: boolean;
    elapsedMs: number;
    chainLength?: 1 | 2 | 3;
  }): Promise<DrillReviewResponse> {
    return requestJson('/drills/review', { method: 'POST', body: params });
  },

  async getStatsOverview(): Promise<StatsOverviewResponse> {
    return requestJson('/stats/overview');
  },

  async analyzeHyperion(params: {
    fen: string;
    mode?: 'quick' | 'deep' | 'ultra';
    depth?: number;
    multipv?: number;
  }): Promise<HyperionAnalysisResponse> {
    return requestJson('/analysis/hyperion', { method: 'POST', body: params });
  },

  async streamHyperionAnalysis(params: {
    fen: string;
    depth: number;
    multipv?: number;
    signal?: AbortSignal;
    onProgress?: (partial: HyperionAnalysisResponse) => void;
  }): Promise<HyperionAnalysisResponse> {
    const doFetch = async (retryOn401: boolean): Promise<Response> => {
      const tokens = loadTokens();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      };
      if (tokens?.accessToken) {
        headers.Authorization = `Bearer ${tokens.accessToken}`;
      }

      const res = await fetch(`${API_ROOT}/analysis/hyperion/stream`, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          fen: params.fen,
          depth: params.depth,
          multipv: params.multipv,
        }),
        signal: params.signal,
      });

      if (res.status === 401 && retryOn401) {
        const refreshed = await refreshSessionTokens();
        if (refreshed) {
          return doFetch(false);
        }
        saveTokens(null);
        unauthorizedHandler?.();
      }

      return res;
    };

    const res = await doFetch(true);
    if (!res.ok) {
      const raw = await res.text();
      let msg = `Request failed with HTTP ${res.status}`;
      let code: string | undefined;
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { error?: unknown; code?: unknown };
          if (typeof parsed.error === 'string') msg = parsed.error;
          if (typeof parsed.code === 'string') code = parsed.code;
        } catch {
          // ignore
        }
      }
      throw new ApiError(res.status, msg, code);
    }

    const reader = res.body?.getReader();
    if (!reader) {
      throw new ApiError(500, 'Streaming response is unavailable.');
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult: HyperionAnalysisResponse | null = null;

    const processFrame = (frame: string) => {
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const rawLine of frame.split(/\r?\n/)) {
        if (rawLine.startsWith('event:')) {
          eventName = rawLine.slice(6).trim();
        } else if (rawLine.startsWith('data:')) {
          dataLines.push(rawLine.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;
      const json = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
      if (eventName === 'progress') {
        params.onProgress?.(json as unknown as HyperionAnalysisResponse);
      } else if (eventName === 'result') {
        finalResult = json as unknown as HyperionAnalysisResponse;
      } else if (eventName === 'error') {
        const status = typeof json.status === 'number' ? json.status : 500;
        const msg = typeof json.error === 'string' ? json.error : 'Hyperion analysis failed.';
        const code = typeof json.code === 'string' ? json.code : undefined;
        throw new ApiError(status, msg, code);
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let splitIdx = buffer.indexOf('\n\n');
        while (splitIdx !== -1) {
          const frame = buffer.slice(0, splitIdx);
          buffer = buffer.slice(splitIdx + 2);
          if (frame.trim()) {
            processFrame(frame);
          }
          splitIdx = buffer.indexOf('\n\n');
        }
      }
      if (buffer.trim()) {
        processFrame(buffer);
      }
    } finally {
      reader.releaseLock();
    }

    if (!finalResult) {
      throw new ApiError(500, 'Engine stream ended before returning a final evaluation.');
    }
    return finalResult;
  },

  async getLichessExplorer(params: {
    fen: string;
    source: 'masters' | 'lichess';
    topGames?: number;
  }): Promise<LichessExplorerResponse> {
    const qs = new URLSearchParams({
      fen: params.fen,
      source: params.source,
      topGames: String(params.topGames ?? 4),
    });
    return requestJson(`/explorer/lichess?${qs.toString()}`, {
      auth: false,
      retryOn401: false,
    });
  },

  async getBillingStatus(): Promise<BillingStatusResponse> {
    return requestJson('/billing/status');
  },

  async createStripeCheckout(
    plan: 'pro_monthly' | 'pro_yearly' | 'credits_50'
  ): Promise<{ sessionId: string; url: string | null }> {
    return requestJson('/billing/stripe/checkout', {
      method: 'POST',
      body: { plan },
    });
  },

  async createStripePortal(): Promise<{ url: string }> {
    return requestJson('/billing/stripe/portal', { method: 'POST', body: {} });
  },
};
