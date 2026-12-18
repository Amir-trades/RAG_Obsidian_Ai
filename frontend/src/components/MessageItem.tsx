import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  FileCheck2,
  FileEdit,
  Paperclip,
  Pencil,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { isValidElement, memo, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { exportDownloadUrl } from '../api/client';
import type { ArchiveProposal, ChatMessage } from '../types/aqua';
import { normalizeLatexDelimiters } from '../utils/markdownMath';

interface MessageItemProps {
  message: ChatMessage;
  messageIndex: number;
  isLastAssistant: boolean;
  previousUserHadAttachments: boolean;
  isStreamingLive?: boolean;
  disabledActions?: boolean;
  onCopyText: (text: string) => void;
  onEditUserMessage?: (index: number, newPrompt: string) => void;
  onRegenerate?: () => void;
  onOpenSources: (messageIndex: number) => void;
  onOpenSaveTab: () => void;
  onOpenSavedNote: (path: string) => void;
  onApproveArchive?: (proposal: ArchiveProposal) => Promise<void>;
  onDiscardArchive?: (proposalId: string) => Promise<void>;
}

function extractTextFromChildren(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractTextFromChildren).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractTextFromChildren(node.props.children);
  }
  return '';
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);

  let language = 'code';
  if (isValidElement<{ className?: string }>(children)) {
    const match = /language-([\w-]+)/.exec(children.props.className || '');
    if (match) language = match[1];
  }
  const rawCode = extractTextFromChildren(children).replace(/\n$/, '');

  const handleCopy = () => {
    void navigator.clipboard.writeText(rawCode).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div
      className="my-3 overflow-hidden rounded-[10px]"
      style={{
        background: 'var(--bg-code)',
        border: '1px solid var(--border-default)',
      }}
    >
      <div
        className="flex items-center justify-between px-3 py-1.5 text-[11px]"
        style={{
          borderBottom: '1px solid var(--border-subtle)',
          color: 'var(--text-muted)',
        }}
      >
        <span className="font-mono uppercase tracking-wider">{language}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:opacity-100"
          style={{ color: copied ? 'var(--green)' : 'var(--text-secondary)' }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? 'Kopiert' : 'Kopieren'}</span>
        </button>
      </div>
      <pre className="m-0 overflow-x-auto p-3.5 text-[12.5px] leading-relaxed font-mono">
        {children}
      </pre>
    </div>
  );
}

const MARKDOWN_REMARK_PLUGINS = [remarkGfm, remarkMath];
const MARKDOWN_REHYPE_PLUGINS: Parameters<typeof ReactMarkdown>[0]['rehypePlugins'] = [
  [rehypeKatex, { strict: false }],
  rehypeHighlight,
];
const MARKDOWN_COMPONENTS: Parameters<typeof ReactMarkdown>[0]['components'] = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
};

