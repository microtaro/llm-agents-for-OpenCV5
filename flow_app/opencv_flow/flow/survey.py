import hashlib
import json
import tempfile
import time

import cv2
from agent_app.db import new_id

from ..table import table
from . import adjust, check, runner, store, sweep, to_results
from .supplements import StepFailed, Supplements

NOT_AMOUNTS = {
    **dict.fromkeys(
        (
            "borderType",
            "borderMode",
            "ddepth",
            "dtype",
            "rtype",
            "flags",
            "type",
            "thresholdType",
            "adaptiveMethod",
            "method",
            "mode",
            "interpolation",
            "ktype",
            "normType",
            "distanceType",
            "maskSize",
            "connectivity",
            "ltype",
            "code",
            "dstCn",
            "op",
            "shape",
            "lineType",
            "fontFace",
            "anchor",
            "dx",
            "dy",
            "order",
        ),
        "a choice's number (a constant of OpenCV), not an amount",
    ),
    "maxval": "the value written to what passes, not where it parts",
    "maxValue": "the value written to what passes, not where it parts",
}
AT_OR_BELOW_ZERO = (
    "0 or below: mostly 'work it out' or 'the default' (sigmaX 0, anchor -1)"
)
UNEQUAL = "a list of different numbers: name one element of it (lowerb.1)"

TIMES_NOW = 4
STEPS_ABOVE = 8
SECONDS = 300

class _OutOfTime(Exception):
    pass

def candidates(flow):
    """([{at, arg, now, call}], [{at, arg, now, why}]): the numbers looked into, in the flow's
    order, and those left as they are, with why."""
    found, left = [], []

    def walk(steps):
        for step in steps or []:
            if not isinstance(step, dict):
                continue
            refs = sorted(check.step_refs(step))
            for name, given in (step.get("args") or {}).items():
                if isinstance(given, bool):
                    continue
                numbers = (
                    isinstance(given, list)
                    and given
                    and all(sweep._number(v) for v in given)
                )
                if not (sweep._number(given) or numbers):
                    continue
                now = given[0] if numbers else given
                said = {"at": refs[0] if refs else "", "arg": name, "now": given}
                why = (
                    NOT_AMOUNTS.get(name)
                    or (UNEQUAL if numbers and len(set(given)) > 1 else None)
                    or (AT_OR_BELOW_ZERO if now <= 0 else None)
                )
                if why or not refs:
                    left.append(said | {"why": why or "a step with no name"})
                else:
                    found.append(said | {"now": now, "call": _call(step)})
            walk(step.get("steps"))

    walk(flow.get("steps"))
    return found, left

def _call(step):
    return step.get("call") or step.get("code") or ""

def _section_of(flow, at):
    for section in flow.get("sections") or []:
        if isinstance(section, dict) and at in (section.get("steps") or []):
            return section.get("name")
    return None

def plan_samples(db, dataset_id):
    """(label definitions, samples [{image_id, objects: [{label, box}], note}]) of the plan
    now: its draft's, else its latest version's (as a run's record is judged by,
    records.plan_now)."""
    from agent_app.drafts import draft_write_id, write_row
    from agent_app.instructions import latest_payload
    from agent_app.references import resolved

    write = draft_write_id(db, dataset_id)
    payload = (
        json.loads(write_row(db, dataset_id, write)["payload_json"])
        if write is not None
        else latest_payload(db, dataset_id)
    )
    payload = resolved(db, payload) or {}
    samples = []
    image_labels = {
        d["name"]: {
            a["name"]
            for a in d.get("attributes") or []
            if a.get("defined_by") != "flow"
        }
        for d in payload.get("label_definitions") or []
        if d["shape"] == "image"
    }
    for pointer in payload.get("references") or []:

        answers = [
            {"label": o["label"], "attribute": attr, "expected": v}
            for o in pointer.get("annotations") or []
            for attr, v in (o.get("attributes") or {}).items()
            if attr in image_labels.get(o["label"], set()) and v not in (None, "")
        ]
        objects = [
            {"label": a["label"], "box": _box(a.get("geometry"))}
            for a in pointer.get("annotations") or []
            if a["label"] not in image_labels
        ]
        samples.append(
            {
                "image_id": pointer["image_id"],
                "objects": [o for o in objects if o["box"] is not None],
                "answers": answers,
                "note": pointer.get("note") or "",
            }
        )
    return payload.get("label_definitions") or [], samples

