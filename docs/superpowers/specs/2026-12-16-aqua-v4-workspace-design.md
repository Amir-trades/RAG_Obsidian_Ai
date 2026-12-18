# Aqua V4 — Second-Brain Workspace Design Specification

> **Datum:** 2026-12-16  
> **Scope:** Vollständige Neugestaltung der Aqua-Oberfläche auf Basis eines eigenen Web-Frontends (FastAPI + React/TypeScript/Vite/Tailwind) bei Erhalt des bestehenden, entkoppelten Python-Backends.  
> **Ziel-Design-Dokument im Repo (bei Umsetzung):** `docs/superpowers/specs/2026-12-16-aqua-v4-workspace-design.md`

---

## 1. Intent & Why

Aqua besitzt bereits ein ausgereiftes, vollständig von der UI entkoppeltes Python-Backend (`agent`, `retrieval`, `ingest`, `chat_storage`, `memory`, `tools`, `gardener`, `backup`, `exporter`). Die bisherige Streamlit-Oberfläche (`src/app.py`, `src/ui_styles.py`) stößt jedoch an strukturelle Grenzen:

- Full-Page-Reruns bei jeder Interaktion erzeugen Flackern und träge Bedienbarkeit.
- Typografie, Layout-Kontrolle, Split-Panels, Streaming-Abbruch, Nachrichten-Aktionen und Drag-&-Drop/Clipboard-Uploads sind in Streamlit nur über fragile Workarounds umsetzbar.
- Hochwertige Aqua-spezifische Workflows (Notiz-Vorschau für Quellen, editierbare Speichervorschläge, durchsuchbare Export-Bibliothek, Brain-Gärtner-Hygiene) sind in schmale Sidebar-Expander und Inline-Widgets gequetscht.

**Ziel von V4:** Eine professionelle, blitzschnelle **Second-Brain Focus-Workspace**-Oberfläche im kompromisslosen **True-OLED-Obsidian/Linear-Stil** (`#000000` mit präzisen Cyan/Aqua-Akzenten + optionalem Light Mode), die als einzelner lokaler Prozess auf `http://127.0.0.1:8501` startet und nahtlos mit `aqua-start.command` und `Aqua.app` zusammenarbeitet.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Chat-Exzellenz:** Butterweiches SSE-Token-Streaming ohne Reruns, klappbare Tool-Timeline, Abbruch-Button (*Stop*), Antwort kopieren, Code-Syntax-Highlighting + Copy, letzte Antwort neu generieren, eigenen Prompt bearbeiten & neu senden, Drag-&-Drop + `⌘V`-Screenshot-/Datei-Uploads.
- **Transparenz pro Nachricht:** Am Ende jeder Assistant-Nachricht eine kompakte, klickbare Zusammenfassung aller verwendeten Quellen & Aktionen (`N Obsidian · M Web · K n8n`).
- **Kontextuelles rechtes Inspector-Panel (3 Tabs):**
  1. **Quellen & Aktionen:** Obsidian-Quellen mit Live-Markdown-Vorschau und **„In Obsidian öffnen“**-Deep-Link (`obsidian://open?...`), Web-Quellen, n8n-Aktionen.
  2. **Editierbare Speichervorschläge:** Zielordner (Vault-Ordner-Auswahl), Dateiname und Markdown-Inhalt vor der Bestätigung frei bearbeitbar, gefolgt von sicherem Speichern + Single-File-Reindex.
  3. **Export-Bibliothek (`exports/`):** Durchsuchbare Übersicht aller bisherigen Exports (`.docx`, `.md`, `.txt`) mit Vorschau/Metadaten und Direkt-Download.
- **Eigene Brain-Gärtner-Ansicht:** Dedizierter Vollflächen-Arbeitsbereich statt Sidebar-Expander mit Kennzahlen, Notiz-/Duplikat-Vorschau im Inspector, „In Obsidian öffnen“ sowie Archivieren/90-Tage-Behalten.
- **True OLED + Light Mode:** Standardmäßig echtes `#000000`-Schwarz für maximalen Kontrast zum Aqua/Cyan-Akzent auf MacBook-Retina-Displays, plus sauberer Light-Mode-Umschalter.
- **Nahtloser macOS-Betrieb:** Ein einziger Python-Server (FastAPI serviert API + gebautes `frontend/dist`) auf `127.0.0.1:8501` über `aqua-start.command`; alte Streamlit-App bleibt zunächst als Fallback im Repo.

