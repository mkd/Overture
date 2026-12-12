import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from '../components/AuthProvider';
import { supabase } from '../lib/supabase';
import { loadRepertoire, onRepertoireChange, saveRepertoire } from '../utils/storage';

const SyncContext = createContext({
    syncing: false,
    lastSynced: null,
    syncError: null,
    uploadToCloud: async () => ({ ok: false, message: 'SyncProvider not mounted' }),
    downloadFromCloud: async () => ({ ok: false, message: 'SyncProvider not mounted' })
});

// eslint-disable-next-line react-refresh/only-export-components
export const useSync = () => useContext(SyncContext);

export const SyncProvider = ({ children }) => {
    const { user } = useAuth();
    const [syncing, setSyncing] = useState(false);
    const [lastSynced, setLastSynced] = useState(null);
    const [syncError, setSyncError] = useState(null);
    const skipNextAutoUploadRef = useRef(false);

    const uploadToCloud = useCallback(async (repertoireOverride) => {
        if (!user || !supabase) {
            const message = 'Cloud sync unavailable';
            setSyncError(message);
            return { ok: false, message };
        }

        setSyncing(true);
        setSyncError(null);
        try {
            const payload = repertoireOverride || loadRepertoire();
            const nowIso = new Date().toISOString();
            const { error } = await supabase
                .from('repertoires')
                .upsert(
                    {
                        user_id: user.id,
                        data: payload,
                        updated_at: nowIso
                    },
                    { onConflict: 'user_id' }
                );

            if (error) throw error;
            setLastSynced(nowIso);
            return { ok: true };
        } catch (err) {
            const message = err?.message || 'Upload failed';
            setSyncError(message);
            return { ok: false, message };
        } finally {
            setSyncing(false);
        }
    }, [user]);

    const downloadFromCloud = useCallback(async (force = true) => {
        if (!user || !supabase) {
            const message = 'Cloud sync unavailable';
            setSyncError(message);
            return { ok: false, message };
        }

        setSyncing(true);
        setSyncError(null);
        try {
            const { data, error } = await supabase
                .from('repertoires')
                .select('data, updated_at')
                .eq('user_id', user.id)
                .maybeSingle();

            if (error) throw error;

            if (!data?.data) {
                return { ok: true, updated: false };
            }

            const local = loadRepertoire();
            const isLocalEmpty =
                (local.white?.children?.length || 0) === 0 &&
                (local.black?.children?.length || 0) === 0;

            if (force || isLocalEmpty) {
                skipNextAutoUploadRef.current = true;
                saveRepertoire(data.data);
                skipNextAutoUploadRef.current = false;
                setLastSynced(data.updated_at || new Date().toISOString());
                return { ok: true, updated: true };
            }

            return { ok: true, updated: false };
        } catch (err) {
            const message = err?.message || 'Download failed';
            setSyncError(message);
            return { ok: false, message };
        } finally {
            setSyncing(false);
        }
    }, [user]);

    useEffect(() => {
        if (!user || !supabase) return;

        let timeoutId = null;
        const unsubscribe = onRepertoireChange((repertoire) => {
            if (skipNextAutoUploadRef.current) {
                skipNextAutoUploadRef.current = false;
                return;
            }
            clearTimeout(timeoutId);
            timeoutId = setTimeout(() => {
                uploadToCloud(repertoire);
            }, 2000);
        });

        return () => {
            unsubscribe();
            clearTimeout(timeoutId);
        };
    }, [user, uploadToCloud]);

    useEffect(() => {
        if (!user || !supabase) return;
        let cancelled = false;
        Promise.resolve().then(() => {
            if (!cancelled) {
                downloadFromCloud(false);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [user, downloadFromCloud]);

    return (
        <SyncContext.Provider value={{ syncing, lastSynced, syncError, uploadToCloud, downloadFromCloud }}>
            {children}
        </SyncContext.Provider>
    );
};
