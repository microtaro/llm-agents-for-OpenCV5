import hashlib
import json
import math
from typing import Annotated, ClassVar, Literal

from pydantic import Field, StringConstraints, field_validator, model_validator

from .datasets import dataset_row
from .db import encoded, now
from .errors import ApiError, Model, invalid, not_found
from .label_library import key_of, register, with_library
from .shapes import LABEL_MAX
from .usage import empty, origin_of, version_usage

MAX_LABELS = 100
MAX_DESCRIPTION = 500
MAX_ATTRIBUTES = 20
MAX_CHOICES = 50
MAX_TEXT = 8000
MAX_GOAL = 2000
MAX_WHY = 1000
MAX_ACCEPTANCE = 30

ACCEPTANCE_UNITS = {
    "found": None,
    "size": "px",
    "length": "px",
    "count": "count",
    "nothing": None,
    "offset": "px",
    "cover": "%",
    "gap": "px",
    "extra": "px",
    "closed": None,
    "person": None,
}
OUTLINE_KINDS = ("offset", "cover", "gap", "extra", "closed")

Scope = Literal["image", "group"]

class AttributeDefinition(Model):
    name: str = Field(description="Unique within its label; 1 to 32 characters.")
    type: Literal["text", "number", "choice"]
    choices: (
        Annotated[
            list[Annotated[str, Field(min_length=1, max_length=64)]],
            Field(max_length=MAX_CHOICES),
        ]
        | None
    ) = Field(
        None, description="The values a choice attribute allows; only for choice."
    )
    description: str = Field("", max_length=MAX_DESCRIPTION)
    scope: Scope = Field(
        "image",
        description="image: a master's value checks only its own image; group: also the other images of its subset.",
    )

    defined_by: Literal["plan", "flow"] = Field(
        "plan",
        description="flow: the values are names the flow gives to what its processing yields:"
        " each value is one way of the flow's steps (table calls and their arguments), its"
        " result named label[attribute=value]; the plan lists none (type text, no choices),"
        " the samples carry none. Use it for a kind or class the person wants told apart"
        " without naming the kinds themselves; never name kinds by looking at the images."
        " plan: the values are the plan's (the person's words, a choice's choices).",
    )

    @field_validator("name")
    @classmethod
    def name_length(cls, value):
        value = value.strip()
        if not 1 <= len(value) <= 32:
            raise ValueError("attribute name must contain 1 to 32 characters")
        return value

class LabelDefinition(Model):
    id: str | None = Field(
        None,
        description="The library label's id (the same label in every dataset); leave it out"
        " for a label not in the plan yet: a name the library has is that label, else the"
        " server gives a new one.",
        max_length=40,
    )
    name: str = Field(description=f"Label, trimmed; 1 to {LABEL_MAX} characters.")
    shape: Literal["bbox", "polygon", "image"] = Field(
        description="bbox, polygon, or image: one answer for the whole image (VQA), its questions as attributes, saved as a box over the whole image."
    )
    parent: str | None = Field(
        None,
        description="The label this one is part of, by name: an object of it is inside an"
        " object of the parent (a band in its box). Not a kind of the parent.",
    )
    description: str = Field("", max_length=MAX_DESCRIPTION)
    attributes: Annotated[
        list[AttributeDefinition], Field(max_length=MAX_ATTRIBUTES)
    ] = Field(default_factory=list)
    scope: Scope = Field(
        "image",
        description="image: a master's position checks only its own image; group: also the other images of its subset.",
    )

    @field_validator("name")
    @classmethod
    def name_length(cls, value):
        value = value.strip()
        if not 1 <= len(value) <= LABEL_MAX:
            raise ValueError(
                f"label must contain 1 to {LABEL_MAX} characters after trimming"
            )
        return value

