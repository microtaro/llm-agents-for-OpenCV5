from .datasets import check_in_dataset, dataset_row, image_ids, image_rows, task_ids
from .errors import invalid
from .image_state import image_states
from .images import image_from, scan_paths
from .instructions import latest_basis

def _names(db, image_ids):
    from .images import image_names

    return image_names(db, image_ids)

def _held(db, dataset_id):
    return set(image_ids(db, dataset_id))

def _found(db, args):

    found = scan_paths(args.get("paths") or [])

    missing = [s["path"] for s in found["skipped"] if s["reason"] == "not_found"]
    if missing:
        raise invalid("These paths are not found", paths=missing)
    if not found["count"]:
        raise invalid("No image file in the paths", paths=args.get("paths"))
    made = "generated" if args.get("generated_how") else "real"
    kept = sum(
        1
        for f in found["files"]
        if (row := image_from(db, f["path"])) and row["origin"] != made
    )
    return {
        "paths": args.get("paths"),
        "found": found["count"],
        "kept": kept,
        "skipped": len(found["skipped"]),
    }

def add_facts(db, dataset_id, args):
    """How many image files the paths hold, and how many of them would import."""
    dataset_row(db, dataset_id)
    return {
        **_found(db, args),
        "images_now": len(_held(db, dataset_id)),
        "tasks": len(task_ids(db, dataset_id)),
    }, {}

def remove_facts(db, dataset_id, args):
    """The images by name, how many of them have a result now; their results stay."""
    ids = list(dict.fromkeys(args.get("image_ids") or []))
    held = _held(db, dataset_id)
    for image_id in ids:
        check_in_dataset(db, dataset_id, image_id)
    _, states = image_states(db, dataset_id, *latest_basis(db, dataset_id))
    names = _names(db, ids)
    preview = {
        "images": [{"id": i, "name": names.get(i, i)} for i in ids],
        "tasks": len(task_ids(db, dataset_id)),
        "with_result": sum(bool((states.get(i) or {}).get("now")) for i in ids),
    }
    return preview, {"present": sorted(i for i in ids if i in held)}

def remove_changed(db, dataset_id, args, before, after):
    gone = [i for i in before["present"] if i not in after["present"]]
    names = _names(db, gone)
    return {"kind": "removed", "names": [names.get(i, i) for i in gone]}

def confirm_facts(db, dataset_id, args):

    from .instructions import basis_of, version_payload

    dataset_id = args.get("dataset_id") or dataset_id
    wanted = args.get("image_ids") or []
    for image_id in wanted:
        check_in_dataset(db, dataset_id, image_id)
    payload = version_payload(db, dataset_id, args.get("revision"))
    if payload is None:
        raise invalid("No such version of the dataset's plan")
    _, states = image_states(db, dataset_id, *basis_of(payload))
    now = {i: states[i]["now"] for i in wanted}
    preview = {
        "images": len(wanted),
        "other": sum(1 for n in now.values() if n and n["other"]),
        "revision": args.get("revision"),
    }
    return preview, {"now": {i: n["result_id"] if n else None for i, n in now.items()}}

def confirm_changed(db, dataset_id, args, before, after):
    from .box_facts import _results_named

    changed = [i for i, r in before["now"].items() if after["now"].get(i) != r]
    return {
        "kind": "results",
        "images": _results_named(db, changed, after["now"]),
    }

def task_facts(db, dataset_id, args):
    return {"name": dataset_row(db, dataset_id)["name"], "title": args.get("title")}, {}

def rename_facts(db, dataset_id, args):
    name = dataset_row(db, dataset_id)["name"]
    return {"from": name, "to": args.get("name")}, {"name": name}

def rename_changed(db, dataset_id, args, before, after):
    return {"kind": "renamed", "name": after.get("name")}

def create_facts(db, dataset_id, args):
    preview = {
        "name": args.get("name"),
        "purpose": args.get("purpose"),
        **_found(db, args),
    }
    return preview, {}

def _sources(db, dataset_ids):
    return [
        {
            "id": i,
            "number": dataset_row(db, i)["number"],
            "name": dataset_row(db, i)["name"],
            "images": len(_held(db, i)),
        }
        for i in dict.fromkeys(dataset_ids)
    ]

def from_facts(db, dataset_id, args):
    """The datasets it is made of by name, and its images (each once)."""
    ids = args.get("dataset_ids") or []
    sources = _sources(db, ids)
    images = set().union(*(_held(db, i) for i in ids)) if ids else set()
    names = args.get("image_names")
    if names is not None:

        images = {
            r["id"]
            for i in dict.fromkeys(ids)
            for r in image_rows(db, i)
            if r["name"] in names
        }
    preview = {
        "name": args.get("name"),
        "purpose": args.get("purpose"),
        "sources": sources,
        "images": len(images),
        "instruction": bool(args.get("instruction")) and len(sources) == 1,
    }
    return preview, {"images": {s["id"]: s["images"] for s in sources}}

def from_changed(db, dataset_id, args, before, after):
    changed = [i for i, n in before["images"].items() if after["images"].get(i) != n]
    return {
        "kind": "sources",
        "names": [dataset_row(db, i)["name"] for i in changed],
    }

def import_facts(db, dataset_id, args):

    from .dataset_import import written_in

    found = written_in(args.get("path") or "") or {}
    datasets = found.get("datasets", []) if found.get("kind") == "app" else []
    if found.get("kind") == "coco":

        datasets = [{"name": args.get("name") or "", "images": found["images"]}]
    preview = {
        "path": args.get("path"),
        "datasets": [{"name": d["name"], "images": d["images"]} for d in datasets],
        "images": sum(d["images"] for d in datasets),
    }
    return preview, {}

def delete_facts(db, dataset_id, args):
    """What deleting it removes (as the library asks before deleting)."""
    from .dataset_admin import deletion_counts

    target = args.get("dataset_id")
    found = deletion_counts(db, target)
    preview = {
        "dataset": {
            "id": target,
            "number": dataset_row(db, target)["number"],
            "name": dataset_row(db, target)["name"],
        },
        **{
            k: found[k]
            for k in (
                "tasks",
                "images",
                "runs",
                "trials",
                "instructions",
                "freed_images",
                "unrecoverable",
                "active_run",
            )
        },
    }
    premise = {
        k: found[k]
        for k in ("tasks", "images", "runs", "trials", "instructions", "active_run")
    }
    return preview, premise

def delete_changed(db, dataset_id, args, before, after):
    return {"kind": "dataset", "name": dataset_row(db, args.get("dataset_id"))["name"]}
