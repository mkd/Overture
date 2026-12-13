import type { SessionDurationMinutes, Side } from '@overture/core';
import {
  BookOpen,
  Check,
  Download,
  Pencil,
  Play,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { ApiError, api } from '../lib/api';
import { REPERTOIRE_STARTERS } from '../lib/starters';
import type {
  EffectiveEntitlement,
  PublicUser,
  RepertoireSummary,
  StatsOverviewResponse,
} from '../lib/types';

interface HomeViewProps {
  user: PublicUser;
  entitlement: EffectiveEntitlement;
  stats: StatsOverviewResponse | null;
  repertoires: RepertoireSummary[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenBoard: () => void;
  onOpenRepertoire: (id: string) => void;
  onStartDrill: (opts: { repertoireId?: string; durationMinutes: SessionDurationMinutes }) => void;
  onOpenSettings: () => void;
  onToast: (message: string, tone?: 'brass' | 'sage' | 'crimson') => void;
}

const SESSION_PRESETS: SessionDurationMinutes[] = [5, 10, 15];

export function HomeView({
  user,
  entitlement,
  stats,
  repertoires,
  loading,
  onRefresh,
  onOpenBoard,
  onOpenRepertoire,
  onStartDrill,
  onOpenSettings,
  onToast,
}: HomeViewProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSide, setNewSide] = useState<Side>('white');
  const [starterId, setStarterId] = useState('ruy-lopez');
  const [creating, setCreating] = useState(false);

  const [importTarget, setImportTarget] = useState<RepertoireSummary | null>(null);
  const [pgnText, setPgnText] = useState('');
  const [chapterName, setChapterName] = useState('');
  const [importing, setImporting] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renaming, setRenaming] = useState(false);

  const totals = stats?.totals ?? {
    totalPlayerMoves: 0,
    movesDue: 0,
    newMoves: 0,
    positionsMastered: 0,
    linesTotal: 0,
    linesMemorized: 0,
  };

  const totalSavedMoves = repertoires.reduce((sum, r) => sum + r.moveCount, 0);

  const handleSelectStarter = (id: string) => {
    setStarterId(id);
    const starter = REPERTOIRE_STARTERS.find(s => s.id === id);
    if (starter && starter.id !== 'empty') {
      setNewSide(starter.side);
      if (!newName.trim() || REPERTOIRE_STARTERS.some(s => s.label.startsWith(newName.trim()))) {
        setNewName(starter.label.replace(/\s*\((White|Black)\)$/, ''));
      }
    }
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const created = await api.createRepertoire({
        name: newName.trim(),
        side: newSide,
      });
      const starter = REPERTOIRE_STARTERS.find(s => s.id === starterId);
      if (starter?.pgn) {
        await api.importPgn(created.repertoire.id, { pgn: starter.pgn });
      }
      setShowCreate(false);
      setNewName('');
      await onRefresh();
      onToast(`Created "${created.repertoire.name}".`, 'sage');
      onOpenRepertoire(created.repertoire.id);
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        onToast(err.message, 'brass');
        onOpenSettings();
      } else {
        onToast(err instanceof Error ? err.message : 'Failed to create repertoire.', 'crimson');
      }
    } finally {
      setCreating(false);
    }
  };

  const handleImportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!importTarget || !pgnText.trim()) return;
    setImporting(true);
    try {
      const res = await api.importPgn(importTarget.id, {
        pgn: pgnText,
        chapterName: chapterName.trim() || undefined,
      });
      setImportTarget(null);
      setPgnText('');
      setChapterName('');
      await onRefresh();
      onToast(`Imported ${res.importedMoves} moves (${res.newMoves} new).`, 'sage');
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        onToast(err.message, 'brass');
        onOpenSettings();
      } else {
        onToast(err instanceof Error ? err.message : 'PGN import failed.', 'crimson');
      }
    } finally {
      setImporting(false);
    }
  };

  const handlePgnFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setPgnText(text);
    if (!chapterName.trim()) {
      setChapterName(file.name.replace(/\.pgn$/i, ''));
    }
  };

  const handleExportPgn = async (rep: RepertoireSummary) => {
    try {
      const res = await api.exportPgn(rep.id);
      const blob = new Blob([res.pgn], { type: 'application/x-chess-pgn;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${rep.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'repertoire'}.pgn`;
      a.click();
      URL.revokeObjectURL(url);
      onToast('PGN exported.', 'sage');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Export failed.', 'crimson');
    }
  };

  const handleDeleteRepertoire = async (id: string) => {
    try {
      await api.deleteRepertoire(id);
      setConfirmDeleteId(null);
      await onRefresh();
      onToast('Repertoire deleted.', 'brass');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed.', 'crimson');
    }
  };

  const handleRenameSubmit = async (e: FormEvent, id: string) => {
    e.preventDefault();
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    setRenaming(true);
    try {
      await api.renameRepertoire(id, trimmed);
      setRenamingId(null);
      await onRefresh();
      onToast('Repertoire renamed.', 'sage');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Rename failed.', 'crimson');
    } finally {
      setRenaming(false);
    }
  };

  return (
    <div>
      <div className="home-header">
        <div>
          <h1 className="home-title">Repertoires</h1>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {!entitlement.isPro && (
            <button type="button" className="btn" onClick={onOpenSettings}>
              Upgrade
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              if (!newName.trim()) {
                setNewName('Ruy Lopez — Morphy & Berlin');
              }
              setShowCreate(true);
            }}
          >
            <Plus size={16} />
            New Repertoire
          </button>
        </div>
      </div>

      <div className="card compact-stats-strip">
        <div className="compact-stat">
          <span className="compact-stat-label">Due today</span>
          <span
            className="compact-stat-value tabular"
            style={{ color: totals.movesDue > 0 ? 'var(--accent)' : 'var(--sage)' }}
          >
            {totals.movesDue}
          </span>
        </div>
        <div className="compact-stat">
          <span className="compact-stat-label">Mastered</span>
          <span className="compact-stat-value tabular">{totals.positionsMastered}</span>
        </div>
        <div className="compact-stat">
          <span className="compact-stat-label">Streak</span>
          <span className="compact-stat-value tabular">{stats?.dailyStreakDays ?? 0}d</span>
        </div>
      </div>

      {totalSavedMoves > 0 && (
        <div className="card drill-presets-bar">
          <div style={{ fontWeight: 500 }}>Quick Practice</div>
          <div className="preset-btn-group">
            {SESSION_PRESETS.map(mins => {
              const isPreferred = user.preferredSessionMinutes === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  className={`btn btn-pill ${isPreferred ? 'btn-primary' : ''}`}
                  onClick={() => onStartDrill({ durationMinutes: mins })}
                >
                  <Play size={13} />
                  {mins} min
                </button>
              );
            })}
          </div>
        </div>
      )}

      {loading && repertoires.length === 0 ? (
        <div className="card" style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
          Loading repertoires…
        </div>
      ) : repertoires.length === 0 ? (
        <div className="card" style={{ padding: 36, textAlign: 'center' }}>
          <h2 className="wordmark" style={{ fontSize: 30, margin: '0 0 8px' }}>
            Build your opening repertoire
          </h2>
          <p style={{ color: 'var(--text-secondary)', maxWidth: 440, margin: '0 auto 20px' }}>
            Play moves directly on the board, import a PGN, or pick a starter opening for White or Black.
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={onOpenBoard}>
              Open Board
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setNewName('Ruy Lopez — Morphy & Berlin');
                setShowCreate(true);
              }}
            >
              <Plus size={16} />
              New Repertoire
            </button>
          </div>
        </div>
      ) : (
        <div className="repertoire-grid">
          {repertoires.map(rep => (
            <div key={rep.id} className="card rep-card">
              <div className="rep-card-top">
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
                  <span className={`rep-side-chip ${rep.side}`} title={`${rep.side} repertoire`}>
                    {rep.side === 'white' ? '♔' : '♚'}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    {renamingId === rep.id ? (
                      <form
                        onSubmit={e => void handleRenameSubmit(e, rep.id)}
                        style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                      >
                        <input
                          className="input"
                          style={{ padding: '4px 8px', fontSize: 13 }}
                          autoFocus
                          maxLength={100}
                          value={renameDraft}
                          onChange={e => setRenameDraft(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                        />
                        <button
                          type="submit"
                          className="icon-btn"
                          style={{ width: 28, height: 28 }}
                          title="Save name"
                          disabled={renaming}
                        >
                          <Check size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 28, height: 28 }}
                          title="Cancel"
                          onClick={() => setRenamingId(null)}
                        >
                          <X size={13} />
                        </button>
                      </form>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span
                          style={{
                            fontSize: 16,
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {rep.name}
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '3px 5px' }}
                          title="Rename repertoire"
                          aria-label={`Rename ${rep.name}`}
                          onClick={() => {
                            setRenamingId(rep.id);
                            setRenameDraft(rep.name);
                          }}
                        >
                          <Pencil size={12} />
                        </button>
                      </div>
                    )}
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {rep.side === 'white' ? 'White' : 'Black'} · {rep.chapterCount} chapters ·{' '}
                      <span className="tabular">{rep.moveCount}</span> moves
                    </div>
                  </div>
                </div>

                {rep.metrics.movesDue > 0 ? (
                  <span className="badge badge-brass tabular">{rep.metrics.movesDue} due</span>
                ) : (
                  <span className="badge badge-sage">Caught up</span>
                )}
              </div>

              <div className="rep-stats-row">
                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Moves</div>
                  <div className="tabular" style={{ fontWeight: 500 }}>
                    {rep.metrics.totalPlayerMoves}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Mastered</div>
                  <div className="tabular" style={{ fontWeight: 500 }}>
                    {rep.metrics.positionsMastered}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Lines</div>
                  <div className="tabular" style={{ fontWeight: 500 }}>
                    {rep.metrics.linesMemorized}/{rep.metrics.linesTotal}
                  </div>
                </div>
              </div>

              <div className="rep-actions">
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onOpenRepertoire(rep.id)}
                  >
                    <BookOpen size={14} />
                    Open Board
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      onStartDrill({
                        repertoireId: rep.id,
                        durationMinutes: user.preferredSessionMinutes,
                      })
                    }
                  >
                    <Play size={14} />
                    Practice
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    title="Import PGN"
                    onClick={() => setImportTarget(rep)}
                  >
                    <Upload size={13} />
                    PGN
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    title="Export PGN"
                    onClick={() => void handleExportPgn(rep)}
                  >
                    <Download size={13} />
                  </button>
                  {confirmDeleteId === rep.id ? (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => void handleDeleteRepertoire(rep.id)}
                    >
                      Confirm
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="Delete repertoire"
                      onClick={() => setConfirmDeleteId(rep.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">New Repertoire</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                onClick={() => setShowCreate(false)}
              >
                <X size={16} />
              </button>
            </div>

            <form className="auth-form" onSubmit={handleCreateSubmit}>
              <label className="field">
                <span className="field-label">Starter Opening</span>
                <select
                  className="select"
                  value={starterId}
                  onChange={e => handleSelectStarter(e.target.value)}
                >
                  {REPERTOIRE_STARTERS.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">Name</span>
                <input
                  className="input"
                  required
                  placeholder="e.g. Sicilian Najdorf"
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                />
              </label>

              <label className="field">
                <span className="field-label">Side</span>
                <select
                  className="select"
                  value={newSide}
                  onChange={e => setNewSide(e.target.value as Side)}
                >
                  <option value="white">White</option>
                  <option value="black">Black</option>
                </select>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
                <button type="button" className="btn" onClick={() => setShowCreate(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={creating}>
                  {creating ? 'Creating…' : 'Create & Open Board'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {importTarget && (
        <div className="modal-backdrop" onClick={() => setImportTarget(null)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">Import PGN</h2>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                onClick={() => setImportTarget(null)}
              >
                <X size={16} />
              </button>
            </div>

            <form className="auth-form" onSubmit={handleImportSubmit}>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Target: <strong style={{ color: 'var(--text-primary)' }}>{importTarget.name}</strong>
              </div>

              <label className="field">
                <span className="field-label">Optional Bookmark Name</span>
                <input
                  className="input"
                  placeholder="e.g. Mainline 6.Be3"
                  value={chapterName}
                  onChange={e => setChapterName(e.target.value)}
                />
              </label>

              <label className="field">
                <span className="field-label">Upload .pgn file</span>
                <input
                  className="input"
                  type="file"
                  accept=".pgn,.txt"
                  onChange={e => void handlePgnFilePick(e)}
                />
              </label>

              <label className="field">
                <span className="field-label">PGN Movetext (variations &amp; comments supported)</span>
                <textarea
                  className="textarea tabular"
                  rows={7}
                  required
                  placeholder="1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 *"
                  value={pgnText}
                  onChange={e => setPgnText(e.target.value)}
                />
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <button type="button" className="btn" onClick={() => setImportTarget(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={importing}>
                  {importing ? 'Importing…' : 'Import Moves'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
