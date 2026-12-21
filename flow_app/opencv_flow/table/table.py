import ast
import json
import math
import os
import re
import sys
import threading
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from agent_app.config import APP, REPO
from agent_app.errors import ApiError, invalid, not_found

from ..flow.image_pixels import read_pixels
from .release import select

ROOT = REPO
FLOW = APP / "runtime"
SEMANTIC = FLOW / "semantic"
TABLES = select(FLOW)
if str(SEMANTIC) not in sys.path:
    sys.path.insert(0, str(SEMANTIC))

import ask
import execute
import planner

HIDDEN = (
    FLOW / "holdout",
    FLOW / "holdout2",
    FLOW / "holdout3",
    FLOW / "checks/holdout",
)

def write_root():
    return Path(os.environ.get("FLOW_WRITE_ROOT", APP / "flow-runs")).resolve()

_loading = threading.Lock()

@lru_cache(maxsize=1)
def _loaded_facts():
    return ask.Facts(TABLES.semantic, catalog=TABLES.catalog)

def facts():

    with _loading:
        return _loaded_facts()

def readable(path):
    """A path a caller named, to read: inside the repository, not a held-out set."""
    where = (ROOT / path).resolve()
    if not where.is_relative_to(ROOT):
        raise ApiError(
            403, "outside_repository", "Only files of this repository are read"
        )
    if any(where.is_relative_to(h.resolve()) for h in HIDDEN):
        raise ApiError(403, "held_out", "The held-out sets are not read")
    if not where.exists():
        raise not_found(f"{path}")
    return where

def writable(path):
    """A folder a caller named, to write into: under the trials' folder."""
    where = (ROOT / path).resolve()
    if not where.is_relative_to(write_root()):
        raise ApiError(
            403,
            "outside_write_root",
            f"Results are written only under {shown(write_root())}",
        )
    return where

def shown(path):
    """A path as a caller names it: from the repository root (absolute outside it, as a
    test's write root is)."""
    where = Path(path).resolve()
    return str(where.relative_to(ROOT)) if where.is_relative_to(ROOT) else str(where)

GUIDE_HEAD = "表（OpenCV の関数の呼び方と、その入出力の値の意味・型）を使ってフローを組む道具の早見。表のファイルや DB は直に読まず、道具で要る所だけを引く。"
GUIDE_LINES = {
    "read": "read: 表を段ごとに引く。短い順に category（id 無し: 公式の分類の一覧、id: その分類の関数を一行ずつ）→ axes（id=cv2.X: 呼び方を分ける軸と値）→ call（id=呼び方ID: ポートと出力の値の種類・単位・属性、出力が入力から引き継ぐ属性。属性の値が $X のものはどの値でもよいが、同じ $X の所は同じ値になる）→ type（ポートごとの型の契約）→ parameter（id と name: 引数1つの公式の説明）。swap（差し替えられる呼び方）、value（値の種類の語彙）、function（関数の全部、長い）もある。pending は未登録の理由別の件数、id に理由か関数名を指定すると該当する関数と制限を返す。",
    "find": "find(does=したいこと, have=[手元の値の種類], want=欲しい値の種類): 候補の関数を、理由つきで短く返す。does は日本語でも英語の語でもよい。",
    "sql": "sql(query): 表のビュー（v_category・v_function・v_axis・v_call・v_port・v_port_type・v_output・v_param_doc・v_value_kind・v_attribute・v_swap・v_purpose）に SELECT を1つ。v_purpose は出力の用途（同じ種類の道具は同じ語、1つの出力に複数の語）。要る列だけを引く。",
    "plan": "plan(inputs={名前: 値}, want=値): 手元の値から欲しい値までのフローを、表から組んで返す（要約と、run に渡せるフローの本体）。",
    "run": "run(flow=フロー, inputs={名前: 画像のパスか値}, out_dir=保存先): フローを確かめて流し、出力を保存する。inputs を空にすると、流さずに静的に確かめるだけ。",
    "look": "look(path=画像, rois=[[x,y,幅,高さ], …]): 目盛り付きの絵と、画像全体・各領域の明るさの統計。目盛りは元の画像の画素。",
}
FORMS = (
    'A value: {"info": value kind, "unit": "image" (or pixel, component, contour, roi, batch,'
    ' degree, millimeter, unitless, ...), "attrs": {attribute: value}, "dtype"?: "u8", "shape"?:'
    ' [h, w], "range"?: [lo, hi]}; write the unit and attrs a port takes (read type=call shows'
    " them; an attr value $X is any value, the same $X across a call is the same value); the"
    " kinds and attributes are the table's words (bgr_image,"
    " gray_image, region_mask, ...; v_value_kind and v_attribute, or read type=value). A flow:"
    ' {"inputs": {name: value}, "steps": [{"call": call'
    ' id, "inputs": {port: input name or @n}, "args": {...}, "outputs": {"@n": output id}}],'
    ' "result": "@n", "results"?: {name: "@n"}}; output ids are a call\'s outputs (v_output,'
    ' read type=call). Example: {"inputs": {"image": {"info": "gray_image", "unit": "image",'
    ' "attrs": {"frame": "camera"}, "dtype": "u8"}}, "steps": [{"call": "threshold/binary",'
    ' "inputs": {"src": "image"}, "args": {"thresh": 100}, "outputs": {"@1": "p20"}}], "result":'
    ' "@1"}. plan gives a flow in this form; give it to run as it is. A request to plan, written'
    ' in the table\'s words (the example of the table\'s README): {"inputs": {"image": {"info":'
    ' "gray_image", "unit": "image", "attrs": {"frame": "camera", "contrast": "bimodal"}}},'
    ' "want": {"info": "region_mask", "unit": "image", "attrs": {"frame": "camera",'
    ' "segmentation": "otsu"}}}: from a grey image whose brightness has two peaks, the region'
    " split by Otsu's method. Write the kind first, then the attributes that say what you want."
)
GUIDE_TAIL = FORMS

