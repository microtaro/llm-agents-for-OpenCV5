import hashlib
import json
import tempfile
import time

import cv2
import numpy as np

from ..table import table
from . import adjust, check, comparison, contact, runner, section_checks, store
from . import outputs as kept_outputs
from .adjust import number as _number
from .adjust import step_at
from .supplements import Supplements

VALUES_MAX = 15
NAMES_MAX = 10

SHEET_IMAGES = 6
SHEET_VALUES = 8
TILE = 256

TILE_IMAGES = 24

def _picture(value):
    from .. import pictures

    return (
        isinstance(value, np.ndarray)
        and value.ndim in (2, 3)
        and min(value.shape[:2]) >= 8
        and pictures.is_picture(value)
    )

def marks(done):
    """Compare exact saved results. Retain counts separately for range summaries."""
    out = {}
    for key, record in done["outputs"].items():
        value = done["values"][key]
        mark = {
            "content": record.get("sha256") or [i["sha256"] for i in record["items"]]
        }
        if isinstance(value, (list, tuple)) and "items" not in record:
            mark["count"] = len(value)
        elif isinstance(value, np.ndarray) and value.ndim and not _picture(value):
            mark["count"] = int(value.shape[0])
        out[key] = mark
    return out

def base_run(trial):
    now = trial["answer"]["now"]
    return next(
        (
            v["run"]["id"]
            for v in trial["variants"]
            if v["run"] and v["change"].get("value") == now
        ),
        None,
    )

def saved_results(db, run_id):
    return {
        r["image_id"]: json.loads(r["outputs_json"]) if r["outputs_json"] else None
        for r in db.execute(
            "SELECT image_id, outputs_json FROM flow_results WHERE run_id=?", (run_id,)
        )
    }

def flows_at(flow, at, arg, values):
    """Each variant is resolved against the same original, including fixed inputs."""
    target = adjust.bind(flow, at, arg)
    now = target.written
    tried = {now, *(target.checked(v) for v in values)}
    return now, [
        (v, adjust.with_values(flow, [{"at": at, "arg": arg, "value": v}]))
        for v in sorted(tried)
    ]

def _span(rows, now, keep):
    """[low, high] of the values around now that keep holds for, or None."""
    index = next(i for i, row in enumerate(rows) if row["value"] == now)
    if not keep(rows[index]):
        return None
    low = high = index
    while low > 0 and keep(rows[low - 1]):
        low -= 1
    while high < len(rows) - 1 and keep(rows[high + 1]):
        high += 1
    return [rows[low]["value"], rows[high]["value"]]

def _shown_rows(values, now):
    """The values the sheet shows: all, else SHEET_VALUES spread over them with the one now."""
    if len(values) <= SHEET_VALUES:
        return list(values)
    at = {
        round(i * (len(values) - 1) / (SHEET_VALUES - 2))
        for i in range(SHEET_VALUES - 1)
    }
    return [v for i, v in enumerate(values) if i in at or v == now]

def _small(array, width):
    """An 8 bit BGR picture of array, width wide; a two-valued one (a mask, edges) thickened
    first so that its thin lines stay seen."""
    from .. import pictures

    picture = np.asarray(pictures.as_image(array).convert("RGB"))[:, :, ::-1].copy()
    h, w = picture.shape[:2]
    if len(np.unique(picture)) <= 2 and w > width:
        k = max(1, round(w / width))
        picture = cv2.dilate(picture, np.ones((k, k), np.uint8))
    return cv2.resize(
        picture, (width, max(1, round(h * width / w))), interpolation=cv2.INTER_AREA
    )

def _corners(item):

    if isinstance(item, dict):
        rect = item.get("xywh", item.get("bbox"))
        if rect is not None:
            item = rect
        else:
            return item.get("points", item.get("contour"))
    flat = np.asarray(item, dtype=object)
    if flat.shape == (4,) and all(_number(v) or isinstance(v, np.number) for v in flat):
        x, y, w, h = (float(v) for v in flat)
        return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
    return item

def _shapes(value):
    """value as a list of point arrays (contours, boxes' corners, a plan's objects), or None;
    an empty list is no shape found (the image drawn with nothing on it)."""
    items = value if isinstance(value, (list, tuple)) else None
    if items is None and isinstance(value, np.ndarray) and value.ndim == 3:
        items = list(value)
    if items is None:
        return None
    out = []
    for item in items:
        try:
            coords = np.asarray(_corners(item), dtype=np.float64)
            if (
                coords.ndim < 2
                or coords.shape[-1] != 2
                or not np.isfinite(coords).all()
            ):
                return None
            points = coords.reshape(-1, 2)
        except (ValueError, TypeError):
            return None
        if len(points) < 2:
            return None
        out.append(np.clip(np.round(points), -1e6, 1e6).astype(np.int32))
    return out