def match_answers(expected, values, definitions):
    """Compare explicit values only. Ambiguous or missing answers are unknown.
    Keep 0 and False distinct, and never invent a numeric tolerance."""
    if not expected:
        return []
    labels = [d for d in definitions if d["shape"] == "image"]
    objects, _ = to_results.objects_of(values, labels, 1, 1)
    checks = []
    for item in expected:
        attr = item["attribute"]
        found = [
            a["attributes"][attr]
            for a in objects
            if a["label"] == item["label"]
            and attr in (a.get("attributes") or {})
            and a["attributes"][attr] is not None
        ]
        actual = found[0] if len(found) == 1 else None
        value = item["expected"]
        same = (
            None
            if actual is None
            else (
                isinstance(actual, bool) == isinstance(value, bool) and actual == value
            )
        )
        checks.append(item | {"actual": actual, "match": same})
    return checks

def _box(geometry):
    """[x, y, w, h] around a geometry (a bbox, a polygon's points), or None."""
    if not isinstance(geometry, dict):
        return None
    if geometry.get("xywh"):
        return [float(v) for v in geometry["xywh"]]
    points = geometry.get("points")
    if points:
        xs = [float(p[0]) for p in points]
        ys = [float(p[1]) for p in points]
        return [min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)]
    return None

def _iou(a, b):
    dx = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
    dy = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
    if dx <= 0 or dy <= 0:
        return 0
    return dx * dy / (a[2] * a[3] + b[2] * b[3] - dx * dy)

def match_samples(objects, boxes):
    """Match distinct boxes of the same label to references. Prefer greater IoU,
    allowing an existing match to move if that covers another reference. A single
    merged component must never count for a whole tray of objects. No implicit
    accuracy threshold: overlap and closeness of the fit are separate observations.
    """
    edges = [
        sorted(
            (
                (score, (o["label"], j))
                for j, box in enumerate(boxes.get(o["label"], []))
                if (score := _iou(o["box"], box)) > 0
            ),
            reverse=True,
        )
        for o in objects
    ]
    owners, matches = {}, {}
    for first in sorted(range(len(objects)), key=lambda i: edges[i][:1], reverse=True):
        queue, parents = [first], {first: None}
        for i in queue:
            for score, key in edges[i]:
                if key not in owners:
                    while True:
                        matches[i] = (key, score)
                        owners[key] = i
                        if i == first:
                            break
                        i, key, score = parents[i]
                    break
                other = owners[key]
                if other not in parents:
                    parents[other] = (i, key, score)
                    queue.append(other)
            else:
                continue
            break
    return [
        o | {"found": i in matches, "iou": matches[i][1] if i in matches else 0}
        for i, o in enumerate(objects)
    ]

class _Number:
    """One number looked into: its grid, its range on the samples, its range trial."""

    def __init__(self, flow, at, arg, low=None, high=None, why=None):
        target = adjust.bind(flow, at, arg)
        now = target.written
        self.at, self.arg, self.now = at, arg, now
        self.stride = 1 if isinstance(now, int) else abs(now) * 0.1 or 0.1
        self.low = low if low is not None else (0 if now >= 0 else now * TIMES_NOW)
        self.high = (
            high
            if high is not None
            else max(now * TIMES_NOW, now + STEPS_ABOVE * self.stride)
        )
        if f := target.fixed:
            if f["low"] is not None:
                self.low = max(self.low, f["low"])
            if f["high"] is not None:
                self.high = min(self.high, f["high"])
            if (
                not f["integer"]
                and f["dtype"] in ("f16", "f32", "f64")
                and self.high > self.low
            ):
                self.stride = min(self.stride, (self.high - self.low) / 10)
        if not self.low <= now <= self.high:
            raise ValueError(
                f"{at} {arg}: {now} is not within [{self.low}, {self.high}]"
            )
        self.why = why
        self.call = at if target.fixed else _call(sweep.step_at(flow.get("steps"), at))
        self.section = _section_of(flow, at)
        self.probes = {}
        self.sides = {}
        self.trial_id = None
        self.seen = {}
        self.cells = {}
        self.ranged = self.shown = self.cut = False
        self.seconds = 0.0

    def at_step(self, j):
        """The value j steps from now (a whole number when now is)."""
        value = self.now + j * self.stride
        if isinstance(self.now, int) and self.stride == 1:
            return round(value)
        return float(f"{value:.6g}")

    def within(self, value):
        return self.low <= value <= self.high

    def steps_to(self, d):
        """The most steps from now toward d (-1, 1) within the range."""
        room = self.high - self.now if d > 0 else self.now - self.low
        return int(room / self.stride + 1e-9)

