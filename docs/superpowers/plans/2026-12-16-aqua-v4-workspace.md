# Aqua V4 — Second-Brain Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ersetzt die bisherige Streamlit-UI von Aqua durch einen professionellen Second-Brain-Focus-Workspace im True-OLED-Obsidian/Linear-Stil (`#000000` + Cyan/Aqua-Akzente + Light Mode), als einzelner lokaler FastAPI-Server mit gebautem React-Frontend auf `http://127.0.0.1:8501`.

**Architecture:** Das bestehende, von Streamlit entkoppelte Python-Backend (`agent`, `retrieval`, `ingest`, `chat_storage`, `memory`, `tools`, `gardener`, `backup`, `exporter`) bleibt der Kern. Ein neuer FastAPI-Layer (`src/api.py`) stellt REST- und SSE-Streaming-Endpunkte bereit und liefert im Produktivbetrieb das gebaute Vite/React/TypeScript/Tailwind-Bundle (`frontend/dist`) direkt mit aus — ein einziger Prozess auf Port `8501`, nahtlos kompatibel mit `aqua-start.command` und `Aqua.app`.

**Tech Stack:** Python 3.13, FastAPI, Uvicorn, python-multipart, httpx (Tests), pytest · Node v26, React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, `react-markdown` + `remark-gfm`, Vitest.

