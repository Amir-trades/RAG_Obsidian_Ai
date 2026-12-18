import type {
  ArchivedNoteRecord,
  BootstrapData,
  ChatDetail,
  ChatSummary,
  ExportItem,
  ExportPreview,
  GardenerStatusResponse,
  SavedNoteRecord,
  StreamCancelledPayload,
  StreamDonePayload,
  StreamTurnMeta,
  VaultNotePreview,
  VaultSyncState,
} from '../types/aqua';

export interface ParsedSseEvent {
  event: string;
  data: Record<string, unknown>;
}

export function buildObsidianUri(vaultName: string, relativePath: string): string {
  const cleanVault = vaultName.trim();
  const cleanPath = relativePath.trim().replace(/^\/+/, '');
  if (!cleanVault || !cleanPath) {
    return '';
  }
  const encodedPath = cleanPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('%2F');
  return `obsidian://open?vault=${encodeURIComponent(cleanVault)}&file=${encodedPath}`;
}

export function parseSseBuffer(buffer: string): {
  events: ParsedSseEvent[];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const frames = normalized.split('\n\n');
  const remainder = frames.pop() ?? '';
  const events: ParsedSseEvent[] = [];

  for (const frame of frames) {
    if (!frame.trim()) continue;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length > 0) {
      try {
        const parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
        events.push({ event: eventName, data: parsed });
      } catch {
        // Ignore malformed SSE frame
      }
    }
  }
  return { events, remainder };
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    let detail = `Anfrage fehlgeschlagen (${response.status})`;
    try {
      const payload = (await response.json()) as { detail?: string };
      if (payload.detail) {
        detail = payload.detail;
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export function fetchBootstrap(): Promise<BootstrapData> {
  return apiJson<BootstrapData>('/api/bootstrap');
}

export async function listChats(): Promise<ChatSummary[]> {
  const data = await apiJson<{ chats: ChatSummary[] }>('/api/chats');
  return data.chats;
}

export function createChat(isTemporary = false): Promise<ChatDetail> {
  return apiJson<ChatDetail>('/api/chats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_temporary: isTemporary }),
  });
}

export function getChat(chatId: string): Promise<ChatDetail> {
  return apiJson<ChatDetail>(`/api/chats/${encodeURIComponent(chatId)}`);
}

export function renameChat(chatId: string, title: string): Promise<ChatDetail> {
  return apiJson<ChatDetail>(`/api/chats/${encodeURIComponent(chatId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
}

export function deleteChat(chatId: string): Promise<{ deleted: boolean }> {
  return apiJson<{ deleted: boolean }>(`/api/chats/${encodeURIComponent(chatId)}`, {
    method: 'DELETE',
  });
}

export function truncateChat(chatId: string, fromIndex: number): Promise<ChatDetail> {
  return apiJson<ChatDetail>(`/api/chats/${encodeURIComponent(chatId)}/truncate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from_index: fromIndex }),
  });
}

export interface StreamHandlers {
  onMeta?: (meta: StreamTurnMeta) => void;
  onStatus?: (step: string) => void;
  onChunk?: (text: string) => void;
  onDone?: (payload: StreamDonePayload) => void;
  onCancelled?: (payload: StreamCancelledPayload) => void;
  onError?: (message: string) => void;
}

