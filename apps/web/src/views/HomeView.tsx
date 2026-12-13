import { START_CANONICAL_FEN, type SessionDurationMinutes, type Side } from '@overture/core';
import {
  BookOpen,
  Compass,
  Download,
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
  onOpenChapter: (repertoireId: string, chapterId: string) => void;
  onStartDrill: (opts: { repertoireId?: string; chapterId?: string; durationMinutes: SessionDurationMinutes }) => void;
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
  onOpenChapter,
  onStartDrill,
  onOpenSettings,
  onToast,
}: HomeViewProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [openingName, setOpeningName] = useState('');
  const [newSide, setNewSide] = useState<Side>('white');
  const [starterId, setStarterId] = useState('ruy-lopez');
  const [customPgn, setCustomPgn] = useState('');
  const [creating, setCreating] = useState(false);

  const [importTarget, setImportTarget] = useState<RepertoireSummary | null>(null);
  const [pgnText, setPgnText] = useState('');
  const [chapterName, setChapterName] = useState('');
  const [importing, setImporting] = useState(false);

  const totals = stats?.totals ?? {
    totalPlayerMoves: 0,
    movesDue: 0,
    newMoves: 0,
    positionsMastered: 0,
    linesTotal: 0,
    linesMemorized: 0,
  };

  const totalSavedMoves = repertoires.reduce((sum, r) => sum + r.moveCount, 0);

  const findTreeForSide = (side: Side): RepertoireSummary | undefined => {
    const preferredName = side === 'white' ? 'White Repertoire' : 'Black Repertoire';
    return (
      repertoires.find(r => r.side === side && r.name === preferredName) ??
      repertoires.find(r => r.side === side)
    );
  };

  const whiteTree = findTreeForSide('white');
  const blackTree = findTreeForSide('black');

  const handleSelectStarter = (id: string) => {
    setStarterId(id);
    const starter = REPERTOIRE_STARTERS.find(s => s.id === id);
    if (starter && starter.id !== 'empty') {
      setNewSide(starter.side);
      setOpeningName(starter.label.replace(/\s*\((White|Black)\)$/, ''));
      setCustomPgn('');
    }
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = openingName.trim();
    if (!cleanName) return;
    setCreating(true);
    try {
      const existingTree = findTreeForSide(newSide);
      let repertoireId: string;
      if (existingTree) {
        repertoireId = existingTree.id;
      } else {
        const treeName = newSide === 'white' ? 'White Repertoire' : 'Black Repertoire';
        const created = await api.createRepertoire({ name: treeName, side: newSide });
        repertoireId = created.repertoire.id;
      }

      const starter = REPERTOIRE_STARTERS.find(s => s.id === starterId);
      const pgnToImport = customPgn.trim() || starter?.pgn || '';
      let createdChapterId: string | null = null;

      if (pgnToImport) {
        const res = await api.importPgn(repertoireId, {
          pgn: pgnToImport,
          chapterName: cleanName,
        });
        createdChapterId = res.chapter?.id ?? null;
      } else {
        const chRes = await api.createChapter(repertoireId, {
          name: cleanName,
          entryFen: START_CANONICAL_FEN,
          entryPly: 0,
          entryMovesUci: [],
        });
        createdChapterId = chRes.chapter.id;
      }

      setShowCreate(false);
      setOpeningName('');
      setCustomPgn('');
      await onRefresh();
      onToast(`Added "${cleanName}" to ${newSide === 'white' ? 'White' : 'Black'} Repertoire.`, 'sage');
      if (createdChapterId) {
        onOpenChapter(repertoireId, createdChapterId);
      } else {
        onOpenRepertoire(repertoireId);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        onToast(err.message, 'brass');
        onOpenSettings();
      } else {
        onToast(err instanceof Error ? err.message : 'Failed to add opening.', 'crimson');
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
      const targetRepId = importTarget.id;
      const jumpChapterId = res.chapter?.id ?? null;
      setImportTarget(null);
      setPgnText('');
      setChapterName('');
      await onRefresh();
      onToast(`Imported ${res.importedMoves} moves (${res.newMoves} new).`, 'sage');
      if (jumpChapterId) {
        onOpenChapter(targetRepId, jumpChapterId);
      }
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

  const handleDeleteChapter = async (repId: string, chapterId: string, name: string) => {
    try {
      await api.deleteChapter(repId, chapterId);
      await onRefresh();
      onToast(`Removed opening "${name}".`, 'brass');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove opening.', 'crimson');
    }
  };

  const renderTreeCard = (side: Side, rep: RepertoireSummary | undefined) => {
    const title = side === 'white' ? 'White Repertoire' : 'Black Repertoire';
    const chapters = rep?.chapters ?? [];

    return (
      <div key={side} className="card rep-card">
        <div className="rep-card-top">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
            <span className={`rep-side-chip ${side}`} title={title}>
              {side === 'white' ? '♔' : '♚'}
            </span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 17, fontWeight: 600 }}>{title}</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {rep ? (
                  <>
                    <span className="tabular">{rep.moveCount}</span> moves · {chapters.length}{' '}
                    opening{chapters.length === 1 ? '' : 's'}
                  </>
                ) : (
                  'No moves saved yet'
                )}
              </div>
            </div>
          </div>

          {rep &&
            (rep.metrics.movesDue > 0 ? (
              <span className="badge badge-brass tabular">{rep.metrics.movesDue} due</span>
            ) : (
              <span className="badge badge-sage">Caught up</span>
            ))}
        </div>

        {rep ? (
          <>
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

            {chapters.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600 }}>
                  Saved Openings
                </div>
                {chapters.map(ch => (
                  <div key={ch.id} className="move-row" style={{ padding: '7px 10px' }}>
                    <button
                      type="button"
                      className="move-row-main"
                      onClick={() => onOpenChapter(rep.id, ch.id)}
                    >
                      <span style={{ fontWeight: 500, fontSize: 13 }}>{ch.name}</span>
                      {ch.entryPly > 0 && (
                        <span className="badge tabular" style={{ fontSize: 10 }}>
                          Move {Math.ceil(ch.entryPly / 2)}
                        </span>
                      )}
                    </button>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        title={`Explore ${ch.name}`}
                        onClick={() => onOpenChapter(rep.id, ch.id)}
                      >
                        <Compass size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        title={`Practice ${ch.name}`}
                        onClick={() =>
                          onStartDrill({
                            repertoireId: rep.id,
                            chapterId: ch.id,
                            durationMinutes: user.preferredSessionMinutes,
                          })
                        }
                      >
                        <Play size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        title={`Remove ${ch.name}`}
                        onClick={() => void handleDeleteChapter(rep.id, ch.id, ch.name)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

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
                  title="Import PGN into this tree"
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
              </div>
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={onOpenBoard}>
              Open Board
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setNewSide(side);
                setStarterId(side === 'white' ? 'ruy-lopez' : 'sicilian-najdorf');
                setOpeningName(
                  side === 'white'
                    ? 'Ruy Lopez — Morphy & Berlin'
                    : 'Sicilian Najdorf — 6.Be3 & 6.Bg5'
                );
                setCustomPgn('');
                setShowCreate(true);
              }}
            >
              <Plus size={14} />
              Add Opening
            </button>
          </div>
        )}
      </div>
    );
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
              setStarterId('ruy-lopez');
              setNewSide('white');
              setOpeningName('Ruy Lopez — Morphy & Berlin');
              setCustomPgn('');
              setShowCreate(true);
            }}
          >
            <Plus size={16} />
            Add Opening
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
      ) : (
        <div className="repertoire-grid">
          {renderTreeCard('white', whiteTree)}
          {renderTreeCard('black', blackTree)}
        </div>
      )}

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div className="modal-sheet" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">Add Opening</h2>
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
                <span className="field-label">Opening Name</span>
                <input
                  className="input"
                  required
                  placeholder="e.g. Sicilian Najdorf"
                  value={openingName}
                  onChange={e => setOpeningName(e.target.value)}
                />
              </label>

              <label className="field">
                <span className="field-label">Side Tree</span>
                <select
                  className="select"
                  value={newSide}
                  onChange={e => setNewSide(e.target.value as Side)}
                >
                  <option value="white">White Repertoire</option>
                  <option value="black">Black Repertoire</option>
                </select>
              </label>

              {starterId === 'empty' && (
                <label className="field">
                  <span className="field-label">Optional PGN</span>
                  <textarea
                    className="textarea tabular"
                    rows={5}
                    placeholder="1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 *"
                    value={customPgn}
                    onChange={e => setCustomPgn(e.target.value)}
                  />
                </label>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
                <button type="button" className="btn" onClick={() => setShowCreate(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={creating}>
                  {creating ? 'Adding…' : 'Add & Explore'}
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
                Merging into:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>{importTarget.name}</strong>
              </div>

              <label className="field">
                <span className="field-label">Opening / Bookmark Name</span>
                <input
                  className="input"
                  placeholder="e.g. Sicilian Najdorf"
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
