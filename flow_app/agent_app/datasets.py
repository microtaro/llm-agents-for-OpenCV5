"""Datasets own images. Tasks own plans, chats, programs and their results.

The same images can be in several datasets; images are never copied (data-model 3).
"""

import json
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from . import decisions
from .db import new_id, now
from .errors import ApiError, Model, invalid, not_found
from .images import image_row, import_paths, source_paths, stored_totals
from .system import THIS_COMPUTER, WINDOWS

Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]
Purpose = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
ImageId = Annotated[str, StringConstraints(pattern=r"^img-[0-9a-f]{64}$")]

class GeneratedOrigin(Model):
    kind: Literal["generated"]
    how: dict = Field(
        description="How it was made: tool, prompt, settings, source crops (data-model 2)."
    )

Paths = Annotated[
    list[Annotated[str, Field(min_length=1, max_length=4096)]],
    Field(max_length=1000),
]

class DatasetInput(Model):
    name: Name
    purpose: Purpose = Field(
        default="",
        description="Optional initial task. Leave empty until the request is known.",
    )
    image_ids: Annotated[list[ImageId], Field(max_length=10000)] = Field(
        default_factory=list
    )
    paths: Paths = Field(
        default_factory=list,
        description=f"Image files or folders {THIS_COMPUTER} (all images including subfolders) to"
        " import and add; each image keeps the file it came from.",
    )
    origin: GeneratedOrigin | None = Field(
        None, description="Null for photographed images; generated images say how."
    )

class ImportToDatasetInput(Model):
    paths: Annotated[Paths, Field(min_length=1)]
    origin: GeneratedOrigin | None = None

class DatasetPatch(Model):
    name: Name | None = None
    purpose: str | None = Field(None, description="Refused: the purpose never changes.")

class AddImagesInput(Model):
    image_ids: Annotated[list[ImageId], Field(min_length=1, max_length=10000)]
    source_path: str | None = Field(
        None, max_length=4096, description="Where these images came from."
    )

class RemoveImagesInput(Model):
    image_ids: Annotated[list[ImageId], Field(min_length=1, max_length=10000)]

def remove_images(db, dataset_id, body: RemoveImagesInput, by):

    from opencv_flow.flow import store as flow_store

    from .fixes import delete_fix_draft

    with flow_store.tables(db).transaction():
        dataset_row(db, dataset_id)
        from .run_queries import going

        scopes = task_ids(db, dataset_id)
        if going(db, scopes) or any(flow_store.running(db, key) for key in scopes):
            raise ApiError(409, "run_active", "Stop the dataset's run first")
        decision_id = decisions.record(
            db,
            dataset_id,
            "images",
            {"op": "remove", "image_ids": list(dict.fromkeys(body.image_ids))},
            by,
        )
        removed = []
        for image_id in dict.fromkeys(body.image_ids):
            if has_image(db, dataset_id, image_id):
                db.execute(
                    "INSERT INTO dataset_image_removals(dataset_id, image_id, removed_by,"
                    " removed_at, decision_id) VALUES(?,?,?,?,?)",
                    (dataset_id, image_id, by.who, now(), decision_id),
                )
                db.execute(
                    "DELETE FROM dataset_images WHERE dataset_id=? AND image_id=?",
                    (scopes[0], image_id),
                )
                for key in scopes:
                    delete_fix_draft(db, key, image_id)
                removed.append(image_id)
    return {"removed": removed}

def image_id_of(db, dataset_id, value):
    """An image of the dataset by its id, or by its name (a worker names images by name and the
    server turns it into the id, memory no-coordinate-math-for-ai; issue #3 U-06). A name of
    two images is refused, as it does not say which (issue #4 F-16); one of none is not in the
    dataset. The one place a name becomes an id."""
    if not isinstance(value, str) or has_image(db, dataset_id, value):
        return value
    found = [r["id"] for r in image_rows(db, dataset_id) if r["name"] == value]
    if len(found) > 1:
        raise invalid(
            f"{value} names {len(found)} images of this dataset; give the id",
            image=value,
        )
    if not found:
        raise invalid("No such image in this dataset", image=value)
    return found[0]

def initial_samples_needed(db):
    return (db.created or WINDOWS) and db.one("SELECT last FROM dataset_numbers")[
        0
    ] == 0
def insert_dataset(db, dataset_id, name, purpose, decision_id):

    number = db.one("UPDATE dataset_numbers SET last=last+1 RETURNING last")["last"]
    db.execute(
        "INSERT INTO datasets(id,number,name,purpose,created_at,decision_id)"
        " VALUES(?,?,?,?,?,?)",
        (dataset_id, number, name, purpose, now(), decision_id),
    )
    return number

