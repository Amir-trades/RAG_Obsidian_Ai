from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import shutil
import sys
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from src.backup import DEFAULT_BACKUP_DIR, create_vault_backup
from src.config import Config
from src.ingest import (
    _atomic_write_json,
    _relative_vault_path,
    extract_markdown_metadata,
    reindex_single_file,
    remove_single_file_from_index,
    scan_markdown_files,
)

LOGGER = logging.getLogger(__name__)
GARDENER_STATE_PATH = PROJECT_ROOT / "gardener_state.json"
KEEP_SNOOZE_DAYS = 90
PROTECTED_REFERENCE_CATEGORIES = {"studium", "karten", "vorlagen"}
TEMPORARY_KEYWORDS = ("frist", "termin", "klausur", "bewerbung", "briefing")
COPY_SUFFIX_PATTERN = re.compile(r"^(?P<base>.+?)(?:\s+\(\d+\)|_\d+|\s+copy)$", re.IGNORECASE)
PRIORITY_ORDER = {
    "duplicate": 0,
    "done_outside_archive": 1,
    "stale_inbox": 2,
    "stale_temporary": 3,
}


@dataclass(frozen=True)
class HygieneCandidate:
    path: str
    reason_code: str
    detail: str
    suggested_action: str
    last_modified: float
    related_path: str = ""


@dataclass(frozen=True)
class GardenerQuestion:
    id: str
    path: str
    question: str
    reason: str
    suggested_action: str
    target_preview: str
    related_path: str = ""


@dataclass(frozen=True)
class GardenerActionResult:
    action: str
    source_path: str
    target_path: str
    message: str


def _utc_now(now: datetime | None = None) -> datetime:
    if now is None:
        return datetime.now(timezone.utc)
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def _load_gardener_state(state_path: Path = GARDENER_STATE_PATH) -> dict[str, Any]:
    if not state_path.is_file():
        return {"kept": {}, "last_checked": ""}
    try:
        data = json.loads(state_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"kept": {}, "last_checked": ""}
    if not isinstance(data, dict):
        return {"kept": {}, "last_checked": ""}
    kept = data.get("kept")
    return {
        "kept": dict(kept) if isinstance(kept, dict) else {},
        "last_checked": str(data.get("last_checked", "") or ""),
    }


def _save_gardener_state(state: dict[str, Any], state_path: Path = GARDENER_STATE_PATH) -> None:
    _atomic_write_json(state_path, state)


def record_gardener_check(
    state_path: Path = GARDENER_STATE_PATH,
    now: datetime | None = None,
) -> None:
    state = _load_gardener_state(state_path)
    state["last_checked"] = _utc_now(now).date().isoformat()
    _save_gardener_state(state, state_path)


def days_since_last_check(
    state_path: Path = GARDENER_STATE_PATH,
    now: datetime | None = None,
) -> int | None:
    raw = _load_gardener_state(state_path).get("last_checked", "")
    if not raw:
        return None
    try:
        last_date = date.fromisoformat(str(raw)[:10])
    except ValueError:
        return None
    return (_utc_now(now).date() - last_date).days


def _is_kept_recently(
    rel_path: str,
    kept_map: dict[str, Any],
    today: date,
    snooze_days: int = KEEP_SNOOZE_DAYS,
) -> bool:
    raw = kept_map.get(rel_path)
    if not raw:
        return False
    try:
        kept_date = date.fromisoformat(str(raw)[:10])
    except ValueError:
        return False
    return (today - kept_date).days < snooze_days


def _archive_preview(rel_path: str, action: str) -> str:
    filename = Path(rel_path).name
    if action == "archive_duplicate":
        return f"Archiv/Duplikate/{filename}"
    parent = Path(rel_path).parent
    if str(parent) in {"", "."}:
        return f"Archiv/{filename}"
    return f"Archiv/{str(parent).replace(os.sep, '/')}/{filename}"


