import hashlib
import json
import math
import subprocess
import threading
import time
from collections import OrderedDict
from functools import lru_cache

import cv2
import numpy as np
from agent_app.datasets import image_id_of
from agent_app.errors import ApiError, invalid
from agent_app.images import image_info

from ..pictures import is_mask
from ..table import release, table
from . import check, looked, records, run_values, section_checks, store, to_results
from . import outputs as kept_outputs
from . import supplements as supplement_limits
from .image_pixels import read_pixels
from .supplements import StepFailed, Supplements

KEPT_ITEMS = 16

def finite(tree):
    """tree with every number that is not finite as None (the records are strict JSON)."""
    if isinstance(tree, float):
        return tree if math.isfinite(tree) else None
    if isinstance(tree, dict):
        return {k: finite(v) for k, v in tree.items()}
    if isinstance(tree, (list, tuple)):
        return [finite(v) for v in tree]
    return tree

def small(value):
    """What a step's value is, in a few numbers: an array's shape, type, smallest and largest
    and, for one plane, how many are not zero (a mask's white pixels); a list's length (a list
    of contours: how many) and its first item; a number as it is."""
    if isinstance(value, np.ndarray):
        out = {"shape": list(value.shape), "dtype": str(value.dtype)}
        if value.size and value.dtype.kind in "biuf":
            out |= {"min": float(np.min(value)), "max": float(np.max(value))}
            if value.ndim == 2 or (value.ndim == 3 and value.shape[2] == 1):
                out["nonzero"] = int(np.count_nonzero(value))
        return finite(out)
    if (
        isinstance(value, dict)
        and 0 < len(value) <= 4
        and all(
            isinstance(k, str)
            and len(k) <= 16
            and (v is None or type(v) in (int, float))
            for k, v in value.items()
        )
    ):
        return {"value": finite(value)}
    if isinstance(value, (list, tuple)):
        return {"len": len(value)} | ({"first": small(value[0])} if value else {})
    if isinstance(value, np.generic):
        return finite({"value": value.item()})
    if isinstance(value, (bool, int, float, str)) or value is None:
        return finite({"value": value})
    return {"type": type(value).__name__}

class Notes:
    """The steps' records of one image: by the names a step makes, its time over every time
    it ran (a step in a loop runs once an item) and its values' small numbers."""

    def __init__(self, *, compare=False):
        self.compare = compare
        self.by_refs = {}

        self.current = None
        self.stopped = None

    def at(self, refs):
        self.current = list(refs)

    def stop(self):
        self.stopped = self.current

    def note(self, step, refs, ms, values, reused=False):
        key = tuple(refs)
        kind = (
            step.get("call")
            or step.get("code")
            or ("declare" if "declare" in step else None)
            or ("for_each" if "for_each" in step else "if_missing")
        )
        entry = self.by_refs.setdefault(
            key, {"refs": list(refs), "step": kind, "ms": 0.0, "times": 0, "values": {}}
        )
        entry["ms"] += ms
        entry["times"] += 1
        if reused:

            entry["reused"] = True
        for ref in refs:
            if self.compare:

                keys = entry.setdefault("keys", {})
                keys[ref] = _digest(keys.get(ref), _preview_key(values.get(ref)))
            kept = entry["values"].setdefault(ref, [])
            if len(kept) < KEPT_ITEMS:
                kept.append(small(values.get(ref)))

    def records(self):
        out = [entry | {"ms": round(entry["ms"], 3)} for entry in self.by_refs.values()]
        if self.stopped is not None:
            out.append({"refs": self.stopped, "stopped": True})
        return out

def _check_inputs(flow, objects):
    """The executor's checks of a run's inputs (execute.run_validated)."""
    import execute

    for name, spec in flow["inputs"].items():
        obj = objects.get(name)
        if not isinstance(obj, np.ndarray):
            continue
        if spec.get("shape") is not None and tuple(spec["shape"]) != obj.shape:
            raise ValueError(
                f"{name}: shape={spec['shape']} が必要。実際は {obj.shape}"
            )
        if spec.get("dtype") and execute.FROM_NUMPY.get(obj.dtype) != spec["dtype"]:
            raise ValueError(
                f"{name}: dtype={spec['dtype']} が必要。実際の dtype={obj.dtype}"
            )

def run_one(
    flow, given, supplements, notes, report, keep=None, watch=None, memory=None
):

    objects = dict(given)
    if watch is not None:
        for ref in list(watch):
            if ref in objects:
                watch[ref] = section_checks.snapshot(objects[ref])
    try:
        return _run_one(flow, objects, supplements, notes, report, watch, memory)
    finally:
        if keep is not None:
            keep.update(objects)

