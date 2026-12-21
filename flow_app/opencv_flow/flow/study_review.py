"""Read-only evidence for a decision, across compatible sweeps.

The index compares stored content keys. Only the selected input and the few
distinct outcomes being displayed need their picture files decoded.
"""

import json
from dataclasses import dataclass, field
from itertools import chain

import cv2
import numpy as np
from agent_app.actors import is_agent
from agent_app.db import encoded, now
from agent_app.errors import ApiError, invalid, not_found

from . import (
    adjust,
    comparison,
    experiments,
    records,
    run_values,
    studies,
    study_pictures,
    trial_differences,
)

def _signature(value):
    if "items" in value and value.get("len") != len(value["items"]):
        return None
    if not any(k in value for k in ("sha256", "items", "value", "geometry_key")):
        return None
    return (value.get("dtype"), comparison.signature(value))

@dataclass
class Candidate:
    value: float
    run: str | None
    manual: bool
    cells: dict = field(default_factory=dict)
    failures: set = field(default_factory=set)

    def complete(self, images, outputs):
        return bool(images and outputs) and all(
            self.cells.get(i, {}).get(k) is not None for i in images for k in outputs
        )

@dataclass
class Series:
    source: dict
    images: list
    now: float
    held: list
    target: str | None
    candidates: dict
    trials: list
    goals: dict

    def merge(self, other):
        """Overlapping evidence must agree, including failed/missing observations."""
        common = self.candidates.keys() & other.candidates.keys()
        if self.now not in common:
            return False
        for n in common:
            a, b = self.candidates[n], other.candidates[n]
            if a.cells != b.cells or a.failures != b.failures or not a.cells:
                return False
        self.trials.extend(other.trials)
        self.goals.update(other.goals)
        for n, c in other.candidates.items():
            if n not in self.candidates or self.candidates[n].manual and not c.manual:
                self.candidates[n] = c
        return True

    def outputs(self):
        return list(
            dict.fromkeys(
                k
                for c in self.candidates.values()
                for cell in c.cells.values()
                for k in cell
            )
        )

    def differences(self, image):
        seen = {}
        changed = set()
        for c in self.candidates.values():
            for k, v in c.cells.get(image, {}).items():
                if v is not None and seen.setdefault(k, v) != v:
                    changed.add(k)
        return changed

    def primary(self, keys, changes):
        """Prefer the requested result when it varies. Intermediate previews
        aren't saved final outputs. Show a changed final result in that case."""
        affected = {k: sum(k in delta for delta in changes) for k in keys}
        if self.target in keys and (
            affected[self.target] or not any(affected.values())
        ):
            return self.target
        pictures = {
            k
            for c in self.candidates.values()
            for cell in c.cells.values()
            for k, sig in cell.items()
            if sig and sig[1][0] == "png"
        }
        return max(keys, key=lambda k: (affected[k], k in pictures), default=None)

    def overview(self):
        outputs = self.outputs()
        changes = [self.differences(i) for i in self.images]
        affected = set().union(*changes)
        signatures = {}
        rows = []
        for n, c in sorted(self.candidates.items()):
            key = None
            if c.complete(self.images, outputs):
                signature = tuple(c.cells[i][k] for i in self.images for k in outputs)
                key = signatures.setdefault(signature, n)
            rows.append(
                {
                    "value": n,
                    "group": key,
                    "failed": len(c.failures),
                    "manual": c.manual,
                }
            )
        return {
            **self.source,
            "trials": self.trials,
            "goals": list(self.goals.values()),
            "now": self.now,
            "held": self.held,
            "values": rows,
            "images": len(self.images),
            "changed": sum(bool(c) for c in changes),
            "outputs": outputs,
            "changed_outputs": [k for k in outputs if k in affected],
            "target": self.target,
            "primary": self.primary(outputs, changes),
        }