def survey(db, dataset_id, flow, image_ids, *, keep, seconds=SECONDS, numbers=None):
    """The answer of one survey (the module's doc). image_ids: the images the edges are shown
    on (the samples' images are added); keep: what it is of, as a trial's ({flow, revision,
    write_id, actor, job_id}); numbers: the caller's [{at, arg, low?, high?, why?}], else
    candidates(). Returns the answer with its id (kept)."""
    from agent_app.images import image_info

    found = check.check(flow)
    if not found["ok"]:
        raise ValueError(f"The flow does not pass its check: {found['problems'][:3]}")
    definitions, samples = plan_samples(db, dataset_id)
    judged = [s for s in samples if s["objects"] or s["answers"]]
    if not judged:
        raise ValueError(
            "The plan has no sample with objects (its references): nothing to judge a"
            " value by"
        )
    if numbers is None:
        chosen, left = candidates(flow)
        looked = [_Number(flow, c["at"], c["arg"]) for c in chosen]
    else:
        left = []
        looked = [
            _Number(flow, n["at"], n["arg"], n.get("low"), n.get("high"), n.get("why"))
            for n in numbers
        ]
    if not looked:
        raise ValueError(
            f"No number to look into: {[(n['at'], n['arg']) for n in left][:20]}"
        )
    images = list(dict.fromkeys([*(s["image_id"] for s in judged), *image_ids]))
    info = {i: image_info(db, i) for i in images}
    survey_id = new_id("survey-")
    started = time.perf_counter()
    ctx = {
        "db": db,
        "dataset_id": dataset_id,
        "flow": flow,
        "definitions": definitions,
        "samples": judged,
        "images": images,
        "names": {i: info[i]["name"] for i in images},
        "sizes": {i: (info[i]["width"], info[i]["height"]) for i in images},
        "keep": keep,
        "tiled": images[: sweep.TILE_IMAGES],
        "until": started + seconds,
        "survey": survey_id,
    }
    answer = {
        "images": len(images),
        "samples": [
            {
                "image": ctx["names"][s["image_id"]],
                "objects": s["objects"],
                "answers": s["answers"],
                "note": s["note"],
            }
            for s in judged
        ],
        "samples_not_judged": [
            s["image_id"] for s in samples if not (s["objects"] or s["answers"])
        ],
        "limit": seconds,
        "cut": False,
    }
    with (
        tempfile.TemporaryDirectory(prefix="survey-") as folder,
        Supplements(flow.get("files"), folder) as supplements,
    ):
        ctx["supplements"] = supplements
        ctx["given"] = {i: runner.given_inputs(db, dataset_id, flow, i) for i in images}
        answer["now"] = now = _judge(ctx, flow)
        number = None
        try:
            if now["holds"]:
                for number in looked:
                    number.probes[number.now] = now
                    _range(ctx, number)
                for number in looked:
                    _show(ctx, number)
        except _OutOfTime:
            answer["cut"] = True
            number.cut = True
        for number in looked:
            if number.trial_id is not None:
                store.end_trial(db, number.trial_id, _trial_answer(ctx, number))
    answer["seconds"] = round(time.perf_counter() - started, 1)
    answer["numbers"] = [_number_said(n) for n in looked]
    answer["left"] = left
    store.add_survey(db, dataset_id, survey_id, keep, images, answer)
    return answer | {"kept": survey_id}

def with_values(flow, moved):

    return adjust.with_values(flow, moved)

def samples_found(db, dataset_id, flow):
    """Whether flow finds the plan's samples, as a survey judges a value: {holds, missing,
    failed, refused, why, samples (their images' names)}; None when the plan has no sample with
    objects."""
    from agent_app.images import image_info

    definitions, samples = plan_samples(db, dataset_id)
    judged = [s for s in samples if s["objects"] or s["answers"]]
    if not judged:
        return None
    ids = [s["image_id"] for s in judged]
    info = {i: image_info(db, i) for i in ids}
    with (
        tempfile.TemporaryDirectory(prefix="samples-") as folder,
        Supplements(flow.get("files"), folder) as supplements,
    ):
        ctx = {
            "definitions": definitions,
            "samples": judged,
            "names": {i: info[i]["name"] for i in ids},
            "sizes": {i: (info[i]["width"], info[i]["height"]) for i in ids},
            "supplements": supplements,
            "given": {i: runner.given_inputs(db, dataset_id, flow, i) for i in ids},
        }
        judgment = _judge(ctx, flow)
    return judgment | {"samples": [ctx["names"][i] for i in ids]}