def scan_vault_hygiene(
    vault_path: str | Path,
    *,
    state_path: Path = GARDENER_STATE_PATH,
    now: datetime | None = None,
    inbox_stale_days: int = 14,
    temp_stale_days: int = 90,
) -> list[HygieneCandidate]:
    vault = Path(vault_path).expanduser().resolve()
    if not vault.is_dir():
        raise RuntimeError(f"Obsidian-Vault nicht gefunden: {vault}")

    current = _utc_now(now)
    today = current.date()
    kept_map = _load_gardener_state(state_path).get("kept", {})
    files = scan_markdown_files(vault)

    # Index active files by relative path and content hash for duplicate detection
    active_paths: dict[str, Path] = {}
    content_hashes: dict[str, list[str]] = {}
    metadata_by_path: dict[str, Any] = {}

    for path in files:
        rel_path = _relative_vault_path(path, vault)
        meta = extract_markdown_metadata(path, vault)
        metadata_by_path[rel_path] = meta
        if meta.category.casefold() == "archiv":
            continue
        active_paths[rel_path] = path
        try:
            normalized_body = re.sub(
                r"\s+",
                " ",
                path.read_text(encoding="utf-8", errors="replace").strip(),
            )
        except OSError:
            continue
        if len(normalized_body) >= 30:
            digest = hashlib.sha256(normalized_body.encode("utf-8")).hexdigest()
            content_hashes.setdefault(digest, []).append(rel_path)

    flagged: dict[str, HygieneCandidate] = {}

    # 1. Duplicate filenames like "Name (1).md" alongside "Name.md"
    for rel_path, path in active_paths.items():
        if _is_kept_recently(rel_path, kept_map, today):
            continue
        match = COPY_SUFFIX_PATTERN.match(path.stem)
        if not match:
            continue
        base_name = f"{match.group('base')}{path.suffix}"
        sibling_rel = (
            f"{str(Path(rel_path).parent).replace(os.sep, '/')}/{base_name}"
            if str(Path(rel_path).parent) not in {"", "."}
            else base_name
        )
        if sibling_rel in active_paths and sibling_rel != rel_path:
            flagged[rel_path] = HygieneCandidate(
                path=rel_path,
                reason_code="duplicate",
                detail=f"Sieht nach einer Kopie von '{sibling_rel}' aus.",
                suggested_action="archive_duplicate",
                last_modified=metadata_by_path[rel_path].last_modified,
                related_path=sibling_rel,
            )

    # 2. Exact duplicate contents
    for group in content_hashes.values():
        non_pointers = [p for p in group if not Path(p).name.startswith("_")]
        if len(non_pointers) < 2:
            continue
        ordered = sorted(non_pointers, key=lambda p: (metadata_by_path[p].last_modified, p))
        original = ordered[0]
        for dup_path in ordered[1:]:
            if dup_path in flagged or _is_kept_recently(dup_path, kept_map, today):
                continue
            flagged[dup_path] = HygieneCandidate(
                path=dup_path,
                reason_code="duplicate",
                detail=f"Inhaltsgleiches Duplikat von '{original}'.",
                suggested_action="archive_duplicate",
                last_modified=metadata_by_path[dup_path].last_modified,
                related_path=original,
            )

    # 3. Done/archived status outside Archiv, stale Inbox, stale temporary notes
    for rel_path, path in active_paths.items():
        if rel_path in flagged or _is_kept_recently(rel_path, kept_map, today):
            continue
        if path.name.startswith("_"):
            continue
        meta = metadata_by_path[rel_path]
        age_days = max(
            0,
            int((current - datetime.fromtimestamp(meta.last_modified, tz=timezone.utc)).days),
        )

        if (
            meta.status in {"erledigt", "archiviert", "archived"}
            and meta.category.casefold() not in PROTECTED_REFERENCE_CATEGORIES
        ):
            flagged[rel_path] = HygieneCandidate(
                path=rel_path,
                reason_code="done_outside_archive",
                detail=f"Trägt den Status '{meta.status}', liegt aber noch nicht im Archiv.",
                suggested_action="archive",
                last_modified=meta.last_modified,
            )
            continue

        if meta.category.casefold() == "inbox":
            if path.name.casefold() == "readme.md":
                continue
            if age_days >= inbox_stale_days:
                flagged[rel_path] = HygieneCandidate(
                    path=rel_path,
                    reason_code="stale_inbox",
                    detail=f"Liegt seit {age_days} Tagen unsortiert in der Inbox.",
                    suggested_action="archive",
                    last_modified=meta.last_modified,
                )
            continue

        name_lower = path.name.casefold()
        is_temp_category = meta.category.casefold() == "briefings"
        has_temp_keyword = any(keyword in name_lower for keyword in TEMPORARY_KEYWORDS)
        if (is_temp_category or has_temp_keyword) and age_days >= temp_stale_days:
            flagged[rel_path] = HygieneCandidate(
                path=rel_path,
                reason_code="stale_temporary",
                detail=f"Zeitbezogene Notiz, seit {age_days} Tagen unverändert.",
                suggested_action="archive",
                last_modified=meta.last_modified,
            )

    return sorted(
        flagged.values(),
        key=lambda item: (
            PRIORITY_ORDER.get(item.reason_code, 99),
            item.last_modified,
            item.path.casefold(),
        ),
    )


