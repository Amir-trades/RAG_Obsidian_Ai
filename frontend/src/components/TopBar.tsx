import { EyeOff, PanelLeft, PanelRight, ChevronDown } from 'lucide-react';
import { useState, useRef, useEffect } from 'react';

interface TopBarProps {
  title: string;
  isTemporary: boolean;
  view: 'chat' | 'gardener';
  focus: string;
  focusOptions: string[];
  onSelectFocus: (focus: string) => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  pendingSaveCount: number;
  onEndTemporaryChat: () => void;
}

export function TopBar({
  title,
  isTemporary,
  view,
  focus,
  focusOptions,
  onSelectFocus,
  sidebarOpen,
  onToggleSidebar,
  inspectorOpen,
  onToggleInspector,
  pendingSaveCount,
  onEndTemporaryChat,
}: TopBarProps) {
  const [focusMenuOpen, setFocusMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setFocusMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  return (
    <header
      className="flex h-[52px] shrink-0 items-center justify-between gap-3 px-4"
      style={{ borderBottom: '1px solid var(--border-subtle)' }}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {!sidebarOpen && (
          <button
            type="button"
            onClick={onToggleSidebar}
            title="Sidebar öffnen"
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
            <PanelLeft size={16} />
          </button>
        )}

        {view === 'gardener' ? (
          <span className="truncate text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Brain-Gärtner · Vault-Hygiene
          </span>
        ) : isTemporary ? (
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium"
              style={{
                background: 'var(--accent-soft)',
                border: '1px solid var(--accent-border)',
                color: 'var(--accent-bright)',
              }}
            >
              <EyeOff size={13} />
              Temporärer Chat · wird nicht gespeichert
            </span>
            <button
              type="button"
              onClick={onEndTemporaryChat}
              className="cursor-pointer rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-default)',
                color: 'var(--text-secondary)',
              }}
            >
              Beenden
            </button>
          </div>
        ) : (
          <span className="truncate text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            {title || 'Neuer Chat'}
          </span>
        )}

        {view === 'chat' && (
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setFocusMenuOpen((open) => !open)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <span style={{ color: 'var(--accent)' }}>●</span>
              <span className="max-w-[200px] truncate">{focus}</span>
              <ChevronDown size={12} />
            </button>
            {focusMenuOpen && (
              <div
                className="absolute left-0 top-full z-30 mt-1.5 w-[270px] rounded-xl p-1 shadow-xl"
                style={{
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-default)',
                }}
              >
                {focusOptions.map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => {
                      onSelectFocus(option);
                      setFocusMenuOpen(false);
                    }}
                    className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-left text-[12.5px] transition-colors"
                    style={{
                      background: option === focus ? 'var(--accent-soft)' : 'transparent',
                      color: option === focus ? 'var(--accent-bright)' : 'var(--text-primary)',
                    }}
                  >
                    <span>{option}</span>
                    {option === focus && <span style={{ color: 'var(--accent)' }}>✓</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleInspector}
          className="inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-all"
          style={{
            background: inspectorOpen ? 'var(--accent-soft)' : 'var(--bg-surface)',
            border: `1px solid ${inspectorOpen ? 'var(--accent-border)' : 'var(--border-default)'}`,
            color: inspectorOpen ? 'var(--accent-bright)' : 'var(--text-secondary)',
          }}
        >
          <PanelRight size={14} />
          <span>Inspector</span>
          {pendingSaveCount > 0 && (
            <span
              className="rounded-full px-1.5 py-0.5 text-[10px] font-bold"
              style={{
                background: 'var(--amber-soft)',
                color: 'var(--amber)',
              }}
            >
              {pendingSaveCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
}
