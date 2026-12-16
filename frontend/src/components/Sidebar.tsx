import {
  Check,
  Droplets,
  EyeOff,
  FileDown,
  MessageSquare,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatSummary, GardenerStatusResponse, VaultSyncState } from '../types/aqua';
import type { AquaTheme } from '../hooks/useTheme';
import type { WorkspaceView } from '../hooks/useAquaWorkspace';

interface SidebarProps {
  theme: AquaTheme;
  onToggleTheme: () => void;
  onCollapse: () => void;
  view: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  onOpenExports: () => void;
  chats: ChatSummary[];
  activeChatId: string;
  onNewChat: (isTemporary?: boolean) => void;
  onSelectChat: (chatId: string) => void;
  onRenameChat: (chatId: string, newTitle: string) => Promise<void>;
  onDeleteChat: (chatId: string) => Promise<void>;
  syncState: VaultSyncState;
  onSyncVault: () => void;
  backupLoading: boolean;
  backupMessage: string;
  onBackupVault: () => void;
  allowAutoInboxWrite: boolean;
  onToggleAutoInboxWrite: (value: boolean) => void;
  vaultName: string;
  vaultAvailable: boolean;
  vaultError: string;
  mockMode: boolean;
  exportsCount: number;
  gardener: GardenerStatusResponse;
}

type DateGroup = 'Heute' | 'Gestern' | 'Letzte 7 Tage' | 'Älter';
const GROUPS: DateGroup[] = ['Heute', 'Gestern', 'Letzte 7 Tage', 'Älter'];

function getDateGroup(isoTimestamp: string): DateGroup {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return 'Älter';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfChat = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfChat) / 86_400_000);
  if (diffDays <= 0) return 'Heute';
  if (diffDays === 1) return 'Gestern';
  if (diffDays <= 7) return 'Letzte 7 Tage';
  return 'Älter';
}

