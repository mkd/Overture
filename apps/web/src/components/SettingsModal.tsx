import type { SessionDurationMinutes } from '@overture/core';
import {
  Camera,
  Check,
  CreditCard,
  KeyRound,
  LogOut,
  Monitor,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { api, resolveAvatarUrl } from '../lib/api';
import { isSoundEnabled, setSoundEnabled } from '../lib/sound';
import type {
  BillingStatusResponse,
  BoardPreset,
  DeleteAccountResponse,
  EffectiveEntitlement,
  HealthResponse,
  PieceStyle,
  PublicUser,
  ThemePref,
} from '../lib/types';
import { PieceSvg } from './board/PieceSvg';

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
  pieceStyle: PieceStyle;
  onChangeTheme: (theme: ThemePref) => void;
  onChangeBoardPreset: (preset: BoardPreset) => void;
  onChangePieceStyle: (style: PieceStyle) => void;
  onUpdatedAccount: () => Promise<void>;
  onSignedOut: () => void;
  onDeletedAccount: (result: DeleteAccountResponse) => void;
  onClose: () => void;
  onToast: (message: string, tone?: 'brass' | 'sage' | 'crimson') => void;
}

const APP_THEMES: Array<{ id: ThemePref; label: string; bg: string; accent: string }> = [
  { id: 'dark', label: 'Obsidian Brass', bg: '#0B0C0E', accent: '#C9A96E' },
  { id: 'midnight', label: 'Midnight Indigo', bg: '#090D16', accent: '#7EA8F8' },
  { id: 'forest', label: 'Forest Velvet', bg: '#09110E', accent: '#D4B475' },
  { id: 'espresso', label: 'Warm Espresso', bg: '#110D0B', accent: '#DCA167' },
  { id: 'light', label: 'Ivory Paper', bg: '#F7F5F0', accent: '#9A7B42' },
  { id: 'nordic', label: 'Nordic Mist', bg: '#F3F5F8', accent: '#2F5D8A' },
  { id: 'system', label: 'System', bg: '', accent: '' },
];

const BOARD_PRESETS: Array<{ id: BoardPreset; label: string; light: string; dark: string }> = [
  { id: 'walnut', label: 'Walnut', light: '#E8DFD1', dark: '#9E8267' },
  { id: 'slate', label: 'Slate', light: '#E4E6E8', dark: '#7E8792' },
  { id: 'olive', label: 'Olive', light: '#ECEEE6', dark: '#7B8C72' },
  { id: 'tournament', label: 'Tournament', light: '#EEEED2', dark: '#769656' },
  { id: 'midnight', label: 'Midnight', light: '#DEE4EC', dark: '#5C7699' },
  { id: 'mahogany', label: 'Mahogany', light: '#F0DCC8', dark: '#8C4E38' },
  { id: 'marble', label: 'Marble', light: '#F2F2F0', dark: '#9BA0A8' },
];

const PIECE_STYLES: Array<{ id: PieceStyle; label: string }> = [
  { id: 'classic', label: 'Classic' },
  { id: 'neo', label: 'Neo' },
  { id: 'merida', label: 'Merida' },
  { id: 'mono', label: 'Mono' },
];

function formatRenewalDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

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
  theme,
  boardPreset,
  pieceStyle,
  onChangeTheme,
  onChangeBoardPreset,
  onChangePieceStyle,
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
  const [soundOn, setSoundOn] = useState<boolean>(isSoundEnabled);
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

  const handleSavePieceStyle = async (nextStyle: PieceStyle) => {
    onChangePieceStyle(nextStyle);
    if (!user) return;
    try {
      await api.updateAccount({ pieceStyle: nextStyle });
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
      onToast(`Default practice length set to ${mins} minutes.`, 'sage');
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
          <h2 className="modal-title">Settings</h2>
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
                {providers.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                    {providers.map(p => (
                      <span key={p.provider} className="badge">
                        Linked: {p.provider === 'google' ? 'Google' : 'Apple'}
                      </span>
                    ))}
                  </div>
                )}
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
                Delete Account &amp; All Repertoires
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Permanently deletes your repertoires, practice history, and account. Type{' '}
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
          </div>
        )}

        {tab === 'appearance' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <section className="field">
              <span className="field-label">App Theme</span>
              <div className="theme-swatch-grid">
                {APP_THEMES.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className={`swatch-card ${theme === item.id ? 'active' : ''}`}
                    onClick={() => void handleSaveTheme(item.id)}
                  >
                    {item.id === 'system' ? (
                      <Monitor size={16} color="var(--text-secondary)" />
                    ) : (
                      <span
                        style={{
                          width: 18,
                          height: 18,
                          borderRadius: '50%',
                          background: `linear-gradient(135deg, ${item.bg} 52%, ${item.accent} 48%)`,
                          border: '1px solid var(--border-strong)',
                          flexShrink: 0,
                        }}
                      />
                    )}
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="field">
              <span className="field-label">Board Surface</span>
              <div className="board-swatch-grid">
                {BOARD_PRESETS.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    className={`swatch-card ${boardPreset === p.id ? 'active' : ''}`}
                    onClick={() => void handleSaveBoardPreset(p.id)}
                  >
                    <span
                      style={{
                        width: 16,
                        height: 16,
                        borderRadius: 4,
                        background: `linear-gradient(135deg, ${p.light} 50%, ${p.dark} 50%)`,
                        border: '1px solid rgba(0,0,0,0.22)',
                        flexShrink: 0,
                      }}
                    />
                    <span>{p.label}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="field">
              <span className="field-label">Piece Style</span>
              <div className="piece-swatch-grid">
                {PIECE_STYLES.map(ps => (
                  <button
                    key={ps.id}
                    type="button"
                    className={`piece-swatch-card ${pieceStyle === ps.id ? 'active' : ''}`}
                    onClick={() => void handleSavePieceStyle(ps.id)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                      <PieceSvg piece="wN" pieceStyle={ps.id} style={{ width: 26, height: 26 }} />
                      <PieceSvg piece="bQ" pieceStyle={ps.id} style={{ width: 26, height: 26 }} />
                    </div>
                    <span>{ps.label}</span>
                  </button>
                ))}
              </div>
            </section>

            {user && (
              <section className="field">
                <span className="field-label">Default Practice Length</span>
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

            <section className="field">
              <span className="field-label">Board Audio</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${soundOn ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setSoundEnabled(true);
                    setSoundOn(true);
                  }}
                >
                  <Volume2 size={14} />
                  Sounds On
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${!soundOn ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setSoundEnabled(false);
                    setSoundOn(false);
                  }}
                >
                  <VolumeX size={14} />
                  Muted
                </button>
              </div>
            </section>
          </div>
        )}

        {tab === 'billing' && user && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {effectiveEntitlement?.isLifetime ? (
              <div className="membership-card">
                <div className="membership-header">
                  <span style={{ fontSize: 17, fontWeight: 600 }}>Overture Pro</span>
                  <span className="badge badge-sage">Active</span>
                </div>
                <div className="membership-rows">
                  <div className="membership-row">
                    <span>Plan</span>
                    <span>Lifetime Pro</span>
                  </div>
                  <div className="membership-row">
                    <span>Renewal</span>
                    <span>Never expires</span>
                  </div>
                  <div className="membership-row">
                    <span>Account</span>
                    <span>{user.email}</span>
                  </div>
                </div>
              </div>
            ) : effectiveEntitlement?.isPro ? (
              <>
                <div className="membership-card">
                  <div className="membership-header">
                    <span style={{ fontSize: 17, fontWeight: 600 }}>Overture Pro</span>
                    <span className="badge badge-sage">
                      {effectiveEntitlement.status === 'canceled' ? 'Canceling' : 'Active'}
                    </span>
                  </div>
                  <div className="membership-rows">
                    <div className="membership-row">
                      <span>Plan</span>
                      <span>Overture Pro</span>
                    </div>
                    <div className="membership-row">
                      <span>
                        {effectiveEntitlement.status === 'canceled' ? 'Access until' : 'Next renewal'}
                      </span>
                      <span>{formatRenewalDate(effectiveEntitlement.currentPeriodEnd)}</span>
                    </div>
                    <div className="membership-row">
                      <span>Billing</span>
                      <span>
                        {effectiveEntitlement.source === 'apple' ? 'Apple App Store' : 'Stripe'}
                      </span>
                    </div>
                    {(effectiveEntitlement.creditsBalance ?? 0) > 0 && (
                      <div className="membership-row">
                        <span>Ultra-Deep credits</span>
                        <span className="tabular">{effectiveEntitlement.creditsBalance} remaining</span>
                      </div>
                    )}
                  </div>
                </div>

                {billing?.stripeConfigured && effectiveEntitlement.source === 'stripe' && (
                  <button
                    type="button"
                    className="btn"
                    style={{ width: '100%' }}
                    disabled={checkoutLoading !== null}
                    onClick={() => void handlePortal()}
                  >
                    <CreditCard size={14} />
                    {checkoutLoading === 'portal' ? 'Opening…' : 'Manage Subscription'}
                  </button>
                )}

                {billing?.stripeConfigured && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '10px 14px',
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--surface-secondary)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>50 Ultra-Deep Credits</div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        €{billing.pricing.creditsPackEur} one-time · depths above 40
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={checkoutLoading !== null}
                      onClick={() => void handleCheckout('credits_50')}
                    >
                      {checkoutLoading === 'credits_50' ? 'Opening…' : 'Buy'}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '10px 14px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--surface-secondary)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>Free Plan</span>
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      2 repertoires · 300 moves · Depth 20
                    </span>
                  </div>
                  {(effectiveEntitlement?.creditsBalance ?? 0) > 0 && (
                    <span className="badge tabular">
                      {effectiveEntitlement?.creditsBalance} credits
                    </span>
                  )}
                </div>

                <div className="membership-card featured">
                  <div className="membership-header">
                    <span style={{ fontSize: 17, fontWeight: 600 }}>Overture Pro</span>
                    <span className="tabular" style={{ fontSize: 16, fontWeight: 600 }}>
                      €{billing?.pricing.proMonthlyEur ?? 1.99}
                      <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--text-secondary)' }}>
                        {' '}
                        / mo
                      </span>
                    </span>
                  </div>

                  <div className="membership-checklist">
                    <div>
                      <Check size={13} color="var(--accent)" />
                      Unlimited repertoires &amp; moves
                    </div>
                    <div>
                      <Check size={13} color="var(--accent)" />
                      Deep Hyperion analysis up to depth 40
                    </div>
                    <div>
                      <Check size={13} color="var(--accent)" />
                      Sync across all devices
                    </div>
                  </div>

                  {billing?.stripeConfigured && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ flex: 1 }}
                        disabled={checkoutLoading !== null}
                        onClick={() => void handleCheckout('pro_monthly')}
                      >
                        {checkoutLoading === 'pro_monthly'
                          ? 'Opening…'
                          : `Upgrade · €${billing.pricing.proMonthlyEur}/mo`}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ flex: 1 }}
                        disabled={checkoutLoading !== null}
                        onClick={() => void handleCheckout('pro_yearly')}
                      >
                        {checkoutLoading === 'pro_yearly'
                          ? 'Opening…'
                          : `€${billing.pricing.proYearlyEur}/yr · Save 16%`}
                      </button>
                    </div>
                  )}
                </div>

                {billing?.stripeConfigured && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '10px 14px',
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--surface-secondary)',
                      border: '1px solid var(--border-hairline)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>50 Analysis Credits</div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        €{billing.pricing.creditsPackEur} one-time · deep &amp; ultra-deep lines
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={checkoutLoading !== null}
                      onClick={() => void handleCheckout('credits_50')}
                    >
                      {checkoutLoading === 'credits_50' ? 'Opening…' : 'Buy'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
