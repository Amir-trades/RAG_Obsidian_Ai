import {
  ArrowUp,
  ChevronDown,
  Inbox,
  Paperclip,
  Plus,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';

interface ComposerProps {
  externalDraft: { id: number; text: string } | null;
  files: File[];
  onAddFiles: (files: File[]) => void;
  onRemoveFile: (index: number) => void;
  acceptedTypes: string[];
  model: string;
  models: string[];
  onSelectModel: (model: string) => void;
  focus: string;
  focusOptions: string[];
  onSelectFocus: (focus: string) => void;
  allowAutoInboxWrite: boolean;
  onToggleAutoInboxWrite: (value: boolean) => void;
  isStreaming: boolean;
  isStopping: boolean;
  onSend: (prompt: string) => void;
  onStop: () => void;
}

function shortFocusLabel(focus: string): string {
  if (focus.startsWith('System-Engineering')) return 'Architekt';
  if (focus.startsWith('Interview')) return 'Coach';
  return focus;
}

export function Composer({
  externalDraft,
  files,
  onAddFiles,
  onRemoveFile,
  acceptedTypes,
  model,
  models,
  onSelectModel,
  focus,
  focusOptions,
  onSelectFocus,
  allowAutoInboxWrite,
  onToggleAutoInboxWrite,
  isStreaming,
  isStopping,
  onSend,
  onStop,
}: ComposerProps) {
  const [draft, setDraft] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const [openMenu, setOpenMenu] = useState<'model' | 'focus' | null>(null);

  useEffect(() => {
    if (!externalDraft) return;
    setDraft(externalDraft.text);
    const el = textareaRef.current;
    if (el) {
      el.focus();
    }
  }, [externalDraft]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  useEffect(() => {
    const closeOnOutside = (event: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', closeOnOutside);
    return () => document.removeEventListener('mousedown', closeOnOutside);
  }, []);

  const submitCurrent = () => {
    if (isStreaming || (!draft.trim() && files.length === 0)) return;
    const textToSend = draft;
    setDraft('');
    onSend(textToSend);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submitCurrent();
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(event.clipboardData?.items || []);
    const pastedFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          const hasExt = file.name && file.name.includes('.');
          if (hasExt) {
            pastedFiles.push(file);
          } else {
            const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '-');
            const ext = file.type.split('/')[1] || 'png';
            pastedFiles.push(
              new File([file], `Screenshot_${stamp}.${ext}`, {
                type: file.type || 'image/png',
              }),
            );
          }
        }
      }
    }
    if (pastedFiles.length > 0) {
      onAddFiles(pastedFiles);
    }
  };

  const canSend = !isStreaming && (draft.trim().length > 0 || files.length > 0);

  return (
    <div
      className="shrink-0 px-5 pb-4 pt-2"
      style={{
        background: 'linear-gradient(to top, var(--bg-canvas) 82%, transparent)',
      }}
    >
      <div
        className="mx-auto flex w-full max-w-[760px] flex-col gap-2.5 rounded-[18px] px-3.5 pb-2.5 pt-3 transition-all"
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-default)',
          boxShadow: 'var(--shadow-composer)',
        }}
      >
        {/* Attached files strip */}
        {files.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {files.map((file, idx) => (
              <span
                key={`${file.name}-${idx}`}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px]"
                style={{
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <Paperclip size={12} style={{ color: 'var(--accent)' }} />
                <span className="max-w-[180px] truncate">{file.name}</span>
                <button
                  type="button"
                  onClick={() => onRemoveFile(idx)}
                  className="cursor-pointer rounded hover:opacity-80"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder="Frage stellen, Datei ablegen oder Screenshot mit ⌘V einfügen…"
          className="max-h-[160px] min-h-[26px] w-full resize-none bg-transparent text-[14px] leading-relaxed outline-none"
          style={{ color: 'var(--text-primary)' }}
        />

        <div className="flex items-center justify-between gap-2" ref={menuContainerRef}>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={acceptedTypes.join(',')}
              className="hidden"
              onChange={(e) => {
                const picked = Array.from(e.target.files || []);
                if (picked.length > 0) onAddFiles(picked);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Datei anhängen"
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition-colors"
              style={{
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <Plus size={13} /> Anhang
            </button>

            {/* Model selector */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'model' ? null : 'model'))}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition-colors"
                style={{
                  background: 'var(--accent-soft)',
                  border: '1px solid var(--accent-border)',
                  color: 'var(--accent-bright)',
                }}
              >
                <Sparkles size={12} />
                <span>{model}</span>
                <ChevronDown size={11} />
              </button>
              {openMenu === 'model' && (
                <div
                  className="absolute bottom-full left-0 z-30 mb-1.5 min-w-[210px] rounded-xl p-1 shadow-2xl"
                  style={{
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-default)',
                  }}
                >
                  {models.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => {
                        onSelectModel(item);
                        setOpenMenu(null);
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left font-mono text-[12px]"
                      style={{
                        background: item === model ? 'var(--accent-soft)' : 'transparent',
                        color: item === model ? 'var(--accent-bright)' : 'var(--text-primary)',
                      }}
                    >
                      <span>{item}</span>
                      {item === model && <span style={{ color: 'var(--accent)' }}>✓</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Focus selector */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'focus' ? null : 'focus'))}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition-colors"
                style={{
                  background: 'var(--bg-canvas)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <span>Fokus: {shortFocusLabel(focus)}</span>
                <ChevronDown size={11} />
              </button>
              {openMenu === 'focus' && (
                <div
                  className="absolute bottom-full left-0 z-30 mb-1.5 w-[270px] rounded-xl p-1 shadow-2xl"
                  style={{
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-default)',
                  }}
                >
                  {focusOptions.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => {
                        onSelectFocus(item);
                        setOpenMenu(null);
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px]"
                      style={{
                        background: item === focus ? 'var(--accent-soft)' : 'transparent',
                        color: item === focus ? 'var(--accent-bright)' : 'var(--text-primary)',
                      }}
                    >
                      <span>{item}</span>
                      {item === focus && <span style={{ color: 'var(--accent)' }}>✓</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Auto-Inbox toggle pill */}
            <button
              type="button"
              onClick={() => onToggleAutoInboxWrite(!allowAutoInboxWrite)}
              title="Direktes Speichern in Obsidian Inbox auf ausdrücklichen Befehl"
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition-colors"
              style={{
                background: allowAutoInboxWrite ? 'var(--green-soft)' : 'var(--bg-canvas)',
                border: `1px solid ${allowAutoInboxWrite ? 'var(--green-border)' : 'var(--border-subtle)'}`,
                color: allowAutoInboxWrite ? 'var(--green)' : 'var(--text-muted)',
              }}
            >
              <Inbox size={12} />
              Inbox-Auto: {allowAutoInboxWrite ? 'An' : 'Aus'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden text-[11px] sm:inline" style={{ color: 'var(--text-muted)' }}>
              ⌘V · Drag &amp; Drop
            </span>

            {isStreaming ? (
              <button
                type="button"
                disabled={isStopping}
                onClick={onStop}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[10px] px-3 text-[12px] font-semibold transition-opacity disabled:opacity-60"
                style={{
                  background: 'var(--rose-soft)',
                  border: '1px solid var(--rose-border)',
                  color: 'var(--rose)',
                }}
              >
                <Square size={11} fill="currentColor" />
                {isStopping ? 'Wird abgebrochen…' : 'Stopp'}
              </button>
            ) : (
              <button
                type="button"
                disabled={!canSend}
                onClick={submitCurrent}
                title="Nachricht senden (Enter)"
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-[10px] transition-all disabled:cursor-not-allowed disabled:opacity-35"
                style={{
                  background: 'linear-gradient(135deg, var(--accent), var(--accent-blue))',
                  color: 'var(--accent-contrast-text)',
                  boxShadow: canSend ? 'var(--accent-glow)' : 'none',
                }}
              >
                <ArrowUp size={16} strokeWidth={2.5} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
