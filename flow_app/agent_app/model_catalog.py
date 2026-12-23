import json
import os
import re
from pathlib import Path

CLAUDE_MODELS = {
    "claude-opus-5-5": "Claude Opus 5.5",
    "claude-opus-5-6": "Claude Opus 5.6",
    "claude-sonnet-5-6": "Claude Sonnet 5.6",
    "claude-sonnet-5-5": "Claude Sonnet 5.5",

    "claude-haiku-5-5": "Claude Haiku 5.5",
}

CLAUDE_FAST = ("claude-opus-5-5",)
CLAUDE_56 = ("claude-opus-5-6", "claude-sonnet-5-6")

WORKER_VIEW_MAX_SIDE = 1568
WORKER_VIEW_MAX_PIXELS = 1_150_000

def claude_models(version=None):
    """Exclude 5.6 on known older CLIs (code.claude.com/docs/en/model-config)."""
    parsed = re.search(r"\b(\d+)\.(\d+)\.(\d+)\b", version or "")
    older = parsed and tuple(map(int, parsed.groups())) < (2, 1, 354)
    return [
        {
            "model": model,
            "display_name": name,
            "efforts": ["low", "medium", "high", "xhigh", "max"],
            "default_effort": "medium",
            "speeds": [
                {"id": "fast", "name": "Fast", "description": "Claude Code fast mode"}
            ]
            if model in CLAUDE_FAST
            else [],
        }
        for model, name in CLAUDE_MODELS.items()
        if not (older and model in CLAUDE_56)
    ]


def codex_models():
    """Image-capable public Codex models and efforts from the CLI's catalog cache."""
    models = []
    path = (
        Path(os.environ.get("CODEX_HOME", str(Path.home() / ".codex")))
        / "models_cache.json"
    )
    try:
        cached = json.loads(path.read_text(encoding="utf-8"))
        for entry in cached["models"]:
            if entry.get("visibility") != "list" or "image" not in entry.get(
                "input_modalities", []
            ):
                continue
            slug = entry["slug"]

            if (
                re.match(r"^gpt-5(?:[.-]|$)", slug)
                or slug == "gpt-6-sol"
                or "luna" in slug
            ):
                continue
            efforts = [e["effort"] for e in entry["supported_reasoning_levels"]]
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}", slug):
                continue
            if not efforts or any(
                not re.fullmatch(r"[a-z][a-z0-9_-]{0,31}", e) for e in efforts
            ):
                continue
            models.append(
                {
                    "model": slug,
                    "display_name": entry.get("display_name") or slug,
                    "efforts": efforts,
                    "default_effort": entry.get("default_reasoning_level"),

                    "speeds": [
                        {
                            "id": tier["id"],
                            "name": tier.get("name") or tier["id"],
                            "description": tier.get("description") or "",
                        }
                        for tier in entry.get("service_tiers") or []
                        if isinstance(tier, dict) and tier.get("id")
                    ],
                }
            )
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return []
    return models

API_PRICE_VERSION = "openai-api-2026-11-18"

LEGACY_API_PRICE_VERSION = "openai-api-2026-09-23"
API_PRICE_URL = "https://developers.openai.com/api/docs/pricing"

_OPENAI_2026_09_23 = {
    "gpt-6-astra": ("10", "1", "12.50", "50"),
    "gpt-6-sol": ("2", "0.20", "2.50", "10"),
    "gpt-6-luna": ("0.10", "0.01", "0.125", "0.50"),
    "gpt-5.6-sol": ("4", "0.40", "5", "20"),
    "gpt-5.6-terra": ("2", "0.20", "2.50", "12"),
    "gpt-5.6-luna": ("0.20", "0.02", "0.25", "1.20"),
}
_OPENAI_2026_09_30 = {**_OPENAI_2026_09_23, "gpt-6.1-sol": ("2", "0.10", "2.50", "10")}

_OPENAI_2026_10_27 = {**_OPENAI_2026_09_30, "gpt-6.1-terra": ("1", "0.05", "1.25", "5")}
API_RATES = {
    LEGACY_API_PRICE_VERSION: _OPENAI_2026_09_23,
    "openai-api-2026-09-30": _OPENAI_2026_09_30,
    "openai-api-2026-10-27": _OPENAI_2026_10_27,

    API_PRICE_VERSION: {
        **_OPENAI_2026_10_27,
        "gpt-6.2-astra": ("8", "0.40", "10", "40"),
        "gpt-6.2-sol": ("2", "0.10", "2.50", "10"),
    },
}

CLAUDE_PRICE_VERSION = "anthropic-api-2026-12-22"
CLAUDE_PRICE_URL = "https://platform.claude.com/docs/en/about-claude/pricing"
_CLAUDE_OPUS_5_5 = {
    "input": "4",
    "output": "20",
    "cache_read": "0.20",
    "cache_write_5m": "5",
    "cache_write_1h": "8",
}
_CLAUDE_2026_10_08 = {
    "claude-opus-5-5": _CLAUDE_OPUS_5_5,
    "claude-sonnet-5-5": {
        "input": "2",
        "output": "10",
        "cache_read": "0.10",
        "cache_write_5m": "2.50",
        "cache_write_1h": "4",
    },
    "claude-haiku-5-5": {
        "input": "0.10",
        "output": "0.50",
        "cache_read": "0.01",
        "cache_write_5m": "0.125",
        "cache_write_1h": "0.20",
        "prompt_up_to": "100000",
    },
}
CLAUDE_RATES = {
    "anthropic-api-2026-09-23": {"claude-opus-5-5": _CLAUDE_OPUS_5_5},
    "anthropic-api-2026-09-29": {
        "claude-opus-5-5": _CLAUDE_OPUS_5_5,
        "claude-sonnet-5-5": {
            "input": "2",
            "output": "10",
            "cache_read": "0.20",
            "cache_write_5m": "2.50",
            "cache_write_1h": "4",
        },
    },
    "anthropic-api-2026-10-08": _CLAUDE_2026_10_08,
    CLAUDE_PRICE_VERSION: {
        **_CLAUDE_2026_10_08,
        "claude-opus-5-6": _CLAUDE_OPUS_5_5,
        "claude-sonnet-5-6": _CLAUDE_2026_10_08["claude-sonnet-5-5"],
    },
}
