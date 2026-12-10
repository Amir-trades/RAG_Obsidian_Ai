# Architektur- & Umsetzungsplan V3: Aqua – Gemini-Pro-Level, Token-Sparsamkeit & Designer-Exports

> **Zweck dieses Dokuments:** Direkt ausführbare technische Spezifikation für das V3-Upgrade von **Aqua** (aufbauend auf dem fertigen V2-Stand). Alle Phasen sind so formuliert, dass GitHub Copilot (im Agent-Modus) sie Schritt für Schritt ohne Rückfragen umsetzen und mit `pytest` verifizieren kann.

---

## 1. Ziele von V3 (Auf Basis des V2-Code-Audits)

1. **Weniger Token-Verbrauch & niedrigere API-Kosten:**
   - Lokale Textextraktion für Text-PDFs via `pypdf` (0 API-Tokens statt extra Gemini-Call; Gemini-OCR nur noch als Fallback für reine Scan-PDFs und Bilder).
   - **Dual-Model-Routing:** Günstiges/schnelles **Flash**-Modell (`helper_model`) für Nebenaufgaben (`memory`-Zusammenfassung, `web_search`-Subcall, Bild-/Scan-OCR), während der Hauptchat wahlweise auf **Pro** oder **Flash** läuft.
   - Kompakteres `read_vault_note`-Limit (`8.000` statt `20.000` Zeichen), damit mehrstufige Agent-Schleifen nicht unnötig zehntausende Input-Tokens ansammeln.
2. **Echtes Token-Streaming & Pro-Modell-Auswahl (Gemini-Pro-Gefühl):**
   - Echtes Live-Streaming über `client.models.generate_content_stream(...)` statt nachträglichem Wort-Splitting.
   - Direktes Umschalten zwischen **Flash** (schnell/günstig) und **Pro** (tiefes Reasoning, komplexe Pläne & Bewerbungen) in der Sidebar.
3. **Designer-Qualität für Lebenslauf & Anschreiben (`.docx`):**
   - Hochwertiges, strukturiertes Word-Layout für CV (Header-Banner/Kontaktleiste, saubere Rubriken, 2-spaltige Timeline ohne unschöne Umbrüche) und DIN-5008-nahes Anschreiben.
4. **Code-Hygiene & Ausfallsicherheit:**
   - Atomares Speichern in `src/chat_storage.py` (`.tmp` + `os.replace()` wie in `src/ingest.py`).
   - Entfernen bzw. Bereinigen von überflüssigen V1-Resten (`st.session_state.used_sources` in `src/app.py`).

---

## 2. Ziel-Abhängigkeiten (`requirements.txt`)

Ergänzung in [`requirements.txt`](requirements.txt):
```text
pypdf>=5.0,<7.0
```
*(Alle bestehenden Pakete aus V2 bleiben unverändert.)*

---

## 3. Technische Spezifikation pro Modul

### 3.1 Dual-Model-Konfiguration (`src/config.py`)
Erweitere `Config` abwärtskompatibel um:
- `helper_model: str = "gemini-2.5-flash"` (optional über `GEMINI_HELPER_MODEL` in `.env` konfigurierbar; falls leer, Standard `"gemini-2.5-flash"`).
- `model_options: tuple[str, ...] = ("gemini-2.5-flash", "gemini-2.5-pro")` (optional über `GEMINI_MODEL_OPTIONS` in `.env` als komma-separierte Liste überschreibbar).

### 3.2 Lokale PDF-Extraktion & Token-Spar-Routing (`src/agent.py`, `src/memory.py`, `src/tools.py`)
1. **Lokaler PDF-Reader (`src/agent.py`):**
   - Neue Hilfsfunktion `_extract_pdf_text_locally(data: bytes) -> str`: nutzt `pypdf.PdfReader(io.BytesIO(data))` und extrahiert Text seitenweise (`page.extract_text()`).
   - In `_prepare_uploads()`:
     - Bei `.pdf`: Zuerst `_extract_pdf_text_locally(data)` ausführen.
     - Nur wenn der extrahierte Text leer oder `< 40` Zeichen ist (z. B. reiner Bild-Scan) und `not mock and client is not None`, auf `_extract_binary_upload_text(..., model_name=config.helper_model)` zurückfallen.
     - Für Bilder (`.png`, `.jpg`, `.jpeg`, `.webp`) weiterhin `_extract_binary_upload_text(..., model_name=config.helper_model)`.
2. **Helper-Modell für Nebenaufgaben:**
   - `maybe_compress_memory()` in `src/memory.py` nutzt `config.helper_model` statt `config.gemini_model`.
   - `web_search()` in `src/tools.py` nutzt standardmäßig `config.helper_model` (sofern kein explizites Modell übergeben wurde).
3. **Kompakteres Notiz-Lesen (`src/tools.py`):**
   - `read_vault_note(..., max_chars: int = 8_000)`: Standardlimit auf `8_000` Zeichen senken und bei Kürzung `truncated: True` + Hinweis `total_chars` zurückgeben.