**Spec:** [design_spec.md](file:///Users/amirsoueid/.gemini/antigravity/brain/65a40cbd-da42-4c78-bfd9-5c527c96b8ed/design_spec.md) *(wird zu Beginn von Task 1 zusätzlich unter `docs/superpowers/specs/2026-12-16-aqua-v4-workspace-design.md` ins Repo übernommen)*

---

## Architektur-Überblick

```mermaid
flowchart LR
    U[User / Aqua.app / Browser] -->|HTTP + SSE :8501| API[FastAPI src/api.py]
    API -->|Static SPA| DIST[frontend/dist React+TS+Tailwind]
    API -->|SSE Stream + Cancel Event| AG[src/agent.py]
    API -->|CRUD + Truncate| CS[src/chat_storage.py]
    API -->|Read Note / Folders / Save| TL[src/tools.py]
    API -->|Sync / Reindex| ING[src/ingest.py]
    API -->|Backup| BKP[src/backup.py]
    API -->|Scan / Decide| GRD[src/gardener.py]
    API -->|List / Preview / Download| EXP[exports/ + python-docx]
    AG --> MEM[src/memory.py]
    AG --> TL
```

## User Review Required

> [!IMPORTANT]
> **Betrieb & Übergang:** `aqua-start.command` wird in Task 8 auf `uvicorn src.api:app --host 127.0.0.1 --port 8501` umgestellt, damit deine `Aqua.app` und Kurzbefehle 1:1 weiterlaufen. `src/app.py` und `src/ui_styles.py` bleiben vorerst unverändert im Repo als Streamlit-Fallback (`streamlit run src/app.py`).

> [!NOTE]
> **Neue Abhängigkeiten:** `requirements.txt` erhält `fastapi`, `uvicorn`, `python-multipart` und `httpx`. Im neuen Unterordner `frontend/` werden React, Vite, TypeScript, Tailwind CSS, `lucide-react`, `react-markdown`, `remark-gfm`, ein leichtgewichtiger Code-Highlighter und `vitest` installiert (`frontend/node_modules/` und `frontend/dist/` werden gitignored).

---

## Global Constraints

- **Binding & Port:** Ausschließlich `127.0.0.1:8501` im Betrieb; CORS im Dev-Modus nur für `http://127.0.0.1:5173` und `http://localhost:5173`.
- **Single-Process Runtime:** `aqua-start.command` startet genau einen Python-Prozess (`uvicorn src.api:app`) und führt weiterhin `src.backup --if-stale-hours 24` aus.
- **Abwärtskompatibilität:** Alle 73 bestehenden `pytest`-Tests bleiben ohne Breaking Changes grün; bestehende `chats/*.json` werden verlustfrei migriert.
- **Mock-Modus:** Ohne `GEMINI_API_KEY` (oder fehlende `.env`) bootet FastAPI fehlerfrei, meldet `mock_mode: true` und liefert vollständige Mock-Chat-Streams.
- **Datenschutz & Sicherheit:** Keine API-Keys oder `N8N_WEBHOOK_SECRET` in API-Responses; temporäre Chats werden niemals auf Disk geschrieben; strikte Pfad-Validierung (`resolve()` + `relative_to(...)`) für Vault-Notizen, Speichervorschläge, Chats und Exports.
- **Theme-Tokens:** Default `data-theme="dark"` nutzt True OLED (`#000000` Canvas, `#040507` Sidebar/Inspector, `#0B0D12` Surfaces, `#22D3EE`/`#38BDF8` Aqua-Akzente); Light Mode umschaltbar und in `localStorage` (`aqua_theme`) persistiert.
- **Scope-Grenzen:** Bewusst kein Vault-Ordnerbaum/Notiz-Editor (Obsidian bleibt Editor via `obsidian://open`), keine `⌘K` Command Palette, kein Memory-Inspektor in V1.

---

## Review Focus

1. **Path Traversal & Symlink-Ausbruch auf Vault-/Export-/Save-Endpunkten:** Anfragen wie `GET /api/vault/note?path=../.env`, `GET /api/exports/../../.env` oder `approve` mit `target_folder="../outside"` müssen mit HTTP `400` abgewiesen werden und dürfen niemals Dateien außerhalb von `obsidian_vault_path` bzw. `export_dir` lesen oder schreiben. *(Abgesichert in Task 2)*
2. **Stopp/Abbruch nach Tool-Nebeneffekten + Race-Condition mit Folge-Turn:** Wird *Stopp* geklickt, nachdem bereits eine n8n-Aktion, ein Inbox-Save oder ein DOCX-Export lief, muss der Turn inkl. dieser Artefakte und `cancelled: true` gespeichert werden; ein per-Chat `threading.Lock` verhindert, dass ein spät beendender abgebrochener Worker einen neuen Turn überschreibt. *(Abgesichert in Task 1 & Task 3)*
3. **Temporäre Chats bleiben strikt disk-frei:** Streamen, Abbrechen, Regenerieren und Bestätigen eines Speichervorschlags in einem temporären Chat dürfen niemals Dateien in `chats/` erzeugen. *(Abgesichert in Task 3)*
4. **Regenerate mit Anhang & Edit über Memory-Grenze hinaus:** `POST /api/chats/{id}/regenerate` darf die vorherige User-Nachricht weder duplizieren noch ihren `attachments_context` verlieren; `truncate_chat_messages` ab einem Index `< summarized_until_index` muss veraltete `summary`/`pinned_facts` zurücksetzen. *(Abgesichert in Task 1 & Task 3)*
5. **Startup & Mock-Resilienz ohne `.env` / API-Key / gemountetes Vault:** Server-Start und `/api/bootstrap` dürfen bei fehlender `.env` oder fehlendem `GEMINI_API_KEY` nicht crashen, sondern sauber `mock_mode: true` und den Vault-Fehlerstatus melden. *(Abgesichert in Task 2)*

---

## Dateistruktur (Gesamtübersicht)

```text
src/
├── agent.py                 [MODIFY] n8n_actions, tool_steps, cancelled, cancel_event, extra_attachment_context
├── chat_storage.py          [MODIFY] Migration/Add für n8n_actions, tool_steps, cancelled + truncate_chat_messages()
├── api.py                   [NEW]    FastAPI-App (REST + SSE + Cancel/Locks + Background Auto-Sync + Static SPA)
├── app.py                   [KEEP]   Streamlit-Fallback bleibt unverändert
└── ui_styles.py             [KEEP]   Streamlit-Fallback bleibt unverändert
tests/
├── test_agent_loop.py       [MODIFY] Tests für n8n_actions, tool_steps, cancel_event, extra_attachment_context
├── test_chat_storage.py     [MODIFY] Tests für neue Felder & truncate_chat_messages() inkl. Memory-Reset
└── test_api.py              [NEW]    Vollständige FastAPI REST/SSE/Security/Concurrency-Tests
frontend/
├── package.json             [NEW]    React 19, Vite, TS, Tailwind CSS v4, lucide-react, react-markdown, vitest
├── vite.config.ts           [NEW]    Dev-Proxy -> 127.0.0.1:8501, Build -> frontend/dist
├── tsconfig.json            [NEW]
├── index.html               [NEW]
└── src/
    ├── main.tsx             [NEW]
    ├── App.tsx              [NEW]
    ├── styles/tokens.css    [NEW]    True OLED (#000000) + Light Mode Tokens & Markdown-Typografie
    ├── types/aqua.ts        [NEW]    Shared TS-Interfaces für API & SSE
    ├── api/client.ts        [NEW]    Typisierter REST/SSE-Client, Cancel-Steuerung, obsidian://-Builder
    ├── api/client.test.ts   [NEW]    Vitest-Tests für SSE-Parser & URL-Helper
    ├── hooks/
    │   ├── useTheme.ts      [NEW]
    │   └── useAquaWorkspace.ts [NEW]
    └── components/
        ├── Sidebar.tsx      [NEW]
        ├── TopBar.tsx       [NEW]
        ├── WelcomeView.tsx  [NEW]
        ├── ChatStage.tsx    [NEW]
        ├── MessageItem.tsx  [NEW]    Inkl. ActivityTimeline, Code-Copy, Inline-Cards & Quellen-/n8n-Footer
        ├── Composer.tsx     [NEW]    Drag&Drop, ⌘V-Paste, Modell/Fokus/Auto-Inbox, Send/Stop
        ├── InspectorPanel.tsx [NEW]  3-Tab Shell + Responsive Drawer
        ├── SourcesTab.tsx   [NEW]    Obsidian-Notiz-Vorschau + obsidian:// + Web + n8n
        ├── SaveProposalTab.tsx [NEW] Editierbarer Zielordner, Dateiname, Markdown + Preview
        ├── ExportsTab.tsx   [NEW]    Suche, Filter, Inline-Preview & Download
        └── GardenerView.tsx [NEW]    Dedizierte Brain-Gärtner-Ansicht + Duplikat-Vorschau
aqua-start.command           [MODIFY] Startet uvicorn src.api:app auf 127.0.0.1:8501
.gitignore                   [MODIFY] frontend/node_modules/ & frontend/dist/
README.md                    [MODIFY] Kurze V4-Aktualisierung (Start, Frontend-Build, Fallback)
```

---

## Aufgabenplan (8 Tasks)

### Task 1: Backend-Persistenz & Agent-Erweiterungen (`src/chat_storage.py`, `src/agent.py`)

**Files:**
- Modify: `src/chat_storage.py:56-217`
- Modify: `src/agent.py:27-551`
- Test: `tests/test_chat_storage.py`, `tests/test_agent_loop.py`
- Create (Spec-Ablage bei Ausführung): `docs/superpowers/specs/2026-12-16-aqua-v4-workspace-design.md`

**Interfaces:**
- Produces in `src/chat_storage.py`:
  - `add_message(..., n8n_actions: list[dict[str, object]] | None = None, tool_steps: list[str] | None = None, cancelled: bool = False) -> dict[str, object]`
  - `truncate_chat_messages(chat: dict[str, object], from_index: int) -> dict[str, object]`
  - `_migrate_chat` ergänzt fehlende Felder `n8n_actions: []`, `tool_steps: []`, `cancelled: False` pro Message.
- Produces in `src/agent.py`:
  - `TurnToolContext`: neue Default-Felder `n8n_actions: list[dict[str, Any]]` und `tool_steps: list[str]`.
  - `AgentTurnResult`: neue Default-Felder `n8n_actions: list[dict[str, Any]] = field(default_factory=list)`, `tool_steps: list[str] = field(default_factory=list)`, `cancelled: bool = False`.
  - `run_agent_turn(..., cancel_event: threading.Event | None = None, extra_attachment_context: str = "") -> AgentTurnResult`
  - Hilfsfunktion `_classify_n8n_category(instruction: str) -> str` → `"Kalender" | "Tasks" | "Gmail" | "n8n"`.

- [ ] **Step 1: Spec ins Repo kopieren & fehlschlagende Unit-Tests in `tests/test_chat_storage.py` schreiben**

```python
def test_migrate_and_add_message_include_v4_metadata(tmp_path: Path) -> None:
    chat = chat_storage.create_chat()
    n8n_action = {"instruction": "Prüfe Kalender", "category": "Kalender", "status": "ok", "output_preview": "2 Slots"}
    chat_storage.add_message(
        chat,
        "assistant",
        "Fertig",
        n8n_actions=[n8n_action],
        tool_steps=["Durchsuche Obsidian-Vault…"],
        cancelled=True,
    )
    msg = chat["messages"][0]
    assert msg["n8n_actions"] == [n8n_action]
    assert msg["tool_steps"] == ["Durchsuche Obsidian-Vault…"]
    assert msg["cancelled"] is True

def test_truncate_chat_messages_resets_stale_memory_past_summary_boundary() -> None:
    chat = chat_storage.create_chat()
    for i in range(4):
        chat_storage.add_message(chat, "user" if i % 2 == 0 else "assistant", f"msg-{i}")
    chat["memory"] = {
        "summary": "Alte Zusammenfassung",
        "pinned_facts": ["Fakt A"],
        "summarized_until_index": 3,
        "active_artifacts": [{"filename": "a.docx"}],
    }
    chat_storage.truncate_chat_messages(chat, from_index=2)
    assert len(chat["messages"]) == 2
    assert chat["memory"]["summary"] == ""
    assert chat["memory"]["pinned_facts"] == []
    assert chat["memory"]["summarized_until_index"] == 0
```

- [ ] **Step 2: Fehlschlagende Unit-Tests in `tests/test_agent_loop.py` schreiben**

```python
def test_agent_records_n8n_actions_and_tool_steps(tmp_path: Path, monkeypatch) -> None:
    # Fake client returning execute_n8n_action("Prüfe meinen Google Kalender") then final text
    # Assert result.n8n_actions == [{"instruction": ..., "category": "Kalender", "status": "ok", "output_preview": ...}]
    # Assert "Führe Google-/n8n-Aktion aus…" in result.tool_steps

def test_agent_cancel_event_stops_streaming_and_preserves_partial_text_and_tools(tmp_path: Path, monkeypatch) -> None:
    # Fake stream client emitting ["Teil 1 ", "Teil 2 ", "Teil 3"]; on_text_chunk sets cancel_event after chunk 1
    # Assert result.cancelled is True, result.reply_text == "Teil 1", and prior tool side effects remain in result

def test_agent_extra_attachment_context_passes_text_for_regenerate(tmp_path: Path) -> None:
    # Fake client capturing received contents; call run_agent_turn(..., extra_attachment_context="[CV.pdf]\nErfahrung")
    # Assert captured user turn contains "Erfahrung" without duplicating chat history
```

- [ ] **Step 3: Neue Tests ausführen und rotes Ergebnis bestätigen**

Run: `.venv/bin/pytest tests/test_chat_storage.py tests/test_agent_loop.py -v`  
Expected: FAIL auf den neu hinzugefügten Tests, bestehende Tests grün.

- [ ] **Step 4: Änderungen in `src/chat_storage.py` umsetzen**

- In `_migrate_chat` Defaults für `("n8n_actions", [])`, `("tool_steps", [])`, `("cancelled", False)` ergänzen.
- `add_message` um optionale Parameter `n8n_actions`, `tool_steps`, `cancelled` erweitern.
- `truncate_chat_messages(chat: dict[str, object], from_index: int) -> dict[str, object]` implementieren: validiert `0 <= from_index <= len(messages)`, schneidet `messages[:from_index]` ab, aktualisiert `updated_at`, und setzt bei `summarized_until_index > from_index` `summary`, `pinned_facts` und `summarized_until_index` zurück.

- [ ] **Step 5: Änderungen in `src/agent.py` umsetzen**

- `TurnToolContext` & `AgentTurnResult` um `n8n_actions`, `tool_steps` und `cancelled: bool = False` (mit `field(default_factory=list)` für 100 % Rückwärtskompatibilität) erweitern.
- `_classify_n8n_category(instruction: str) -> str` anhand Stichwörtern (`kalender/termin/stundenplan` → `Kalender`, `task/aufgabe/todo` → `Tasks`, `gmail/mail/entwurf/e-mail` → `Gmail`, sonst `n8n`).
- In `_dispatch_tool` für `execute_n8n_action` (auch im Mock-Modus) einen kompakten Eintrag `{instruction, category, status, output_preview[:240]}` an `context.n8n_actions` anhängen.
- `_status` hängt jede Status-Nachricht zusätzlich dedupliziert an `context.tool_steps` an.
- `run_agent_turn` um `cancel_event: threading.Event | None = None` und `extra_attachment_context: str = ""` erweitern:
  - Wenn `extra_attachment_context.strip()` gesetzt ist, als zusätzlichen `types.Part.from_text(...)` an `upload_parts` anfügen (genutzt von Regenerate).
  - Vor jedem Loop-Durchlauf, vor/nach `_dispatch_tool`, vor dem Synthese-Schritt und nach jedem Stream-Chunk in `_stream_final_text` auf `cancel_event.is_set()` prüfen; bei Abbruch sofort `AgentTurnResult(..., cancelled=True)` inkl. bisherigem `reply_text` und allen bis dahin abgeschlossenen `obsidian_sources`/`web_sources`/`n8n_actions`/`saved_notes`/`pending_saves`/`download_files`/`tool_steps` zurückgeben.

- [ ] **Step 6: Alle Tests ausführen & committen**

Run: `.venv/bin/pytest -v`  
Expected: Alle bestehenden 73 + neue Tests PASS.

---

### Task 2: FastAPI Core, Chat-CRUD, Vault, Exports, Saves & Gardener (`src/api.py`)

**Files:**
- Modify: `requirements.txt`
- Create: `src/api.py`
- Create: `tests/test_api.py`

**Interfaces:**
- Consumes: `src.config`, `src.chat_storage`, `src.tools`, `src.ingest`, `src.backup`, `src.gardener`, `src.agent`
- Produces:
  - `create_app(*, config_loader=load_config, chats_dir=None, gardener_state_path=None, frontend_dist_dir=None, start_background_sync=True) -> FastAPI`
  - `app = create_app()` (Modulen-Einstiegspunkt für `uvicorn src.api:app`)
  - Endpunkte:
    - `GET /api/health` → `{"status": "ok"}`
    - `GET /api/bootstrap` → `{"models": [...], "default_model": str, "focus_options": [...], "vault_name": str, "vault_available": bool, "vault_error": str, "mock_mode": bool, "auto_inbox_default": true, "sync": {...}, "backup": {...}, "gardener": {"days_since_last_check": int | None, "check_recommended": bool, "pending_count": int}}`
    - `GET /api/chats`, `POST /api/chats` (`{"is_temporary": bool}`), `GET /api/chats/{chat_id}`, `PATCH /api/chats/{chat_id}` (`{"title": str}`), `DELETE /api/chats/{chat_id}`, `POST /api/chats/{chat_id}/truncate` (`{"from_index": int}`)
    - `POST /api/chats/{chat_id}/saves/{proposal_id}/approve` (`{"target_folder": str, "filename": str, "content": str, "mode": str | None}`), `POST /api/chats/{chat_id}/saves/{proposal_id}/discard`, `POST /api/vault/save-proposal` (für temporäre Chats)
    - `GET /api/vault/status`, `POST /api/vault/sync`, `POST /api/vault/backup`, `GET /api/vault/folders`, `GET /api/vault/note?path=<rel_path>`
    - `GET /api/exports`, `GET /api/exports/{filename}`, `GET /api/exports/{filename}/preview`
    - `GET /api/gardener/status`, `POST /api/gardener/scan`, `POST /api/gardener/decide` (`{"question_id": str, "action": str}`)

- [ ] **Step 1: Dependencies in `requirements.txt` ergänzen und in `.venv` installieren**

Ergänzen in `requirements.txt`:
```text
fastapi>=0.115,<1.0
uvicorn>=0.32,<1.0
python-multipart>=0.0.12,<1.0
httpx>=0.27,<1.0
```
Run: `.venv/bin/pip install -r requirements.txt`

- [ ] **Step 2: Fehlschlagende API- & Sicherheits-Tests in `tests/test_api.py` schreiben**

Tests abdecken (inkl. Review-Focus #1 und #5):
- `test_health_and_bootstrap_work_in_mock_mode_without_config`: `config_loader` wirft `ConfigError` → `GET /api/health` = 200, `GET /api/bootstrap` = 200 mit `mock_mode=True`, `vault_available=False`, keine Secrets im JSON (`gemini_api_key`, `n8n_webhook_secret` abwesend).
- `test_chat_crud_and_path_traversal_rejection`: Create, List, Get, Rename, Truncate, Delete; `GET /api/chats/..%2Foutside` bzw. ungültige ID liefert `400`/`404`.
- `test_vault_note_and_folders_reject_path_traversal_and_symlinks`: valide Notiz lesbar; `../secret.md` und Symlink außerhalb Vault liefern `400`.
- `test_editable_save_proposal_approve_and_discard`: Proposal in Chat → `approve` mit geändertem `target_folder`, `filename`, `content` schreibt Datei ins Vault, triggert `reindex_single_file`, verschiebt in `saved_notes`; `target_folder="../outside"` liefert `400`; `discard` entfernt Proposal ohne Dateischreiben.
- `test_exports_list_download_preview_and_path_safety`: listet `.docx`/`.md`/`.txt` nach Datum sortiert, liefert Preview für `.md` und `.docx`, lädt Bytes herunter, lehnt `../.env` mit `400` ab.
- `test_gardener_status_scan_and_decide`: Scan liefert Fragen + aktualisiert Status; Decide (`keep` / `archive`) führt `execute_gardener_decision(..., confirmed=True)` aus und entfernt Frage aus offenem Cache.

- [ ] **Step 3: Tests ausführen und rotes Ergebnis bestätigen**

Run: `.venv/bin/pytest tests/test_api.py -v`  
Expected: FAIL (`ModuleNotFoundError: No module named 'src.api'`).

- [ ] **Step 4: `src/api.py` mit Factory, State-Containern, Background-Auto-Sync und REST-Endpunkten implementieren**

- `AppRuntime` verwaltet pro App-Instanz (saubere Test-Isolation!): `sync_state` (status `idle|running|done|error`, `message`, `total_files`, `last_synced_at`), `backup_message`, `gardener_questions: dict[str, GardenerQuestion]`, `chat_locks: dict[str, threading.Lock]`, `active_turns: dict[str, threading.Event]`.
- Lifespan startet (sofern `start_background_sync=True` und `AQUA_SKIP_AUTO_SYNC != "1"`) einen Daemon-Thread für `sync_vault`, damit der Server in <1s erreichbar ist.
- CORS-Middleware nur für `["http://127.0.0.1:5173", "http://localhost:5173"]`.
- `approve` nutzt `propose_note_save(content, target_folder, filename, vault_path)` + `execute_note_save(..., confirmed=True)` + `reindex_single_file(...)`; bei `FileExistsError` im `create`-Modus klare HTTP-`409`-Meldung (Frontend behält Formulareingaben).
- `GET /api/exports/{filename}/preview` liest `.md`/`.txt` UTF-8 (bis 20.000 Zeichen) bzw. extrahiert Absätze aus `.docx` via `python-docx`.
- `GET /api/vault/note` ruft `read_vault_note(..., max_chars=24_000)` auf und gibt zusätzlich `obsidian_uri` (`obsidian://open?vault=...&file=...`) zurück.

- [ ] **Step 5: Tests ausführen & verifizieren**

Run: `.venv/bin/pytest tests/test_api.py -v`  
Expected: PASS für alle neuen API- & Security-Tests.

---

### Task 3: FastAPI SSE-Streaming, Abbruch, Temporäre Chats & Regenerate (`src/api.py`)

**Files:**
- Modify: `src/api.py`
- Modify: `tests/test_api.py`

**Interfaces:**
- Consumes: `src.agent.run_agent_turn`, `src.chat_storage`, `AppRuntime` (`chat_locks`, `active_turns`)
- Produces:
  - `POST /api/chat/stream` (`multipart/form-data`: `prompt`, `chat_id` optional, `is_temporary` bool, `temporary_chat_json` optional JSON, `model`, `focus`, `allow_auto_inbox_write` bool, `files` optional multiple UploadFile) → `text/event-stream` (`meta`, `status`, `chunk`, `done`, `cancelled`, `error`)
  - `POST /api/chats/{chat_id}/regenerate` (`application/json`: `{"model": str, "focus": str, "allow_auto_inbox_write": bool}`) → `text/event-stream`
  - `POST /api/chat/regenerate-temporary` (`application/json`: `{"chat": {...}, "model": str, "focus": str, "allow_auto_inbox_write": bool}`) → `text/event-stream`
  - `POST /api/chat/cancel/{turn_id}` → `{"cancelled": bool}`

- [ ] **Step 1: Fehlschlagende SSE-, Cancel-, Concurrency-, Temporary- & Regenerate-Tests in `tests/test_api.py` schreiben**

Tests abdecken (Review-Focus #2, #3 und #4):
- `test_chat_stream_emits_sse_events_and_persists_sources_and_n8n`: prüft Reihenfolge `meta` → `status` → `chunk` → `done`, prüft gespeicherte Nachricht in `chats/<id>.json` inkl. `sources`, `n8n_actions`, `tool_steps`.
- `test_chat_stream_temporary_never_writes_to_disk`: sendet Stream mit `is_temporary=true` (sowie `POST /api/chat/regenerate-temporary` und `POST /api/vault/save-proposal`), prüft `list(chats_dir.glob("*.json")) == []` und dass aktualisiertes `memory` im `done`-Event zurückkommt.
- `test_chat_cancel_persists_turn_when_tool_side_effects_occurred`: Mock-Agent führt `execute_n8n_action` aus und wird danach per `POST /api/chat/cancel/{turn_id}` abgebrochen → `event: cancelled` enthält `n8n_actions` + `cancelled: true`, und der Chat auf Disk speichert diesen abgebrochenen Turn.
- `test_chat_cancel_restores_empty_turn_without_side_effects`: Abbruch ohne Partial-Text und ohne Tool-Nebeneffekte → `event: cancelled` mit `persisted: false` und Chat bleibt unverändert.
- `test_regenerate_preserves_user_message_and_attachments_context_without_duplication`: Chat mit User-Nachricht (`attachments_context="[CV.pdf]\nSkills"`, `attachment_names=["CV.pdf"]`) + Assistant-Antwort → `POST /api/chats/{id}/regenerate` ruft Agent mit `extra_attachment_context="[CV.pdf]\nSkills"` auf; danach genau 1 User-Nachricht (unverändert) + 1 neue Assistant-Nachricht.
- `test_upload_extension_filter_rejects_disallowed_file_types`: `.exe`/`.sh`-Upload liefert HTTP `400`.

- [ ] **Step 2: Tests ausführen und rotes Ergebnis bestätigen**

Run: `.venv/bin/pytest tests/test_api.py -k "stream or cancel or regenerate or upload" -v`  
Expected: FAIL.

- [ ] **Step 3: SSE-Generator, In-Memory-Upload-Adapter, Per-Chat-Lock und Regenerate in `src/api.py` implementieren**

- Schlanker `_MemoryUpload` Adapter (`name`, `type`, `getvalue() -> bytes`) kompatibel mit `_prepare_uploads` in `src/agent.py`; Dateityp-Whitelist aus `UPLOAD_TYPES` + sinnvolles Größenlimit (z. B. 25 MB/Datei).
- Worker-Thread führt `run_agent_turn` aus und schiebt typisierte Events in eine `queue.Queue` (`meta` sofort vor Start, `status` aus `on_status`, `chunk` aus `on_text_chunk`, abschließend `done` / `cancelled` / `error`).
- Persistierung (unter `chat_locks[chat_id]`):
  - Normaler Abschluss: speichert User- + Assistant-Nachricht + aktualisiertes `memory` atomar via `save_chat`.
  - Abbruch (`result.cancelled is True`): prüft `has_side_effects = bool(result.saved_notes or result.download_files or result.n8n_actions or result.pending_saves)`; wenn `result.reply_text.strip() or has_side_effects`, speichert Turn inkl. `cancelled=True` (`persisted=True`); sonst keine Persistierung (`persisted=False`).
- `POST /api/chats/{chat_id}/regenerate`: prüft, dass letzte Nachricht `role == "assistant"` und vorletzte `role == "user"` ist; übergibt `messages[:-2]` als Verlauf, `user_msg["content"]` als `prompt`, `user_msg["attachments_context"]` als `extra_attachment_context`, und ersetzt am Ende nur die letzte Assistant-Nachricht (ohne die User-Nachricht neu anzulegen).

- [ ] **Step 4: Gesamte Python-Testsuite ausführen**

Run: `.venv/bin/pytest -v`  
Expected: Alle Python-Tests (alt + neu) komplett grün.

---

### Task 4: Frontend-Fundament, True-OLED-Designsystem & Typisierter API/SSE-Client (`frontend/`)

**Files:**
- Modify: `.gitignore`
- Create: `frontend/package.json`, `frontend/vite.config.ts`, `frontend/tsconfig.json`, `frontend/index.html`
- Create: `frontend/src/styles/tokens.css`
- Create: `frontend/src/types/aqua.ts`
- Create: `frontend/src/api/client.ts`
- Create: `frontend/src/api/client.test.ts`

**Interfaces:**
- Consumes: Alle Endpunkte & SSE-Event-Typen aus Task 2 & Task 3.
- Produces:
  - CSS-Variablen in `tokens.css` für `[data-theme="dark"]` (True OLED `#000000`) und `[data-theme="light"]` exakt gemäß Spec Abschnitt 5.1.
  - TS-Typen: `BootstrapData`, `ChatSummary`, `ChatDetail`, `ChatMessage`, `ObsidianSource`, `WebSource`, `N8nAction`, `SaveProposal`, `ExportItem`, `GardenerQuestion`, `StreamCallbacks`.
  - Funktionen in `client.ts`: `fetchBootstrap`, `listChats`, `createChat`, `getChat`, `renameChat`, `deleteChat`, `truncateChat`, `streamChatTurn`, `regenerateChatTurn`, `cancelTurn`, `approveSaveProposal`, `discardSaveProposal`, `saveTemporaryProposal`, `syncVault`, `backupVault`, `listVaultFolders`, `readVaultNote`, `listExports`, `previewExport`, `exportDownloadUrl`, `getGardenerStatus`, `scanGardener`, `decideGardener`, `buildObsidianUri`.

- [ ] **Step 1: `.gitignore` aktualisieren und `frontend/`-Projekt scafolden**

- `frontend/node_modules/` und `frontend/dist/` in `.gitignore` aufnehmen.
- `frontend/package.json` anlegen mit `react`, `react-dom`, `lucide-react`, `react-markdown`, `remark-gfm`, `rehype-highlight` (oder `highlight.js`), Dev-Deps: `vite`, `@vitejs/plugin-react`, `typescript`, `tailwindcss`, `@tailwindcss/vite`, `vitest`, `@types/react`, `@types/react-dom`.
- `vite.config.ts`: Dev-Proxy `/api` → `http://127.0.0.1:8501`, Build-Output `dist/`.
- Run: `cd frontend && npm install`

- [ ] **Step 2: Fehlschlagende Vitest-Tests in `frontend/src/api/client.test.ts` schreiben**

```ts
// 1. parseSseChunk verarbeitet mehrteilige/gesplittete SSE-Frames (meta, status, chunk, done, cancelled) korrekt
// 2. buildObsidianUri("Second Brain", "System_Engineering/Test Notiz.md") erzeugt korrekt kodiertes obsidian://open?vault=Second%20Brain&file=System_Engineering%2FTest%20Notiz.md
```

- [ ] **Step 3: Vitest ausführen und rotes Ergebnis bestätigen**

Run: `cd frontend && npx vitest run`  
Expected: FAIL.

- [ ] **Step 4: `tokens.css`, `types/aqua.ts` und `api/client.ts` implementieren**

- `tokens.css` setzt alle True-OLED-Dark-Tokens (`#000000` Canvas, `#040507` Sidebar/Panel, `#0B0D12` Surface, `#22D3EE`/`#38BDF8` Accent + subtle Glow) und Light-Mode-Tokens sowie saubere Scrollbars und `.aqua-prose`-Typografie.
- `client.ts` implementiert einen robusten `ReadableStream`-SSE-Parser (für `POST` mit `FormData`/JSON, da natives `EventSource` kein `POST` unterstützt) inkl. `AbortSignal` und `cancelTurn(turnId)`.

- [ ] **Step 5: Vitest & TypeScript-Check ausführen**

Run: `cd frontend && npx vitest run && npx tsc --noEmit`  
Expected: PASS ohne Fehler.

---

### Task 5: Workspace-Shell, Sidebar, TopBar, Welcome-Screen & State-Hook

**Files:**
- Create: `frontend/src/hooks/useTheme.ts`
- Create: `frontend/src/hooks/useAquaWorkspace.ts`
- Create: `frontend/src/components/Sidebar.tsx`
- Create: `frontend/src/components/TopBar.tsx`
- Create: `frontend/src/components/WelcomeView.tsx`

**Interfaces:**
- Consumes: `types/aqua.ts`, `api/client.ts`
- Produces:
  - `useTheme() -> { theme: "dark" | "light"; toggleTheme: () => void }` (persistiert in `localStorage["aqua_theme"]`, Default `"dark"`).
  - `useAquaWorkspace()` als zentraler Workspace-Hook: verwaltet `bootstrap`, `chats`, `activeChat`, `view ("chat" | "gardener")`, `inspectorOpen`, `inspectorTab ("sources" | "save" | "exports")`, `selectedMessageIndex`, `selectedSourcePath`, `streamingState`, `model`, `focus`, `allowAutoInboxWrite`, `syncState`, `backupState`, `gardenerState`, `exportsList` sowie alle Aktions-Handler.

- [ ] **Step 1: `useTheme.ts` und `useAquaWorkspace.ts` implementieren**

- Lädt beim Mount parallel `/api/bootstrap`, `/api/chats` und `/api/exports`; pollt `/api/vault/status` kurz nur solange `sync.status === "running"`.
- Gruppiert Chats clientseitig nach lokalem Datum (`Heute`, `Gestern`, `Letzte 7 Tage`, `Älter`).
- Hält temporäre Chats ausschließlich im React-State (inkl. `memory` Updates aus SSE `done`-Events).

- [ ] **Step 2: `Sidebar.tsx`, `TopBar.tsx` und `WelcomeView.tsx` implementieren**

- `Sidebar.tsx`: Aqua-Droplet-Logo, Dark/Light-Toggle, Collapse-Button, `+ Neuer Chat` + Temporär-Icon, Suchfeld, Nav-Items (`Chats`, `Brain-Gärtner` mit Badge, `Exports` mit Dateizähler), gruppierte Chat-Liste mit `⋯`-Popover (Inline-Umbenennen & Löschen mit Bestätigung), kompakter Vault-Footer (Status-Dot, `↻ Sync`, `⛨ Backup`, `⚙`-Popover mit Auto-Inbox-Toggle & Vault/Mock-Info).
- `TopBar.tsx`: Sidebar-Expand-Button (wenn eingeklappt), Chat-Titel oder `Temporärer Chat · wird nicht gespeichert`-Banner mit *Beenden*-Button, klickbarer Fokus-Chip, rechts `Inspector`-Toggle mit offenem Save-Zähler.
- `WelcomeView.tsx`: Ruhige Begrüßung (*„Hallo Amir, womit starten wir?“*) + 2×2 Quick-Start-Karten, die den Composer befüllen oder direkt starten.

- [ ] **Step 3: TypeScript-Check verifizieren**

Run: `cd frontend && npx tsc --noEmit`  
Expected: PASS.

---

### Task 6: Chat-Stage, Markdown/Code-Rendering, Quellen-/n8n-Footer & Pro-Composer

**Files:**
- Create: `frontend/src/components/MessageItem.tsx`
- Create: `frontend/src/components/ChatStage.tsx`
- Create: `frontend/src/components/Composer.tsx`

**Interfaces:**
- Consumes: `ChatMessage`, `StreamState` aus `types/aqua.ts` & Callbacks aus `useAquaWorkspace`.
- Produces:
  - Vollständige Chat-Darstellung inkl. Live-Streaming, Stopp-Steuerung, Edit/Regenerate, Drag&Drop + `⌘V`-Paste und klickbarem **Quellen- & Aktions-Footer**.

- [ ] **Step 1: `MessageItem.tsx` implementieren**

- **User-Nachricht:** dezente Bubble (`--bg-user-msg`), Anhang-Chips (`📎 datei.pdf`), Hover-Aktionen `Bearbeiten` (Inline-Textarea + *Speichern & neu senden* / *Abbrechen*) und `Kopieren`.
- **Assistant-Nachricht:**
  - Klappbare **Arbeitsschritte-Timeline** (`tool_steps`): während Stream geöffnet mit aktivem Cyan-Indikator, danach kompakt zugeklappt (`✓ N Arbeitsschritte ausgeführt`).
  - Markdown-Rendering via `react-markdown` + `remark-gfm` + Syntax-Highlighting; jeder Code-Block erhält Sprach-Header und eigenen `Kopieren`-Button.
  - Inline-Karten für `downloads` (Direkt-Download) und `pending_saves` (*„Prüfen & Bearbeiten“* → öffnet Inspector auf Tab `Speichern`) sowie grüne `✓ Direkt gespeichert: <path>`-Badges für `saved_notes` und dezentes `Gestoppt`-Badge bei `cancelled: true`.
  - **Quellen- & Aktions-Zusammenfassung im Footer:** rendert klickbare Summary-Pills für Obsidian-Anzahl (`● N Obsidian`), Web-Anzahl (`● M Web`) und n8n-Aktionen (`● K n8n · <Kategorie>`), sobald mindestens 1 Eintrag existiert; Klick setzt `selectedMessageIndex` und öffnet den Inspector auf Tab `Quellen`.
  - Aktionsleiste rechts: `Kopieren` (Markdown) und `Neu generieren` (an der letzten Assistant-Nachricht; mit dezentem Tooltip-Hinweis falls Anhang-Text wiederverwendet wird).

- [ ] **Step 2: `ChatStage.tsx` und `Composer.tsx` implementieren**

- `ChatStage.tsx`: Smart-Auto-Scroll (scrollt nur mit, solange Nutzer nahe am unteren Rand ist), ganzflächige Drag-&-Drop-Zone für erlaubte Dateitypen mit eleganter Cyan-Rahmen-Einblendung.
- `Composer.tsx`: Auto-Grow-Textarea (`Enter` sendet, `Shift+Enter` Umbruch), `onPaste`-Handler für Screenshots/Bilder aus Zwischenablage (`⌘V`), Anhang-Chips mit `✕`, File-Picker (`+ Anhang`), Modell-Dropdown (`✦ <model>`), Fokus-Dropdown, `Inbox-Auto`-Toggle, rechts `↑ Senden` bzw. `■ Stopp` (mit kurzem *„Wird abgebrochen…“*-Zustand bei laufendem Tool).

- [ ] **Step 3: TypeScript-Check verifizieren**

Run: `cd frontend && npx tsc --noEmit`  
Expected: PASS.

---

### Task 7: Rechtes Inspector-Panel (Quellen, Editierbare Saves, Exports) & Brain-Gärtner-Ansicht

**Files:**
- Create: `frontend/src/components/SourcesTab.tsx`
- Create: `frontend/src/components/SaveProposalTab.tsx`
- Create: `frontend/src/components/ExportsTab.tsx`
- Create: `frontend/src/components/InspectorPanel.tsx`
- Create: `frontend/src/components/GardenerView.tsx`
- Create: `frontend/src/App.tsx`, `frontend/src/main.tsx`

**Interfaces:**
- Consumes: `useAquaWorkspace`, `api/client.ts` (`readVaultNote`, `listVaultFolders`, `approveSaveProposal`, `discardSaveProposal`, `saveTemporaryProposal`, `previewExport`, `scanGardener`, `decideGardener`, `buildObsidianUri`).
- Produces: Vollständig verdrahtete 3-Pane-Anwendung in `App.tsx` (inkl. Responsive-Overlay-Drawer für Inspector bei `< 1180px` und schlankem Toast-System für Sync/Backup/Save/Gardener-Feedback).

- [ ] **Step 1: `SourcesTab.tsx`, `SaveProposalTab.tsx`, `ExportsTab.tsx` & `InspectorPanel.tsx` implementieren**

- `SourcesTab.tsx`: gruppiert nach **Obsidian-Quellen**, **Web-Quellen** und **n8n-Aktionen** der gewählten Nachricht. Klick auf Obsidian-Quelle lädt `readVaultNote` (mit Cache pro Pfad + Loading-Skeleton) in die Vorschau-Box und bietet **`↗ In Obsidian öffnen`** via `buildObsidianUri`.
- `SaveProposalTab.tsx`: zeigt offene Speichervorschläge; Zielordner-Dropdown aus `/api/vault/folders` (+ Option für eigenen Unterordner), Dateiname-Input, Markdown-Editor mit `Bearbeiten`/`Vorschau`-Umschalter, Buttons `✓ Ins Vault speichern` (mit Ladezustand & Konflikt-/Fehleranzeige ohne Eingabeverlust) und `✕ Verwerfen`.
- `ExportsTab.tsx`: Suchfeld, Typ-Filter (`Alle`, `DOCX`, `MD`, `TXT`), Liste aller `exports/`-Dateien mit Größe/Datum, Inline-Vorschau (`previewExport`) und 1-Klick-Download.
- `InspectorPanel.tsx`: 3-Tab-Header (`Quellen`, `Speichern`, `Exports` mit Zählern) + Schließen-Button.

- [ ] **Step 2: `GardenerView.tsx`, `App.tsx` und `main.tsx` implementieren**

- `GardenerView.tsx`: Hero-Leiste + `Vault jetzt prüfen`-Button, 3 Kennzahlen-Karten (Offene Vorschläge, Letzter Check, Indexierte Notizen), Karten pro `GardenerQuestion` mit Reason-Pill, `source → target_preview`-Pfadbox, `📦 Archivieren`, `✓ 90 Tage behalten`, `👁 Vorschau im Inspector` (bei Duplikaten mit Umschalter zwischen Quelle & `related_path`) und `↗ In Obsidian öffnen`.
- `App.tsx`: kombiniert `Sidebar`, `TopBar`, `WelcomeView`/`ChatStage`/`GardenerView`, `Composer`, `InspectorPanel` und Toasts.

- [ ] **Step 3: Frontend-Build & TypeScript-Check verifizieren**

Run: `cd frontend && npx tsc --noEmit && npx vitest run && npm run build`  
Expected: Clean TypeScript check, alle Vitest-Tests PASS, `frontend/dist/index.html` erzeugt.

---

### Task 8: Single-Server-Static-Serving, `aqua-start.command`-Umstellung & End-to-End-Verifikation

**Files:**
- Modify: `src/api.py` (Static SPA Serving von `frontend/dist` mit sicherem Fallback, falls noch nicht gebaut)
- Modify: `aqua-start.command`
- Modify: `README.md`
- Modify: `tests/test_api.py` (Test für SPA-Serving & Fallback)

**Interfaces:**
- Consumes: Gebautes `frontend/dist/` aus Task 7.
- Produces: Produktionsfertiger Einzelprozess-Start über `aqua-start.command` auf `http://127.0.0.1:8501`.

- [ ] **Step 1: SPA-Static-Serving-Test in `tests/test_api.py` ergänzen**

Prüft: Wenn `frontend_dist_dir` eine `index.html` und `assets/app.js` enthält, liefert `GET /` `200` + HTML, `GET /assets/app.js` liefert JS, und `/api/does-not-exist` liefert weiterhin echtes JSON-`404` (niemals `index.html`). Fehlt `frontend/dist`, liefert `GET /` eine klare deutschsprachige Build-Anleitung (`503`).

- [ ] **Step 2: Static-Serving in `src/api.py` & Startskript `aqua-start.command` aktualisieren**

- `aqua-start.command`:
  - Führt weiterhin `./.venv/bin/python -m src.backup --if-stale-hours 24` aus.
  - Prüft Port `8501` wie bisher.
  - Startet `nohup "./.venv/bin/uvicorn" src.api:app --host 127.0.0.1 --port 8501 >/tmp/aqua.log 2>&1 &`.
  - Wartet in der Schleife auf `curl -fsS "http://127.0.0.1:8501/api/health"` und öffnet dann `Aqua.app` bzw. `http://127.0.0.1:8501`.
- `README.md`: Ergänzt kurzen Abschnitt zu Aqua V4 (FastAPI + React Frontend-Build `cd frontend && npm run build`, Start via `aqua-start.command` / `uvicorn src.api:app --port 8501`, Streamlit-Fallback `streamlit run src/app.py`).

- [ ] **Step 3: Vollständige Verifikation (Backend, Frontend & Live-Server-Check)**

- Backend: `.venv/bin/pytest -v` (alle Tests grün)
- Bestehende Mock-Checks:
  - `.venv/bin/python src/ingest.py --mock`
  - `.venv/bin/python -m src.exporter --mock`
  - `.venv/bin/python -m src.tools --mock`
  - `.venv/bin/python -m src.chat_storage --mock`
- Frontend: `cd frontend && npx tsc --noEmit && npx vitest run && npm run build`
- Live-Verifikation: Server lokal auf `127.0.0.1:8501` starten (mit `AQUA_SKIP_AUTO_SYNC=1` bzw. Live-Test), UI im Browser prüfen (True OLED `#000000`, Light Mode Toggle, Chat-Streaming, Abbruch, Quellen-Footer, Inspector-Tabs, Export-Bibliothek, Brain-Gärtner) und Screenshots für das abschließende Walkthrough-Dokument festhalten.

---

## Verification Plan

### Automated Tests
```bash
.venv/bin/pytest -v
.venv/bin/python src/ingest.py --mock
.venv/bin/python -m src.exporter --mock
.venv/bin/python -m src.tools --mock
.venv/bin/python -m src.chat_storage --mock
cd frontend && npx tsc --noEmit && npx vitest run && npm run build
```

### Manual Verification (nach Fertigstellung)
1. `./aqua-start.command` ausführen → prüft, dass `Aqua.app` bzw. `http://127.0.0.1:8501` sofort im **True OLED (`#000000`)**-Design öffnet und der Vault-Status im Footer live aktualisiert.
2. Chat-Nachricht mit Screenshot (`⌘V`) oder PDF senden → klappbare Tool-Timeline, Live-Streaming, Stopp-Button testen, am Ende der Nachricht die Quellen-/n8n-Zusammenfassung (`N Obsidian · M Web · K n8n`) anklicken und im Inspector die Notiz-Vorschau + **„In Obsidian öffnen“** testen.
3. Speichervorschlag im Inspector umbenennen, Zielordner wechseln, Markdown bearbeiten und ins Vault speichern → Datei landet im Vault und wird sofort indexiert.
4. `Exports`-Tab durchsuchen, `.docx`-Vorschau öffnen und Datei herunterladen.
5. `Brain-Gärtner`-Ansicht öffnen, Scan ausführen, Duplikat-/Notiz-Vorschau ansehen und Entscheidung testen.
6. Temporären Chat öffnen, Nachricht senden, prüfen dass unter `chats/` keine neue `.json`-Datei entsteht.
7. `./aqua-stop.command` ausführen → Server auf Port `8501` beendet sauber.