class AcceptanceRule(Model):

    id: str | None = Field(
        None,
        max_length=20,
        description="The rule's id (acc-...); leave it out for a new rule: the server gives one.",
    )
    words: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)
    ] = Field(description="The rule as the person reads it.")
    kind: Literal[
        "found",
        "size",
        "length",
        "count",
        "nothing",
        "offset",
        "cover",
        "gap",
        "extra",
        "closed",
        "person",
    ] = Field(
        description="found: the samples' objects are found; size: a lump this many px (its"
        " smaller side) and up is found; length: a long thin thing this long and up is found as"
        " one; count: boxes on an image, at most; nothing: no object on the images given;"
        " offset: an outline within this many px of the sample's; cover: one line covers this %"
        " of the sample's outline; gap: no break longer than this; extra: no line farther than"
        " this from the sample's; closed: a closed thing's outline goes round once; person: a"
        " person judges the words by looking."
    )
    label: str | None = Field(
        None, description="The plan's label it is about, by name; none for person."
    )
    value: float | None = Field(
        None,
        ge=0,
        description="The number, in the kind's unit: px for size, length, offset, gap and extra;"
        " % for cover; count for count. None for found, nothing, closed and person.",
    )
    images: Annotated[list[str], Field(max_length=20)] = Field(
        default_factory=list,
        description="Image ids it is shown on: the samples its number was measured from, or"
        " the images that are to show nothing.",
    )
    judged_by: Literal["flow", "person"] = Field(
        "flow",
        description="flow: decided from the flow's results; person: a person looks.",
    )
    why: str = Field(
        "",
        max_length=300,
        description="How the number was chosen (e.g. half of the smallest sample's side, 34 px).",
    )

    @field_validator("value")
    @classmethod
    def finite(cls, value):
        if value is not None and not math.isfinite(value):
            raise ValueError("value must be a finite number")
        return value

def check_acceptance(rules, definitions):
    """A plan's rules against its labels: each rule's label is the plan's and of a shape the
    rule judges (an outline's rules a polygon's), its number given when its kind takes one and
    not when it takes none."""
    shapes = {d["name"]: d["shape"] for d in definitions}
    problems = []
    for i, rule in enumerate(rules):
        where = f"acceptance[{i}]"
        kind, label, value = rule["kind"], rule.get("label"), rule.get("value")
        unit = ACCEPTANCE_UNITS[kind]
        if kind == "person":
            if rule.get("judged_by") != "person":
                problems.append(f"{where}: a person rule is judged by a person")
        elif label is None:
            problems.append(f"{where}: {kind} is about a label: give label")
        elif label not in shapes:
            problems.append(f"{where}: {label!r} is no label of the plan")
        elif shapes[label] == "image":
            problems.append(
                f"{where}: {label!r} is a whole-image label; judge it with person"
            )
        elif kind in OUTLINE_KINDS and shapes[label] != "polygon":
            problems.append(
                f"{where}: {kind} judges an outline; {label!r} is drawn as {shapes[label]}"
            )
        if unit is None and value is not None:
            problems.append(f"{where}: {kind} takes no number")
        if unit is not None and value is None:
            problems.append(f"{where}: {kind} takes a number in {unit}")
        if kind == "cover" and value is not None and value > 100:
            problems.append(f"{where}: cover is at most 100 %")
    if problems:
        raise invalid("The pass rules do not fit the plan", problems=problems[:20])

def with_rule_ids(rules):
    """The rules, each given an id when it has none (kept while the rule is written again)."""
    import uuid

    return [
        {**r, "id": r.get("id") or "acc-" + uuid.uuid4().hex[:8]} for r in rules or []
    ]

class OutputGoal(Model):
    """One deliverable, described before its implementation is chosen."""

    kind: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)
    ] = Field(
        description="image for a processed picture. Otherwise describe the format, e.g. number, decision, text, series or table."
    )
    check: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
    ] = Field(
        description="How to tell whether this output meets the request. Describe unresolved evidence explicitly."
    )
    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)
    ]
    description: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
    ]
    frame: Literal["camera", "other"] = "camera"

ScopeText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
]