export function Sidebar({
  theme,
  onToggleTheme,
  onCollapse,
  view,
  onSelectView,
  onOpenExports,
  chats,
  activeChatId,
  onNewChat,
  onSelectChat,
  onRenameChat,
  onDeleteChat,
  syncState,
  onSyncVault,
  backupLoading,
  backupMessage,
  onBackupVault,
  allowAutoInboxWrite,
  onToggleAutoInboxWrite,
  vaultName,
  vaultAvailable,
  vaultError,
  mockMode,
  exportsCount,
  gardener,
}: SidebarProps) {
  const [search, setSearch] = useState('');
  const [menuChatId, setMenuChatId] = useState<string | null>(null);
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const settingsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (settingsRef.current && !settingsRef.current.contains(target)) {
        setSettingsOpen(false);
      }
      if (!target?.closest('[data-chat-menu]')) {
        setMenuChatId(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const groupedChats = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? chats.filter((c) => c.title.toLowerCase().includes(q))
      : chats;
    const map: Record<DateGroup, ChatSummary[]> = {
      Heute: [],
      Gestern: [],
      'Letzte 7 Tage': [],
      Älter: [],
    };
    for (const chat of filtered) {
      map[getDateGroup(chat.updated_at || chat.created_at)].push(chat);
    }
    return map;
  }, [chats, search]);

  const gardenerBadgeCount = gardener.questions.length;
  const showGardenerAlert = gardenerBadgeCount > 0 || gardener.check_recommended;

  const statusDotColor =
    syncState.status === 'running'
      ? 'var(--accent)'
      : syncState.status === 'error' || !vaultAvailable
        ? 'var(--amber)'
        : 'var(--green)';

  return (
    <aside
      className="flex h-full w-[260px] shrink-0 flex-col overflow-hidden"
      style={{
        background: 'var(--bg-sidebar)',
        borderRight: '1px solid var(--border-subtle)',
      }}
    >
      {/* Brand Header */}
      <div
        className="flex h-[52px] shrink-0 items-center justify-between px-3.5"
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-[26px] w-[26px] items-center justify-center rounded-[7px]"
            style={{
              background: 'linear-gradient(135deg, rgba(34,211,238,0.24), rgba(56,189,248,0.08))',
              border: '1px solid var(--accent-border)',
              boxShadow: 'var(--accent-glow)',
              color: 'var(--accent)',
            }}
          >
            <Droplets size={14} strokeWidth={2.3} />
          </div>
          <span className="text-[15px] font-semibold tracking-[-0.01em]">Aqua</span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Zum Light Mode wechseln' : 'Zum True-OLED Dark Mode wechseln'}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors"
            style={{ color: 'var(--text-secondary)' }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'var(--bg-surface-hover)';
              e.currentTarget.style.color = 'var(--text-primary)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = 'var(--text-secondary)';
            }}
          >
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
          <button
            type="button"
            onClick={onCollapse}
            title="Sidebar einklappen"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors"
            style={{ color: 'var(--text-secondary)' }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'var(--bg-surface-hover)';
              e.currentTarget.style.color = 'var(--text-primary)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
              e.currentTarget.style.color = 'var(--text-secondary)';
            }}
          >
            <PanelLeftClose size={15} />
          </button>
        </div>
      </div>

      {/* Primary Chat Actions */}
      <div className="flex gap-1.5 px-3 pb-2 pt-3">
        <button
          type="button"
          onClick={() => onNewChat(false)}
          className="flex h-[34px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] text-[13px] font-medium transition-all"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-default)',
            color: 'var(--text-primary)',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.borderColor = 'var(--accent-border)';
            e.currentTarget.style.background = 'var(--bg-surface-hover)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.borderColor = 'var(--border-default)';
            e.currentTarget.style.background = 'var(--bg-surface)';
          }}
        >
          <Plus size={14} strokeWidth={2.2} />
          <span>Neuer Chat</span>
        </button>
        <button
          type="button"
          onClick={() => onNewChat(true)}
          title="Temporärer Chat (wird nicht auf der Festplatte gespeichert)"
          className="flex h-[34px] w-[34px] cursor-pointer items-center justify-center rounded-[10px] transition-colors"
          style={{
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'var(--bg-surface-hover)';
            e.currentTarget.style.color = 'var(--text-primary)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent';
            e.currentTarget.style.color = 'var(--text-secondary)';
          }}
        >
          <EyeOff size={15} />
        </button>
      </div>

      {/* Search */}
      <div className="px-3 pb-2.5">
        <div className="relative flex items-center">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5"
            style={{ color: 'var(--text-muted)' }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Chats durchsuchen…"
            className="h-8 w-full rounded-[10px] pl-8 pr-2.5 text-[12.5px] outline-none transition-colors"
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />
        </div>
      </div>

      {/* Workspace Navigation */}
      <nav
        className="flex flex-col gap-0.5 px-2.5 pb-2.5"
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        <button
          type="button"
          onClick={() => onSelectView('chat')}
          className="flex cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-[7px] text-[13px] font-medium transition-colors"
          style={{
            background: view === 'chat' ? 'var(--accent-soft)' : 'transparent',
            border: `1px solid ${view === 'chat' ? 'var(--accent-border)' : 'transparent'}`,
            color: view === 'chat' ? 'var(--text-primary)' : 'var(--text-secondary)',
          }}
        >
          <span className="flex items-center gap-2">
            <MessageSquare size={15} style={{ color: view === 'chat' ? 'var(--accent)' : undefined }} />
            Chats
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectView('gardener')}
          className="flex cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-[7px] text-[13px] font-medium transition-colors"
          style={{
            background: view === 'gardener' ? 'var(--accent-soft)' : 'transparent',
            border: `1px solid ${view === 'gardener' ? 'var(--accent-border)' : 'transparent'}`,
            color: view === 'gardener' ? 'var(--text-primary)' : 'var(--text-secondary)',
          }}
        >
          <span className="flex items-center gap-2">
            <Sparkles size={15} style={{ color: view === 'gardener' ? 'var(--accent)' : undefined }} />
            Brain-Gärtner
          </span>
          {showGardenerAlert && (
            <span
              className="rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold"
              style={{ background: 'var(--amber-soft)', color: 'var(--amber)' }}
            >
              {gardenerBadgeCount > 0 ? gardenerBadgeCount : 'Check'}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenExports}
          className="flex cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-[7px] text-[13px] font-medium transition-colors"
          style={{ color: 'var(--text-secondary)' }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = 'var(--bg-surface-hover)';
            e.currentTarget.style.color = 'var(--text-primary)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent';
            e.currentTarget.style.color = 'var(--text-secondary)';
          }}
        >
          <span className="flex items-center gap-2">
            <FileDown size={15} />
            Exports
          </span>
          <span
            className="rounded-full px-1.5 py-0.5 text-[10.5px]"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-muted)',
            }}
          >
            {exportsCount}
          </span>
        </button>
      </nav>

      {/* Date-grouped Chat History */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2">
        {GROUPS.map((group) => {
          const items = groupedChats[group];
          if (items.length === 0) return null;
          return (
            <div key={group} className="mb-2">
              <div
                className="px-2 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: 'var(--text-muted)' }}
              >
                {group}
              </div>
              {items.map((chat) => {
                const isActive = view === 'chat' && chat.id === activeChatId;
                const isRenaming = renamingChatId === chat.id;
                const isConfirmDelete = confirmDeleteId === chat.id;

                return (
                  <div key={chat.id} className="relative" data-chat-menu>
                    {isRenaming ? (
                      <form
                        className="flex items-center gap-1 rounded-[10px] p-1"
                        style={{
                          background: 'var(--bg-surface)',
                          border: '1px solid var(--accent-border)',
                        }}
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (renameValue.trim()) {
                            await onRenameChat(chat.id, renameValue.trim());
                          }
                          setRenamingChatId(null);
                        }}
                      >
                        <input
                          autoFocus
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          className="min-w-0 flex-1 bg-transparent px-1.5 text-[12.5px] outline-none"
                        />
                        <button
                          type="submit"
                          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded"
                          style={{ color: 'var(--green)' }}
                        >
                          <Check size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingChatId(null)}
                          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <X size={13} />
                        </button>
                      </form>
                    ) : isConfirmDelete ? (
                      <div
                        className="flex items-center justify-between gap-1 rounded-[10px] px-2 py-1.5 text-[12px]"
                        style={{
                          background: 'var(--rose-soft)',
                          border: '1px solid var(--rose-border)',
                        }}
                      >
                        <span className="truncate" style={{ color: 'var(--rose)' }}>
                          Löschen?
                        </span>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              await onDeleteChat(chat.id);
                              setConfirmDeleteId(null);
                            }}
                            className="cursor-pointer rounded px-2 py-0.5 text-[11px] font-semibold"
                            style={{ background: 'var(--rose)', color: '#fff' }}
                          >
                            Ja
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="cursor-pointer rounded px-1.5 py-0.5 text-[11px]"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            Nein
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        onClick={() => {
                          setMenuChatId(null);
                          onSelectChat(chat.id);
                        }}
                        className="group flex cursor-pointer items-center justify-between gap-1.5 rounded-[10px] px-2.5 py-[7px] text-[13px] transition-colors"
                        style={{
                          background: isActive ? 'var(--bg-surface)' : 'transparent',
                          color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                          boxShadow: isActive ? 'inset 0 0 0 1px var(--border-default)' : 'none',
                        }}
                      >
                        <span className="truncate">{chat.title}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuChatId((prev) => (prev === chat.id ? null : chat.id));
                          }}
                          className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded opacity-0 transition-opacity group-hover:opacity-100"
                          style={{
                            color: 'var(--text-muted)',
                            opacity: isActive || menuChatId === chat.id ? 1 : undefined,
                          }}
                        >
                          <MoreHorizontal size={14} />
                        </button>
                      </div>
                    )}

                    {menuChatId === chat.id && (
                      <div
                        className="absolute right-1 top-full z-20 mt-1 w-36 rounded-xl p-1 shadow-xl"
                        style={{
                          background: 'var(--bg-elevated)',
                          border: '1px solid var(--border-default)',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setMenuChatId(null);
                            setRenameValue(chat.title);
                            setRenamingChatId(chat.id);
                          }}
                          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] hover:opacity-90"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <Pencil size={12} /> Umbenennen
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMenuChatId(null);
                            setConfirmDeleteId(chat.id);
                          }}
                          className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px]"
                          style={{ color: 'var(--rose)' }}
                        >
                          <Trash2 size={12} /> Löschen
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}

        {chats.length === 0 && (
          <p className="px-2 pt-4 text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Noch keine gespeicherten Chats.
          </p>
        )}
      </div>

      {/* Compact Vault Footer */}
      <div
        ref={settingsRef}
        className="relative flex shrink-0 flex-col gap-2 px-3 py-2.5"
        style={{ borderTop: '1px solid var(--border-subtle)' }}
      >
        <div
          className="flex items-center justify-between text-[12px]"
          style={{ color: 'var(--text-secondary)' }}
          title={syncState.message || vaultError || undefined}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${syncState.status === 'running' ? 'aqua-pulse' : ''}`}
              style={{ background: statusDotColor }}
            />
            <span className="truncate">
              {syncState.status === 'running'
                ? 'Vault synchronisiert…'
                : !vaultAvailable
                  ? 'Vault nicht verbunden'
                  : `Vault synchron · ${syncState.total_notes} Notizen`}
            </span>
          </span>
        </div>

        <div className="flex gap-1.5">
          <button
            type="button"
            disabled={syncState.status === 'running'}
            onClick={onSyncVault}
            className="flex h-7 flex-1 cursor-pointer items-center justify-center gap-1 rounded-md text-[11.5px] font-medium transition-colors disabled:opacity-50"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <RefreshCw size={12} className={syncState.status === 'running' ? 'animate-spin' : ''} />
            Sync
          </button>
          <button
            type="button"
            disabled={backupLoading}
            onClick={onBackupVault}
            className="flex h-7 flex-1 cursor-pointer items-center justify-center gap-1 rounded-md text-[11.5px] font-medium transition-colors disabled:opacity-50"
            style={{
              background: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <ShieldCheck size={12} />
            {backupLoading ? 'Sichert…' : 'Backup'}
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen((open) => !open)}
            title="Vault- & Speicher-Einstellungen"
            className="flex h-7 w-8 cursor-pointer items-center justify-center rounded-md transition-colors"
            style={{
              background: settingsOpen ? 'var(--accent-soft)' : 'var(--bg-surface)',
              border: `1px solid ${settingsOpen ? 'var(--accent-border)' : 'var(--border-subtle)'}`,
              color: settingsOpen ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <Settings size={13} />
          </button>
        </div>

        {/* Settings Popover */}
        {settingsOpen && (
          <div
            className="absolute bottom-full left-3 right-3 z-30 mb-2 flex flex-col gap-3 rounded-xl p-3.5 shadow-2xl"
            style={{
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-default)',
            }}
          >
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-semibold">Aqua Einstellungen</span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
              >
                <X size={13} />
              </button>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-2 text-[12px]">
              <span style={{ color: 'var(--text-secondary)' }}>
                Direktes Speichern in Inbox auf Befehl
              </span>
              <input
                type="checkbox"
                checked={allowAutoInboxWrite}
                onChange={(e) => onToggleAutoInboxWrite(e.target.checked)}
                className="h-4 w-4 accent-cyan-400"
              />
            </label>

            <div
              className="flex flex-col gap-1 rounded-lg p-2 text-[11px]"
              style={{ background: 'var(--bg-code)', color: 'var(--text-muted)' }}
            >
              <div>
                <strong>Vault:</strong> {vaultName || 'nicht konfiguriert'}
              </div>
              <div>
                <strong>Modus:</strong> {mockMode ? 'Lokaler Mock-Modus' : 'Live Gemini API'}
              </div>
              {syncState.message && <div>{syncState.message}</div>}
              {backupMessage && <div>{backupMessage}</div>}
              {vaultError && <div style={{ color: 'var(--amber)' }}>{vaultError}</div>}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