def _deterministic_question(index: int, candidate: HygieneCandidate) -> GardenerQuestion:
    filename = Path(candidate.path).name
    if candidate.reason_code == "duplicate":
        question = (
            f"„{filename}“ scheint doppelt zu sein (neben „{Path(candidate.related_path).name}“). "
            "Soll ich die Kopie sicher nach Archiv/Duplikate verschieben?"
        )
    elif candidate.reason_code == "done_outside_archive":
        question = (
            f"„{filename}“ steht schon auf erledigt/archiviert. "
            "Soll ich die Notiz ins Archiv verschieben?"
        )
    elif candidate.reason_code == "stale_inbox":
        question = (
            f"„{filename}“ liegt schon länger in der Inbox. "
            "Ist das Thema noch aktuell oder kann es ins Archiv?"
        )
    else:
        question = (
            f"„{filename}“ wirkt zeitlich überholt. "
            "Soll ich die Notiz ins Archiv verschieben?"
        )
    return GardenerQuestion(
        id=f"gardener-{index}",
        path=candidate.path,
        question=question,
        reason=candidate.detail,
        suggested_action=candidate.suggested_action,
        target_preview=_archive_preview(candidate.path, candidate.suggested_action),
        related_path=candidate.related_path,
    )


def _parse_json_list(text: str) -> list[dict[str, Any]] | None:
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.IGNORECASE)
    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError:
        return None
    if not isinstance(parsed, list):
        return None
    return [item for item in parsed if isinstance(item, dict)]


def generate_gardener_questions(
    candidates: list[HygieneCandidate],
    vault_path: str | Path,
    *,
    config: Config | None = None,
    max_questions: int = 5,
    mock: bool = False,
    client: Any | None = None,
) -> list[GardenerQuestion]:
    if not candidates or max_questions <= 0:
        return []

    vault = Path(vault_path).expanduser().resolve()
    shortlist = candidates[: max(max_questions, 8)]
    candidate_by_path = {item.path: item for item in shortlist}
    fallback = [
        _deterministic_question(index, item)
        for index, item in enumerate(shortlist[:max_questions], start=1)
    ]
    if mock:
        return fallback

    api_key = config.gemini_api_key if config is not None else ""
    model_name = config.helper_model if config is not None else "gemini-2.5-flash"
    if client is None:
        if not api_key:
            return fallback
        from google import genai

        client = genai.Client(api_key=api_key)

    snippets: list[dict[str, str]] = []
    for item in shortlist:
        preview = ""
        try:
            preview = (vault / item.path).read_text(encoding="utf-8", errors="replace")[:600].strip()
        except OSError:
            pass
        snippets.append(
            {
                "path": item.path,
                "reason_code": item.reason_code,
                "detail": item.detail,
                "suggested_action": item.suggested_action,
                "related_path": item.related_path,
                "preview": preview,
            }
        )

    prompt = (
        "Du bist der Aqua-Gärtner für ein persönliches Obsidian Second Brain. "
        f"Wähle aus den folgenden Kandidaten die höchstens {max_questions} sinnvollsten "
        "Aufräum-Fragen für den Nutzer aus (einfaches, freundliches Deutsch, keine Fachbegriffe). "
        "Verwende AUSSCHLIESSLICH Pfade, die exakt in der Eingabeliste stehen. "
        "Antworte ausschließlich als JSON-Liste mit Objekten: "
        '[{"path": "...", "question": "...", "reason": "...", "suggested_action": "archive"|"archive_duplicate"}].\n\n'
        f"Kandidaten:\n{json.dumps(snippets, ensure_ascii=False)}"
    )
    try:
        response = client.models.generate_content(model=model_name, contents=prompt)
        parsed = _parse_json_list(str(getattr(response, "text", None) or ""))
    except Exception as exc:
        LOGGER.warning("Gardener LLM summary failed; using deterministic fallback (%s).", type(exc).__name__)
        return fallback

    if not parsed:
        return fallback

    questions: list[GardenerQuestion] = []
    seen_paths: set[str] = set()
    for index, entry in enumerate(parsed, start=1):
        rel_path = str(entry.get("path", "")).strip()
        candidate = candidate_by_path.get(rel_path)
        if candidate is None or rel_path in seen_paths:
            continue
        seen_paths.add(rel_path)
        action = str(entry.get("suggested_action", candidate.suggested_action)).strip()
        if action not in {"archive", "archive_duplicate"}:
            action = candidate.suggested_action
        question_text = str(entry.get("question", "")).strip() or _deterministic_question(
            index, candidate
        ).question
        reason_text = str(entry.get("reason", "")).strip() or candidate.detail
        questions.append(
            GardenerQuestion(
                id=f"gardener-{len(questions) + 1}",
                path=rel_path,
                question=question_text,
                reason=reason_text,
                suggested_action=action,
                target_preview=_archive_preview(rel_path, action),
                related_path=candidate.related_path,
            )
        )
        if len(questions) >= max_questions:
            break

    return questions or fallback