class Applicability(Model):
    method: ScopeText = Field(
        description="Proposed or used method and why it fits this request."
    )
    prior: ScopeText = Field(
        description="Prior information, templates, candidate answers, calibration or none. Say how obtained."
    )
    conditions: ScopeText = Field(
        description="Required input and operating conditions."
    )
    limits: ScopeText = Field(
        description="Failure modes, unsupported and untested inputs, including false positives."
    )
    validation: ScopeText = Field(
        description="Sampling, initial registration, failure checks, retuning and independent verification strategy or actual evidence."
    )

class InstructionInput(Model):
    applicability: Applicability | None = None
    allow_empty: ClassVar[bool] = False
    output_goals: list[OutputGoal] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def requested_outputs(self):
        if (
            not self.allow_empty
            and not self.label_definitions
            and not self.output_goals
        ):
            raise ValueError("Specify an output goal or a label")
        names = [key_of(p.name) for p in self.output_goals]
        if len(names) != len(set(names)) or set(names).intersection(
            key_of(d.name) for d in self.label_definitions
        ):
            raise ValueError("Labels and other outputs need distinct names")
        return self

    text: str = Field(
        "", max_length=MAX_TEXT, description="How to work; not part of the requirement."
    )
    label_definitions: Annotated[list[LabelDefinition], Field(max_length=MAX_LABELS)]
    leave_out: Annotated[
        list[
            Annotated[
                str,
                StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
            ]
        ],
        Field(max_length=20),
    ] = Field(
        default_factory=list,
        description="What not to annotate and how a borderline object is taken, one short rule"
        " each; how to work, not part of the requirement.",
    )

    goal: str = Field(
        "",
        max_length=MAX_GOAL,
        description="The goal the person agreed: what output counts as done on an image (as"
        " the samples show it), which mistake is worse (a missed object or a false one), and"
        " how far the flow is improved (when to stop).",
    )
    references_why: str = Field(
        "",
        max_length=MAX_WHY,
        description="Whether the samples are given as the answer (the references) or the words"
        " are enough, and why: given when what is wanted is hard to say in words.",
    )

    acceptance: Annotated[list[AcceptanceRule], Field(max_length=MAX_ACCEPTANCE)] = (
        Field(
            default_factory=list,
            description="The pass rules: what results pass, each with a number when one is"
            " needed (measured from the samples, set a little below what was found), proposed"
            " from the images and agreed with the person.",
        )
    )

INPUT = tuple(InstructionInput.model_fields)

def check_references(db, references, definitions):

    from .references import resolved

    shapes = {d["name"]: d["shape"] for d in definitions}
    for reference in resolved(
        db, {"references": references, "label_definitions": definitions}
    )["references"]:
        for item in reference["annotations"]:
            if item["label"] not in shapes:
                raise invalid(
                    "A reference uses a label that is not defined",
                    image_id=reference["image_id"],
                    label=item["label"],
                )
            shape = (
                "bbox" if shapes[item["label"]] == "image" else shapes[item["label"]]
            )
            if item["geometry"]["type"] != shape:
                raise ApiError(
                    422,
                    "reference_shape",
                    "A reference draws a label in its own shape",
                    {
                        "image_id": reference["image_id"],
                        "label": item["label"],
                        "shape": shapes[item["label"]],
                    },
                )

def _wrong(reason, message, **details):
    """A wrong label definition, with its reason for the screen's own words (step 12)."""
    return ApiError(422, "invalid_definition", message, {"reason": reason, **details})

