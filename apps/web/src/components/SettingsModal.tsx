import type { SessionDurationMinutes } from '@overture/core';
import { CreditCard, LogOut, Moon, Sun, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type {
  BillingStatusResponse,
  BoardPreset,
  DeleteAccountResponse,
  PublicUser,
  ThemeMode,
} from '../lib/types';

interface SettingsModalProps {
  open: boolean;
  user: PublicUser | null;
  theme: ThemeMode;
  boardPreset: BoardPreset;
  onChangeTheme: (theme: ThemeMode) => void;
  onChangeBoardPreset: (preset: BoardPreset) => void;
  onUpdatedAccount: () => Promise<void>;
  onSignedOut: () => void;
  onDeletedAccount: (result: DeleteAccountResponse) => void;
  onClose: () => void;
  onToast: (message: string, tone?: 'brass' | 'sage' | 'crimson') => void;
}

const BOARD_PRESETS: Array<{ id: BoardPreset; label: string; light: string; dark: string }> = [
  { id: 'walnut', label: 'Walnut', light: '#E8DFD1', dark: '#9E8267' },
  { id: 'slate', label: 'Slate', light: '#E4E6E8', dark: '#7E8792' },
  { id: 'olive', label: 'Olive', light: '#ECEEE6', dark: '#7B8C72' },
];

export function SettingsModal({
  open,
  user,
  theme,
  boardPreset,
  onChangeTheme,
  onChangeBoardPreset,
  onUpdatedAccount,
  onSignedOut,
  onDeletedAccount,
  onClose,
  onToast,
}: SettingsModalProps) {
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [sessionMinutes, setSessionMinutes] = useState<SessionDurationMinutes>(
    user?.preferredSessionMinutes ?? 10
  );
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setSessionMinutes(user?.preferredSessionMinutes ?? 10);
  }, [user?.preferredSessionMinutes]);

  useEffect(() => {
    if (!open || !user) return;
    void api
      .getBillingStatus()
      .then(setBilling)
      .catch(() => setBilling(null));
  }, [open, user]);

  if (!open) return null;

  const handleSaveMinutes = async (mins: SessionDurationMinutes) => {
    setSessionMinutes(mins);
    if (!user) return;
    try {
      await api.updateAccount({ preferredSessionMinutes: mins });
      await onUpdatedAccount();
      onToast(`Default session set to ${mins} minutes.`, 'sage');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update preference.', 'crimson');
    }
  };

  const handleCheckout = async (plan: 'pro_monthly' | 'pro_yearly' | 'credits_50') => {
    try {
      const res = await api.createStripeCheckout(plan);
      if (res.url) {
        window.location.href = res.url;
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Checkout unavailable.', 'brass');
    }
  };

  const handlePortal = async () => {
    try {
      const res = await api.createStripePortal();
      if (res.url) window.location.href = res.url;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Portal unavailable.', 'brass');
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirm.trim() !== 'DELETE') return;
    setDeleting(true);
    try {
      const res = await api.deleteAccount();
      onDeletedAccount(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Account deletion failed.', 'crimson');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Studio Settings</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Appearance */}
          <section className="field">
            <span className="field-label">Theme</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className={`btn btn-sm ${theme === 'dark' ? 'btn-primary' : ''}`}
                onClick={() => onChangeTheme('dark')}
              >
                <Moon size={14} />
                Dark
              </button>
              <button
                type="button"
                className={`btn btn-sm ${theme === 'light' ? 'btn-primary' : ''}`}
                onClick={() => onChangeTheme('light')}
              >
                <Sun size={14} />
                Light
              </button>
            </div>
          </section>

          <section className="field">
            <span className="field-label">Chessboard Surface</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {BOARD_PRESETS.map(p => (
                <button
                  key={p.id}
                  type="button"
                  className={`btn btn-sm ${boardPreset === p.id ? 'btn-primary' : ''}`}
                  onClick={() => onChangeBoardPreset(p.id)}
                >
                  <span
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 4,
                      background: `linear-gradient(135deg, ${p.light} 50%, ${p.dark} 50%)`,
                      border: '1px solid rgba(0,0,0,0.2)',
                    }}
                  />
                  {p.label}
                </button>
              ))}
            </div>
          </section>

          {user && (
            <>
              <section className="field">
                <span className="field-label">Default Drill Preset</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  {([5, 10, 15] as SessionDurationMinutes[]).map(mins => (
                    <button
                      key={mins}
                      type="button"
                      className={`btn btn-sm ${sessionMinutes === mins ? 'btn-primary' : ''}`}
                      onClick={() => void handleSaveMinutes(mins)}
                    >
                      {mins} min
                    </button>
                  ))}
                </div>
              </section>

              <section
                style={{
                  borderTop: '1px solid var(--border-hairline)',
                  paddingTop: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600 }}>Plan & Analysis Credits</span>
                  <span className={`badge ${billing?.entitlement.isPro ? 'badge-brass' : ''}`}>
                    {billing?.entitlement.isPro ? 'Overture Pro' : 'Free Plan'}
                  </span>
                </div>

                {billing && (
                  <>
                    <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                      Deep credits balance:{' '}
                      <strong className="tabular" style={{ color: 'var(--text-primary)' }}>
                        {billing.entitlement.creditsBalance}
                      </strong>
                      {!billing.entitlement.isPro && (
                        <>
                          {' '}
                          · Quick checks left today:{' '}
                          <strong className="tabular" style={{ color: 'var(--text-primary)' }}>
                            {billing.entitlement.quickAnalysesRemainingToday ?? 0}
                          </strong>
                        </>
                      )}
                    </div>

                    {billing.stripeConfigured ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {!billing.entitlement.isPro ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => void handleCheckout('pro_monthly')}
                            >
                              <CreditCard size={14} />
                              Pro €{billing.pricing.proMonthlyEur}/mo
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => void handleCheckout('pro_yearly')}
                            >
                              Pro €{billing.pricing.proYearlyEur}/yr
                            </button>
                          </>
                        ) : (
                          billing.entitlement.source === 'stripe' && (
                            <button type="button" className="btn btn-sm" onClick={() => void handlePortal()}>
                              Manage Stripe Subscription
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void handleCheckout('credits_50')}
                        >
                          +50 Deep Credits (€{billing.pricing.creditsPackEur})
                        </button>
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        Web Stripe checkout is not enabled on this deployment yet.
                      </div>
                    )}
                  </>
                )}
              </section>

              <section
                style={{
                  borderTop: '1px solid var(--border-hairline)',
                  paddingTop: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 500 }}>{user.displayName}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{user.email}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      await api.logout();
                      onSignedOut();
                    }}
                  >
                    <LogOut size={14} />
                    Sign Out
                  </button>
                </div>

                <div
                  style={{
                    padding: 12,
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid rgba(201, 106, 106, 0.28)',
                    background: 'var(--crimson-soft)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--crimson)' }}>
                    Delete Account & All Repertoires
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Permanently erases your repertoires, FSRS history, and OAuth links. Type{' '}
                    <code className="tabular">DELETE</code> to confirm.
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input"
                      placeholder="Type DELETE"
                      value={deleteConfirm}
                      onChange={e => setDeleteConfirm(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={deleting || deleteConfirm.trim() !== 'DELETE'}
                      onClick={() => void handleDeleteAccount()}
                    >
                      <Trash2 size={14} />
                      {deleting ? 'Deleting…' : 'Delete'}
                    </button>
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