def tile(value, image, width=TILE, *, spec=None, shared=False):
    """One cell of the sheet: a picture value as it is, a list of shapes drawn on the image,
    else the image grayed with why."""
    items = kept_outputs.picture_list(value)
    if items is not None:
        value = items[0]
    if spec and items is None:
        from agent_app.errors import ApiError

        from . import color_view, visuals

        try:
            panel = contact.draw(value, spec, image, width)
            if panel is None and _picture(value):
                facts = runner.small(value)
                if visuals.signed_image(spec, facts):
                    limit = max(
                        abs(facts.get("min") or 0), abs(facts.get("max") or 0), 1e-20
                    )
                    panel = contact.signed(value, spec, limit, width)
            if isinstance(panel, contact.Scaled) and not shared:
                return panel.draw(panel.limits)
            if panel is not None:
                return panel
            if _picture(value):
                return _small(
                    color_view.as_bgr(value, color_view.space_of(spec, value.shape)),
                    width,
                )
        except (ApiError, cv2.error, TypeError, ValueError, OverflowError):

            value = None
    if _picture(value):
        return _small(value, width)
    if isinstance(value, (list, tuple)) and not value and image is None:
        value = None
    base = image if isinstance(image, np.ndarray) else np.zeros((96, 128), np.uint8)
    gray = base if base.ndim == 2 else cv2.cvtColor(base[:, :, :3], cv2.COLOR_BGR2GRAY)
    drawn = cv2.cvtColor((gray * 0.6).astype(np.uint8), cv2.COLOR_GRAY2BGR)

    objects = isinstance(value, (list, tuple)) and all(
        isinstance(v, dict) for v in value
    )
    shapes = _shapes(value) if (not spec or objects) else None
    if shapes is not None:
        thick = max(2, round(drawn.shape[1] / width) * 2)
        if shapes:
            cv2.polylines(drawn, shapes, True, (40, 40, 240), thick)
        return _small(drawn, width)
    out = _small(drawn, width)
    why = "none" if value is None else "no picture"
    cv2.putText(out, why, (6, 22), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 200, 255), 2)
    return out

def _image_labels(db, ids):
    """Keep distinct images in distinct columns even across same-named imports."""
    from agent_app.images import image_names

    names = image_names(db, ids)
    if len(set(names.values())) == len(names):
        return names, {}

    unique = {key: f"{n}. {names[key]}" for n, key in enumerate(ids, 1)}
    return unique, unique

def _pixels(cells):

    digest = hashlib.sha256()
    for key, cell in cells.items():
        digest.update(repr((key, cell.shape)).encode())
        digest.update(np.ascontiguousarray(cell))
    return digest.hexdigest()

def sheet(cells, values, names, now):
    """cells: {(value, image name): tile}; rows the values (the one now marked), columns the
    images, their names on top."""
    left, top = 96, 26
    heights = [max(cells[(v, n)].shape[0] for n in names) for v in values]
    out = np.full(
        (top + sum(heights) + 2 * len(values), left + (TILE + 2) * len(names), 3),
        255,
        np.uint8,
    )
    for j, name in enumerate(names):
        number = str(j + 1)
        caption = number
        if name.isascii() and name != number:
            caption = (
                name[:20]
                if name.startswith(number + ". ")
                else f"{number}. {name[:17]}"
            )
        cv2.putText(
            out,
            caption,
            (left + j * (TILE + 2) + 4, 18),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            (0, 0, 0),
            1,
        )
    y = top
    for value, h in zip(values, heights, strict=True):

        label = (
            f"{value:g}" + (" now" if value == now else "")
            if _number(value)
            else str(value)
        )
        cv2.putText(
            out,
            label,
            (4, y + 22),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            (0, 0, 200) if value == now else (0, 0, 0),
            1,
        )
        for j, name in enumerate(names):
            cell = cells[(value, name)]
            x = left + j * (TILE + 2)
            out[y : y + cell.shape[0], x : x + cell.shape[1]] = cell
        y += h + 2
    return out

SHEET_SIDE = 1600
RENDERER = "typed-3"

