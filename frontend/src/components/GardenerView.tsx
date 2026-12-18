import { Archive, Check, ExternalLink, Eye, Loader2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { GardenerStatusResponse } from '../types/aqua';

interface GardenerViewProps {
  gardener: GardenerStatusResponse;
  scanning: boolean;
  totalNotes: number;
  onScan: () => Promise<void>;
  onDecide: (questionId: string, action: string) => Promise<void>;
  onPreviewNote: (path: string, altPath?: string) => void;
}

function formatLastCheck(days: number | null): string {
  if (days === null) return 'Noch nie';
  if (days === 0) return 'Heute';
  if (days === 1) return 'Gestern';
  return `vor ${days} Tagen`;
}

function reasonBadgeLabel(reason: string): string {
  const lower = reason.toLowerCase();
  if (lower.includes('duplikat')) return 'Duplikat';
  if (lower.includes('inbox')) return 'Inbox-Hygiene';
  if (lower.includes('erledigt') || lower.includes('done')) return 'Erledigt';
  return 'Prüfvorschlag';
}

export function GardenerView({
  gardener,
  scanning,
  totalNotes,
  onScan,
  onDecide,
  onPreviewNote,
}: GardenerViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleAction = async (questionId: string, action: string) => {
    setBusyId(questionId);
    try {
      await onDecide(questionId, action);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-6">
      <div className="mx-auto flex w-full max-w-[900px] flex-col gap-5">
        {/* Hero */}
        <div
          className="flex flex-col justify-between gap-4 rounded-[14px] p-5 sm:flex-row sm:items-center"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-default)',
          }}
        >
          <div>
            <div className="flex items-center gap-2">
              <Sparkles size={18} style={{ color: 'var(--accent)' }} />
              <h2 className="text-[18px] font-semibold tracking-[-0.015em]">
                Brain-Gärtner
              </h2>
            </div>
            <p className="mt-1 text-[13px]" style={{ color: 'var(--text-secondary)' }}>
              Findet Duplikate, erledigte Notizen außerhalb des Archivs und liegengebliebene Inbox-Einträge — jede Änderung erfordert deine Bestätigung.
            </p>
          </div>
          <button
            type="button"
            disabled={scanning}
            onClick={() => void onScan()}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[10px] px-4 text-[13px] font-semibold transition-opacity disabled:opacity-60"
            style={{
              background: 'linear-gradient(135deg, var(--accent), var(--accent-blue))',
              color: 'var(--accent-contrast-text)',
              boxShadow: 'var(--accent-glow)',
            }}
          >
            {scanning && <Loader2 size={14} className="animate-spin" />}
            {scanning ? 'Prüfe Vault…' : 'Vault jetzt prüfen'}
          </button>
        </div>

        {/* Metrics */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div
            className="rounded-[10px] px-4 py-3"
            style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}
          >
            <div className="font-mono text-[20px] font-semibold">{gardener.questions.length}</div>
            <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              Offene Vorschläge
            </div>
          </div>
          <div
            className="rounded-[10px] px-4 py-3"
            style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}
          >
            <div className="font-mono text-[20px] font-semibold">
              {formatLastCheck(gardener.days_since_last_check)}
            </div>
            <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              Letzter Check
            </div>
          </div>
          <div
            className="rounded-[10px] px-4 py-3"
            style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}
          >
            <div className="font-mono text-[20px] font-semibold">
              {totalNotes || gardener.total_notes}
            </div>
            <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              Indexierte Notizen
            </div>
          </div>
        </div>

        {gardener.status && (
          <p className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
            {gardener.status}
          </p>
        )}

        {/* Question Cards */}
        {gardener.questions.length === 0 ? (
          <div
            className="flex flex-col items-center gap-2 rounded-[14px] py-14 text-center"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <Sparkles size={24} style={{ color: 'var(--accent)' }} />
            <p className="text-[14px] font-semibold">Aktuell keine offenen Aufräum-Vorschläge</p>
            <p className="max-w-[380px] text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
              Klicke oben auf „Vault jetzt prüfen“, um dein Obsidian-Vault auf Duplikate und veraltete Notizen zu scannen.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {gardener.questions.map((q) => {
              const filename = q.path.split('/').pop() || q.path;
              const isDuplicate = q.suggested_action === 'archive_duplicate';
              const isBusy = busyId === q.id;
              return (
                <div
                  key={q.id}
                  className="flex flex-col gap-3 rounded-[14px] p-4"
                  style={{
                    background: 'var(--bg-surface)',
                    border: '1px solid var(--border-default)',
                  }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[14.5px] font-semibold">{filename}</div>
                      <p className="mt-1 text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                        {q.question}
                      </p>
                    </div>
                    <span
                      className="shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                      style={{ background: 'var(--amber-soft)', color: 'var(--amber)' }}
                    >
                      {reasonBadgeLabel(q.reason)}
                    </span>
                  </div>

                  <div
                    className="rounded-md px-3 py-2 font-mono text-[11.5px]"
                    style={{
                      background: 'var(--bg-code)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    {q.path} &nbsp;→&nbsp; {q.target_preview}
                    {q.related_path && (
                      <div className="mt-1">Original: {q.related_path}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleAction(q.id, q.suggested_action)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50"
                      style={{
                        background: 'var(--accent-soft)',
                        border: '1px solid var(--accent-border)',
                        color: 'var(--accent-bright)',
                      }}
                    >
                      <Archive size={13} />
                      {isDuplicate ? 'Duplikat archivieren' : 'Ins Archiv verschieben'}
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleAction(q.id, 'keep')}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium disabled:opacity-50"
                      style={{
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border-default)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <Check size={13} /> 90 Tage behalten
                    </button>

                    <button
                      type="button"
                      onClick={() => onPreviewNote(q.path, q.related_path || undefined)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium"
                      style={{
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border-default)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <Eye size={13} /> Vorschau im Inspector
                    </button>

                    {q.obsidian_uri && (
                      <a
                        href={q.obsidian_uri}
                        className="inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-[12px] font-medium no-underline"
                        style={{
                          background: 'var(--bg-elevated)',
                          border: '1px solid var(--border-default)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <ExternalLink size={12} /> In Obsidian öffnen
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
