from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

from src import gardener, ingest
from src.config import Config


def _set_mtime(path: Path, dt: datetime) -> None:
    ts = dt.timestamp()
    os.utime(path, (ts, ts))


def test_scan_vault_hygiene_detects_duplicates_stale_inbox_and_done_notes(
    tmp_path: Path,
) -> None:
    vault = tmp_path / "vault"
    (vault / "Inbox").mkdir(parents=True)
    (vault / "Notizen").mkdir(parents=True)
    (vault / "Archiv").mkdir(parents=True)

    now = datetime(2026, 12, 15, 12, 0, tzinfo=timezone.utc)
    old_time = now - timedelta(days=20)
    fresh_time = now - timedelta(days=2)

    # 1. Duplicate in Inbox
    orig = vault / "Inbox" / "Reflexion.md"
    dup = vault / "Inbox" / "Reflexion (1).md"
    orig.write_text("# Reflexion\n\nGute Erkenntnis zum Thema Kommunikation.", encoding="utf-8")
    dup.write_text("# Reflexion\n\nKopie.", encoding="utf-8")
    _set_mtime(orig, fresh_time)
    _set_mtime(dup, fresh_time)

    # 2. Stale Inbox note + Inbox README (README must be ignored)
    readme = vault / "Inbox" / "README.md"
    readme.write_text("Inbox Erklärung", encoding="utf-8")
    _set_mtime(readme, old_time)
    stale = vault / "Inbox" / "Alte Idee.md"
    stale.write_text("# Alte Idee\n\nLiegt lange hier.", encoding="utf-8")
    _set_mtime(stale, old_time)

    # 3. Done note outside Archiv
    done = vault / "Notizen" / "Erledigte Aufgabe.md"
    done.write_text("---\nstatus: erledigt\nerfasst: 2026-12-01\n---\n\n# Fertig", encoding="utf-8")
    _set_mtime(done, fresh_time)

    # 4. Already archived note must NOT be flagged
    archived = vault / "Archiv" / "Alt.md"
    archived.write_text("---\nstatus: archiviert\n---\n\n# Alt", encoding="utf-8")
    _set_mtime(archived, old_time)

    state_path = tmp_path / "gardener_state.json"
    candidates = gardener.scan_vault_hygiene(vault, state_path=state_path, now=now)

    by_path = {c.path: c for c in candidates}
    assert "Inbox/Reflexion (1).md" in by_path
    assert by_path["Inbox/Reflexion (1).md"].reason_code == "duplicate"
    assert by_path["Inbox/Reflexion (1).md"].suggested_action == "archive_duplicate"
    assert "Notizen/Erledigte Aufgabe.md" in by_path
    assert by_path["Notizen/Erledigte Aufgabe.md"].reason_code == "done_outside_archive"
    assert "Inbox/Alte Idee.md" in by_path
    assert by_path["Inbox/Alte Idee.md"].reason_code == "stale_inbox"
    assert "Inbox/README.md" not in by_path
    assert "Archiv/Alt.md" not in by_path


def test_scan_vault_hygiene_respects_kept_snooze_state(tmp_path: Path) -> None:
    vault = tmp_path / "vault"
    (vault / "Inbox").mkdir(parents=True)
    now = datetime(2026, 12, 15, 12, 0, tzinfo=timezone.utc)
    note = vault / "Inbox" / "Behalten.md"
    note.write_text("# Wichtig\n\nNoch aktiv.", encoding="utf-8")
    _set_mtime(note, now - timedelta(days=30))

    state_path = tmp_path / "gardener_state.json"
    state_path.write_text(
        json.dumps({"kept": {"Inbox/Behalten.md": "2026-12-10"}}),
        encoding="utf-8",
    )

    candidates = gardener.scan_vault_hygiene(vault, state_path=state_path, now=now)
    assert candidates == []


def test_generate_gardener_questions_caps_at_five_and_supports_flash_json(
    tmp_path: Path,
) -> None:
    vault = tmp_path / "vault"
    (vault / "Inbox").mkdir(parents=True)
    candidates = []
    for index in range(7):
        note = vault / "Inbox" / f"note_{index}.md"
        note.write_text(f"# Notiz {index}\n\nInhalt {index}.", encoding="utf-8")
        candidates.append(
            gardener.HygieneCandidate(
                path=f"Inbox/note_{index}.md",
                reason_code="stale_inbox",
                detail="Seit 20 Tagen in der Inbox.",
                suggested_action="archive",
                last_modified=note.stat().st_mtime,
            )
        )

    # Mock / deterministic fallback caps at 5
    mock_questions = gardener.generate_gardener_questions(
        candidates,
        vault,
        max_questions=5,
        mock=True,
    )
    assert len(mock_questions) == 5
    assert all(q.question for q in mock_questions)

    # Flash JSON call with hallucinated path gets filtered safely
    class FakeModels:
        def generate_content(self, *, model: str, contents: str) -> object:
            del model, contents
            return SimpleNamespace(
                text=json.dumps(
                    [
                        {
                            "path": "Inbox/note_0.md",
                            "question": "Soll Notiz 0 ins Archiv?",
                            "reason": "Liegt seit 20 Tagen in der Inbox.",
                            "suggested_action": "archive",
                        },
                        {
                            "path": "Notizen/halluziniert.md",
                            "question": "Ungültig",
                            "reason": "Nicht im Scan",
                            "suggested_action": "archive",
                        },
                    ]
                )
            )

    config = Config(
        gemini_api_key="test-key",
        gemini_model="gemini-3.8-flash",
        helper_model="gemini-3.8-flash",
        obsidian_vault_path=vault,
        default_save_folder="Inbox",
    )
    live_questions = gardener.generate_gardener_questions(
        candidates,
        vault,
        config=config,
        max_questions=5,
        mock=False,
        client=SimpleNamespace(models=FakeModels()),
    )
    assert [q.path for q in live_questions] == ["Inbox/note_0.md"]
    assert live_questions[0].question == "Soll Notiz 0 ins Archiv?"


