import { useState, type FormEvent } from 'react';
import { ApiError, api } from '../lib/api';
import type { AuthSessionResponse } from '../lib/types';

interface AuthViewProps {
  googleAuthEnabled: boolean;
  onAuthenticated: (session: AuthSessionResponse) => void;
  onOpenSandbox: () => void;
}

export function AuthView({
  googleAuthEnabled,
  onAuthenticated,
  onOpenSandbox,
}: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const session =
        mode === 'login'
          ? await api.login({ email: email.trim(), password })
          : await api.register({
              email: email.trim(),
              password,
              displayName: displayName.trim() || undefined,
            });
      onAuthenticated(session);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach Overture server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-stage">
      <div className="card auth-card">
        <div className="auth-eyebrow">Quiet Mastery</div>
        <h1 className="auth-title">Overture</h1>
        <p className="auth-subtitle">
          Minimalist chess opening repertoire studio with canonical transposition graphs,
          FSRS-6 drills, and Hyperion NNUE analysis.
        </p>

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={`auth-tab ${mode === 'register' ? 'active' : ''}`}
            onClick={() => {
              setMode('register');
              setError(null);
            }}
          >
            Create Account
          </button>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
          {mode === 'register' && (
            <label className="field">
              <span className="field-label">Display Name</span>
              <input
                className="input"
                type="text"
                autoComplete="name"
                placeholder="e.g. Claudio"
                value={displayName}
                onChange={e => setDisplayName(e.target.value)}
              />
            </label>
          )}

          <label className="field">
            <span className="field-label">Email</span>
            <input
              className="input"
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </label>

          <label className="field">
            <span className="field-label">Password</span>
            <input
              className="input"
              type="password"
              required
              minLength={mode === 'register' ? 8 : 1}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder={mode === 'register' ? 'At least 8 characters' : '••••••••'}
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </label>

          {error && <div className="error-banner">{error}</div>}

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting
              ? mode === 'login'
                ? 'Signing in…'
                : 'Creating account…'
              : mode === 'login'
                ? 'Sign In'
                : 'Create Account'}
          </button>
        </form>

        {googleAuthEnabled && (
          <>
            <div className="auth-divider">or</div>
            <a className="btn" style={{ width: '100%' }} href={api.getGoogleStartUrl()}>
              Continue with Google
            </a>
          </>
        )}

        <div className="auth-divider">explore first</div>
        <button type="button" className="btn" style={{ width: '100%' }} onClick={onOpenSandbox}>
          Try Sandbox Board & Lichess Explorer
        </button>
      </div>
    </div>
  );
}
