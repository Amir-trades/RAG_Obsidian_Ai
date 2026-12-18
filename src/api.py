from __future__ import annotations

from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import queue
import sys
import threading
from typing import Any, Callable, Iterator
from urllib.parse import quote
from uuid import uuid4

from docx import Document
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from pydantic import BaseModel

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from src.agent import run_agent_turn
from src.backup import create_vault_backup
from src import chat_storage
from src.config import Config, ConfigError, load_config
from src.gardener import (
    GARDENER_STATE_PATH,
    GardenerQuestion,
    days_since_last_check,
    execute_gardener_decision,
    generate_gardener_questions,
    record_gardener_check,
    scan_vault_hygiene,
)
from src.ingest import SYNC_STATE_PATH, reindex_single_file, sync_vault
from src.tools import (
    execute_archive_note,
    execute_note_save,
    list_vault_folders,
    propose_note_save,
    read_vault_note,
)

LOGGER = logging.getLogger(__name__)

FOCUS_OPTIONS = [
    "Allrounder",
    "System-Engineering & Projekt-Architekt",
    "Interview- & Reflexions-Coach",
]
FALLBACK_MODEL = "gemini-2.5-flash"
ALLOWED_EXPORT_EXTENSIONS = {".docx", ".md", ".txt"}
UPLOAD_TYPES = {
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".pdf",
    ".txt",
    ".md",
    ".csv",
    ".docx",
}
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
DEFAULT_FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"


@dataclass
class _MemoryUpload:
    name: str
    type: str | None
    _data: bytes

    def getvalue(self) -> bytes:
        return self._data


@dataclass
class AppRuntime:
    sync_status: str = "idle"
    sync_message: str = ""
    sync_succeeded: bool | None = None
    total_notes: int = 0
    last_synced_at: str = ""
    backup_message: str = ""
    gardener_questions: dict[str, GardenerQuestion] = field(default_factory=dict)
    gardener_status: str = ""
    chat_locks: dict[str, threading.Lock] = field(default_factory=dict)
    active_turns: dict[str, threading.Event] = field(default_factory=dict)
    sync_lock: threading.Lock = field(default_factory=threading.Lock)
    _meta_lock: threading.Lock = field(default_factory=threading.Lock)

    def get_chat_lock(self, chat_id: str) -> threading.Lock:
        with self._meta_lock:
            lock = self.chat_locks.get(chat_id)
            if lock is None:
                lock = threading.Lock()
                self.chat_locks[chat_id] = lock
            return lock

    def register_turn(self, turn_id: str) -> threading.Event:
        event = threading.Event()
        with self._meta_lock:
            self.active_turns[turn_id] = event
        return event

    def cancel_turn(self, turn_id: str) -> bool:
        with self._meta_lock:
            event = self.active_turns.get(turn_id)
            if event is None:
                return False
            event.set()
            return True

    def clear_turn(self, turn_id: str) -> None:
        with self._meta_lock:
            self.active_turns.pop(turn_id, None)


class CreateChatRequest(BaseModel):
    is_temporary: bool = False
    title: str | None = None


class RenameChatRequest(BaseModel):
    title: str


class TruncateChatRequest(BaseModel):
    from_index: int


class ApproveSaveRequest(BaseModel):
    target_folder: str
    filename: str
    content: str
    mode: str | None = None


class ArchiveProposalRequest(BaseModel):
    relative_path: str
    target_preview: str = ""
    reason: str = ""


class GardenerDecisionRequest(BaseModel):
    question_id: str
    action: str


class RegenerateRequest(BaseModel):
    model: str = FALLBACK_MODEL
    focus: str = FOCUS_OPTIONS[0]
    allow_auto_inbox_write: bool = True


class RegenerateTemporaryRequest(BaseModel):
    chat: dict[str, Any]
    model: str = FALLBACK_MODEL
    focus: str = FOCUS_OPTIONS[0]
    allow_auto_inbox_write: bool = True


def _agent_fallback_config() -> Config:
    return Config(
        gemini_api_key="",
        gemini_model=FALLBACK_MODEL,
        obsidian_vault_path=PROJECT_ROOT,
        default_save_folder="Inbox",
    )


