from dataclasses import dataclass
from pathlib import Path
import os

from dotenv import dotenv_values


PROJECT_ROOT = Path(__file__).resolve().parent.parent
ENV_PATH = PROJECT_ROOT / ".env"


class ConfigError(RuntimeError):
    pass


@dataclass(frozen=True)
class Config:
    gemini_api_key: str
    gemini_model: str
    obsidian_vault_path: Path
    default_save_folder: str
    inbox_folder: str = "Inbox"
    auto_save_folders: tuple[str, ...] = ("Inbox",)
    export_dir: Path = PROJECT_ROOT / "exports"
    reranker_model: str = "ms-marco-MultiBERT-L-12"
    enable_reranker: bool = True
    memory_summary_threshold: int = 10
    memory_recent_turns: int = 8
    helper_model: str = "gemini-2.5-flash"
    model_options: tuple[str, ...] = ("gemini-2.5-flash", "gemini-2.5-pro")
    n8n_webhook_url: str = ""
    n8n_webhook_secret: str = ""


def validate_vault_path(raw_path: str | None) -> Path:
    if not raw_path:
        raise ConfigError(
            "OBSIDIAN_VAULT_PATH ist nicht gesetzt. Bitte in .env den Pfad zum "
            "Second-Brain-Vault eintragen."
        )

    vault_path = Path(raw_path).expanduser()
    try:
        exists = vault_path.exists()
        is_dir = vault_path.is_dir() if exists else False
    except PermissionError as exc:
        raise ConfigError(
            f"Obsidian-Vault ist nicht lesbar: {vault_path}\n"
            "Prüfe die macOS-Zugriffsrechte für diesen Ordner."
        ) from exc
    if not exists:
        raise ConfigError(
            f"Obsidian-Vault nicht gefunden: {vault_path}\n"
            "Prüfe, ob Google Drive Desktop gestartet und der Drive gemountet ist."
        )
    if not is_dir:
        raise ConfigError(
            f"OBSIDIAN_VAULT_PATH zeigt nicht auf einen Ordner: {vault_path}"
        )
    if not os.access(vault_path, os.R_OK | os.X_OK):
        raise ConfigError(
            f"Obsidian-Vault ist nicht lesbar: {vault_path}\n"
            "Prüfe die macOS-Zugriffsrechte für diesen Ordner."
        )

    try:
        next(vault_path.iterdir(), None)
    except PermissionError as exc:
        raise ConfigError(
            f"Obsidian-Vault kann nicht gelesen werden: {vault_path}\n"
            "Prüfe die macOS-Zugriffsrechte für diesen Ordner."
        ) from exc

    return vault_path


def load_config(env_path: str | Path = ENV_PATH) -> Config:
    values = dotenv_values(Path(env_path))

    gemini_model = (values.get("GEMINI_MODEL") or "").strip()
    if not gemini_model:
        raise ConfigError("GEMINI_MODEL ist nicht gesetzt.")

    helper_model = (
        (values.get("GEMINI_HELPER_MODEL") or "").strip()
        or "gemini-2.5-flash"
    )
    model_options = tuple(
        model.strip()
        for model in (values.get("GEMINI_MODEL_OPTIONS") or "").split(",")
        if model.strip()
    ) or ("gemini-2.5-flash", "gemini-2.5-pro")

    default_save_folder = (values.get("DEFAULT_SAVE_FOLDER") or "").strip()
    if not default_save_folder:
        raise ConfigError("DEFAULT_SAVE_FOLDER ist nicht gesetzt.")

    inbox_folder = (values.get("INBOX_FOLDER") or "Inbox").strip() or "Inbox"
    auto_save_folders = tuple(
        folder.strip()
        for folder in (values.get("AUTO_SAVE_FOLDERS") or inbox_folder).split(",")
        if folder.strip()
    ) or (inbox_folder,)
    export_dir_value = (values.get("EXPORT_DIR") or "").strip()
    export_dir = (
        Path(export_dir_value).expanduser()
        if export_dir_value
        else PROJECT_ROOT / "exports"
    )
    enable_reranker_value = (
        values.get("ENABLE_RERANKER") or "true"
    ).strip().casefold()
    if enable_reranker_value not in {"true", "false", "1", "0", "yes", "no"}:
        raise ConfigError("ENABLE_RERANKER muss true oder false sein.")

    return Config(
        gemini_api_key=(values.get("GEMINI_API_KEY") or "").strip(),
        gemini_model=gemini_model,
        obsidian_vault_path=validate_vault_path(values.get("OBSIDIAN_VAULT_PATH")),
        default_save_folder=default_save_folder,
        helper_model=helper_model,
        model_options=model_options,
        inbox_folder=inbox_folder,
        auto_save_folders=auto_save_folders,
        export_dir=export_dir,
        reranker_model=(
            (values.get("RERANKER_MODEL") or "ms-marco-MultiBERT-L-12").strip()
            or "ms-marco-MultiBERT-L-12"
        ),
        enable_reranker=enable_reranker_value in {"true", "1", "yes"},
        n8n_webhook_url=(values.get("N8N_WEBHOOK_URL") or "").strip(),
        n8n_webhook_secret=(values.get("N8N_WEBHOOK_SECRET") or "").strip(),
    )