def guide_text(tools):
    """The guide for the tools shown."""
    lines = [f"- {GUIDE_LINES[t]}" for t in GUIDE_LINES if t in tools]
    if "plan" in tools and "matched_pair_image" in facts().info:
        lines.append(
            "- 2画像の照合は gray_image の frame を基準 image1・対象 image2 にして、"
            "wants に translation_estimate (batch) と matched_pair_image (image) を指定できる。"
            "特徴点と記述子は同じ抽出ステップで取り、比較する2枚の順序を保つ。"
        )
    return "\n".join([GUIDE_HEAD, "", *lines, "", GUIDE_TAIL])

def contract_brief(contract):
    """A port's dtype contract, short."""
    out = {
        k: contract[k] for k in ("accepted", "rejected", "required") if contract.get(k)
    }
    cases = contract.get("cases", ())
    if len(cases) == 1 and cases[0].get("when") is True and "accepts" in cases[0]:
        out["required"] = cases[0]["accepts"]
    if len(cases) > 1:
        out["cases"] = len(contract["cases"])
    return out

def call_brief(f, call, detail=False):
    inputs = {
        port: sorted({r["info_id"] for r in rows})
        for port, rows in call["ports"].items()
        if not any(r.get("is_argument") for r in rows)
    }
    outputs = {}
    for p in f.outputs_by_call.get(call["id"], []):
        outputs.setdefault(p["port"], set()).add(p["info_id"])
    out = {
        "id": call["id"],
        "python_name": call["python_name"],
        "does": call.get("does") or "",
        "brief": call.get("brief") or "",
        "inputs": inputs,
        "outputs": {k: sorted(v) for k, v in outputs.items()},
    }
    if detail:
        constraints = {
            k: v
            for k, v in (call["execution"] or {}).items()
            if k
            in {
                "same",
                "distinct",
                "frames",
                "origins",
                "minimum",
                "equal_images",
                "same_grid",
                "limits",
                "text_bytes",
                "size_matches",
                "requires_settings",
                "explicit_only",
                "array_shapes",
                "min_rows",
                "max_rows",
                "inside_image",
                "parallel_rows",
                "intrinsics",
                "distortion4",
                "sizes",
                "frame_series",
                "point_series",
                "previous_grid",
                "rigid",
                "artifact",
                "object_settings",
                "grid_settings",
                "receiver_values",
                "at_most",
                "element_bounds",
                "finite_inputs",
                "inside_rect",
                "rectangles",
                "query_xyz",
                "inside_index",
                "spatial_grid",
                "has_history",
                "require_result",
                "initial_fields",
                "first_column",
                "models",
                "required_models",
                "base_method",
                "defaults_from",
                "registered_points",
                "allow_empty_points",
                "isolated",
                "receiver_output",
                "receiver",
            }
        }
        if constraints:
            out["connections"] = constraints
        out |= {
            "preconditions": call.get("preconditions") or [],
            "note": call.get("note") or "",
            "fixed_args": call.get("fixed_args") or {},
            "free_args": call.get("free_args") or [],
            "input_types": {
                port: {
                    r["info_id"]: contract_brief(r.get("dtype_contract") or {})
                    for r in rows
                }
                for port, rows in call["ports"].items()
            },
            "output_ids": [
                {
                    "id": p["id"],
                    "port": p["port"],
                    "info": p["info_id"],
                    "extract": p.get("extract") or "",
                }
                for p in f.outputs_by_call.get(call["id"], [])
            ],
        }
    return out