### Non-Goals (bewusst NICHT in V1)
- Kein vollständiger Vault-Datei-Explorer (Ordnerbaum) und kein Live-Markdown-Editor für bestehende Vault-Notizen — **Obsidian bleibt der Haupteditor** (verknüpft via `obsidian://`).
- Keine Command Palette (`⌘K`) in V1.
- Kein Memory-Inspektor-UI in V1.
- Kein Multi-User-Auth, kein Cloud-Deployment, kein Remote-Zugriff außerhalb von `127.0.0.1`.
- Kein automatisches Löschen der bestehenden Streamlit-Dateien (`src/app.py`, `src/ui_styles.py`) in V1.

### Anti-Goals (was als Fehlschlag gilt, selbst wenn Code „läuft“)
- Regressionen in bestehenden Backend-Tests (`pytest`) oder in `chats/*.json`-Kompatibilität.
- Temporäre Chats jemals auf die Festplatte schreiben.
- Zwei dauerhaft nötige Prozesse im Alltag (z. B. separater Node-Dev-Server für `aqua-start.command`).
- Aufgeblähte, bunte „AI-Slop“-Optik mit übertriebenen Neon-Verläufen statt ruhiger Linear/Obsidian-Präzision.
- Pfad-Ausbrüche (Path Traversal) beim Lesen von Vault-Notizen, Schreiben von Speichervorschlägen oder Ausliefern von Exports.
- API-Keys oder `N8N_WEBHOOK_SECRET` jemals an das Frontend leaken.

---

## 3. Constraints

- **Umgebung:** macOS, Python 3.13 (`.venv`), Node v26 / npm v11 lokal installiert.
- **Netzwerk & Port:** Ausschließlich `127.0.0.1:8501` im Produktivbetrieb (`aqua-start.command` & `aqua-stop.command` nutzen Port `8501`, damit `~/Applications/Aqua.app` und macOS-Kurzbefehle unverändert funktionieren).
- **Mock-Modus:** Wenn `GEMINI_API_KEY` fehlt oder `.env` nicht vollständig konfiguriert ist, muss die gesamte Oberfläche im lokalen Mock-Modus lauffähig und testbar sein (wie bisher).
- **Persistenz:** Bestehendes `chats/<uuid>.json`-Format, `sync_state.json`, `gardener_state.json`, `chroma_db/` und `exports/` werden abwärtskompatibel weiterverwendet.
- **Backup-Hook:** `aqua-start.command` führt weiterhin `./.venv/bin/python -m src.backup --if-stale-hours 24` beim Start aus.

---

## 4. Approaches Considered & Selected Architecture

| Ansatz | Beschreibung | Trade-offs | Entscheidung |
|---|---|---|---|
| **Option A: FastAPI + React (TypeScript, Vite, Tailwind) als Single-Server-Build** | Schlanker FastAPI-Layer (`src/api.py`) über bestehendem Python-Backend; SSE-Streaming; React-SPA in `frontend/`, für Betrieb nach `frontend/dist` gebaut und direkt von FastAPI auf Port `8501` ausgeliefert. | Zwei Toolchains im Repo (Python + Node/npm für Build), aber **nur 1 Prozess** im Alltag; maximale UI-Qualität für Streaming, Abbruch, Edit/Regenerate, Split-Inspector und Dark/Light-Tokens; voll testbare REST/SSE-API via `pytest`. | **Gewählt (Nutzerentscheidung)** |
| **Option B: FastAPI + HTMX / Alpine.js** | Serverseitige Jinja2-Fragmente ohne React-Build. | Kein Node nötig, aber komplexer Client-State (Streaming + Cancel, Message-Edit, editierbarer Inspector parallel zum Chat, Live-Export-Suche) wird schnell fragil. | Verworfen |
| **Option C: FastAPI + Next.js** | Next.js App Router vor FastAPI. | SSR/Hydration-Overhead und zweiter Laufzeitprozess ohne Nutzen für eine lokale macOS Single-User-App. | Verworfen |