def _kept_sheet(db, kind, facts, draw, side=SHEET_SIDE):

    from agent_app.sheets import _kept

    def make():
        picture = draw()
        scale = side / max(picture.shape[:2])
        if scale < 1:
            picture = cv2.resize(
                picture, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA
            )
        ok, data = cv2.imencode(".jpg", picture, [cv2.IMWRITE_JPEG_QUALITY, 90])
        if not ok:
            raise ValueError("The sheet could not be written as a JPEG")

        return data.tobytes(), []

    return _kept(db, kind, facts | {"renderer": RENDERER}, make)

PICTURE_SIDE = 2048

def trial_flow(db, dataset_id, trial):
    """Every column, including the baseline, uses the same held settings."""
    flow = _original_flow(db, dataset_id, trial)
    held = (trial.get("answer") or {}).get("held")
    if flow and held:
        from . import survey

        return survey.with_values(flow, held)
    return flow

def _original_flow(db, dataset_id, trial):
    """The flow a trial tried, as it was: its write's, else its version's; None when neither is
    kept (a sweep kept before its write was)."""
    if trial["write_id"] is not None:
        row = store.write_row(db, dataset_id, trial["write_id"])
        if row is not None:
            return json.loads(row["flow_json"])
    if trial["revision"] is not None:
        row = store.version_row(db, dataset_id, trial["revision"])
        if row is not None:
            return json.loads(row["flow_json"])
    return None

def cell_picture(db, dataset_id, trial, value, image_id):

    flow = trial_flow(db, dataset_id, trial)
    if flow is None:
        raise ValueError("The flow this trial tried is not kept")
    show = ((trial["answer"] or {}).get("tiles") or {}).get("show")
    if show is None:
        raise ValueError("This trial kept no pictures")
    moved = dict(flows_at(flow, trial["at"], trial["arg"], [value])[1])[value]

    def draw():
        given = runner.given_inputs(db, dataset_id, moved, image_id)
        image = given.get(runner.image_input(moved))
        watch = {show: None}
        with (
            tempfile.TemporaryDirectory(prefix="cell-") as folder,
            Supplements(moved.get("files"), folder) as supplements,
        ):
            try:
                made = table.in_fresh_thread(
                    lambda: runner.run_one(
                        moved, given, supplements, runner.Notes(), {}, watch=watch
                    )
                )
            except Exception:  # noqa: BLE001 - refused on the image: drawn as the tile was
                made = {}
        seen = watch.get(show)

        width = max(TILE, image.shape[1]) if isinstance(image, np.ndarray) else TILE
        return tile(
            seen if seen is not None else made.get(show),
            image,
            width,
            spec=contact.spec_for(moved, show),
        )

    facts = {"flow": moved, "show": show, "image": image_id, "side": PICTURE_SIDE}
    return _kept_sheet(db, "range-cell", facts, draw, PICTURE_SIDE)["image"]

def _tile_show(flow, given, supplements):
    """The result the kept pictures show when none is named: the first that is a picture (an
    image with the result drawn), else a list of shapes or of the plan's objects (drawn on the
    image; an empty list is the image with nothing found), else a list of pictures, else the
    first result."""
    names = list((flow.get("results") or {"result": flow.get("result")}).keys())
    try:
        made = table.in_fresh_thread(
            lambda: runner.run_one(flow, given, supplements, runner.Notes(), {})
        )
    except Exception:  # noqa: BLE001 - the image fails at the value now: the first result
        return names[0]
    pictures = [n for n in names if _picture(made.get(n))]
    shapes = [n for n in names if _shapes(made.get(n)) is not None]
    lists = [n for n in names if kept_outputs.picture_list(made.get(n)) is not None]
    return (pictures or shapes or lists or names)[0]

def _keep_tiles(cells, values, names, key):
    """Each (value, image) picture as its own file, for the screen: {folder, files i-j.jpg}."""
    folder = table.write_root() / "sweeps" / key
    folder.mkdir(parents=True, exist_ok=True)
    for i, value in enumerate(values):
        for j, name in enumerate(names):
            cell = cells.get((value, name))
            cv2.imwrite(
                str(folder / f"{i}-{j}.jpg"),
                cell if cell is not None else tile(None, None),
                [cv2.IMWRITE_JPEG_QUALITY, 85],
            )
    return table.shown(folder)

