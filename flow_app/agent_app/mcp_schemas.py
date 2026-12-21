from typing import Generic, Literal, TypeVar

from pydantic import Field

from .errors import Model

class Seen(Model):

    view_id: str = Field(
        description="This image's number: give it as coordinate_view_id (view_id) with"
        " coordinates measured on it."
    )
    image_id: str = Field(description="Image shown.")
    output_size: tuple[int, int] = Field(description="[width, height] of this image.")
    shrunk: bool = Field(
        description="true: this image has fewer pixels than the part of the original it"
        " shows; a crop small enough comes back not shrunk."
    )
    drawn: list[dict] = Field(
        description="What is drawn on it (id or label, attributes), each geometry in this"
        " image's pixels."
    )

def measured(view_id, geometries, what):

    if view_id is None and any(g is not None for g in geometries):
        raise ValueError(
            f"{what}: give the view_id of the image you measured on; coordinates are in its"
            " pixels"
        )

class ToolError(Model):
    code: str = Field(description="Original API error code or an MCP-side code.")
    message: str = Field(description="Failure and recovery context.")
    details: dict = Field(default_factory=dict, description="API error details.")

Payload = TypeVar("Payload")

class Envelope(Model, Generic[Payload]):
    ok: bool = Field(description="True only when the whole operation succeeded.")
    turn_time: dict | None = Field(
        None,
        exclude_if=lambda value: value is None,
        description="Active worker only. Seconds left for this reply and phase: work, finish or report.",
    )
    save_status: Literal["not_attempted", "saved", "unknown"] = Field(
        description="saved: the write committed, even if a later step failed; not_attempted: nothing was written; unknown: read state before retrying a write."
    )
    data: Payload | None = Field(None, description="Result of the operation.")
    view: Seen | None = Field(None, description="The returned image, if any.")
    whole: Seen | None = Field(
        None,
        description="After a write whose view is a crop: the whole image too.",
    )
    reference_views: list[Seen] = Field(
        default_factory=list,
        description="task_get only: one image per reference, its example objects drawn, in refs order.",
    )
    error: ToolError | None = Field(None, description="Structured failure.")
    next_actions: list[str] = Field(description="Tool names to use next.")