---

## 5. Visual Design System & Layout

### 5.1 Farb-Tokens (freigegeben im interaktiven Mockup V2)

#### Default: **True OLED Obsidian (`data-theme="dark"`)**
- Canvas-Hintergrund: `#000000` (reines Schwarz für maximalen Retina-Kontrast) + extrem dezenter oberer Ambient-Verlauf `radial-gradient(58% 30% at 50% 0%, rgba(34, 211, 238, 0.06), transparent 72%)`
- Sidebar & rechtes Inspector-Panel: `#040507`
- Karten, Composer & elevated Panels: `#0B0D12` (Hover: `#12161F`, Elevated Controls: `#141923`)
- User-Nachrichten-Bubble: `#0C1017`
- Code- & Notiz-Vorschau-Flächen: `#05070A`
- Haarfeine Rahmen: `rgba(255, 255, 255, 0.08)` (subtle), `rgba(255, 255, 255, 0.13)` (default), `rgba(255, 255, 255, 0.22)` (strong)
- Typografie: Primär `#F8FAFC`, Sekundär `#9AA7BC`, Muted `#606C80`
- **Aqua-Akzentsystem (gezielt & kontraststark):**
  - Primär-Cyan `#22D3EE`, Sekundär-Sky `#38BDF8`, Text-Highlight `#7DD3FC`
  - Soft Surface `rgba(34, 211, 238, 0.13)`, Active Border `rgba(56, 189, 248, 0.48)`
  - Subtiler Glow für aktive Fokus-Elemente / Send-Button: `0 0 24px rgba(34, 211, 238, 0.26)`
- Semantische Statusfarben: Obsidian-Punkt `#A78BFA`, Web-Punkt `#22D3EE`, n8n/Erfolg `#34D399`, Speichervorschlag/Warnung `#FBBF24`, Stop/Fehler `#FB7185`

#### Optional: **Light Mode (`data-theme="light"`)**
- Canvas `#FAFAFA`, Sidebar `#F3F4F6`, Panel `#F6F7F9`, Cards `#FFFFFF`, User-Bubble `#EEF2F7`, Code `#F1F5F9`
- Rahmen `rgba(15, 23, 42, 0.07)` / `0.12`, Text `#0F172A` / `#475569` / `#64748B`, Aqua-Akzent `#0284C7`
- Persistenz der Theme-Wahl in `localStorage` (`aqua_theme`, Default `"dark"`).

### 5.2 3-Pane Workspace-Geometrie
- **Linke Sidebar (`260px`, einklappbar):**
  - Brand-Header (`Aqua` + Droplet-Mark) + Dark/Light-Toggle + Collapse-Button
  - Aktionsleiste: `+ Neuer Chat` + Icon-Button `Temporärer Chat`
  - Echtzeit-Suchfeld (`Chats durchsuchen…`)
  - Bereichs-Navigation: `Chats` | `Brain-Gärtner` (mit Badge bei offenen Vorschlägen oder Check ≥ 7 Tage) | `Exports` (öffnet direkt den Exports-Tab im Inspector)
  - Chat-Historie gruppiert nach `Heute`, `Gestern`, `Letzte 7 Tage`, `Älter` mit Kontextmenü (`Umbenennen`, `Löschen` mit Sicherheitsabfrage)
  - Kompakter Footer: Vault-Statuspunkt (`Vault synchron · N Notizen` bzw. Sync-Fortschritt/Warnung) + Buttons `↻ Sync`, `⛨ Backup`, `⚙ Einstellungen` (Popover mit Auto-Inbox-Toggle, Vault-Pfad-Anzeige, Mock-Mode-Hinweis)