def _format_sse(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _parse_bool_form(raw: str | bool) -> bool:
    if isinstance(raw, bool):
        return raw
    return str(raw).strip().casefold() in {"1", "true", "yes", "on"}


def _combined_sources(result: Any) -> list[dict[str, Any]]:
    return list(result.obsidian_sources) + [
        {"source_type": "web", **source}
        for source in result.web_sources
    ]


def _has_tool_side_effects(result: Any) -> bool:
    return bool(
        result.saved_notes
        or result.download_files
        or result.n8n_actions
        or result.pending_saves
        or getattr(result, "pending_archives", None)
    )


def _safe_load_config(
    config_loader: Callable[[], Config],
) -> tuple[Config | None, str]:
    try:
        return config_loader(), ""
    except (ConfigError, OSError) as exc:
        return None, str(exc)


def _available_models(config: Config | None) -> list[str]:
    return list(
        dict.fromkeys(
            [
                config.gemini_model if config else FALLBACK_MODEL,
                *(
                    config.model_options
                    if config
                    else ("gemini-2.5-flash", "gemini-2.5-pro")
                ),
                FALLBACK_MODEL,
            ]
        )
    )


def _read_indexed_note_count(sync_state_path: Path = SYNC_STATE_PATH) -> int:
    if not sync_state_path.is_file():
        return 0
    try:
        data = json.loads(sync_state_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return 0
    return len(data) if isinstance(data, dict) else 0


def _build_obsidian_uri(vault_name: str, relative_path: str) -> str:
    return (
        f"obsidian://open?vault={quote(vault_name, safe='')}"
        f"&file={quote(relative_path, safe='/')}"
    )


def _resolve_export_file(filename: str, export_dir: Path) -> Path:
    if (
        not filename
        or "/" in filename
        or "\\" in filename
        or filename in {".", ".."}
        or ".." in filename
    ):
        raise HTTPException(status_code=400, detail="Ungültiger Export-Dateiname.")
    root = export_dir.expanduser().resolve()
    candidate = root / filename
    if candidate.is_symlink():
        raise HTTPException(status_code=400, detail="Ungültiger Export-Pfad.")
    resolved = candidate.resolve()
    try:
        resolved.relative_to(root)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Ungültiger Export-Pfad.") from exc
    if resolved.parent != root or resolved.suffix.casefold() not in ALLOWED_EXPORT_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Nicht unterstützter Export-Dateityp.")
    if not resolved.is_file():
        raise HTTPException(status_code=404, detail="Export-Datei nicht gefunden.")
    return resolved


def _chat_summary(chat: dict[str, Any]) -> dict[str, Any]:
    messages = chat.get("messages", [])
    return {
        "id": str(chat.get("id", "")),
        "title": str(chat.get("title", "Neuer Chat")),
        "created_at": str(chat.get("created_at", "")),
        "updated_at": str(chat.get("updated_at", "")),
        "is_temporary": bool(chat.get("is_temporary", False)),
        "message_count": len(messages) if isinstance(messages, list) else 0,
    }


def _execute_vault_sync(runtime: AppRuntime, config: Config | None) -> dict[str, Any]:
    with runtime.sync_lock:
        if config is None:
            runtime.sync_status = "error"
            runtime.sync_succeeded = False
            runtime.sync_message = "Vault-Sync nicht verfügbar: .env-Konfiguration prüfen."
            return {
                "status": runtime.sync_status,
                "succeeded": False,
                "message": runtime.sync_message,
                "total_notes": runtime.total_notes,
                "last_synced_at": runtime.last_synced_at,
            }
        runtime.sync_status = "running"
        try:
            result = sync_vault(
                vault_path=config.obsidian_vault_path,
                api_key=config.gemini_api_key,
                mock=not bool(config.gemini_api_key),
            )
        except Exception as exc:
            detail = str(exc).splitlines()[0][:180] if str(exc) else ""
            suffix = f": {detail}" if detail else ""
            runtime.sync_status = "error"
            runtime.sync_succeeded = False
            runtime.sync_message = f"Vault-Sync fehlgeschlagen ({type(exc).__name__}){suffix}"
        else:
            runtime.total_notes = result.total_files
            runtime.last_synced_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
            if result.errors:
                first_error = result.errors[0][:160]
                runtime.sync_status = "error"
                runtime.sync_succeeded = False
                runtime.sync_message = (
                    f"Sync teilweise abgeschlossen ({result.chunks_embedded} Chunks eingebettet, "
                    f"{len(result.errors)} Fehler: {first_error})."
                )
            else:
                mode = "Mock" if not config.gemini_api_key else "Live"
                runtime.sync_status = "done"
                runtime.sync_succeeded = True
                runtime.sync_message = (
                    f"{mode}-Sync: {result.total_files} Notizen, "
                    f"{result.chunks_embedded} Chunks eingebettet, "
                    f"{result.changed_files} geändert, {result.deleted_files} gelöscht."
                )
        return {
            "status": runtime.sync_status,
            "succeeded": runtime.sync_succeeded,
            "message": runtime.sync_message,
            "total_notes": runtime.total_notes,
            "last_synced_at": runtime.last_synced_at,
        }


def _save_and_reindex_note(
    *,
    config: Config,
    target_folder: str,
    filename: str,
    content: str,
    mode: str,
) -> dict[str, Any]:
    try:
        proposal = propose_note_save(
            content=content,
            target_folder=target_folder,
            filename=filename,
            vault_path=config.obsidian_vault_path,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    normalized_mode = mode if mode in {"create", "append", "overwrite"} else "create"
    payload = {
        "content": proposal.content,
        "target_folder": proposal.target_folder,
        "filename": proposal.filename,
        "full_path": proposal.full_path,
        "mode": normalized_mode,
    }
    try:
        saved_path = execute_note_save(
            payload,
            confirmed=True,
            vault_path=config.obsidian_vault_path,
        )
    except FileExistsError as exc:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Datei existiert bereits: {proposal.target_folder}/{proposal.filename}. "
                "Bitte Dateinamen anpassen."
            ),
        ) from exc
    except (ValueError, PermissionError, OSError) as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Speichern fehlgeschlagen ({type(exc).__name__}): {exc}",
        ) from exc

    relative_path = str(
        Path(saved_path).resolve().relative_to(config.obsidian_vault_path.resolve())
    ).replace("\\", "/")
    try:
        reindex_single_file(
            Path(saved_path),
            config.obsidian_vault_path,
            api_key=config.gemini_api_key,
            mock=not bool(config.gemini_api_key),
        )
        indexed = True
    except Exception as exc:
        LOGGER.warning("Reindex after save failed (%s).", type(exc).__name__)
        indexed = False
    return {
        "path": relative_path,
        "filename": Path(saved_path).name,
        "indexed": indexed,
        "obsidian_uri": _build_obsidian_uri(config.obsidian_vault_path.name, relative_path),
    }