def check_definitions(definitions):
    """Names unique (as the library finds a name, 26.1), parents among the labels and never a
    loop, choices only and always on a choice attribute, attribute names unique within a label."""
    names = [key_of(d["name"]) for d in definitions]
    if len(set(names)) != len(names):
        raise _wrong("duplicate_labels", "Labels must be unique")
    by_name = {d["name"]: d for d in definitions}
    for definition in definitions:
        label, parent, seen = definition["name"], definition.get("parent"), set()
        if parent is not None and parent not in by_name:
            raise _wrong(
                "unknown_parent",
                "parent must be one of the labels",
                label=label,
                parent=parent,
            )
        while parent is not None:
            if parent == label or parent in seen:
                raise _wrong(
                    "parent_loop", "Parents of labels must not loop", label=label
                )
            seen.add(parent)
            parent = by_name[parent].get("parent")
        attributes = definition.get("attributes", [])
        if len({a["name"] for a in attributes}) != len(attributes):
            raise _wrong(
                "duplicate_attributes",
                "Attribute names must be unique within a label",
                label=label,
            )
        for attribute in attributes:
            choices = attribute.get("choices")
            if attribute["type"] == "choice" and (
                not choices or len(set(choices)) != len(choices)
            ):
                raise _wrong(
                    "choices_required",
                    "A choice attribute needs unique choices",
                    label=label,
                    attribute=attribute["name"],
                )
            if attribute["type"] != "choice" and choices:
                raise _wrong(
                    "choices_only_choice",
                    "Only a choice attribute has choices",
                    label=label,
                    attribute=attribute["name"],
                )
            if attribute.get("defined_by") == "flow" and attribute["type"] != "text":
                raise _wrong(
                    "flow_defined_text",
                    "An attribute the flow defines is of type text, with no choices: the"
                    " flow names its values by its processing",
                    label=label,
                    attribute=attribute["name"],
                )

def label_form(definition, parent):
    """The form of one label's output: shape, parent (as the caller names it), scope and
    attributes (name, type, choices, scope). No choices (null or []) is one value (data-model
    13.2); descriptions and the order of attributes and choices do not count."""
    d = definition
    return [
        d["shape"],
        parent,
        d.get("scope", "image"),
        sorted(
            [
                a["name"],
                a["type"],
                sorted(a.get("choices") or []),
                a.get("scope", "image"),
            ]
            for a in d.get("attributes", [])
        ),
    ]

def label_requirement(definition, ids):

    parent = definition.get("parent")
    return [
        definition["id"],
        definition["shape"],
        ids[parent] if parent else None,
        definition.get("scope", "image"),
    ]

def requirement_key(definitions, goals=None):
    """The same key for the same expected output; the text and the order of labels do not
    count either."""
    ids = {d["name"]: d["id"] for d in definitions}
    labels = sorted(label_requirement(d, ids) for d in definitions)
    if goals:
        labels.append(
            [
                "outputs",
                sorted((p["name"], p["kind"], p.get("frame", "camera")) for p in goals),
            ]
        )
    return "req-" + hashlib.sha256(encoded(labels).encode()).hexdigest()[:16]

def criteria_key(payload):

    said = {"leave_out": sorted(payload.get("leave_out") or [])}
    return "crt-" + hashlib.sha256(encoded(said).encode()).hexdigest()[:16]

def basis_of(payload):

    if not payload or "label_definitions" not in payload:
        return None, None
    return requirement_key(
        payload["label_definitions"], payload.get("output_goals")
    ), criteria_key(payload)

def save_instruction(
    db,
    dataset_id,
    body: InstructionInput,
    actor,
    *,
    decision_id,
    references=None,
    draft_write_id=None,
    origin=None,
):

    payload = {
        **body.model_dump(mode="json"),
        "references": references or [],
    }
    check_definitions(payload["label_definitions"])
    check_references(db, payload["references"], payload["label_definitions"])
    with db.transaction():
        dataset_row(db, dataset_id)
        last = latest_row(db, dataset_id)

        payload = with_library(
            db,
            payload,
            json.loads(last["payload_json"])["label_definitions"] if last else (),
        )

        check_definitions(payload["label_definitions"])
        register(db, payload["label_definitions"], actor)
        key = requirement_key(payload["label_definitions"], payload.get("output_goals"))
        revision = (last["revision"] if last else 0) + 1
        db.execute(
            "INSERT INTO instructions(dataset_id,revision,created_at,created_by,payload_json,"
            "requirement_key,decision_id,draft_write_id,from_kind,from_dataset_id,"
            "from_revision) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (
                dataset_id,
                revision,
                now(),
                actor,
                encoded(payload),
                key,
                decision_id,
                draft_write_id,
                *(
                    (origin["kind"], origin.get("dataset_id"), origin.get("revision"))
                    if origin
                    else (None, None, None)
                ),
            ),
        )
    return {
        "revision": revision,
        "requirement_key": key,
        "requirement_changed": last is None or last["requirement_key"] != key,
    }

