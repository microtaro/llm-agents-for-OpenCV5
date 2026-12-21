"""Derive the meaning of stored flow outputs for history, the agent and the viewer."""

import hashlib
import json

import numpy as np
from agent_app.images import image_info

from . import outputs as saved
from . import to_results

def value(db, out):
    """An output's value as its run kept it: inline when small, else read from its file."""
    if "value" in out:
        return out["value"]
    if out.get("ext") == "json":
        return json.loads(saved.find(db, out["sha256"], "json").read_text())
    return None

def geometry(db, image, outputs, definitions, palette=None):
    """Attach plan-typed marks to a freshly decoded result. Compare the full
    shapes and attributes; only the preview is capped at 300 marks."""
    from . import survey

    if not any(d["shape"] != "image" for d in definitions):
        return {}
    palette = palette or {}
    info = image_info(db, image)
    measured = {}
    for name, v in outputs.items():
        definition = next(
            (d for d in definitions if d["name"] == to_results.result_of(name)[0]),
            None,
        )
        if not definition or definition["shape"] == "image":
            continue
        raw = value(db, v)
        if (
            v.get("ext") == "npy"
            and v.get("shape", [None])
            and v["shape"][-1] in (2, 4)
        ):
            raw = np.load(saved.find(db, v["sha256"], "npy"), allow_pickle=False)
        if raw is None:
            continue
        objects, notes = to_results.objects_of(
            {name: raw}, [definition], info["width"], info["height"]
        )
        v["objects"] = len(objects)
        v["color"] = palette.get(definition["name"])
        if not notes:

            canonical = sorted(json.dumps(obj, sort_keys=True) for obj in objects)
            v["geometry_key"] = hashlib.sha256(
                "\n".join(canonical).encode()
            ).hexdigest()
        else:
            v["notes"] = notes
        v["marks"] = [
            obj["geometry"]
            for obj in objects[:300]
            if obj["geometry"]["type"] in ("bbox", "polygon")
        ]
        for obj in objects:
            box = survey._box(obj["geometry"])
            if box:
                measured.setdefault(obj["label"], []).append(box)
    return measured

def signature(out):
    """Content of a stored value, independent of preview or environment facts."""
    if out is None:
        return None
    if out.get("geometry_key"):
        return ("geometry", out["geometry_key"])
    if "items" in out:
        return (
            "items",
            out.get("len"),
            tuple(signature(item) for item in out["items"]),
        )
    if out.get("sha256"):
        return (out.get("ext"), out["sha256"], tuple(out.get("shape", [])))
    return ("value", json.dumps(out.get("value"), sort_keys=True))

def changes(before, after):
    return sorted(
        k
        for k in before.keys() | after.keys()
        if signature(before.get(k)) != signature(after.get(k))
    )

def brief(out):
    """Short per-image facts for the agent. A changed picture can keep
    the same dimensions and the same number of foreground pixels."""
    if out is None:
        return {"missing": True}
    if "objects" in out:
        return {"objects": out["objects"]}
    if "mask" in out:
        return {"foreground": out["mask"]["foreground"]}
    if "shape" in out:
        return {k: out[k] for k in ("shape", "dtype", "min", "max") if k in out}
    val = out.get("value")
    if "len" in out or isinstance(val, list):
        return {"count": out["len"] if "len" in out else len(val)}
    if "value" in out and len(str(val)) < 120:
        return {"value": val}
    return {"bytes": out.get("bytes")}