def create_app(
    *,
    config_loader: Callable[[], Config] = load_config,
    chats_dir: Path | None = None,
    gardener_state_path: Path | None = None,
    frontend_dist_dir: Path | None = None,
    start_background_sync: bool = True,
) -> FastAPI:
    runtime = AppRuntime(total_notes=_read_indexed_note_count())
    effective_chats_dir = chats_dir
    effective_gardener_state = gardener_state_path or GARDENER_STATE_PATH
    effective_dist = frontend_dist_dir or DEFAULT_FRONTEND_DIST

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if start_background_sync and os.environ.get("AQUA_SKIP_AUTO_SYNC") != "1":
            def _bg_sync() -> None:
                cfg, _err = _safe_load_config(config_loader)
                _execute_vault_sync(runtime, cfg)

            thread = threading.Thread(target=_bg_sync, daemon=True, name="aqua-auto-sync")
            thread.start()
        elif os.environ.get("AQUA_SKIP_AUTO_SYNC") == "1":
            runtime.sync_status = "done"
            runtime.sync_succeeded = True
            runtime.sync_message = "Auto-Sync für diesen Start deaktiviert."
        yield

    app = FastAPI(title="Aqua API", version="4.0.0", lifespan=lifespan)
    app.state.runtime = runtime
    app.state.config_loader = config_loader
    app.state.chats_dir = effective_chats_dir
    app.state.gardener_state_path = effective_gardener_state
    app.state.frontend_dist_dir = effective_dist

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://127.0.0.1:5173",
            "http://localhost:5173",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/api/bootstrap")
    def bootstrap() -> dict[str, Any]:
        config, vault_error = _safe_load_config(config_loader)
        days_ago = days_since_last_check(effective_gardener_state)
        return {
            "models": _available_models(config),
            "default_model": config.gemini_model if config else FALLBACK_MODEL,
            "focus_options": list(FOCUS_OPTIONS),
            "vault_name": config.obsidian_vault_path.name if config else "",
            "vault_available": config is not None,
            "vault_error": vault_error,
            "mock_mode": config is None or not bool(config.gemini_api_key),
            "auto_inbox_default": True,
            "default_save_folder": config.default_save_folder if config else "Inbox",
            "inbox_folder": config.inbox_folder if config else "Inbox",
            "upload_types": sorted(UPLOAD_TYPES),
            "sync": {
                "status": runtime.sync_status,
                "succeeded": runtime.sync_succeeded,
                "message": runtime.sync_message,
                "total_notes": runtime.total_notes,
                "last_synced_at": runtime.last_synced_at,
            },
            "backup": {
                "message": runtime.backup_message,
            },
            "gardener": {
                "days_since_last_check": days_ago,
                "check_recommended": days_ago is None or days_ago >= 7,
                "pending_count": len(runtime.gardener_questions),
                "status": runtime.gardener_status,
            },
        }

    # --- Chat CRUD ---

    @app.get("/api/chats")
    def api_list_chats() -> dict[str, Any]:
        chats = chat_storage.list_chats(effective_chats_dir)
        return {"chats": [_chat_summary(chat) for chat in chats]}

    @app.post("/api/chats")
    def api_create_chat(request: CreateChatRequest | None = None) -> dict[str, Any]:
        req = request or CreateChatRequest()
        chat = chat_storage.create_chat(
            title=req.title,
            is_temporary=req.is_temporary,
        )
        if not req.is_temporary:
            chat_storage.save_chat(chat, effective_chats_dir)
        return chat

    @app.get("/api/chats/{chat_id}")
    def api_get_chat(chat_id: str) -> dict[str, Any]:
        try:
            return chat_storage.load_chat(chat_id, effective_chats_dir)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.patch("/api/chats/{chat_id}")
    def api_rename_chat(chat_id: str, request: RenameChatRequest) -> dict[str, Any]:
        with runtime.get_chat_lock(chat_id):
            try:
                return chat_storage.rename_chat(chat_id, request.title, effective_chats_dir)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            except FileNotFoundError as exc:
                raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.delete("/api/chats/{chat_id}")
    def api_delete_chat(chat_id: str) -> dict[str, bool]:
        with runtime.get_chat_lock(chat_id):
            try:
                deleted = chat_storage.delete_chat(chat_id, effective_chats_dir)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not deleted:
            raise HTTPException(status_code=404, detail="Chat nicht gefunden.")
        return {"deleted": True}

    @app.post("/api/chats/{chat_id}/truncate")
    def api_truncate_chat(chat_id: str, request: TruncateChatRequest) -> dict[str, Any]:
        with runtime.get_chat_lock(chat_id):
            try:
                chat = chat_storage.load_chat(chat_id, effective_chats_dir)
                chat_storage.truncate_chat_messages(chat, request.from_index)
                chat_storage.save_chat(chat, effective_chats_dir)
                return chat
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            except FileNotFoundError as exc:
                raise HTTPException(status_code=404, detail=str(exc)) from exc

    # --- Chat Streaming, Cancel & Regenerate ---

    def _run_sse_turn(
        *,
        chat: dict[str, Any],
        prompt: str,
        model_name: str,
        focus: str,
        allow_auto_inbox_write: bool,
        uploads: list[_MemoryUpload],
        is_temporary: bool,
        regenerate: bool = False,
        extra_attachment_context: str = "",
    ) -> StreamingResponse:
        config, _err = _safe_load_config(config_loader)
        agent_config = config or _agent_fallback_config()
        mock_mode = config is None or not bool(config.gemini_api_key)
        turn_id = str(uuid4())
        chat_id = str(chat.get("id") or uuid4())
        cancel_event = runtime.register_turn(turn_id)

        messages_snapshot = list(chat.get("messages", []))
        history_messages = messages_snapshot[:-2] if regenerate else messages_snapshot
        memory_snapshot = (
            dict(chat.get("memory"))
            if isinstance(chat.get("memory"), dict)
            else {
                "summary": "",
                "pinned_facts": [],
                "summarized_until_index": 0,
                "active_artifacts": [],
            }
        )
        chat_context = {
            **chat,
            "messages": history_messages,
            "memory": memory_snapshot,
        }

        event_queue: queue.Queue[tuple[str, dict[str, Any]] | None] = queue.Queue()

        def worker() -> None:
            try:
                event_queue.put(("meta", {"turn_id": turn_id, "chat_id": chat_id}))

                def on_status(step: str) -> None:
                    event_queue.put(("status", {"step": step}))

                def on_text_chunk(chunk: str) -> None:
                    event_queue.put(("chunk", {"text": chunk}))

                result = run_agent_turn(
                    prompt=prompt,
                    chat=chat_context,
                    focus=focus,
                    model_name=model_name,
                    uploads=uploads,
                    config=agent_config,
                    allow_auto_inbox_write=allow_auto_inbox_write,
                    on_status=on_status,
                    mock=mock_mode,
                    on_text_chunk=on_text_chunk,
                    cancel_event=cancel_event,
                    extra_attachment_context=extra_attachment_context,
                )

                result_sources = _combined_sources(result)

                if result.cancelled:
                    should_persist = bool(
                        result.reply_text.strip() or _has_tool_side_effects(result)
                    )
                    if not should_persist:
                        event_queue.put(
                            (
                                "cancelled",
                                {
                                    "turn_id": turn_id,
                                    "persisted": False,
                                    "partial_text": "",
                                },
                            )
                        )
                        return

                    reply_text = (
                        result.reply_text.strip()
                        or "Generierung gestoppt (ausgeführte Aktionen wurden festgehalten)."
                    )
                    updated_chat, assistant_msg = _commit_turn(
                        chat_id=chat_id,
                        base_chat=chat,
                        chat_context=chat_context,
                        prompt=prompt,
                        uploads=uploads,
                        result=result,
                        reply_text=reply_text,
                        result_sources=result_sources,
                        is_temporary=is_temporary,
                        regenerate=regenerate,
                        cancelled=True,
                    )
                    event_queue.put(
                        (
                            "cancelled",
                            {
                                "turn_id": turn_id,
                                "persisted": True,
                                "partial_text": reply_text,
                                "message": assistant_msg,
                                "chat": updated_chat,
                            },
                        )
                    )
                    return

                updated_chat, assistant_msg = _commit_turn(
                    chat_id=chat_id,
                    base_chat=chat,
                    chat_context=chat_context,
                    prompt=prompt,
                    uploads=uploads,
                    result=result,
                    reply_text=result.reply_text,
                    result_sources=result_sources,
                    is_temporary=is_temporary,
                    regenerate=regenerate,
                    cancelled=False,
                )
                event_queue.put(
                    (
                        "done",
                        {
                            "turn_id": turn_id,
                            "message": assistant_msg,
                            "chat": updated_chat,
                        },
                    )
                )
            except Exception as exc:
                LOGGER.warning("SSE agent turn failed (%s).", type(exc).__name__)
                event_queue.put(
                    (
                        "error",
                        {
                            "turn_id": turn_id,
                            "message": str(exc) or f"Anfrage fehlgeschlagen ({type(exc).__name__}).",
                        },
                    )
                )
            finally:
                runtime.clear_turn(turn_id)
                event_queue.put(None)

        def _commit_turn(
            *,
            chat_id: str,
            base_chat: dict[str, Any],
            chat_context: dict[str, Any],
            prompt: str,
            uploads: list[_MemoryUpload],
            result: Any,
            reply_text: str,
            result_sources: list[dict[str, Any]],
            is_temporary: bool,
            regenerate: bool,
            cancelled: bool,
        ) -> tuple[dict[str, Any], dict[str, Any]]:
            baseline_len = len(messages_snapshot)

            def _apply(target: dict[str, Any]) -> dict[str, Any] | None:
                msgs = target.get("messages", [])
                if not isinstance(msgs, list):
                    msgs = []
                    target["messages"] = msgs
                chat_advanced = len(msgs) != baseline_len

                if regenerate and chat_advanced:
                    # A newer turn or truncate already modified this chat — do not
                    # pop a newer assistant message or clobber fresher memory.
                    return None

                if not chat_advanced and isinstance(chat_context.get("memory"), dict):
                    target["memory"] = chat_context["memory"]
                elif chat_advanced and isinstance(chat_context.get("memory"), dict):
                    new_artifacts = chat_context["memory"].get("active_artifacts", [])
                    if isinstance(new_artifacts, list) and isinstance(target.get("memory"), dict):
                        existing_artifacts = target["memory"].setdefault("active_artifacts", [])
                        if isinstance(existing_artifacts, list):
                            for artifact in new_artifacts:
                                if artifact not in existing_artifacts:
                                    existing_artifacts.append(artifact)

                if regenerate:
                    if msgs and msgs[-1].get("role") == "assistant":
                        msgs.pop()
                else:
                    chat_storage.add_message(
                        target,
                        "user",
                        prompt,
                        attachments_context=result.attachments_context,
                        attachment_names=[upload.name for upload in uploads],
                    )
                chat_storage.add_message(
                    target,
                    "assistant",
                    reply_text,
                    sources=result_sources,
                    downloads=result.download_files,
                    saved_notes=result.saved_notes,
                    pending_saves=result.pending_saves,
                    pending_archives=getattr(result, "pending_archives", []),
                    n8n_actions=result.n8n_actions,
                    tool_steps=result.tool_steps,
                    cancelled=cancelled,
                )
                return target["messages"][-1]

            if is_temporary or base_chat.get("is_temporary"):
                target = dict(base_chat)
                target["messages"] = list(base_chat.get("messages", []))
                target["is_temporary"] = True
                assistant_msg = _apply(target) or {}
                return target, assistant_msg

            with runtime.get_chat_lock(chat_id):
                try:
                    target = chat_storage.load_chat(chat_id, effective_chats_dir)
                except FileNotFoundError:
                    # Chat was deleted while this worker ran — never resurrect it.
                    return base_chat, {}
                assistant_msg = _apply(target)
                if assistant_msg is None:
                    return target, {}
                chat_storage.save_chat(target, effective_chats_dir)
                return target, assistant_msg

        thread = threading.Thread(target=worker, daemon=True, name=f"aqua-turn-{turn_id[:8]}")
        thread.start()

        def event_stream() -> Iterator[str]:
            while True:
                item = event_queue.get()
                if item is None:
                    break
                event_name, payload = item
                yield _format_sse(event_name, payload)

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    @app.post("/api/chat/stream")
    async def api_chat_stream(
        prompt: str = Form(""),
        chat_id: str = Form(""),
        model: str = Form(FALLBACK_MODEL),
        focus: str = Form(FOCUS_OPTIONS[0]),
        allow_auto_inbox_write: str = Form("true"),
        is_temporary: str = Form("false"),
        temporary_chat_json: str = Form(""),
        files: list[UploadFile] | None = File(default=None),
    ) -> StreamingResponse:
        temp_flag = _parse_bool_form(is_temporary)
        auto_inbox_flag = _parse_bool_form(allow_auto_inbox_write)
        prepared_uploads: list[_MemoryUpload] = []

        for upload in files or []:
            filename = Path(upload.filename or "Anhang").name
            suffix = Path(filename).suffix.casefold()
            if suffix not in UPLOAD_TYPES:
                raise HTTPException(
                    status_code=400,
                    detail=f"Dateityp nicht erlaubt: {filename}",
                )
            data = await upload.read()
            if len(data) > MAX_UPLOAD_BYTES:
                raise HTTPException(
                    status_code=400,
                    detail=f"Datei ist zu groß (max. 25 MB): {filename}",
                )
            prepared_uploads.append(
                _MemoryUpload(
                    name=filename,
                    type=upload.content_type,
                    _data=data,
                )
            )

        clean_prompt = prompt.strip()
        if not clean_prompt:
            if prepared_uploads:
                clean_prompt = "Bitte analysiere den Anhang."
            else:
                raise HTTPException(
                    status_code=400,
                    detail="Bitte eine Nachricht eingeben oder eine Datei anhängen.",
                )

        if temp_flag:
            if temporary_chat_json.strip():
                try:
                    raw_chat = json.loads(temporary_chat_json)
                except json.JSONDecodeError as exc:
                    raise HTTPException(
                        status_code=400,
                        detail="Ungültiger temporärer Chat-Zustand.",
                    ) from exc
                if not isinstance(raw_chat, dict):
                    raise HTTPException(
                        status_code=400,
                        detail="Ungültiger temporärer Chat-Zustand.",
                    )
                chat = chat_storage._migrate_chat({**raw_chat, "is_temporary": True})
            else:
                chat = chat_storage.create_chat(is_temporary=True)
                if chat_id.strip():
                    chat["id"] = chat_id.strip()
        else:
            if chat_id.strip():
                try:
                    chat = chat_storage.load_chat(chat_id.strip(), effective_chats_dir)
                except ValueError as exc:
                    raise HTTPException(status_code=400, detail=str(exc)) from exc
                except FileNotFoundError:
                    chat = chat_storage.create_chat()
                    chat_storage.save_chat(chat, effective_chats_dir)
            else:
                chat = chat_storage.create_chat()
                chat_storage.save_chat(chat, effective_chats_dir)

        return _run_sse_turn(
            chat=chat,
            prompt=clean_prompt,
            model_name=model.strip() or FALLBACK_MODEL,
            focus=focus.strip() or FOCUS_OPTIONS[0],
            allow_auto_inbox_write=auto_inbox_flag,
            uploads=prepared_uploads,
            is_temporary=temp_flag,
            regenerate=False,
        )

    @app.post("/api/chats/{chat_id}/regenerate")
    def api_regenerate_chat(
        chat_id: str,
        request: RegenerateRequest,
    ) -> StreamingResponse:
        try:
            chat = chat_storage.load_chat(chat_id, effective_chats_dir)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        messages = chat.get("messages", [])
        if (
            not isinstance(messages, list)
            or len(messages) < 2
            or messages[-1].get("role") != "assistant"
            or messages[-2].get("role") != "user"
        ):
            raise HTTPException(
                status_code=400,
                detail="Nur die letzte Assistant-Antwort kann neu generiert werden.",
            )
        user_message = messages[-2]
        prompt = str(user_message.get("content", "")).strip() or "Bitte analysiere den Anhang."
        extra_context = str(user_message.get("attachments_context", "") or "")
        return _run_sse_turn(
            chat=chat,
            prompt=prompt,
            model_name=request.model.strip() or FALLBACK_MODEL,
            focus=request.focus.strip() or FOCUS_OPTIONS[0],
            allow_auto_inbox_write=request.allow_auto_inbox_write,
            uploads=[],
            is_temporary=False,
            regenerate=True,
            extra_attachment_context=extra_context,
        )

    @app.post("/api/chat/regenerate-temporary")
    def api_regenerate_temporary(
        request: RegenerateTemporaryRequest,
    ) -> StreamingResponse:
        chat = chat_storage._migrate_chat({**request.chat, "is_temporary": True})
        messages = chat.get("messages", [])
        if (
            not isinstance(messages, list)
            or len(messages) < 2
            or messages[-1].get("role") != "assistant"
            or messages[-2].get("role") != "user"
        ):
            raise HTTPException(
                status_code=400,
                detail="Nur die letzte Assistant-Antwort kann neu generiert werden.",
            )
        user_message = messages[-2]
        prompt = str(user_message.get("content", "")).strip() or "Bitte analysiere den Anhang."
        extra_context = str(user_message.get("attachments_context", "") or "")
        return _run_sse_turn(
            chat=chat,
            prompt=prompt,
            model_name=request.model.strip() or FALLBACK_MODEL,
            focus=request.focus.strip() or FOCUS_OPTIONS[0],
            allow_auto_inbox_write=request.allow_auto_inbox_write,
            uploads=[],
            is_temporary=True,
            regenerate=True,
            extra_attachment_context=extra_context,
        )

    @app.post("/api/chat/cancel/{turn_id}")
    def api_cancel_turn(turn_id: str) -> dict[str, bool]:
        return {"cancelled": runtime.cancel_turn(turn_id)}

    # --- Save Proposals ---

    @app.post("/api/chats/{chat_id}/saves/{proposal_id}/approve")
    def api_approve_save(
        chat_id: str,
        proposal_id: str,
        request: ApproveSaveRequest,
    ) -> dict[str, Any]:
        config, vault_error = _safe_load_config(config_loader)
        if config is None:
            raise HTTPException(
                status_code=400,
                detail=vault_error or "Vault-Konfiguration fehlt.",
            )
        with runtime.get_chat_lock(chat_id):
            try:
                chat = chat_storage.load_chat(chat_id, effective_chats_dir)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            except FileNotFoundError as exc:
                raise HTTPException(status_code=404, detail=str(exc)) from exc

            target_message: dict[str, Any] | None = None
            target_proposal: dict[str, Any] | None = None
            for message in chat.get("messages", []):
                if not isinstance(message, dict):
                    continue
                for item in message.get("pending_saves", []):
                    if isinstance(item, dict) and item.get("proposal_id") == proposal_id:
                        target_message = message
                        target_proposal = item
                        break
                if target_proposal is not None:
                    break

            if target_message is None or target_proposal is None:
                raise HTTPException(
                    status_code=404,
                    detail="Der Speichervorschlag ist nicht mehr verfügbar.",
                )

            mode = request.mode or str(target_proposal.get("mode", "create"))
            saved_note = _save_and_reindex_note(
                config=config,
                target_folder=request.target_folder,
                filename=request.filename,
                content=request.content,
                mode=mode,
            )
            target_message.setdefault("saved_notes", []).append(saved_note)
            target_message["pending_saves"] = [
                item
                for item in target_message.get("pending_saves", [])
                if not isinstance(item, dict) or item.get("proposal_id") != proposal_id
            ]
            chat_storage.save_chat(chat, effective_chats_dir)
            return {"saved_note": saved_note, "chat": chat}

    @app.post("/api/chats/{chat_id}/saves/{proposal_id}/discard")
    def api_discard_save(chat_id: str, proposal_id: str) -> dict[str, Any]:
        with runtime.get_chat_lock(chat_id):
            try:
                chat = chat_storage.load_chat(chat_id, effective_chats_dir)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            except FileNotFoundError as exc:
                raise HTTPException(status_code=404, detail=str(exc)) from exc

            found = False
            for message in chat.get("messages", []):
                if not isinstance(message, dict):
                    continue
                pending = message.get("pending_saves", [])
                new_pending = [
                    item
                    for item in pending
                    if not isinstance(item, dict) or item.get("proposal_id") != proposal_id
                ]
                if len(new_pending) != len(pending):
                    message["pending_saves"] = new_pending
                    found = True
                    break
            if not found:
                raise HTTPException(
                    status_code=404,
                    detail="Der Speichervorschlag ist nicht mehr verfügbar.",
                )
            chat_storage.save_chat(chat, effective_chats_dir)
            return {"discarded": True, "chat": chat}

    @app.post("/api/vault/save-proposal")
    def api_save_temporary_proposal(request: ApproveSaveRequest) -> dict[str, Any]:
        config, vault_error = _safe_load_config(config_loader)
        if config is None:
            raise HTTPException(
                status_code=400,
                detail=vault_error or "Vault-Konfiguration fehlt.",
            )
        saved_note = _save_and_reindex_note(
            config=config,
            target_folder=request.target_folder,
            filename=request.filename,
            content=request.content,
            mode=request.mode or "create",
        )
        return {"saved_note": saved_note}

    # --- Archive Proposals ---

    @app.post("/api/chats/{chat_id}/archives/{proposal_id}/approve")
    def api_approve_archive(chat_id: str, proposal_id: str) -> dict[str, Any]:
        config, vault_error = _safe_load_config(config_loader)
        if config is None:
            raise HTTPException(
                status_code=400,
                detail=vault_error or "Vault-Konfiguration fehlt.",
            )
        with runtime.get_chat_lock(chat_id):
            try:
                chat = chat_storage.load_chat(chat_id, effective_chats_dir)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            except FileNotFoundError as exc:
                raise HTTPException(status_code=404, detail=str(exc)) from exc

            target_message: dict[str, Any] | None = None
            target_proposal: dict[str, Any] | None = None
            for message in chat.get("messages", []):
                if not isinstance(message, dict):
                    continue
                for item in message.get("pending_archives", []):
                    if isinstance(item, dict) and item.get("proposal_id") == proposal_id:
                        target_message = message
                        target_proposal = item
                        break
                if target_proposal is not None:
                    break

            if target_message is None or target_proposal is None:
                raise HTTPException(
                    status_code=404,
                    detail="Der Archiv-Vorschlag ist nicht mehr verfügbar.",
                )

            try:
                archived = execute_archive_note(
                    target_proposal,
                    confirmed=True,
                    vault_path=config.obsidian_vault_path,
                    config=config,
                    mock=not bool(config.gemini_api_key),
                )
            except (OSError, PermissionError, ValueError) as exc:
                raise HTTPException(
                    status_code=400,
                    detail=f"Archivieren fehlgeschlagen ({type(exc).__name__}): {exc}",
                ) from exc

            archived_record = {
                "source_path": archived["source_path"],
                "target_path": archived["target_path"],
            }
            target_message.setdefault("archived_notes", []).append(archived_record)
            target_message["pending_archives"] = [
                item
                for item in target_message.get("pending_archives", [])
                if not isinstance(item, dict) or item.get("proposal_id") != proposal_id
            ]
            chat_storage.save_chat(chat, effective_chats_dir)
            return {
                "archived_note": archived_record,
                "message": archived["message"],
                "chat": chat,
            }

    @app.post("/api/chats/{chat_id}/archives/{proposal_id}/discard")
    def api_discard_archive(chat_id: str, proposal_id: str) -> dict[str, Any]:
        with runtime.get_chat_lock(chat_id):
            try:
                chat = chat_storage.load_chat(chat_id, effective_chats_dir)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
            except FileNotFoundError as exc:
                raise HTTPException(status_code=404, detail=str(exc)) from exc

            found = False
            for message in chat.get("messages", []):
                if not isinstance(message, dict):
                    continue
                pending = message.get("pending_archives", [])
                new_pending = [
                    item
                    for item in pending
                    if not isinstance(item, dict) or item.get("proposal_id") != proposal_id
                ]
                if len(new_pending) != len(pending):
                    message["pending_archives"] = new_pending
                    found = True
                    break
            if not found:
                raise HTTPException(
                    status_code=404,
                    detail="Der Archiv-Vorschlag ist nicht mehr verfügbar.",
                )
            chat_storage.save_chat(chat, effective_chats_dir)
            return {"discarded": True, "chat": chat}

    @app.post("/api/vault/archive-proposal")
    def api_archive_temporary_proposal(request: ArchiveProposalRequest) -> dict[str, Any]:
        config, vault_error = _safe_load_config(config_loader)
        if config is None:
            raise HTTPException(
                status_code=400,
                detail=vault_error or "Vault-Konfiguration fehlt.",
            )
        try:
            archived = execute_archive_note(
                {
                    "relative_path": request.relative_path,
                    "target_preview": request.target_preview,
                    "reason": request.reason,
                },
                confirmed=True,
                vault_path=config.obsidian_vault_path,
                config=config,
                mock=not bool(config.gemini_api_key),
            )
        except (OSError, PermissionError, ValueError) as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Archivieren fehlgeschlagen ({type(exc).__name__}): {exc}",
            ) from exc
        return {
            "archived_note": {
                "source_path": archived["source_path"],
                "target_path": archived["target_path"],
            },
            "message": archived["message"],
        }

    # --- Vault ---

    @app.get("/api/vault/status")
    def api_vault_status() -> dict[str, Any]:
        return {
            "status": runtime.sync_status,
            "succeeded": runtime.sync_succeeded,
            "message": runtime.sync_message,
            "total_notes": runtime.total_notes,
            "last_synced_at": runtime.last_synced_at,
            "backup_message": runtime.backup_message,
        }

    @app.post("/api/vault/sync")
    def api_vault_sync() -> dict[str, Any]:
        config, _err = _safe_load_config(config_loader)
        return _execute_vault_sync(runtime, config)

    @app.post("/api/vault/backup")
    def api_vault_backup() -> dict[str, Any]:
        config, vault_error = _safe_load_config(config_loader)
        if config is None:
            raise HTTPException(
                status_code=400,
                detail=vault_error or "Vault-Backup nicht verfügbar: .env-Konfiguration prüfen.",
            )
        try:
            backup = create_vault_backup(config.obsidian_vault_path)
        except Exception as exc:
            runtime.backup_message = f"Backup fehlgeschlagen ({type(exc).__name__})."
            raise HTTPException(status_code=500, detail=runtime.backup_message) from exc
        size_mb = backup.size_bytes / (1024 * 1024)
        runtime.backup_message = (
            f"Backup gespeichert: {backup.backup_path.name} "
            f"({backup.file_count} Dateien, {size_mb:.2f} MB)"
        )
        return {
            "created": backup.created,
            "filename": backup.backup_path.name,
            "file_count": backup.file_count,
            "size_bytes": backup.size_bytes,
            "message": runtime.backup_message,
        }

    @app.get("/api/vault/folders")
    def api_vault_folders() -> dict[str, list[str]]:
        config, vault_error = _safe_load_config(config_loader)
        if config is None:
            raise HTTPException(
                status_code=400,
                detail=vault_error or "Vault nicht konfiguriert.",
            )
        return {"folders": list_vault_folders(config.obsidian_vault_path)}

    @app.get("/api/vault/note")
    def api_vault_note(path: str = Query(..., min_length=1)) -> dict[str, Any]:
        config, vault_error = _safe_load_config(config_loader)
        if config is None:
            raise HTTPException(
                status_code=400,
                detail=vault_error or "Vault nicht konfiguriert.",
            )
        try:
            note = read_vault_note(
                path,
                vault_path=config.obsidian_vault_path,
                max_chars=24_000,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        note["obsidian_uri"] = _build_obsidian_uri(
            config.obsidian_vault_path.name,
            str(note["path"]),
        )
        return note

    # --- Exports ---

    def _export_dir() -> Path:
        config, _err = _safe_load_config(config_loader)
        return config.export_dir if config is not None else PROJECT_ROOT / "exports"

    @app.get("/api/exports")
    def api_list_exports() -> dict[str, Any]:
        root = _export_dir().expanduser().resolve()
        if not root.is_dir():
            return {"exports": []}
        items: list[dict[str, Any]] = []
        for entry in root.iterdir():
            if (
                not entry.is_file()
                or entry.is_symlink()
                or entry.suffix.casefold() not in ALLOWED_EXPORT_EXTENSIONS
            ):
                continue
            stat = entry.stat()
            items.append(
                {
                    "filename": entry.name,
                    "file_type": entry.suffix.casefold().lstrip("."),
                    "size_bytes": stat.st_size,
                    "modified_at": datetime.fromtimestamp(
                        stat.st_mtime,
                        tz=timezone.utc,
                    ).isoformat(timespec="seconds"),
                    "download_url": f"/api/exports/{quote(entry.name, safe='')}",
                }
            )
        items.sort(key=lambda item: item["modified_at"], reverse=True)
        return {"exports": items}

    @app.get("/api/exports/{filename}/preview")
    def api_preview_export(filename: str) -> dict[str, Any]:
        resolved = _resolve_export_file(filename, _export_dir())
        suffix = resolved.suffix.casefold()
        if suffix == ".docx":
            doc = Document(resolved)
            lines = [p.text for p in doc.paragraphs if p.text.strip()]
            for table in doc.tables:
                for row in table.rows:
                    cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
                    if cells:
                        lines.append(" | ".join(cells))
            full_text = "\n\n".join(lines)
        else:
            full_text = resolved.read_text(encoding="utf-8", errors="replace")
        truncated = len(full_text) > 20_000
        return {
            "filename": resolved.name,
            "file_type": suffix.lstrip("."),
            "content": full_text[:20_000],
            "truncated": truncated,
        }

    @app.get("/api/exports/{filename}")
    def api_download_export(filename: str) -> FileResponse:
        resolved = _resolve_export_file(filename, _export_dir())
        return FileResponse(path=resolved, filename=resolved.name)

    # --- Brain-Gärtner ---

    @app.get("/api/gardener/status")
    def api_gardener_status() -> dict[str, Any]:
        days_ago = days_since_last_check(effective_gardener_state)
        config, _err = _safe_load_config(config_loader)
        vault_name = config.obsidian_vault_path.name if config else ""
        questions_payload = [
            {
                **asdict(q),
                "obsidian_uri": _build_obsidian_uri(vault_name, q.path) if vault_name else "",
                "related_obsidian_uri": (
                    _build_obsidian_uri(vault_name, q.related_path)
                    if vault_name and q.related_path
                    else ""
                ),
            }
            for q in runtime.gardener_questions.values()
        ]
        return {
            "days_since_last_check": days_ago,
            "check_recommended": days_ago is None or days_ago >= 7,
            "status": runtime.gardener_status,
            "total_notes": runtime.total_notes,
            "questions": questions_payload,
        }

    @app.post("/api/gardener/scan")
    def api_gardener_scan() -> dict[str, Any]:
        config, vault_error = _safe_load_config(config_loader)
        if config is None:
            raise HTTPException(
                status_code=400,
                detail=vault_error or "Vault-Konfiguration fehlt.",
            )
        try:
            candidates = scan_vault_hygiene(
                config.obsidian_vault_path,
                state_path=effective_gardener_state,
            )
            record_gardener_check(effective_gardener_state)
            questions = generate_gardener_questions(
                candidates,
                config.obsidian_vault_path,
                config=config,
                max_questions=5,
                mock=not bool(config.gemini_api_key),
            )
        except Exception as exc:
            runtime.gardener_status = f"Prüfung fehlgeschlagen ({type(exc).__name__})."
            raise HTTPException(status_code=500, detail=runtime.gardener_status) from exc

        runtime.gardener_questions = {q.id: q for q in questions}
        if not questions:
            runtime.gardener_status = "Alles sauber – aktuell keine Aufräum-Vorschläge."
        else:
            runtime.gardener_status = (
                f"{len(candidates)} Auffälligkeiten gefunden · {len(questions)} Fragen bereit."
            )
        return api_gardener_status()

    @app.post("/api/gardener/decide")
    def api_gardener_decide(request: GardenerDecisionRequest) -> dict[str, Any]:
        config, vault_error = _safe_load_config(config_loader)
        if config is None:
            raise HTTPException(
                status_code=400,
                detail=vault_error or "Vault-Konfiguration fehlt.",
            )
        question = runtime.gardener_questions.get(request.question_id)
        if question is None:
            raise HTTPException(status_code=404, detail="Gärtner-Vorschlag nicht gefunden.")
        try:
            result = execute_gardener_decision(
                question,
                request.action,
                config.obsidian_vault_path,
                confirmed=True,
                config=config,
                state_path=effective_gardener_state,
                mock=not bool(config.gemini_api_key),
            )
        except (ValueError, PermissionError, OSError) as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Aktion fehlgeschlagen ({type(exc).__name__}): {exc}",
            ) from exc
        runtime.gardener_questions.pop(request.question_id, None)
        return {
            "action": result.action,
            "source_path": result.source_path,
            "target_path": result.target_path,
            "message": result.message,
            "remaining_count": len(runtime.gardener_questions),
        }

    # --- Frontend Static SPA Serving ---

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_frontend(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API-Endpunkt nicht gefunden.")

        dist_root = effective_dist.expanduser().resolve()
        index_file = dist_root / "index.html"
        if not index_file.is_file():
            return HTMLResponse(
                content=(
                    "<!doctype html><html lang='de'><body style='background:#000;color:#f8fafc;"
                    "font-family:-apple-system,sans-serif;padding:48px;'>"
                    "<h2>Aqua V4 Frontend noch nicht gebaut</h2>"
                    "<p>Bitte einmalig im Projektordner ausführen:</p>"
                    "<pre style='background:#0b0d12;padding:12px;border-radius:8px;'>"
                    "cd frontend &amp;&amp; npm install &amp;&amp; npm run build</pre>"
                    "</body></html>"
                ),
                status_code=503,
            )

        clean_rel = full_path.lstrip("/")
        if clean_rel:
            candidate = (dist_root / clean_rel).resolve()
            try:
                candidate.relative_to(dist_root)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail="Ungültiger Pfad.") from exc
            if candidate.is_file() and not candidate.is_symlink():
                return FileResponse(candidate)

        return FileResponse(index_file)

    return app


app = create_app()
