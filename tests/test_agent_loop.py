from pathlib import Path
from types import SimpleNamespace

from src import ingest
from src.agent import (
    TurnToolContext,
    _dispatch_tool,
    _extract_pdf_text_locally,
    _prepare_uploads,
    run_agent_turn,
)
from src.config import Config
from src.retrieval import keyword_search
from src import tools
import pypdf


def _function_call(name: str, arguments: dict[str, object]) -> object:
    call = SimpleNamespace(name=name, args=arguments)
    part = SimpleNamespace(function_call=call, text=None)
    return SimpleNamespace(
        text=None,
        candidates=[SimpleNamespace(content=SimpleNamespace(parts=[part]))],
    )


def test_n8n_dispatch_uses_safe_mock_response(
    tmp_path: Path,
    monkeypatch,
) -> None:
    config = Config(
        gemini_api_key="",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=tmp_path,
        default_save_folder="Inbox",
        export_dir=tmp_path / "exports",
    )

    def unexpected_live_call(_instruction: str) -> str:
        raise AssertionError(
            f"Mock mode must not call the n8n webhook: {_instruction}"
        )

    monkeypatch.setattr(tools, "execute_n8n_action", unexpected_live_call)

    result = _dispatch_tool(
        "execute_n8n_action",
        {"instruction": "Sende eine E-Mail."},
        "Sende eine E-Mail.",
        config,
        False,
        TurnToolContext(),
        True,
        {},
    )

    assert result == {"output": "Mock-n8n-Aktion: keine Live-Anfrage ausgeführt."}


def test_n8n_dispatch_passes_configured_webhook_settings(
    tmp_path: Path,
    monkeypatch,
) -> None:
    config = Config(
        gemini_api_key="",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=tmp_path,
        default_save_folder="Inbox",
        n8n_webhook_url="https://n8n.example.test/webhook",
        n8n_webhook_secret="test-secret",
    )
    calls: list[dict[str, str]] = []

    def fake_action(
        instruction: str,
        *,
        webhook_url: str | None = None,
        webhook_secret: str | None = None,
    ) -> str:
        calls.append(
            {
                "instruction": instruction,
                "webhook_url": webhook_url or "",
                "webhook_secret": webhook_secret or "",
            }
        )
        return "Erledigt"

    monkeypatch.setattr(tools, "execute_n8n_action", fake_action)

    result = _dispatch_tool(
        "execute_n8n_action",
        {"instruction": "Sende eine E-Mail."},
        "Sende eine E-Mail.",
        config,
        False,
        TurnToolContext(),
        False,
        {},
    )

    assert result == {"output": "Erledigt"}
    assert calls == [
        {
            "instruction": "Sende eine E-Mail.",
            "webhook_url": "https://n8n.example.test/webhook",
            "webhook_secret": "test-secret",
        }
    ]


class FakeModels:
    def __init__(self) -> None:
        self.responses = [
            _function_call("search_vault", {"query": "RAG architecture"}),
            _function_call(
                "write_vault_note",
                {
                    "content": "# Architecture\n\nRAG design notes.",
                    "filename": "Architecture",
                    "target_folder": "Inbox",
                    "auto_save": True,
                },
            ),
            SimpleNamespace(text="Die Notiz wurde in der Inbox gespeichert.", candidates=[]),
        ]
        self.calls: list[list[object]] = []

    def generate_content(self, *, model: str, contents: list[object], config: object) -> object:
        self.calls.append(list(contents))
        return self.responses.pop(0)


class FakeClient:
    def __init__(self) -> None:
        self.models = FakeModels()


def test_agent_keeps_tool_history_and_honors_explicit_write_intent(
    tmp_path: Path,
    monkeypatch,
) -> None:
    vault = tmp_path / "vault"
    vault.mkdir()
    corpus = tmp_path / "bm25_corpus.json"
    sync_state = tmp_path / "sync_state.json"
    monkeypatch.setattr(ingest, "BM25_CORPUS_PATH", corpus)
    monkeypatch.setattr(ingest, "SYNC_STATE_PATH", sync_state)
    (vault / "Inbox").mkdir()
    (vault / "Inbox" / "existing-one.md").write_text("Notes about projects.", encoding="utf-8")
    (vault / "Inbox" / "existing-two.md").write_text("General ideas.", encoding="utf-8")
    ingest.sync_vault(vault_path=vault, mock=True)
    client = FakeClient()
    config = Config(
        gemini_api_key="",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=vault,
        default_save_folder="System_Engineering",
        auto_save_folders=("Inbox",),
        export_dir=tmp_path / "exports",
    )
    statuses: list[str] = []
    chat: dict[str, object] = {
        "messages": [],
        "memory": {
            "summary": "",
            "pinned_facts": [],
            "summarized_until_index": 0,
            "active_artifacts": [],
        },
    }

    result = run_agent_turn(
        prompt="Durchsuche mein Vault und speichere das in meiner Inbox.",
        chat=chat,
        focus="Allrounder",
        model_name="gemini-2.5-flash",
        uploads=[],
        config=config,
        allow_auto_inbox_write=True,
        on_status=statuses.append,
        mock=True,
        client=client,
    )

    saved_file = vault / "Inbox" / "Architecture.md"
    assert saved_file.is_file()
    assert result.reply_text == "Die Notiz wurde in der Inbox gespeichert."
    assert result.saved_notes == [
        {"filename": "Architecture.md", "path": "Inbox/Architecture.md"}
    ]
    assert result.pending_saves == []
    assert result.obsidian_sources
    assert "text" not in result.obsidian_sources[0]
    assert len(client.models.calls) == 3
    assert len(client.models.calls[1]) > len(client.models.calls[0])
    assert any("Schreibe in die Inbox" in status for status in statuses)
    assert any(
        match.path == "Inbox/Architecture.md"
        for match in keyword_search(
            "RAG design",
            folder_filter=["Inbox"],
            corpus_path=corpus,
        )
    )


