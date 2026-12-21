import json
from dataclasses import replace
from pathlib import Path

from fastapi import APIRouter, Request
from pydantic import Field

from . import decisions
from .actors import SERVER
from .config import APP, REPO
from .dataset_export import FORMAT, VERSION, preview_files
from .datasets import dataset_row, insert_dataset, insert_images, insert_task
from .db import encoded, log, new_id
from .decisions import By, by_of
from .drafts import take_in_plan_draft
from .errors import ApiError, Model
from .images import store_image
from .instructions import requirement_key
from .label_library import register, with_library
from .system import THIS_COMPUTER

router = APIRouter(prefix="/v1")

class DatasetImportInput(Model):
    path: str = Field(
        min_length=1,
        max_length=4096,
        description=f"A folder {THIS_COMPUTER} written out in this app's form (a dataset's"
        " folder, or a folder holding datasets' folders).",
    )

def _read_document(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None

def _document(folder):

    document = _read_document(folder / "dataset.json")
    if not (isinstance(document, dict) and document.get("format") == FORMAT):
        return None
    history = _read_document(folder / "app.json")
    if (
        isinstance(history, dict)
        and history.get("format") == FORMAT
        and history.get("version") == document.get("version")
    ):
        document["app"] = history.get("app")
    return document if isinstance(document.get("app"), dict) else None

def _app_folders(path):
    """The datasets' folders of this app's form: the one given, or those directly in it."""
    if _document(path) is not None:
        return [path]
    try:
        return sorted(
            p for p in path.iterdir() if p.is_dir() and _document(p) is not None
        )
    except OSError:
        return []

def written_in(raw):
    """What a folder written out holds, or None (a folder of images, or nothing written)."""
    try:
        path = Path(raw).expanduser().resolve(strict=True)
    except (OSError, ValueError):
        return None
    if not path.is_dir():
        return None
    folders = _app_folders(path)
    if folders:
        datasets = []
        for folder in folders:
            document = _document(folder)
            datasets.append(
                {
                    "folder": str(folder),
                    "name": document["dataset"]["name"],
                    "purpose": document["dataset"]["purpose"],
                    "images": len(document["images"]),
                    "revision": max(
                        (i["revision"] for i in document["app"]["instructions"]),
                        default=None,
                    ),
                    "records": sum(
                        len(document["app"].get(k, []))
                        for k in ("runs", "fixes", "imports", "copies")
                    ),
                }
            )
        return {"kind": "app", "path": str(path), "datasets": datasets}
    return None

def _insert(db, table, row, columns):
    """A row written out, its JSON columns (*_json, written as the JSON they hold) as text."""
    keys = [k for k in row if k in columns]
    db.execute(
        f"INSERT INTO {table}({','.join(keys)}) VALUES({','.join('?' * len(keys))})",
        [
            encoded(row[k]) if k.endswith("_json") and row[k] is not None else row[k]
            for k in keys
        ],
    )

def _name(db, name):

    taken = {r["name"] for r in db.execute("SELECT name FROM datasets")}
    candidate, n = name, 1
    while candidate in taken:
        n += 1
        candidate = f"{name} ({n})"
    return candidate

def _taken_labels(db, app, actor):
    """{a label's id where it was written: its label here}: the library's labels the plans name,
    each the library's by its id, else by its name now or an alias, else entered new (26.1)."""
    written = app["library_labels"]
    taken = with_library(
        db,
        {
            "label_definitions": [
                {"id": w["id"], "name": w["name"], "description": w["description"]}
                for w in written
            ]
        },
    )["label_definitions"]
    register(db, taken, actor)
    return {w["id"]: d["id"] for w, d in zip(written, taken)}

def _plan(payload, ids, labels):
    """A plan's content with its labels the library's here, named as it was made, its
    references at the new results; (the content, its requirement key computed again)."""
    payload = {
        **payload,
        "label_definitions": [
            {**d, "id": labels[d["id"]]} for d in payload.get("label_definitions") or []
        ],
    }
    payload["references"] = [
        {
            **p,
            "result_id": ids[p["result_id"]],
            "set_id": ids.get(p.get("set_id"), p.get("set_id")),
        }
        for p in payload.get("references") or []
        if p.get("result_id") in ids
    ]
    return payload, requirement_key(
        payload.get("label_definitions") or [], payload.get("output_goals")
    )

def _store_files(db, folder, document, *, shared=False):
    """One dataset's images and masks of this app's form, stored before its records are (outside
    the transaction, as making a dataset does): the same bytes are the same image, so the ids
    the records name stay right."""
    if document.get("version") != VERSION:
        raise ApiError(
            422,
            "written_version",
            "The folder was written by another version of the app",
            {"folder": str(folder), "version": document.get("version")},
        )
    app = document["app"]

    inputs = [] if shared else app["images"]
    for image in [*inputs, *app["record_images"]]:
        origin = None
        if image.get("origin") == "generated":
            origin = {"kind": "generated", "how": image.get("origin_json") or {}}
        stored = store_image(
            db,
            (folder / image["file"]).read_bytes(),
            image["name"],
            str(folder / image["file"]),
            origin,
        )
        if stored["id"] != image["id"]:
            raise ApiError(
                422,
                "written_changed",
                "An image file differs from the one written",
                {"file": image["file"]},
            )
    if previews := preview_files(app["runs"]):
        from opencv_flow.flow import outputs

        for digest in previews:
            if (
                not isinstance(digest, str)
                or len(digest) != 64
                or any(c not in "0123456789abcdef" for c in digest)
            ):
                raise ApiError(422, "written_changed", "Invalid preview id")
            file = folder / "previews" / f"{digest}.png"
            if (
                not file.is_file()
                or outputs.files(db).put(outputs.KIND, file.read_bytes(), "png")
                != digest
            ):
                raise ApiError(
                    422, "written_changed", "A preview differs from the one written"
                )
    for sha in {a["mask_sha256"] for a in app["annotations"] if a.get("mask_sha256")}:
        if db.files.put("masks", (folder / "masks" / f"{sha}.png").read_bytes()) != sha:
            raise ApiError(
                422,
                "written_changed",
                "A mask differs from the one written",
                {"file": sha},
            )

def _take_in(db, folder, document, decision_id, actor, owner=None):
    """One dataset of this app's form (its "app" part), new in the library, inside the import's
    transaction and of its decision; {id, name, images} and where it came from."""
    app = document["app"]

    ids = {}
    for table, prefix in (
        ("runs", ""),
        ("fixes", ""),
        ("imports", "imp-"),
        ("copies", "cpy-"),
        ("results", "res-"),
        ("annotation_sets", "set-"),
        ("annotations", "ann-"),
        ("recipes", "rec-"),
    ):
        for row in app.get(table, []):
            ids[row["id"]] = new_id(prefix)
    dataset_id = new_id()
    if owner:
        name = dataset_row(db, owner)["name"]
        insert_task(
            db, dataset_id, owner, name, document["dataset"]["purpose"], decision_id
        )
    else:
        name = _name(db, document["dataset"]["name"])

        insert_dataset(
            db, dataset_id, name, document["dataset"]["purpose"], decision_id
        )
        files = {
            image["id"]: str(folder / image["file"])
            for image in sorted(app["images"], key=lambda i: i["position"])
        }
        insert_images(db, dataset_id, list(files), files, decision_id)
    labels = _taken_labels(db, app, actor)

    def origin(row):

        if (
            row["from_kind"] == "version"
            and row["from_dataset_id"] != app["dataset"]["id"]
        ):
            return {"from_kind": None, "from_dataset_id": None, "from_revision": None}
        return {
            "from_kind": row["from_kind"],
            "from_dataset_id": dataset_id if row["from_kind"] == "version" else None,
            "from_revision": row["from_revision"],
        }

    keys = {}
    for row in app["instructions"]:
        payload, key = _plan(row["payload_json"], ids, labels)
        keys[row["requirement_key"]] = key
        _insert(
            db,
            "instructions",
            {
                **row,
                "dataset_id": dataset_id,
                "payload_json": payload,
                "requirement_key": key,

                "decision_id": decision_id,
                "draft_write_id": None,
                **origin(row),
            },
            db.columns("instructions"),
        )
    for row in app["drafts"]:

        pending = [
            label
            for label in row["payload_json"].get("label_definitions", [])
            if label["id"] not in labels
        ]
        if pending:
            resolved = with_library(db, {"label_definitions": pending})[
                "label_definitions"
            ]
            labels.update({old["id"]: new["id"] for old, new in zip(pending, resolved)})
        payload, _ = _plan(row["payload_json"], ids, labels)
        where = origin(row)
        take_in_plan_draft(
            db,
            dataset_id,
            payload,
            row["written_by"],
            (where["from_kind"], where["from_dataset_id"], where["from_revision"]),
            row["updated_at"],
        )

    def key_now(old):
        return keys.get(old, old)

    for row in app["recipes"]:
        _insert(
            db,
            "recipes",
            {**row, "id": ids[row["id"]], "dataset_id": dataset_id},
            db.columns("recipes"),
        )
    for row in app["runs"]:
        _insert(
            db,
            "runs",
            {
                **row,
                "id": ids[row["id"]],
                "dataset_id": dataset_id,
                "requirement_key": key_now(row["requirement_key"]),
                "recipe_id": ids.get(row.get("recipe_id")),
                "decision_id": None,
                "stop_decision_id": None,
            },
            db.columns("runs"),
        )
    for row in app["imports"]:
        _insert(
            db,
            "imports",
            {
                **row,
                "id": ids[row["id"]],
                "dataset_id": dataset_id,
                "requirement_key": key_now(row["requirement_key"]),
            },
            db.columns("imports"),
        )
    for row in app["copies"]:
        _insert(
            db,
            "copies",
            {
                **row,
                "id": ids[row["id"]],
                "dataset_id": dataset_id,
                "requirement_key": key_now(row["requirement_key"]),
                "decision_id": None,
            },
            db.columns("copies"),
        )
    for row in app["annotation_sets"]:
        _insert(
            db,
            "annotation_sets",
            {**row, "id": ids[row["id"]]},
            db.columns("annotation_sets"),
        )
    for row in app["annotations"]:
        _insert(
            db,
            "annotations",
            {
                **row,
                "id": ids[row["id"]],
                "set_id": ids[row["set_id"]],
                "parent_id": ids.get(row.get("parent_id")),
            },
            db.columns("annotations"),
        )

    for row in app["fixes"]:
        _insert(
            db,
            "fixes",
            {
                **row,
                "id": ids[row["id"]],
                "dataset_id": dataset_id,
                "from_result_id": None,
                "requirement_key": key_now(row["requirement_key"]),
            },
            db.columns("fixes"),
        )
    for row in app["results"]:
        _insert(
            db,
            "results",
            {
                **row,
                "id": ids[row["id"]],
                "run_id": ids.get(row.get("run_id")),
                "fix_id": ids.get(row.get("fix_id")),
                "import_id": ids.get(row.get("import_id")),
                "copy_id": ids.get(row.get("copy_id")),
                "set_id": ids[row["set_id"]],
                "final_view_id": None,
            },
            db.columns("results"),
        )
    for row in app["copy_results"]:

        _insert(
            db,
            "copy_results",
            {
                **row,
                "result_id": ids[row["result_id"]],
                "from_result_id": ids.get(row.get("from_result_id")),
            },
            db.columns("copy_results"),
        )
    for row in app["fixes"]:
        if row.get("from_result_id") in ids:
            db.execute(
                "UPDATE fixes SET from_result_id=? WHERE id=?",
                (ids[row["from_result_id"]], ids[row["id"]]),
            )
    for row in app["uses"]:
        _insert(
            db,
            "uses",
            {
                "dataset_id": dataset_id,
                "image_id": row["image_id"],
                "kind": row["kind"],
                "result_id": ids.get(row.get("result_id")),
                "fix_id": ids.get(row.get("fix_id")),
                "decision_id": None,
            },
            db.columns("uses"),
        )
    for row in app["confirmations"]:
        _insert(
            db,
            "confirmations",
            {
                **row,
                "id": new_id("cnf-"),
                "dataset_id": dataset_id,
                "result_id": ids[row["result_id"]],
                "decision_id": None,
            },
            db.columns("confirmations"),
        )
    for row in app["training_snapshots"]:
        items = {
            image: ids.get(result, result)
            for image, result in row["items_json"].items()
        }
        _insert(
            db,
            "training_snapshots",
            {**row, "dataset_id": dataset_id, "items_json": items},
            db.columns("training_snapshots"),
        )
    for row in app["label_colors"]:
        _insert(
            db,
            "label_colors",
            {**row, "dataset_id": dataset_id},
            db.columns("label_colors"),
        )
    if not owner:
        for sibling in app.get("tasks", []):
            _take_in(db, folder, sibling, decision_id, actor, dataset_id)
    return {
        "id": dataset_id,
        "name": name,
        "images": len(app["images"]),
        "path": str(folder),
        "purpose": document["dataset"]["purpose"],
        "exported_at": document.get("exported_at"),
    }

def import_written(db, body: DatasetImportInput, by):
    """The datasets of a folder written out in this app's form, each new in the library as they
    were."""
    path = Path(body.path).expanduser()
    folders = _app_folders(path) if path.is_dir() else []
    if folders:
        written = [(f, _document(f)) for f in folders]
        for folder, document in written:
            _store_files(db, folder, document)
            for sibling in document["app"].get("tasks", []):
                sibling["app"]["images"] = document["app"]["images"]
                _store_files(db, folder, sibling, shared=True)

        decision_id = by.decision_id or new_id("dec-")
        with db.transaction():
            made = [
                _take_in(db, folder, document, decision_id, by.who)
                for folder, document in written
            ]
            decisions.record(
                db,
                None,
                "dataset",
                {"op": "import", "path": str(path), "datasets": made},
                replace(by, decision_id=decision_id),
                {"datasets": [{"id": m["id"], "name": m["name"]} for m in made]},
            )
        return {"datasets": [{k: m[k] for k in ("id", "name", "images")} for m in made]}
    raise ApiError(
        422,
        "not_written",
        "The folder holds nothing written out in this app's form",
        {"path": body.path},
    )

@router.post("/library/import")
def import_route(request: Request, body: DatasetImportInput):
    return import_written(request.app.state.db, body, by_of(request))