def _read(db, dataset, trial, *, through=None):
    answer = json.loads(trial["answer_json"])
    now = answer.get("now")
    if now is None:
        return None, None
    images = json.loads(trial["images_json"] or "[]") or []
    held = answer.get("held") or []
    show = (answer.get("sheet") or answer.get("tiles") or {}).get("show")
    candidates, goals = {}, {}
    settings = set()
    for v in db.execute(
        """SELECT v.change_json, r.id, r.state, r.started_by, r.settings_json, r.finished_at,
                  g.id goal_id, g.plan_json, g.review_json
           FROM flow_trial_variants v
           LEFT JOIN flow_runs r ON r.id=v.run_id AND r.dataset_id=?
           LEFT JOIN flow_goal_runs gr ON gr.run_id=r.id
           LEFT JOIN flow_goals g ON g.id=gr.goal_id AND g.dataset_id=r.dataset_id
           WHERE v.trial_id=? ORDER BY v.number""",
        (dataset, trial["id"]),
    ):
        if through and (not v["finished_at"] or v["finished_at"] > through):
            continue
        n = json.loads(v["change_json"]).get("value")
        if not isinstance(n, (int, float)):
            continue
        if v["goal_id"] is not None and v["goal_id"] not in goals:
            goals[v["goal_id"]] = {
                "id": v["goal_id"],
                "goal": json.loads(v["plan_json"])["goal"],
                "decision": (json.loads(v["review_json"] or "{}") or {}).get(
                    "decision"
                ),
            }
        c = candidates[n] = Candidate(
            n, v["id"], not is_agent(v["started_by"] or trial["tried_by"])
        )
        if v["id"]:
            settings.add(v["settings_json"])
        if v["state"] != "done":
            if v["state"] == "failed":
                c.failures.update(images)
            continue
        for row in db.execute(
            "SELECT image_id,outputs_json,refusal FROM flow_results WHERE run_id=?",
            (v["id"],),
        ):
            image = row["image_id"]
            if row["refusal"] is not None:
                c.failures.add(image)
            elif row["outputs_json"]:
                c.cells[image] = {
                    k: _signature(out)
                    for k, out in json.loads(row["outputs_json"]).items()
                }
    if not candidates:
        return None, None
    source = {k: trial[k] for k in ("write_id", "revision", "at", "arg")}

    key = (
        *source.values(),
        now,
        tuple(sorted(images)),
        show,
        json.dumps(held, sort_keys=True),
        next(iter(settings))
        if len(settings) == 1
        and all(settings)
        and images
        and all(c.run for c in candidates.values())
        else trial["id"],
    )
    member = {
        "id": trial["id"],
        "time": trial["tried_at"],
        "manual": not is_agent(trial["tried_by"]),
    }
    return key, Series(source, images, now, held, show, candidates, [member], goals)

def _series(db, dataset, accept, where="", args=()):
    buckets = {}
    for trial in db.execute(
        """SELECT * FROM flow_trials WHERE dataset_id=? AND kind='range'
           AND answer_json IS NOT NULL """
        + where
        + " ORDER BY tried_at DESC, rowid DESC",
        (dataset, *args),
    ):
        if not accept(trial):
            continue
        key, series = _read(db, dataset, trial)
        if series is None:
            continue
        bucket = buckets.setdefault(key, [])
        if not any(s.merge(series) for s in bucket):
            bucket.append(series)
    return [s for bucket in buckets.values() for s in bucket]

def index(db, dataset, write):
    parents = studies._lineage(db, dataset, write)
    if not parents:
        raise not_found("Flow")
    programs = {k: json.loads(v["flow_json"]) for k, v in parents.items()}

    def related(t):
        return (
            t["write_id"] in parents
            and t["at"]
            and t["arg"]
            and studies._consistent(parents, programs.get, t["write_id"], t["at"])
        )

    result = []
    for series in _series(db, dataset, related):
        entry = series.overview()
        program = programs[entry["write_id"]]
        at = entry["at"]
        name = entry["arg"].split(".")[0]
        step = adjust.step_at(program.get("steps"), at) or {}
        args = (
            program.get("inputs", {}).get(at[6:], {})
            if at.startswith("input:")
            else step.get("args") or {}
        )
        vector = args.get(name)
        if (
            isinstance(vector, list)
            and 1 < len(vector) <= 8
            and all(adjust.number(v) for v in vector)
        ):
            held = {(m["at"], m["arg"]): m["value"] for m in series.held}
            entry["vector"] = [
                held.get((at, f"{name}.{i}"), v) for i, v in enumerate(vector)
            ]
        result.append(entry)
    return result

def _find(db, dataset, trial_id):
    trial = db.one(
        "SELECT write_id,at,arg FROM flow_trials WHERE dataset_id=? AND id=?",
        (dataset, trial_id),
    )
    if trial:
        groups = _series(
            db,
            dataset,
            lambda t: True,
            " AND write_id=? AND at=? AND arg=?",
            (trial["write_id"], trial["at"], trial["arg"]),
        )
        for series in groups:
            if any(t["id"] == trial_id for t in series.trials):
                return series
    raise not_found("Range")

