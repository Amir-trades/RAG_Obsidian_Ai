from pathlib import Path
from types import SimpleNamespace

import pytest
from google import genai

from src import ingest, retrieval, tools
from src.config import Config


def _config(vault: Path) -> Config:
    return Config(
        gemini_api_key="",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=vault,
        default_save_folder="System_Engineering",
        auto_save_folders=("Inbox",),
        inbox_folder="Inbox",
        export_dir=vault.parent / "exports",
        enable_reranker=False,
    )


def test_write_proposal_requires_approval_and_never_writes_early(
    tmp_path: Path,
) -> None:
    vault = tmp_path / "vault"
    vault.mkdir()

    result = tools.write_vault_note(
        "# Idea",
        "idea",
        config=_config(vault),
        vault_path=vault,
        auto_save=False,
        mock=True,
    )

    assert result["status"] == "pending_confirmation"
    assert result["proposal"]["filename"] == "idea.md"
    assert not list(vault.rglob("*.md"))


def test_auto_save_creates_collision_safe_file_and_reindexes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    vault = tmp_path / "vault"
    inbox = vault / "Inbox"
    inbox.mkdir(parents=True)
    (inbox / "idea.md").write_text("Existing note.", encoding="utf-8")
    corpus = tmp_path / "bm25_corpus.json"
    state = tmp_path / "sync_state.json"
    monkeypatch.setattr(ingest, "BM25_CORPUS_PATH", corpus)
    monkeypatch.setattr(ingest, "SYNC_STATE_PATH", state)
    for path, content in (
        (inbox / "one.md", "General inbox note."),
        (inbox / "two.md", "Another inbox note."),
        (vault / "Projects" / "project.md", "Project context."),
    ):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
    ingest.sync_vault(vault_path=vault, mock=True)

    result = tools.write_vault_note(
        "# MOD-104\n\nIdentifier belongs to this project.",
        "idea",
        target_folder="Inbox",
        auto_save=True,
        allow_auto_save=True,
        config=_config(vault),
        vault_path=vault,
        mock=True,
    )

    saved_file = Path(result["path"])
    assert result["status"] == "saved"
    assert saved_file.name == "idea_2.md"
    assert state.is_file()
    matches = retrieval.keyword_search(
        "MOD-104",
        folder_filter=["Inbox"],
        corpus_path=corpus,
    )
    assert any(match.path == "Inbox/idea_2.md" for match in matches)


def test_write_rejects_traversal_and_auto_save_outside_allowed_folder(
    tmp_path: Path,
) -> None:
    vault = tmp_path / "vault"
    vault.mkdir()
    with pytest.raises(ValueError, match="Relative Pfadsegmente"):
        tools.write_vault_note(
            "Unsafe",
            "unsafe",
            target_folder="../outside",
            auto_save=True,
            allow_auto_save=True,
            config=_config(vault),
            vault_path=vault,
            mock=True,
        )

    result = tools.write_vault_note(
        "Needs confirmation",
        "note",
        target_folder="Projects",
        auto_save=True,
        allow_auto_save=True,
        config=_config(vault),
        vault_path=vault,
        mock=True,
    )
    assert result["status"] == "pending_confirmation"


def test_read_note_traversal_and_visible_folder_listing(tmp_path: Path) -> None:
    vault = tmp_path / "vault"
    (vault / "Projects" / "Design").mkdir(parents=True)
    (vault / ".obsidian").mkdir()
    (vault / "Projects" / ".hidden").mkdir()
    note = vault / "Projects" / "Design" / "architecture.md"
    note.write_text("A safe note.", encoding="utf-8")

    assert tools.read_vault_note(
        "Projects/Design/architecture.md",
        vault_path=vault,
    ) == {
        "path": "Projects/Design/architecture.md",
        "content": "A safe note.",
        "truncated": False,
        "total_chars": len("A safe note."),
    }
    assert tools.list_vault_folders(vault) == ["Projects", "Projects/Design"]
    with pytest.raises(ValueError, match="unzulässige Pfadsegmente"):
        tools.read_vault_note("../outside.md", vault_path=vault)


