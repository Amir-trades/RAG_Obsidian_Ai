import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  approveArchiveProposal,
  approveSaveProposal,
  archiveTemporaryProposal,
  backupVault,
  cancelTurn,
  createChat,
  decideGardener,
  deleteChat,
  discardArchiveProposal,
  discardSaveProposal,
  fetchBootstrap,
  fetchVaultStatus,
  getChat,
  getGardenerStatus,
  listChats,
  listExports,
  listVaultFolders,
  regenerateChatTurn,
  renameChat,
  saveTemporaryProposal,
  scanGardener,
  streamChatTurn,
  syncVault,
  truncateChat,
} from '../api/client';
import type {
  ArchiveProposal,
  BootstrapData,
  ChatDetail,
  ChatMessage,
  ChatSummary,
  ExportItem,
  GardenerStatusResponse,
  SaveProposal,
  ToastItem,
  VaultSyncState,
} from '../types/aqua';
import type { StreamHandlers } from '../api/client';
import { createTurnGuard, type TurnGuard } from './turnGuard';

export type WorkspaceView = 'chat' | 'gardener';
export type InspectorTab = 'sources' | 'save' | 'exports';

export interface StreamingState {
  active: boolean;
  stopping: boolean;
  turnId: string | null;
  statusSteps: string[];
  partialText: string;
  optimisticUserPrompt: string | null;
  optimisticAttachments: string[];
  isRegenerating: boolean;
}

const EMPTY_STREAMING: StreamingState = {
  active: false,
  stopping: false,
  turnId: null,
  statusSteps: [],
  partialText: '',
  optimisticUserPrompt: null,
  optimisticAttachments: [],
  isRegenerating: false,
};

function makeEmptyLocalChat(isTemporary = false): ChatDetail {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: 'Neuer Chat',
    created_at: now,
    updated_at: now,
    is_temporary: isTemporary,
    messages: [],
    sources: [],
    memory: {
      summary: '',
      pinned_facts: [],
      summarized_until_index: 0,
      active_artifacts: [],
    },
  };
}