### 3.3 Echtes Token-Streaming (`src/agent.py` & `src/app.py`)
1. **`src/agent.py`:**
   - `run_agent_turn(...)` behält seine bestehende Signatur und Rückgabe (`AgentTurnResult`) für alle bestehenden Tests bei.
   - Optionaler Callback `on_text_chunk: Callable[[str], None] | None = None` (oder `stream_agent_turn(...)`):
     - Tool-Entscheidungsrunden laufen wie bisher synchron mit `on_status(...)`.
     - Sobald die finale Antwort generiert wird (bzw. im Synthese-Schritt ohne Tools): Wenn `on_text_chunk` übergeben wurde und `client.models.generate_content_stream` verfügbar ist, wird `generate_content_stream` genutzt und jeder nicht-leere `chunk.text` sofort an `on_text_chunk` gemeldet (mit sauberem Fallback auf `generate_content`, falls ein Mock-Client kein `generate_content_stream` implementiert).
2. **`src/app.py`:**
   - Beim User-Turn im Hauptbereich wird während der Antwort ein Live-Placeholder (`st.empty()`) mit den eintreffenden Chunks aktualisiert, sodass der Text wirklich **Token für Token** erscheint statt erst nach Abschluss der gesamten Generierung.
   - In der Sidebar-Modellauswahl stehen `config.gemini_model`, `config.model_options` (inkl. `gemini-2.5-flash` und `gemini-2.5-pro`) dedupliziert zur Auswahl.

### 3.4 Designer-DOCX für Lebenslauf & Anschreiben (`src/exporter.py`)
- Behalte `markdown_to_docx(markdown_text, filename, doc_style="standard", export_dir=None)` und alle bestehenden Signaturen/Tests (`tests/test_exporter.py`) zu 100 % abwärtskompatibel bei.
- Verbessere die visuelle Gestaltung für `cv` und `cover_letter`:
  - **`cv`:**
    - Erkennt direkt unter `# Name` folgende Kontaktzeilen (z. B. Zeilen mit `|`, `@`, Telefon oder Adresse vor dem ersten `##`) und formatiert sie als kompakte, zentrierte bzw. farblich abgesetzte Subheader-Zeile mit Trennabstand.
    - `##`-Sektionen als markante Kapiteltitel mit Großbuchstaben-Optik oder Navy-Akzent und sauberer Trennlinie; `keep_with_next=True` auch auf Tabellenzellen/Listenköpfen, damit keine Station zwischen zwei Seiten zerrissen wird.
    - Sauberer Footer mit Seitenzahl optional nur bei Mehrseitigkeit, einheitliche Abstände.
  - **`cover_letter`:**
    - Erkennt einen einleitenden Absenderblock vor dem Empfänger bzw. vor dem Datum und setzt ihn kompakt (geringerer `space_after`, leicht dezenteres Dunkelgrau `#4A5568`), sodass Absender, Empfänger, rechtsbündiges Datum, markanter Betreff, Brieftext und Signatur auf **1 Seite** harmonisch sitzen.

### 3.5 Code-Hygiene & Atomare Chat-Persistenz (`src/chat_storage.py`, `src/app.py`)
- **`src/chat_storage.py`:** `save_chat()` nutzt atomares Schreiben (`.tmp` + `os.replace()`), damit ein Abbruch während des Speicherns niemals eine leere/kaputte JSON-Datei hinterlässt.
- **`src/app.py`:** Entfernt ungenutzten `st.session_state.used_sources` V1-Rest (Quellen hängen sauber an jeder einzelnen Nachricht).

---

## 4. Phasenplan zur schrittweisen Umsetzung (für GitHub Copilot)

> **Arbeitsanweisung für den Coding-Agenten:** Arbeite strikt von Phase 0 bis Phase 4 in dieser Reihenfolge. Führe nach jeder Phase die genannten Tests aus und behebe Fehler sofort, bevor du weitergehst.

### Phase 0: V2-Backup & Isolierter V3-Branch
- **Ziel:** Aktuellen funktionierenden V2-Stand unverändert einfrieren, bevor V3 beginnt.
- **Schritte:**
  - [ ] Prüfe `git status`. Stage und committe alle sauberen V2-Dateien auf `feat/v2` (NIEMALS `.env`, `chats/`, `chroma_db/`, `exports/`, `sync_state.json`, `.venv/` oder `.cache/` stagen!).
  - [ ] Erstelle Branch `v2-stable` und Tag `v2.0` (`git branch v2-stable`, `git tag v2.0`).
  - [ ] Wechsle auf den neuen Entwicklungs-Branch: `git checkout -b feat/v3`.
- **Verifikation:** `git branch -a` zeigt `v1-stable`, `v2-stable` und `* feat/v3`.

---

