from datetime import datetime, timedelta, timezone
from pathlib import Path
import zipfile

import pytest

from src.backup import create_vault_backup


def test_create_vault_backup_creates_zip_and_excludes_cache_files(tmp_path: Path) -> None:
    vault = tmp_path / "Second Brain"
    (vault / "Notizen").mkdir(parents=True)
    (vault / ".obsidian").mkdir(parents=True)
    (vault / ".smart-env").mkdir(parents=True)
    (vault / "Archiv" / ".Rohdaten").mkdir(parents=True)

    (vault / "Notizen" / "hallo.md").write_text("# Hallo\n\nWichtig.", encoding="utf-8")
    (vault / ".obsidian" / "app.json").write_text('{"theme":"minimal"}', encoding="utf-8")
    (vault / "Archiv" / ".Rohdaten" / "raw.md").write_text("Rohdaten", encoding="utf-8")
    (vault / ".smart-env" / "cache.json").write_text("huge cache", encoding="utf-8")
    (vault / ".DS_Store").write_bytes(b"macos")

    backup_dir = tmp_path / "backups"
    result = create_vault_backup(
        vault_path=vault,
        backup_dir=backup_dir,
        now=datetime(2026, 12, 15, 23, 30, 0, tzinfo=timezone.utc),
    )

    assert result.created is True
    assert result.backup_path.is_file()
    assert result.backup_path.name == "Second_Brain_2026-12-15_23-30-00.zip"
    assert result.file_count == 3
    assert result.size_bytes > 0
    assert list(backup_dir.glob(".*.tmp")) == []

    with zipfile.ZipFile(result.backup_path) as archive:
        names = set(archive.namelist())
    assert names == {
        "Notizen/hallo.md",
        ".obsidian/app.json",
        "Archiv/.Rohdaten/raw.md",
    }


def test_create_vault_backup_rotates_old_archives_beyond_max_backups(tmp_path: Path) -> None:
    vault = tmp_path / "Second Brain"
    vault.mkdir()
    (vault / "note.md").write_text("Test", encoding="utf-8")
    backup_dir = tmp_path / "backups"

    base_time = datetime(2026, 12, 10, 10, 0, 0, tzinfo=timezone.utc)
    results = []
    for day in range(4):
        results.append(
            create_vault_backup(
                vault_path=vault,
                backup_dir=backup_dir,
                max_backups=2,
                now=base_time + timedelta(days=day),
            )
        )

    remaining = sorted(path.name for path in backup_dir.glob("Second_Brain_*.zip"))
    assert remaining == [
        "Second_Brain_2026-12-12_10-00-00.zip",
        "Second_Brain_2026-12-13_10-00-00.zip",
    ]
    assert len(results[-1].pruned_backups) == 1


def test_create_vault_backup_skips_when_recent_backup_exists(tmp_path: Path) -> None:
    vault = tmp_path / "Second Brain"
    vault.mkdir()
    (vault / "note.md").write_text("Test", encoding="utf-8")
    backup_dir = tmp_path / "backups"

    first_time = datetime(2026, 12, 15, 10, 0, 0, tzinfo=timezone.utc)
    first = create_vault_backup(
        vault_path=vault,
        backup_dir=backup_dir,
        only_if_stale_hours=24,
        now=first_time,
    )
    assert first.created is True

    second = create_vault_backup(
        vault_path=vault,
        backup_dir=backup_dir,
        only_if_stale_hours=24,
        now=first_time + timedelta(hours=6),
    )
    assert second.created is False
    assert second.backup_path == first.backup_path

    third = create_vault_backup(
        vault_path=vault,
        backup_dir=backup_dir,
        only_if_stale_hours=24,
        now=first_time + timedelta(hours=25),
    )
    assert third.created is True
    assert third.backup_path != first.backup_path


def test_create_vault_backup_raises_for_missing_vault(tmp_path: Path) -> None:
    with pytest.raises(RuntimeError, match="nicht gefunden"):
        create_vault_backup(
            vault_path=tmp_path / "does_not_exist",
            backup_dir=tmp_path / "backups",
        )