def function_rows(name):
    """The calls of one function (cv2.X, X, or a call id)."""
    f = facts()
    bare = name.removeprefix("cv2.")
    rows = [
        c
        for c in f.calls.values()
        if c["id"] == name or c["python_name"] in (name, f"cv2.{bare}", bare)
    ]
    if not rows:
        raise not_found(f"The function {name}")
    return {"function": name, "calls": [call_brief(f, c, detail=True) for c in rows]}

def value_kinds(query, limit):
    """The value kinds (info) and attributes whose id or meaning has the query."""
    f = facts()
    q = (query or "").lower()

    def hit(*texts):
        return not q or any(q in (t or "").lower() for t in texts)

    infos = [
        {"id": i, "meaning": r["meaning"], "parent": r["parent_id"]}
        for i, r in f.info.items()
        if hit(i, r["meaning"])
    ]
    attributes = [
        {"id": a, "values": v} for a, v in f.attributes.items() if hit(a, *(v or []))
    ]
    return {
        "count": len(infos),
        "info": infos[:limit],
        "attributes": attributes[:limit],
        "units": sorted(f.unit),
    }

def grams(text):
    """Character bigrams of the Japanese and lower-case words of the rest."""
    text = (text or "").lower()
    words = set(re.findall(r"[a-z][a-z0-9_]+", text))
    letters = re.sub(r"[\sa-z0-9_.,、。・（）()「」:/\-]+", "", text)
    return words | {letters[i : i + 2] for i in range(len(letters) - 1)}

def bare_name(call):
    return call["python_name"].removeprefix("cv2.").split(".")[-1].lower()

@lru_cache(maxsize=1)
def call_grams():
    """Each call's grams, and how rare each gram is over the calls (idf)."""
    f = facts()
    out = {
        cid: grams(
            " ".join(
                [
                    c["python_name"].removeprefix("cv2.").replace(".", " "),
                    re.sub(r"(?<=[a-z])(?=[A-Z])", " ", c["python_name"]),
                    c.get("does") or "",
                    c.get("brief") or "",
                    c.get("note") or "",
                ]
            )
        )
        for cid, c in f.calls.items()
    }
    counts = {}
    for gs in out.values():
        for g in gs:
            counts[g] = counts.get(g, 0) + 1
    total = len(out)
    idf = {g: math.log((total + 1) / (n + 1)) + 1 for g, n in counts.items()}
    return out, idf

