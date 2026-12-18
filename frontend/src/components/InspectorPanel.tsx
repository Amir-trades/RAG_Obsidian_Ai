import { X } from 'lucide-react';
import type { ChatMessage, ExportItem, SaveProposal } from '../types/aqua';
import type { InspectorTab } from '../hooks/useAquaWorkspace';
import { ExportsTab } from './ExportsTab';
import { SaveProposalTab } from './SaveProposalTab';
import { SourcesTab } from './SourcesTab';

interface InspectorPanelProps {
  open: boolean;
  activeTab: InspectorTab;
  onSelectTab: (tab: InspectorTab) => void;
  onClose: () => void;
  inspectedMessage: ChatMessage | null;
  vaultName: string;
  selectedNotePath: string | null;
  altNotePath: string | null;
  onSelectNotePath: (path: string | null) => void;
  pendingSaves: Array<{ messageIndex: number; proposal: SaveProposal }>;
  vaultFolders: string[];
  onApproveSave: (
    proposalId: string,
    edited: { target_folder: string; filename: string; content: string; mode?: string },
  ) => Promise<void>;
  onDiscardSave: (proposalId: string) => Promise<void>;
  exportsList: ExportItem[];
  onRefreshExports: () => void;
}

export function InspectorPanel({
  open,
  activeTab,
  onSelectTab,
  onClose,
  inspectedMessage,
  vaultName,
  selectedNotePath,
  altNotePath,
  onSelectNotePath,
  pendingSaves,
  vaultFolders,
  onApproveSave,
  onDiscardSave,
  exportsList,
  onRefreshExports,
}: InspectorPanelProps) {
  if (!open) return null;

  const sourcesCount =
    (inspectedMessage?.sources.length || 0) + (inspectedMessage?.n8n_actions.length || 0);

  return (
    <aside
      className="fixed bottom-0 right-0 top-0 z-30 flex h-full w-[390px] max-w-[92vw] shrink-0 flex-col overflow-hidden shadow-2xl xl:static xl:z-auto xl:shadow-none"
      style={{
        background: 'var(--bg-panel)',
        borderLeft: '1px solid var(--border-subtle)',
      }}
    >
      <div
        className="flex h-[52px] shrink-0 items-center justify-between gap-2 px-3"
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSelectTab('sources')}
            className="inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors"
            style={{
              background: activeTab === 'sources' ? 'var(--bg-surface)' : 'transparent',
              border: `1px solid ${activeTab === 'sources' ? 'var(--accent-border)' : 'transparent'}`,
              color: activeTab === 'sources' ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
          >
            Quellen
            {sourcesCount > 0 && (
              <span className="font-mono text-[10.5px]" style={{ color: 'var(--accent)' }}>
                {sourcesCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('save')}
            className="inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors"
            style={{
              background: activeTab === 'save' ? 'var(--bg-surface)' : 'transparent',
              border: `1px solid ${activeTab === 'save' ? 'var(--accent-border)' : 'transparent'}`,
              color: activeTab === 'save' ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
          >
            Speichern
            {pendingSaves.length > 0 && (
              <span className="font-mono text-[10.5px]" style={{ color: 'var(--amber)' }}>
                {pendingSaves.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('exports')}
            className="inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors"
            style={{
              background: activeTab === 'exports' ? 'var(--bg-surface)' : 'transparent',
              border: `1px solid ${activeTab === 'exports' ? 'var(--accent-border)' : 'transparent'}`,
              color: activeTab === 'exports' ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
          >
            Exports
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          title="Inspector schließen"
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md"
          style={{ color: 'var(--text-secondary)' }}
        >
          <X size={15} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5">
        {activeTab === 'sources' && (
          <SourcesTab
            message={inspectedMessage}
            vaultName={vaultName}
            selectedNotePath={selectedNotePath}
            altNotePath={altNotePath}
            onSelectNotePath={onSelectNotePath}
          />
        )}
        {activeTab === 'save' && (
          <SaveProposalTab
            proposals={pendingSaves}
            vaultFolders={vaultFolders}
            onApprove={onApproveSave}
            onDiscard={onDiscardSave}
          />
        )}
        {activeTab === 'exports' && (
          <ExportsTab exportsList={exportsList} onRefresh={onRefreshExports} />
        )}
      </div>
    </aside>
  );
}