- **Zentrale Stage (`minmax(0, 1fr)`):**
  - **Topbar (`52px`):** Sidebar-Öffnen-Icon (wenn eingeklappt), Chat-Titel bzw. `Temporärer Chat`-Banner inkl. *„Beenden“*-Button, Fokus-Chip (klickbar zum Umschalten), rechts `Inspector`-Toggle-Button (mit Zähler-Dot bei ausstehenden Speichervorschlägen).
  - **Chat-Ansicht:** Zentrierte Lese-Spalte (`max-width: 760px`), automatisches Smart-Scroll (folgt dem Stream, stoppt Auto-Scroll sobald der Nutzer manuell hochscrollt).
  - **Welcome-Ansicht:** Wenn aktiver Chat leer ist — ruhige Begrüßung + 2×2 Quick-Start-Karten, die den Composer direkt befüllen oder absenden.
  - **Brain-Gärtner-Ansicht:** Ersetzt die Chat-Stage (Composer ausgeblendet), `max-width: 900px` zentriert.
  - **Composer-Dock (unten, zentriert `max-width: 760px`):** Drag-&-Drop-Zone über den gesamten Chat-Bereich + `⌘V`-Paste-Handler für Bilder/Dateien, Anhang-Chips mit Entfernen-Button, Auto-Grow-Textarea (`Enter` sendet, `Shift+Enter` neue Zeile), untere Werkzeugleiste: `+ Anhang`, Modell-Selector (`✦ gemini-2.5-pro ▾`), Fokus-Selector, `Inbox-Auto`-Pill-Toggle, rechts `↑ Senden` bzw. `■ Stopp` während der Generierung.
- **Rechtes kontextuelles Inspector-Panel (`390px`, einklappbar, standardmäßig eingeklappt auf leeren Chats und bei Klick auf Quellen/Speichern/Exports automatisch geöffnet):**
  - 3 Tabs: `Quellen`, `Speichern`, `Exports` + Schließen-Button (`✕`).
  - Bei schmaleren Viewports (`< 1180px`) legt sich das Inspector-Panel als Overlay-Drawer über die rechte Seite, damit die Chat-Spalte lesbar bleibt.

---

## 6. Feature & Interaktions-Spezifikation

### 6.1 Chat-Turn, Live-Streaming & Abbruch
1. **Senden:** Frontend sendet `multipart/form-data` (Prompt, Chat-ID oder temporärer Chat-Snapshot, `model`, `focus`, `allow_auto_inbox_write`, optionale Dateien) an `POST /api/chat/stream`.
2. **SSE-Event-Protokoll:**
   - `event: meta` → `{"turn_id": "<uuid>", "chat_id": "<uuid>"}` (ermöglicht sofortiges Canceln)
   - `event: status` → `{"step": "Durchsuche Obsidian-Vault (Hybrid + Rerank)…"}` (fügt Schritt zur Live-Timeline hinzu)
   - `event: chunk` → `{"text": "..."}` (hängt Token-Chunk live an die Assistant-Nachricht an)
   - `event: done` → vollständige finalisierte Nachricht (`content`, `sources`, `n8n_actions`, `tool_steps`, `downloads`, `saved_notes`, `pending_saves`) + aktualisierte Chat-Metadaten (`title`, `updated_at`)
   - `event: cancelled` → `{"partial_text": "...", "message": ...}` (wenn Nutzer auf *Stopp* klickt)
   - `event: error` → `{"message": "..."}`