def find(does, have, want, limit):
    """Functions to consider: those taking a value of have, those making a value of want, ranked
    by how much of does their words share (rare words weigh more; the function's own name most).
    One item per function, its calls listed; reasons say why."""
    f = facts()
    for info in [*(have or []), *([want] if want else [])]:
        if info not in f.info:
            raise invalid(f"Unknown value kind {info}; read type=value for the words")
    asked = grams(does)
    each, idf = call_grams()
    weight = sum(idf.get(g, math.log(len(each) + 1) + 1) for g in asked) or 1.0
    named = {w for w in asked if w.isascii()}
    functions = {}
    for cid, call in f.calls.items():
        reasons = []
        if have:
            ports = [
                f"{port}←{info}"
                for info in have
                for port, rows in call["ports"].items()
                if any(r["info_id"] in f.ancestors[info] for r in rows)
            ]
            if not ports:
                continue
            reasons.append("受ける: " + ", ".join(sorted(set(ports))))
        if want:
            made = [
                p["id"]
                for p in f.outputs_by_call.get(cid, [])
                if f.is_a(p["info_id"], want)
            ]
            if not made:
                continue
            reasons.append("作る: " + ", ".join(made[:3]))
        score = 0.0
        if asked:
            shared = asked & each[cid]
            if not shared:
                continue
            score = sum(idf[g] for g in shared) / weight
            if bare_name(call) in named:
                score += 1.0
                reasons.append("関数名が一致")
            reasons.append(f"語の重なり {score:.2f}")
        name = call["python_name"]
        best = functions.get(name)
        if best is None or score > best[0]:
            functions[name] = (score, cid, reasons, (best[3] if best else []) + [cid])
        else:
            best[3].append(cid)
    ranked = sorted(functions.values(), key=lambda t: (-t[0], t[1]))
    return {
        "count": len(ranked),
        "items": [
            call_brief(f, f.calls[cid]) | {"calls": sorted(calls), "why": reasons}
            for _score, cid, reasons, calls in ranked[:limit]
        ],
    }

def value_problems(f, spec, at):
    """What is wrong in a value as written, said so it can be fixed: the kind, the unit or an
    attribute, with the words there are."""
    if not isinstance(spec, dict):
        return [
            f"{at}: a value is an object {{info, unit, attrs, dtype?, shape?, range?}}"
        ]
    out = []
    info = spec.get("info")
    if info not in f.info:
        near = sorted(
            (i for i in f.info if info and (info in i or i in info)),
            key=lambda i: (len(i), i),
        )[:12]
        out.append(
            f"{at}.info: no value kind {info!r}"
            + (f"; near: {', '.join(near)}" if near else "")
            + " (the words: v_value_kind or read type=value)"
        )
    unit = spec.get("unit")
    if unit is not None and unit not in f.unit:
        out.append(f"{at}.unit: no unit {unit!r}; one of {', '.join(sorted(f.unit))}")
    for name, term in (spec.get("attrs") or {}).items():
        if name not in f.attributes:
            near = sorted(
                (a for a in f.attributes if name in a or a in name),
                key=lambda a: (len(a), a),
            )[:12]
            out.append(
                f"{at}.attrs: no attribute {name!r}"
                + (f"; near: {', '.join(near)}" if near else "")
                + " (the words: v_attribute or read type=value)"
            )
            continue
        choices = f.attributes[name]
        if choices is not None and term not in choices:
            shown_choices = ", ".join(list(choices)[:20])
            out.append(f"{at}.attrs.{name}: no value {term!r}; one of {shown_choices}")
    return out

def needed_arguments(f, steps, parents=()):
    """List just the non-optional values not supplied by an earlier step."""
    for i, step in enumerate(steps):
        path = (*parents, i)
        if "steps" in step:
            yield from needed_arguments(f, step["steps"], path)
        if "call" not in step:
            continue
        row = f.calls[step["call"]]
        for param in row["free_args"]:
            name = param["name"]
            if (
                param.get("optional")
                or name in step.get("args", {})
                or name in step["inputs"]
            ):
                continue
            entry = {
                "step": list(path),
                "call": row["id"],
                "name": name,
                "meaning": param.get("meaning", ""),
            }
            limits = (row["execution"] or {}).get("limits", {}).get(name)
            if limits:
                entry["limits"] = limits
            yield entry

def plan(inputs, want, args, wants=None):
    """A flow from the values at hand to the one wanted (want) or to several named ones (wants,
    one flow giving them all), assembled from the table."""
    f = facts()
    problems = [
        p
        for name, spec in inputs.items()
        for p in value_problems(f, spec, f"inputs.{name}")
    ]
    if wants:
        for name, spec in wants.items():
            problems += value_problems(f, spec, f"wants.{name}")
    else:
        problems += value_problems(f, want, "want")
    if problems:
        raise invalid(
            "The values are not written in the table's words", problems=problems
        )
    try:
        request = {"inputs": inputs} | ({"wants": wants} if wants else {"want": want})
        result = planner.typed_answer(f, request, args or {})
        required = (
            list(needed_arguments(f, result["flow"]["steps"]))
            if "flow" in result
            else []
        )
        if required and not args:

            complete = planner.typed_answer(f, request, {}, require_arguments=True)
            if "flow" in complete and not list(
                needed_arguments(f, complete["flow"]["steps"])
            ):
                result, required = complete, []
        checked = False
        if "flow" in result and not required:
            execute.validate(f, result["flow"], pending=False)
            checked = True
    except (ValueError, KeyError) as exc:
        raise invalid(str(exc)) from exc
    flow = result.get("flow")
    return {
        "status": result.get("status"),
        "summary": ask.typed_summary(result),
        "required_args": required,
        "static_checked": checked,
        "flow": flow,
        "alternatives": len(result.get("ranking") or []),
        "ask": result.get("ask"),
    }