def list_instructions(db, dataset_id):

    dataset_row(db, dataset_id)
    usage = version_usage(db, dataset_id)
    found = []
    for r in reversed(version_rows(db, dataset_id)):
        used = usage.get(r["revision"]) or empty()
        found.append(
            {
                **{k: r[k] for k in ("revision", "created_at", "created_by")},
                "requirement_key": r["requirement_key"],
                "runs": used["runs"],
                "trials": used["trials"],
                "trial_images": used["trial_images"],
                "usage": used,
                "from": origin_of(r),
            }
        )
    return {"instructions": found}

def version_diff(db, dataset_id, revision):
    """What a version changed from the one before it."""
    from .draft_diff import payload_diff

    this = get_instruction(db, dataset_id, revision)
    before = (
        get_instruction(db, dataset_id, str(this["revision"] - 1))
        if this["revision"] > 1
        else None
    )

    return {"revision": this["revision"] - 1, **payload_diff(before, this)}

def latest_row(db, dataset_id):

    return db.one(
        "SELECT * FROM instructions WHERE dataset_id=? ORDER BY revision DESC LIMIT 1",
        (dataset_id,),
    )

def version_row(db, dataset_id, revision):
    """A version by its number as stored, None when there is none."""
    return db.one(
        "SELECT * FROM instructions WHERE dataset_id=? AND revision=?",
        (dataset_id, revision),
    )

def version_rows(db, dataset_id):
    """Every version of the dataset as stored, oldest first."""
    return db.execute(
        "SELECT * FROM instructions WHERE dataset_id=? ORDER BY revision", (dataset_id,)
    )

def all_versions(db):
    """Every version of every dataset as stored (a version's line crosses datasets, 15.1)."""
    return db.execute("SELECT * FROM instructions")

def latest_rows(db):
    """Every dataset's latest version as stored, in the order they were made."""
    return db.execute(
        "SELECT i.* FROM instructions i JOIN (SELECT dataset_id, max(revision) AS r FROM"
        " instructions GROUP BY dataset_id) m ON m.dataset_id=i.dataset_id AND m.r=i.revision"
        " ORDER BY i.created_at"
    )

def latest_revision(db, dataset_id):
    """The number of the dataset's latest version, None before one."""
    row = latest_row(db, dataset_id)
    return row["revision"] if row else None

def version_payload(db, dataset_id, revision):
    """A version's content (text, labels, leave out, references) by its number, None when
    there is none."""
    row = version_row(db, dataset_id, revision)
    return json.loads(row["payload_json"]) if row else None

def latest_requirement(db, dataset_id):

    row = latest_row(db, dataset_id)
    return row["requirement_key"] if row else None

def latest_payload(db, dataset_id):
    """The content of the dataset's latest version, {} before one (a blank plan's, 49.1)."""
    return version_payload(db, dataset_id, latest_revision(db, dataset_id)) or {}

def latest_basis(db, dataset_id):

    return basis_of(latest_payload(db, dataset_id))

def get_instruction(db, dataset_id, revision):
    dataset_row(db, dataset_id)
    if revision == "latest":
        row = latest_row(db, dataset_id)
    else:
        try:
            number = int(revision)
        except ValueError as exc:
            raise invalid("revision must be a number or latest") from exc
        row = version_row(db, dataset_id, number)
    if row is None:
        raise not_found("Instruction version")
    return {
        "revision": row["revision"],
        "created_at": row["created_at"],
        "created_by": row["created_by"],
        "requirement_key": row["requirement_key"],
        "from": origin_of(row),
        **json.loads(row["payload_json"]),
    }

def requirement(db, dataset_id):
    """(revision, requirement key, label definitions) of the latest instruction version."""
    row = latest_row(db, dataset_id)
    if row is None:
        raise ApiError(422, "instruction_required", "Create an instruction first")
    definitions = json.loads(row["payload_json"])["label_definitions"]
    return row["revision"], row["requirement_key"], definitions