def _bare(ctx, flow, image_id):
    """(values, refusal) of one image through flow, not kept (the refusals runner.one_image
    takes as an image's; the others are the server's)."""
    given = runner.copied(ctx["given"][image_id])
    notes = runner.Notes()
    try:
        values = table.in_fresh_thread(
            lambda: runner.run_one(flow, given, ctx["supplements"], notes, {})
        )
    except StepFailed as exc:
        return {}, str(exc)
    except (ValueError, KeyError, TypeError, IndexError, cv2.error) as exc:
        return {}, table.explained(table.facts(), exc)[0]
    return values, None

def _boxes(ctx, image_id, values):
    """The boxes of the plan's labels the flow's results give on the image, by label."""
    width, height = ctx["sizes"][image_id]
    labels = [d for d in ctx["definitions"] if d["shape"] != "image"]
    creates, _ = to_results.objects_of(values, labels, width, height)
    out = {}
    for create in creates:
        box = _box(create["geometry"])
        if box is not None:
            out.setdefault(create["label"], []).append(box)
    return out

def _judge(ctx, flow):
    """Whether flow still finds the samples: {holds, missing, failed, refused, why}; refused:
    it fails on every sample image (OpenCV takes no such value, or the check refuses it)."""
    names = [ctx["names"][s["image_id"]] for s in ctx["samples"]]
    found = check.check(flow)
    if not found["ok"]:
        return {
            "holds": False,
            "missing": [],
            "failed": names,
            "refused": True,
            "why": "; ".join(found["problems"][:3]),
        }
    missing, failed, why = [], [], None
    for sample, name in zip(ctx["samples"], names, strict=True):
        values, refusal = _bare(ctx, flow, sample["image_id"])
        if refusal is not None:
            failed.append(name)
            why = why or refusal[:300]
            continue
        boxes = _boxes(ctx, sample["image_id"], values)
        checks = match_answers(sample["answers"], values, ctx["definitions"])
        if not all(m["match"] for m in checks) or not all(
            m["found"] for m in match_samples(sample["objects"], boxes)
        ):
            missing.append(name)
    return {
        "holds": not missing and not failed,
        "missing": missing,
        "failed": failed,
        "refused": len(failed) == len(names),
        "why": why,
    }

def _probe(ctx, number, value):
    """What the number at value does on the samples (run when not run yet)."""
    if value in number.probes:
        return number.probes[value]
    if time.perf_counter() >= ctx["until"]:
        raise _OutOfTime
    begun = time.perf_counter()
    _, tried = sweep.flows_at(ctx["flow"], number.at, number.arg, [value])
    value, moved = next((v, m) for v, m in tried if v == value)
    number.probes[value] = _judge(ctx, moved)
    number.seconds += time.perf_counter() - begun
    return number.probes[value]

def _range(ctx, number):
    _stride(ctx, number)
    for d in (-1, 1):
        _side(ctx, number, d)
    number.ranged = True

def _stride(ctx, number):
    """The number's step doubled when OpenCV takes no value one step from now but takes the one
    two steps away (an even ksize, blockSize)."""
    for d in (1, -1):
        one = number.at_step(d)
        if not number.within(one):
            continue
        if _probe(ctx, number, one)["refused"]:
            two = number.at_step(2 * d)
            if number.within(two) and not _probe(ctx, number, two)["refused"]:
                number.stride *= 2
        return

def _side(ctx, number, d):
    """The edge toward d: looked along one step, two, four, ... until a value loses a sample,
    then found in halves; at the range's end when none does (capped)."""

    def holds(j):
        return _probe(ctx, number, number.at_step(d * j))["holds"]

    end = number.steps_to(d)
    last, change, j = 0, None, 1
    while j <= end:
        if not holds(j):
            change = j
            break
        last, j = j, j * 2
    if change is None and end > last:
        if holds(end):
            last = end
        else:
            change = end
    while change is not None and change - last > 1:
        middle = (last + change) // 2
        if holds(middle):
            last = middle
        else:
            change = middle
    beyond = None
    if change is not None:
        value = number.at_step(d * change)
        beyond = {"value": value} | {
            k: number.probes[value][k] for k in ("missing", "failed", "why")
        }
    number.sides[d] = {
        "edge": number.at_step(d * last),
        "capped": change is None,
        "beyond": beyond,
        "changes": None,
    }

