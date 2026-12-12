import React, { useState } from 'react';
import { Download, Upload, X } from 'lucide-react';
import { useAuth } from './AuthProvider';
import { useSync } from '../context/SyncContext';

function ProfileModalContent({ user, updateProfile, onClose }) {
    const { syncing, lastSynced, syncError, uploadToCloud, downloadFromCloud } = useSync();

    const [displayName, setDisplayName] = useState(() => user?.user_metadata?.full_name || '');
    const [saving, setSaving] = useState(false);
    const [statusMsg, setStatusMsg] = useState(null);
    const [syncMsg, setSyncMsg] = useState(null);

    const handleSaveProfile = async (e) => {
        e.preventDefault();
        setSaving(true);
        setStatusMsg(null);
        try {
            const { error } = await updateProfile({ data: { full_name: displayName.trim() } });
            if (error) {
                setStatusMsg({ type: 'error', text: error.message || 'Failed to update profile.' });
            } else {
                setStatusMsg({ type: 'success', text: 'Profile updated.' });
            }
        } catch (err) {
            setStatusMsg({ type: 'error', text: err?.message || 'Failed to update profile.' });
        } finally {
            setSaving(false);
        }
    };

    const handleUpload = async () => {
        setSyncMsg(null);
        const res = await uploadToCloud();
        setSyncMsg(res.ok
            ? { type: 'success', text: 'Uploaded repertoire to cloud.' }
            : { type: 'error', text: res.message || 'Upload failed.' });
    };

    const handleDownload = async () => {
        setSyncMsg(null);
        const res = await downloadFromCloud(true);
        if (!res.ok) {
            setSyncMsg({ type: 'error', text: res.message || 'Download failed.' });
        } else if (res.updated) {
            setSyncMsg({ type: 'success', text: 'Downloaded repertoire from cloud.' });
        } else {
            setSyncMsg({ type: 'success', text: 'No cloud repertoire found yet.' });
        }
    };

    return (
        <div
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(0, 0, 0, 0.7)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1rem',
                zIndex: 100
            }}
        >
            <div
                className="card animate-fadeIn"
                style={{
                    width: '100%',
                    maxWidth: '420px',
                    padding: '1.5rem',
                    boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)'
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
                    <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700 }}>Profile & Sync</h2>
                    <button className="btn-ghost" onClick={onClose} style={{ padding: '0.4rem', borderRadius: '50%' }} aria-label="Close">
                        <X size={18} />
                    </button>
                </div>

                <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.5rem' }}>
                    <div>
                        <label className="text-secondary text-xs font-semibold">Email</label>
                        <input
                            type="email"
                            className="input"
                            value={user?.email || ''}
                            readOnly
                            disabled
                            style={{ marginTop: '0.25rem', opacity: 0.7 }}
                        />
                    </div>
                    <div>
                        <label className="text-secondary text-xs font-semibold">Display Name</label>
                        <input
                            type="text"
                            className="input"
                            value={displayName}
                            onChange={(e) => setDisplayName(e.target.value)}
                            placeholder="Your name"
                            style={{ marginTop: '0.25rem' }}
                        />
                    </div>

                    {statusMsg && (
                        <div className={`text-xs ${statusMsg.type === 'error' ? 'text-error' : 'text-success'}`}>
                            {statusMsg.text}
                        </div>
                    )}

                    <button type="submit" className="btn btn-primary" disabled={saving}>
                        {saving ? 'Saving...' : 'Save Profile'}
                    </button>
                </form>

                <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '1.25rem' }}>
                    <div className="font-semibold text-sm" style={{ marginBottom: '0.4rem' }}>Cloud Sync</div>
                    <div className="text-xs text-secondary" style={{ marginBottom: '0.75rem' }}>
                        {syncError
                            ? <span className="text-error">{syncError}</span>
                            : lastSynced
                                ? `Last synced: ${new Date(lastSynced).toLocaleString()}`
                                : 'Changes auto-sync to Supabase when signed in.'}
                    </div>

                    {syncMsg && (
                        <div className={`text-xs ${syncMsg.type === 'error' ? 'text-error' : 'text-success'}`} style={{ marginBottom: '0.75rem' }}>
                            {syncMsg.text}
                        </div>
                    )}

                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                        <button
                            type="button"
                            className="btn btn-secondary flex-1"
                            onClick={handleUpload}
                            disabled={syncing}
                        >
                            <Upload size={16} />
                            Upload to Cloud
                        </button>
                        <button
                            type="button"
                            className="btn btn-secondary flex-1"
                            onClick={handleDownload}
                            disabled={syncing}
                        >
                            <Download size={16} />
                            Download from Cloud
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

export default function ProfileModal({ isOpen, onClose }) {
    const { user, updateProfile } = useAuth();

    if (!isOpen) return null;

    return (
        <ProfileModalContent
            key={user?.id || 'anon'}
            user={user}
            updateProfile={updateProfile}
            onClose={onClose}
        />
    );
}