def record_comparisons(db, dataset, study_id, trial_id, pictures, *, supplement=False):
    """Bind descriptions to actual saved outputs. Compatible coarse and fine
    trials may supply different columns, just as when reading the comparison."""
    with db.transaction():
        choice = db.one(
            """SELECT c.review_json FROM flow_study_choices c JOIN flow_studies s
               ON s.id=c.study_id WHERE c.study_id=? AND c.trial_id=? AND s.dataset_id=?""",
            (study_id, trial_id, dataset),
        )
        if not choice:
            raise invalid("Unknown trial for this assessment")
        chosen = json.loads(choice[0]).get("chosen")
        series = _find(db, dataset, trial_id)
        for picture in pictures:
            values = picture.values
            if (
                sorted(set(values)) != values
                or chosen is not None
                and chosen not in values
                or picture.image_id not in series.images
                or any(
                    n not in series.candidates or series.candidates[n].manual
                    for n in values
                )
            ):
                raise invalid(
                    "Compare distinct measured values in order, including the chosen value"
                )
            key = (study_id, trial_id, picture.image_id, picture.output)
            if db.one(
                """SELECT 1 FROM flow_study_comparisons
                   WHERE study_id=? AND trial_id=? AND image_id=? AND output=?""",
                key,
            ):
                raise invalid("Give one comparison per image and output")
            saved = {
                n: _saved(
                    db,
                    dataset,
                    series.candidates[n].run,
                    picture.image_id,
                    picture.output,
                )
                for n in values
            }
            study_pictures.validate(db, picture, saved)
            facts = picture.model_dump() | {
                "hashes": [s["sha256"] for s in saved.values()]
            }
            db.execute(
                """INSERT INTO flow_study_comparisons
                   (study_id,trial_id,image_id,output,recorded_at,supplement,comparison_json)
                   VALUES(?,?,?,?,?,?,?)""",
                (*key, now(), int(supplement), encoded(facts)),
            )

def _pictures(db, dataset, trial_id, parents=None):

    rows = db.execute(
        """SELECT c.study_id, r.write_id FROM flow_study_choices c
           JOIN flow_studies s ON s.id=c.study_id JOIN flow_runs r ON r.id=s.run_id
           WHERE s.dataset_id=? AND c.trial_id=? ORDER BY c.study_id DESC""",
        (dataset, trial_id),
    )
    for row in rows:
        if parents is None or row["write_id"] in parents:
            return [
                json.loads(p["comparison_json"]) | {"supplement": bool(p["supplement"])}
                for p in db.execute(
                    """SELECT * FROM flow_study_comparisons
                       WHERE study_id=? AND trial_id=? ORDER BY rowid""",
                    (row["study_id"], trial_id),
                )
            ]
    return []

def representatives(values, center):
    """The nearest different outcome on each side, then another on the open side."""
    anchor = values[center]
    seen = {anchor}
    left, right = [], []
    for n in sorted(values, key=lambda n: (abs(n - center), n)):
        signature = values[n]
        if signature is None or signature in seen:
            continue
        seen.add(signature)
        (left if n < center else right).append(n)
    first = left[:1] + [center] + right[:1]
    return sorted((first + left[1:] + right[1:])[:3])

def _saved(db, dataset, run_id, image, key, readings=None):
    """Use the type and the geometry definitions recorded with this run."""
    if not run_id:
        return None
    run = db.one(
        "SELECT * FROM flow_runs WHERE dataset_id=? AND id=? AND state='done'",
        (dataset, run_id),
    )
    if not run:
        return None
    row = db.one(
        "SELECT outputs_json FROM flow_results WHERE run_id=? AND image_id=? AND refusal IS NULL",
        (run_id, image),
    )
    outputs = json.loads(row[0] or "{}") if row else {}
    out = outputs.get(key)
    if not out:
        return None
    if readings is not None:
        for name, record in outputs.items():
            value = record.get("value")
            if name != key and (
                isinstance(value, (int, float))
                or isinstance(value, str)
                and len(value) <= 64
            ):
                readings[name] = value
    spec = run_values.resolve(run).outputs.get(key, {})
    plan = records.plan_for_run(db, run) or {}
    try:
        comparison.geometry(db, image, {key: out}, plan.get("label_definitions") or [])
        if spec.get("info") == "bbox" and "marks" not in out:
            comparison.geometry(
                db,
                image,
                {key: out},
                [{"name": key, "shape": "bbox", "attributes": []}],
            )
        return experiments._output(db, out, spec)
    except (ApiError, OSError, cv2.error):
        return None