3. **Abbruch (*Stopp*):**
   - Klick auf `■ Stopp` ruft `POST /api/chat/cancel/{turn_id}` auf.
   - Backend setzt ein `threading.Event` (`cancel_event`), das in `run_agent_turn` vor jedem Tool-Loop-Schritt, nach jedem Tool-Ergebnis und zwischen jedem Stream-Chunk geprüft wird.
   - **Schutz gegen Datenverlust bei Tool-Nebeneffekten *(Builder-Entscheidung)*:** Wenn bereits Teil-Text **oder** abgeschlossene Tool-Aktionen mit Nebeneffekten (`saved_notes`, `download_files`, `n8n_actions`, `pending_saves`) vorliegen, wird der abgebrochene Turn sauber inkl. dieser Artefakte und Markierung `cancelled: true` im Chat gespeichert (statt ihn zu verwerfen und versehentliche Doppel-Ausführungen zu provozieren). Nur wenn weder Text noch Tool-Nebeneffekte entstanden sind, wird der Prompt unverändert zurück in den Composer gestellt.
   - **Concurreny & UI-Reaktionszeit *(Builder-Entscheidung)*:** Während Token-Streaming stoppt der Stream sofort; läuft gerade ein synchroner externer Aufruf (z. B. n8n), zeigt die UI kurz *„Wird abgebrochen…“* und gibt den Composer nach kurzer Grace-Period wieder frei, während das Backend Schreibzugriffe pro `chat_id` über ein `threading.Lock` serialisiert, sodass ein spät endender abgebrochener Worker niemals einen neueren Turn überschreiben kann (ohne die bewährten synchronen Funktionen in `src/tools.py` umzuschreiben).
4. **Temporäre Chats:**
   - Werden niemals über `save_chat()` auf Disk geschrieben.
   - Das Frontend hält den Verlauf im Client-State und übergibt beim Stream-Request den aktuellen temporären Nachrichtenverlauf (`temporary_messages`, `temporary_memory`) mit; die Antwort liefert das aktualisierte `memory`-Objekt im `done`-Event zurück, damit 3-stufiges Memory auch in temporären Chats voll funktioniert, ohne Dateien anzulegen.

### 6.2 Nachrichten-Aktionen & Quellen-/Aktions-Footer
- **Am Ende jeder Assistant-Nachricht (wenn mindestens eine Quelle oder n8n-Aktion genutzt wurde):**
  - Klickbare Summary-Pills:
    - `[● N Obsidian]` (nur wenn > 0)
    - `[● M Web]` (nur wenn > 0)
    - `[● K n8n]` (nur wenn > 0, optional Kurzlabel wie `Kalender`/`Tasks`/`Gmail` falls erkennbar)
  - Ein Klick auf eine Pill öffnet das rechte Inspector-Panel auf dem Tab **Quellen** und bindet den Inspector an genau diese Nachricht (mit Hervorhebung der gewählten Kategorie).
- **Klappbare Tool-Timeline:**
  - Während des Streamings aufgeklappt mit animiertem aktivem Schritt; nach Abschluss automatisch kompakt zugeklappt (`✓ N Arbeitsschritte ausgeführt`), jederzeit wieder aufklappbar.
- **Aktionen an Assistant-Nachrichten:**
  - `Kopieren` (reines Markdown in Zwischenablage mit Bestätigungs-Feedback)
  - `Neu generieren` (nur an der letzten Assistant-Nachricht: nutzt einen dedizierten Regenerate-Pfad `POST /api/chats/{chat_id}/regenerate` bzw. `regenerate=true` für temporäre Chats, der ausschließlich die letzte Assistant-Antwort entfernt und die vorhergehende User-Nachricht **unverändert** inkl. `attachments_context` & `attachment_names` beibehält, ohne sie zu duplizieren). **Umgang mit Dateianhängen bei Regenerate *(Builder-Entscheidung)*:** Da Aqua aus Datenschutz- und Speichergründen keine rohen Upload-Binaries auf der Festplatte ablegt, greift `Neu generieren` auf den in der User-Nachricht gespeicherten extrahierten `attachments_context` (bis 8.000 Zeichen) zurück (mit kleinem Hinweis bei Bild-/PDF-Anhängen, falls man das Original neu anhängen möchte).
  - Code-Blöcke: Syntax-Highlighting + Sprachlabel + eigener `Kopieren`-Button pro Block.
- **Aktionen an User-Nachrichten:**
  - `Kopieren`
  - `Bearbeiten` (wechselt die User-Nachricht inline in ein Textfeld; *„Speichern & neu senden“* kürzt den Chat ab diesem Nachrichten-Index via `POST /api/chats/{chat_id}/truncate` und startet einen neuen Turn mit dem bearbeiteten Text; Dateianhänge früherer Nachrichten bleiben im `attachments_context` nur erhalten, wenn sie vor dem Truncate-Punkt lagen).