def test_agent_does_not_auto_save_without_explicit_user_write_request(
    tmp_path: Path,
    monkeypatch,
) -> None:
    vault = tmp_path / "vault"
    vault.mkdir()
    monkeypatch.setattr(ingest, "BM25_CORPUS_PATH", tmp_path / "corpus.json")
    monkeypatch.setattr(ingest, "SYNC_STATE_PATH", tmp_path / "sync.json")
    client = FakeClient()
    config = Config(
        gemini_api_key="",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=vault,
        default_save_folder="System_Engineering",
        auto_save_folders=("Inbox",),
        export_dir=tmp_path / "exports",
    )

    result = run_agent_turn(
        prompt="Kannst du mir vorschlagen, was ich speichern soll?",
        chat={"messages": [], "memory": {"summarized_until_index": 0}},
        focus="Allrounder",
        model_name="gemini-2.5-flash",
        uploads=[],
        config=config,
        allow_auto_inbox_write=True,
        mock=True,
        client=client,
    )

    assert not list(vault.rglob("*.md"))
    assert result.pending_saves


def test_agent_synthesizes_answer_instead_of_aborting_at_iteration_limit(
    tmp_path: Path,
    monkeypatch,
) -> None:
    vault = tmp_path / "vault"
    vault.mkdir()
    monkeypatch.setattr(ingest, "BM25_CORPUS_PATH", tmp_path / "corpus.json")
    monkeypatch.setattr(ingest, "SYNC_STATE_PATH", tmp_path / "sync.json")
    (vault / "Inbox").mkdir()
    (vault / "Inbox" / "ideas.md").write_text("Vergessene Projektidee.", encoding="utf-8")
    ingest.sync_vault(vault_path=vault, mock=True)

    class LoopModels:
        def __init__(self) -> None:
            self.calls = 0

        def generate_content(self, *, model: str, contents: list[object], config: object) -> object:
            self.calls += 1
            if getattr(config, "tools", None):
                return _function_call("search_vault", {"query": "vergessen"})
            return SimpleNamespace(
                text="Hier ist die Zusammenfassung deiner gefundenen Notizen.",
                candidates=[],
            )

    client = SimpleNamespace(models=LoopModels())
    config = Config(
        gemini_api_key="",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=vault,
        default_save_folder="System_Engineering",
        auto_save_folders=("Inbox",),
        export_dir=tmp_path / "exports",
    )

    result = run_agent_turn(
        prompt="Was sind Infos im Vault, die ich vergessen habe?",
        chat={"messages": [], "memory": {"summarized_until_index": 0}},
        focus="Allrounder",
        model_name="gemini-2.5-flash",
        uploads=[],
        config=config,
        mock=True,
        client=client,
    )

    assert "Zusammenfassung" in result.reply_text
    assert "maximale Anzahl an Schritten" not in result.reply_text
    assert client.models.calls == 9


def test_pdf_upload_extracts_text_into_attachments_context(tmp_path: Path) -> None:
    class PdfModels:
        def generate_content(self, *, model: str, contents: list[object], config: object = None) -> object:
            if config is None:
                return SimpleNamespace(text="Name: Max Mustermann\nAdresse: Musterweg 12, 12345 Musterstadt")
            return SimpleNamespace(text="PDF gelesen.", candidates=[])

    upload = SimpleNamespace(
        name="cv.pdf",
        type="application/pdf",
        getvalue=lambda: b"%PDF-1.4 fake",
    )
    config = Config(
        gemini_api_key="test-key",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=tmp_path,
        default_save_folder="Inbox",
        export_dir=tmp_path / "exports",
    )

    result = run_agent_turn(
        prompt="Hier ist mein Lebenslauf.",
        chat={"messages": [], "memory": {"summarized_until_index": 0}},
        focus="Allrounder",
        model_name="gemini-2.5-flash",
        uploads=[upload],
        config=config,
        mock=False,
        client=SimpleNamespace(models=PdfModels()),
    )

    assert "Musterweg 12, 12345 Musterstadt" in result.attachments_context
    assert "kein Textauszug verfügbar" not in result.attachments_context