def copied(value):
    """value with its arrays copied: what is kept is not written over by a step taking it."""
    if isinstance(value, np.ndarray):
        return value.copy()
    if isinstance(value, (list, tuple)):
        return type(value)(copied(v) for v in value)
    if isinstance(value, dict):
        return {k: copied(v) for k, v in value.items()}
    return value

def _digest(*parts):
    text = json.dumps(parts, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()

def _fixed_inputs(flow):
    """The flow's inputs that are the same on every image (given with their value: an image
    named, a file, a number), each by what names it. One Supplements serves one dataset, so the
    same words give the same value there."""
    return {
        name: _digest("input", spec)
        for name, spec in (flow.get("inputs") or {}).items()
        if "value" in spec
    }

def _kept_key(segment, fixed):
    """A supplement step's key when it takes no image (all its inputs fixed: given with their
    value, or made by such a step), else None."""
    refs = segment["inputs"]
    if not all(ref in fixed for ref in refs.values()):
        return None
    return _digest(
        "code",
        segment["code"],
        segment.get("args"),
        segment["outputs"],
        {name: fixed[ref] for name, ref in refs.items()},
    )

def _makes_pictures(values):
    from .. import pictures

    return any(isinstance(v, np.ndarray) and pictures.is_picture(v) for v in values)

class _Blocks:
    """One image's execution state shared by nested loops and early exits.

    Recursing through a local function that closes over itself keeps the entire
    image and its intermediate arrays alive until cyclic garbage collection.
    """

    def __init__(self, facts, objects, notes, memory, watch):
        import execute

        self.f = facts
        self.objects = objects
        self.notes = notes
        self.watch = watch
        self.copies = execute.Copies(None)
        self.audit = []

        self.remembered, self.keys = memory if memory is not None else (None, None)

    def keyed(self, *parts, refs):
        if any(ref not in self.keys for ref in refs):
            return None
        return _digest(*parts, {ref: self.keys[ref] for ref in refs})

    def mark(self, key, refs):
        for ref in refs:
            if key is None:
                self.keys.pop(ref, None)
            else:
                self.keys[ref] = _digest(key, ref)

    def seen(self, refs, scope):
        if self.watch is not None and scope is self.objects:
            for ref in refs:
                if ref in self.watch and ref in scope:
                    self.watch[ref] = section_checks.snapshot(scope[ref])

    def block(self, steps, scope):
        import execute

        outer = self.remembered is not None and scope is self.objects
        for step in steps:
            if "copy" in step:
                scope[step["output"]] = self.copies.clone(
                    scope[step["copy"]], policy=step.get("policy")
                )
                if outer:
                    source = self.keys.get(step["copy"])
                    self.mark(
                        None if source is None else _digest("copy", source),
                        [step["output"]],
                    )
            elif "call" in step:
                self.notes.at(step["outputs"])
                refs = list(step["outputs"])
                key = (
                    self.keyed(
                        "call",
                        {k: v for k, v in step.items() if k != "inputs"},
                        {
                            port: self.keys.get(ref)
                            for port, ref in step["inputs"].items()
                        },
                        refs=list(step["inputs"].values()),
                    )
                    if outer
                    else None
                )
                made = self.remembered.get(("step", key)) if key is not None else None
                if made is not None:
                    for ref in refs:
                        scope[ref] = copied(made[ref])
                    self.notes.note(step, refs, 0.0, scope, reused=True)
                else:
                    start = time.perf_counter()
                    execute.run_row(self.f, step, scope, self.copies, self.audit)
                    ms = (time.perf_counter() - start) * 1000
                    self.notes.note(step, refs, ms, scope)
                    if key is not None and _makes_pictures(scope[r] for r in refs):
                        made = {ref: copied(scope[ref]) for ref in refs}
                        self.remembered.put(("step", key), made, looked.size_of(made))
                if outer:
                    self.mark(key, refs)
                self.seen(step["outputs"], scope)
            elif "if_missing" in step:
                if scope.get(step["if_missing"]) is None:
                    local = dict(scope)
                    early = self.block(step["steps"], local)
                    return early if early else (local[step["result"]],)
            else:
                start = time.perf_counter()
                batch = []
                for index, item in enumerate(scope[step["for_each"]]):
                    local = scope | {
                        step["item"]: (index, item) if step.get("enumerate") else item
                    }
                    early = self.block(step["steps"], local)
                    if early:
                        return early
                    batch.append(local[step["yield"]])
                scope[step["collect"]] = batch
                ms = (time.perf_counter() - start) * 1000
                self.notes.note(step, [step["collect"]], ms, scope)
                if outer:

                    self.mark(None, [step["collect"]])
                self.seen([step["collect"]], scope)
        return None

def _run_one(flow, objects, supplements, notes, report, watch=None, memory=None):
    import execute
    from values import declared_value

    f = table.facts()

    fixed = _fixed_inputs(flow)
    files = _digest("files", flow.get("files") or {})
    flow = check.runnable(flow)
    types = {name: declared_value(f, spec) for name, spec in flow["inputs"].items()}
    _check_inputs(flow, objects)
    static = []

    kept = getattr(supplements, "kept", None)
    blocks = _Blocks(f, objects, notes, memory, watch)

    for index, segment in enumerate(check.segments(flow)):
        if check.stands_alone(segment):
            notes.at(check.step_refs(segment))
        elif segment:
            notes.at(check.step_refs(segment[0]))
        if check.is_declare(segment):
            objects[segment["output"]] = objects[segment["declare"]]
            if segment["declare"] in fixed:
                fixed[segment["output"]] = fixed[segment["declare"]]
            if blocks.remembered is not None:
                source = blocks.keys.get(segment["declare"])
                blocks.mark(
                    None if source is None else _digest("declare", source),
                    [segment["output"]],
                )
            check.verify(f, [segment], types, static)
            notes.note(segment, [segment["output"]], 0.0, objects)
            blocks.seen([segment["output"]], objects)
            continue
        if check.is_code(segment):
            start = time.perf_counter()

            refs = list(segment["outputs"])
            if blocks.remembered is not None:

                key = blocks.keyed(
                    "code",
                    files,
                    {k: v for k, v in segment.items() if k != "inputs"},
                    {
                        name: blocks.keys.get(ref)
                        for name, ref in segment["inputs"].items()
                    },
                    refs=list(segment["inputs"].values()),
                )
                made = blocks.remembered.get(("step", key)) if key is not None else None
                reused = made is not None
                if reused:
                    value = copied(made)
                else:
                    taken = dict(segment.get("args") or {}) | {
                        name: objects[ref] for name, ref in segment["inputs"].items()
                    }
                    value = supplements.call(segment["code"], taken)
                    shown = value.values() if isinstance(value, dict) else [value]
                    if key is not None and _makes_pictures(shown):
                        blocks.remembered.put(
                            ("step", key), copied(value), looked.size_of(value)
                        )
                blocks.mark(key, refs)
            else:
                key = _kept_key(segment, fixed) if kept is not None else None
                reused = key is not None and key in kept
                if reused:
                    value = copied(kept[key])
                else:
                    taken = dict(segment.get("args") or {}) | {
                        name: objects[ref] for name, ref in segment["inputs"].items()
                    }
                    value = supplements.call(segment["code"], taken)
                    if key is not None:
                        kept[key] = copied(value)
                if key is not None:
                    fixed |= {ref: _digest(key, ref) for ref in refs}
            if len(refs) == 1:
                objects[refs[0]] = value
            else:
                names = {ref: segment["outputs"][ref].get("name") for ref in refs}
                missing = [
                    n
                    for n in names.values()
                    if not isinstance(value, dict) or n not in value
                ]
                if missing:
                    raise StepFailed(
                        f"{segment['code']}: return a dict of its outputs by name; missing "
                        + ", ".join(map(str, missing))
                    )
                for ref, name in names.items():
                    objects[ref] = value[name]
            check.verify(f, [segment], types, static)
            notes.note(
                segment,
                refs,
                (time.perf_counter() - start) * 1000,
                objects,
                reused=reused,
            )
            blocks.seen(refs, objects)
            continue
        if index > 0:

            for name, value in list(objects.items()):
                if isinstance(value, np.ndarray):
                    objects[name] = value.copy()
        planned = check.prepared(f, flow, index, types)
        check.verify(f, planned["steps"], types, static, pending=False)
        early = blocks.block(planned["steps"], objects)
        if early:
            if flow.get("results"):
                raise ValueError("早期終了のある手法は単一の結果を返す")
            report["warnings"] = static
            return {"result": early[0]}
    report["warnings"] = execute.diagnostic_report(static)["warnings"]
    report["numeric_checks"] = blocks.audit[:20]
    results = flow.get("results") or {"result": flow["result"]}
    return {name: objects[ref] for name, ref in results.items()}

def image_path(db, image_id):
    from agent_app.images import IMAGE_FORMATS, image_info

    info = image_info(db, image_id)
    extension, _ = IMAGE_FORMATS[info["format"]]
    return db.files.path("images", image_id.removeprefix("img-"), extension)

def image_input(flow):
    """The input a dataset's image goes to: the flow's one input without a value, else the one
    named image (the others are given with their values)."""
    inputs = [n for n, s in (flow.get("inputs") or {}).items() if "value" not in s]
    if len(inputs) == 1:
        return inputs[0]
    if "image" in inputs:
        return "image"
    raise invalid(
        "The flow takes several inputs; name the one an image goes to 'image'",
        inputs=sorted(inputs),
    )

class _Read:

    BUDGET = 256 * 1024 * 1024

    def __init__(self):
        self.images = OrderedDict()
        self.size = 0
        self.lock = threading.Lock()

    def get(self, image_id, read):
        with self.lock:
            image = self.images.get(image_id)
            if image is not None:
                self.images.move_to_end(image_id)
                return image.copy()
        image = read()
        if image is None or image.nbytes > self.BUDGET:
            return image
        with self.lock:
            if image_id not in self.images:
                self.images[image_id] = image.copy()
                self.size += image.nbytes
                while self.size > self.BUDGET:
                    _, old = self.images.popitem(last=False)
                    self.size -= old.nbytes
        return image

_READ = _Read()

@lru_cache(maxsize=4096)
def _layout(path):

    try:
        image = read_pixels(path)
    except (OSError, cv2.error):
        return None
    if image is None:
        return None
    channels = 1 if image.ndim == 2 else image.shape[2]
    return str(image.dtype), channels, image.shape[1], image.shape[0]

def input_layouts(db, dataset):
    """Report measured inputs before the first call. Bound decoding work for
    large collections, and state exactly how much of the collection was seen."""
    rows = db.execute(
        "SELECT i.id,i.name,i.width,i.height FROM images i JOIN task_images d ON i.id=d.image_id"
        " WHERE d.dataset_id=? ORDER BY d.position",
        (dataset,),
    )
    groups = {}
    budget = 24_000_000
    inspected = total = 0
    for row in rows:
        total += 1
        pixels = row["width"] * row["height"]
        if inspected >= 32 or pixels > budget:
            continue
        budget -= pixels
        layout = _layout(image_path(db, row["id"]))
        if not layout:
            continue
        inspected += 1
        dtype, channels, w, h = layout
        key = (dtype, channels)
        group = groups.setdefault(
            key,
            {
                "dtype": dtype,
                "channels": channels,
                "order": {1: "GRAY", 3: "BGR", 4: "BGRA"}.get(channels, "unknown"),
                "files": 0,
                "examples": [],
            },
        )
        group["files"] += 1
        if len(group["examples"]) < 2:
            group["examples"].append({"name": row["name"], "width": w, "height": h})
    return {
        "reader": "OpenCV IMREAD_UNCHANGED + EXIF orientation (array inputs)",
        "measured": inspected,
        "total": total,
        "formats": list(groups.values()),
    }

def _image_value(db, image_id, spec):
    """An image of the dataset as an input takes it: its path for a path kind, else read."""
    path = image_path(db, image_id)
    if table.is_path_kind(table.facts(), spec.get("info")):
        return str(path)
    image = _READ.get(image_id, lambda: read_pixels(path))
    if image is None:
        raise invalid(f"Not an image: {image_id}")
    return image

def _names_an_image(value):
    """A constant input's value that names an image of the dataset: a file's name, no path in
    it (a file of the repository is named by its path from the root, "references/a.png"), or
    an image's id."""
    return (
        isinstance(value, str)
        and bool(value)
        and "/" not in value
        and "\\" not in value
        and (value.startswith("img-") or not (table.ROOT / value).exists())
    )

def fixed_image(db, dataset_id, value):
    """Only a reference explicitly carried over to this dataset can be
    resolved outside its samples. Those references are always content IDs."""
    if (
        isinstance(value, str)
        and value.startswith("img-")
        and store.tables(db).one(
            "SELECT 1 FROM flow_reference_images WHERE dataset_id=? AND image_id=?",
            (dataset_id, value),
        )
    ):
        return value
    return image_id_of(db, dataset_id, value)

def given_inputs(db, dataset_id, flow, image_id):
    """The image, as the flow's input takes it (its path for a path kind), and the constant
    inputs' values in the dtype their specs say: an image of the dataset by its name ("00.png"),
    a file by its path from the repository root, or a number or an array."""
    name = image_input(flow)
    specs = flow["inputs"]
    out = {}
    for other, spec in specs.items():
        if other == name or "value" not in spec:
            continue
        value = spec["value"]
        if _names_an_image(value):

            try:
                found = fixed_image(db, dataset_id, value)
            except ApiError as exc:
                raise invalid(
                    f"inputs.{other}: {exc.message} ({value!r}); name an image of the"
                    " dataset as the person sees it (00.png), or a file by its path from"
                    " the repository root"
                ) from exc
            out[other] = _image_value(db, found, spec)
            continue
        out[other] = table.input_value(value, check.input_spec(spec))
    return out | {name: _image_value(db, image_id, specs[name])}

def dataset_images(db, dataset_id):
    return [
        r["image_id"]
        for r in db.execute(
            "SELECT image_id FROM task_images WHERE dataset_id=? ORDER BY position",
            (dataset_id,),
        )
    ]

@lru_cache(maxsize=4)
def _sha256(path, stamp):
    del stamp
    digest = hashlib.sha256()
    with open(path, "rb") as file:
        for block in iter(lambda: file.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()

def settings_now():
    """What a run runs under, kept with it: the table (its file's sha256), the executor's
    commit, OpenCV, numpy and Python, and the supplement steps' limits."""
    table_file = table.TABLES.semantic
    stat = table_file.stat()
    try:
        commit = (
            subprocess.run(
                [
                    "git",
                    "-C",
                    str(table.ROOT),
                    "log",
                    "-1",
                    "--format=%H",
                    "--",
                    str(table.SEMANTIC),
                ],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            ).stdout.strip()
            or None
        )
    except (OSError, subprocess.TimeoutExpired):
        commit = None
    return {
        "table_sha256": _sha256(str(table_file), (stat.st_size, stat.st_mtime_ns)),
        **release.runtime(table.TABLES),
        "executor_commit": commit,
        "supplement_seconds": supplement_limits.SECONDS,
        "supplement_memory_mb": supplement_limits.MEMORY_MB,
    }

def one_image(
    db, dataset_id, run_id, flow, image_id, supplements, watching, given=None, also=()
):

    notes, report, refusal, values = Notes(), {}, None, {}
    outputs = None
    watch = dict.fromkeys([*watching, *also])
    start = time.perf_counter()
    try:
        if given is None:
            given = given_inputs(db, dataset_id, flow, image_id)
        values = table.in_fresh_thread(
            lambda: run_one(flow, given, supplements, notes, report, watch=watch)
        )
        outputs = {
            name: finite(kept_outputs.described(value)) | kept_outputs.put(db, value)
            for name, value in values.items()
        }
    except StepFailed as exc:
        notes.stop()
        refusal = str(exc)
    except (ValueError, KeyError, TypeError, IndexError, cv2.error) as exc:
        notes.stop()
        refusal = table.explained(table.facts(), exc)[0]
    ms = (time.perf_counter() - start) * 1000
    store.put_result(db, run_id, image_id, outputs, notes.records(), refusal, ms)
    judged = {}
    if watching:
        seen = {r: watch[r] for r in watching if watch[r] is not None}
        judged = section_checks.judge(
            flow, seen, notes.stopped if refusal is not None else None
        )
        store.put_sections(db, run_id, image_id, finite(judged))
    return {
        "values": values,
        "outputs": outputs,
        "refusal": refusal,
        "report": report,
        "watch": watch,
        "judged": judged,
        "ms": ms,
    }

def run_images(
    db,
    dataset_id,
    flow,
    image_ids,
    *,
    revision,
    write_id,
    actor,
    record=False,
    job_id=None,
    trial=None,
):

    kinds = {}
    found = check.check(flow, kinds_by_ref=kinds)
    if not found["ok"]:
        raise invalid(
            "The flow does not pass its check", problems=found["problems"][:20]
        )
    held = dataset_images(db, dataset_id)
    if image_ids is None:
        image_ids = held
    elif missing := [i for i in image_ids if i not in held]:
        raise invalid("Images not in the dataset", images=missing[:20])
    image_input(flow)
    plan, skipped, made = None, None, []
    if record:
        plan = records.plan_now(db, dataset_id)
        goals = records.output_goals(db, dataset_id, plan)
        if goals:
            available = run_values.capture(flow, kinds)["outputs"]
            missing = [
                g["name"]
                for g in goals
                if g["name"] not in available
                or (
                    g["kind"] == "image"
                    and not (available[g["name"]].get("layout") or {}).get("raster")
                )
            ]
            if missing:
                skipped = f"Missing requested outputs or wrong picture type: {missing}"
        if not plan[2] and not goals:
            skipped = "The plan has no labels yet: write what the flow is to give first"
        elif plan[2] and not to_results.labels_named(flow, plan[2]):
            names = ", ".join(d["name"] for d in plan[2])
            skipped = (
                "No result of the flow is named as a label of the plan (the plan's labels:"
                f" {names}): name the result that gives a label by the label's name"
            )
        if skipped:
            plan = None
    run_id = store.start_run(
        db,
        dataset_id,
        revision,
        write_id,
        actor,
        len(image_ids),
        settings_now(),
        job_id=job_id,
        trial=trial,
        program=flow,
        kinds=kinds,
    )
    folder = table.write_root() / "runs" / run_id
    failed, warnings, total = 0, [], time.perf_counter()
    watching = section_checks.watched(flow)
    try:
        with Supplements(flow.get("files"), folder / "supplements") as supplements:
            for image_id in image_ids:
                done = one_image(
                    db, dataset_id, run_id, flow, image_id, supplements, watching
                )
                values, refusal = done["values"], done["refusal"]
                failed += refusal is not None
                for w in done["report"].get("warnings") or []:
                    if w not in warnings and len(warnings) < 20:
                        warnings.append(w)
                if plan is not None:
                    made.append(_plan_result(db, plan[2], image_id, values, refusal))
    except BaseException:
        store.end_run(
            db, run_id, "failed", failed, (time.perf_counter() - total) * 1000, warnings
        )
        raise
    store.end_run(
        db,
        run_id,
        "done",
        failed,
        (time.perf_counter() - total) * 1000,
        finite(warnings),
    )
    if record and write_id is not None:

        from . import history

        history.closed(db, dataset_id, write_id, run_id, actor, job_id)
    out = store.run_of(db, dataset_id, run_id)
    if plan is not None:
        written = records.record_by_plan(
            db,
            dataset_id,
            plan,
            [{k: m[k] for k in ("image_id", "objects", "message")} for m in made],
            settings={
                "flow_run": run_id,
                "flow_revision": revision,
                "flow_write": write_id,
            },
            actor=actor,
        )
        store.set_record(db, run_id, written["id"])
        out["record_id"] = written["id"]
        notes = {m["image_id"]: m["notes"] for m in made if m["notes"]}
        out["record"] = {
            "id": written["id"],
            "number": written["number"],
            "results": written["results"],
            "notes": dict(list(notes.items())[:20]),
        }
    elif skipped:
        out["record_skipped"] = skipped
    return out

def _plan_result(db, definitions, image_id, values, refusal):
    """One image's result by the plan: its objects (None when the flow failed or its results do
    not fit the plan, message says why) and what could not be turned."""
    if refusal is not None:
        return {"image_id": image_id, "objects": None, "message": refusal, "notes": []}
    info = image_info(db, image_id)
    creates, notes = to_results.objects_of(
        values, definitions, info["width"], info["height"]
    )
    objects, problem = to_results.checked(definitions, creates)
    if problem:
        return {
            "image_id": image_id,
            "objects": None,
            "message": f"The flow's results do not fit the plan: {problem}",
            "notes": notes,
        }
    return {"image_id": image_id, "objects": objects, "message": None, "notes": notes}

def _file_name(ref):
    return "".join(c if c.isalnum() else "_" for c in ref.replace("@", "at")) or "value"

LOOK_BOXES = 300

def _number(n):
    if isinstance(n, np.generic):
        n = n.item()
    return float(n) if isinstance(n, (int, float)) and not isinstance(n, bool) else None

def _box(item):
    """[x, y, w, h] of a box (four numbers), or None."""
    if isinstance(item, np.ndarray) and item.shape == (4,):
        item = item.tolist()
    if not isinstance(item, (list, tuple)) or len(item) != 4:
        return None
    numbers = [_number(n) for n in item]
    return None if None in numbers else numbers

def look_boxes(value):

    one = _box(value)
    if one is not None:
        return [one]
    if isinstance(value, np.ndarray) and value.ndim == 2 and value.shape[1] == 4:
        value = value[:LOOK_BOXES].tolist()
    if not isinstance(value, (list, tuple)) or not value:
        return None
    boxes = [_box(item) for item in value[:LOOK_BOXES]]
    return None if None in boxes else boxes

RANDOM_CALLS = {
    "cv2.randu",
    "cv2.randn",
    "cv2.randShuffle",
    "cv2.kmeans",
    "cv2.grabCut",
    "cv2.setRNGSeed",
}

def _calls(value):
    if isinstance(value, dict):
        found = {value["call"]} if isinstance(value.get("call"), str) else set()
        return found.union(*(_calls(v) for v in value.values()))
    if isinstance(value, list):
        return set().union(*(_calls(v) for v in value))
    return set()

def _draws_random(flow):
    calls = table.facts().calls
    return any(
        calls[c]["python_name"] in RANDOM_CALLS for c in _calls(flow) if c in calls
    )

def _given_keys(dataset_id, flow, image_id):
    """The keys of a look's given inputs: the image by its id (its content's sha256), the others
    by what names them in the dataset."""
    name = image_input(flow)
    return {
        other: _digest("given", dataset_id, other, spec)
        for other, spec in (flow.get("inputs") or {}).items()
        if other != name
    } | {name: _digest("image", image_id, flow["inputs"][name])}

def _kept_whole(seen):
    return all(
        looked.KEPT.get(("picture", str((table.ROOT / path).resolve()))) is not None
        for path in [
            *seen["pictures"].values(),
            *(p for group in seen.get("picture_groups", {}).values() for p in group),
        ]
    )

def _preview_key(value):
    """Fingerprint a final value without encoding PNGs or writing trial files.
    Shape, min/max, length and the first element cannot establish equality."""
    if isinstance(value, np.ndarray):
        if value.dtype.hasobject:
            return _preview_key(value.tolist())
        a = np.ascontiguousarray(value)
        digest = hashlib.sha256()
        digest.update(str((value.shape, value.dtype.str)).encode())
        if a.size:
            digest.update(a.view(np.uint8))
        return digest.hexdigest()
    if isinstance(value, (list, tuple)):
        return _digest("list", [_preview_key(x) for x in value])
    if isinstance(value, dict):
        return _digest(
            "map", sorted((str(k), _preview_key(v)) for k, v in value.items())
        )
    if isinstance(value, (cv2.KeyPoint, cv2.DMatch)):
        return _preview_key(table.execute.json_result(value))
    return _digest("value", value.item() if isinstance(value, np.generic) else value)

def _array_snapshot(value, spec, ref, folder):
    return _digest(str(folder), ref, spec, _preview_key(value))

def _read_plane(array, request):
    from . import visuals

    value, spec, key = array
    if request.key != key:
        raise ApiError(
            409, "look_changed", "The preview changed. Open the image again."
        )
    preview = visuals.preview(value, spec, plane=request.index)
    if not preview or not preview.get("slice"):
        raise invalid("No such array plane")
    return finite(preview)

def look(db, dataset_id, flow, image_id, *, compare=False, plane=None):

    import hashlib
    import tempfile

    from agent_app.db import encoded

    from .. import pictures
    from . import color_view, coordinates, visuals

    kinds = {}
    found = check.check(flow, kinds_by_ref=kinds)
    if not found["ok"]:
        raise invalid(
            "The flow does not pass its check", problems=found["problems"][:20]
        )
    from agent_app.settings import read_settings

    looked.KEPT.resize(read_settings(db)["look_memory_mb"] * 1024 * 1024)
    written = encoded(flow)
    key = hashlib.sha256(f"{dataset_id}\u0000{written}".encode()).hexdigest()[:16]
    flow_at = table.write_root() / "looks" / key
    folder = flow_at / image_id
    looked.KEPT.put(("again", str(flow_at)), (dataset_id, flow), len(written))
    if plane is not None:
        stored = looked.KEPT.get(("array", str(folder), plane.ref))
        if stored is not None:
            return _read_plane(stored, plane)
    seen = looked.KEPT.get(("look", str(folder)))
    if (
        plane is None
        and seen is not None
        and (not compare or seen.get("compared"))
        and _kept_whole(seen)
    ):
        return seen
    notes, report, values, refusal = Notes(compare=compare), {}, {}, None
    given = given_inputs(db, dataset_id, flow, image_id)
    memory = (
        None
        if _draws_random(flow)
        else (looked.KEPT, _given_keys(dataset_id, flow, image_id))
    )
    final = {}
    start = time.perf_counter()
    with (
        tempfile.TemporaryDirectory(prefix="flow-look-") as work,
        Supplements(flow.get("files"), f"{work}/supplements") as supplements,
    ):
        try:
            final = table.in_fresh_thread(
                lambda: run_one(
                    flow, given, supplements, notes, report, values, memory=memory
                )
            )
        except StepFailed as exc:
            notes.stop()
            refusal = str(exc)
        except (ValueError, KeyError, TypeError, IndexError, cv2.error) as exc:
            notes.stop()
            refusal = table.explained(table.facts(), exc)[0]
    drawn, boxes, masks, previews = {}, {}, [], {}
    signed = {}
    groups = {}
    plane_sources = color_view.plane_sources(flow, kinds)
    frames = coordinates.frames(flow, kinds)
    views = coordinates.viewed_specs(flow, kinds)
    if plane is not None:
        if plane.ref not in values or plane.ref in given:
            raise invalid("This preview has no such step")
        value, spec = values[plane.ref], views.get(plane.ref)
        stored = (value, spec, _array_snapshot(value, spec, plane.ref, folder))
        read = _read_plane(stored, plane)
        looked.KEPT.put(
            ("array", str(folder), plane.ref), stored, looked.size_of(stored)
        )
        return read
    for ref, value in values.items():
        if ref in given:
            continue
        found = look_boxes(value)
        if found is not None:
            boxes[ref] = found

        items = kept_outputs.picture_list(value)
        if items is not None:
            value = items[0]
            if len(items) > 1:
                paths = []
                for i, picture in enumerate(items[:8]):
                    key_path = folder / f"{_file_name(ref)}.{i}.png"
                    looked.KEPT.put(("picture", str(key_path)), picture, picture.nbytes)
                    paths.append(table.shown(key_path))
                groups[ref] = paths
                drawn[ref] = paths[0]
                continue
        else:
            visual = visuals.preview(value, views.get(ref))
            if visual:
                if part := visual.get("slice"):

                    spec = views.get(ref)
                    stamp = _array_snapshot(value, spec, ref, folder)
                    stored = (value, spec, stamp)
                    looked.KEPT.put(
                        ("array", str(folder), ref), stored, looked.size_of(stored)
                    )
                    part["key"] = stamp
                    if 2 <= part["total"] <= 4 and max(visual["shape"][-2:]) <= 12:
                        array = np.asarray(value)
                        visual["plane_matrices"] = array.reshape(
                            -1, *array.shape[-2:]
                        ).tolist()
                previews[ref] = visual
                continue
        if not pictures.is_picture(value) and not color_view.dual_plane(value):
            continue
        path = folder / f"{_file_name(ref)}.png"
        numeric = value.dtype.kind in "if" and (value.ndim == 2 or value.shape[2] == 1)
        if numeric and visuals.signed_image(views.get(ref), facts := small(value)):
            signed[ref] = {k: facts[k] for k in ("min", "max")}
        elif (
            ref not in plane_sources
            and is_mask(value)
            and not visuals.measured_field(views.get(ref))
        ):
            masks.append(ref)
            value = (value.reshape(value.shape[:2]) != 0).astype(np.uint8) * 255
        looked.KEPT.put(("picture", str(path)), value, value.nbytes)
        drawn[ref] = table.shown(path)

    def final_view(value):
        key = _preview_key(value)
        info = small(value) | {"key": key}
        if compare:
            from .replay import final_key

            info["stored_key"] = final_key(value, key)
        return info

    out = {
        "image_id": image_id,
        "refusal": refusal,
        "stopped_at": notes.stopped,
        "pictures": drawn,
        "previews": previews,
        "plane_sources": plane_sources,
        "frames": frames,
        "picture_groups": groups,
        "color_spaces": {
            ref: space
            for ref, value in (values | given).items()
            if isinstance(value, np.ndarray)
            and (space := color_view.space_of(kinds.get(ref), value.shape))
        },
        "signed": signed,
        "compared": compare,
        "input_types": {
            name: {"dtype": str(value.dtype), "shape": list(value.shape)}
            for name, value in given.items()
            if isinstance(value, np.ndarray)
        },
        "final": {name: final_view(value) for name, value in final.items()},
        "boxes": boxes,
        "masks": masks,
        "steps": notes.records(),
        "ms": round((time.perf_counter() - start) * 1000, 1),
    }

    out = json.loads(json.dumps(finite(out), ensure_ascii=False))
    looked.KEPT.put(("look", str(folder)), out, looked.json_size(out))
    return out

def kept_picture(db, file):
    """A look's picture by its path, from memory; dropped (the memory was full), the look is
    made again."""
    picture = looked.KEPT.get(("picture", str(file)))
    if picture is None:
        again = looked.KEPT.get(("again", str(file.parent.parent)))
        if again is not None:
            dataset_id, flow = again
            look(db, dataset_id, flow, file.parent.name)
            picture = looked.KEPT.get(("picture", str(file)))
    if picture is None:
        from agent_app.errors import not_found

        raise not_found(f"File {file.name}")
    return picture
