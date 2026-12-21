import base64
from typing import Annotated, Any, Literal

from agent_app.errors import Model, invalid
from fastapi import APIRouter, Request
from pydantic import Field, model_validator

from . import levels, release, table, views

router = APIRouter(prefix="/v1/opencv")

Limit = Annotated[int, Field(ge=1, le=200)]
Roi = tuple[
    Annotated[int, Field(ge=0)],
    Annotated[int, Field(ge=0)],
    Annotated[int, Field(ge=1)],
    Annotated[int, Field(ge=1)],
]

class FindIn(Model):
    does: str | None = Field(
        None,
        description="What to do, in words (Japanese or English; try a few wordings).",
    )
    have: list[str] | None = Field(None, description="Value kinds at hand (info ids).")
    want: str | None = Field(None, description="The value kind wanted (an info id).")
    limit: Limit = 10

    @model_validator(mode="after")
    def something(self):
        if not (self.does or self.have or self.want):
            raise ValueError("Give does, have or want")
        return self

class PlanIn(Model):
    inputs: dict[str, dict[str, Any]] = Field(
        description='Values at hand by name: {"info", "unit", "attrs", "dtype"?, "shape"?, "range"?}.'
    )
    want: dict[str, Any] | None = Field(
        None, description="The value wanted, written the same way."
    )
    wants: dict[str, dict[str, Any]] | None = Field(
        None,
        description="Several values wanted by name, written the same way: one flow giving them"
        " all (its results name them).",
    )
    args: dict[str, dict[str, Any]] | None = Field(
        None, description="Arguments to give, by call id."
    )

    @model_validator(mode="after")
    def one_goal(self):
        if (self.want is None) == (self.wants is None):
            raise ValueError("Give want or wants (one of them)")
        return self

class RunIn(Model):
    flow: dict[str, Any] = Field(
        description="A flow (plan's flow) or plan's whole answer."
    )
    inputs: dict[str, Any] = Field(
        default_factory=dict,
        description="Inputs by the flow's input names: an image's path (from the repository"
        " root) or a value. None given: the flow is only checked.",
    )
    out_dir: str | None = Field(
        None, description="Folder to write the outputs into (under the trials' folder)."
    )

class SqlIn(Model):
    query: str = Field(description="One SELECT on the views (v_...).")
    limit: Annotated[int, Field(ge=1, le=1000)] = 200

LEVEL_KINDS = ("pending", "category", "axes", "call", "type", "parameter", "swap")

class LookIn(Model):
    path: str = Field(description="An image (or .npy) path from the repository root.")
    rois: list[Roi] = Field(
        default_factory=list,
        description="Regions to measure, [x, y, width, height] in the image's pixels.",
    )
    grid: bool = True

@router.get("/runtime")
def runtime():
    return release.describe(table.TABLES)

@router.get("/runtime/apis")
def runtime_apis(request: Request, lang: Literal["ja", "en"] | None = None):
    from agent_app.screen_words import language_of, operation_words

    english = (lang or language_of(request)) == "en"
    return release.api_index(table.TABLES, operation_words() if english else None)

@router.get("/guide")
def guide():
    return {"text": table.guide_text(levels.VARIANTS[levels.variant()])}

@router.get("/functions/{name}")
def function(name: str):
    return table.function_rows(name)

@router.get("/values")
def values(query: str | None = None, limit: Limit = 50):
    return table.value_kinds(query, limit)

@router.post("/find")
def find(body: FindIn):
    return table.find(body.does, body.have, body.want, body.limit)

@router.post("/plans")
def plans(body: PlanIn):
    return table.plan(body.inputs, body.want, body.args, body.wants)

@router.post("/runs")
def runs(body: RunIn):
    return table.run(body.flow, body.inputs, body.out_dir)

@router.post("/looks")
def looks(body: LookIn):
    png, view, data = views.look(body.path, body.rois, body.grid)
    return {"data": data, "view": view, "png": base64.b64encode(png).decode()}

@router.get("/levels/{kind}")
def level(
    kind: str, id: str | None = None, name: str | None = None, limit: Limit = 200
):
    if kind not in LEVEL_KINDS:
        raise invalid(f"Unknown level {kind}; one of {', '.join(LEVEL_KINDS)}")
    if kind not in ("category", "pending") and not id:
        raise invalid(f"type={kind} needs id")
    return levels.typed(kind, id, name, limit)

@router.get("/views")
def view_schema():
    return {"views": levels.views(levels.with_next_sql()).schema()}

@router.post("/sql")
def sql(body: SqlIn):
    return levels.views(levels.with_next_sql()).query(body.query, limit=body.limit)
