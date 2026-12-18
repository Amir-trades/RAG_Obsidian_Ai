export interface VaultSyncState {
  status: 'idle' | 'running' | 'done' | 'error';
  succeeded: boolean | null;
  message: string;
  total_notes: number;
  last_synced_at: string;
  backup_message?: string;
}

export interface GardenerSummary {
  days_since_last_check: number | null;
  check_recommended: boolean;
  pending_count: number;
  status: string;
}

export interface BootstrapData {
  models: string[];
  default_model: string;
  focus_options: string[];
  vault_name: string;
  vault_available: boolean;
  vault_error: string;
  mock_mode: boolean;
  auto_inbox_default: boolean;
  default_save_folder: string;
  inbox_folder: string;
  upload_types: string[];
  sync: VaultSyncState;
  backup: {
    message: string;
  };
  gardener: GardenerSummary;
}

export interface ChatSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  is_temporary: boolean;
  message_count: number;
}

export interface ChatSource {
  source_type?: 'obsidian' | 'web';
  filename?: string;
  path?: string;
  category?: string;
  heading_path?: string;
  score?: number;
  is_archived?: boolean;
  title?: string;
  url?: string;
}

export interface N8nActionRecord {
  instruction: string;
  category: string;
  status: 'ok' | 'error';
  output_preview: string;
}

export interface DownloadFile {
  filename: string;
  path: string;
  file_type?: string;
}

export interface SavedNoteRecord {
  path: string;
  filename: string;
  indexed?: boolean;
  obsidian_uri?: string;
}

export interface SaveProposal {
  proposal_id: string;
  target_folder: string;
  filename: string;
  content: string;
  full_path?: string;
  mode?: 'create' | 'append' | 'overwrite' | string;
}

export interface ArchiveProposal {
  proposal_id: string;
  relative_path: string;
  filename: string;
  target_preview: string;
  reason?: string;
}

export interface ArchivedNoteRecord {
  source_path: string;
  target_path: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp?: string;
  sources: ChatSource[];
  downloads: DownloadFile[];
  saved_notes: SavedNoteRecord[];
  pending_saves: SaveProposal[];
  pending_archives?: ArchiveProposal[];
  archived_notes?: ArchivedNoteRecord[];
  n8n_actions: N8nActionRecord[];
  tool_steps: string[];
  cancelled: boolean;
  attachments_context: string;
  attachment_names: string[];
}

export interface ChatMemory {
  summary: string;
  pinned_facts: string[];
  summarized_until_index: number;
  active_artifacts: Array<Record<string, unknown>>;
}

export interface ChatDetail {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  is_temporary: boolean;
  messages: ChatMessage[];
  sources: ChatSource[];
  memory: ChatMemory;
}

export interface VaultNotePreview {
  path: string;
  content: string;
  truncated: boolean;
  total_chars: number;
  obsidian_uri: string;
}

export interface ExportItem {
  filename: string;
  file_type: 'docx' | 'md' | 'txt' | string;
  size_bytes: number;
  modified_at: string;
  download_url: string;
}

export interface ExportPreview {
  filename: string;
  file_type: string;
  content: string;
  truncated: boolean;
}

export interface GardenerQuestion {
  id: string;
  path: string;
  question: string;
  reason: string;
  suggested_action: string;
  target_preview: string;
  related_path: string;
  obsidian_uri: string;
  related_obsidian_uri: string;
}

export interface GardenerStatusResponse {
  days_since_last_check: number | null;
  check_recommended: boolean;
  status: string;
  total_notes: number;
  questions: GardenerQuestion[];
}

export interface StreamTurnMeta {
  turn_id: string;
  chat_id: string;
}

export interface StreamDonePayload {
  turn_id: string;
  message: ChatMessage;
  chat: ChatDetail;
}

export interface StreamCancelledPayload {
  turn_id: string;
  persisted: boolean;
  partial_text: string;
  message?: ChatMessage;
  chat?: ChatDetail;
}

export interface ToastItem {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}