export const MessageItem = memo(function MessageItem({
  message,
  messageIndex,
  isLastAssistant,
  previousUserHadAttachments,
  isStreamingLive = false,
  disabledActions = false,
  onCopyText,
  onEditUserMessage,
  onRegenerate,
  onOpenSources,
  onOpenSaveTab,
  onOpenSavedNote,
  onApproveArchive,
  onDiscardArchive,
}: MessageItemProps) {
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(message.content);
  const [stepsExpanded, setStepsExpanded] = useState(isStreamingLive);
  const [archivingId, setArchivingId] = useState<string | null>(null);

  const renderedMarkdown = useMemo(() => {
    if (message.role !== 'assistant' || !message.content) return null;
    return (
      <div className="aqua-prose">
        <ReactMarkdown
          remarkPlugins={MARKDOWN_REMARK_PLUGINS}
          rehypePlugins={MARKDOWN_REHYPE_PLUGINS}
          components={MARKDOWN_COMPONENTS}
        >
          {normalizeLatexDelimiters(message.content)}
        </ReactMarkdown>
      </div>
    );
  }, [message.role, message.content]);

  const handleCopy = () => {
    onCopyText(message.content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  if (message.role === 'user') {
    return (
      <div className="group flex flex-col items-end gap-1.5 self-end max-w-[84%]">
        {message.attachment_names.length > 0 && (
          <div className="flex flex-wrap justify-end gap-1.5">
            {message.attachment_names.map((name, i) => (
              <span
                key={`${name}-${i}`}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px]"
                style={{
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Paperclip size={12} style={{ color: 'var(--accent)' }} />
                {name}
              </span>
            ))}
          </div>
        )}

        {editing ? (
          <div
            className="flex w-full min-w-[320px] flex-col gap-2 rounded-2xl p-3 sm:min-w-[460px]"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--accent-border)',
            }}
          >
            <textarea
              autoFocus
              rows={3}
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              className="w-full resize-y bg-transparent text-[14px] outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditText(message.content);
                  setEditing(false);
                }}
                className="cursor-pointer rounded-md px-2.5 py-1 text-[12px]"
                style={{
                  border: '1px solid var(--border-default)',
                  color: 'var(--text-secondary)',
                }}
              >
                Abbrechen
              </button>
              <button
                type="button"
                onClick={() => {
                  if (editText.trim() && onEditUserMessage) {
                    setEditing(false);
                    onEditUserMessage(messageIndex, editText.trim());
                  }
                }}
                className="cursor-pointer rounded-md px-3 py-1 text-[12px] font-semibold"
                style={{
                  background: 'var(--accent)',
                  color: 'var(--accent-contrast-text)',
                }}
              >
                Speichern &amp; neu senden
              </button>
            </div>
          </div>
        ) : (
          <>
            <div
              className="whitespace-pre-wrap rounded-[16px_16px_4px_16px] px-4 py-3 text-[14px] leading-relaxed"
              style={{
                background: 'var(--bg-user-msg)',
                border: '1px solid var(--border-default)',
                color: 'var(--text-primary)',
              }}
            >
              {message.content}
            </div>
            {!disabledActions && (
              <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                {onEditUserMessage && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditText(message.content);
                      setEditing(true);
                    }}
                    className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] transition-colors"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <Pencil size={11} /> Bearbeiten
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] transition-colors"
                  style={{ color: copied ? 'var(--green)' : 'var(--text-muted)' }}
                >
                  {copied ? <Check size={11} /> : <Copy size={11} />}
                  {copied ? 'Kopiert' : 'Kopieren'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  // Assistant Message
  const obsidianCount = message.sources.filter((s) => s.source_type !== 'web').length;
  const webCount = message.sources.filter((s) => s.source_type === 'web').length;
  const n8nActions = message.n8n_actions || [];
  const n8nCount = n8nActions.length;
  const n8nCategories = Array.from(new Set(n8nActions.map((a) => a.category).filter(Boolean)));
  const hasAnySourceOrAction = obsidianCount > 0 || webCount > 0 || n8nCount > 0;
  const toolSteps = message.tool_steps || [];

  return (
    <div className="group flex flex-col gap-3">
      {/* Assistant Header */}
      <div className="flex items-center gap-2">
        <div
          className="flex h-[22px] w-[22px] items-center justify-center rounded-[6px]"
          style={{
            background: 'var(--accent-soft)',
            border: '1px solid var(--accent-border)',
            boxShadow: 'var(--accent-glow)',
            color: 'var(--accent)',
          }}
        >
          <Sparkles size={12} />
        </div>
        <span className="text-[13px] font-semibold">Aqua</span>
        {isStreamingLive && (
          <span
            className="inline-flex items-center gap-1.5 text-[11.5px]"
            style={{ color: 'var(--accent-bright)' }}
          >
            <span
              className="aqua-pulse h-1.5 w-1.5 rounded-full"
              style={{ background: 'var(--accent)' }}
            />
            antwortet…
          </span>
        )}
        {message.cancelled && (
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
            style={{
              background: 'var(--rose-soft)',
              border: '1px solid var(--rose-border)',
              color: 'var(--rose)',
            }}
          >
            <Square size={9} fill="currentColor" /> Gestoppt
          </span>
        )}
      </div>

      {/* Collapsible Tool / Activity Timeline */}
      {toolSteps.length > 0 && (
        <div
          className="overflow-hidden rounded-[10px]"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={() => setStepsExpanded((prev) => !prev)}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-2 text-[12px] transition-colors"
            style={{ color: 'var(--text-secondary)' }}
          >
            <span className="flex items-center gap-2">
              {isStreamingLive ? (
                <span
                  className="aqua-pulse h-2 w-2 rounded-full"
                  style={{ background: 'var(--accent)' }}
                />
              ) : (
                <span style={{ color: 'var(--accent)' }}>✓</span>
              )}
              <span>
                {isStreamingLive
                  ? toolSteps[toolSteps.length - 1]
                  : `${toolSteps.length} Arbeitsschritt${toolSteps.length === 1 ? '' : 'e'} ausgeführt`}
              </span>
            </span>
            {stepsExpanded || isStreamingLive ? (
              <ChevronDown size={14} />
            ) : (
              <ChevronRight size={14} />
            )}
          </button>

          {(stepsExpanded || isStreamingLive) && (
            <div
              className="flex flex-col gap-1.5 px-3 py-2 text-[12px]"
              style={{
                borderTop: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              {toolSteps.map((step, idx) => (
                <div key={`${step}-${idx}`} className="flex items-center gap-2">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      isStreamingLive && idx === toolSteps.length - 1 ? 'aqua-pulse' : ''
                    }`}
                    style={{ background: 'var(--accent)' }}
                  />
                  <span>{step}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Markdown Body */}
      {renderedMarkdown}

      {/* Direct Saved & Archived Notes Badges */}
      {(message.saved_notes.length > 0 || (message.archived_notes?.length ?? 0) > 0) && (
        <div className="flex flex-wrap gap-2">
          {message.saved_notes.map((note, idx) => (
            <button
              key={`${note.path}-${idx}`}
              type="button"
              onClick={() => onOpenSavedNote(note.path)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-opacity hover:opacity-90"
              style={{
                background: 'var(--green-soft)',
                border: '1px solid var(--green-border)',
                color: 'var(--green)',
              }}
            >
              <FileCheck2 size={13} />
              <span>Gespeichert: {note.path}</span>
            </button>
          ))}
          {(message.archived_notes || []).map((note, idx) => (
            <button
              key={`arch-${note.target_path}-${idx}`}
              type="button"
              onClick={() => onOpenSavedNote(note.target_path)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-opacity hover:opacity-90"
              style={{
                background: 'var(--green-soft)',
                border: '1px solid var(--green-border)',
                color: 'var(--green)',
              }}
            >
              <Archive size={13} />
              <span>Archiviert: {note.target_path}</span>
            </button>
          ))}
        </div>
      )}

      {/* Pending Archive Proposals */}
      {(message.pending_archives?.length ?? 0) > 0 && (
        <div className="flex flex-col gap-2">
          {(message.pending_archives || []).map((proposal) => {
            const isBusy = archivingId === proposal.proposal_id;
            return (
              <div
                key={proposal.proposal_id}
                className="flex flex-col gap-2.5 rounded-[12px] p-3"
                style={{
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--amber-border)',
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <div
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                      style={{
                        background: 'var(--amber-soft)',
                        border: '1px solid var(--amber-border)',
                        color: 'var(--amber)',
                      }}
                    >
                      <Archive size={14} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold">
                        Archiv-Vorschlag: {proposal.filename || proposal.relative_path}
                      </div>
                      {proposal.reason && (
                        <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                          {proposal.reason}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div
                  className="rounded-md px-2.5 py-1.5 font-mono text-[11px]"
                  style={{
                    background: 'var(--bg-code)',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-muted)',
                  }}
                >
                  {proposal.relative_path} &nbsp;→&nbsp; {proposal.target_preview}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onApproveArchive && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={async () => {
                        setArchivingId(proposal.proposal_id);
                        try {
                          await onApproveArchive(proposal);
                        } finally {
                          setArchivingId(null);
                        }
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-semibold disabled:opacity-50"
                      style={{
                        background: 'var(--accent-soft)',
                        border: '1px solid var(--accent-border)',
                        color: 'var(--accent-bright)',
                      }}
                    >
                      <Archive size={12} />
                      {isBusy ? 'Verschiebe…' : 'Ins Archiv verschieben'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenSavedNote(proposal.relative_path)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1.5 text-[12px] font-medium"
                    style={{
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-default)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <Eye size={12} /> Vorschau
                  </button>
                  {onDiscardArchive && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={async () => {
                        setArchivingId(proposal.proposal_id);
                        try {
                          await onDiscardArchive(proposal.proposal_id);
                        } finally {
                          setArchivingId(null);
                        }
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1.5 text-[12px] font-medium disabled:opacity-50"
                      style={{
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border-default)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <X size={12} /> Verwerfen
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Inline Export & Save Proposal Cards */}
      {(message.downloads.length > 0 || message.pending_saves.length > 0) && (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {message.downloads.map((dl, idx) => {
            const ext = (dl.file_type || dl.filename.split('.').pop() || 'FILE').toUpperCase();
            return (
              <div
                key={`${dl.filename}-${idx}`}
                className="flex items-center justify-between gap-2.5 rounded-[10px] px-3 py-2.5"
                style={{
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-default)',
                }}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-[10px] font-bold"
                    style={{
                      background: 'var(--accent-soft)',
                      border: '1px solid var(--accent-border)',
                      color: 'var(--accent)',
                    }}
                  >
                    {ext}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold">{dl.filename}</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Export bereit
                    </div>
                  </div>
                </div>
                <a
                  href={exportDownloadUrl(dl.filename)}
                  download={dl.filename}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 text-[12px] font-medium no-underline transition-colors"
                  style={{
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Download size={12} /> Laden
                </a>
              </div>
            );
          })}

          {message.pending_saves.map((proposal) => (
            <div
              key={proposal.proposal_id}
              className="flex items-center justify-between gap-2.5 rounded-[10px] px-3 py-2.5"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--amber-border)',
              }}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <div
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                  style={{
                    background: 'var(--amber-soft)',
                    border: '1px solid var(--amber-border)',
                    color: 'var(--amber)',
                  }}
                >
                  <FileEdit size={15} />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold">Speichervorschlag</div>
                  <div className="truncate font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {proposal.target_folder}/{proposal.filename}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenSaveTab}
                className="shrink-0 cursor-pointer rounded-md px-2.5 py-1.5 text-[12px] font-semibold"
                style={{
                  background: 'var(--accent-soft)',
                  border: '1px solid var(--accent-border)',
                  color: 'var(--accent-bright)',
                }}
              >
                Prüfen &amp; Bearbeiten
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Message Footer: Source & Action Summary + Copy / Regenerate */}
      {!isStreamingLive && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 pt-2"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {hasAnySourceOrAction ? (
              <>
                {obsidianCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenSources(messageIndex)}
                    title="Obsidian-Quellen im Inspector öffnen"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors"
                    style={{
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--purple)' }} />
                    {obsidianCount} Obsidian
                  </button>
                )}
                {webCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenSources(messageIndex)}
                    title="Web-Quellen im Inspector öffnen"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors"
                    style={{
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent)' }} />
                    {webCount} Web
                  </button>
                )}
                {n8nCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenSources(messageIndex)}
                    title="n8n-Aktionen im Inspector öffnen"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors"
                    style={{
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: 'var(--green)' }} />
                    {n8nCount} n8n{n8nCategories.length > 0 ? ` · ${n8nCategories.join(', ')}` : ''}
                  </button>
                )}
              </>
            ) : (
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Keine externen Quellen genutzt
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] transition-colors"
              style={{ color: copied ? 'var(--green)' : 'var(--text-muted)' }}
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
              {copied ? 'Kopiert' : 'Kopieren'}
            </button>

            {isLastAssistant && onRegenerate && !disabledActions && (
              <button
                type="button"
                onClick={onRegenerate}
                title={
                  previousUserHadAttachments
                    ? 'Antwort neu generieren (basiert auf extrahiertem Anhang-Text)'
                    : 'Antwort neu generieren'
                }
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] transition-colors"
                style={{ color: 'var(--text-muted)' }}
              >
                <RotateCcw size={12} />
                Neu generieren
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