DTYPES = {
    "u8": np.uint8,
    "s8": np.int8,
    "u16": np.uint16,
    "s16": np.int16,
    "u32": np.uint32,
    "s32": np.int32,
    "u64": np.uint64,
    "s64": np.int64,
    "f16": np.float16,
    "f32": np.float32,
    "f64": np.float64,
    "bool": np.bool_,
}

def is_path_kind(f, info):
    """A value kind that is a file path (image_file, ...): the path is passed as it is."""
    return bool(info) and info in f.info and ("path" in info or info.endswith("_file"))

def roi_value(value):
    """operations.crop_roi, roi_slice and offset_xy take a tagged rectangle."""
    message = (
        "roi_rect: [番号, [左, 上, 幅, 高さ]] が必要です。"
        "4値だけで切り出す場合は bbox と numpy/crop_rect を使ってください。"
    )
    if (
        not isinstance(value, list)
        or len(value) != 2
        or type(value[0]) not in (int, str)
        or not isinstance(value[1], list)
        or len(value[1]) != 4
        or not all(type(x) is int for x in value[1])
    ):
        raise ValueError(message)
    x, y, w, h = value[1]
    if min(x, y) < 0 or min(w, h) <= 0:
        raise ValueError("roi_rect: 左と上は0以上、幅と高さは1以上です。")
    return value[0], tuple(value[1])

def input_value(value, spec=None):
    """An input as given: a path of an image (read as it is stored), a path passed as it is when
    the flow's input is a path kind, or a value in the dtype the flow's input says."""
    spec = spec or {}
    if spec.get("info") == "roi_rect":
        return roi_value(value)
    if isinstance(value, str) and is_path_kind(facts(), spec.get("info")):
        return str(readable(value))
    if isinstance(value, list) and spec.get("dtype") in DTYPES:
        return np.asarray(value, dtype=DTYPES[spec["dtype"]])
    if isinstance(value, str):
        where = readable(value)
        if where.suffix == ".npy":
            return np.load(where, allow_pickle=False)
        image = read_pixels(where)
        if image is None:
            raise invalid(f"Not an image: {value}")
        return image
    return np.asarray(value) if isinstance(value, list) else value

def described(value):
    if isinstance(value, np.ndarray):
        out = {"shape": list(value.shape), "dtype": str(value.dtype)}
        if value.size and value.dtype != object:
            out |= {
                "min": float(np.min(value)),
                "max": float(np.max(value)),
                "mean": round(float(np.mean(value)), 3),
            }
        return out
    text = json.dumps(value, ensure_ascii=False, default=execute.json_result)
    return (
        {"value": json.loads(text)}
        if len(text) <= 2000
        else {"value_head": text[:2000]}
    )

def saved(name, value, folder):
    """An output written: an 8 or 16 bit image as PNG, another array as .npy, the rest JSON."""
    if isinstance(value, np.ndarray):
        image = value.dtype in (np.uint8, np.uint16) and (
            value.ndim == 2 or (value.ndim == 3 and value.shape[2] in (1, 3, 4))
        )
        if image:
            path = folder / f"{name}.png"
            if not cv2.imwrite(str(path), value):
                raise invalid(f"Could not write {name} as PNG")
            return path
        path = folder / f"{name}.npy"
        np.save(path, value, allow_pickle=False)
        return path
    path = folder / f"{name}.json"
    path.write_text(
        json.dumps(value, ensure_ascii=False, default=execute.json_result), "utf-8"
    )
    return path