def _mark_content_archived(markdown_text: str) -> str:
    normalized = markdown_text.replace("\r\n", "\n").replace("\r", "\n")
    if normalized.startswith("---\n"):
        lines = normalized.split("\n")
        for index in range(1, len(lines)):
            if lines[index].strip() == "---":
                fm_lines = lines[1:index]
                updated = False
                for fm_index, fm_line in enumerate(fm_lines):
                    if re.match(r"^\s*status\s*:", fm_line, flags=re.IGNORECASE):
                        fm_lines[fm_index] = "status: archiviert"
                        updated = True
                        break
                if not updated:
                    fm_lines.append("status: archiviert")
                return "\n".join(["---", *fm_lines, "---", *lines[index + 1 :]])
    return f"---\nstatus: archiviert\n---\n\n{normalized}"


def _safe_resolve_inside_vault(vault: Path, target: Path) -> Path:
    resolved = target.expanduser().resolve()
    try:
        resolved.relative_to(vault)
    except ValueError as exc:
        raise ValueError("Pfad liegt außerhalb des Obsidian-Vault.") from exc
    return resolved


def execute_gardener_decision(
    question: GardenerQuestion,
    decision: str,
    vault_path: str | Path,
    *,
    confirmed: bool = False,
    config: Config | None = None,
    state_path: Path = GARDENER_STATE_PATH,
    backup_dir: Path | None = None,
    mock: bool = False,
    now: datetime | None = None,
) -> GardenerActionResult:
    if decision not in {"archive", "archive_duplicate", "keep"}:
        raise ValueError("decision muss archive, archive_duplicate oder keep sein.")

    vault = Path(vault_path).expanduser().resolve()
    normalized_rel = question.path.replace("\\", "/").lstrip("/")

    if decision == "keep":
        state = _load_gardener_state(state_path)
        state.setdefault("kept", {})[normalized_rel] = _utc_now(now).date().isoformat()
        _save_gardener_state(state, state_path)
        return GardenerActionResult(
            action="keep",
            source_path=normalized_rel,
            target_path=normalized_rel,
            message=f"Gemerkt: „{Path(normalized_rel).name}“ bleibt aktiv (90 Tage Ruhe).",
        )

    if not confirmed:
        raise PermissionError("Archivieren erfordert eine ausdrückliche Bestätigung.")

    source_file = _safe_resolve_inside_vault(vault, vault / normalized_rel)
    if not source_file.is_file():
        raise FileNotFoundError(f"Notiz nicht mehr vorhanden: {normalized_rel}")

    # Automatic safety backup before moving any file
    if backup_dir is not None or not mock:
        create_vault_backup(
            vault_path=vault,
            backup_dir=backup_dir or DEFAULT_BACKUP_DIR,
            only_if_stale_hours=24,
            now=now,
        )

    preview_rel = _archive_preview(normalized_rel, decision)
    dest_file = _safe_resolve_inside_vault(vault, vault / preview_rel)
    dest_file.parent.mkdir(parents=True, exist_ok=True)
    if dest_file.exists():
        stem = dest_file.stem
        suffix = dest_file.suffix
        counter = 2
        while dest_file.exists():
            dest_file = _safe_resolve_inside_vault(
                vault,
                dest_file.with_name(f"{stem}_{counter}{suffix}"),
            )
            counter += 1

    updated_text = _mark_content_archived(source_file.read_text(encoding="utf-8"))
    dest_file.write_text(updated_text, encoding="utf-8")
    shutil.copystat(source_file, dest_file)
    source_file.unlink()

    new_rel = _relative_vault_path(dest_file, vault)
    api_key = config.gemini_api_key if config is not None else ""
    remove_single_file_from_index(normalized_rel, mock=mock)
    reindex_single_file(dest_file, vault, api_key=api_key, mock=mock)

    return GardenerActionResult(
        action=decision,
        source_path=normalized_rel,
        target_path=new_rel,
        message=f"Sicher verschoben nach {new_rel} und im Index aktualisiert.",
    )
