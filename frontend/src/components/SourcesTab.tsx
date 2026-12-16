import { Archive, ExternalLink, FileText, Globe, Loader2, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { buildObsidianUri, readVaultNote } from '../api/client';
import type { ChatMessage, VaultNotePreview } from '../types/aqua';
import { normalizeLatexDelimiters } from '../utils/markdownMath';

interface SourcesTabProps {
  message: ChatMessage | null;
  vaultName: string;
  selectedNotePath: string | null;
  altNotePath: string | null;
  onSelectNotePath: (path: string | null) => void;
}

export function SourcesTab({
  message,
  vaultName,
  selectedNotePath,
  altNotePath,
  onSelectNotePath,
}: SourcesTabProps) {
  const [notePreview, setNotePreview] = useState<VaultNotePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeComparePath, setActiveComparePath] = useState<string | null>(null);

  const obsidianSources = (message?.sources || []).filter((s) => s.source_type !== 'web');
  const webSources = (message?.sources || []).filter((s) => s.source_type === 'web');
  const n8nActions = message?.n8n_actions || [];

  const targetPath =
    activeComparePath ||
    selectedNotePath ||
    (obsidianSources.length > 0 && obsidianSources[0].path ? obsidianSources[0].path : null);

  useEffect(() => {
    setActiveComparePath(null);
  }, [selectedNotePath, altNotePath]);

  useEffect(() => {
    if (!targetPath) {
      setNotePreview(null);
      setError('');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    readVaultNote(targetPath)
      .then((data) => {
        if (!cancelled) {
          setNotePreview(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setNotePreview(null);
          setError(err instanceof Error ? err.message : 'Notiz konnte nicht geladen werden.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [targetPath]);

  const hasNothing =
    !selectedNotePath &&
    obsidianSources.length === 0 &&
    webSources.length === 0 &&
    n8nActions.length === 0;

  if (hasNothing) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
        <FileText size={24} style={{ color: 'var(--text-muted)' }} />
        <p className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>
          Keine Quellen ausgewählt
        </p>
        <p className="max-w-[260px] text-[12px]" style={{ color: 'var(--text-muted)' }}>
          Klicke am Ende einer Aqua-Antwort auf die Obsidian-, Web- oder n8n-Zusammenfassung, um Details und Notiz-Vorschauen zu sehen.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3.5">
      {/* Duplicate Comparison Switcher (when opened from Brain-Gärtner) */}
      {selectedNotePath && altNotePath && (
        <div
          className="flex flex-col gap-1.5 rounded-xl p-2.5"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--amber-border)',
          }}
        >
          <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--amber)' }}>
            Duplikat-Vergleich
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setActiveComparePath(selectedNotePath)}
              className="cursor-pointer truncate rounded-lg px-2 py-1.5 text-[11.5px] font-medium"
              style={{
                background: targetPath === selectedNotePath ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                border: `1px solid ${targetPath === selectedNotePath ? 'var(--accent-border)' : 'var(--border-subtle)'}`,
                color: targetPath === selectedNotePath ? 'var(--accent-bright)' : 'var(--text-secondary)',
              }}
              title={selectedNotePath}
            >
              Duplikat
            </button>
            <button
              type="button"
              onClick={() => setActiveComparePath(altNotePath)}
              className="cursor-pointer truncate rounded-lg px-2 py-1.5 text-[11.5px] font-medium"
              style={{
                background: targetPath === altNotePath ? 'var(--accent-soft)' : 'var(--bg-canvas)',
                border: `1px solid ${targetPath === altNotePath ? 'var(--accent-border)' : 'var(--border-subtle)'}`,
                color: targetPath === altNotePath ? 'var(--accent-bright)' : 'var(--text-secondary)',
              }}
              title={altNotePath}
            >
              Original
            </button>
          </div>
        </div>
      )}

      {/* Live Note Preview */}
      {targetPath && (
        <div
          className="flex flex-col gap-2 rounded-xl p-3"
          style={{
            background: 'var(--bg-code)',
            border: '1px solid var(--border-default)',
          }}
        >
          <div
            className="flex items-center justify-between gap-2 pb-2"
            style={{ borderBottom: '1px solid var(--border-subtle)' }}
          >
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                Notiz-Vorschau
              </div>
              <div className="truncate font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                {targetPath}
              </div>
            </div>
            {(notePreview?.obsidian_uri || buildObsidianUri(vaultName, targetPath)) && (
              <a
                href={notePreview?.obsidian_uri || buildObsidianUri(vaultName, targetPath)}
                className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold no-underline"
                style={{
                  background: 'var(--accent-soft)',
                  border: '1px solid var(--accent-border)',
                  color: 'var(--accent-bright)',
                }}
              >
                <ExternalLink size={11} /> In Obsidian
              </a>
            )}
          </div>

          {loading ? (
            <div className="flex items-center gap-2 py-6 text-[12px]" style={{ color: 'var(--text-muted)' }}>
              <Loader2 size={14} className="animate-spin" /> Lade Notiz…
            </div>
          ) : error ? (
            <p className="text-[12px]" style={{ color: 'var(--rose)' }}>
              {error}
            </p>
          ) : notePreview ? (
            <div className="aqua-prose max-h-[300px] overflow-y-auto pr-1 text-[12.5px]">
              <ReactMarkdown
                remarkPlugins={[remarkGfm, remarkMath]}
                rehypePlugins={[[rehypeKatex, { strict: false }]]}
              >
                {normalizeLatexDelimiters(notePreview.content)}
              </ReactMarkdown>
              {notePreview.truncated && (
                <p className="mt-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Gekürzt angezeigt ({notePreview.total_chars.toLocaleString('de-DE')} Zeichen gesamt).
                </p>
              )}
            </div>
          ) : null}
        </div>
      )}

      {/* Obsidian Sources List */}
      {obsidianSources.length > 0 && (
        <div className="flex flex-col gap-2">
          <div
            className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.05em]"
            style={{ color: 'var(--text-muted)' }}
          >
            <span>Obsidian-Quellen ({obsidianSources.length})</span>
            <span>Klick = Vorschau</span>
          </div>
          {obsidianSources.map((src, idx) => {
            const path = src.path || '';
            const isSelected = path && path === targetPath;
            return (
              <button
                key={`${path}-${idx}`}
                type="button"
                onClick={() => {
                  setActiveComparePath(null);
                  onSelectNotePath(path || null);
                }}
                className="flex cursor-pointer flex-col gap-1 rounded-[10px] p-2.5 text-left transition-colors"
                style={{
                  background: 'var(--bg-surface)',
                  border: `1px solid ${isSelected ? 'var(--accent-border)' : 'var(--border-subtle)'}`,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 truncate text-[12.5px] font-semibold">
                    {src.is_archived && <Archive size={12} style={{ color: 'var(--amber)' }} />}
                    <span className="truncate">{src.filename || 'Notiz'}</span>
                  </span>
                  {typeof src.score === 'number' && (
                    <span
                      className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[10.5px]"
                      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      {src.score.toFixed(3)}
                    </span>
                  )}
                </div>
                <div className="truncate font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {path}
                  {src.heading_path ? ` · ${src.heading_path}` : ''}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Web Sources */}
      {webSources.length > 0 && (
        <div className="flex flex-col gap-2">
          <div
            className="text-[11px] font-semibold uppercase tracking-[0.05em]"
            style={{ color: 'var(--text-muted)' }}
          >
            Web-Quellen ({webSources.length})
          </div>
          {webSources.map((src, idx) => {
            const url = src.url || '';
            return (
              <a
                key={`${url}-${idx}`}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex flex-col gap-1 rounded-[10px] p-2.5 no-underline transition-colors"
                style={{
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-semibold">
                    <Globe size={12} style={{ color: 'var(--accent)' }} />
                    <span className="truncate">{src.title || url}</span>
                  </span>
                  <ExternalLink size={12} style={{ color: 'var(--accent)' }} />
                </div>
                <div className="truncate font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {url}
                </div>
              </a>
            );
          })}
        </div>
      )}

      {/* n8n Actions */}
      {n8nActions.length > 0 && (
        <div className="flex flex-col gap-2">
          <div
            className="text-[11px] font-semibold uppercase tracking-[0.05em]"
            style={{ color: 'var(--text-muted)' }}
          >
            n8n-Aktionen ({n8nActions.length})
          </div>
          {n8nActions.map((act, idx) => (
            <div
              key={`${act.instruction}-${idx}`}
              className="flex flex-col gap-1.5 rounded-[10px] p-2.5"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold">
                  <Zap size={12} style={{ color: 'var(--green)' }} />
                  {act.category || 'n8n'}
                </span>
                <span
                  className="text-[11px] font-semibold"
                  style={{ color: act.status === 'error' ? 'var(--rose)' : 'var(--green)' }}
                >
                  {act.status === 'error' ? 'Fehler' : '✓ OK'}
                </span>
              </div>
              <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                {act.instruction}
              </div>
              {act.output_preview && (
                <div
                  className="rounded-md p-2 font-mono text-[11px]"
                  style={{ background: 'var(--bg-code)', color: 'var(--text-muted)' }}
                >
                  {act.output_preview}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