def flow_problems(f, flow):
    """What is missing or wrong in a flow's form, step by step, before it is checked."""
    out = []
    for name, spec in (flow.get("inputs") or {}).items():
        out += value_problems(f, spec, f"inputs.{name}")
    made = set(flow.get("inputs") or {})
    for n, step in enumerate(flow.get("steps") or []):
        at = f"steps[{n}]"
        call = step.get("call")
        if call not in f.calls:
            near = sorted(c for c in f.calls if call and call.split("/")[0] in c)[:8]
            out.append(
                f"{at}.call: no call {call!r}"
                + (f"; calls of it: {', '.join(near)}" if near else "")
            )
            continue
        for port, ref in (step.get("inputs") or {}).items():
            if port not in f.calls[call]["ports"]:
                ports = ", ".join(f.calls[call]["ports"])
                out.append(
                    f"{at}.inputs.{port}: {call} has no port {port!r}; ports: {ports}"
                )
            if not isinstance(ref, str):
                out.append(
                    f"{at}.inputs.{port}: give the name of a flow input or an earlier output"
                )
            elif ref not in made:
                out.append(
                    f"{at}.inputs.{port}: {ref!r} is made by no input or earlier step"
                )
        outputs = step.get("outputs")
        ids = [p["id"] for p in f.outputs_by_call.get(call, [])]
        if not isinstance(outputs, dict) or not outputs:
            out.append(
                f'{at}.outputs: name what it gives, {{"@{n + 1}": output id}} (any name); output ids of'
                f" {call}: {', '.join(ids[:12])}"
            )
            continue
        for ref, output in outputs.items():
            if output not in ids:
                out.append(
                    f"{at}.outputs.{ref}: {call} gives no {output!r}; one of {', '.join(ids[:12])}"
                )
            made.add(ref)
    for key in ("result",):
        if key in flow and flow[key] not in made:
            out.append(f"{key}: {flow[key]!r} is made by no step")
    for name, ref in (flow.get("results") or {}).items():
        if ref not in made:
            out.append(f"results.{name}: {ref!r} is made by no step")
    if not flow.get("steps"):
        out.append("steps: a flow needs at least one step")
    return out

def swapped_outputs(outputs, call):
    """A step's outputs named by the new call's output ids: the one giving the same value kind
    from the same port, else the same value kind (a step names its outputs by the call's ids,
    medianBlur_default_gray_image, and another call gives none of the old ones)."""
    f = facts()
    rows = [o for found in f.outputs_by_info.values() for o in found]
    by_id = {o["id"]: o for o in rows}
    mine = [o for o in rows if o["call_id"] == call]
    out = {}
    for ref, output in outputs.items():
        old = by_id.get(output)
        if old is None:
            out[ref] = output
            continue
        same = [o for o in mine if o["info_id"] == old["info_id"]]
        match = next(
            (o for o in same if o.get("port") == old.get("port")), None
        ) or next(iter(same), None)
        if match is None:
            raise invalid(
                f"{call} gives no {old['info_id']}, which {ref} was",
                gives=sorted({o["info_id"] for o in mine}),
            )
        out[ref] = match["id"]
    return out

MISMATCH = re.compile(
    r"^(?P<call>[^\s:]+)\.(?P<port>[^\s.:]+): (?P<given>\{.*\}) が前提と一致しない"
)

def port_unit(row):
    """The unit a port takes: as written, or image for a port taking the whole value
    (values.input_unit); None: any unit."""
    return row.get("unit_id") or ("image" if row.get("applies") == "whole" else None)

def output_unit(f, out):
    """The unit an output gives: as written, or for inherit the unit of the producing call's
    input taken one item at a time (values.effect)."""
    unit = out.get("unit_id")
    if unit != "inherit":
        return unit
    each = [
        r
        for rows in f.calls[out["call_id"]]["ports"].values()
        for r in rows
        if r.get("applies") == "each"
    ]
    return port_unit(each[0]) if each else None

def spec_rows(f, call, port):
    return [
        {
            "value_kind": r["info_id"],
            "unit": port_unit(r),
            "attrs": r.get("attributes") or {},
        }
        for r in f.calls.get(call, {}).get("ports", {}).get(port, [])
    ]

