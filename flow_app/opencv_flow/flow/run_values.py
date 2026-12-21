"""The meaning of a run's outputs at the time the program was checked.

This record belongs to a run, including an individual trial variant. It is
neither the current draft's type environment nor a copy of its inputs.
"""

import json
from dataclasses import dataclass

from ..table import table
from . import check, color_view, component_counts, coordinates

def _refs(steps):
    for step in steps:
        yield from check.step_refs(step)
        yield from _refs(step.get("steps") or [])

def capture(program, kinds=None):
    if kinds is None:
        kinds = {}
        if not program or not check.check(program, kinds_by_ref=kinds)["ok"]:
            return None
    views = coordinates.viewed_specs(program, kinds)
    refs = program.get("results") or {"result": program.get("result")}
    planes = color_view.plane_sources(program, kinds)
    outputs = {}
    for name, ref in refs.items():
        spec = views.get(ref) or {}
        value = {
            k: spec[k]
            for k in ("info", "unit", "attrs", "dtype", "shape", "layout")
            if k in spec
        }
        value["ref"] = ref

        if axis := component_counts.producer(program, ref, spec):
            value["component_axis"] = axis
        definition = table.facts().info.get(spec.get("info"))
        if definition:
            value["meaning"] = definition["meaning"]
        if ref in planes:
            value["planes"] = planes[ref]
        outputs[name] = value
    return {
        "version": 1,
        "outputs": outputs,
        "tuning": color_view.tuning_sources(
            program, kinds, planes, _refs(program.get("steps") or [])
        ),
    }

@dataclass(frozen=True)
class RunValues:
    source: str
    outputs: dict
    tuning: dict

    def tuning_for(self, steps):
        return {k: self.tuning[k] for k in steps if k in self.tuning}

def resolve(run, program=None):
    """Keep legacy runs immutable. An unavailable type is never called a recorded fact."""
    raw = run["value_specs_json"] if run is not None else None
    values = json.loads(raw) if raw else capture(program)
    if values is None or values.get("version") != 1:
        return RunValues("unknown", {}, {})
    return RunValues(
        "recorded" if raw else "inferred", values["outputs"], values["tuning"]
    )

def summary(spec):
    return {
        k: spec[k]
        for k in ("ref", "info", "meaning", "unit", "attrs", "layout", "planes")
        if spec.get(k)
    }

def of_run(db, dataset, run):
    """Resolve from a run identifier for consumers that do not need its values."""
    from . import experiments, operations

    row = operations.run_row(db, dataset, run)
    if row["value_specs_json"]:
        return resolve(row)
    return resolve(row, experiments._ran_flow(db, dataset, run))

def basis(spec):
    """Axes being compared, independent of numeric dtype or which step produced them."""
    layout = spec.get("layout") or {}
    return {
        "raster": layout.get("raster"),
        "frame": (spec.get("attrs") or {}).get("frame") or "camera",
        "axis": layout.get("component_axis"),
        "space": layout.get("color_space"),
        "planes": spec.get("planes"),
    }

def matching_slices(left, right):
    return bool(
        left
        and right
        and left.get("shape", [])[:-2] == right.get("shape", [])[:-2]
        and left.get("components") == right.get("components")
        and left.get("frame") == right.get("frame")
    )