def test_read_vault_note_truncates_to_8000_and_reports_total_chars(
    tmp_path: Path,
) -> None:
    vault = tmp_path / "vault"
    vault.mkdir()
    (vault / "long.md").write_text("x" * 9_000, encoding="utf-8")

    result = tools.read_vault_note("long.md", vault_path=vault)

    assert len(result["content"]) == 8_000
    assert result["truncated"] is True
    assert result["total_chars"] == 9_000


def test_web_search_defaults_to_helper_model(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    calls: list[str] = []

    class FakeModels:
        def generate_content(self, *, model: str, contents: str, config: object) -> object:
            calls.append(model)
            return SimpleNamespace(text="Search result", candidates=[])

    class FakeClient:
        def __init__(self, *, api_key: str) -> None:
            assert api_key == "test-key"
            self.models = FakeModels()

    monkeypatch.setattr(genai, "Client", FakeClient)
    monkeypatch.setattr(
        "src.config.load_config",
        lambda: Config(
            gemini_api_key="test-key",
            gemini_model="gemini-pro",
            helper_model="gemini-helper",
            obsidian_vault_path=tmp_path,
            default_save_folder="Inbox",
        ),
    )

    assert tools.web_search("query", api_key="test-key")["text"] == "Search result"
    assert calls == ["gemini-helper"]


def test_execute_n8n_action_posts_instruction_and_returns_output(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict[str, object]] = []

    class Response:
        def raise_for_status(self) -> None:
            pass

        def json(self) -> dict[str, str]:
            return {"output": "Termin wurde eingetragen."}

    def fake_post(url: str, **kwargs: object) -> Response:
        calls.append({"url": url, **kwargs})
        return Response()

    monkeypatch.setattr(tools.requests, "post", fake_post)

    result = tools.execute_n8n_action(
        "Trage morgen um 14 Uhr ein Meeting ein.",
        webhook_url="https://n8n.example.test/webhook",
        webhook_secret="test-secret",
    )

    assert result == "Termin wurde eingetragen."
    assert calls == [
        {
            "url": "https://n8n.example.test/webhook",
            "json": {"prompt": "Trage morgen um 14 Uhr ein Meeting ein."},
            "headers": {
                "Content-Type": "application/json",
                "X-Aqua-Secret": "test-secret",
            },
            "timeout": 90,
        }
    ]


def test_execute_n8n_action_returns_missing_url_message(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    config = Config(
        gemini_api_key="",
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=tmp_path,
        default_save_folder="Inbox",
    )
    monkeypatch.setattr("src.config.load_config", lambda: config)

    def unexpected_post(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("A request must not be sent without a webhook URL.")

    monkeypatch.setattr(tools.requests, "post", unexpected_post)

    assert (
        tools.execute_n8n_action("Sende eine E-Mail.")
        == "N8N_WEBHOOK_URL ist nicht in .env konfiguriert."
    )


def test_execute_n8n_action_has_model_guidance() -> None:
    description = (
        "Führt Aktionen in externen Google-Diensten über das n8n-Exoskelett aus: "
        "Google Kalender (persönliche Termine abfragen/erstellen/ändern sowie "
        "Uni-Stundenplan abfragen), Google Tasks (Aufgaben auflisten/erstellen/"
        "bearbeiten/abhaken/löschen) und Gmail (E-Mails lesen sowie Entwürfe "
        "auflisten/erstellen/bearbeiten/löschen; kein direktes Senden). Übergib "
        "eine vollständige, eigenständige Anweisung auf Deutsch inkl. aller "
        "relevanten Details aus dem Gespräch (z. B. Datum, Uhrzeit, Empfänger, "
        "Betreff, konkreter Text oder gewünschte Änderung), da der Webhook "
        "ohne eigenen Chatverlauf arbeitet."
    )
    declaration = next(
        item
        for item in tools._python_function_declarations()
        if item.name == "execute_n8n_action"
    )

    assert tools.execute_n8n_action.__doc__ == description
    assert declaration.description == description
    assert declaration.parameters.required == ["instruction"]


def test_execute_n8n_action_returns_readable_request_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail_post(url: str, **kwargs: object) -> None:
        raise tools.requests.exceptions.Timeout(
            f"{url} timed out after {kwargs['timeout']} seconds"
        )

    monkeypatch.setattr(tools.requests, "post", fail_post)

    result = tools.execute_n8n_action(
        "Sende eine E-Mail.",
        webhook_url="https://n8n.example.test/webhook",
        webhook_secret="do-not-leak-this-secret",
    )
    assert "n8n-Aktion konnte nicht ausgeführt werden" in result
    assert "Timeout" in result
    assert "do-not-leak-this-secret" not in result


def test_seven_tools_are_exposed_to_the_model() -> None:
    declarations = tools._python_function_declarations()
    declaration_by_name = {
        declaration.name: declaration for declaration in declarations
    }

    assert set(declaration_by_name) == {
        "search_vault",
        "read_vault_note",
        "list_vault_folders",
        "write_vault_note",
        "archive_vault_note",
        "web_search",
        "execute_n8n_action",
        "create_downloadable_file",
    }
    assert declaration_by_name["execute_n8n_action"].parameters.required == [
        "instruction"
    ]
    assert "execute_note_save" not in {
        declaration.name for declaration in declarations
    }


def test_archive_vault_note_proposes_protects_reference_folders_and_requires_confirmation(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    vault = tmp_path / "vault"
    (vault / "Notizen" / "Studium").mkdir(parents=True)
    (vault / "Studium").mkdir(parents=True)
    old_note = vault / "Notizen" / "Studium" / "Lernstand alt.md"
    old_note.write_text("# Alter Lernstand\n\nÜberholt.", encoding="utf-8")
    ref_note = vault / "Studium" / "Mathe 1.md"
    ref_note.write_text("# Mathe 1\n\nReferenz.", encoding="utf-8")

    corpus = tmp_path / "bm25_corpus.json"
    state = tmp_path / "sync_state.json"
    monkeypatch.setattr(ingest, "BM25_CORPUS_PATH", corpus)
    monkeypatch.setattr(ingest, "SYNC_STATE_PATH", state)
    ingest.sync_vault(vault_path=vault, mock=True)

    # Protected reference folder must be rejected
    with pytest.raises(ValueError, match="Referenzordner"):
        tools.propose_archive_note("Studium/Mathe 1.md", vault_path=vault)

    # Valid note creates pending_confirmation proposal without moving file
    result = tools.propose_archive_note(
        "Notizen/Studium/Lernstand alt.md",
        reason="Durch neuen Lernstand ersetzt.",
        vault_path=vault,
    )
    assert result["status"] == "pending_confirmation"
    proposal = result["proposal"]
    assert proposal["relative_path"] == "Notizen/Studium/Lernstand alt.md"
    assert proposal["target_preview"] == "Archiv/Notizen/Studium/Lernstand alt.md"
    assert old_note.is_file()

    # Execution without confirmation must fail
    with pytest.raises(PermissionError):
        tools.execute_archive_note(proposal, confirmed=False, vault_path=vault, mock=True)

    # Confirmed execution moves file to Archiv and updates index
    executed = tools.execute_archive_note(
        proposal,
        confirmed=True,
        vault_path=vault,
        mock=True,
    )
    assert executed["target_path"] == "Archiv/Notizen/Studium/Lernstand alt.md"
    assert not old_note.exists()
    assert (vault / "Archiv" / "Notizen" / "Studium" / "Lernstand alt.md").is_file()