def _runs_of(db, dataset_id, keep, trial_id, variants, images):
    """Each variant ((number, label, change, flow or None when refused)) put in the trial, with
    a run begun for each that is not refused; their run ids (None for a refused one)."""
    settings = runner.settings_now()
    out = []
    for number, label, change, moved in variants:
        run_id = (
            store.start_run(
                db,
                dataset_id,
                keep["revision"],
                keep["write_id"],
                keep["actor"],
                images,
                settings,
                job_id=keep.get("job_id"),
                trial=(trial_id, number),
                program=moved,
            )
            if moved is not None
            else None
        )
        store.put_variant(db, trial_id, number, label, change, run_id)
        out.append(run_id)
    return out

class _Runs:
    """The variants' runs ended as they went: done with their refusals, time and warnings, or
    failed when the trial stopped on the way."""

    def __init__(self, db, run_ids):
        self.db, self.ids = db, run_ids
        self.failed = [0] * len(run_ids)
        self.ms = [0.0] * len(run_ids)
        self.warnings = [[] for _ in run_ids]

    def add(self, i, done):
        self.failed[i] += done["refusal"] is not None
        self.ms[i] += done["ms"]
        for w in done["report"].get("warnings") or []:
            if w not in self.warnings[i] and len(self.warnings[i]) < 20:
                self.warnings[i].append(w)

    def __enter__(self):
        return self

    def __exit__(self, kind, *_):
        for i, run_id in enumerate(self.ids):
            if run_id is not None:
                store.end_run(
                    self.db,
                    run_id,
                    "failed" if kind else "done",
                    self.failed[i],
                    self.ms[i],
                    runner.finite(self.warnings[i]),
                )
        return False

