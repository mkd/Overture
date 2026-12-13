import { Cpu, ExternalLink, Info, X } from 'lucide-react';
import { useState, type MouseEvent } from 'react';

interface HyperionBadgeProps {
  version?: string;
  compact?: boolean;
}

export function HyperionBadge({ version = 'Hyperion', compact = false }: HyperionBadgeProps) {
  const [open, setOpen] = useState(false);

  const handleOpen = (e: MouseEvent) => {
    e.stopPropagation();
    setOpen(true);
  };

  return (
    <>
      <span
        role="button"
        tabIndex={0}
        className="badge badge-brass hyperion-trigger"
        title="About Hyperion — developed by Claudio M. Camacho"
        onClick={handleOpen}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }
        }}
      >
        <Cpu size={11} />
        <span>{compact ? version : `${version} · by C. Camacho`}</span>
        <Info size={11} />
      </span>

      {open && (
        <div
          className="modal-backdrop"
          onClick={e => {
            e.stopPropagation();
            setOpen(false);
          }}
        >
          <div className="modal-sheet" style={{ maxWidth: 460 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="badge badge-brass">
                  <Cpu size={13} />
                  Engine
                </span>
                <h2 className="modal-title" style={{ fontSize: 26 }}>
                  {version}
                </h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                onClick={() => setOpen(false)}
              >
                <X size={16} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                <strong style={{ color: 'var(--text-primary)' }}>{version}</strong> is a modern
                C++26 UCI chess engine developed by{' '}
                <strong style={{ color: 'var(--text-primary)' }}>Claudio M. Camacho</strong>,
                powering Overture&apos;s server-side opening evaluation, MultiPV lines, and
                Win / Draw / Loss estimates.
              </p>

              <div
                style={{
                  padding: 12,
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--surface-secondary)',
                  border: '1px solid var(--border-hairline)',
                  fontSize: 13,
                  color: 'var(--text-secondary)',
                }}
              >
                Licensed under GPL-3.0-or-later and executed exclusively on Overture&apos;s backend
                pool so every study session stays fast across desktop and mobile.
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginTop: 4 }}>
                <a
                  href="https://github.com/mkd/hyperion"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary"
                >
                  <ExternalLink size={14} />
                  View Hyperion on GitHub
                </a>
                <button type="button" className="btn" onClick={() => setOpen(false)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