def _framed(box, width, height, margin, min_width):
    """Keep the same aspect and location for all columns, with enough context."""
    x, y, w, h = box
    cw = min(width, max(min_width, w + margin * 2, round((h + margin) * 1.8)))
    ch = min(height, max(h + margin, round(cw * 0.54)))
    return [
        max(0, min(width - cw, x + (w - cw) // 2)),
        max(0, min(height - ch, y + (h - ch) // 2)),
        cw,
        ch,
    ]

def _observed(db, dataset, trials, image, output, center):
    """Find comparison sites the worker actually magnified at several values.

    A full-image difference can favour unrelated texture. Use small repeated
    inspections as locations, never as a judgment. Do not scrape numbers from
    the worker's text or decode all of the dataset's pictures.
    """
    entries = {}
    inspected = {}
    for row in db.execute(
        """SELECT v.change_json, i.detail_json, f.outputs_json
           FROM flow_trial_variants v JOIN flow_runs r ON r.id=v.run_id
           JOIN flow_inspections i ON r.id=i.run_id AND i.actor=r.started_by
           JOIN flow_results f ON f.run_id=r.id AND f.image_id=i.image_id
           WHERE v.trial_id IN (SELECT value FROM json_each(?)) AND r.dataset_id=? AND i.image_id=? AND i.output=?
           AND r.state='done' AND f.refusal IS NULL AND r.started_by LIKE 'agent:%'
           AND json_extract(i.detail_json, '$.box') IS NOT NULL""",
        (json.dumps([t["id"] for t in trials]), dataset, image, output),
    ):
        detail = json.loads(row["detail_json"])
        if detail.get("channel") is not None or detail.get("item", 0):
            continue
        box = tuple(detail["box"])
        if len(box) != 4 or max(box[2:]) > 320:
            continue
        n = json.loads(row["change_json"]).get("value")
        if n not in entries:
            entries[n] = json.loads(row["outputs_json"] or "{}").get(output, {})
        inspected.setdefault(box, set()).add(n)
    if center not in entries:
        return [], []
    frames, error = trial_differences._raster(db, entries)
    if error:
        return [], []
    height, width = frames[center].shape[:2]
    sites, preferred = [], []
    for (x, y, w, h), seen in sorted(
        inspected.items(), key=lambda p: p[0][2] * p[0][3]
    ):
        if (
            center not in seen
            or len(seen) < 2
            or min(x, y) < 0
            or min(w, h) < 1
            or x + w > width
            or y + h > height
            or w * h > height * width / 12
        ):
            continue
        area = np.s_[y : y + h, x : x + w]
        sites.append((x, y, w, h))
        for n in sorted(seen, key=lambda n: (abs(n - center), n)):
            if not np.array_equal(frames[n][area], frames[center][area]):
                preferred.append(n)
                break
    return sites, preferred

def _regions(db, examples, center, image, sites=(), picture=None):

    saved = {c["value"]: c["saved"] for c in examples if c["saved"]}
    if not saved or len(saved) != len(examples):
        return {}
    if all("marks" in v and not v.get("frame") for v in saved.values()):
        boxes = [m["xywh"] for v in saved.values() for m in v["marks"] if m.get("xywh")]
        if boxes:
            x = int(min(b[0] for b in boxes))
            y = int(min(b[1] for b in boxes))
            w = int(max(b[0] + b[2] for b in boxes)) - x
            h = int(max(b[1] + b[3] for b in boxes)) - y
            crop = _framed((x, y, w, h), *image, max(24, w // 9), 140)
            return {"size": image, "source": True, "regions": [{"box": crop}]}
        return {}
    if len({v.get("frame") for v in saved.values()}) > 1 or any(
        s.get("preview") for s in saved.values()
    ):
        return {}
    frames, reason = trial_differences._raster(db, saved)
    if reason:
        return {"reason": reason}
    ref = frames[center]
    h, w = ref.shape[:2]
    result = {
        "size": [w, h],
        "source": [w, h] == image and not saved[center].get("frame"),
    }
    deltas = {
        n: trial_differences._mask(a, ref) for n, a in frames.items() if n != center
    }
    if not deltas:
        return result
    union = np.logical_or.reduce(list(deltas.values()))
    rest = union.copy()
    crops = []
    if picture:
        for row in picture["regions"]:
            x, y, cw, ch = row["box"]
            crops.append(study_pictures.area(frames, center, union, row["box"]) | row)
            rest[y : y + ch, x : x + cw] = False
        return result | {
            "regions": crops,
            "pixels": int(union.sum()),
            "outside": int(rest.sum()),
            "explanation": picture["summary"],
            "supplement": picture["supplement"],
        }
    if len(sites) == 1:
        sites = study_pictures.separate_sites(sites[0], union, deltas.values())

    for site, changed in chain(
        ((box, union) for box in sites),
        ((None, mask) for mask in deltas.values()),
        [(None, union)],
    ):
        if len(crops) >= 2:
            break
        visible = rest & changed
        if not visible.any():
            continue
        x, y, cw, ch = site or trial_differences._boxes(visible)[0]
        if not visible[y : y + ch, x : x + cw].any():
            continue
        dx, dy, bw, bh = cv2.boundingRect(
            visible[y : y + ch, x : x + cw].astype(np.uint8)
        )
        target = (x + dx, y + dy, bw, bh)
        if max(bw, bh) < 36:

            box = _framed(target, w, h, 12, 44)
        elif site:
            box = _framed(site, w, h, 8, 124)
        else:
            box = _framed(target, w, h, 28, 138)
        x, y, cw, ch = box
        view = np.s_[y : y + ch, x : x + cw]
        crops.append(
            study_pictures.area(frames, center, union, box) | {"inspected": bool(site)}
        )
        rest[view] = False
    return result | {
        "regions": crops,
        "pixels": int(union.sum()),
        "outside": int(rest.sum()),
    }

def _check_latest(db, dataset, run, image, output, reference, view):
    """Compare a measured value with the real combined run, never a new preview."""
    if not db.one(
        "SELECT 1 FROM flow_runs WHERE dataset_id=? AND id=? AND trial_id IS NULL",
        (dataset, run),
    ):
        raise not_found("Run")
    latest = _saved(db, dataset, run, image, output)
    if (
        not latest
        or not reference
        or _signature(latest) is None
        or _signature(reference) is None
    ):
        return {"run": run, "status": "missing"}
    if _signature(reference) == _signature(latest):
        return {"run": run, "status": "same"}
    result = {"run": run, "status": "different"}
    if (
        view.get("regions")
        and "pixels" in view
        and reference.get("frame") == latest.get("frame")
    ):
        pair, _ = trial_differences._raster(db, {0: reference, 1: latest})
        if pair:
            diff = trial_differences._mask(pair[0], pair[1])
            result["pixels"] = int(diff.sum())
            result["areas"] = [
                int(diff[y : y + h, x : x + w].sum())
                for x, y, w, h in (r["box"] for r in view["regions"])
            ]
    return result

def evidence(
    db,
    dataset,
    trial_id,
    image_id=None,
    output=None,
    reference=None,
    latest=None,
    write=None,
):
    s = _find(db, dataset, trial_id)
    parents = studies._lineage(db, dataset, write) if write is not None else None
    return _detail(
        db,
        dataset,
        s,
        image_id,
        output,
        reference,
        latest,
        pictures=_pictures(db, dataset, trial_id, parents),
    )

def _image_choices(s, output, changes, center):
    """Prefer an input showing changes on both sides, close to the reference.
    Compare stored keys only. A missing result cannot establish a boundary.
    """
    images = []
    for i in s.images:
        reference = s.candidates[center].cells.get(i, {}).get(output)
        differences = [
            n
            for n, c in s.candidates.items()
            if reference is not None
            and c.cells.get(i, {}).get(output) not in (None, reference)
        ]
        images.append(
            {
                "id": i,
                "changed": output in changes[i],
                "failures": sum(i in c.failures for c in s.candidates.values()),
                "below": max((v for v in differences if v < center), default=None),
                "above": min((v for v in differences if v > center), default=None),
            }
        )

    def priority(row):
        distances = [
            abs(center - v) for v in (row["below"], row["above"]) if v is not None
        ]
        return (-len(distances), sum(distances), not row["changed"], -row["failures"])

    return sorted(images, key=priority)

def _detail(db, dataset, s, image_id, output, reference, latest=None, *, pictures=()):
    keys = s.outputs()
    if not s.images or not keys:
        return {"reason": "no_runs", "examples": [], "outputs": keys, "images": []}
    changes = {i: s.differences(i) for i in s.images}
    if output is not None and output not in keys:
        raise invalid("Select a measured output")
    if image_id is not None and image_id not in s.images:
        raise invalid("Select a measured image")
    center = reference if reference is not None else s.now
    if center not in s.candidates:
        raise invalid("Choose a tested reference value")
    picture = study_pictures.match(pictures, s.candidates, center, image_id, output)
    if picture:
        output, image_id = picture["output"], picture["image_id"]
    output = output or s.primary(keys, changes.values())
    images = _image_choices(s, output, changes, center)
    image = image_id or images[0]["id"]
    info = db.one("SELECT name,width,height FROM images WHERE id=?", (image,))
    if not info:
        raise not_found("Image")
    entries = {n: c.cells.get(image, {}).get(output) for n, c in s.candidates.items()}
    sites, preferred = (
        ([], []) if picture else _observed(db, dataset, s.trials, image, output, center)
    )
    selected = picture["values"] if picture else representatives(entries, center)
    if preferred:

        picks = [center]
        for n in [*preferred, *sorted(selected, key=lambda k: (abs(k - center), k))]:
            if entries.get(n) is not None and entries[n] not in [
                entries[p] for p in picks
            ]:
                picks.append(n)
            if len(picks) == 3:
                break
        selected = sorted(picks)
    examples = []
    readings = []
    for n in selected:
        c = s.candidates[n]
        readings.append({})
        value = (
            _saved(db, dataset, c.run, image, output, readings[-1])
            if entries[n] is not None
            else None
        )
        examples.append(
            {
                "value": n,
                "run": c.run,
                "saved": value,
                "failed": image in c.failures,
                "same": sorted(
                    x
                    for x, sig in entries.items()
                    if sig is not None and sig == entries[n]
                ),
            }
        )
    size = [info["width"], info["height"]]
    view = _regions(db, examples, center, size, sites, picture)
    if latest:
        chosen = next(c["saved"] for c in examples if c["value"] == center)
        view["latest"] = _check_latest(db, dataset, latest, image, output, chosen, view)
    return {
        "output": output,
        "outputs": keys,
        "images": images,
        "image": image,
        "name": info["name"],
        "input_size": size,
        "reference": center,
        "examples": examples,
        "readings": [
            {"output": name, "values": [row[name] for row in readings]}
            for name in readings[0]
            if all(name in row for row in readings)
            and len({row[name] for row in readings}) > 1
        ],
        "missing": [n for n, v in entries.items() if v is None],
        **view,
    }

def attachment(db, dataset, write, point):
    """Bind a follow-up to evidence on this flow. Never accept client verdicts or crops."""
    s = _find(db, dataset, point.trial_id)
    parents = studies._lineage(db, dataset, write)
    source = s.source["write_id"]
    at, arg = s.source["at"], s.source["arg"]
    programs = {k: json.loads(r["flow_json"]) for k, r in parents.items()}
    if source not in parents or not studies._consistent(
        parents, programs.get, source, at
    ):
        raise invalid("The selected study belongs to a different flow or step")
    step = adjust.step_at(programs[source].get("steps"), at) or {}
    result = _detail(
        db,
        dataset,
        s,
        point.image_id,
        point.output,
        point.reference,
        pictures=_pictures(db, dataset, point.trial_id, parents),
    )
    if not result["examples"]:
        raise invalid("No saved comparison for this image and output")
    ids = [t["id"] for t in s.trials]
    study = studies.summary(db, dataset, write)
    chosen = next(
        (
            p.get("adjusted")
            for p in study["parameters"]
            if p["at"] == at and p["arg"] == arg
        ),
        None,
    )
    decision = next(
        (
            c
            for h in study["history"]
            for c in h["choices"]
            if c["trial_id"] == point.trial_id
        ),
        None,
    )
    return {
        **s.source,
        "call": step.get("call") or step.get("code"),
        "trial_ids": ids,
        "held": s.held,
        "baseline": s.now,
        "candidates": sorted(s.candidates),
        "ai_choice": chosen if chosen and chosen["trial"] in ids else None,
        "decision": decision,
        "image": result["name"],
        "image_id": result["image"],
        "output": result["output"],
        "reference": result["reference"],
        "examples": [
            {k: c[k] for k in ("value", "run", "failed", "same")}
            for c in result["examples"]
        ],
        "output_regions_xywh": [r["box"] for r in result.get("regions", [])],
        **(
            {
                "comparison": {
                    "summary": result["explanation"],
                    "supplement": result["supplement"],
                    "regions": [
                        {k: r[k] for k in ("box", "label", "goal", "captions")}
                        for r in result["regions"]
                    ],
                }
            }
            if result.get("explanation")
            else {}
        ),
    }