def sweep(
    db,
    dataset_id,
    flow,
    at,
    arg,
    values,
    image_ids,
    show=None,
    show_images=None,
    *,
    keep,
):
    """The answer of one sweep (the module's doc). keep: what the trial is of ({flow (as the
    screen names it), revision, write_id, actor, job_id}); the answer says the trial (kept)."""
    now, tried = flows_at(flow, at, arg, values)
    if len(tried) > VALUES_MAX + 1:
        raise ValueError(f"values: at most {VALUES_MAX}")
    if (
        show is not None
        and step_at(flow.get("steps"), show) is None
        and show not in (flow.get("results") or {})
    ):
        raise ValueError(f"show: no step makes {show!r} and no result is so named")
    seen_in = (show_images or image_ids)[:SHEET_IMAGES] if show else []
    if missing := [i for i in seen_in if i not in image_ids]:
        raise ValueError(f"show_images: not among the images run: {missing[:3]}")
    shown_values = _shown_rows([v for v, _ in tried], now) if show else []
    cells = {}
    rows = []
    for value, moved in tried:
        found = check.check(moved)
        rows.append(
            {
                "value": value,
                "ok": 0,
                "failed": 0,
                "changed": 0,
                "changed_images": [],
                "failures": [],
                "counts": {},
                "refused": None if found["ok"] else found["problems"][:3],
            }
        )
    names, aliases = _image_labels(db, image_ids)
    tile_ids = list(dict.fromkeys([*seen_in, *image_ids]))[
        : max(TILE_IMAGES, len(seen_in))
    ]
    trial_id = store.start_trial(
        db,
        dataset_id,
        "range",
        keep["actor"],
        flow=keep["flow"],
        write_id=keep["write_id"],
        revision=keep["revision"],
        at=at,
        arg=arg,
        image_ids=list(image_ids),
        job_id=keep.get("job_id"),
    )
    run_ids = _runs_of(
        db,
        dataset_id,
        keep,
        trial_id,
        [
            (
                number,
                store.value_label(value),
                {"at": at, "arg": arg, "value": value},
                None if row["refused"] else moved,
            )
            for number, ((value, moved), row) in enumerate(
                zip(tried, rows, strict=True)
            )
        ],
        len(image_ids),
    )
    watching = [
        section_checks.watched(moved) if run_id else set()
        for (_, moved), run_id in zip(tried, run_ids, strict=True)
    ]
    started = time.perf_counter()
    with (
        tempfile.TemporaryDirectory(prefix="sweep-") as folder,
        Supplements(flow.get("files"), folder) as supplements,
        _Runs(db, run_ids) as kept_runs,
    ):
        tile_show = show or _tile_show(
            dict(tried)[now],
            runner.given_inputs(db, dataset_id, flow, tile_ids[0]),
            supplements,
        )
        digests = [hashlib.sha256() for _ in tried]
        specs = [
            contact.spec_for(moved, tile_show) if run_id else None
            for (_, moved), run_id in zip(tried, run_ids, strict=True)
        ]
        for image_id in image_ids:
            given = runner.given_inputs(db, dataset_id, flow, image_id)
            given_image = given.get(runner.image_input(flow))
            records = []
            for i, ((value, moved), row) in enumerate(zip(tried, rows, strict=True)):
                if row["refused"]:
                    row["failed"] += 1
                    records.append(None)
                    continue
                own = {
                    k: v.copy() if isinstance(v, np.ndarray) else v
                    for k, v in given.items()
                }
                tiled = image_id in tile_ids
                done = runner.one_image(
                    db,
                    dataset_id,
                    run_ids[i],
                    moved,
                    image_id,
                    supplements,
                    watching[i],
                    given=own,
                    also=[tile_show] if tiled else [],
                )
                kept_runs.add(i, done)
                made = done["values"]
                if tiled:
                    seen_value = done["watch"].get(tile_show)
                    cells[(value, names[image_id])] = tile(
                        seen_value if seen_value is not None else made.get(tile_show),
                        given_image,
                        spec=specs[i],
                    )
                if done["refusal"] is not None:
                    _failed(row, names[image_id], done["refusal"])
                    records.append(None)
                    continue
                row["ok"] += 1
                seen = marks(done)
                for name, m in seen.items():
                    if "count" in m:
                        low, high = row["counts"].get(name, [m["count"], m["count"]])
                        row["counts"][name] = [
                            min(low, m["count"]),
                            max(high, m["count"]),
                        ]
                records.append(done["outputs"])

            for index, record in enumerate(records):
                if not record or any(
                    "items" in r and r.get("len") != len(r["items"])
                    for r in record.values()
                ):
                    digests[index] = None
                elif digests[index] is not None:
                    key = sorted(
                        (k, comparison.signature(v)) for k, v in record.items()
                    )
                    digests[index].update(hashlib.sha256(repr(key).encode()).digest())
            base = records[[v for v, _ in tried].index(now)]
            for row, seen in zip(rows, records, strict=True):
                if (
                    seen is not None
                    and base is not None
                    and comparison.changes(base, seen)
                ):
                    row["changed"] += 1
                    if len(row["changed_images"]) < NAMES_MAX:
                        row["changed_images"].append(names[image_id])
    for row in rows:
        if not row["refused"]:
            del row["refused"]
    out = {
        "at": at,
        "arg": arg,
        "now": now,
        "images": len(image_ids),
        "seconds": round(time.perf_counter() - started, 1),
        "values": rows,
        "steady": _span(rows, now, lambda r: r["failed"] == 0 and r["changed"] == 0),
        "all_ok": _span(rows, now, lambda r: r["failed"] == 0),
    }
    groups = {}
    for (value, _), digest in zip(tried, digests, strict=True):
        if digest is not None and image_ids:
            groups.setdefault(digest.digest(), []).append(value)
    out["identical_outputs"] = [g for g in groups.values() if len(g) > 1]
    if aliases:
        out["image_labels"] = aliases
    content = _pixels(cells)
    tried_values = [v for v, _ in tried]
    out["tiles"] = {
        "show": tile_show,
        "images": [names[i] for i in tile_ids],
        "values": tried_values,
        "folder": _keep_tiles(
            cells,
            tried_values,
            [names[i] for i in tile_ids],
            hashlib.sha256(
                repr(
                    (flow, at, arg, tried_values, tile_show, tile_ids, content)
                ).encode()
            ).hexdigest()[:16],
        ),
    }
    if show:
        for value in shown_values:
            for image_id in seen_in:
                cells.setdefault((value, names[image_id]), tile(None, None))
        kept_sheet = _kept_sheet(
            db,
            "range",
            {
                "flow": flow,
                "at": at,
                "arg": arg,
                "values": shown_values,
                "show": show,
                "images": seen_in,
                "content": content,
            },
            lambda: sheet(cells, shown_values, [names[i] for i in seen_in], now),
        )
        out["sheet"] = {
            "image": kept_sheet["image"],
            "show": show,
            "values": shown_values,
            "images": [names[i] for i in seen_in],
        }
    if out["all_ok"] is None:
        most = max(r["ok"] for r in rows)
        best = min(
            (r for r in rows if r["ok"] == most),
            key=lambda r: abs(r["value"] - now),
        )
        out["best"] = {"value": best["value"], "ok": most}
    if keep.get("held"):
        out["held"] = keep["held"]
    store.end_trial(db, trial_id, out)
    return out | {"kept": trial_id}

