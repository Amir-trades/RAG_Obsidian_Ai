import { Check, Eye, FileCheck, Pencil, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import type { SaveProposal } from '../types/aqua';
import { normalizeLatexDelimiters } from '../utils/markdownMath';

interface SaveProposalTabProps {
  proposals: Array<{ messageIndex: number; proposal: SaveProposal }>;
  vaultFolders: string[];
  onApprove: (
    proposalId: string,
    edited: { target_folder: string; filename: string; content: string; mode?: string },
  ) => Promise<void>;
  onDiscard: (proposalId: string) => Promise<void>;
}

interface ProposalEditorCardProps {
  proposal: SaveProposal;
  vaultFolders: string[];
  onApprove: SaveProposalTabProps['onApprove'];
  onDiscard: SaveProposalTabProps['onDiscard'];
}

function ProposalEditorCard({
  proposal,
  vaultFolders,
  onApprove,
  onDiscard,
}: ProposalEditorCardProps) {
  const [folder, setFolder] = useState(proposal.target_folder || 'Inbox');
  const [customFolderMode, setCustomFolderMode] = useState(
    !vaultFolders.includes(proposal.target_folder || 'Inbox'),
  );
  const [filename, setFilename] = useState(proposal.filename || 'Neue Notiz.md');
  const [content, setContent] = useState(proposal.content || '');
  const [previewMode, setPreviewMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setFolder(proposal.target_folder || 'Inbox');
    setFilename(proposal.filename || 'Neue Notiz.md');
    setContent(proposal.content || '');
    setError('');
  }, [proposal.proposal_id, proposal.target_folder, proposal.filename, proposal.content]);

  const folderOptions = Array.from(new Set([...vaultFolders, proposal.target_folder || 'Inbox']));

  const handleSave = async () => {
    setError('');
    setSaving(true);
    try {
      await onApprove(proposal.proposal_id, {
        target_folder: folder.trim() || 'Inbox',
        filename: filename.trim() || 'Neue Notiz.md',
        content,
        mode: proposal.mode || 'create',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Speichern fehlgeschlagen.');
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = async () => {
    setError('');
    setSaving(true);
    try {
      await onDiscard(proposal.proposal_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verwerfen fehlgeschlagen.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="flex flex-col gap-3 rounded-xl p-3"
      style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-default)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold" style={{ color: 'var(--amber)' }}>
          Speichervorschlag · Modus: {proposal.mode || 'create'}
        </span>
        <button
          type="button"
          onClick={() => setPreviewMode((p) => !p)}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium"
          style={{
            background: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          {previewMode ? <Pencil size={11} /> : <Eye size={11} />}
          {previewMode ? 'Bearbeiten' : 'Vorschau'}
        </button>
      </div>

      {/* Folder */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <label className="text-[11.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Zielordner im Vault
          </label>
          <button
            type="button"
            onClick={() => setCustomFolderMode((prev) => !prev)}
            className="cursor-pointer text-[11px]"
            style={{ color: 'var(--accent-bright)' }}
          >
            {customFolderMode ? 'Aus Liste wählen' : 'Eigener Pfad'}
          </button>
        </div>
        {customFolderMode ? (
          <input
            type="text"
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            placeholder="z. B. Projekte/Aqua"
            className="rounded-md px-2.5 py-2 text-[12.5px] outline-none"
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-default)',
              color: 'var(--text-primary)',
            }}
          />
        ) : (
          <select
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            className="rounded-md px-2.5 py-2 text-[12.5px] outline-none"
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-default)',
              color: 'var(--text-primary)',
            }}
          >
            {folderOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Filename */}
      <div className="flex flex-col gap-1">
        <label className="text-[11.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          Dateiname
        </label>
        <input
          type="text"
          value={filename}
          onChange={(e) => setFilename(e.target.value)}
          className="rounded-md px-2.5 py-2 text-[12.5px] outline-none"
          style={{
            background: 'var(--bg-canvas)',
            border: '1px solid var(--border-default)',
            color: 'var(--text-primary)',
          }}
        />
      </div>

      {/* Markdown Content */}
      <div className="flex flex-col gap-1">
        <label className="text-[11.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          Markdown-Inhalt
        </label>
        {previewMode ? (
          <div
            className="aqua-prose max-h-[280px] min-h-[180px] overflow-y-auto rounded-md p-3 text-[12.5px]"
            style={{
              background: 'var(--bg-code)',
              border: '1px solid var(--border-default)',
            }}
          >
            <ReactMarkdown
              remarkPlugins={[remarkGfm, remarkMath]}
              rehypePlugins={[[rehypeKatex, { strict: false }]]}
            >
              {normalizeLatexDelimiters(content)}
            </ReactMarkdown>
          </div>
        ) : (
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={10}
            className="min-h-[200px] w-full resize-y rounded-md p-2.5 font-mono text-[12px] leading-relaxed outline-none"
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-default)',
              color: 'var(--text-primary)',
            }}
          />
        )}
      </div>

      {error && (
        <div
          className="rounded-lg px-2.5 py-2 text-[12px]"
          style={{
            background: 'var(--rose-soft)',
            border: '1px solid var(--rose-border)',
            color: 'var(--rose)',
          }}
        >
          {error}
        </div>
      )}

      <div className="flex gap-2 pt-1">
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-semibold transition-opacity disabled:opacity-50"
          style={{
            background: 'linear-gradient(135deg, var(--accent), var(--accent-blue))',
            color: 'var(--accent-contrast-text)',
            boxShadow: 'var(--accent-glow)',
          }}
        >
          <Check size={14} />
          {saving ? 'Speichere…' : 'Ins Vault speichern'}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={handleDiscard}
          className="inline-flex h-9 cursor-pointer items-center justify-center gap-1 rounded-lg px-3 text-[12.5px] font-medium disabled:opacity-50"
          style={{
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-default)',
            color: 'var(--text-secondary)',
          }}
        >
          <X size={13} /> Verwerfen
        </button>
      </div>
    </div>
  );
}

export function SaveProposalTab({
  proposals,
  vaultFolders,
  onApprove,
  onDiscard,
}: SaveProposalTabProps) {
  if (proposals.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
        <FileCheck size={24} style={{ color: 'var(--text-muted)' }} />
        <p className="text-[13px] font-medium" style={{ color: 'var(--text-secondary)' }}>
          Keine offenen Speichervorschläge
        </p>
        <p className="max-w-[260px] text-[12px]" style={{ color: 'var(--text-muted)' }}>
          Sobald Aqua eine neue Obsidian-Notiz zur Bestätigung vorschlägt, kannst du hier Ordner, Titel und Markdown direkt anpassen.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {proposals.map(({ proposal }) => (
        <ProposalEditorCard
          key={proposal.proposal_id}
          proposal={proposal}
          vaultFolders={vaultFolders}
          onApprove={onApprove}
          onDiscard={onDiscard}
        />
      ))}
    </div>
  );
}
