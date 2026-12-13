import type { SessionDurationMinutes } from '@overture/core';
import { Crown, Settings } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { HyperionBadge } from './components/HyperionBadge';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { api, resolveAvatarUrl, saveTokens, setOnUnauthorized } from './lib/api';
import type {
  AppView,
  AuthSessionResponse,
  BoardPreset,
  DeleteAccountResponse,
  EffectiveEntitlement,
  HealthResponse,
  PieceStyle,
  PublicUser,
  RepertoireSummary,
  StatsOverviewResponse,
  ThemePref,
} from './lib/types';
import { AuthView } from './views/AuthView';
import { DrillView } from './views/DrillView';
import { HomeView } from './views/HomeView';
import { StudioView } from './views/StudioView';

const THEME_KEY = 'overture_theme_v1';
const BOARD_PRESET_KEY = 'overture_board_preset_v1';
const PIECE_STYLE_KEY = 'overture_piece_style_v1';

const VALID_THEMES = new Set<string>([
  'dark',
  'midnight',
  'forest',
  'espresso',
  'light',
  'nordic',
  'system',
]);
const VALID_BOARDS = new Set<string>([
  'walnut',
  'slate',
  'olive',
  'tournament',
  'midnight',
  'mahogany',
  'marble',
]);
const VALID_PIECES = new Set<string>(['classic', 'neo', 'merida', 'mono']);

interface ToastItem {
  id: number;
  message: string;
  tone: 'brass' | 'sage' | 'crimson';
}

function resolveAppliedTheme(
  pref: ThemePref
): 'dark' | 'midnight' | 'forest' | 'espresso' | 'light' | 'nordic' {
  if (pref === 'system') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return pref;
}

function themeMetaColor(
  theme: 'dark' | 'midnight' | 'forest' | 'espresso' | 'light' | 'nordic'
): string {
  switch (theme) {
    case 'light':
      return '#F7F5F0';
    case 'nordic':
      return '#F3F5F8';
    case 'midnight':
      return '#090D16';
    case 'forest':
      return '#09110E';
    case 'espresso':
      return '#110D0B';
    case 'dark':
    default:
      return '#0B0C0E';
  }
}

