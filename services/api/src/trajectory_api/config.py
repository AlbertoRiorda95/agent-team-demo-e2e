"""Configuration of the api, from the environment only (.env.example)."""

import logging
import os
from collections.abc import Mapping
from dataclasses import dataclass

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8000
DEFAULT_LAUNCH_WINDOW_S = 300
DEFAULT_LOG_LEVEL = logging.INFO
LOG_LEVELS = {
    "DEBUG": logging.DEBUG,
    "INFO": logging.INFO,
    "WARNING": logging.WARNING,
    "ERROR": logging.ERROR,
    "CRITICAL": logging.CRITICAL,
}


@dataclass(frozen=True, slots=True)
class Settings:
    nats_url: str | None
    host: str
    port: int
    launch_window_s: int = DEFAULT_LAUNCH_WINDOW_S
    log_level: int = DEFAULT_LOG_LEVEL


def _integer(env: Mapping[str, str], name: str, default: int, low: int, high: int) -> int:
    raw = env.get(name, "").strip()
    try:
        value = int(raw) if raw else default
    except ValueError:
        value = low - 1
    if not low <= value <= high:
        raise ValueError(f'{name} must be an integer between {low} and {high}, got "{raw}"')
    return value


def _log_level(env: Mapping[str, str]) -> int:
    raw = env.get("API_LOG_LEVEL", "").strip()
    if not raw:
        return DEFAULT_LOG_LEVEL
    level = LOG_LEVELS.get(raw.upper())
    if level is None:
        raise ValueError(f'API_LOG_LEVEL must be one of {", ".join(LOG_LEVELS)}, got "{raw}"')
    return level


def load_settings(env: Mapping[str, str] = os.environ) -> Settings:
    """Reads NATS_URL, API_HOST, API_PORT, LAUNCH_WINDOW_S and API_LOG_LEVEL.

    Raises ValueError on a bad value. API_LOG_LEVEL (default INFO, any case).

    LAUNCH_WINDOW_S (seconds, default 300) is for tests only.
    """
    return Settings(
        nats_url=env.get("NATS_URL", "").strip() or None,
        host=env.get("API_HOST", "").strip() or DEFAULT_HOST,
        port=_integer(env, "API_PORT", DEFAULT_PORT, 1, 65535),
        launch_window_s=_integer(env, "LAUNCH_WINDOW_S", DEFAULT_LAUNCH_WINDOW_S, 1, 86400),
        log_level=_log_level(env),
    )