def add_value(db, dataset_id, trial, value, *, actor):

    from agent_app.images import image_names

    answer = trial["answer"] or {}
    if trial["kind"] != "range" or not answer.get("values"):
        raise ValueError("Not a range trial with its answer")
    flow = trial_flow(db, dataset_id, trial)
    if flow is None:
        raise ValueError("The flow this trial tried is not kept")
    at, arg = trial["at"], trial["arg"]
    now, tried = flows_at(flow, at, arg, [value])

    value, moved = next((v, m) for v, m in tried if v == value)
    rows = answer["values"]
    if any(r["value"] == value for r in rows):
        return answer
    found = check.check(moved)
    row = {
        "value": value,
        "ok": 0,
        "failed": 0,
        "changed": 0,
        "changed_images": [],
        "failures": [],
        "counts": {},
        "refused": None if found["ok"] else found["problems"][:3],
    }
    baseline = saved_results(db, base_run(trial))
    image_ids = trial["image_ids"] or runner.dataset_images(db, dataset_id)
    names = answer.get("image_labels") or image_names(db, image_ids)
    if len(names) != len(set(names.values())):
        raise ValueError(
            "This historical range has ambiguous image names. Run a new range."
        )
    tiles = answer.get("tiles")
    show = tiles.get("show") if tiles else None
    keep = {
        "revision": trial["revision"],
        "write_id": trial["write_id"],
        "actor": actor,
        "job_id": None,
    }
    [run_id] = _runs_of(
        db,
        dataset_id,
        keep,
        trial["id"],
        [
            (
                len(trial["variants"]),
                store.value_label(value),
                {"at": at, "arg": arg, "value": value},
                None if row["refused"] else moved,
            )
        ],
        len(image_ids),
    )
    watching = section_checks.watched(moved) if run_id else set()
    cells = {}
    started = time.perf_counter()
    with (
        tempfile.TemporaryDirectory(prefix="sweep-") as folder,
        Supplements(flow.get("files"), folder) as supplements,
        _Runs(db, [run_id]) as kept_runs,
    ):
        spec = contact.spec_for(moved, show) if run_id and tiles else None
        for image_id in image_ids:
            name = names[image_id]
            if row["refused"]:
                row["failed"] += 1
                continue
            given = runner.given_inputs(db, dataset_id, flow, image_id)
            image = given.get(runner.image_input(flow))
            tiled = bool(tiles) and name in tiles["images"]
            done = runner.one_image(
                db,
                dataset_id,
                run_id,
                moved,
                image_id,
                supplements,
                watching,
                given=runner.copied(given),
                also=[show] if tiled and show else [],
            )
            kept_runs.add(0, done)
            made = done["values"]
            if tiled:
                seen_value = done["watch"].get(show)
                cells[name] = tile(
                    seen_value if seen_value is not None else made.get(show),
                    image,
                    spec=spec,
                )
            if done["refusal"] is not None:
                _failed(row, name, done["refusal"])
                continue
            row["ok"] += 1
            seen = marks(done)
            for n, m in seen.items():
                if "count" in m:
                    low, high = row["counts"].get(n, [m["count"], m["count"]])
                    row["counts"][n] = [min(low, m["count"]), max(high, m["count"])]
            base = baseline.get(image_id)
            if base is not None and comparison.changes(base, done["outputs"]):
                row["changed"] += 1
                if len(row["changed_images"]) < NAMES_MAX:
                    row["changed_images"].append(name)
    if not row["refused"]:
        del row["refused"]
    rows = sorted([*rows, row], key=lambda r: r["value"])
    out = answer | {
        "values": rows,
        "seconds": round(answer.get("seconds", 0) + time.perf_counter() - started, 1),
        "steady": _span(rows, now, lambda r: r["failed"] == 0 and r["changed"] == 0),
        "all_ok": _span(rows, now, lambda r: r["failed"] == 0),
    }
    out.pop(
        "identical_outputs", None
    )
    out.pop("best", None)
    if out["all_ok"] is None:
        most = max(r["ok"] for r in rows)
        best = min(
            (r for r in rows if r["ok"] == most), key=lambda r: abs(r["value"] - now)
        )
        out["best"] = {"value": best["value"], "ok": most}
    if tiles:
        out["tiles"] = tiles | _tiles_with(tiles, value, cells)
    store.end_trial(db, trial["id"], out)
    return out

