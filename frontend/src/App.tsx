import { X } from 'lucide-react';
import { useCallback, useState } from 'react';
import { ChatStage } from './components/ChatStage';
import { Composer } from './components/Composer';
import { GardenerView } from './components/GardenerView';
import { InspectorPanel } from './components/InspectorPanel';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { useAquaWorkspace } from './hooks/useAquaWorkspace';
import { useTheme } from './hooks/useTheme';

const DEFAULT_UPLOAD_TYPES = [
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.pdf',
  '.txt',
  '.md',
  '.csv',
  '.docx',
];

export function App() {
  const { theme, toggleTheme } = useTheme();
  const ws = useAquaWorkspace();
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);

  const allowedTypes = ws.bootstrap?.upload_types || DEFAULT_UPLOAD_TYPES;

  const handleAddFiles = useCallback(
    (incoming: File[]) => {
      const valid = incoming.filter((file) => {
        const ext = '.' + (file.name.split('.').pop() || '').toLowerCase();
        return allowedTypes.includes(ext);
      });
      if (valid.length > 0) {
        setAttachedFiles((prev) => [...prev, ...valid]);
      }
    },
    [allowedTypes],
  );

  const handleRemoveFile = useCallback((index: number) => {
    setAttachedFiles((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleSend = useCallback(
    (prompt: string) => {
      const filesToSend = attachedFiles;
      setAttachedFiles([]);
      void ws.handleSendMessage(prompt, filesToSend);
    },
    [attachedFiles, ws.handleSendMessage],
  );

  const handleQuickPrompt = useCallback(
    (prompt: string, autoSend = false) => {
      if (autoSend) {
        void ws.handleSendMessage(prompt, []);
      } else {
        ws.injectComposerDraft(prompt);
      }
    },
    [ws.handleSendMessage, ws.injectComposerDraft],
  );

  const handleCopyText = useCallback((text: string) => {
    void navigator.clipboard.writeText(text);
  }, []);

  const handleOpenSaveTab = useCallback(() => {
    ws.openInspectorOnTab('save');
  }, [ws.openInspectorOnTab]);

  const handleOpenSavedNote = useCallback(
    (path: string) => {
      ws.openNotePreviewInInspector(path);
    },
    [ws.openNotePreviewInInspector],
  );

  return (
    <div
      className="flex h-screen w-screen overflow-hidden"
      style={{ background: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      {/* Left Navigation Sidebar */}
      {ws.sidebarOpen && (
        <Sidebar
          theme={theme}
          onToggleTheme={toggleTheme}
          onCollapse={() => ws.setSidebarOpen(false)}
          view={ws.view}
          onSelectView={ws.setView}
          onOpenExports={() => ws.openInspectorOnTab('exports')}
          chats={ws.chats}
          activeChatId={ws.activeChat.id}
          onNewChat={ws.handleNewChat}
          onSelectChat={ws.handleSelectChat}
          onRenameChat={ws.handleRenameChat}
          onDeleteChat={ws.handleDeleteChat}
          syncState={ws.syncState}
          onSyncVault={ws.handleSyncVault}
          backupLoading={ws.backupLoading}
          backupMessage={ws.backupMessage}
          onBackupVault={ws.handleBackupVault}
          allowAutoInboxWrite={ws.allowAutoInboxWrite}
          onToggleAutoInboxWrite={ws.setAllowAutoInboxWrite}
          vaultName={ws.bootstrap?.vault_name || ''}
          vaultAvailable={ws.bootstrap?.vault_available ?? true}
          vaultError={ws.bootstrap?.vault_error || ''}
          mockMode={ws.bootstrap?.mock_mode ?? false}
          exportsCount={ws.exportsList.length}
          gardener={ws.gardener}
        />
      )}

      {/* Main Center Stage */}
      <main
        className="flex min-w-0 flex-1 flex-col overflow-hidden"
        style={{
          background: 'var(--bg-canvas)',
          backgroundImage: 'var(--stage-ambient)',
        }}
      >
        <TopBar
          title={ws.activeChat.title}
          isTemporary={ws.activeChat.is_temporary}
          view={ws.view}
          focus={ws.focus}
          focusOptions={ws.bootstrap?.focus_options || ['Allrounder']}
          onSelectFocus={ws.setFocus}
          sidebarOpen={ws.sidebarOpen}
          onToggleSidebar={() => ws.setSidebarOpen((v) => !v)}
          inspectorOpen={ws.inspectorOpen}
          onToggleInspector={() => ws.setInspectorOpen((v) => !v)}
          pendingSaveCount={ws.pendingSaves.length}
          onEndTemporaryChat={() => ws.handleNewChat(false)}
        />

        {ws.view === 'gardener' ? (
          <GardenerView
            gardener={ws.gardener}
            scanning={ws.gardenerScanning}
            totalNotes={ws.syncState.total_notes}
            onScan={ws.handleScanGardener}
            onDecide={ws.handleGardenerDecision}
            onPreviewNote={ws.openNotePreviewInInspector}
          />
        ) : (
          <>
            <ChatStage
              messages={ws.activeChat.messages}
              streaming={ws.streaming}
              mockMode={ws.bootstrap?.mock_mode ?? false}
              onPickQuickPrompt={handleQuickPrompt}
              onCopyText={handleCopyText}
              onEditUserMessage={ws.handleEditUserMessage}
              onRegenerateLast={ws.handleRegenerateLast}
              onOpenSources={ws.openSourcesForMessage}
              onOpenSaveTab={handleOpenSaveTab}
              onOpenSavedNote={handleOpenSavedNote}
              onApproveArchive={ws.handleApproveArchive}
              onDiscardArchive={ws.handleDiscardArchive}
              onDropFiles={handleAddFiles}
            />

            <Composer
              externalDraft={ws.draftInjection}
              files={attachedFiles}
              onAddFiles={handleAddFiles}
              onRemoveFile={handleRemoveFile}
              acceptedTypes={allowedTypes}
              model={ws.model}
              models={ws.bootstrap?.models || [ws.model]}
              onSelectModel={ws.setModel}
              focus={ws.focus}
              focusOptions={ws.bootstrap?.focus_options || [ws.focus]}
              onSelectFocus={ws.setFocus}
              allowAutoInboxWrite={ws.allowAutoInboxWrite}
              onToggleAutoInboxWrite={ws.setAllowAutoInboxWrite}
              isStreaming={ws.streaming.active}
              isStopping={ws.streaming.stopping}
              onSend={handleSend}
              onStop={ws.handleStopGenerating}
            />
          </>
        )}
      </main>

      {/* Right Contextual Inspector Panel */}
      <InspectorPanel
        open={ws.inspectorOpen}
        activeTab={ws.inspectorTab}
        onSelectTab={ws.openInspectorOnTab}
        onClose={() => ws.setInspectorOpen(false)}
        inspectedMessage={ws.inspectedMessage}
        vaultName={ws.bootstrap?.vault_name || ''}
        selectedNotePath={ws.inspectedNotePath}
        altNotePath={ws.inspectedNoteAltPath}
        onSelectNotePath={ws.setInspectedNotePath}
        pendingSaves={ws.pendingSaves}
        vaultFolders={ws.vaultFolders}
        onApproveSave={ws.handleApproveSave}
        onDiscardSave={ws.handleDiscardSave}
        exportsList={ws.exportsList}
        onRefreshExports={ws.refreshExports}
      />

      {/* Toast Stack */}
      {ws.toasts.length > 0 && (
        <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex flex-col gap-2">
          {ws.toasts.map((toast) => {
            const borderColor =
              toast.tone === 'success'
                ? 'var(--green-border)'
                : toast.tone === 'warning'
                  ? 'var(--amber-border)'
                  : toast.tone === 'error'
                    ? 'var(--rose-border)'
                    : 'var(--accent-border)';
            return (
              <div
                key={toast.id}
                className="pointer-events-auto flex max-w-[360px] items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-[12.5px] shadow-2xl"
                style={{
                  background: 'var(--bg-elevated)',
                  border: `1px solid ${borderColor}`,
                  color: 'var(--text-primary)',
                }}
              >
                <span>{toast.text}</span>
                <button
                  type="button"
                  onClick={() => ws.dismissToast(toast.id)}
                  className="cursor-pointer opacity-70 hover:opacity-100"
                >
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default App;