def test_pdf_text_is_extracted_locally_without_gemini_call(
    monkeypatch,
) -> None:
    monkeypatch.setattr(
        pypdf,
        "PdfReader",
        lambda _stream: SimpleNamespace(
            pages=[
                SimpleNamespace(extract_text=lambda: "Lokaler Textauszug " * 3),
                SimpleNamespace(extract_text=lambda: "Weitere PDF-Seite"),
            ]
        ),
    )
    upload = SimpleNamespace(
        name="text.pdf",
        type="application/pdf",
        getvalue=lambda: b"%PDF-1.4 local-text",
    )

    assert "Lokaler Textauszug" in _extract_pdf_text_locally(upload.getvalue())

    def unexpected_gemini_call(*_args: object) -> str:
        raise AssertionError("Text-PDFs must not use Gemini extraction.")

    monkeypatch.setattr("src.agent._extract_binary_upload_text", unexpected_gemini_call)
    _, extracted_texts = _prepare_uploads(
        [upload],
        client=object(),
        model_name="helper-model",
    )

    assert "Lokaler Textauszug" in extracted_texts[0]


def test_scan_pdf_uses_helper_model_for_ocr(monkeypatch) -> None:
    upload = SimpleNamespace(
        name="scan.pdf",
        type="application/pdf",
        getvalue=lambda: b"%PDF-1.4 scan",
    )
    monkeypatch.setattr("src.agent._extract_pdf_text_locally", lambda _data: "")
    calls: list[tuple[str, str]] = []

    def fake_extract(
        _client: object,
        model_name: str,
        filename: str,
        _file_part: object,
    ) -> str:
        calls.append((model_name, filename))
        return "OCR-Ergebnis für den Scan."

    monkeypatch.setattr("src.agent._extract_binary_upload_text", fake_extract)
    _, extracted_texts = _prepare_uploads(
        [upload],
        client=object(),
        model_name="gemini-helper",
    )

    assert calls == [("gemini-helper", "scan.pdf")]
    assert "OCR-Ergebnis für den Scan." in extracted_texts[0]


def test_agent_streams_final_response_chunks(tmp_path: Path) -> None:
    chunks: list[str] = []

    class StreamModels:
        def generate_content(
            self,
            *,
            model: str,
            contents: list[object],
            config: object,
        ) -> object:
            return SimpleNamespace(text="Non-streaming decision", candidates=[])

        def generate_content_stream(
            self,
            *,
            model: str,
            contents: list[object],
            config: object,
        ):
            yield SimpleNamespace(text="Antwort ")
            yield SimpleNamespace(text="in Chunks.")

    config = Config(
        gemini_api_key="",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=tmp_path,
        default_save_folder="Inbox",
    )

    result = run_agent_turn(
        prompt="Erkläre das.",
        chat={"messages": [], "memory": {"summarized_until_index": 0}},
        focus="Allrounder",
        model_name="gemini-2.5-flash",
        uploads=[],
        config=config,
        client=SimpleNamespace(models=StreamModels()),
        on_text_chunk=chunks.append,
    )

    assert chunks == ["Antwort ", "in Chunks."]
    assert result.reply_text == "Antwort in Chunks."


def test_agent_falls_back_when_streaming_is_unavailable(tmp_path: Path) -> None:
    chunks: list[str] = []

    class NonStreamingModels:
        def generate_content(
            self,
            *,
            model: str,
            contents: list[object],
            config: object,
        ) -> object:
            return SimpleNamespace(text="Fallback-Antwort.", candidates=[])

    config = Config(
        gemini_api_key="",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=tmp_path,
        default_save_folder="Inbox",
    )

    result = run_agent_turn(
        prompt="Erkläre das.",
        chat={"messages": [], "memory": {"summarized_until_index": 0}},
        focus="Allrounder",
        model_name="gemini-2.5-flash",
        uploads=[],
        config=config,
        client=SimpleNamespace(models=NonStreamingModels()),
        on_text_chunk=chunks.append,
    )

    assert chunks == ["Fallback-Antwort."]
    assert result.reply_text == "Fallback-Antwort."


