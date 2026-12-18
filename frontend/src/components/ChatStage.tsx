import { Upload } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { ArchiveProposal, ChatMessage } from '../types/aqua';
import type { StreamingState } from '../hooks/useAquaWorkspace';
import { MessageItem } from './MessageItem';
import { WelcomeView } from './WelcomeView';

interface ChatStageProps {
  messages: ChatMessage[];
  streaming: StreamingState;
  mockMode: boolean;
  onPickQuickPrompt: (prompt: string, autoSend?: boolean) => void;
  onCopyText: (text: string) => void;
  onEditUserMessage: (index: number, newPrompt: string) => void;
  onRegenerateLast: () => void;
  onOpenSources: (messageIndex: number) => void;
  onOpenSaveTab: () => void;
  onOpenSavedNote: (path: string) => void;
  onApproveArchive: (proposal: ArchiveProposal) => Promise<void>;
  onDiscardArchive: (proposalId: string) => Promise<void>;
  onDropFiles: (files: File[]) => void;
}

export function ChatStage({
  messages,
  streaming,
  mockMode,
  onPickQuickPrompt,
  onCopyText,
  onEditUserMessage,
  onRegenerateLast,
  onOpenSources,
  onOpenSaveTab,
  onOpenSavedNote,
  onApproveArchive,
  onDiscardArchive,
  onDropFiles,
}: ChatStageProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoScrollRef = useRef(true);
  const [dragging, setDragging] = useState(false);

  const visibleMessages =
    streaming.active && streaming.isRegenerating && messages.length > 0 && messages[messages.length - 1].role === 'assistant'
      ? messages.slice(0, -1)
      : messages;

  const isEmpty = visibleMessages.length === 0 && !streaming.active;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !autoScrollRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [visibleMessages.length, streaming.partialText, streaming.statusSteps.length, streaming.active]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    autoScrollRef.current = distanceFromBottom < 120;
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!dragging) setDragging(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node)) return;
    setDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const dropped = Array.from(event.dataTransfer.files || []);
    if (dropped.length > 0) {
      onDropFiles(dropped);
    }
  };

  const liveAssistantMessage: ChatMessage | null = streaming.active
    ? {
        role: 'assistant',
        content: streaming.partialText,
        sources: [],
        downloads: [],
        saved_notes: [],
        pending_saves: [],
        n8n_actions: [],
        tool_steps: streaming.statusSteps,
        cancelled: false,
        attachments_context: '',
        attachment_names: [],
      }
    : null;

  const optimisticUserMessage: ChatMessage | null =
    streaming.active && streaming.optimisticUserPrompt
      ? {
          role: 'user',
          content: streaming.optimisticUserPrompt,
          sources: [],
          downloads: [],
          saved_notes: [],
          pending_saves: [],
          n8n_actions: [],
          tool_steps: [],
          cancelled: false,
          attachments_context: '',
          attachment_names: streaming.optimisticAttachments,
        }
      : null;

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 overflow-y-auto px-5 pb-4 pt-6"
    >
      {dragging && (
        <div
          className="pointer-events-none fixed inset-4 z-40 flex items-center justify-center rounded-2xl backdrop-blur-xs"
          style={{
            background: 'rgba(0, 0, 0, 0.45)',
            border: '2px dashed var(--accent)',
          }}
        >
          <div
            className="flex flex-col items-center gap-2 rounded-2xl px-8 py-6 text-center shadow-2xl"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--accent-border)',
            }}
          >
            <Upload size={28} style={{ color: 'var(--accent)' }} />
            <span className="text-[15px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              Dateien hier ablegen
            </span>
            <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
              PDF, Bilder, DOCX, Markdown, TXT oder CSV
            </span>
          </div>
        </div>
      )}

      {isEmpty ? (
        <WelcomeView onPickPrompt={onPickQuickPrompt} mockMode={mockMode} />
      ) : (
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-7 pb-6">
          {visibleMessages.map((msg, index) => {
            const isLastAssistant =
              msg.role === 'assistant' && index === visibleMessages.length - 1;
            const prevMsg = index > 0 ? visibleMessages[index - 1] : null;
            const prevHadAttachments = Boolean(
              prevMsg && prevMsg.role === 'user' && prevMsg.attachment_names.length > 0,
            );
            return (
              <MessageItem
                key={`${msg.role}-${index}-${msg.timestamp || ''}`}
                message={msg}
                messageIndex={index}
                isLastAssistant={isLastAssistant}
                previousUserHadAttachments={prevHadAttachments}
                disabledActions={streaming.active}
                onCopyText={onCopyText}
                onEditUserMessage={onEditUserMessage}
                onRegenerate={onRegenerateLast}
                onOpenSources={onOpenSources}
                onOpenSaveTab={onOpenSaveTab}
                onOpenSavedNote={onOpenSavedNote}
                onApproveArchive={onApproveArchive}
                onDiscardArchive={onDiscardArchive}
              />
            );
          })}

          {optimisticUserMessage && (
            <MessageItem
              message={optimisticUserMessage}
              messageIndex={visibleMessages.length}
              isLastAssistant={false}
              previousUserHadAttachments={false}
              disabledActions
              onCopyText={onCopyText}
              onOpenSources={onOpenSources}
              onOpenSaveTab={onOpenSaveTab}
              onOpenSavedNote={onOpenSavedNote}
            />
          )}

          {liveAssistantMessage && (
            <MessageItem
              message={liveAssistantMessage}
              messageIndex={visibleMessages.length + (optimisticUserMessage ? 1 : 0)}
              isLastAssistant={false}
              previousUserHadAttachments={false}
              isStreamingLive
              disabledActions
              onCopyText={onCopyText}
              onOpenSources={onOpenSources}
              onOpenSaveTab={onOpenSaveTab}
              onOpenSavedNote={onOpenSavedNote}
            />
          )}
        </div>
      )}
    </div>
  );
}
