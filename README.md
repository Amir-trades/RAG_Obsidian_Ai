# Aqua – Second Brain AI-Architect

Lokale, browserbasierte Second-Brain-Anwendung auf macOS. Sie kombiniert Gemini,
semantische Obsidian-Suche, Google-Suche und Human-in-the-Loop Write-Back.

## Architektur

```mermaid
flowchart LR
    U[User] --> UI[Streamlit UI]
    UI --> A[Aqua Agent]
    UI --> CS[Chat-Verwaltung]
    CS --> JSON[Lokale JSON-Chats]
    A --> ROUTER[Modell-Routing]
    ROUTER --> MAIN[Flash oder Pro: Hauptchat]
    ROUTER --> HELPER[Helper-Modell: Memory, Suche, OCR]
    A --> STREAM[Live-Token-Streaming]
    A --> TOOLS[Tool Layer]
    TOOLS --> SPARSE[BM25-Suche]
    TOOLS --> DENSE[ChromaDB-Vektorsuche]
    SPARSE --> FUSION[Hybrid-RRF + FlashRank]
    DENSE --> FUSION
    FUSION --> VAULT[Obsidian Vault]
    TOOLS --> MEMORY[3-stufiges Memory]
    TOOLS --> N8N[n8n Webhook mit optionalem Secret]
    N8N --> GOOGLE[Google Kalender, Tasks, Gmail-Entwürfe]
    TOOLS --> DOCX[Professionelle DOCX-Exporte]
    HELPER --> PDF[pypdf lokal, Gemini-OCR als Fallback]
```

## Features

- Inkrementeller Obsidian-Markdown-Sync mit Metadaten und Smart Chunking
- Hybride Vault-Suche: BM25-Keywords und ChromaDB-Vektorsuche, kombiniert
  durch Reciprocal Rank Fusion und optionales FlashRank-Reranking
- 3-stufiges Chat-Memory mit Rolling Summary, wichtigen Fakten/Artefakten
  und aktuellen Nachrichten
- Lokale PDF-Textextraktion mit `pypdf`; Gemini-OCR nur als Fallback für Scans
  und weiterhin für Bilder
- Live-Token-Streaming für Antworten sowie auswählbare Flash-/Pro-Hauptmodelle
  direkt über das Modell-Popover am Chat-Input oder in der Sidebar
- Dual-Model-Routing: `GEMINI_HELPER_MODEL` für Nebenaufgaben und
  `GEMINI_MODEL_OPTIONS` für die Modellauswahl
- Abgesicherte, konfigurierbare n8n-Webhook-Integration für Google Kalender
  (persönliche Termine & Uni-Stundenplan), Google Tasks und Gmail (Lesen sowie
  Entwürfe); optional geschützt mit `N8N_WEBHOOK_SECRET`
- Aktuelles lokales Datum und Uhrzeit im Systemkontext für zeitbezogene Anfragen
  und Aktionen
- Professionelle `.docx`-Exporte für Lebensläufe und Anschreiben sowie
  Markdown- und TXT-Export
- Chat-Verwaltung mit Verlauf, Umbenennen, Löschen und nicht gespeicherten
  temporären Chats
- Human-in-the-Loop-Notizspeicherung und multimodale Uploads

## Screenshot

<img width="1347" height="799" alt="Bildschirmfoto 2026-12-16 um 14 54 17" src="https://github.com/user-attachments/assets/af6d4f18-039d-46d7-8e92-ed4c42206289" />


<img width="1114" height="740" alt="Obsidian-Vault" src="https://github.com/user-attachments/assets/83a97b5c-1a83-4066-b899-9ccad7cdacd2" />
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

# Optional: separates Modell für Nebenaufgaben und Modelle in der Sidebar
GEMINI_HELPER_MODEL="gemini-2.5-flash"
GEMINI_MODEL_OPTIONS="gemini-2.5-flash,gemini-2.5-pro"

# Optional: n8n Webhook; leer lassen, bis die eigene Integration konfiguriert ist
N8N_WEBHOOK_URL=
N8N_WEBHOOK_SECRET=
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

## Tests & Mock-Checks

```bash
.venv/bin/pytest
.venv/bin/python src/ingest.py --mock
.venv/bin/python -m src.exporter --mock
.venv/bin/python -m src.tools --mock
.venv/bin/python -m src.chat_storage --mock
```

## Datenschutz

`.env`, `.venv`, `chroma_db`, `chats`, `exports` und `sync_state.json`
werden durch `.gitignore` ausgeschlossen. Keine Vault-Inhalte oder API-Keys
dürfen committet werden.