def dataset_rows(db):
    """Every dataset as stored, the newest first."""
    return db.execute("SELECT * FROM task_workspaces ORDER BY created_at DESC")

def dataset_row(db, dataset_id):
    row = db.one("SELECT * FROM task_workspaces WHERE id=?", (dataset_id,))
    if row is None:
        raise not_found("Dataset")
    return row

def task_list(db, collection_id):
    return [
        {"id": r["id"], "title": r["purpose"]}
        for r in db.execute(
            "SELECT w.id, w.purpose FROM task_workspaces w JOIN datasets d ON d.id=w.id"
            " WHERE w.collection_id=? ORDER BY d.number DESC",
            (collection_id,),
        )
    ]

def task_ids(db, dataset_id):
    owner = dataset_row(db, dataset_id)["collection_id"]
    return [task["id"] for task in task_list(db, owner)]

class NewTask(Model):
    title: Purpose = ""

def create_task(db, dataset_id, body: NewTask, by):
    """A clean workspace, using the existing image collection, never a cloned plan."""
    with db.transaction():
        source = dataset_row(db, dataset_id)
        owner = source["collection_id"]
        workspace = new_id()
        decision = decisions.record(
            db,
            dataset_id,
            "dataset",
            {"op": "task", "collection_id": owner, "title": body.title},
            by,
            {"id": workspace, "name": source["name"], "collection_id": owner},
        )
        insert_task(db, workspace, owner, source["name"], body.title, decision)
    return get_dataset(db, workspace)

def insert_task(db, workspace, owner, name, title, decision):

    db.execute(
        "INSERT INTO datasets(id,number,name,purpose,created_at,decision_id)"
        " SELECT ?,min(0,coalesce(min(number),0))-1,?,?,?,? FROM datasets",
        (workspace, name, title, now(), decision),
    )
    db.execute(
        "INSERT INTO dataset_tasks(id,dataset_id) VALUES(?,?)", (workspace, owner)
    )

def title_from_plan(db, dataset_id, plan):

    goal = (plan.get("goal") or "").strip() or (plan.get("text") or "").strip()
    if goal:
        title = goal.splitlines()[0].split("。")[0].strip()[:200]
        db.execute(
            "UPDATE datasets SET purpose=? WHERE id=? AND purpose=''",
            (title, dataset_id),
        )

def image_rows(db, dataset_id):
    """The dataset's images in its order: each image's row (images) with its place in the
    dataset (position, added_at, source_path: the file this dataset took it from). The one
    place the dataset's images are read (fact inventory 3)."""
    return db.execute(
        "SELECT i.*, d.position, d.added_at, d.source_path FROM task_images d"
        " JOIN images i ON i.id=d.image_id WHERE d.dataset_id=? ORDER BY d.position",
        (dataset_id,),
    )

def source_folder(db, row):

    path = row["source_path"] or next(iter(source_paths(db, row["id"])), None)
    return str(Path(path).parent) if path else None

def image_ids(db, dataset_id):
    """The dataset's images' ids in its order."""
    return [
        r["image_id"]
        for r in db.execute(
            "SELECT image_id FROM task_images WHERE dataset_id=? ORDER BY position",
            (dataset_id,),
        )
    ]

def image_count(db, dataset_id):
    return db.one("SELECT count(*) FROM task_images WHERE dataset_id=?", (dataset_id,))[
        0
    ]

def has_image(db, dataset_id, image_id):
    return (
        db.one(
            "SELECT 1 FROM task_images WHERE dataset_id=? AND image_id=?",
            (dataset_id, image_id),
        )
        is not None
    )

def shared_with(db, dataset_ids, *, include_references=False):

    owners = "flow_image_owners" if include_references else "dataset_images"
    marks = ",".join("?" * len(dataset_ids))
    return [
        {
            "dataset_id": r["dataset_id"],
            "name": r["name"],
            "images": r["images"],
            "bytes": r["bytes"],
        }
        for r in db.execute(
            "SELECT s.dataset_id, ds.name, count(*) AS images, sum(i.byte_size) AS bytes"
            f" FROM (SELECT DISTINCT d2.dataset_id, d1.image_id FROM {owners} d1"
            f" JOIN {owners} d2 ON d2.image_id=d1.image_id"
            f" AND d2.dataset_id NOT IN ({marks}) WHERE d1.dataset_id IN ({marks})) s"
            " JOIN task_workspaces ds ON ds.id=s.dataset_id JOIN images i ON i.id=s.image_id"
            " GROUP BY s.dataset_id ORDER BY ds.name",
            (*dataset_ids, *dataset_ids),
        )
    ]

