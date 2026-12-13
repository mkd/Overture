import type { SessionDurationMinutes } from '@overture/core';
import { Settings } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { SettingsModal } from './components/SettingsModal';
import { api, hasStoredSession, saveTokens, setOnUnauthorized } from './lib/api';
import type {
  AppView,
  AuthSessionResponse,
  BoardPreset,
  DeleteAccountResponse,
  EffectiveEntitlement,
  HealthResponse,
  PublicUser,
  RepertoireSummary,
  StatsOverviewResponse,
  ThemeMode,
} from './lib/types';
import { AuthView } from './views/AuthView';
import { DrillView } from './views/DrillView';
import { HomeView } from './views/HomeView';
import { StudioView } from './views/StudioView';

const THEME_KEY = 'overture_theme_v1';
const BOARD_PRESET_KEY = 'overture_board_preset_v1';

interface ToastItem {
  id: number;
  message: string;
  tone: 'brass' | 'sage' | 'crimson';
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'light' ? 'light' : 'dark';
  });

  const [boardPreset, setBoardPreset] = useState<BoardPreset>(() => {
    const saved = localStorage.getItem(BOARD_PRESET_KEY);
    return saved === 'slate' || saved === 'olive' ? saved : 'walnut';
  });

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [entitlement, setEntitlement] = useState<EffectiveEntitlement | null>(null);
  const [sandboxMode, setSandboxMode] = useState(false);

  const [view, setView] = useState<AppView>('home');
  const [activeRepId, setActiveRepId] = useState<string | null>(null);
  const [drillTarget, setDrillTarget] = useState<{
    repertoireId?: string;
    chapterId?: string;
    durationMinutes?: SessionDurationMinutes;
  } | null>(null);

  const [repertoires, setRepertoires] = useState<RepertoireSummary[]>([]);
  const [stats, setStats] = useState<StatsOverviewResponse | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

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

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(BOARD_PRESET_KEY, boardPreset);
  }, [boardPreset]);

  const refreshWorkspace = useCallback(async () => {
    setLoadingWorkspace(true);
    try {
      const [acct, repsRes, statsRes] = await Promise.all([
        api.getAccount(),
        api.listRepertoires(),
        api.getStatsOverview(),
      ]);
      setUser(acct.user);
      setEntitlement(acct.entitlement);
      setRepertoires(repsRes.repertoires);
      setStats(statsRes);
      if (repsRes.repertoires[0]) {
        setActiveRepId(prev => prev ?? repsRes.repertoires[0]?.id ?? null);
      }
    } catch {
      // ignore if signed out
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      setUser(null);
      setEntitlement(null);
      setRepertoires([]);
      setStats(null);
      setSandboxMode(false);
      setView('home');
    });

    let active = true;
    void (async () => {
      try {
        const h = await api.getHealth();
        if (active) setHealth(h);
      } catch {
        // ignore health fetch failure
      }

      if (hasStoredSession()) {
        try {
          const acct = await api.getAccount();
          if (active) {
            setUser(acct.user);
            setEntitlement(acct.entitlement);
          }
          await refreshWorkspace();
        } catch {
          saveTokens(null);
        }
      }

      if (active) setBootstrapping(false);
    })();

    return () => {
      active = false;
      setOnUnauthorized(null);
    };
  }, [refreshWorkspace]);

  const handleAuthenticated = (session: AuthSessionResponse) => {
    setUser(session.user);
    setEntitlement(session.entitlement);
    setSandboxMode(false);
    setView('home');
    void refreshWorkspace();
  };

  const handleSignedOut = () => {
    setUser(null);
    setEntitlement(null);
    setRepertoires([]);
    setStats(null);
    setActiveRepId(null);
    setSandboxMode(false);
    setSettingsOpen(false);
    setView('home');
  };

  const handleDeletedAccount = (res: DeleteAccountResponse) => {
    handleSignedOut();
    const note = res.subscriptionGuidance[0]?.message;
    pushToast(note ? `Account deleted. ${note}` : 'Your account has been permanently deleted.', 'brass');
  };

  const showStudioNav = Boolean(user);

  return (
    <div className="app-shell">
      <div className="topbar-wrap">
        <header className="topbar">
          <button
            type="button"
            className="topbar-brand"
            onClick={() => {
              if (user) {
                setView('home');
              } else {
                setSandboxMode(false);
              }
            }}
          >
            <span className="topbar-brand-title">Overture</span>
            {health?.hyperion.available && (
              <span className="badge badge-brass" style={{ fontSize: 10 }}>
                {health.hyperion.version}
              </span>
            )}
          </button>

          {showStudioNav && (
            <nav className="topbar-nav" aria-label="Primary">
              <button
                type="button"
                className={`nav-pill ${view === 'home' ? 'active' : ''}`}
                onClick={() => setView('home')}
              >
                Home
              </button>
              <button
                type="button"
                className={`nav-pill ${view === 'studio' ? 'active' : ''}`}
                disabled={repertoires.length === 0 && !activeRepId}
                onClick={() => {
                  if (!activeRepId && repertoires[0]) {
                    setActiveRepId(repertoires[0].id);
                  }
                  setView('studio');
                }}
              >
                Studio
              </button>
              <button
                type="button"
                className={`nav-pill ${view === 'drill' ? 'active' : ''}`}
                disabled={repertoires.length === 0}
                onClick={() => {
                  setDrillTarget(null);
                  setView('drill');
                }}
              >
                Drill
              </button>
            </nav>
          )}

          <div className="topbar-actions">
            {!user && sandboxMode && (
              <button
                type="button"
                className="btn btn-sm btn-primary btn-pill"
                onClick={() => setSandboxMode(false)}
              >
                Sign In
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              aria-label="Open Settings"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings size={16} />
            </button>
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
            repertoireId={null}
            sandboxMode
            boardPreset={boardPreset}
            entitlement={null}
            health={health}
            onStartDrill={() => setSandboxMode(false)}
            onOpenSettings={() => setSettingsOpen(true)}
            onRequestAuth={() => setSandboxMode(false)}
            onToast={pushToast}
          />
        ) : view === 'home' ? (
          <HomeView
            user={user!}
            entitlement={entitlement!}
            stats={stats}
            repertoires={repertoires}
            loading={loadingWorkspace}
            onRefresh={refreshWorkspace}
            onOpenRepertoire={id => {
              setActiveRepId(id);
              setView('studio');
            }}
            onStartDrill={opts => {
              setDrillTarget(opts);
              setView('drill');
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onToast={pushToast}
          />
        ) : view === 'studio' ? (
          <StudioView
            repertoireId={activeRepId ?? repertoires[0]?.id ?? null}
            sandboxMode={false}
            boardPreset={boardPreset}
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
            onOpenSettings={() => setSettingsOpen(true)}
            onRequestAuth={() => {}}
            onToast={pushToast}
          />
        ) : (
          <DrillView
            repertoires={repertoires}
            boardPreset={boardPreset}
            defaultDuration={user!.preferredSessionMinutes}
            initialTarget={drillTarget}
            onFinishedSession={refreshWorkspace}
            onExit={() => {
              setDrillTarget(null);
              setView('home');
            }}
            onToast={pushToast}
          />
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        user={user}
        theme={theme}
        boardPreset={boardPreset}
        onChangeTheme={setTheme}
        onChangeBoardPreset={setBoardPreset}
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