def _tiles_with(tiles, value, cells):
    """The kept pictures with one value's put among them: a new folder, the others' files copied
    to their new places (a file is named by its value's place, i-j.jpg)."""
    values = sorted([*tiles["values"], value])
    old = table.ROOT / tiles["folder"]
    folder = (
        table.write_root()
        / "sweeps"
        / hashlib.sha256(repr((tiles["folder"], values)).encode()).hexdigest()[:16]
    )
    folder.mkdir(parents=True, exist_ok=True)
    for i, v in enumerate(values):
        for j, name in enumerate(tiles["images"]):
            target = folder / f"{i}-{j}.jpg"
            if v == value:
                cell = cells.get(name)
                cv2.imwrite(
                    str(target),
                    cell if cell is not None else tile(None, None),
                    [cv2.IMWRITE_JPEG_QUALITY, 85],
                )
            else:
                source = old / f"{tiles['values'].index(v)}-{j}.jpg"
                if source.is_file():
                    target.write_bytes(source.read_bytes())
    return {"values": values, "folder": table.shown(folder)}

def _failed(row, name, why):
    row["failed"] += 1
    if len(row["failures"]) < 3:
        row["failures"].append({"image": name, "why": why[:300]})

COMPARE_MAX = 4

def section_variant(flow, section_id, variant):
    """Build both the initial comparison and any later replay the same way."""
    from types import SimpleNamespace

    from .routes import section_written

    return section_written(
        flow,
        SimpleNamespace(
            at=section_id, steps=variant.get("steps"), files=variant.get("files")
        ),
    )

def compare(
    db,
    dataset_id,
    flow,
    section_id,
    variants,
    image_ids,
    show=None,
    *,
    keep,
    expanded_from=None,
):

    from agent_app.errors import ApiError

    if not 1 <= len(variants) <= COMPARE_MAX:
        raise ValueError(f"variants: 1 to {COMPARE_MAX}")
    sections = {
        str(s.get("id")): s for s in flow.get("sections") or [] if isinstance(s, dict)
    }
    if section_id not in sections:
        raise ValueError(
            f"section: no section {section_id!r}; sections: {', '.join(sections)}"
        )
    show = show or next(iter(sections[section_id].get("gives") or {}), None)
    if show is None:
        raise ValueError("show: the section gives nothing; name a ref")

    sampled = list(image_ids)[:SHEET_IMAGES]
    images = list(image_ids) if expanded_from else sampled
    labels_by_id, _ = _image_labels(db, images)
    names = {i: labels_by_id[i] for i in sampled}
    rows, tried = [], []
    labels = "ABCD"
    if expanded_from:
        if len(variants) != 1 or expanded_from["label"] not in tuple(labels):
            raise ValueError("Unknown saved alternative")
        labels = expanded_from["label"]
    for label, variant in [("now", None), *zip(labels, variants, strict=False)]:
        row = {"row": label, "name": "now" if variant is None else variant.get("name")}
        moved = flow
        if variant is not None:
            try:
                moved = section_variant(flow, section_id, variant)
            except ApiError as exc:
                row["refused"] = [exc.message]
                moved = None
        if moved is not None:
            found = check.check(moved)
            if not found["ok"]:
                row["refused"] = found["problems"][:5]
                moved = None
        row |= {"ok": 0, "failed": 0, "failures": [], "section": {}}
        rows.append(row)
        tried.append(moved)
    cells = {}
    trial_id = store.start_trial(
        db,
        dataset_id,
        "way",
        keep["actor"],
        flow=keep["flow"],
        write_id=keep["write_id"],
        revision=keep["revision"],
        section=section_id,
        image_ids=images,
        job_id=keep.get("job_id"),
    )
    run_ids = _runs_of(
        db,
        dataset_id,
        keep,
        trial_id,
        [
            (
                number,
                row["row"],
                {"section": section_id}
                | (
                    {}
                    if variant is None
                    else {
                        "name": variant.get("name"),
                        "steps": variant.get("steps"),
                        "files": variant.get("files"),
                    }
                ),
                moved,
            )
            for number, (row, moved, variant) in enumerate(
                zip(rows, tried, [None, *variants], strict=True)
            )
        ],
        len(images),
    )
    started = time.perf_counter()
    with (
        tempfile.TemporaryDirectory(prefix="compare-") as folder,
        _Runs(db, run_ids) as kept_runs,
    ):
        for i, (row, moved) in enumerate(zip(rows, tried, strict=True)):
            if moved is None:
                for image_id in sampled:
                    cells[(row["row"], names[image_id])] = tile(None, None)
                continue
            spec = contact.spec_for(moved, show)
            with Supplements(
                moved.get("files"), f"{folder}/{row['row']}"
            ) as supplements:
                for image_id in images:
                    name = names.get(image_id)
                    given = runner.given_inputs(db, dataset_id, moved, image_id)
                    image = given.get(runner.image_input(moved))
                    done = runner.one_image(
                        db,
                        dataset_id,
                        run_ids[i],
                        moved,
                        image_id,
                        supplements,
                        section_checks.watched(moved),
                        given=given,
                        also=[show] if name is not None else [],
                    )
                    kept_runs.add(i, done)
                    if name is not None:
                        cells[(row["row"], name)] = tile(
                            done["watch"].get(show), image, spec=spec, shared=True
                        )
                    if done["refusal"] is None:
                        row["ok"] += 1
                    else:
                        _failed(
                            row,
                            labels_by_id[image_id],
                            done["refusal"],
                        )
                    verdict = done["judged"].get(section_id)
                    if verdict and name is not None:
                        row["section"][name] = verdict["status"]
    contact.finish(cells)
    shown_names = [names[i] for i in sampled]
    kept_sheet = _kept_sheet(
        db,
        "way",
        {
            "flow": flow,
            "section": section_id,
            "variants": variants,
            "content": _pixels(cells),
            "show": show,
            "images": images,
        },
        lambda: sheet(cells, [r["row"] for r in rows], shown_names, "now"),
    )
    out = {
        "section": section_id,
        "show": show,
        "images": shown_names,
        "seconds": round(time.perf_counter() - started, 1),
        "rows": rows,
        "sheet": {
            "image": kept_sheet["image"],
            "renderer": RENDERER,
            "show": show,
            "rows": [r["row"] for r in rows],
        },
    }
    if expanded_from:
        out.update(
            expanded_from=expanded_from,
            total=len(images),
            before=run_ids[0],
            after=run_ids[1],
        )
    store.end_trial(db, trial_id, out)
    return out | {"kept": trial_id}