class _Seen:
    """One value's flow on the images, kept as a run: each image's results as compared (None: it
    failed), its boxes of the plan's labels counted (None: it failed), the failures, the
    tiles."""

    def __init__(self, run_id):
        self.run_id = run_id
        self.marks = {}
        self.counts = {}
        self.failed = set()
        self.failures = []
        self.tiles = {}

def _show(ctx, number):
    """The value now and the number's edges run on the images, kept as its range trial; each
    edge said against the value now."""
    if number.trial_id is None:
        _begin(ctx, number)
    for d in (-1, 1):
        side = number.sides[d]
        if side["edge"] == number.now:
            continue
        seen = _variant(ctx, number, side["edge"])
        side["changes"] = _changes(ctx, seen, ctx["base"])
    number.shown = True

def _begin(ctx, number):
    """The number's range trial begun, the value now its first variant: the first one's run of
    the value now is every trial's (a run of a trial is not the flow's own run)."""
    keep = ctx["keep"]
    if "base" not in ctx and time.perf_counter() >= ctx["until"]:
        raise _OutOfTime
    number.trial_id = store.start_trial(
        ctx["db"],
        ctx["dataset_id"],
        "range",
        keep["actor"],
        flow=keep["flow"],
        write_id=keep["write_id"],
        revision=keep["revision"],
        at=number.at,
        arg=number.arg,
        image_ids=ctx["images"],
        job_id=keep.get("job_id"),
    )
    if "base" not in ctx:
        ctx["base"] = _run(ctx, ctx["flow"], number.trial_id, 0)
    base = ctx["base"]
    store.put_variant(
        ctx["db"],
        number.trial_id,
        0,
        store.value_label(number.now),
        {"at": number.at, "arg": number.arg, "value": number.now},
        base.run_id,
    )
    number.seen[number.now] = (base, _row(ctx, number, number.now, base, base))
    number.cells.update(
        {(number.now, ctx["names"][i]): t for i, t in base.tiles.items()}
    )

def _variant(ctx, number, value):
    """The number at value run on the images, kept as the trial's next variant."""
    if time.perf_counter() >= ctx["until"]:
        raise _OutOfTime
    begun = time.perf_counter()
    _, tried = sweep.flows_at(ctx["flow"], number.at, number.arg, [value])
    value, moved = next((v, m) for v, m in tried if v == value)
    variant = len(number.seen)
    seen = _run(ctx, moved, number.trial_id, variant)
    store.put_variant(
        ctx["db"],
        number.trial_id,
        variant,
        store.value_label(value),
        {"at": number.at, "arg": number.arg, "value": value},
        seen.run_id,
    )
    number.seen[value] = (seen, _row(ctx, number, value, seen, ctx["base"]))
    number.cells.update({(value, ctx["names"][i]): t for i, t in seen.tiles.items()})
    number.seconds += time.perf_counter() - begun
    return seen

def _run(ctx, flow, trial_id, variant):
    """One value's flow run on the images and kept as a trial's variant's run."""
    from . import section_checks

    db, dataset_id, keep = ctx["db"], ctx["dataset_id"], ctx["keep"]
    if "show" not in ctx:
        first = runner.copied(ctx["given"][ctx["tiled"][0]])
        ctx["show"] = sweep._tile_show(ctx["flow"], first, ctx["supplements"])
    run_id = store.start_run(
        db,
        dataset_id,
        keep["revision"],
        keep["write_id"],
        keep["actor"],
        len(ctx["images"]),
        runner.settings_now(),
        job_id=keep.get("job_id"),
        trial=(trial_id, variant),
        program=flow,
    )
    seen = _Seen(run_id)
    watching = section_checks.watched(flow)
    with sweep._Runs(db, [run_id]) as kept_runs:
        for image_id in ctx["images"]:
            given = ctx["given"][image_id]
            tiled = image_id in ctx["tiled"]
            done = runner.one_image(
                db,
                dataset_id,
                run_id,
                flow,
                image_id,
                ctx["supplements"],
                watching,
                given=runner.copied(given),
                also=[ctx["show"]] if tiled else [],
            )
            kept_runs.add(0, done)
            if tiled:
                shown = done["watch"].get(ctx["show"])
                seen.tiles[image_id] = sweep.tile(
                    shown if shown is not None else done["values"].get(ctx["show"]),
                    given.get(runner.image_input(flow)),
                )
            if done["refusal"] is not None:
                seen.failed.add(image_id)
                seen.marks[image_id] = seen.counts[image_id] = None
                if len(seen.failures) < 3:
                    seen.failures.append((image_id, done["refusal"]))
                continue
            seen.marks[image_id] = sweep.marks(done)
            boxes = _boxes(ctx, image_id, done["values"])
            seen.counts[image_id] = sum(len(b) for b in boxes.values())
    return seen