def images_only_in(db, dataset_ids):
    """The images of these datasets that no other dataset holds (id, byte_size): deleting them
    all frees these."""
    marks = ",".join("?" * len(dataset_ids))
    return db.execute(
        "SELECT i.id, i.byte_size FROM images i WHERE i.id IN (SELECT image_id FROM"
        f" flow_image_owners WHERE dataset_id IN ({marks})) AND NOT EXISTS (SELECT 1 FROM"
        f" flow_image_owners d WHERE d.image_id=i.id AND d.dataset_id NOT IN ({marks}))",
        (*dataset_ids, *dataset_ids),
    )

def insert_images(db, dataset_id, ids, source_path, decision_id):
    """Add images not yet in the dataset at the end, by the decision that adds them: the one
    place an image enters a dataset (made, copied, of others, taken in, added). source_path:
    one path for all, or a dict image_id -> the file it came from."""
    dataset_id = dataset_row(db, dataset_id)["collection_id"]
    held = set(image_ids(db, dataset_id))
    position = db.one(
        "SELECT COALESCE(MAX(position), -1) AS p FROM dataset_images WHERE dataset_id=?",
        (dataset_id,),
    )["p"]
    added, already = [], []
    for image_id in dict.fromkeys(ids):
        if image_id in held:
            already.append(image_id)
            continue
        if image_row(db, image_id) is None:
            raise ApiError(
                422, "invalid_input", "Image does not exist", {"image_id": image_id}
            )
        position += 1
        db.execute(
            "INSERT INTO dataset_images(dataset_id,image_id,position,added_at,source_path,"
            "decision_id) VALUES(?,?,?,?,?,?)",
            (
                dataset_id,
                image_id,
                position,
                now(),
                source_path.get(image_id)
                if isinstance(source_path, dict)
                else source_path,
                decision_id,
            ),
        )
        added.append(image_id)
    return {"added": added, "already": already}

def _import(db, paths, origin):

    imported = import_paths(db, paths, origin.model_dump() if origin else None)
    files, same = {}, []
    for f in imported["files"]:
        if f["image_id"] in files and files[f["image_id"]] != f["path"]:
            same.append(
                {
                    "path": f["path"],
                    "reason": "same_content",
                    "as": Path(files[f["image_id"]]).name,
                }
            )
        files.setdefault(f["image_id"], f["path"])
    return list(files), files, [*imported["skipped"], *same]

def _reasons(skipped):
    """How many files were refused for each reason."""
    counts = {}
    for item in skipped:
        counts[item["reason"]] = counts.get(item["reason"], 0) + 1
    return counts

def from_selected_files(db, by, entries, name, purpose, generated, note):
    from . import images

    if not name.strip():
        raise invalid("Provide a name")
    origin = (
        GeneratedOrigin(kind="generated", how={"note": note}) if generated else None
    )
    with db.transaction():
        ids = images.store_received(
            db, entries, origin.model_dump() if origin else None
        )
        body = DatasetInput(name=name, purpose=purpose, image_ids=ids, origin=origin)
        return create_dataset(db, body, by)

def create_dataset(db, body: DatasetInput, by):

    ids, files, skipped = (
        _import(db, body.paths, body.origin) if body.paths else ([], {}, [])
    )
    if body.paths and not ids and not body.image_ids:

        raise ApiError(
            422,
            "nothing_imported",
            "No image could be imported; the dataset was not made",
            {"skipped": skipped[:50], "reasons": _reasons(skipped)},
        )
    dataset_id = new_id()
    with db.transaction():
        decision_id = decisions.record(
            db,
            None,
            "dataset",
            {
                "op": "create",
                "name": body.name,
                "purpose": body.purpose,
                "paths": body.paths,
                "image_ids": body.image_ids,
                "origin": body.origin.model_dump() if body.origin else None,
            },
            by,
            {"id": dataset_id, "name": body.name},
        )
        insert_dataset(db, dataset_id, body.name, body.purpose, decision_id)
        insert_images(db, dataset_id, [*body.image_ids, *ids], files, decision_id)
    return {**get_dataset(db, dataset_id), "skipped": skipped}

