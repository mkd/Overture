import { useState, type FormEvent } from 'react';
import { ApiError, api } from '../lib/api';
import type { AuthSessionResponse } from '../lib/types';

interface AuthViewProps {
  googleAuthEnabled: boolean;
  onAuthenticated: (session: AuthSessionResponse) => void;
  onOpenSandbox: () => void;
}

function GoogleLogoSvg() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function AuthView({
  googleAuthEnabled,
  onAuthenticated,
  onOpenSandbox,
}: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');

  const [resetSent, setResetSent] = useState(false);
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const switchMode = (next: 'login' | 'register' | 'forgot') => {
    setMode(next);
    setError(null);
    setNotice(null);
    if (next !== 'forgot') {
      setResetSent(false);
      setResetCode('');
      setNewPassword('');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);

    try {
      if (mode === 'forgot') {
        if (!resetSent) {
          const res = await api.forgotPassword(email.trim());
          setResetSent(true);
          setNotice(res.message);
        } else {
          const session = await api.resetPassword({
            email: email.trim(),
            code: resetCode.trim(),
            newPassword,
          });
          onAuthenticated(session);
        }
        return;
      }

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
          FSRS-6 drills, and Hyperion analysis.
        </p>

        {mode !== 'forgot' && (
          <div className="auth-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
              onClick={() => switchMode('login')}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className={`auth-tab ${mode === 'register' ? 'active' : ''}`}
              onClick={() => switchMode('register')}
            >
              Create Account
            </button>
          </div>
        )}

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

          {mode !== 'forgot' && (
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
          )}

          {mode === 'forgot' && resetSent && (
            <>
              <label className="field">
                <span className="field-label">6-Digit Verification Code</span>
                <input
                  className="input tabular"
                  type="text"
                  inputMode="numeric"
                  pattern="\d{6}"
                  required
                  placeholder="123456"
                  value={resetCode}
                  onChange={e => setResetCode(e.target.value)}
                />
              </label>

              <label className="field">
                <span className="field-label">New Password</span>
                <input
                  className="input"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                />
              </label>
            </>
          )}

          {notice && (
            <div className="badge badge-sage" style={{ padding: '10px 12px', borderRadius: 12 }}>
              {notice}
            </div>
          )}

          {error && <div className="error-banner">{error}</div>}

          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting
              ? mode === 'login'
                ? 'Signing in…'
                : mode === 'register'
                  ? 'Creating account…'
                  : resetSent
                    ? 'Resetting password…'
                    : 'Sending code…'
              : mode === 'login'
                ? 'Sign In'
                : mode === 'register'
                  ? 'Create Account'
                  : resetSent
                    ? 'Verify Code & Reset Password'
                    : 'Send 6-Digit Reset Code'}
          </button>

          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
            {mode === 'login' ? (
              <button
                type="button"
                className="btn-ghost"
                style={{ border: 'none', padding: 0, fontSize: 12 }}
                onClick={() => switchMode('forgot')}
              >
                Forgot password?
              </button>
            ) : mode === 'forgot' ? (
              <button
                type="button"
                className="btn-ghost"
                style={{ border: 'none', padding: 0, fontSize: 12 }}
                onClick={() => switchMode('login')}
              >
                ← Back to Sign In
              </button>
            ) : (
              <span />
            )}
          </div>
        </form>

        {googleAuthEnabled && mode !== 'forgot' && (
          <>
            <div className="auth-divider">or</div>
            <a className="btn" style={{ width: '100%' }} href={api.getGoogleStartUrl()}>
              <GoogleLogoSvg />
              Continue with Google
            </a>
          </>
        )}

        <div className="auth-divider">explore first</div>
        <button type="button" className="btn" style={{ width: '100%' }} onClick={onOpenSandbox}>
          Try Sandbox Board & Lichess Explorer
        </button>

        <div
          style={{
            marginTop: 18,
            display: 'flex',
            justifyContent: 'center',
            gap: 16,
            fontSize: 11,
            color: 'var(--text-secondary)',
          }}
        >
          <a href="/overture/privacy" target="_blank" rel="noopener noreferrer">
            Privacy
          </a>
          <a href="/overture/terms" target="_blank" rel="noopener noreferrer">
            Terms
          </a>
          <a href="https://github.com/mkd/hyperion" target="_blank" rel="noopener noreferrer">
            Hyperion Engine
          </a>
        </div>
      </div>
    </div>
  );
}