async function consumeSseResponse(
  response: Response,
  handlers: StreamHandlers,
): Promise<void> {
  if (!response.ok) {
    let detail = `Streaming-Anfrage fehlgeschlagen (${response.status})`;
    try {
      const payload = (await response.json()) as { detail?: string };
      if (payload.detail) detail = payload.detail;
    } catch {
      // Ignore
    }
    throw new Error(detail);
  }
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('Antwort-Stream ist nicht verfügbar.');
  }

  const decoder = new TextDecoder();
  let remainder = '';

  const dispatch = (evt: ParsedSseEvent) => {
    switch (evt.event) {
      case 'meta':
        handlers.onMeta?.(evt.data as unknown as StreamTurnMeta);
        break;
      case 'status':
        if (typeof evt.data.step === 'string') {
          handlers.onStatus?.(evt.data.step);
        }
        break;
      case 'chunk':
        if (typeof evt.data.text === 'string') {
          handlers.onChunk?.(evt.data.text);
        }
        break;
      case 'done':
        handlers.onDone?.(evt.data as unknown as StreamDonePayload);
        break;
      case 'cancelled':
        handlers.onCancelled?.(evt.data as unknown as StreamCancelledPayload);
        break;
      case 'error':
        handlers.onError?.(
          typeof evt.data.message === 'string'
            ? evt.data.message
            : 'Unbekannter Fehler bei der Antwortgenerierung.',
        );
        break;
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunkText = decoder.decode(value, { stream: true });
      const parsed = parseSseBuffer(remainder + chunkText);
      remainder = parsed.remainder;
      for (const evt of parsed.events) {
        dispatch(evt);
      }
    }
    if (remainder.trim()) {
      const parsed = parseSseBuffer(remainder + '\n\n');
      for (const evt of parsed.events) {
        dispatch(evt);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function streamChatTurn(
  params: {
    chatId: string;
    prompt: string;
    model: string;
    focus: string;
    allowAutoInboxWrite: boolean;
    isTemporary: boolean;
    temporaryChat?: ChatDetail;
    files: File[];
    signal?: AbortSignal;
  },
  handlers: StreamHandlers,
): Promise<void> {
  const form = new FormData();
  form.append('chat_id', params.chatId);
  form.append('prompt', params.prompt);
  form.append('model', params.model);
  form.append('focus', params.focus);
  form.append('allow_auto_inbox_write', params.allowAutoInboxWrite ? 'true' : 'false');
  form.append('is_temporary', params.isTemporary ? 'true' : 'false');
  if (params.isTemporary && params.temporaryChat) {
    form.append('temporary_chat_json', JSON.stringify(params.temporaryChat));
  }
  for (const file of params.files) {
    form.append('files', file, file.name);
  }
  const response = await fetch('/api/chat/stream', {
    method: 'POST',
    body: form,
    signal: params.signal,
  });
  await consumeSseResponse(response, handlers);
}

export async function regenerateChatTurn(
  params: {
    chat: ChatDetail;
    model: string;
    focus: string;
    allowAutoInboxWrite: boolean;
    signal?: AbortSignal;
  },
  handlers: StreamHandlers,
): Promise<void> {
  const url = params.chat.is_temporary
    ? '/api/chat/regenerate-temporary'
    : `/api/chats/${encodeURIComponent(params.chat.id)}/regenerate`;
  const body = params.chat.is_temporary
    ? {
        chat: params.chat,
        model: params.model,
        focus: params.focus,
        allow_auto_inbox_write: params.allowAutoInboxWrite,
      }
    : {
        model: params.model,
        focus: params.focus,
        allow_auto_inbox_write: params.allowAutoInboxWrite,
      };
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: params.signal,
  });
  await consumeSseResponse(response, handlers);
}

export function cancelTurn(turnId: string): Promise<{ cancelled: boolean }> {
  return apiJson<{ cancelled: boolean }>(`/api/chat/cancel/${encodeURIComponent(turnId)}`, {
    method: 'POST',
  });
}

export function approveSaveProposal(
  chatId: string,
  proposalId: string,
  payload: {
    target_folder: string;
    filename: string;
    content: string;
    mode?: string;
  },
): Promise<{ saved_note: SavedNoteRecord; chat: ChatDetail }> {
  return apiJson<{ saved_note: SavedNoteRecord; chat: ChatDetail }>(
    `/api/chats/${encodeURIComponent(chatId)}/saves/${encodeURIComponent(proposalId)}/approve`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
}

export function discardSaveProposal(
  chatId: string,
  proposalId: string,
): Promise<{ discarded: boolean; chat: ChatDetail }> {
  return apiJson<{ discarded: boolean; chat: ChatDetail }>(
    `/api/chats/${encodeURIComponent(chatId)}/saves/${encodeURIComponent(proposalId)}/discard`,
    {
      method: 'POST',
    },
  );
}

export function saveTemporaryProposal(payload: {
  target_folder: string;
  filename: string;
  content: string;
  mode?: string;
}): Promise<{ saved_note: SavedNoteRecord }> {
  return apiJson<{ saved_note: SavedNoteRecord }>('/api/vault/save-proposal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function approveArchiveProposal(
  chatId: string,
  proposalId: string,
): Promise<{ archived_note: ArchivedNoteRecord; message: string; chat: ChatDetail }> {
  return apiJson<{ archived_note: ArchivedNoteRecord; message: string; chat: ChatDetail }>(
    `/api/chats/${encodeURIComponent(chatId)}/archives/${encodeURIComponent(proposalId)}/approve`,
    { method: 'POST' },
  );
}

export function discardArchiveProposal(
  chatId: string,
  proposalId: string,
): Promise<{ discarded: boolean; chat: ChatDetail }> {
  return apiJson<{ discarded: boolean; chat: ChatDetail }>(
    `/api/chats/${encodeURIComponent(chatId)}/archives/${encodeURIComponent(proposalId)}/discard`,
    { method: 'POST' },
  );
}

export function archiveTemporaryProposal(payload: {
  relative_path: string;
  target_preview?: string;
  reason?: string;
}): Promise<{ archived_note: ArchivedNoteRecord; message: string }> {
  return apiJson<{ archived_note: ArchivedNoteRecord; message: string }>(
    '/api/vault/archive-proposal',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
}

export function fetchVaultStatus(): Promise<VaultSyncState> {
  return apiJson<VaultSyncState>('/api/vault/status');
}

export function syncVault(): Promise<VaultSyncState> {
  return apiJson<VaultSyncState>('/api/vault/sync', { method: 'POST' });
}

export function backupVault(): Promise<{
  created: boolean;
  filename: string;
  file_count: number;
  size_bytes: number;
  message: string;
}> {
  return apiJson('/api/vault/backup', { method: 'POST' });
}

export async function listVaultFolders(): Promise<string[]> {
  const data = await apiJson<{ folders: string[] }>('/api/vault/folders');
  return data.folders;
}

export function readVaultNote(relativePath: string): Promise<VaultNotePreview> {
  return apiJson<VaultNotePreview>(
    `/api/vault/note?path=${encodeURIComponent(relativePath)}`,
  );
}

export async function listExports(): Promise<ExportItem[]> {
  const data = await apiJson<{ exports: ExportItem[] }>('/api/exports');
  return data.exports;
}

export function previewExport(filename: string): Promise<ExportPreview> {
  return apiJson<ExportPreview>(
    `/api/exports/${encodeURIComponent(filename)}/preview`,
  );
}

export function exportDownloadUrl(filename: string): string {
  return `/api/exports/${encodeURIComponent(filename)}`;
}

export function getGardenerStatus(): Promise<GardenerStatusResponse> {
  return apiJson<GardenerStatusResponse>('/api/gardener/status');
}

export function scanGardener(): Promise<GardenerStatusResponse> {
  return apiJson<GardenerStatusResponse>('/api/gardener/scan', { method: 'POST' });
}

export function decideGardener(
  questionId: string,
  action: string,
): Promise<{
  action: string;
  source_path: string;
  target_path: string;
  message: string;
  remaining_count: number;
}> {
  return apiJson('/api/gardener/decide', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question_id: questionId, action }),
  });
}