export function App() {
  const [theme, setTheme] = useState<ThemePref>(() => {
    const saved = localStorage.getItem(THEME_KEY);
    return saved && VALID_THEMES.has(saved) ? (saved as ThemePref) : 'dark';
  });

  const [boardPreset, setBoardPreset] = useState<BoardPreset>(() => {
    const saved = localStorage.getItem(BOARD_PRESET_KEY);
    return saved && VALID_BOARDS.has(saved) ? (saved as BoardPreset) : 'walnut';
  });

  const [pieceStyle, setPieceStyle] = useState<PieceStyle>(() => {
    const saved = localStorage.getItem(PIECE_STYLE_KEY);
    return saved && VALID_PIECES.has(saved) ? (saved as PieceStyle) : 'classic';
  });

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [providers, setProviders] = useState<Array<{ provider: 'apple' | 'google'; email: string | null }>>([]);
  const [entitlement, setEntitlement] = useState<EffectiveEntitlement | null>(null);
  const [sandboxMode, setSandboxMode] = useState(false);

  const [view, setView] = useState<AppView>('studio');
  const [activeRepId, setActiveRepId] = useState<string | null>(null);
  const [pendingChapterJump, setPendingChapterJump] = useState<{
    repertoireId: string;
    chapterId: string;
    nonce: number;
  } | null>(null);
  const [drillTarget, setDrillTarget] = useState<{
    repertoireId?: string;
    chapterId?: string;
    durationMinutes?: SessionDurationMinutes;
  } | null>(null);

  const [repertoires, setRepertoires] = useState<RepertoireSummary[]>([]);
  const [stats, setStats] = useState<StatsOverviewResponse | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('profile');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const hasAutoSelectedInitialRepRef = useRef(false);

  const pushToast = useCallback(
    (message: string, tone: 'brass' | 'sage' | 'crimson' = 'brass') => {
      const id = Date.now() + Math.random();
      setToasts(prev => [...prev.slice(-3), { id, message, tone }]);
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== id));
      }, 4200);
    },
    []
  );

  const openSettings = useCallback((tab: SettingsTab = 'profile') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  useEffect(() => {
    const apply = () => {
      const effective = resolveAppliedTheme(theme);
      document.documentElement.setAttribute('data-theme', effective);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', themeMetaColor(effective));
      }
    };
    apply();
    localStorage.setItem(THEME_KEY, theme);

    if (theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: light)');
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(BOARD_PRESET_KEY, boardPreset);
  }, [boardPreset]);

  useEffect(() => {
    localStorage.setItem(PIECE_STYLE_KEY, pieceStyle);
  }, [pieceStyle]);

  const refreshWorkspace = useCallback(async () => {
    setLoadingWorkspace(true);
    try {
      const [acct, repsRes, statsRes] = await Promise.all([
        api.getAccount({ silent401: true }),
        api.listRepertoires(),
        api.getStatsOverview(),
      ]);
      setUser(acct.user);
      setProviders(acct.providers);
      setEntitlement(acct.entitlement);
      setTheme(acct.user.themePref);
      setBoardPreset(acct.user.boardPreset);
      setPieceStyle(acct.user.pieceStyle);
      setRepertoires(repsRes.repertoires);
      setStats(statsRes);

      setActiveRepId(prev => {
        if (prev && repsRes.repertoires.some(r => r.id === prev)) {
          return prev;
        }
        if (
          !hasAutoSelectedInitialRepRef.current ||
          (prev !== null && !repsRes.repertoires.some(r => r.id === prev))
        ) {
          hasAutoSelectedInitialRepRef.current = true;
          return repsRes.repertoires[0]?.id ?? null;
        }
        return prev;
      });
    } catch {
      // ignore if signed out
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      setUser(null);
      setProviders([]);
      setEntitlement(null);
      setRepertoires([]);
      setStats(null);
      setActiveRepId(null);
      hasAutoSelectedInitialRepRef.current = false;
      setSandboxMode(false);
      setView('studio');
    });

    let active = true;
    void (async () => {
      try {
        const h = await api.getHealth();
        if (active) setHealth(h);
      } catch {
        // ignore health fetch failure
      }

      try {
        const acct = await api.getAccount({ silent401: true });
        if (active) {
          setUser(acct.user);
          setProviders(acct.providers);
          setEntitlement(acct.entitlement);
          setTheme(acct.user.themePref);
          setBoardPreset(acct.user.boardPreset);
          setPieceStyle(acct.user.pieceStyle);
        }
        await refreshWorkspace();
      } catch {
        saveTokens(null);
      }

      if (active) {
        setBootstrapping(false);

        const url = new URL(window.location.href);
        const billingParam = url.searchParams.get('billing');
        if (billingParam === 'success') {
          pushToast('Payment confirmed! Syncing your Overture membership…', 'sage');
          url.searchParams.delete('billing');
          url.searchParams.delete('session_id');
          window.history.replaceState({}, '', url.pathname + url.search);
          setTimeout(() => void refreshWorkspace(), 1500);
        } else if (billingParam === 'canceled') {
          pushToast('Checkout was canceled.', 'brass');
          url.searchParams.delete('billing');
          window.history.replaceState({}, '', url.pathname + url.search);
        }
      }
    })();

    return () => {
      active = false;
      setOnUnauthorized(null);
    };
  }, [refreshWorkspace, pushToast]);

  const handleAuthenticated = (session: AuthSessionResponse) => {
    setUser(session.user);
    setEntitlement(session.entitlement);
    setTheme(session.user.themePref);
    setBoardPreset(session.user.boardPreset);
    setPieceStyle(session.user.pieceStyle);
    hasAutoSelectedInitialRepRef.current = false;
    setSandboxMode(false);
    setView('studio');
    void refreshWorkspace();
  };

  const handleSignedOut = () => {
    setUser(null);
    setProviders([]);
    setEntitlement(null);
    setRepertoires([]);
    setStats(null);
    setActiveRepId(null);
    hasAutoSelectedInitialRepRef.current = false;
    setSandboxMode(false);
    setSettingsOpen(false);
    setView('studio');
  };

  const handleDeletedAccount = (res: DeleteAccountResponse) => {
    handleSignedOut();
    const note = res.subscriptionGuidance[0]?.message;
    pushToast(note ? `Account deleted. ${note}` : 'Your account has been permanently deleted.', 'brass');
  };

  const handleSelectRepertoire = useCallback((id: string | null) => {
    hasAutoSelectedInitialRepRef.current = true;
    setActiveRepId(id);
  }, []);

  const showStudioNav = Boolean(user);
  const avatarSrc = resolveAvatarUrl(user?.avatarUrl);
  const initials = (user?.displayName || user?.email || 'O').slice(0, 2).toUpperCase();
  const dueCount = stats?.totals.movesDue ?? 0;

  return (
    <div className="app-shell">
      <div className="topbar-wrap">
        <header className="topbar">
          <button
            type="button"
            className="topbar-brand"
            onClick={() => {
              if (user) {
                setView('studio');
              } else {
                setSandboxMode(false);
              }
            }}
          >
            <span className="topbar-brand-title">Overture</span>
            {health?.hyperion.available && (
              <HyperionBadge version={health.hyperion.version} compact />
            )}
          </button>

          {showStudioNav && (
            <nav className="topbar-nav" aria-label="Primary">
              <button
                type="button"
                className={`nav-pill ${view === 'studio' ? 'active' : ''}`}
                onClick={() => setView('studio')}
              >
                Build
              </button>
              <button
                type="button"
                className={`nav-pill ${view === 'drill' ? 'active' : ''}`}
                onClick={() => {
                  setDrillTarget(null);
                  setView('drill');
                }}
              >
                <span>Practice</span>
                {dueCount > 0 && <span className="nav-due-badge tabular">{dueCount}</span>}
              </button>
              <button
                type="button"
                className={`nav-pill ${view === 'home' ? 'active' : ''}`}
                onClick={() => setView('home')}
              >
                Repertoires
              </button>
            </nav>
          )}

          <div className="topbar-actions">
            {user && entitlement?.isLifetime ? (
              <button
                type="button"
                className="badge badge-brass"
                style={{ cursor: 'pointer' }}
                onClick={() => openSettings('billing')}
              >
                <Crown size={11} />
                Lifetime Pro
              </button>
            ) : user && !entitlement?.isPro ? (
              <button
                type="button"
                className="btn btn-sm btn-pill"
                onClick={() => openSettings('billing')}
              >
                Upgrade
              </button>
            ) : null}

            {!user && sandboxMode && (
              <button
                type="button"
                className="btn btn-sm btn-primary btn-pill"
                onClick={() => setSandboxMode(false)}
              >
                Sign In
              </button>
            )}

            {user ? (
              <button
                type="button"
                className="avatar-btn"
                aria-label="Open Account & Settings"
                onClick={() => openSettings('profile')}
              >
                {avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt={user.displayName}
                    className="avatar-circle"
                    style={{ width: 26, height: 26 }}
                  />
                ) : (
                  <span className="avatar-circle" style={{ width: 26, height: 26, fontSize: 11 }}>
                    {initials}
                  </span>
                )}
                <span>{user.displayName}</span>
              </button>
            ) : (
              <button
                type="button"
                className="icon-btn"
                aria-label="Open Settings"
                onClick={() => openSettings('appearance')}
              >
                <Settings size={16} />
              </button>
            )}
          </div>
        </header>
      </div>

      <main className="main-container">
        {bootstrapping ? (
          <div style={{ padding: 48, textAlign: 'center', color: 'var(--text-secondary)' }}>
            Loading Overture…
          </div>
        ) : !user && !sandboxMode ? (
          <AuthView
            googleAuthEnabled={Boolean(health?.features?.googleAuth)}
            onAuthenticated={handleAuthenticated}
            onOpenSandbox={() => setSandboxMode(true)}
          />
        ) : !user && sandboxMode ? (
          <StudioView
            repertoires={[]}
            activeRepertoireId={null}
            onSelectRepertoire={() => {}}
            onWorkspaceChanged={async () => {}}
            sandboxMode
            boardPreset={boardPreset}
            pieceStyle={pieceStyle}
            entitlement={null}
            health={health}
            onStartDrill={() => setSandboxMode(false)}
            onOpenSettings={() => openSettings('appearance')}
            onRequestAuth={() => setSandboxMode(false)}
            onToast={pushToast}
          />
        ) : view === 'studio' ? (
          <StudioView
            repertoires={repertoires}
            activeRepertoireId={activeRepId}
            pendingChapterJump={pendingChapterJump}
            onConsumeChapterJump={() => setPendingChapterJump(null)}
            onSelectRepertoire={handleSelectRepertoire}
            onWorkspaceChanged={refreshWorkspace}
            sandboxMode={false}
            boardPreset={boardPreset}
            pieceStyle={pieceStyle}
            entitlement={entitlement}
            health={health}
            onStartDrill={opts => {
              setDrillTarget({
                repertoireId: opts.repertoireId,
                chapterId: opts.chapterId,
                durationMinutes: user!.preferredSessionMinutes,
              });
              setView('drill');
            }}
            onOpenSettings={(tab = 'billing') => openSettings(tab)}
            onRequestAuth={() => {}}
            onToast={pushToast}
          />
        ) : view === 'drill' ? (
          <DrillView
            repertoires={repertoires}
            boardPreset={boardPreset}
            pieceStyle={pieceStyle}
            defaultDuration={user!.preferredSessionMinutes}
            dailyStreakDays={stats?.dailyStreakDays ?? 0}
            initialTarget={drillTarget}
            onFinishedSession={refreshWorkspace}
            onOpenBoard={() => setView('studio')}
            onSelectRepertoire={handleSelectRepertoire}
            onExit={() => {
              setDrillTarget(null);
              setView('studio');
            }}
            onOpenBilling={() => openSettings('billing')}
            onToast={pushToast}
          />
        ) : (
          <HomeView
            user={user!}
            entitlement={entitlement!}
            stats={stats}
            repertoires={repertoires}
            loading={loadingWorkspace}
            onRefresh={refreshWorkspace}
            onOpenBoard={() => setView('studio')}
            onOpenRepertoire={id => {
              handleSelectRepertoire(id);
              setView('studio');
            }}
            onOpenChapter={(repertoireId, chapterId) => {
              handleSelectRepertoire(repertoireId);
              setPendingChapterJump({ repertoireId, chapterId, nonce: Date.now() });
              setView('studio');
            }}
            onStartDrill={opts => {
              setDrillTarget(opts);
              setView('drill');
            }}
            onOpenSettings={() => openSettings('billing')}
            onToast={pushToast}
          />
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        user={user}
        entitlement={entitlement}
        providers={providers}
        health={health}
        theme={theme}
        boardPreset={boardPreset}
        pieceStyle={pieceStyle}
        onChangeTheme={setTheme}
        onChangeBoardPreset={setBoardPreset}
        onChangePieceStyle={setPieceStyle}
        onUpdatedAccount={refreshWorkspace}
        onSignedOut={handleSignedOut}
        onDeletedAccount={handleDeletedAccount}
        onClose={() => setSettingsOpen(false)}
        onToast={pushToast}
      />

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map(toast => (
            <div key={toast.id} className={`toast-item ${toast.tone}`}>
              {toast.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