def import_to_dataset(db, dataset_id, body: ImportToDatasetInput, by):

    dataset_row(db, dataset_id)
    ids, files, skipped = _import(db, body.paths, body.origin)
    with db.transaction():
        origin = body.origin.model_dump() if body.origin else None
        decision_id = decisions.record(
            db,
            dataset_id,
            "images",
            {"op": "add", "paths": body.paths, "origin": origin},
            by,
        )
        return {
            **insert_images(db, dataset_id, ids, files, decision_id),
            "skipped": skipped,
        }

def add_images(db, dataset_id, body: AddImagesInput, by):
    with db.transaction():
        dataset_row(db, dataset_id)
        decision_id = decisions.record(
            db, dataset_id, "images", {"op": "add", "image_ids": body.image_ids}, by
        )
        return insert_images(
            db, dataset_id, body.image_ids, body.source_path, decision_id
        )

def patch_dataset(db, dataset_id, body: DatasetPatch, by):

    if body.purpose is not None:
        raise ApiError(
            422,
            "purpose_immutable",
            "Start a new task to pursue another goal on these images",
        )
    with db.transaction():
        row = dataset_row(db, dataset_id)
        if body.name is not None and body.name != row["name"]:
            decisions.record(
                db,
                dataset_id,
                "dataset",
                {"op": "rename", "from": row["name"], "to": body.name},
                by,
            )
            db.execute(
                "UPDATE datasets SET name=? WHERE id=?",
                (body.name, row["collection_id"]),
            )
    return get_dataset(db, dataset_id)

def _last_at(db, dataset_id):

    return db.one(
        "SELECT max(t) FROM (SELECT created_at t FROM datasets WHERE id=:d"
        " UNION ALL SELECT written_at FROM draft_writes WHERE dataset_id=:d"
        " UNION ALL SELECT created_at FROM instructions WHERE dataset_id=:d"
        " UNION ALL SELECT coalesce(ended_at, started_at) FROM runs WHERE dataset_id=:d"
        " UNION ALL SELECT fixed_at FROM fixes WHERE dataset_id=:d"
        " UNION ALL SELECT imported_at FROM imports WHERE dataset_id=:d"
        " UNION ALL SELECT copied_at FROM copies WHERE dataset_id=:d"
        " UNION ALL SELECT decided_at FROM decisions WHERE dataset_id=:d)",
        {"d": dataset_id},
    )[0]

def _card(db, row):
    from opencv_flow.flow import store as flow_store

    from .instructions import latest_row

    latest = latest_row(db, row["id"])
    example = flow_store.example_key(db, row["id"])
    images = image_rows(db, row["id"])
    folders = {}
    for r in images:
        folder = source_folder(db, r)
        folders[folder] = folders.get(folder, 0) + 1
    tasks = task_list(db, row["collection_id"])
    return {
        "id": row["id"],
        "collection_id": row["collection_id"],
        "tasks": tasks,
        **({"example_key": example} if example else {}),

        "number": row["number"],
        "name": row["name"],
        "purpose": row["purpose"],
        "created_at": row["created_at"],
        "image_count": len(images),

        "sources": [{"folder": f, "count": n} for f, n in folders.items()],
        "latest_revision": latest["revision"] if latest else None,
        "requirement_key": latest["requirement_key"] if latest else None,

        "labels": [

            {
                "name": d["name"],
                "shape": d["shape"],
                "parent": d.get("parent"),
                "attributes": [a["name"] for a in d.get("attributes") or []],
            }
            for d in json.loads(latest["payload_json"])["label_definitions"]
        ]
        if latest
        else [],
        "last_at": max(_last_at(db, task["id"]) for task in tasks)
        if row["id"] == row["collection_id"]
        else _last_at(db, row["id"]),

        "thumbnails": [r["id"] for r in images[:4]],
        "bytes": sum(r["byte_size"] for r in images),
        "shared": shared_with(db, [row["collection_id"]]),
    }

def list_datasets(db):
    return {
        "datasets": [
            _card(db, r) for r in dataset_rows(db) if r["id"] == r["collection_id"]
        ],

        "stored": stored_totals(db),
    }

def get_dataset(db, dataset_id):
    row = dataset_row(db, dataset_id)
    images = image_rows(db, dataset_id)
    return {
        **_card(db, row),
        "images": [
            {
                "image_id": r["id"],
                "name": r["name"],
                "width": r["width"],
                "height": r["height"],
                "position": r["position"],
                "added_at": r["added_at"],
                "source_path": r["source_path"],
            }
            for r in images
        ],
    }

def check_in_dataset(db, dataset_id, image_id):
    if not has_image(db, dataset_id, image_id):
        raise not_found("Image of this dataset")