def differences(f, given, row):
    """How a value as given differs from one row a port accepts."""
    out = []
    info = given.get("info")
    if info not in f.info or row["value_kind"] not in f.ancestors[info]:
        out.append(f"value_kind {info!r} is not {row['value_kind']!r}")
    if row["unit"] and given.get("unit") != row["unit"]:
        out.append(f"unit {given.get('unit')!r} is not {row['unit']!r}")
    attrs = given.get("attrs") or {}
    for name, want in row["attrs"].items():
        if name not in attrs:
            out.append(f"attrs.{name} is missing ({want!r})")
        elif not str(want).startswith("$") and attrs[name] != want:
            out.append(f"attrs.{name} {attrs[name]!r} is not {want!r}")
    return out

def explained(f, exc):

    text = str(exc)
    m = MISMATCH.match(text)
    if not m:
        return text, {}
    try:
        given = ast.literal_eval(m["given"])
    except (ValueError, SyntaxError):
        given = {}
    rows = spec_rows(f, m["call"], m["port"])
    diffs = [differences(f, given, r) for r in rows] if given else []
    taking = [r["value_kind"] for r, d in zip(rows, diffs, strict=True) if not d]
    if len(taking) > 1:
        message = (
            f"{m['call']}.{m['port']}: several rows take the value ({', '.join(taking)});"
            f" name one with the step's input_specs {{{m['port']!r}: value kind}}"
        )
    else:
        message = f"{m['call']}.{m['port']} does not take the value given"
    return (
        message,
        {
            "step": m["call"],
            "port": m["port"],
            "given": {
                k: given.get(k) for k in ("info", "unit", "attrs", "dtype", "shape")
            },
            "accepts": rows,
            "differences": diffs,
            "note": "A value $X in attrs is any value; the same $X across the call's ports and"
            " outputs is the same value.",
        },
    )

def in_fresh_thread(fn):

    box = {}

    def target():
        try:
            box["value"] = fn()
        except BaseException as exc:  # noqa: BLE001 — re-raised in the caller's thread below
            box["error"] = exc

    thread = threading.Thread(target=target, name="flow-run")
    thread.start()
    thread.join()
    if "error" in box:
        raise box["error"]
    return box["value"]

def run(flow, inputs, out_dir):
    """Check a flow; with inputs, run it and write its outputs into out_dir."""
    f = facts()
    try:
        flow = execute.choose_flow(flow)
    except ValueError as exc:
        raise invalid(str(exc)) from exc
    problems = flow_problems(f, flow)
    if problems:
        raise invalid("The flow is not written in the table's form", problems=problems)
    if not inputs:
        warnings, memory = [], {}
        try:
            value = execute.validate(f, flow, warnings=warnings, memory=memory)
        except (ValueError, KeyError) as exc:
            message, details = explained(f, exc)
            raise invalid(message, **details) from exc
        return {
            "checked": True,
            "ran": False,
            "value": value,
        } | execute.diagnostic_report(warnings)
    if not out_dir:
        raise invalid("out_dir is needed to run (or give no inputs to check only)")
    folder = writable(out_dir)
    specs = flow.get("inputs") or {}
    given = {name: input_value(v, specs.get(name)) for name, v in inputs.items()}
    report = {}

    def execute_flow():
        if "results" in flow:
            return execute.execute_outputs(f, flow, given, report=report)
        return {"result": execute.execute(f, flow, given, report=report)}

    try:
        values = in_fresh_thread(execute_flow)
    except (ValueError, KeyError, TypeError, cv2.error) as exc:
        message, details = explained(f, exc)
        raise ApiError(422, "run_failed", message, details) from exc
    folder.mkdir(parents=True, exist_ok=True)
    outputs = {
        name: described(value) | {"path": shown(saved(name, value, folder))}
        for name, value in values.items()
    }
    (folder / "run.json").write_text(
        json.dumps(
            {
                "flow": flow,
                "inputs": {k: v for k, v in inputs.items() if isinstance(v, str)},
            }
            | {k: v for k, v in report.items() if k != "result"},
            ensure_ascii=False,
            indent=1,
            default=execute.json_result,
        ),
        "utf-8",
    )
    return {
        "checked": True,
        "ran": True,
        "outputs": outputs,
        "warnings": report.get("warnings", []),
        "numeric_checks": report.get("numeric_checks", [])[:20],
    }
