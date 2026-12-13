import type { SessionDurationMinutes } from '@overture/core';
import {
  Camera,
  Check,
  CreditCard,
  Crown,
  KeyRound,
  LogOut,
  Monitor,
  Moon,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { api, resolveAvatarUrl } from '../lib/api';
import type {
  BillingStatusResponse,
  BoardPreset,
  DeleteAccountResponse,
  EffectiveEntitlement,
  HealthResponse,
  PublicUser,
  ThemePref,
} from '../lib/types';
import { HyperionBadge } from './HyperionBadge';

export type SettingsTab = 'profile' | 'security' | 'appearance' | 'billing';

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  user: PublicUser | null;
  entitlement: EffectiveEntitlement | null;
  providers: Array<{ provider: 'apple' | 'google'; email: string | null }>;
  health: HealthResponse | null;
  theme: ThemePref;
  boardPreset: BoardPreset;
  onChangeTheme: (theme: ThemePref) => void;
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

async function resizeAvatarToDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas image processing is unavailable.');
  }

  const side = Math.min(bitmap.width, bitmap.height);
  const sx = Math.floor((bitmap.width - side) / 2);
  const sy = Math.floor((bitmap.height - side) / 2);
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
  bitmap.close();

  return canvas.toDataURL('image/jpeg', 0.86);
}

