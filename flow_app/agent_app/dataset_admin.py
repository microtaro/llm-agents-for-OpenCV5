import json
import os
from typing import Annotated

from opencv_flow.flow import store as flow_store
from pydantic import Field, StringConstraints

from . import decisions
from .datasets import (
    dataset_row,
    get_dataset,
    image_ids,
    image_rows,
    images_only_in,
    insert_dataset,
    insert_images,
    shared_with,
    task_ids,
)
from .db import new_id, now
from .drafts import for_other_images, write_plan
from .errors import ApiError, Model
from .images import source_paths
from .instructions import latest_row, version_rows
from .run_queries import dataset_results, dataset_runs, going, is_trial

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]

class CopyInput(Model):
    name: Annotated[Text, Field(max_length=100)]
    purpose: str = Field(default="", max_length=200)
    instruction: bool = Field(
        True, description="Start from the latest instruction version."
    )

class FromDatasetsInput(Model):
    name: Annotated[Text, Field(max_length=100)]
    purpose: str = Field(default="", max_length=200)
    dataset_ids: Annotated[list[str], Field(min_length=1, max_length=200)]
    instruction: bool = Field(
        False,
        description="Start from the latest instruction version (one dataset only).",
    )

    image_names: Annotated[list[Text], Field(min_length=1, max_length=10000)] | None = (
        Field(
            None,
            description="Only the images of these names (A001.png); none: every image.",
        )
    )

def chosen_files(db, dataset_ids, names):
    """image id -> the file it is taken from, of these datasets in their order, each image once;
    only the images of the names when there are names (every name found, else refused)."""
    files, found = {}, set()
    for dataset_id in dict.fromkeys(dataset_ids):
        for r in image_rows(db, dataset_id):
            if names is None or r["name"] in names:
                files.setdefault(r["id"], r["source_path"])
                found.add(r["name"])
    missing = sorted(set(names or []) - found)
    if missing:
        raise ApiError(
            422,
            "invalid_input",
            "No image of these names in the datasets",
            {"names": missing},
        )
    return files

def _made(db, op, body, dataset_ids, by, new, names=None):

    return decisions.record(
        db,
        None,
        "dataset",
        {
            "op": op,
            "name": body.name,
            "purpose": body.purpose,
            "dataset_ids": list(dataset_ids),
            "instruction": body.instruction,
            "image_names": names,
        },
        by,
        {"id": new, "name": body.name},
    )

def make_from_datasets(db, body: FromDatasetsInput, by):

    for dataset_id in body.dataset_ids:
        dataset_row(db, dataset_id)
    if len(body.dataset_ids) == 1:
        made = copy_dataset(
            db,
            body.dataset_ids[0],
            CopyInput(
                name=body.name, purpose=body.purpose, instruction=body.instruction
            ),
            by,
            op="from",
            names=body.image_names,
        )
        return made
    new = new_id()
    actor = by.who
    with db.transaction():
        decision_id = _made(
            db, "from", body, body.dataset_ids, by, new, body.image_names
        )
        insert_dataset(db, new, body.name, body.purpose, decision_id)

        files = chosen_files(db, body.dataset_ids, body.image_names)
        for dataset_id in dict.fromkeys(body.dataset_ids):

            db.execute(
                "INSERT INTO dataset_sources(dataset_id, from_dataset_id, kind, made_by,"
                " made_at) VALUES(?,?,'images',?,?)",
                (new, dataset_id, actor, now()),
            )
        insert_images(db, new, list(files), files, decision_id)
    return get_dataset(db, new)

class DeletionInput(Model):
    dataset_ids: Annotated[list[str], Field(min_length=1, max_length=200)]

def copy_dataset(db, dataset_id, body: CopyInput, by, op="copy", names=None):
    dataset_row(db, dataset_id)
    new = new_id()
    actor = by.who
    with db.transaction():
        files = chosen_files(db, [dataset_id], names)
        decision_id = _made(db, op, body, [dataset_id], by, new, names)
        insert_dataset(db, new, body.name, body.purpose, decision_id)
        insert_images(db, new, list(files), files, decision_id)

        db.execute(
            "INSERT INTO dataset_sources(dataset_id, from_dataset_id, kind, made_by,"
            " made_at) VALUES(?,?,'copy',?,?)",
            (new, dataset_id, actor, now()),
        )
        latest = latest_row(db, dataset_id)
        if body.instruction and latest:

            payload = json.loads(latest["payload_json"])
            write_plan(
                db,
                new,
                lambda _plan: for_other_images(payload),
                actor,
                origin={
                    "kind": "version",
                    "dataset_id": dataset_id,
                    "revision": latest["revision"],
                },
                tell=False,
            )
    return get_dataset(db, new)

def _recoverable(db, image_id):
    """Its file can be imported again: a source path that is still on the disk."""
    return any(os.path.exists(path) for path in source_paths(db, image_id))