### 6.3 Inspector Tab 1: Quellen & Aktionen
- Zeigt alle Quellen/Aktionen der gewählten Nachricht (Default: neueste Assistant-Nachricht des Chats mit Quellen/Aktionen):
  - **Obsidian-Quellen:** Dateiname, relativer Pfad, `heading_path`, Relevanz-Score, optionales `📦 Archiv`-Badge. Klick auf eine Quelle lädt die echte Markdown-Notiz über `GET /api/vault/note?path=<rel_path>` und zeigt sie direkt in einer lesbaren Vorschau-Box inklusive Button **`↗ In Obsidian öffnen`** (`obsidian://open?vault=<urlencode(vault_name)>&file=<urlencode(rel_path)>`).
  - **Web-Quellen:** Titel + Domain als klickbare externe Links (`target="_blank" rel="noopener noreferrer"`).
  - **n8n-Aktionen:** Kurze Beschreibung der ausgeführten Anweisung + Status (`✓ OK` / Fehler) + ausklappbare kompakte Ergebnis-Zusammenfassung.

### 6.4 Inspector Tab 2: Editierbare Speichervorschläge
- Zeigt alle noch offenen `pending_saves` des aktiven Chats (sowohl als Inline-Karte unter der jeweiligen Nachricht mit *„Prüfen & Bearbeiten“* als auch gesammelt im Tab `Speichern`).
- Formularfelder pro Vorschlag:
  - **Zielordner:** Dropdown mit allen existierenden Vault-Ordnern aus `GET /api/vault/folders` + Option, einen eigenen Unterordner-Pfad einzugeben.
  - **Dateiname:** Editierbar (`.md` wird serverseitig erzwungen & bereinigt).
  - **Modus-Hinweis:** `create` / `append` / `overwrite` transparent angezeigt.
  - **Markdown-Inhalt:** Editierbare Textarea mit Umschalter `Bearbeiten` / `Vorschau`.
- **Aktionen:**
  - `✓ Ins Vault speichern`: Sendet bearbeitetes `target_folder`, `filename`, `content` an `POST /api/chats/{chat_id}/saves/{proposal_id}/approve`. Backend validiert Pfad strikt innerhalb des Vaults (`propose_note_save` + `execute_note_save(..., confirmed=True)`), führt `reindex_single_file` aus, verschiebt den Eintrag aus `pending_saves` nach `saved_notes` und persistiert den Chat. Bei `FileExistsError` im `create`-Modus klare Fehlermeldung (oder automatischer Suffix wie in `write_vault_note`), ohne Datenverlust im Formular.
  - `✕ Verwerfen`: Ruft `POST /api/chats/{chat_id}/saves/{proposal_id}/discard` auf und entfernt den Vorschlag aus dem Chat.
- Für temporäre Chats (ohne `chats/*.json` auf Disk) existiert zusätzlich `POST /api/vault/save-proposal`, der dieselbe Validierung + Reindexierung ohne Chat-Datei-Update ausführt und den UI-State aktualisiert.

### 6.5 Inspector Tab 3: Export-Bibliothek (`exports/`)
- Lädt alle Dateien aus `config.export_dir` über `GET /api/exports` (sortiert nach Änderungsdatum absteigend; nur Dateien direkt in `export_dir` mit erlaubten Endungen `.docx`, `.md`, `.txt`).
- Live-Suche nach Dateiname + optionaler Typ-Filter (`Alle`, `DOCX`, `MD`, `TXT`).
- Pro Datei: Typ-Badge, Dateiname, Größe, relatives Datum, Download-Button (`GET /api/exports/{filename}`), und Vorschau-Button (`GET /api/exports/{filename}/preview` — gibt bei `.md`/`.txt` den Text und bei `.docx` die extrahierten Absätze über `python-docx` als Lesepreview zurück).
- Neu erzeugte Downloads einer Nachricht erscheinen weiterhin zusätzlich als kompakte Inline-Karten direkt unter der Assistant-Antwort.

