<img width="634" height="483" alt="Bildschirmfoto 2026-11-30 um 19 11 43" src="https://github.com/user-attachments/assets/96e08a26-ceeb-46aa-89b4-96e1e5ba153e" />
<img width="1868" height="2882" alt="mermaid-diagram" src="https://github.com/user-attachments/assets/f0ff3b07-27a3-4099-83cd-97a8603f2657" />
# Aqua – Second Brain AI-Architect

Lokale, browserbasierte Second-Brain-Anwendung auf macOS. Sie kombiniert Gemini,
semantische Obsidian-Suche, Google-Suche und Human-in-the-Loop Write-Back.

## Architektur

```mermaid
flowchart LR
    U[User] --> S[Streamlit App]
    S --> C[Chat Storage]
    S --> T[Tool Layer]
    T --> R[ChromaDB RAG]
    T --> V[Obsidian Vault]
    T --> E[DOCX/Markdown/TXT Export]
    S --> G[Google GenAI]
    G --> W[Google Search]
```

## Features

- Inkrementeller Obsidian-Markdown-Sync mit Metadaten und Smart Chunking
- Lokale Persistenz in ChromaDB mit `gemini-embedding-001`
- Semantische Vault-Suche mit optionalem Ordnerfilter
- Human-in-the-Loop Notiz-Speicherung
- Chat-Historie als lokale JSON-Dateien
- Streamlit-UI mit Fokus-Auswahl und Multimodal-Uploads
- DOCX-, Markdown- und TXT-Export

## Screenshot

![Second Brain UI](docs/screenshots/app.png)
![Obsidian Second Brain Graph](docs/screenshots/Obsidian-Vault.png)

## Installation

Python 3.11+ wird unterstützt.

```bash
python3.13 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
```

Trage in `.env` die lokale Konfiguration ein:

```dotenv
GEMINI_API_KEY=
GEMINI_MODEL="gemini-2.5-flash"
OBSIDIAN_VAULT_PATH="/Pfad/zum/Second Brain"
DEFAULT_SAVE_FOLDER="System_Engineering"
```

## Start

```bash
streamlit run src/app.py
```

Die Anwendung läuft ohne API-Key im lokalen Mock-Modus.

Für macOS können `aqua-start.command` und `aqua-stop.command` als
Doppelklick gestartet oder in der App „Kurzbefehle“ als Aktionen hinterlegt
werden. Beim Start wird die Seite unter `http://127.0.0.1:8501` automatisch
geöffnet; beim Stoppen wird der Server auf Port 8501 beendet.

## Mock-Tests

```bash
.venv/bin/python src/ingest.py --mock
.venv/bin/python -m src.exporter --mock
.venv/bin/python -m src.tools --mock
.venv/bin/python -m src.chat_storage --mock
```

## Datenschutz

`.env`, `.venv`, `chroma_db`, `chats`, `exports` und `sync_state.json`
werden durch `.gitignore` ausgeschlossen. Keine Vault-Inhalte oder API-Keys
dürfen committet werden.