def _changes(ctx, seen, base):
    """What a value puts on the images against the value now: where boxes of the plan's labels
    appear, go, or change in number, and where the flow fails."""
    names, out = ctx["names"], {"appear": [], "go": [], "count": [], "failed": []}
    for image_id in ctx["images"]:
        now, then = base.counts.get(image_id), seen.counts.get(image_id)
        name = names[image_id]
        if then is None:
            if now is not None:
                out["failed"].append(name)
        elif now is None:
            continue
        elif now == 0 and then > 0:
            out["appear"].append(name)
        elif now > 0 and then == 0:
            out["go"].append(name)
        elif now != then:
            out["count"].append({"image": name, "now": now, "then": then})
    return out

def _row(ctx, number, value, seen, base):
    """A value's row as sweep's answer gives it (the screen's ranges read it), with whether it
    finds the samples and the boxes of the plan's labels on each image."""
    names = ctx["names"]
    changed = [
        i
        for i in ctx["images"]
        if seen.marks.get(i) is not None
        and base.marks.get(i) is not None
        and seen.marks[i] != base.marks[i]
    ]
    counts = {}
    for marks in seen.marks.values():
        for name, m in (marks or {}).items():
            if "count" in m:
                low, high = counts.get(name, [m["count"], m["count"]])
                counts[name] = [min(low, m["count"]), max(high, m["count"])]
    return {
        "value": value,
        "ok": len(ctx["images"]) - len(seen.failed),
        "failed": len(seen.failed),
        "changed": len(changed),
        "changed_images": [names[i] for i in changed][: sweep.NAMES_MAX],
        "failures": [{"image": names[i], "why": why[:300]} for i, why in seen.failures],
        "counts": counts,
        "holds": number.probes[value]["holds"] if value in number.probes else None,
        "found": {names[i]: n for i, n in seen.counts.items()},
    }

def _number_said(number):
    sides = {name: number.sides.get(d) for name, d in (("below", -1), ("above", 1))}
    return {
        "at": number.at,
        "arg": number.arg,
        "call": number.call,
        "section": number.section,
        "now": number.now,
        "step": number.stride,
        "range": [number.low, number.high],
        "why": number.why,
        "holds": [sides["below"]["edge"], sides["above"]["edge"]]
        if number.ranged
        else None,
        **sides,
        "ranged": number.ranged,
        "shown": number.shown,
        "cut": number.cut,
        "tried": len(number.probes),
        "seconds": round(number.seconds, 1),
        "kept": number.trial_id,
    }

def _trial_answer(ctx, number):
    """The number's range trial answered as sweep answers one, so the screen's ranges show it."""
    rows = sorted((row for _, row in number.seen.values()), key=lambda r: r["value"])
    out = {
        "at": number.at,
        "arg": number.arg,
        "now": number.now,
        "images": len(ctx["images"]),
        "seconds": round(number.seconds, 1),
        "values": rows,
        "steady": sweep._span(
            rows, number.now, lambda r: r["failed"] == 0 and r["changed"] == 0
        ),
        "all_ok": sweep._span(rows, number.now, lambda r: r["failed"] == 0),
        "holds": [number.sides[-1]["edge"], number.sides[1]["edge"]]
        if number.ranged
        else None,

        "stride": number.stride,
        "survey": ctx["survey"],
        "probes": [{"value": v, **r} for v, r in number.probes.items()],
    }
    if out["all_ok"] is None:
        most = max(r["ok"] for r in rows)
        best = min(
            (r for r in rows if r["ok"] == most),
            key=lambda r: abs(r["value"] - number.now),
        )
        out["best"] = {"value": best["value"], "ok": most}
    values = [r["value"] for r in rows]
    shown = [ctx["names"][i] for i in ctx["tiled"]]
    out["tiles"] = {
        "show": ctx["show"],
        "images": shown,
        "values": values,
        "folder": sweep._keep_tiles(
            number.cells,
            values,
            shown,
            hashlib.sha256(
                repr(
                    (
                        ctx["flow"],
                        number.at,
                        number.arg,
                        values,
                        ctx["show"],
                        ctx["tiled"],
                    )
                ).encode()
            ).hexdigest()[:16],
        ),
    }
    return out
