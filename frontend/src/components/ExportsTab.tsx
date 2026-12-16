import { Download, Eye, FileText, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { exportDownloadUrl, previewExport } from '../api/client';
import type { ExportItem, ExportPreview } from '../types/aqua';

interface ExportsTabProps {
  exportsList: ExportItem[];
  onRefresh: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}

export function ExportsTab({ exportsList, onRefresh }: ExportsTabProps) {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'docx' | 'md' | 'txt'>('all');
  const [preview, setPreview] = useState<ExportPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return exportsList.filter((item) => {
      if (typeFilter !== 'all' && item.file_type !== typeFilter) return false;
      if (q && !item.filename.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [exportsList, query, typeFilter]);

  const handlePreview = async (filename: string) => {
    setPreviewLoading(true);
    setPreviewError('');
    try {
      const data = await previewExport(filename);
      setPreview(data);
    } catch (err) {
      setPreview(null);
      setPreviewError(err instanceof Error ? err.message : 'Vorschau fehlgeschlagen.');
    } finally {
      setPreviewLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.05em]"
        style={{ color: 'var(--text-muted)' }}
      >
        <span>Export-Bibliothek ({filtered.length})</span>
        <button
          type="button"
          onClick={onRefresh}
          title="Aktualisieren"
          className="inline-flex cursor-pointer items-center gap-1 text-[11px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <RefreshCw size={11} /> Aktualisieren
        </button>
      </div>

      {/* Search */}
      <div className="relative flex items-center">
        <Search
          size={13}
          className="pointer-events-none absolute left-2.5"
          style={{ color: 'var(--text-muted)' }}
        />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Exports filtern (z. B. Lebenslauf, SAP)…"
          className="h-8 w-full rounded-[10px] pl-8 pr-2.5 text-[12.5px] outline-none"
          style={{
            background: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        />
      </div>

      {/* Filter pills */}
      <div className="flex gap-1.5">
        {(['all', 'docx', 'md', 'txt'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTypeFilter(t)}
            className="cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium uppercase"
            style={{
              background: typeFilter === t ? 'var(--accent-soft)' : 'var(--bg-surface)',
              border: `1px solid ${typeFilter === t ? 'var(--accent-border)' : 'var(--border-subtle)'}`,
              color: typeFilter === t ? 'var(--accent-bright)' : 'var(--text-secondary)',
            }}
          >
            {t === 'all' ? 'Alle' : t}
          </button>
        ))}
      </div>

      {/* Preview Box */}
      {(previewLoading || preview || previewError) && (
        <div
          className="flex flex-col gap-2 rounded-xl p-3"
          style={{
            background: 'var(--bg-code)',
            border: '1px solid var(--border-default)',
          }}
        >
          <div
            className="flex items-center justify-between gap-2 pb-1.5"
            style={{ borderBottom: '1px solid var(--border-subtle)' }}
          >
            <span className="truncate text-[12px] font-semibold">
              {preview?.filename || 'Vorschau'}
            </span>
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                setPreviewError('');
              }}
              className="cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              <X size={13} />
            </button>
          </div>
          {previewLoading ? (
            <div className="flex items-center gap-2 py-4 text-[12px]" style={{ color: 'var(--text-muted)' }}>
              <Loader2 size={14} className="animate-spin" /> Lade Vorschau…
            </div>
          ) : previewError ? (
            <p className="text-[12px]" style={{ color: 'var(--rose)' }}>
              {previewError}
            </p>
          ) : preview ? (
            <pre
              className="max-h-[240px] overflow-y-auto whitespace-pre-wrap font-sans text-[12px] leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              {preview.content || '(Keine Textinhalte erkannt)'}
            </pre>
          ) : null}
        </div>
      )}

      {/* List */}
      <div className="flex flex-col gap-2">
        {filtered.map((item) => {
          const isDocx = item.file_type === 'docx';
          return (
            <div
              key={item.filename}
              className="flex items-center justify-between gap-2 rounded-[10px] px-2.5 py-2"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-[10px] font-bold uppercase"
                  style={{
                    background: isDocx ? 'var(--accent-soft)' : 'var(--amber-soft)',
                    border: `1px solid ${isDocx ? 'var(--accent-border)' : 'var(--amber-border)'}`,
                    color: isDocx ? 'var(--accent)' : 'var(--amber)',
                  }}
                >
                  {item.file_type}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[12.5px] font-semibold" title={item.filename}>
                    {item.filename}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {formatRelativeDate(item.modified_at)} · {formatSize(item.size_bytes)}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => handlePreview(item.filename)}
                  title="Vorschau"
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md"
                  style={{
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-default)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <Eye size={13} />
                </button>
                <a
                  href={exportDownloadUrl(item.filename)}
                  download={item.filename}
                  title="Herunterladen"
                  className="flex h-7 w-7 items-center justify-center rounded-md no-underline"
                  style={{
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Download size={13} />
                </a>
              </div>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="flex flex-col items-center gap-1.5 py-10 text-center">
            <FileText size={22} style={{ color: 'var(--text-muted)' }} />
            <p className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
              Keine passenden Exports gefunden.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
