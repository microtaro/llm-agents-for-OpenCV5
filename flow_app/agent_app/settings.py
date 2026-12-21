import json
from dataclasses import dataclass

from pydantic import Field, StrictFloat, StrictInt

from .db import now
from .errors import ApiError, Model
from .screen_words import screen

@dataclass(frozen=True)
class Item:

    default: object
    low: object
    high: object

ITEMS = {
    "target_timeout_seconds": Item(600, 60, 3600),
    "max_mcp_calls": Item(40, 5, 200),

    "worker_view_max_side": Item(1024, 256, 1024),
    "mcp_tool_timeout_seconds": Item(40, 10, 600),
    "usd_to_jpy": Item(160, 1, 1000),

    "run_budget_per_image_usd": Item(2, 0.01, 100),

    "retry_count": Item(2, 0, 5),
    "retry_wait_seconds": Item(30, 5, 600),

    "run_slots": Item(2, 1, 8),

    "image_slots": Item(3, 1, 8),
    "chat_slots": Item(6, 1, 8),
    "stall_seconds": Item(180, 30, 600),

    "turn_timeout_seconds": Item(600, 60, 3600),

    "agent_model": Item("claude-opus-5-5", None, None),
    "agent_effort": Item("medium", None, None),

    "run_model": Item("claude-opus-5-5", None, None),
    "run_effort": Item("medium", None, None),

    "look_memory_mb": Item(1024, 128, 8192),
}

EFFORTS = {"agent_model": "agent_effort", "run_model": "run_effort"}

GROUPS = [
    ["models", ["agent_model", "run_model"]],
    ["cost", ["run_budget_per_image_usd", "usd_to_jpy"]],
    [
        "image",
        [
            "worker_view_max_side",
            "target_timeout_seconds",
            "max_mcp_calls",
            "mcp_tool_timeout_seconds",
        ],
    ],
    ["slots", ["run_slots", "image_slots", "chat_slots"]],
    [
        "stop",
        ["turn_timeout_seconds", "stall_seconds", "retry_count", "retry_wait_seconds"],
    ],
    ["flow", ["look_memory_mb"]],
]

def _says(key):
    """A setting's description for the API: what it does (the dictionary's, in English), and
    its range."""
    item = ITEMS[key]
    does = screen(f"settings.{key}.tip")["en"]
    span = f" ({item.low}-{item.high})" if item.low is not None else ""
    return (does + span) if does else None

class SettingsInput(Model):
    target_timeout_seconds: StrictInt | None = Field(
        None, description=_says("target_timeout_seconds")
    )
    max_mcp_calls: StrictInt | None = Field(None, description=_says("max_mcp_calls"))
    worker_view_max_side: StrictInt | None = Field(
        None, description=_says("worker_view_max_side")
    )
    mcp_tool_timeout_seconds: StrictInt | None = Field(
        None, description=_says("mcp_tool_timeout_seconds")
    )
    usd_to_jpy: StrictInt | StrictFloat | None = Field(
        None, description=_says("usd_to_jpy")
    )
    run_budget_per_image_usd: StrictInt | StrictFloat | None = Field(
        None, description=_says("run_budget_per_image_usd")
    )
    retry_count: StrictInt | None = Field(None, description=_says("retry_count"))
    retry_wait_seconds: StrictInt | None = Field(
        None, description=_says("retry_wait_seconds")
    )
    run_slots: StrictInt | None = Field(None, description=_says("run_slots"))
    image_slots: StrictInt | None = Field(None, description=_says("image_slots"))
    chat_slots: StrictInt | None = Field(None, description=_says("chat_slots"))
    stall_seconds: StrictInt | None = Field(None, description=_says("stall_seconds"))
    turn_timeout_seconds: StrictInt | None = Field(
        None, description=_says("turn_timeout_seconds")
    )
    agent_model: str | None = Field(
        None, min_length=1, max_length=80, description=_says("agent_model")
    )
    agent_effort: str | None = Field(
        None, min_length=1, max_length=20, description=_says("agent_effort")
    )
    run_model: str | None = Field(
        None, min_length=1, max_length=80, description=_says("run_model")
    )
    run_effort: str | None = Field(
        None, min_length=1, max_length=20, description=_says("run_effort")
    )
    look_memory_mb: StrictInt | None = Field(None, description=_says("look_memory_mb"))

def read_settings(db):
    stored = {
        r["key"]: json.loads(r["value_json"])
        for r in db.execute("SELECT key, value_json FROM app_settings")
    }
    values = {key: stored.get(key, item.default) for key, item in ITEMS.items()}

    for key, item in ITEMS.items():
        if item.low is not None and isinstance(values[key], int | float):
            values[key] = min(max(values[key], item.low), item.high)
    return values

def ranges():
    """The allowed range of each number, for the settings screen."""
    return {k: [i.low, i.high] for k, i in ITEMS.items() if i.low is not None}

def tool_time_limit(settings):
    """Seconds one MCP tool call may take, from app or run settings."""
    return (
        settings.get("mcp_tool_timeout_seconds")
        or ITEMS["mcp_tool_timeout_seconds"].default
    )

LIGHT_ONLY = ("claude-haiku-5-5",)

def write_settings(db, body: SettingsInput):
    changes = body.model_dump(exclude_none=True)
    for key in ("agent_model", "run_model"):
        if changes.get(key) in LIGHT_ONLY:
            raise ApiError(
                422,
                "light_model",
                "This model only judges quickly; choose another here",
                {"key": key},
            )
    for key, value in changes.items():
        low, high = ITEMS[key].low, ITEMS[key].high
        if low is not None and not low <= value <= high:
            raise ApiError(
                422,
                "invalid_setting",
                f"{key} must be between {low} and {high}",
                {"key": key, "minimum": low, "maximum": high},
            )
    with db.transaction():
        for key, value in changes.items():
            db.execute(
                "INSERT INTO app_settings(key,value_json,updated_at) VALUES(?,?,?) "
                "ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,"
                " updated_at=excluded.updated_at",
                (key, json.dumps(value), now()),
            )
    return read_settings(db)

def explained(db, group=None):

    values = read_settings(db)
    rows = []
    for name, keys in GROUPS:
        for key in keys:
            item = ITEMS[key]
            effort = EFFORTS.get(key)
            rows.append(
                {
                    "key": key,
                    "group": name,
                    "screen": screen(f"settings.{key}"),
                    "group_screen": screen(f"settings.group.{name}"),
                    "value": values[key],
                    **({"effort": values[effort]} if effort else {}),
                    "default": item.default,
                    **(
                        {"range": [item.low, item.high]} if item.low is not None else {}
                    ),
                    "does": _does(f"settings.{key}"),
                }
            )
    rows += [
        {
            "key": key,
            "group": "machine",
            "value": value,
            "does": _does(f"objects.settings.{key}"),
        }
        for key, value in {**machine(), "storage": db.storage()}.items()
    ]
    return [r for r in rows if group is None or r["group"] == group]

def machine():

    from .config import VERSION
    from .system import free_mb

    return {"version": VERSION, "free_memory_mb": free_mb()}

def _does(key):

    tip, note = screen(f"{key}.tip"), screen(f"{key}.note")
    return {
        lang: " ".join(part for part in (tip[lang], note[lang]) if part) for lang in tip
    }