def way_view(db, dataset, trial):
    """A view of a saved comparison. No replay or edits of its historical record."""
    from agent_app.errors import ApiError

    from . import run_values, visual_delta
    from .image_pixels import read_pixels

    original = _original_flow(db, dataset, trial)
    section = next(
        (
            s
            for s in (original or {}).get("sections", [])
            if s.get("id") == trial["section"]
        ),
        {},
    )
    info = {"name": section.get("name"), "source": "legacy"}
    saved = trial["answer"].get("sheet") or {}
    if saved.get("renderer") in ("typed-1", "typed-2", RENDERER):
        info["source"] = "step"
        return info
    ref = saved.get("show")
    images = (trial.get("image_ids") or [])[:SHEET_IMAGES]
    if not ref or not images:
        return info
    labels = [v["label"] for v in trial["variants"]]
    columns = [str(i + 1) for i in range(len(images))]

    def render():
        cells = {}
        for v in trial["variants"]:
            label = v["label"]
            if not v["run"]:
                for col in columns:
                    cells[(label, col)] = tile(None, None)
                continue
            run = v["run"]["id"]
            specs = run_values.of_run(db, dataset, run).outputs
            matches = [
                (key, spec) for key, spec in specs.items() if spec.get("ref") == ref
            ]
            if not matches:
                raise ValueError("No saved final output for this step")
            key, spec = matches[0]
            for image, col in zip(images, columns, strict=True):
                row = db.one(
                    "SELECT outputs_json FROM flow_results WHERE run_id=? AND image_id=?",
                    (run, image),
                )
                record = (json.loads(row[0]) if row and row[0] else {}).get(key)
                if not record or "items" in record:
                    raise ValueError("Missing record")
                value = (
                    comparison.value(db, record)
                    if record.get("ext") == "json"
                    else visual_delta._array(
                        kept_outputs.find(db, record["sha256"], record["ext"])
                    )
                )
                if value is None:
                    raise ValueError("Missing value")
                given = read_pixels(runner.image_path(db, image))
                cells[(label, col)] = tile(value, given, spec=spec, shared=True)
        contact.finish(cells)
        return sheet(cells, labels, columns, "now")

    try:
        drawn = _kept_sheet(
            db,
            "way-outputs",
            {"trial": trial["id"], "images": images, "ref": ref},
            render,
        )
    except (ApiError, ValueError, KeyError, TypeError, OSError, cv2.error):
        return info
    return info | {"source": "saved", "image": drawn["image"]}
