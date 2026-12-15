from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import sys
import zipfile

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

DEFAULT_BACKUP_DIR = Path.home() / "Backups" / "Obsidian_Second_Brain"
BACKUP_PREFIX = "Second_Brain_"
TIMESTAMP_FORMAT = "%Y-%m-%d_%H-%M-%S"
EXCLUDED_DIR_NAMES = {".smart-env", ".git", "__pycache__"}
EXCLUDED_FILE_NAMES = {".DS_Store"}


@dataclass(frozen=True)
class BackupResult:
    created: bool
    backup_path: Path
    file_count: int
    size_bytes: int
    pruned_backups: list[Path]


def _parse_backup_timestamp(path: Path) -> datetime | None:
    stem = path.stem
    if not stem.startswith(BACKUP_PREFIX):
        return None
    raw = stem[len(BACKUP_PREFIX) :]
    try:
        return datetime.strptime(raw, TIMESTAMP_FORMAT).replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _normalize_timestamp(moment: datetime | None) -> datetime:
    if moment is None:
        return datetime.now(timezone.utc)
    if moment.tzinfo is None:
        return moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc)


def _list_backups(backup_dir: Path) -> list[Path]:
    if not backup_dir.is_dir():
        return []
    return sorted(
        path
        for path in backup_dir.glob(f"{BACKUP_PREFIX}*.zip")
        if path.is_file()
    )


def create_vault_backup(
    vault_path: str | Path,
    backup_dir: str | Path = DEFAULT_BACKUP_DIR,
    max_backups: int = 30,
    only_if_stale_hours: float | None = None,
    now: datetime | None = None,
) -> BackupResult:
    vault = Path(vault_path).expanduser()
    if not vault.is_dir():
        raise RuntimeError(f"Obsidian-Vault nicht gefunden: {vault}")

    target_dir = Path(backup_dir).expanduser()
    target_dir.mkdir(parents=True, exist_ok=True)
    current_time = _normalize_timestamp(now)

    existing = _list_backups(target_dir)
    if only_if_stale_hours is not None and existing:
        newest = existing[-1]
        newest_time = _parse_backup_timestamp(newest) or datetime.fromtimestamp(
            newest.stat().st_mtime,
            tz=timezone.utc,
        )
        if current_time - newest_time < timedelta(hours=only_if_stale_hours):
            return BackupResult(
                created=False,
                backup_path=newest,
                file_count=0,
                size_bytes=newest.stat().st_size,
                pruned_backups=[],
            )

    archive_name = f"{BACKUP_PREFIX}{current_time.strftime(TIMESTAMP_FORMAT)}.zip"
    target_path = target_dir / archive_name
    temporary_path = target_dir / f".{archive_name}.tmp"

    file_count = 0
    try:
        with zipfile.ZipFile(
            temporary_path,
            mode="w",
            compression=zipfile.ZIP_DEFLATED,
        ) as archive:
            for root, dir_names, file_names in os.walk(vault):
                dir_names[:] = sorted(
                    name
                    for name in dir_names
                    if name.casefold() not in EXCLUDED_DIR_NAMES
                )
                root_path = Path(root)
                for file_name in sorted(file_names):
                    if file_name in EXCLUDED_FILE_NAMES:
                        continue
                    source_file = root_path / file_name
                    if not source_file.is_file() or source_file.is_symlink():
                        continue
                    arcname = str(source_file.relative_to(vault)).replace(os.sep, "/")
                    archive.write(source_file, arcname=arcname)
                    file_count += 1
        os.replace(temporary_path, target_path)
    finally:
        temporary_path.unlink(missing_ok=True)

    pruned: list[Path] = []
    if max_backups > 0:
        all_backups = _list_backups(target_dir)
        overflow = len(all_backups) - max_backups
        if overflow > 0:
            for old_backup in all_backups[:overflow]:
                old_backup.unlink(missing_ok=True)
                pruned.append(old_backup)

    return BackupResult(
        created=True,
        backup_path=target_path,
        file_count=file_count,
        size_bytes=target_path.stat().st_size,
        pruned_backups=pruned,
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Erstellt ein lokales ZIP-Backup des Obsidian-Vaults."
    )
    parser.add_argument(
        "--backup-dir",
        type=Path,
        default=DEFAULT_BACKUP_DIR,
        help="Zielordner für die Backup-ZIP-Dateien",
    )
    parser.add_argument(
        "--max-backups",
        type=int,
        default=30,
        help="Maximale Anzahl aufzubewahrender Backups (Standard: 30)",
    )
    parser.add_argument(
        "--if-stale-hours",
        type=float,
        default=None,
        help="Nur sichern, wenn das letzte Backup älter als N Stunden ist",
    )
    args = parser.parse_args()

    from src.config import ConfigError, load_config

    try:
        config = load_config()
    except ConfigError as exc:
        print(exc)
        return 1

    try:
        result = create_vault_backup(
            vault_path=config.obsidian_vault_path,
            backup_dir=args.backup_dir,
            max_backups=args.max_backups,
            only_if_stale_hours=args.if_stale_hours,
        )
    except Exception as exc:
        print(f"Vault-Backup fehlgeschlagen ({type(exc).__name__}): {exc}")
        return 1

    size_mb = result.size_bytes / (1024 * 1024)
    if result.created:
        print(
            f"Backup erstellt: {result.backup_path} "
            f"({result.file_count} Dateien, {size_mb:.2f} MB)"
        )
        if result.pruned_backups:
            print(f"{len(result.pruned_backups)} ältere Backups automatisch aufgeräumt.")
    else:
        print(f"Aktuelles Backup bereits vorhanden: {result.backup_path} ({size_mb:.2f} MB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
