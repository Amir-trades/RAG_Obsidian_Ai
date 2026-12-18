from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace

from docx import Document
from fastapi.testclient import TestClient

from src import chat_storage
from src.config import Config, ConfigError
from src.api import create_app


def _make_config(tmp_path: Path, *, api_key: str = "") -> Config:
    vault = tmp_path / "vault"
    vault.mkdir(exist_ok=True)
    exports = tmp_path / "exports"
    exports.mkdir(exist_ok=True)
    return Config(
        gemini_api_key=api_key,
        gemini_model="gemini-2.5-flash",
        obsidian_vault_path=vault,
        default_save_folder="Inbox",
        export_dir=exports,
        model_options=("gemini-2.5-flash", "gemini-2.5-pro"),
        n8n_webhook_url="https://n8n.example.test/webhook",
        n8n_webhook_secret="super-secret-token",
    )


def test_health_and_bootstrap_work_in_mock_mode_without_config(tmp_path: Path) -> None:
    def broken_config() -> Config:
        raise ConfigError("OBSIDIAN_VAULT_PATH ist nicht gesetzt.")

    app = create_app(
        config_loader=broken_config,
        chats_dir=tmp_path / "chats",
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    bootstrap = client.get("/api/bootstrap")
    assert bootstrap.status_code == 200
    payload = bootstrap.json()
    assert payload["mock_mode"] is True
    assert payload["vault_available"] is False
    assert "OBSIDIAN_VAULT_PATH" in payload["vault_error"]
    assert "gemini-2.5-flash" in payload["models"]
    assert "Allrounder" in payload["focus_options"]
    raw = json.dumps(payload)
    assert "super-secret-token" not in raw
    assert "gemini_api_key" not in raw
    assert "n8n_webhook_secret" not in raw


def test_bootstrap_never_leaks_secrets_when_configured(tmp_path: Path) -> None:
    config = _make_config(tmp_path, api_key="secret-gemini-api-key")
    app = create_app(
        config_loader=lambda: config,
        chats_dir=tmp_path / "chats",
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    res = client.get("/api/bootstrap")
    assert res.status_code == 200
    payload = res.json()
    assert payload["mock_mode"] is False
    assert payload["vault_available"] is True
    assert payload["vault_name"] == "vault"
    raw = json.dumps(payload)
    assert "secret-gemini-api-key" not in raw
    assert "super-secret-token" not in raw


def test_chat_crud_and_path_traversal_rejection(tmp_path: Path) -> None:
    config = _make_config(tmp_path)
    chats_dir = tmp_path / "chats"
    app = create_app(
        config_loader=lambda: config,
        chats_dir=chats_dir,
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    created = client.post("/api/chats", json={"is_temporary": False})
    assert created.status_code == 200
    chat = created.json()
    chat_id = chat["id"]

    listed = client.get("/api/chats")
    assert listed.status_code == 200
    assert any(item["id"] == chat_id for item in listed.json()["chats"])

    renamed = client.patch(f"/api/chats/{chat_id}", json={"title": "Neuer Projektplan"})
    assert renamed.status_code == 200
    assert renamed.json()["title"] == "Neuer Projektplan"

    # Populate messages and test truncate
    loaded = chat_storage.load_chat(chat_id, chats_dir)
    chat_storage.add_message(loaded, "user", "Frage 1")
    chat_storage.add_message(loaded, "assistant", "Antwort 1")
    chat_storage.save_chat(loaded, chats_dir)

    truncated = client.post(f"/api/chats/{chat_id}/truncate", json={"from_index": 1})
    assert truncated.status_code == 200
    assert len(truncated.json()["messages"]) == 1

    # Path traversal rejected
    bad = client.get("/api/chats/..%5Coutside")
    assert bad.status_code in (400, 404)

    deleted = client.delete(f"/api/chats/{chat_id}")
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True


def test_vault_note_and_folders_reject_path_traversal_and_symlinks(tmp_path: Path) -> None:
    config = _make_config(tmp_path)
    inbox = config.obsidian_vault_path / "Inbox"
    inbox.mkdir()
    (inbox / "Idee.md").write_text("# Idee\n\nWichtiger Inhalt.", encoding="utf-8")

    outside = tmp_path / "secret.md"
    outside.write_text("TOP SECRET", encoding="utf-8")
    symlink_note = inbox / "leak.md"
    symlink_note.symlink_to(outside)

    app = create_app(
        config_loader=lambda: config,
        chats_dir=tmp_path / "chats",
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    folders = client.get("/api/vault/folders")
    assert folders.status_code == 200
    assert "Inbox" in folders.json()["folders"]

    note = client.get("/api/vault/note", params={"path": "Inbox/Idee.md"})
    assert note.status_code == 200
    body = note.json()
    assert "Wichtiger Inhalt." in body["content"]
    assert body["obsidian_uri"].startswith("obsidian://open?vault=vault&file=")

    traversal = client.get("/api/vault/note", params={"path": "../secret.md"})
    assert traversal.status_code == 400

    symlink_attempt = client.get("/api/vault/note", params={"path": "Inbox/leak.md"})
    assert symlink_attempt.status_code == 400


def test_editable_save_proposal_approve_and_discard(
    tmp_path: Path,
    monkeypatch,
) -> None:
    config = _make_config(tmp_path)
    chats_dir = tmp_path / "chats"
    (config.obsidian_vault_path / "Bewerbungen").mkdir()
    reindexed: list[Path] = []
    monkeypatch.setattr(
        "src.api.reindex_single_file",
        lambda path, *_args, **_kwargs: reindexed.append(Path(path)),
    )

    chat = chat_storage.create_chat(title="Save Test")
    chat_storage.add_message(
        chat,
        "assistant",
        "Vorschlag bereit",
        pending_saves=[
            {
                "proposal_id": "prop-1",
                "target_folder": "Inbox",
                "filename": "Entwurf.md",
                "content": "# Alt",
                "full_path": str(config.obsidian_vault_path / "Inbox" / "Entwurf.md"),
                "mode": "create",
            },
            {
                "proposal_id": "prop-2",
                "target_folder": "Inbox",
                "filename": "Verwerfen.md",
                "content": "# Weg",
                "full_path": str(config.obsidian_vault_path / "Inbox" / "Verwerfen.md"),
                "mode": "create",
            },
        ],
    )
    chat_storage.save_chat(chat, chats_dir)

    app = create_app(
        config_loader=lambda: config,
        chats_dir=chats_dir,
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    # Path traversal blocked
    bad_save = client.post(
        f"/api/chats/{chat['id']}/saves/prop-1/approve",
        json={
            "target_folder": "../outside",
            "filename": "Evil.md",
            "content": "hack",
        },
    )
    assert bad_save.status_code == 400

    # Edited approve writes to new folder/filename/content & reindexes
    approved = client.post(
        f"/api/chats/{chat['id']}/saves/prop-1/approve",
        json={
            "target_folder": "Bewerbungen",
            "filename": "SAP_CX_Prep.md",
            "content": "# SAP CX Final\n\nEditiert!",
        },
    )
    assert approved.status_code == 200
    saved_file = config.obsidian_vault_path / "Bewerbungen" / "SAP_CX_Prep.md"
    assert saved_file.is_file()
    assert "Editiert!" in saved_file.read_text(encoding="utf-8")
    assert len(reindexed) == 1
    assert approved.json()["saved_note"]["path"] == "Bewerbungen/SAP_CX_Prep.md"

    # Discard removes prop-2 without writing file
    discarded = client.post(f"/api/chats/{chat['id']}/saves/prop-2/discard")
    assert discarded.status_code == 200
    assert not (config.obsidian_vault_path / "Inbox" / "Verwerfen.md").exists()
    reloaded = chat_storage.load_chat(chat["id"], chats_dir)
    assert reloaded["messages"][0]["pending_saves"] == []
    assert len(reloaded["messages"][0]["saved_notes"]) == 1


def test_exports_list_download_preview_and_path_safety(tmp_path: Path) -> None:
    config = _make_config(tmp_path)
    (config.export_dir / "Plan.md").write_text("# Projektplan\n\nMeilenstein 1", encoding="utf-8")
    doc = Document()
    doc.add_paragraph("Amir Soueid")
    doc.add_paragraph("Lebenslauf Auszug")
    doc.save(config.export_dir / "Lebenslauf.docx")
    (tmp_path / "secret.txt").write_text("NICHT ERLAUBT", encoding="utf-8")

    app = create_app(
        config_loader=lambda: config,
        chats_dir=tmp_path / "chats",
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    listed = client.get("/api/exports")
    assert listed.status_code == 200
    names = [item["filename"] for item in listed.json()["exports"]]
    assert "Plan.md" in names
    assert "Lebenslauf.docx" in names

    md_preview = client.get("/api/exports/Plan.md/preview")
    assert md_preview.status_code == 200
    assert "Meilenstein 1" in md_preview.json()["content"]

    docx_preview = client.get("/api/exports/Lebenslauf.docx/preview")
    assert docx_preview.status_code == 200
    assert "Lebenslauf Auszug" in docx_preview.json()["content"]

    download = client.get("/api/exports/Plan.md")
    assert download.status_code == 200
    assert b"Meilenstein 1" in download.content

    traversal = client.get("/api/exports/..%5Csecret.txt")
    assert traversal.status_code in (400, 404)


def test_gardener_status_scan_and_decide(tmp_path: Path, monkeypatch) -> None:
    config = _make_config(tmp_path)
    inbox = config.obsidian_vault_path / "Inbox"
    inbox.mkdir()
    dup = inbox / "Notiz (1).md"
    orig = inbox / "Notiz.md"
    orig.write_text("# Notiz\nInhalt", encoding="utf-8")
    dup.write_text("# Notiz\nInhalt", encoding="utf-8")

    monkeypatch.setattr(
        "src.gardener.remove_single_file_from_index",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        "src.gardener.reindex_single_file",
        lambda *_args, **_kwargs: None,
    )

    state_path = tmp_path / "gardener_state.json"
    app = create_app(
        config_loader=lambda: config,
        chats_dir=tmp_path / "chats",
        gardener_state_path=state_path,
        start_background_sync=False,
    )
    client = TestClient(app)

    status_before = client.get("/api/gardener/status")
    assert status_before.status_code == 200
    assert status_before.json()["check_recommended"] is True

    scanned = client.post("/api/gardener/scan")
    assert scanned.status_code == 200
    questions = scanned.json()["questions"]
    assert len(questions) >= 1
    first_q = questions[0]

    decided = client.post(
        "/api/gardener/decide",
        json={"question_id": first_q["id"], "action": "keep"},
    )
    assert decided.status_code == 200
    assert decided.json()["remaining_count"] == len(questions) - 1


def _parse_sse(raw_text: str) -> list[tuple[str, dict[str, object]]]:
    events: list[tuple[str, dict[str, object]]] = []
    for block in raw_text.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        if data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


def test_chat_stream_emits_sse_events_and_persists_sources_and_n8n(
    tmp_path: Path,
    monkeypatch,
) -> None:
    from src.agent import AgentTurnResult

    config = _make_config(tmp_path, api_key="live-key")
    chats_dir = tmp_path / "chats"

    def fake_run_turn(**kwargs):
        kwargs["on_status"]("Durchsuche Obsidian-Vault (Hybrid + Rerank)…")
        kwargs["on_status"]("Führe Google-/n8n-Aktion aus…")
        kwargs["on_text_chunk"]("Hallo ")
        kwargs["on_text_chunk"]("Amir!")
        return AgentTurnResult(
            reply_text="Hallo Amir!",
            obsidian_sources=[{"filename": "Idee.md", "path": "Inbox/Idee.md", "score": 0.91}],
            web_sources=[{"title": "SAP CX", "url": "https://sap.com"}],
            download_files=[],
            pending_saves=[],
            saved_notes=[],
            attachments_context="",
            n8n_actions=[
                {
                    "instruction": "Prüfe Kalender",
                    "category": "Kalender",
                    "status": "ok",
                    "output_preview": "2 Slots",
                }
            ],
            tool_steps=[
                "Durchsuche Obsidian-Vault (Hybrid + Rerank)…",
                "Führe Google-/n8n-Aktion aus…",
            ],
            cancelled=False,
        )

    monkeypatch.setattr("src.api.run_agent_turn", fake_run_turn)

    app = create_app(
        config_loader=lambda: config,
        chats_dir=chats_dir,
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    chat_id = client.post("/api/chats", json={"is_temporary": False}).json()["id"]
    response = client.post(
        "/api/chat/stream",
        data={
            "chat_id": chat_id,
            "prompt": "Plane meine Woche",
            "model": "gemini-2.5-pro",
            "focus": "Allrounder",
            "allow_auto_inbox_write": "true",
            "is_temporary": "false",
        },
    )
    assert response.status_code == 200
    events = _parse_sse(response.text)
    names = [name for name, _payload in events]
    assert names[0] == "meta"
    assert "status" in names
    assert "chunk" in names
    assert names[-1] == "done"

    done_payload = events[-1][1]
    assert done_payload["message"]["content"] == "Hallo Amir!"
    assert len(done_payload["message"]["n8n_actions"]) == 1
    assert len(done_payload["message"]["sources"]) == 2

    reloaded = chat_storage.load_chat(chat_id, chats_dir)
    assert len(reloaded["messages"]) == 2
    assert reloaded["messages"][1]["n8n_actions"][0]["category"] == "Kalender"
    assert reloaded["messages"][1]["tool_steps"] == [
        "Durchsuche Obsidian-Vault (Hybrid + Rerank)…",
        "Führe Google-/n8n-Aktion aus…",
    ]


def test_chat_stream_temporary_never_writes_to_disk(tmp_path: Path, monkeypatch) -> None:
    from src.agent import AgentTurnResult

    config = _make_config(tmp_path, api_key="live-key")
    chats_dir = tmp_path / "chats"

    def fake_run_turn(**kwargs):
        kwargs["chat"]["memory"]["summary"] = "Temp-Memory"
        kwargs["on_text_chunk"]("Temporäre Antwort")
        return AgentTurnResult(
            reply_text="Temporäre Antwort",
            obsidian_sources=[],
            web_sources=[],
            download_files=[],
            pending_saves=[],
            saved_notes=[],
            attachments_context="",
            n8n_actions=[],
            tool_steps=["Aqua denkt nach…"],
            cancelled=False,
        )

    monkeypatch.setattr("src.api.run_agent_turn", fake_run_turn)

    app = create_app(
        config_loader=lambda: config,
        chats_dir=chats_dir,
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    temp_chat = client.post("/api/chats", json={"is_temporary": True}).json()
    res = client.post(
        "/api/chat/stream",
        data={
            "chat_id": temp_chat["id"],
            "prompt": "Vertrauliche Frage",
            "model": "gemini-2.5-flash",
            "focus": "Allrounder",
            "allow_auto_inbox_write": "false",
            "is_temporary": "true",
            "temporary_chat_json": json.dumps(temp_chat),
        },
    )
    assert res.status_code == 200
    events = _parse_sse(res.text)
    done_payload = events[-1][1]
    assert done_payload["chat"]["memory"]["summary"] == "Temp-Memory"

    # Regenerate on temporary chat also writes nothing to chats_dir
    regen = client.post(
        "/api/chat/regenerate-temporary",
        json={
            "chat": done_payload["chat"],
            "model": "gemini-2.5-pro",
            "focus": "Allrounder",
            "allow_auto_inbox_write": False,
        },
    )
    assert regen.status_code == 200
    regen_events = _parse_sse(regen.text)
    assert regen_events[-1][0] == "done"
    assert not chats_dir.exists() or list(chats_dir.glob("*.json")) == []


def test_chat_cancel_persists_turn_when_tool_side_effects_occurred(
    tmp_path: Path,
    monkeypatch,
) -> None:
    from src.agent import AgentTurnResult

    config = _make_config(tmp_path, api_key="live-key")
    chats_dir = tmp_path / "chats"

    def fake_cancelled_with_side_effect(**kwargs):
        return AgentTurnResult(
            reply_text="",
            obsidian_sources=[],
            web_sources=[],
            download_files=[],
            pending_saves=[],
            saved_notes=[],
            attachments_context="",
            n8n_actions=[
                {
                    "instruction": "Termin eintragen",
                    "category": "Kalender",
                    "status": "ok",
                    "output_preview": "Eingetragen",
                }
            ],
            tool_steps=["Führe Google-/n8n-Aktion aus…"],
            cancelled=True,
        )

    monkeypatch.setattr("src.api.run_agent_turn", fake_cancelled_with_side_effect)

    app = create_app(
        config_loader=lambda: config,
        chats_dir=chats_dir,
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    chat_id = client.post("/api/chats", json={"is_temporary": False}).json()["id"]
    res = client.post(
        "/api/chat/stream",
        data={
            "chat_id": chat_id,
            "prompt": "Trage Termin ein",
            "model": "gemini-2.5-flash",
            "focus": "Allrounder",
            "allow_auto_inbox_write": "true",
            "is_temporary": "false",
        },
    )
    assert res.status_code == 200
    events = _parse_sse(res.text)
    assert events[-1][0] == "cancelled"
    assert events[-1][1]["persisted"] is True

    reloaded = chat_storage.load_chat(chat_id, chats_dir)
    assert len(reloaded["messages"]) == 2
    assert reloaded["messages"][1]["cancelled"] is True
    assert len(reloaded["messages"][1]["n8n_actions"]) == 1


def test_chat_cancel_restores_empty_turn_without_side_effects(
    tmp_path: Path,
    monkeypatch,
) -> None:
    from src.agent import AgentTurnResult

    config = _make_config(tmp_path, api_key="live-key")
    chats_dir = tmp_path / "chats"

    def fake_cancelled_empty(**_kwargs):
        return AgentTurnResult(
            reply_text="",
            obsidian_sources=[],
            web_sources=[],
            download_files=[],
            pending_saves=[],
            saved_notes=[],
            attachments_context="",
            n8n_actions=[],
            tool_steps=["Aqua denkt nach…"],
            cancelled=True,
        )

    monkeypatch.setattr("src.api.run_agent_turn", fake_cancelled_empty)

    app = create_app(
        config_loader=lambda: config,
        chats_dir=chats_dir,
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    chat_id = client.post("/api/chats", json={"is_temporary": False}).json()["id"]
    res = client.post(
        "/api/chat/stream",
        data={
            "chat_id": chat_id,
            "prompt": "Abbruch ohne Nebeneffekt",
            "model": "gemini-2.5-flash",
            "focus": "Allrounder",
            "allow_auto_inbox_write": "true",
            "is_temporary": "false",
        },
    )
    assert res.status_code == 200
    events = _parse_sse(res.text)
    assert events[-1][0] == "cancelled"
    assert events[-1][1]["persisted"] is False

    reloaded = chat_storage.load_chat(chat_id, chats_dir)
    assert reloaded["messages"] == []


def test_regenerate_preserves_user_message_and_attachments_context_without_duplication(
    tmp_path: Path,
    monkeypatch,
) -> None:
    from src.agent import AgentTurnResult

    config = _make_config(tmp_path, api_key="live-key")
    chats_dir = tmp_path / "chats"
    chat = chat_storage.create_chat(title="CV Analyse")
    chat_storage.add_message(
        chat,
        "user",
        "Bewerte meinen Lebenslauf",
        attachments_context="[CV.pdf]\nPython, FastAPI, RAG",
        attachment_names=["CV.pdf"],
    )
    chat_storage.add_message(chat, "assistant", "Alte Flash-Antwort")
    chat_storage.save_chat(chat, chats_dir)

    captured: dict[str, object] = {}

    def fake_run_turn(**kwargs):
        captured["prompt"] = kwargs["prompt"]
        captured["history_len"] = len(kwargs["chat"]["messages"])
        captured["extra_attachment_context"] = kwargs["extra_attachment_context"]
        kwargs["on_text_chunk"]("Neue Pro-Antwort")
        return AgentTurnResult(
            reply_text="Neue Pro-Antwort",
            obsidian_sources=[],
            web_sources=[],
            download_files=[],
            pending_saves=[],
            saved_notes=[],
            attachments_context=kwargs["extra_attachment_context"],
            n8n_actions=[],
            tool_steps=["Aqua denkt nach…"],
            cancelled=False,
        )

    monkeypatch.setattr("src.api.run_agent_turn", fake_run_turn)

    app = create_app(
        config_loader=lambda: config,
        chats_dir=chats_dir,
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    res = client.post(
        f"/api/chats/{chat['id']}/regenerate",
        json={
            "model": "gemini-2.5-pro",
            "focus": "Allrounder",
            "allow_auto_inbox_write": True,
        },
    )
    assert res.status_code == 200
    events = _parse_sse(res.text)
    assert events[-1][0] == "done"

    assert captured["prompt"] == "Bewerte meinen Lebenslauf"
    assert captured["history_len"] == 0
    assert captured["extra_attachment_context"] == "[CV.pdf]\nPython, FastAPI, RAG"

    reloaded = chat_storage.load_chat(chat["id"], chats_dir)
    assert len(reloaded["messages"]) == 2
    assert reloaded["messages"][0]["attachment_names"] == ["CV.pdf"]
    assert reloaded["messages"][0]["attachments_context"] == "[CV.pdf]\nPython, FastAPI, RAG"
    assert reloaded["messages"][1]["content"] == "Neue Pro-Antwort"


def test_upload_extension_filter_rejects_disallowed_file_types(tmp_path: Path) -> None:
    config = _make_config(tmp_path)
    app = create_app(
        config_loader=lambda: config,
        chats_dir=tmp_path / "chats",
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    chat_id = client.post("/api/chats", json={"is_temporary": False}).json()["id"]
    res = client.post(
        "/api/chat/stream",
        data={
            "chat_id": chat_id,
            "prompt": "Analysiere das",
            "model": "gemini-2.5-flash",
            "focus": "Allrounder",
            "allow_auto_inbox_write": "false",
            "is_temporary": "false",
        },
        files=[("files", ("malware.sh", b"#!/bin/sh", "text/plain"))],
    )
    assert res.status_code == 400


def test_cancel_endpoint_signals_active_turn(tmp_path: Path) -> None:
    config = _make_config(tmp_path)
    app = create_app(
        config_loader=lambda: config,
        chats_dir=tmp_path / "chats",
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)
    turn_event = app.state.runtime.register_turn("turn-123")
    assert not turn_event.is_set()

    res = client.post("/api/chat/cancel/turn-123")
    assert res.status_code == 200
    assert res.json()["cancelled"] is True
    assert turn_event.is_set()

    missing = client.post("/api/chat/cancel/unknown-turn")
    assert missing.status_code == 200
    assert missing.json()["cancelled"] is False


def test_spa_static_serving_and_missing_dist_fallback(tmp_path: Path) -> None:
    config = _make_config(tmp_path)

    # Missing dist -> clear German 503 hint, API routes remain unaffected
    app_missing = create_app(
        config_loader=lambda: config,
        chats_dir=tmp_path / "chats",
        gardener_state_path=tmp_path / "gardener_state.json",
        frontend_dist_dir=tmp_path / "does-not-exist",
        start_background_sync=False,
    )
    client_missing = TestClient(app_missing)
    root_missing = client_missing.get("/")
    assert root_missing.status_code == 503
    assert "npm run build" in root_missing.text
    assert client_missing.get("/api/does-not-exist").status_code == 404

    # Present dist -> serves index.html, assets, and preserves JSON 404 on /api/*
    dist = tmp_path / "dist"
    assets = dist / "assets"
    assets.mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><html><body>Aqua V4</body></html>", encoding="utf-8")
    (assets / "app.js").write_text("console.log('aqua');", encoding="utf-8")

    app_ready = create_app(
        config_loader=lambda: config,
        chats_dir=tmp_path / "chats",
        gardener_state_path=tmp_path / "gardener_state.json",
        frontend_dist_dir=dist,
        start_background_sync=False,
    )
    client_ready = TestClient(app_ready)
    root = client_ready.get("/")
    assert root.status_code == 200
    assert "Aqua V4" in root.text

    asset = client_ready.get("/assets/app.js")
    assert asset.status_code == 200
    assert "console.log('aqua')" in asset.text

    api_404 = client_ready.get("/api/nonexistent")
    assert api_404.status_code == 404
    assert "detail" in api_404.json()


def test_bootstrap_handles_permission_error_from_vault_path_gracefully(tmp_path: Path) -> None:
    def blocked_config() -> Config:
        raise PermissionError("Operation not permitted: /Users/example/Library/CloudStorage")

    app = create_app(
        config_loader=blocked_config,
        chats_dir=tmp_path / "chats",
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    res = client.get("/api/bootstrap")
    assert res.status_code == 200
    payload = res.json()
    assert payload["vault_available"] is False
    assert payload["mock_mode"] is True
    assert "Operation not permitted" in payload["vault_error"]


def test_cancelled_late_worker_does_not_resurrect_deleted_chat(
    tmp_path: Path,
    monkeypatch,
) -> None:
    import threading
    from src.agent import AgentTurnResult

    config = _make_config(tmp_path, api_key="live-key")
    chats_dir = tmp_path / "chats"
    entered = threading.Event()
    proceed = threading.Event()

    def slow_cancelled_turn(**_kwargs):
        entered.set()
        proceed.wait(timeout=5)
        return AgentTurnResult(
            reply_text="Später Teiltext",
            obsidian_sources=[],
            web_sources=[],
            download_files=[],
            pending_saves=[],
            saved_notes=[],
            attachments_context="",
            n8n_actions=[],
            tool_steps=["Aqua denkt nach…"],
            cancelled=True,
        )

    monkeypatch.setattr("src.api.run_agent_turn", slow_cancelled_turn)
    app = create_app(
        config_loader=lambda: config,
        chats_dir=chats_dir,
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)
    chat_id = client.post("/api/chats", json={"is_temporary": False}).json()["id"]

    stream_holder: list[object] = []

    def run_stream() -> None:
        stream_holder.append(
            client.post(
                "/api/chat/stream",
                data={
                    "chat_id": chat_id,
                    "prompt": "Langsamer Turn",
                    "model": "gemini-2.5-flash",
                    "focus": "Allrounder",
                    "allow_auto_inbox_write": "true",
                    "is_temporary": "false",
                },
            )
        )

    t = threading.Thread(target=run_stream)
    t.start()
    assert entered.wait(timeout=5)

    # Delete the chat while worker is still running
    assert client.delete(f"/api/chats/{chat_id}").status_code == 200
    proceed.set()
    t.join(timeout=5)

    # Deleted chat must NOT have been resurrected on disk
    assert not (chats_dir / f"{chat_id}.json").exists()


def test_stale_regenerate_worker_does_not_pop_newer_turn_or_overwrite_memory(
    tmp_path: Path,
    monkeypatch,
) -> None:
    import threading
    from src.agent import AgentTurnResult

    config = _make_config(tmp_path, api_key="live-key")
    chats_dir = tmp_path / "chats"
    chat = chat_storage.create_chat(title="Race Test")
    chat_storage.add_message(chat, "user", "U1")
    chat_storage.add_message(chat, "assistant", "A1")
    chat_storage.save_chat(chat, chats_dir)

    entered = threading.Event()
    proceed = threading.Event()

    def slow_regen(**kwargs):
        kwargs["chat"]["memory"]["summary"] = "STALE_SUMMARY"
        entered.set()
        proceed.wait(timeout=5)
        return AgentTurnResult(
            reply_text="A1_STALE_REGEN",
            obsidian_sources=[],
            web_sources=[],
            download_files=[],
            pending_saves=[],
            saved_notes=[],
            attachments_context="",
            n8n_actions=[],
            tool_steps=[],
            cancelled=True,
        )

    monkeypatch.setattr("src.api.run_agent_turn", slow_regen)
    app = create_app(
        config_loader=lambda: config,
        chats_dir=chats_dir,
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    t = threading.Thread(
        target=lambda: client.post(
            f"/api/chats/{chat['id']}/regenerate",
            json={"model": "gemini-2.5-flash", "focus": "Allrounder", "allow_auto_inbox_write": True},
        )
    )
    t.start()
    assert entered.wait(timeout=5)

    # Simulate a newer turn finishing before the stale regenerate worker finishes
    with app.state.runtime.get_chat_lock(chat["id"]):
        fresh = chat_storage.load_chat(chat["id"], chats_dir)
        chat_storage.add_message(fresh, "user", "U2")
        chat_storage.add_message(fresh, "assistant", "A2_NEWER")
        fresh["memory"]["summary"] = "FRESH_SUMMARY"
        chat_storage.save_chat(fresh, chats_dir)

    proceed.set()
    t.join(timeout=5)

    reloaded = chat_storage.load_chat(chat["id"], chats_dir)
    contents = [m["content"] for m in reloaded["messages"]]
    assert "A2_NEWER" in contents
    assert reloaded["memory"]["summary"] == "FRESH_SUMMARY"


def test_vault_sync_is_serialized_against_concurrent_calls(
    tmp_path: Path,
    monkeypatch,
) -> None:
    import threading
    from src.api import AppRuntime, _execute_vault_sync
    from src.ingest import SyncResult

    config = _make_config(tmp_path)
    runtime = AppRuntime()
    active_count = 0
    max_concurrent = 0
    count_lock = threading.Lock()
    first_entered = threading.Event()
    second_started = threading.Event()
    release_first = threading.Event()

    def slow_sync_vault(**_kwargs):
        nonlocal active_count, max_concurrent
        with count_lock:
            active_count += 1
            max_concurrent = max(max_concurrent, active_count)
        if not first_entered.is_set():
            first_entered.set()
            second_started.wait(timeout=2)
            release_first.wait(timeout=5)
        with count_lock:
            active_count -= 1
        return SyncResult(
            total_files=5,
            changed_files=1,
            deleted_files=0,
            skipped_files=4,
            chunks_embedded=3,
            errors=[],
        )

    monkeypatch.setattr("src.api.sync_vault", slow_sync_vault)

    results: list[dict[str, object]] = []
    t1 = threading.Thread(target=lambda: results.append(_execute_vault_sync(runtime, config)))
    t1.start()
    assert first_entered.wait(timeout=5)

    def run_second() -> None:
        second_started.set()
        results.append(_execute_vault_sync(runtime, config))

    t2 = threading.Thread(target=run_second)
    t2.start()
    assert second_started.wait(timeout=5)
    # Give thread 2 a tiny window to overlap if unsynchronized
    threading.Event().wait(0.08)
    release_first.set()
    t1.join(timeout=5)
    t2.join(timeout=5)

    assert max_concurrent == 1
    assert len(results) == 2


def test_chat_archive_proposal_approve_discard_and_temporary(
    tmp_path: Path,
    monkeypatch,
) -> None:
    config = _make_config(tmp_path)
    chats_dir = tmp_path / "chats"
    inbox = config.obsidian_vault_path / "Inbox"
    inbox.mkdir()
    note_a = inbox / "Alt.md"
    note_b = inbox / "Bleibt.md"
    note_temp = inbox / "TempAlt.md"
    note_a.write_text("# Alt\nErledigt", encoding="utf-8")
    note_b.write_text("# Bleibt\nAktiv", encoding="utf-8")
    note_temp.write_text("# TempAlt\nErledigt", encoding="utf-8")

    monkeypatch.setattr("src.gardener.remove_single_file_from_index", lambda *_a, **_k: None)
    monkeypatch.setattr("src.gardener.reindex_single_file", lambda *_a, **_k: None)

    chat = chat_storage.create_chat(title="Archiv Test")
    chat_storage.add_message(
        chat,
        "assistant",
        "Archiv-Vorschläge bereit",
        pending_archives=[
            {
                "proposal_id": "arch-1",
                "relative_path": "Inbox/Alt.md",
                "filename": "Alt.md",
                "target_preview": "Archiv/Inbox/Alt.md",
                "reason": "Erledigte Aufgabe",
            },
            {
                "proposal_id": "arch-2",
                "relative_path": "Inbox/Bleibt.md",
                "filename": "Bleibt.md",
                "target_preview": "Archiv/Inbox/Bleibt.md",
                "reason": "Noch prüfen",
            },
        ],
    )
    chat_storage.save_chat(chat, chats_dir)

    app = create_app(
        config_loader=lambda: config,
        chats_dir=chats_dir,
        gardener_state_path=tmp_path / "gardener_state.json",
        start_background_sync=False,
    )
    client = TestClient(app)

    approved = client.post(f"/api/chats/{chat['id']}/archives/arch-1/approve")
    assert approved.status_code == 200
    assert not note_a.exists()
    assert (config.obsidian_vault_path / "Archiv" / "Inbox" / "Alt.md").is_file()
    assert approved.json()["archived_note"]["target_path"] == "Archiv/Inbox/Alt.md"

    discarded = client.post(f"/api/chats/{chat['id']}/archives/arch-2/discard")
    assert discarded.status_code == 200
    assert note_b.is_file()

    reloaded = chat_storage.load_chat(chat["id"], chats_dir)
    assert reloaded["messages"][0]["pending_archives"] == []
    assert len(reloaded["messages"][0]["archived_notes"]) == 1

    # Temporary chat archive endpoint never writes chat JSONs
    temp_res = client.post(
        "/api/vault/archive-proposal",
        json={
            "relative_path": "Inbox/TempAlt.md",
            "target_preview": "Archiv/Inbox/TempAlt.md",
            "reason": "Temp erledigt",
        },
    )
    assert temp_res.status_code == 200
    assert (config.obsidian_vault_path / "Archiv" / "Inbox" / "TempAlt.md").is_file()
    assert len(list(chats_dir.glob("*.json"))) == 1