### 6.6 Dedizierte Brain-Gärtner-Ansicht
- **Status-Abruf (`GET /api/gardener/status`):** Liefert `days_since_last_check`, `check_recommended` (`None` oder `>= 7` Tage), letzte offene Fragen im Server-Session-Cache und Anzahl indexierter Vault-Notizen.
- **Scan (`POST /api/gardener/scan`):** Führt `scan_vault_hygiene`, `record_gardener_check` und `generate_gardener_questions` aus (mit Ladezustand in der UI) und liefert strukturierte Karten (`id`, `path`, `question`, `reason`, `suggested_action`, `target_preview`, `related_path`).
- **Karten-Aktionen:**
  - `📦 Archivieren` / `📦 Duplikat archivieren` bzw. `✓ 90 Tage behalten` → `POST /api/gardener/decide` ruft `execute_gardener_decision(..., confirmed=True)` auf, entfernt die erledigte Karte sofort und zeigt einen Toast mit der Ergebnis-Meldung.
  - `👁 Vorschau im Inspector`: Öffnet die betroffene Notiz (und bei Duplikaten zusätzlich einen Umschalter zu `related_path`) direkt im rechten Inspector-Panel.
  - `↗ In Obsidian öffnen`: Öffnet die Notiz direkt in Obsidian.

---

## 7. Backend-Erweiterungen & API-Vertrag

### 7.1 Abwärtskompatible Anpassungen bestehender Module
1. **`src/agent.py`:**
   - `TurnToolContext` und `AgentTurnResult` erhalten zwei neue optionale Felder mit Default `[]`:
     - `n8n_actions: list[dict[str, Any]]` (Eintrag: `{"instruction": str, "output_preview": str, "status": "ok" | "error", "category": str}`)
     - `tool_steps: list[str]` (chronologische Liste der ausgeführten Status-Schritte)
   - `_dispatch_tool` protokolliert jeden `execute_n8n_action`-Aufruf in `context.n8n_actions` (inkl. einfacher Kategorie-Erkennung wie `Kalender`, `Tasks`, `Gmail`, `n8n` anhand der Anweisung).
   - `run_agent_turn(...)` erhält optional `cancel_event: threading.Event | None = None`: prüft vor/nach Tool-Aufrufen und bei jedem Chunk in `_stream_final_text(...)`; bei Abbruch bricht es sauber ab und liefert `cancelled: bool = False` (Default `False`) im `AgentTurnResult`.
2. **`src/chat_storage.py`:**
   - `_migrate_chat` und `add_message` erhalten abwärtskompatibel `n8n_actions: []`, `tool_steps: []`, `cancelled: False`.
   - Neue Hilfsfunktion `truncate_chat_messages(chat, from_index)`: entfernt `messages[from_index:]`; falls `memory.summarized_until_index > from_index`, wird das komprimierte Memory sauber zurückgesetzt (`summary=""`, `pinned_facts=[]`, `summarized_until_index=0`), damit keine „Geister-Erinnerungen“ aus gelöschten/geänderten Nachrichten im Kontext bleiben.
3. **`src/app.py` / `src/ui_styles.py`:**
   - Bleiben unverändert funktionsfähig als Fallback (`streamlit run src/app.py`).

### 7.2 Neuer API-Layer (`src/api.py`)
FastAPI + Uvicorn, gebunden an `127.0.0.1:8501`.