def test_agent_records_n8n_actions_and_tool_steps(
    tmp_path: Path,
    monkeypatch,
) -> None:
    monkeypatch.setattr(
        tools,
        "execute_n8n_action",
        lambda instruction, **_kwargs: "Donnerstag 15-17 Uhr frei",
    )

    class N8nModels:
        def __init__(self) -> None:
            self.calls = 0

        def generate_content(
            self,
            *,
            model: str,
            contents: list[object],
            config: object,
        ) -> object:
            self.calls += 1
            if self.calls == 1:
                return _function_call(
                    "execute_n8n_action",
                    {"instruction": "Prüfe meinen Google Kalender diese Woche."},
                )
            return SimpleNamespace(text="Du hast Donnerstag Zeit.", candidates=[])

    config = Config(
        gemini_api_key="test-key",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=tmp_path,
        default_save_folder="Inbox",
        n8n_webhook_url="https://n8n.example.test/webhook",
    )

    result = run_agent_turn(
        prompt="Wann habe ich Zeit?",
        chat={"messages": [], "memory": {"summarized_until_index": 0}},
        focus="Allrounder",
        model_name="gemini-2.5-flash",
        uploads=[],
        config=config,
        client=SimpleNamespace(models=N8nModels()),
    )

    assert len(result.n8n_actions) == 1
    assert result.n8n_actions[0]["category"] == "Kalender"
    assert result.n8n_actions[0]["status"] == "ok"
    assert "Donnerstag 15-17 Uhr frei" in result.n8n_actions[0]["output_preview"]
    assert "Führe Google-/n8n-Aktion aus…" in result.tool_steps
    assert result.cancelled is False


def test_agent_cancel_event_stops_streaming_and_preserves_partial_text_and_tools(
    tmp_path: Path,
    monkeypatch,
) -> None:
    import threading

    monkeypatch.setattr(
        tools,
        "execute_n8n_action",
        lambda instruction, **_kwargs: "Termin eingetragen",
    )
    cancel_event = threading.Event()
    chunks: list[str] = []

    class CancelStreamModels:
        def __init__(self) -> None:
            self.calls = 0

        def generate_content(
            self,
            *,
            model: str,
            contents: list[object],
            config: object,
        ) -> object:
            self.calls += 1
            if self.calls == 1:
                return _function_call(
                    "execute_n8n_action",
                    {"instruction": "Trage Termin morgen um 10 Uhr in den Kalender ein."},
                )
            return SimpleNamespace(text="", candidates=[])

        def generate_content_stream(
            self,
            *,
            model: str,
            contents: list[object],
            config: object,
        ):
            yield SimpleNamespace(text="Teil 1 ")
            yield SimpleNamespace(text="Teil 2 ")
            yield SimpleNamespace(text="Teil 3")

    def on_chunk(chunk: str) -> None:
        chunks.append(chunk)
        cancel_event.set()

    config = Config(
        gemini_api_key="test-key",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=tmp_path,
        default_save_folder="Inbox",
        n8n_webhook_url="https://n8n.example.test/webhook",
    )

    result = run_agent_turn(
        prompt="Trage meinen Termin ein.",
        chat={"messages": [], "memory": {"summarized_until_index": 0}},
        focus="Allrounder",
        model_name="gemini-2.5-flash",
        uploads=[],
        config=config,
        client=SimpleNamespace(models=CancelStreamModels()),
        on_text_chunk=on_chunk,
        cancel_event=cancel_event,
    )

    assert result.cancelled is True
    assert chunks == ["Teil 1 "]
    assert result.reply_text == "Teil 1"
    assert len(result.n8n_actions) == 1
    assert result.n8n_actions[0]["category"] == "Kalender"


def test_agent_extra_attachment_context_passes_text_for_regenerate(
    tmp_path: Path,
) -> None:
    captured_contents: list[object] = []

    class CaptureModels:
        def generate_content(
            self,
            *,
            model: str,
            contents: list[object],
            config: object,
        ) -> object:
            captured_contents.extend(contents)
            return SimpleNamespace(text="Neu generiert.", candidates=[])

    config = Config(
        gemini_api_key="test-key",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=tmp_path,
        default_save_folder="Inbox",
    )

    result = run_agent_turn(
        prompt="Fasse den Anhang zusammen.",
        chat={"messages": [], "memory": {"summarized_until_index": 0}},
        focus="Allrounder",
        model_name="gemini-2.5-flash",
        uploads=[],
        config=config,
        client=SimpleNamespace(models=CaptureModels()),
        extra_attachment_context="[CV.pdf]\n3 Jahre Python & RAG Erfahrung",
    )

    assert result.reply_text == "Neu generiert."
    assert len(captured_contents) == 1
    combined_parts = " ".join(
        str(getattr(part, "text", "") or "")
        for part in getattr(captured_contents[0], "parts", [])
    )
    assert "Fasse den Anhang zusammen." in combined_parts
    assert "3 Jahre Python & RAG Erfahrung" in combined_parts