def delete_dataset(db, dataset_id, by):

    flow_store.tables(db)
    with db.transaction():
        owner = dataset_row(db, dataset_id)
        if owner["collection_id"] != dataset_id:
            raise ApiError(
                409, "task_not_collection", "Delete the dataset from the library"
            )
        scopes = task_ids(db, dataset_id)
        if going(db, scopes) or any(flow_store.running(db, key) for key in scopes):
            raise ApiError(
                409, "run_active", "Stop the dataset's runs before deleting it"
            )
        freed = [(r["id"], r["byte_size"]) for r in images_only_in(db, scopes)]

        for key in reversed(scopes):
            _delete_task_records(db, key)
        for image_id, _ in freed:
            for row in db.execute(
                "SELECT id FROM annotation_sets WHERE image_id=?", (image_id,)
            ):
                db.execute("DELETE FROM views WHERE set_id=?", (row[0],))
                for table in ("batch_requests", "set_revisions", "annotations"):
                    db.execute(f"DELETE FROM {table} WHERE set_id=?", (row[0],))
                db.execute("DELETE FROM annotation_sets WHERE id=?", (row[0],))
            for table in ("views", "image_sources"):
                db.execute(f"DELETE FROM {table} WHERE image_id=?", (image_id,))
            db.execute("DELETE FROM images WHERE id=?", (image_id,))
        decisions.record(
            db,
            None,
            "dataset",
            {"op": "delete", "dataset_id": dataset_id, "name": owner["name"]},
            by,
            {"removed_images": len(freed)},
        )
    for image_id, _ in freed:
        db.files.remove("images", image_id.removeprefix("img-"))
    return {
        "deleted": dataset_id,
        "removed_images": len(freed),
        "freed_bytes": sum(size for _, size in freed),
    }

def _delete_task_records(db, dataset_id):
    runs = [r["id"] for r in dataset_runs(db, dataset_id)]

    results = dataset_results(db, dataset_id)
    sets = [r["set_id"] for r in results]

    for table in ("uses", "confirmations", "training_snapshots"):
        db.execute(f"DELETE FROM {table} WHERE dataset_id=?", (dataset_id,))
    for run_id in runs:
        db.execute("DELETE FROM run_logs WHERE run_id=?", (run_id,))
        db.execute("DELETE FROM views WHERE run_id=?", (run_id,))

    db.execute("UPDATE fixes SET from_result_id=NULL WHERE dataset_id=?", (dataset_id,))
    for r in results:

        db.execute("DELETE FROM copy_results WHERE result_id=?", (r["id"],))
        db.execute(
            "UPDATE copy_results SET from_result_id=NULL WHERE from_result_id=?",
            (r["id"],),
        )
    for r in results:
        db.execute("DELETE FROM results WHERE id=?", (r["id"],))

    for table in ("runs", "fixes", "imports", "copies", "decisions"):
        db.execute(f"DELETE FROM {table} WHERE dataset_id=?", (dataset_id,))
    db.execute(
        "UPDATE decisions SET proposal_id=NULL WHERE proposal_id IN"
        " (SELECT id FROM proposals WHERE dataset_id=?)",
        (dataset_id,),
    )
    for set_id in set(sets):
        db.execute("DELETE FROM views WHERE set_id=?", (set_id,))
        for table in ("batch_requests", "set_revisions", "annotations"):
            db.execute(f"DELETE FROM {table} WHERE set_id=?", (set_id,))
        db.execute("DELETE FROM annotation_sets WHERE id=?", (set_id,))
    for table in (
        "dataset_sources",
        "dataset_image_removals",
        "drafts",
        "draft_writes",
        "progress_events",
        "instructions",
        "recipes",
        "label_colors",
        "proposals",
        "jobs",
        "agent_events",

        "agent_chats",
        "notes",
        "dataset_images",
    ):
        db.execute(f"DELETE FROM {table} WHERE dataset_id=?", (dataset_id,))

    flow_store.delete_of_dataset(db, dataset_id)
    db.execute("DELETE FROM datasets WHERE id=?", (dataset_id,))

def deletion_preview(db, dataset_ids):
    """What deleting these datasets would remove, to show before asking: what was made in
    them, the images that go (rows and files), those kept for other datasets, and the ones
    that cannot be imported again (no source on the disk)."""
    dataset_ids = list(
        dict.fromkeys(key for d in dataset_ids for key in task_ids(db, d))
    )
    flow_store.tables(db)
    freed = list(images_only_in(db, dataset_ids))
    shared = shared_with(db, dataset_ids, include_references=True)

    runs = [
        is_trial(json.loads(r["settings_json"]))
        for d in dataset_ids
        for r in dataset_runs(db, d)
    ]
    return {
        "images": len({i for d in dataset_ids for i in image_ids(db, d)}),

        "runs": len(runs) - sum(runs),
        "trials": sum(runs),
        "instructions": sum(len(version_rows(db, d)) for d in dataset_ids),
        "tasks": len(dataset_ids),
        "active_run": going(db, dataset_ids)
        or any(flow_store.running(db, key) for key in dataset_ids),
        "freed_images": len(freed),
        "freed_bytes": sum(r["byte_size"] for r in freed),
        "unrecoverable": sum(not _recoverable(db, r["id"]) for r in freed),
        "shared": shared,
    }

def deletion_counts(db, dataset_id):
    """What deleting one dataset would remove (deletion_preview of it)."""
    return deletion_preview(db, [dataset_id])