export function SettingsModal({
  open,
  initialTab = 'profile',
  user,
  entitlement,
  providers,
  health,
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
  const [tab, setTab] = useState<SettingsTab>(user ? initialTab : 'appearance');
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);

  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [savingName, setSavingName] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const [sessionMinutes, setSessionMinutes] = useState<SessionDurationMinutes>(
    user?.preferredSessionMinutes ?? 10
  );
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTab(user ? initialTab : 'appearance');
    }
  }, [open, initialTab, user]);

  useEffect(() => {
    setDisplayName(user?.displayName ?? '');
    setSessionMinutes(user?.preferredSessionMinutes ?? 10);
  }, [user?.displayName, user?.preferredSessionMinutes]);

  useEffect(() => {
    if (!open || !user) return;
    void api
      .getBillingStatus()
      .then(setBilling)
      .catch(() => setBilling(null));
  }, [open, user]);

  if (!open) return null;

  const avatarSrc = resolveAvatarUrl(user?.avatarUrl);
  const initials = (user?.displayName || user?.email || 'O').slice(0, 2).toUpperCase();

  const handleSaveDisplayName = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !displayName.trim()) return;
    setSavingName(true);
    try {
      await api.updateAccount({ displayName: displayName.trim() });
      await onUpdatedAccount();
      onToast('Display name updated.', 'sage');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Update failed.', 'crimson');
    } finally {
      setSavingName(false);
    }
  };

  const handleAvatarPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;
    setUploadingAvatar(true);
    try {
      const dataUrl = await resizeAvatarToDataUrl(file);
      await api.uploadAvatar(dataUrl);
      await onUpdatedAccount();
      onToast('Profile picture updated.', 'sage');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to upload profile photo.', 'crimson');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!user) return;
    setUploadingAvatar(true);
    try {
      await api.deleteAvatar();
      await onUpdatedAccount();
      onToast('Profile picture removed.', 'brass');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove photo.', 'crimson');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSavingPassword(true);
    try {
      await api.changePassword({
        currentPassword: user.hasPassword ? currentPassword : undefined,
        newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      await onUpdatedAccount();
      onToast(user.hasPassword ? 'Password changed.' : 'Password added to your account.', 'sage');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Password update failed.', 'crimson');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleSaveTheme = async (nextTheme: ThemePref) => {
    onChangeTheme(nextTheme);
    if (!user) return;
    try {
      await api.updateAccount({ themePref: nextTheme });
    } catch {
      // local preference already applied
    }
  };

  const handleSaveBoardPreset = async (nextPreset: BoardPreset) => {
    onChangeBoardPreset(nextPreset);
    if (!user) return;
    try {
      await api.updateAccount({ boardPreset: nextPreset });
    } catch {
      // local preference already applied
    }
  };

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
    setCheckoutLoading(plan);
    try {
      const res = await api.createStripeCheckout(plan);
      if (res.url) {
        window.location.href = res.url;
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Checkout unavailable.', 'brass');
    } finally {
      setCheckoutLoading(null);
    }
  };

  const handlePortal = async () => {
    setCheckoutLoading('portal');
    try {
      const res = await api.createStripePortal();
      if (res.url) window.location.href = res.url;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Portal unavailable.', 'brass');
    } finally {
      setCheckoutLoading(null);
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

  const effectiveEntitlement = billing?.entitlement ?? entitlement;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">Studio Settings</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {user && (
          <div className="settings-tabs" role="tablist">
            {(
              [
                { id: 'profile', label: 'Profile' },
                { id: 'security', label: 'Security' },
                { id: 'appearance', label: 'Themes' },
                { id: 'billing', label: 'Subscription' },
              ] as Array<{ id: SettingsTab; label: string }>
            ).map(item => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`settings-tab ${tab === item.id ? 'active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        {tab === 'profile' && user && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              {avatarSrc ? (
                <img
                  src={avatarSrc}
                  alt={user.displayName}
                  className="avatar-circle"
                  style={{ width: 64, height: 64 }}
                />
              ) : (
                <div className="avatar-circle" style={{ width: 64, height: 64, fontSize: 20 }}>
                  {initials}
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                    <Camera size={14} />
                    {uploadingAvatar ? 'Uploading…' : 'Upload Photo'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      hidden
                      disabled={uploadingAvatar}
                      onChange={e => void handleAvatarPick(e)}
                    />
                  </label>
                  {user.avatarUrl && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={uploadingAvatar}
                      onClick={() => void handleRemoveAvatar()}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                  PNG, JPEG, or WebP · automatically cropped &amp; resized
                </span>
              </div>
            </div>

            <form className="auth-form" onSubmit={handleSaveDisplayName}>
              <label className="field">
                <span className="field-label">Display Name</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="input"
                    required
                    maxLength={80}
                    value={displayName}
                    onChange={e => setDisplayName(e.target.value)}
                  />
                  <button type="submit" className="btn btn-primary btn-sm" disabled={savingName}>
                    {savingName ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </label>
            </form>

            <div
              style={{
                padding: 12,
                borderRadius: 'var(--radius-md)',
                background: 'var(--surface-secondary)',
                border: '1px solid var(--border-hairline)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontSize: 13, fontWeight: 500 }}>{user.email}</div>
                <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                  {effectiveEntitlement?.isLifetime && (
                    <span className="badge badge-brass">
                      <Crown size={11} />
                      Lifetime Pro
                    </span>
                  )}
                  {providers.map(p => (
                    <span key={p.provider} className="badge">
                      Linked: {p.provider === 'google' ? 'Google' : 'Apple'}
                    </span>
                  ))}
                </div>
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
          </div>
        )}

        {tab === 'security' && user && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <form className="auth-form" onSubmit={handlePasswordSubmit}>
              <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                <KeyRound size={15} />
                {user.hasPassword ? 'Change Password' : 'Set Account Password'}
              </div>

              {user.hasPassword && (
                <label className="field">
                  <span className="field-label">Current Password</span>
                  <input
                    className="input"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={e => setCurrentPassword(e.target.value)}
                  />
                </label>
              )}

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

              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-primary btn-sm" disabled={savingPassword}>
                  {savingPassword
                    ? 'Updating…'
                    : user.hasPassword
                      ? 'Update Password'
                      : 'Set Password'}
                </button>
              </div>
            </form>

            <div
              style={{
                padding: 14,
                borderRadius: 'var(--radius-md)',
                border: '1px solid rgba(201, 106, 106, 0.28)',
                background: 'var(--crimson-soft)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--crimson)' }}>
                Delete Account & All Repertoires
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Permanently erases your repertoires, FSRS history, profile photo, and OAuth links.
                Type <code className="tabular">DELETE</code> to confirm.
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
          </div>
        )}

        {tab === 'appearance' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <section className="field">
              <span className="field-label">Interface Theme</span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${theme === 'dark' ? 'btn-primary' : ''}`}
                  onClick={() => void handleSaveTheme('dark')}
                >
                  <Moon size={14} />
                  Dark
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${theme === 'light' ? 'btn-primary' : ''}`}
                  onClick={() => void handleSaveTheme('light')}
                >
                  <Sun size={14} />
                  Light
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${theme === 'system' ? 'btn-primary' : ''}`}
                  onClick={() => void handleSaveTheme('system')}
                >
                  <Monitor size={14} />
                  System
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
                    onClick={() => void handleSaveBoardPreset(p.id)}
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
            )}
          </div>
        )}

        {tab === 'billing' && user && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  className={`badge ${
                    effectiveEntitlement?.isPro ? 'badge-brass' : ''
                  }`}
                >
                  {effectiveEntitlement?.isLifetime ? (
                    <>
                      <Crown size={11} />
                      Lifetime Pro
                    </>
                  ) : effectiveEntitlement?.isPro ? (
                    'Overture Pro'
                  ) : (
                    'Free Plan'
                  )}
                </span>
                <HyperionBadge version={health?.hyperion.version ?? 'Hyperion'} compact />
              </div>

              {billing && (
                <span className="tabular" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {billing.entitlement.creditsBalance} deep credits
                  {!billing.entitlement.isPro &&
                    ` · ${billing.entitlement.quickAnalysesRemainingToday ?? 0}/10 quick today`}
                </span>
              )}
            </div>

            {effectiveEntitlement?.isLifetime && (
              <div className="pricing-card featured">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                  <Crown size={16} color="var(--accent)" />
                  For-Life Overture Pro Account
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  Complimentary lifetime Pro entitlement active for{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>{user.email}</strong> — unlimited
                  repertoires, chapters, moves, and deep Hyperion MultiPV analysis.
                </div>
              </div>
            )}

            <div className="pricing-grid">
              <div className="pricing-card">
                <div style={{ fontWeight: 600 }}>Free</div>
                <div className="tabular" style={{ fontSize: 22 }}>
                  €0
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  <div>
                    <Check size={12} /> 2 repertoires (300 moves)
                  </div>
                  <div>
                    <Check size={12} /> Full FSRS-6 5/10/15m drills
                  </div>
                  <div>
                    <Check size={12} /> 10 quick Hyperion checks/day
                  </div>
                </div>
              </div>

              <div className="pricing-card featured">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600 }}>Overture Pro</span>
                  <span className="badge badge-brass">Best Value</span>
                </div>
                <div className="tabular" style={{ fontSize: 22 }}>
                  €{billing?.pricing.proMonthlyEur ?? 1.99}
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}> / mo</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  <div>
                    <Check size={12} /> Unlimited repertoires &amp; moves
                  </div>
                  <div>
                    <Check size={12} /> Deep Hyperion MultiPV (d22 · WDL)
                  </div>
                  <div>
                    <Check size={12} /> Full cross-device sync
                  </div>
                </div>

                {billing?.stripeConfigured && !effectiveEntitlement?.isPro && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={checkoutLoading !== null}
                      onClick={() => void handleCheckout('pro_monthly')}
                    >
                      <CreditCard size={13} />
                      {checkoutLoading === 'pro_monthly' ? 'Opening…' : '€1.99 / mo'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={checkoutLoading !== null}
                      onClick={() => void handleCheckout('pro_yearly')}
                    >
                      {checkoutLoading === 'pro_yearly' ? 'Opening…' : '€19.99 / yr'}
                    </button>
                  </div>
                )}

                {billing?.stripeConfigured && effectiveEntitlement?.source === 'stripe' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={checkoutLoading !== null}
                    onClick={() => void handlePortal()}
                  >
                    Manage Stripe Subscription
                  </button>
                )}
              </div>
            </div>

            {billing?.stripeConfigured && (
              <div
                className="pricing-card"
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>50 Deep Analysis Credits</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    One-time €{billing.pricing.creditsPackEur} · never expires · cached lines are free
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={checkoutLoading !== null}
                  onClick={() => void handleCheckout('credits_50')}
                >
                  {checkoutLoading === 'credits_50' ? 'Opening…' : 'Buy 50 Credits (€0.99)'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