export function useAquaWorkspace() {
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeChat, setActiveChat] = useState<ChatDetail>(() => makeEmptyLocalChat(false));
  const [chatExistsOnServer, setChatExistsOnServer] = useState(false);

  const [view, setView] = useState<WorkspaceView>('chat');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('sources');
  const [selectedMessageIndex, setSelectedMessageIndex] = useState<number | null>(null);
  const [inspectedNotePath, setInspectedNotePath] = useState<string | null>(null);
  const [inspectedNoteAltPath, setInspectedNoteAltPath] = useState<string | null>(null);

  const [model, setModel] = useState('gemini-2.5-flash');
  const [focus, setFocus] = useState('Allrounder');
  const [allowAutoInboxWrite, setAllowAutoInboxWrite] = useState(true);
  const [draftInjection, setDraftInjection] = useState<{ id: number; text: string } | null>(null);

  const injectComposerDraft = useCallback((text: string) => {
    setDraftInjection((prev) => ({ id: (prev?.id ?? 0) + 1, text }));
  }, []);

  const [syncState, setSyncState] = useState<VaultSyncState>({
    status: 'idle',
    succeeded: null,
    message: '',
    total_notes: 0,
    last_synced_at: '',
  });
  const [backupLoading, setBackupLoading] = useState(false);
  const [backupMessage, setBackupMessage] = useState('');
  const [vaultFolders, setVaultFolders] = useState<string[]>(['Inbox']);
  const [exportsList, setExportsList] = useState<ExportItem[]>([]);
  const [gardener, setGardener] = useState<GardenerStatusResponse>({
    days_since_last_check: null,
    check_recommended: false,
    status: '',
    total_notes: 0,
    questions: [],
  });
  const [gardenerScanning, setGardenerScanning] = useState(false);

  const [streaming, setStreaming] = useState<StreamingState>(EMPTY_STREAMING);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const stopTimerRef = useRef<number | null>(null);
  const turnGuardRef = useRef<TurnGuard | null>(null);
  const activeChatIdRef = useRef<string>(activeChat.id);

  useEffect(() => {
    activeChatIdRef.current = activeChat.id;
  }, [activeChat.id]);

  const pushToast = useCallback(
    (text: string, tone: ToastItem['tone'] = 'info') => {
      const id = crypto.randomUUID();
      setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4200);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const refreshChats = useCallback(async () => {
    try {
      const list = await listChats();
      setChats(list);
    } catch {
      // Ignore transient errors
    }
  }, []);

  const refreshExports = useCallback(async () => {
    try {
      const items = await listExports();
      setExportsList(items);
    } catch {
      // Ignore
    }
  }, []);

  const refreshVaultFolders = useCallback(async () => {
    try {
      const folders = await listVaultFolders();
      if (folders.length > 0) {
        setVaultFolders(folders);
      }
    } catch {
      // Fallback to default Inbox
    }
  }, []);

  const refreshGardener = useCallback(async () => {
    try {
      const status = await getGardenerStatus();
      setGardener(status);
    } catch {
      // Ignore
    }
  }, []);

  // Initial load
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [boot, chatList, exportItems, gardenerStatus] = await Promise.all([
          fetchBootstrap(),
          listChats(),
          listExports(),
          getGardenerStatus(),
        ]);
        if (!active) return;
        setBootstrap(boot);
        setModel(boot.default_model);
        setFocus(boot.focus_options[0] ?? 'Allrounder');
        setAllowAutoInboxWrite(boot.auto_inbox_default);
        setSyncState(boot.sync);
        setBackupMessage(boot.backup.message || '');
        setChats(chatList);
        setExportsList(exportItems);
        setGardener(gardenerStatus);
        if (boot.vault_available) {
          void refreshVaultFolders();
        }
      } catch (err) {
        if (active) {
          pushToast(
            err instanceof Error ? err.message : 'Verbindung zum Aqua-Server fehlgeschlagen.',
            'error',
          );
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [pushToast, refreshVaultFolders]);

  // Poll vault sync briefly while background auto-sync is running
  useEffect(() => {
    if (syncState.status !== 'running') return;
    const timer = window.setInterval(async () => {
      try {
        const latest = await fetchVaultStatus();
        setSyncState(latest);
        if (latest.status !== 'running') {
          window.clearInterval(timer);
          void refreshVaultFolders();
        }
      } catch {
        window.clearInterval(timer);
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [syncState.status, refreshVaultFolders]);

  // Collect all pending saves in the active chat
  const pendingSaves = useMemo<Array<{ messageIndex: number; proposal: SaveProposal }>>(() => {
    const collected: Array<{ messageIndex: number; proposal: SaveProposal }> = [];
    activeChat.messages.forEach((msg, idx) => {
      if (Array.isArray(msg.pending_saves)) {
        for (const proposal of msg.pending_saves) {
          collected.push({ messageIndex: idx, proposal });
        }
      }
    });
    return collected;
  }, [activeChat.messages]);

  // Resolve which assistant message the Sources tab displays
  const inspectedMessage = useMemo<ChatMessage | null>(() => {
    if (
      selectedMessageIndex !== null &&
      selectedMessageIndex >= 0 &&
      selectedMessageIndex < activeChat.messages.length
    ) {
      return activeChat.messages[selectedMessageIndex];
    }
    for (let i = activeChat.messages.length - 1; i >= 0; i -= 1) {
      const msg = activeChat.messages[i];
      if (
        msg.role === 'assistant' &&
        (msg.sources.length > 0 || msg.n8n_actions.length > 0)
      ) {
        return msg;
      }
    }
    return null;
  }, [activeChat.messages, selectedMessageIndex]);

  const clearStopTimer = useCallback(() => {
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
  }, []);

  const detachActiveStream = useCallback(() => {
    clearStopTimer();
    const guard = turnGuardRef.current;
    if (guard) {
      guard.requestStop((id) => {
        void cancelTurn(id).catch(() => {});
      });
      turnGuardRef.current = null;
    }
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(EMPTY_STREAMING);
  }, [clearStopTimer]);

  const handleNewChat = useCallback(
    (isTemporary = false) => {
      detachActiveStream();
      const next = makeEmptyLocalChat(isTemporary);
      activeChatIdRef.current = next.id;
      setActiveChat(next);
      setChatExistsOnServer(false);
      setSelectedMessageIndex(null);
      setInspectedNotePath(null);
      setInspectedNoteAltPath(null);
      setView('chat');
    },
    [detachActiveStream],
  );

  const handleSelectChat = useCallback(
    async (chatId: string) => {
      detachActiveStream();
      try {
        const detail = await getChat(chatId);
        activeChatIdRef.current = detail.id;
        setActiveChat(detail);
        setChatExistsOnServer(true);
        setSelectedMessageIndex(null);
        setInspectedNotePath(null);
        setInspectedNoteAltPath(null);
        setView('chat');
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Chat konnte nicht geladen werden.',
          'error',
        );
      }
    },
    [detachActiveStream, pushToast],
  );

  const handleRenameChat = useCallback(
    async (chatId: string, newTitle: string) => {
      try {
        const updated = await renameChat(chatId, newTitle);
        if (activeChat.id === chatId) {
          setActiveChat(updated);
        }
        await refreshChats();
        pushToast('Chat umbenannt', 'success');
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Umbenennen fehlgeschlagen.',
          'error',
        );
      }
    },
    [activeChat.id, pushToast, refreshChats],
  );

  const handleDeleteChat = useCallback(
    async (chatId: string) => {
      try {
        await deleteChat(chatId);
        if (activeChat.id === chatId) {
          handleNewChat(false);
        }
        await refreshChats();
        pushToast('Chat gelöscht', 'info');
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Löschen fehlgeschlagen.',
          'error',
        );
      }
    },
    [activeChat.id, handleNewChat, pushToast, refreshChats],
  );

  const handleStopGenerating = useCallback(() => {
    const guard = turnGuardRef.current;
    const originatingChatId = guard?.chatId || activeChat.id;
    setStreaming((prev) => ({ ...prev, stopping: true }));
    if (guard) {
      guard.requestStop((id) => {
        void cancelTurn(id).catch(() => {});
      });
    } else if (streaming.turnId) {
      void cancelTurn(streaming.turnId).catch(() => {});
    }
    clearStopTimer();
    // Grace window: during token streaming, backend emits `cancelled` immediately;
    // during a slow blocking tool (e.g. n8n), unlock UI cleanly after 1.8s.
    stopTimerRef.current = window.setTimeout(() => {
      abortRef.current?.abort();
      abortRef.current = null;
      turnGuardRef.current = null;
      setStreaming(EMPTY_STREAMING);
      pushToast('Abbruch angefordert — laufende Hintergrundaktion wird sicher abgeschlossen.', 'warning');
      if (
        chatExistsOnServer &&
        !activeChat.is_temporary &&
        activeChatIdRef.current === originatingChatId
      ) {
        void getChat(originatingChatId)
          .then((fresh) => {
            if (activeChatIdRef.current === originatingChatId) {
              setActiveChat(fresh);
            }
          })
          .catch(() => {});
      }
    }, 1800);
  }, [activeChat.id, activeChat.is_temporary, chatExistsOnServer, clearStopTimer, pushToast, streaming.turnId]);

  const buildStreamHandlers = useCallback(
    (
      guard: TurnGuard,
      options: {
        restoreDraftOnCancelOrError?: string;
        cancelToastText?: string;
      } = {},
    ): StreamHandlers => ({
      onMeta: (meta) => {
        guard.bindTurnId(meta.turn_id, (id) => {
          void cancelTurn(id).catch(() => {});
        });
        if (!guard.ownsChat(activeChatIdRef.current)) return;
        setStreaming((prev) => ({ ...prev, turnId: meta.turn_id }));
      },
      onStatus: (step) => {
        if (!guard.ownsChat(activeChatIdRef.current)) return;
        setStreaming((prev) => ({
          ...prev,
          statusSteps:
            prev.statusSteps[prev.statusSteps.length - 1] === step
              ? prev.statusSteps
              : [...prev.statusSteps, step],
        }));
      },
      onChunk: (text) => {
        if (!guard.ownsChat(activeChatIdRef.current)) return;
        setStreaming((prev) => ({ ...prev, partialText: prev.partialText + text }));
      },
      onDone: (payload) => {
        clearStopTimer();
        if (!payload.chat.is_temporary) {
          void refreshChats();
        }
        if (payload.message.downloads.length > 0) {
          void refreshExports();
        }
        if (!guard.ownsChat(activeChatIdRef.current)) return;
        setActiveChat(payload.chat);
        setSelectedMessageIndex(payload.chat.messages.length - 1);
        setStreaming(EMPTY_STREAMING);
        if (!payload.chat.is_temporary) {
          setChatExistsOnServer(true);
        }
        if (payload.message.pending_saves.length > 0) {
          setInspectorTab('save');
          setInspectorOpen(true);
        }
      },
      onCancelled: (payload) => {
        clearStopTimer();
        if (payload.persisted && payload.chat && !payload.chat.is_temporary) {
          void refreshChats();
        }
        if (!guard.ownsChat(activeChatIdRef.current)) return;
        if (payload.persisted && payload.chat) {
          setActiveChat(payload.chat);
          setSelectedMessageIndex(payload.chat.messages.length - 1);
          pushToast(
            options.cancelToastText || 'Generierung gestoppt — bisheriger Stand gespeichert.',
            'info',
          );
        } else {
          if (options.restoreDraftOnCancelOrError) {
            injectComposerDraft(options.restoreDraftOnCancelOrError);
          }
          pushToast(options.cancelToastText || 'Generierung abgebrochen.', 'info');
        }
        setStreaming(EMPTY_STREAMING);
      },
      onError: (message) => {
        clearStopTimer();
        if (!guard.ownsChat(activeChatIdRef.current)) return;
        if (options.restoreDraftOnCancelOrError) {
          injectComposerDraft(options.restoreDraftOnCancelOrError);
        }
        setStreaming(EMPTY_STREAMING);
        pushToast(message, 'error');
      },
    }),
    [clearStopTimer, injectComposerDraft, pushToast, refreshChats, refreshExports],
  );

  const handleSendMessage = useCallback(
    async (prompt: string, files: File[]) => {
      const cleanPrompt = prompt.trim();
      if (!cleanPrompt && files.length === 0) return;
      if (streaming.active) return;

      const displayPrompt = cleanPrompt || 'Bitte analysiere den Anhang.';
      let targetChat = activeChat;
      if (!targetChat.is_temporary && !chatExistsOnServer) {
        try {
          targetChat = await createChat(false);
          activeChatIdRef.current = targetChat.id;
          setActiveChat(targetChat);
          setChatExistsOnServer(true);
        } catch (err) {
          pushToast(
            err instanceof Error ? err.message : 'Chat konnte nicht erstellt werden.',
            'error',
          );
          return;
        }
      }

      const controller = new AbortController();
      const guard = createTurnGuard(targetChat.id);
      abortRef.current = controller;
      turnGuardRef.current = guard;
      setView('chat');
      setStreaming({
        active: true,
        stopping: false,
        turnId: null,
        statusSteps: [],
        partialText: '',
        optimisticUserPrompt: displayPrompt,
        optimisticAttachments: files.map((f) => f.name),
        isRegenerating: false,
      });

      try {
        await streamChatTurn(
          {
            chatId: targetChat.id,
            prompt: displayPrompt,
            model,
            focus,
            allowAutoInboxWrite,
            isTemporary: targetChat.is_temporary,
            temporaryChat: targetChat.is_temporary ? targetChat : undefined,
            files,
            signal: controller.signal,
          },
          buildStreamHandlers(guard, {
            restoreDraftOnCancelOrError: displayPrompt,
          }),
        );
      } catch (err) {
        clearStopTimer();
        if (
          !(err instanceof DOMException && err.name === 'AbortError') &&
          guard.ownsChat(activeChatIdRef.current)
        ) {
          injectComposerDraft(displayPrompt);
          pushToast(
            err instanceof Error ? err.message : 'Verbindungsfehler beim Streaming.',
            'error',
          );
        }
        if (guard.ownsChat(activeChatIdRef.current)) {
          setStreaming(EMPTY_STREAMING);
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        if (turnGuardRef.current === guard) turnGuardRef.current = null;
      }
    },
    [
      activeChat,
      allowAutoInboxWrite,
      buildStreamHandlers,
      chatExistsOnServer,
      clearStopTimer,
      focus,
      injectComposerDraft,
      model,
      pushToast,
      streaming.active,
    ],
  );

  const handleRegenerateLast = useCallback(async () => {
    if (streaming.active) return;
    const msgs = activeChat.messages;
    if (
      msgs.length < 2 ||
      msgs[msgs.length - 1].role !== 'assistant' ||
      msgs[msgs.length - 2].role !== 'user'
    ) {
      return;
    }

    const controller = new AbortController();
    const guard = createTurnGuard(activeChat.id);
    abortRef.current = controller;
    turnGuardRef.current = guard;
    setStreaming({
      active: true,
      stopping: false,
      turnId: null,
      statusSteps: [],
      partialText: '',
      optimisticUserPrompt: null,
      optimisticAttachments: [],
      isRegenerating: true,
    });

    try {
      await regenerateChatTurn(
        {
          chat: activeChat,
          model,
          focus,
          allowAutoInboxWrite,
          signal: controller.signal,
        },
        buildStreamHandlers(guard, {
          cancelToastText: 'Neugenerierung gestoppt.',
        }),
      );
    } catch (err) {
      clearStopTimer();
      if (
        !(err instanceof DOMException && err.name === 'AbortError') &&
        guard.ownsChat(activeChatIdRef.current)
      ) {
        pushToast(
          err instanceof Error ? err.message : 'Neugenerierung fehlgeschlagen.',
          'error',
        );
      }
      if (guard.ownsChat(activeChatIdRef.current)) {
        setStreaming(EMPTY_STREAMING);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (turnGuardRef.current === guard) turnGuardRef.current = null;
    }
  }, [
    activeChat,
    allowAutoInboxWrite,
    buildStreamHandlers,
    clearStopTimer,
    focus,
    model,
    pushToast,
    streaming.active,
  ]);

  const handleEditUserMessage = useCallback(
    async (messageIndex: number, newPrompt: string) => {
      const clean = newPrompt.trim();
      if (!clean || streaming.active) return;

      let truncated: ChatDetail;
      if (activeChat.is_temporary) {
        const sliced = activeChat.messages.slice(0, messageIndex);
        const mem = { ...activeChat.memory };
        if (mem.summarized_until_index > messageIndex) {
          mem.summary = '';
          mem.pinned_facts = [];
          mem.summarized_until_index = 0;
        }
        truncated = { ...activeChat, messages: sliced, memory: mem };
        setActiveChat(truncated);
      } else {
        try {
          truncated = await truncateChat(activeChat.id, messageIndex);
          setActiveChat(truncated);
        } catch (err) {
          pushToast(
            err instanceof Error ? err.message : 'Nachricht konnte nicht bearbeitet werden.',
            'error',
          );
          return;
        }
      }

      const controller = new AbortController();
      const guard = createTurnGuard(truncated.id);
      abortRef.current = controller;
      turnGuardRef.current = guard;
      setStreaming({
        active: true,
        stopping: false,
        turnId: null,
        statusSteps: [],
        partialText: '',
        optimisticUserPrompt: clean,
        optimisticAttachments: [],
        isRegenerating: false,
      });

      try {
        await streamChatTurn(
          {
            chatId: truncated.id,
            prompt: clean,
            model,
            focus,
            allowAutoInboxWrite,
            isTemporary: truncated.is_temporary,
            temporaryChat: truncated.is_temporary ? truncated : undefined,
            files: [],
            signal: controller.signal,
          },
          buildStreamHandlers(guard, {
            restoreDraftOnCancelOrError: clean,
          }),
        );
      } catch (err) {
        clearStopTimer();
        if (
          !(err instanceof DOMException && err.name === 'AbortError') &&
          guard.ownsChat(activeChatIdRef.current)
        ) {
          injectComposerDraft(clean);
          pushToast(err instanceof Error ? err.message : 'Fehler beim Senden.', 'error');
        }
        if (guard.ownsChat(activeChatIdRef.current)) {
          setStreaming(EMPTY_STREAMING);
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        if (turnGuardRef.current === guard) turnGuardRef.current = null;
      }
    },
    [
      activeChat,
      allowAutoInboxWrite,
      buildStreamHandlers,
      clearStopTimer,
      focus,
      injectComposerDraft,
      model,
      pushToast,
      streaming.active,
    ],
  );

  const handleApproveSave = useCallback(
    async (
      proposalId: string,
      edited: { target_folder: string; filename: string; content: string; mode?: string },
    ) => {
      if (activeChat.is_temporary) {
        const res = await saveTemporaryProposal(edited);
        setActiveChat((prev) => ({
          ...prev,
          messages: prev.messages.map((msg) => {
            const hasProp = msg.pending_saves.some((p) => p.proposal_id === proposalId);
            if (!hasProp) return msg;
            return {
              ...msg,
              saved_notes: [...msg.saved_notes, res.saved_note],
              pending_saves: msg.pending_saves.filter((p) => p.proposal_id !== proposalId),
            };
          }),
        }));
        pushToast(`Gespeichert: ${res.saved_note.path}`, 'success');
        return;
      }
      const res = await approveSaveProposal(activeChat.id, proposalId, edited);
      setActiveChat(res.chat);
      pushToast(
        res.saved_note.indexed
          ? `Gespeichert & indexiert: ${res.saved_note.path}`
          : `Gespeichert: ${res.saved_note.path} (bitte Vault-Sync ausführen)`,
        res.saved_note.indexed ? 'success' : 'warning',
      );
    },
    [activeChat.id, activeChat.is_temporary, pushToast],
  );

  const handleDiscardSave = useCallback(
    async (proposalId: string) => {
      if (activeChat.is_temporary) {
        setActiveChat((prev) => ({
          ...prev,
          messages: prev.messages.map((msg) => ({
            ...msg,
            pending_saves: msg.pending_saves.filter((p) => p.proposal_id !== proposalId),
          })),
        }));
        pushToast('Speichervorschlag verworfen', 'info');
        return;
      }
      const res = await discardSaveProposal(activeChat.id, proposalId);
      setActiveChat(res.chat);
      pushToast('Speichervorschlag verworfen', 'info');
    },
    [activeChat.id, activeChat.is_temporary, pushToast],
  );

  const handleApproveArchive = useCallback(
    async (proposal: ArchiveProposal) => {
      try {
        if (activeChat.is_temporary) {
          const res = await archiveTemporaryProposal({
            relative_path: proposal.relative_path,
            target_preview: proposal.target_preview,
            reason: proposal.reason || '',
          });
          setActiveChat((prev) => ({
            ...prev,
            messages: prev.messages.map((msg) => {
              const pending = msg.pending_archives || [];
              if (!pending.some((p) => p.proposal_id === proposal.proposal_id)) return msg;
              return {
                ...msg,
                archived_notes: [...(msg.archived_notes || []), res.archived_note],
                pending_archives: pending.filter((p) => p.proposal_id !== proposal.proposal_id),
              };
            }),
          }));
          pushToast(res.message || `Archiviert: ${res.archived_note.target_path}`, 'success');
          return;
        }
        const res = await approveArchiveProposal(activeChat.id, proposal.proposal_id);
        setActiveChat(res.chat);
        pushToast(res.message || `Archiviert: ${res.archived_note.target_path}`, 'success');
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Archivieren fehlgeschlagen.',
          'error',
        );
      }
    },
    [activeChat.id, activeChat.is_temporary, pushToast],
  );

  const handleDiscardArchive = useCallback(
    async (proposalId: string) => {
      try {
        if (activeChat.is_temporary) {
          setActiveChat((prev) => ({
            ...prev,
            messages: prev.messages.map((msg) => ({
              ...msg,
              pending_archives: (msg.pending_archives || []).filter(
                (p) => p.proposal_id !== proposalId,
              ),
            })),
          }));
          pushToast('Archiv-Vorschlag verworfen', 'info');
          return;
        }
        const res = await discardArchiveProposal(activeChat.id, proposalId);
        setActiveChat(res.chat);
        pushToast('Archiv-Vorschlag verworfen', 'info');
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Verwerfen fehlgeschlagen.',
          'error',
        );
      }
    },
    [activeChat.id, activeChat.is_temporary, pushToast],
  );

  const handleSyncVault = useCallback(async () => {
    setSyncState((prev) => ({ ...prev, status: 'running' }));
    try {
      const result = await syncVault();
      setSyncState(result);
      void refreshVaultFolders();
      pushToast(
        result.succeeded ? 'Vault-Sync abgeschlossen' : result.message,
        result.succeeded ? 'success' : 'warning',
      );
    } catch (err) {
      setSyncState((prev) => ({ ...prev, status: 'error', succeeded: false }));
      pushToast(
        err instanceof Error ? err.message : 'Vault-Sync fehlgeschlagen.',
        'error',
      );
    }
  }, [pushToast, refreshVaultFolders]);

  const handleBackupVault = useCallback(async () => {
    setBackupLoading(true);
    try {
      const result = await backupVault();
      setBackupMessage(result.message);
      pushToast('Vault-Backup erstellt', 'success');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Backup fehlgeschlagen.',
        'error',
      );
    } finally {
      setBackupLoading(false);
    }
  }, [pushToast]);

  const handleScanGardener = useCallback(async () => {
    setGardenerScanning(true);
    try {
      const result = await scanGardener();
      setGardener(result);
      pushToast(result.status || 'Vault-Prüfung abgeschlossen', 'info');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Brain-Gärtner Prüfung fehlgeschlagen.',
        'error',
      );
    } finally {
      setGardenerScanning(false);
    }
  }, [pushToast]);

  const handleGardenerDecision = useCallback(
    async (questionId: string, action: string) => {
      try {
        const result = await decideGardener(questionId, action);
        setGardener((prev) => ({
          ...prev,
          questions: prev.questions.filter((q) => q.id !== questionId),
        }));
        pushToast(result.message, 'success');
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Aktion fehlgeschlagen.',
          'error',
        );
      }
    },
    [pushToast],
  );

  const openSourcesForMessage = useCallback((messageIndex: number) => {
    setSelectedMessageIndex(messageIndex);
    setInspectedNotePath(null);
    setInspectedNoteAltPath(null);
    setInspectorTab('sources');
    setInspectorOpen(true);
  }, []);

  const openNotePreviewInInspector = useCallback((path: string, altPath?: string) => {
    setInspectedNotePath(path);
    setInspectedNoteAltPath(altPath || null);
    setInspectorTab('sources');
    setInspectorOpen(true);
  }, []);

  const openInspectorOnTab = useCallback((tab: InspectorTab) => {
    setInspectorTab(tab);
    setInspectorOpen(true);
    if (tab === 'exports') {
      void refreshExports();
    } else if (tab === 'save') {
      void refreshVaultFolders();
    }
  }, [refreshExports, refreshVaultFolders]);

  return {
    bootstrap,
    chats,
    activeChat,
    view,
    setView,
    sidebarOpen,
    setSidebarOpen,
    inspectorOpen,
    setInspectorOpen,
    inspectorTab,
    setInspectorTab,
    inspectedMessage,
    inspectedNotePath,
    setInspectedNotePath,
    inspectedNoteAltPath,
    pendingSaves,
    model,
    setModel,
    focus,
    setFocus,
    allowAutoInboxWrite,
    setAllowAutoInboxWrite,
    draftInjection,
    injectComposerDraft,
    syncState,
    backupLoading,
    backupMessage,
    vaultFolders,
    exportsList,
    gardener,
    gardenerScanning,
    streaming,
    toasts,
    dismissToast,
    handleNewChat,
    handleSelectChat,
    handleRenameChat,
    handleDeleteChat,
    handleSendMessage,
    handleStopGenerating,
    handleRegenerateLast,
    handleEditUserMessage,
    handleApproveSave,
    handleDiscardSave,
    handleApproveArchive,
    handleDiscardArchive,
    handleSyncVault,
    handleBackupVault,
    handleScanGardener,
    handleGardenerDecision,
    openSourcesForMessage,
    openNotePreviewInInspector,
    openInspectorOnTab,
    refreshExports,
    refreshGardener,
  };
}
