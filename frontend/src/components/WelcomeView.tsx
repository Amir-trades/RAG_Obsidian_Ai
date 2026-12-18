import { Droplets, FileText, FolderSearch, Inbox, CalendarClock } from 'lucide-react';

interface WelcomeViewProps {
  onPickPrompt: (prompt: string, autoSend?: boolean) => void;
  mockMode: boolean;
}

const QUICK_PROMPTS = [
  {
    icon: FolderSearch,
    title: 'Second Brain durchsuchen',
    description: 'Hybride Suche über alle Obsidian-Notizen mit Quellen-Vorschau',
    prompt: 'Durchsuche mein Second Brain nach einem Thema, das ich gleich nenne.',
    autoSend: false,
  },
  {
    icon: Inbox,
    title: 'Schnell in die Inbox notieren',
    description: 'Strukturierten Entwurf direkt oder nach Prüfung im Panel sichern',
    prompt: 'Notiere das in meiner Obsidian Inbox: ',
    autoSend: false,
  },
  {
    icon: FileText,
    title: 'Anschreiben oder Lebenslauf',
    description: 'Aus deinen Vault-Notizen als professionelles DOCX erstellen',
    prompt: 'Erstelle mir ein Anschreiben oder einen Lebenslauf als Word-Datei.',
    autoSend: false,
  },
  {
    icon: CalendarClock,
    title: 'Woche & Termine abgleichen',
    description: 'Google Kalender, Tasks und Projektnotizen gemeinsam planen',
    prompt: 'Prüfe meine Termine diese Woche im Google Kalender und schlage freie Fokus-Blöcke vor.',
    autoSend: true,
  },
];

export function WelcomeView({ onPickPrompt, mockMode }: WelcomeViewProps) {
  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-col items-center pt-[8vh] text-center">
      <div
        className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl"
        style={{
          background: 'linear-gradient(135deg, rgba(34,211,238,0.22), rgba(56,189,248,0.06))',
          border: '1px solid var(--accent-border)',
          boxShadow: 'var(--accent-glow)',
          color: 'var(--accent)',
        }}
      >
        <Droplets size={22} strokeWidth={2.1} />
      </div>

      <h1
        className="text-[28px] font-semibold tracking-[-0.025em]"
        style={{ color: 'var(--text-primary)' }}
      >
        Hallo Amir, womit starten wir?
      </h1>
      <p
        className="mt-2 max-w-[460px] text-[14.5px]"
        style={{ color: 'var(--text-secondary)' }}
      >
        Dein Second Brain für Obsidian-Recherche, Google-Workflows und fertige Dokumente.
      </p>

      {mockMode && (
        <div
          className="mt-4 rounded-full px-3 py-1 text-[12px]"
          style={{
            background: 'var(--amber-soft)',
            border: '1px solid var(--amber-border)',
            color: 'var(--amber)',
          }}
        >
          Lokaler Mock-Modus aktiv (kein GEMINI_API_KEY konfiguriert)
        </div>
      )}

      <div className="mt-8 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
        {QUICK_PROMPTS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.title}
              type="button"
              onClick={() => onPickPrompt(item.prompt, item.autoSend)}
              className="group flex flex-col gap-1.5 rounded-[14px] p-4 text-left transition-all duration-150 cursor-pointer"
              style={{
                background: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = 'var(--accent-border)';
                e.currentTarget.style.background = 'var(--bg-surface-hover)';
                e.currentTarget.style.boxShadow = 'var(--accent-glow)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'var(--border-subtle)';
                e.currentTarget.style.background = 'var(--bg-surface)';
                e.currentTarget.style.boxShadow = 'none';
              }}
            >
              <div className="flex items-center gap-2">
                <Icon size={15} style={{ color: 'var(--accent)' }} />
                <span
                  className="text-[13.5px] font-semibold"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {item.title}
                </span>
              </div>
              <span className="text-[12px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                {item.description}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