### Phase 1: Lokale PDF-Extraktion (`pypdf`), Helper-Model-Routing & Token-Sparsamkeit
- **Dateien:** `requirements.txt`, `src/config.py`, `src/memory.py`, `src/tools.py`, `src/agent.py`, `tests/test_agent_loop.py`, `tests/test_memory.py`, `tests/test_tools_and_inbox.py`
- **Schritte:**
  - [ ] `pypdf>=5.0,<7.0` in `requirements.txt` ergänzen und in `.venv` installieren.
  - [ ] `src/config.py`: `helper_model` (`GEMINI_HELPER_MODEL`, Default `"gemini-2.5-flash"`) und `model_options` (`GEMINI_MODEL_OPTIONS`, Default `("gemini-2.5-flash", "gemini-2.5-pro")`) abwärtskompatibel ergänzen.
  - [ ] `src/agent.py`: `_extract_pdf_text_locally()` mit `pypdf` implementieren; in `_prepare_uploads()` zuerst lokal extrahieren und nur bei leerem/zu kurzem Scan (`< 40` Zeichen) oder Bildern auf `_extract_binary_upload_text(..., model_name=config.helper_model)` zurückfallen.
  - [ ] `src/memory.py` & `src/tools.py`: `maybe_compress_memory()` und `web_search()` nutzen `config.helper_model`; `read_vault_note()` Standard-`max_chars` auf `8_000` setzen (inkl. `total_chars`-Feld).
  - [ ] Tests ergänzen: Text-PDF wird ohne Gemini-Extraktions-Call ausgelesen; Scan-PDF fällt auf Gemini-OCR zurück; `read_vault_note` respektiert `8_000`-Limit.
- **Verifikation:** `.venv/bin/pytest -v` komplett grün.

---

### Phase 2: Echtes Token-Streaming & Pro-Modell-Auswahl in der UI
- **Dateien:** `src/agent.py`, `src/app.py`, `tests/test_agent_loop.py`
- **Schritte:**
  - [ ] `src/agent.py`: `on_text_chunk: Callable[[str], None] | None = None` in `run_agent_turn()` unterstützen; bei vorhandenem `generate_content_stream` im finalen Text-Synthese-Schritt live streamen (mit sauberem Non-Streaming-Fallback für Mock-/Test-Clients).
  - [ ] `src/app.py`: Live-Text-Placeholder im Assistant-Chat während der Generierung nutzen; `model_options` in der Sidebar um `config.model_options` (inkl. `gemini-2.5-flash` & `gemini-2.5-pro`) erweitern; ungenutzten `used_sources`-State entfernen.
  - [ ] Test in `tests/test_agent_loop.py` ergänzen, der Live-Chunk-Streaming über einen Fake-Stream-Client prüft.
- **Verifikation:** `.venv/bin/pytest -v` komplett grün.

---

### Phase 3: Designer-Upgrade für Lebenslauf & Anschreiben (`.docx`)
- **Dateien:** `src/exporter.py`, `tests/test_exporter.py`
- **Schritte:**
  - [ ] `src/exporter.py`:
    - Im `cv`-Stil Kontaktzeile(n) direkt unter `# Name` sauber als kompakte Kontaktleiste formatieren; `keep_with_next` für Rubriken und Eintrags-Köpfe sauber setzen.
    - Im `cover_letter`-Stil einleitenden Absenderblock vor Empfänger/Datum kompakt absetzen (`space_after = Pt(2)`), sodass Anschreiben sauber auf 1 Seite passen.
  - [ ] Alle 5 bestehenden Tests in `tests/test_exporter.py` grün halten und neue Tests für `cv`-Kontaktleiste & `cover_letter`-Absenderblock ergänzen.
- **Verifikation:** `.venv/bin/pytest -v` und `.venv/bin/python -m src.exporter --mock` grün.

---

### Phase 4: Atomare Chat-Persistenz & Gesamtverifikation
- **Dateien:** `src/chat_storage.py`, `tests/test_chat_storage.py`
- **Schritte:**
  - [ ] `save_chat()` in `src/chat_storage.py` atomar über `.tmp`-Datei + `os.replace()` schreiben (analog zu `ingest._atomic_write_json`).
  - [ ] Test ergänzen, der prüft, dass keine `.tmp`-Reste im `chats/`-Ordner zurückbleiben.
  - [ ] Gesamte Test-Suite (`.venv/bin/pytest -v`) und alle `--mock`-CLIs ausführen; `streamlit run src/app.py` im kurzen Headless-Check prüfen.
- **Verifikation:** Alle Tests und `--mock`-Checks grün; `v2-stable` unverändert als Fallback vorhanden.

---

## 5. Guardrails für die Umsetzung

1. **Keine Code-Änderungen an `v1-stable` oder `v2-stable`:** Alle Arbeiten laufen ausschließlich auf `feat/v3`.
2. **Kein Over-Engineering:** Kein LangChain, kein LlamaIndex, kein separates React-Backend.
3. **Datenschutz:** `.env`, `chats/`, `chroma_db/`, `exports/`, `sync_state.json`, `.cache/` bleiben in `.gitignore`.
4. **Kompatibilität:** `aqua-start.command`, `aqua-stop.command`, bestehende V1/V2-Chats in `chats/*.json` und bestehende `.env`-Dateien müssen weiterhin ohne Anpassung funktionieren.
