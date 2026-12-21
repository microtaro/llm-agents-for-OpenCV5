from typing import Literal

from pydantic import Field

from .errors import Model
from .settings import ITEMS

class RunSettings(Model):
    api_price_version: str | None = Field(
        None,
        description="Versioned API-equivalent price table, not subscription billing.",
    )
    model: str | None = Field(None, description="Model passed to the child CLI.")
    effort: str | None = Field(
        None, description="Reasoning effort passed to the child CLI."
    )
    tier: str | None = Field(None, description="Requested service tier.")
    cli_version: str | None = Field(None, description="Installed CLI version.")
    method: str = Field(
        "codex_exec_annotation_mcp", description="Codex or Claude Code over MCP."
    )
    target_timeout_seconds: int = Field(
        ITEMS["target_timeout_seconds"].default, description="Time limit per image."
    )
    max_mcp_calls: int = Field(
        ITEMS["max_mcp_calls"].default, description="Maximum MCP calls per image."
    )
    worker_view_max_side: int | None = Field(
        None, description="Longer side, in pixels, of the images given to the worker."
    )
    mcp_tool_timeout_seconds: int | None = Field(
        None,
        description="Time limit of one MCP tool call; null for runs started before it was a setting.",
    )
    usd_to_jpy: float | None = Field(
        None, description="Yen per US dollar for this run's yen costs."
    )
    label_colors: dict[str, str] | None = Field(
        None,
        description="The label colors when the run started; the worker sees these.",
    )
    worker_extra_instructions: str | None = Field(
        None,
        description="The shared notes this run added to the worker prompt.",
    )
    shared_revision: int | None = Field(
        None, description="The version of the shared notes this run added."
    )
    missing_reasons: dict[str, str] = Field(
        default_factory=dict, description="Why a setting is unknown."
    )

class RunModel(Model):
    model: str = Field(description="Image-capable model identifier.")
    display_name: str = Field(description="Human-readable model name.")
    efforts: list[str] = Field(description="Supported reasoning efforts.")
    default_effort: str | None = Field(
        None, description="Model-specific default effort."
    )
    speeds: list[dict] = Field(
        default_factory=list,
        description="Faster tiers to choose instead of the standard one: {id, name, description}.",
    )

class RunModels(Model):
    defaults: RunSettings = Field(description="Server defaults.")
    models: list[RunModel] = Field(
        description="Models of the usable CLIs; the first is the default (defaults.model)."
    )
    clis: dict[str, Literal["ok", "missing", "signed_out"]] = Field(
        default_factory=dict,
        description="codex / claude: ok, missing (not installed) or signed_out.",
    )
    unavailable_reason: str | None = Field(
        None, description="Why no model can run, or null."
    )