def test_execute_gardener_decision_archives_safely_updates_index_and_requires_confirmation(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    vault = tmp_path / "vault"
    (vault / "Inbox").mkdir(parents=True)
    note = vault / "Inbox" / "Alt.md"
    note.write_text("---\ntitel: Alt\nstatus: offen\n---\n\n# Alt\n\nInhalt.", encoding="utf-8")

    corpus_path = tmp_path / "bm25_corpus.json"
    state_path = tmp_path / "sync_state.json"
    gardener_state = tmp_path / "gardener_state.json"
    backup_dir = tmp_path / "backups"
    monkeypatch.setattr(ingest, "BM25_CORPUS_PATH", corpus_path)
    monkeypatch.setattr(ingest, "SYNC_STATE_PATH", state_path)

    ingest.sync_vault(vault_path=vault, mock=True)
    question = gardener.GardenerQuestion(
        id="q1",
        path="Inbox/Alt.md",
        question="Soll Alt.md ins Archiv?",
        reason="Seit 20 Tagen in der Inbox.",
        suggested_action="archive",
        target_preview="Archiv/Inbox/Alt.md",
    )

    with pytest.raises(PermissionError):
        gardener.execute_gardener_decision(
            question,
            "archive",
            vault,
            confirmed=False,
            state_path=gardener_state,
            backup_dir=backup_dir,
            mock=True,
        )

    result = gardener.execute_gardener_decision(
        question,
        "archive",
        vault,
        confirmed=True,
        state_path=gardener_state,
        backup_dir=backup_dir,
        mock=True,
    )

    assert result.action == "archive"
    assert not note.exists()
    archived_file = vault / "Archiv" / "Inbox" / "Alt.md"
    assert archived_file.is_file()
    content = archived_file.read_text(encoding="utf-8")
    assert "status: archiviert" in content
    assert list(backup_dir.glob("Second_Brain_*.zip"))

    corpus = json.loads(corpus_path.read_text(encoding="utf-8"))
    paths = {entry["path"] for entry in corpus}
    assert paths == {"Archiv/Inbox/Alt.md"}
    assert corpus[0]["is_archived"] is True


def test_execute_gardener_decision_keep_records_snooze_without_moving_file(
    tmp_path: Path,
) -> None:
    vault = tmp_path / "vault"
    (vault / "Inbox").mkdir(parents=True)
    note = vault / "Inbox" / "Aktiv.md"
    note.write_text("# Aktiv\n\nBleibt hier.", encoding="utf-8")
    gardener_state = tmp_path / "gardener_state.json"
    question = gardener.GardenerQuestion(
        id="q2",
        path="Inbox/Aktiv.md",
        question="Behalten?",
        reason="Seit 20 Tagen in der Inbox.",
        suggested_action="archive",
        target_preview="Archiv/Inbox/Aktiv.md",
    )

    result = gardener.execute_gardener_decision(
        question,
        "keep",
        vault,
        confirmed=True,
        state_path=gardener_state,
        mock=True,
        now=datetime(2026, 12, 15, 12, 0, tzinfo=timezone.utc),
    )

    assert result.action == "keep"
    assert note.is_file()
    saved = json.loads(gardener_state.read_text(encoding="utf-8"))
    assert saved["kept"]["Inbox/Aktiv.md"] == "2026-12-15"


def test_scan_vault_hygiene_protects_studium_reference_notes_and_underscore_pointers(
    tmp_path: Path,
) -> None:
    vault = tmp_path / "vault"
    (vault / "Studium" / "01 BWL").mkdir(parents=True)
    (vault / "Briefings").mkdir(parents=True)
    now = datetime(2026, 12, 15, 12, 0, tzinfo=timezone.utc)
    recent = now - timedelta(days=5)

    module_note = vault / "Studium" / "01 BWL" / "VWL 1.md"
    module_note.write_text("---\nstatus: archiviert\n---\n\n# VWL 1\n\nWissensfundament.", encoding="utf-8")
    _set_mtime(module_note, recent)

    briefing = vault / "Briefings" / "2026-12-10.md"
    latest_pointer = vault / "Briefings" / "_Letztes.md"
    body = "# Briefing\n\nAusführliche Zusammenfassung der letzten Woche mit vielen Details."
    briefing.write_text(body, encoding="utf-8")
    latest_pointer.write_text(body, encoding="utf-8")
    _set_mtime(briefing, recent)
    _set_mtime(latest_pointer, recent)

    candidates = gardener.scan_vault_hygiene(
        vault,
        state_path=tmp_path / "gardener_state.json",
        now=now,
    )
    assert candidates == []