| Bereich | Endpunkte |
|---|---|
| **System & Config** | `GET /api/bootstrap` (verfügbare Modelle, Default-Modell, Fokus-Optionen, Vault-Name für `obsidian://`, Mock-Modus-Flag, Auto-Sync-Status, Backup-Status, Gardener-Badge) |
| **Chats** | `GET /api/chats`, `POST /api/chats`, `GET /api/chats/{id}`, `PATCH /api/chats/{id}` (Umbenennen), `DELETE /api/chats/{id}`, `POST /api/chats/{id}/truncate` |
| **Chat-Streaming** | `POST /api/chat/stream` (SSE + Multipart-Uploads; unterstützt persistierte & temporäre Chats), `POST /api/chats/{id}/regenerate` (SSE; erhält User-Turn + `attachments_context` ohne Duplikat), `POST /api/chat/cancel/{turn_id}` |
| **Speichervorschläge** | `POST /api/chats/{id}/saves/{proposal_id}/approve`, `POST /api/chats/{id}/saves/{proposal_id}/discard`, `POST /api/vault/save-proposal` (für temporäre Chats) |
| **Vault** | `GET /api/vault/status`, `POST /api/vault/sync`, `POST /api/vault/backup`, `GET /api/vault/folders`, `GET /api/vault/note?path=...` |
| **Exports** | `GET /api/exports`, `GET /api/exports/{filename}`, `GET /api/exports/{filename}/preview` |
| **Brain-Gärtner** | `GET /api/gardener/status`, `POST /api/gardener/scan`, `POST /api/gardener/decide` |
| **Frontend Static** | `GET /` und SPA-Fallback servieren `frontend/dist` (mit klarer Fallback-Meldung, falls `frontend/dist` noch nicht gebaut wurde) |

### 7.3 Start-Integration & Dependencies
- **`requirements.txt`:** Ergänzen um `fastapi>=0.115,<1.0`, `uvicorn>=0.32,<1.0`, `python-multipart>=0.0.12,<1.0`, `httpx>=0.27,<1.0` (für API-Tests).
- **`aqua-start.command`:** Startet `./.venv/bin/uvicorn src.api:app --host 127.0.0.1 --port 8501` (im Hintergrund wie bisher, schreibt `/tmp/aqua.pid` & `/tmp/aqua.log`, wartet auf `/api/health`, öffnet `Aqua.app` bzw. `http://127.0.0.1:8501`).
- **`aqua-stop.command`:** Funktioniert unverändert über Port `8501` + `/tmp/aqua.pid`.
- **`.gitignore`:** Ergänzen um `frontend/node_modules/` und `frontend/dist/`.
- **Auto-Sync beim Server-Start:** Beim Booten von FastAPI (Lifespan) wird ein nicht-blockierender Hintergrund-Sync angestoßen (sofern `AQUA_SKIP_AUTO_SYNC != "1"`), sodass die UI sofort in <1 Sekunde lädt und der Footer den Live-Sync-Status anzeigt statt den gesamten Start zu blockieren.

---

## 8. Sicherheits- & Datenschutz-Invarianten

- Server bindet ausschließlich an `127.0.0.1`.
- CORS erlaubt nur lokale Vite-Dev-Origins (`http://127.0.0.1:5173`, `http://localhost:5173`).
- `GET /api/vault/note`, `POST .../approve`, `GET /api/exports/{filename}` und `GET /api/chats/{id}` nutzen ausnahmslos die bestehenden kanonischen Pfad-Validierungen (`resolve()` + `relative_to(...)`), keine rohen Dateipfade aus Client-Requests.
- `GEMINI_API_KEY` und `N8N_WEBHOOK_SECRET` verlassen niemals den Python-Prozess.
- Upload-Limits & erlaubte Dateiendungen (`.png`, `.jpg`, `.jpeg`, `.webp`, `.pdf`, `.txt`, `.md`, `.csv`, `.docx`) werden serverseitig geprüft.

---

## 9. Was dem Builder / Implementierungsplan überlassen bleibt

- Konkrete Vite/Tailwind/TypeScript-Konfigurationsdetails und Ordnerstruktur innerhalb von `frontend/src/`.
- Auswahl der genauen Icon-Bibliothek (Empfehlung: `lucide-react`), Markdown-Renderer (`react-markdown` + `remark-gfm`) und Syntax-Highlighter (`react-syntax-highlighter` oder `shiki` / `highlight.js`).
- Konkrete State-Verwaltung in React (z. B. sauber strukturierte Custom Hooks / Context statt schwerem Redux-Boilerplate).
- Detailaufbau der automatisierten Test-Suites (`tests/test_api.py`, Erweiterungen in `tests/test_agent_loop.py` & `tests/test_chat_storage.py`, sowie `npm run build` / TypeScript-Typecheck).
