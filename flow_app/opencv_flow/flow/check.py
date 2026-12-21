import copy
import re

from ..table import table

CODE = re.compile(r"^(?P<path>[\w][\w./-]*\.py):(?P<name>[A-Za-z_]\w*)$")
OUTPUT_ROLES = ("final", "intermediate", "condition", "check", "display")

SECTION_KEYS = {
    "id",
    "name",
    "does",
    "rules",
    "steps",
    "takes",
    "gives",
    "uses",
    "assumes",
    "expects",

    "keeps",
}

def is_code(step):
    return isinstance(step, dict) and "code" in step

def is_declare(step):
    return isinstance(step, dict) and "declare" in step

def stands_alone(step):
    """A step the executor does not know, run between its parts (segments)."""
    return is_code(step) or is_declare(step)

def step_refs(step):
    """The names a step makes, by which sections and edits point at it."""
    if "call" in step or is_code(step):
        return list((step.get("outputs") or {}).keys())
    if "copy" in step or is_declare(step):
        return [step.get("output")]
    if "for_each" in step:
        return [step.get("collect")]
    if "if_missing" in step:
        return [step.get("result")]
    return []

def input_spec(spec):
    """An input's value spec as the executor reads it: without its value (a constant input:
    a number or an array the flow is given with, as a trial gave its parts)."""
    return (
        {k: v for k, v in spec.items() if k != "value"}
        if isinstance(spec, dict)
        else spec
    )

def runnable(flow):
    """The flow as the executor reads it: without the keys only this app reads, the inputs
    without their values."""
    out = {k: v for k, v in flow.items() if k not in ("sections", "files", "note")}
    if isinstance(out.get("inputs"), dict):
        out["inputs"] = {name: input_spec(s) for name, s in out["inputs"].items()}
    return out

def _code_problems(f, flow, step, at, made):
    out = []
    match = CODE.match(step.get("code") or "")
    files = flow.get("files") or {}
    if not match:
        out.append(
            f"{at}.code: write it as 'path.py:function', e.g. 'steps/cut.py:run'"
        )
    elif match["path"] not in files:
        out.append(f"{at}.code: no file {match['path']!r} in the flow's files")
    if not str(step.get("does") or "").strip():
        out.append(f"{at}.does: say what the step does, in a sentence")
    inputs = step.get("inputs")
    if not isinstance(inputs, dict) or not inputs:
        out.append(f"{at}.inputs: name what it takes, {{name: ref}}")
    else:
        for name, ref in inputs.items():
            if not re.match(r"^[A-Za-z_]\w*$", name):
                out.append(f"{at}.inputs.{name}: a Python argument name")
            if not isinstance(ref, str):
                out.append(
                    f"{at}.inputs.{name}: input references must be names. Put constants in args.{name}"
                )
            elif ref not in made:
                out.append(
                    f"{at}.inputs.{name}: {ref!r} is made by no input or earlier step"
                )
    args = step.get("args")
    if args is not None:
        if not isinstance(args, dict):
            out.append(f"{at}.args: the function's own arguments, {{name: value}}")
        else:
            for name in args:
                if not re.match(r"^[A-Za-z_]\w*$", name):
                    out.append(f"{at}.args.{name}: a Python argument name")
                elif isinstance(inputs, dict) and name in inputs:
                    out.append(
                        f"{at}.args.{name}: also an input; give it as one of them"
                    )
    outputs = step.get("outputs")
    if not isinstance(outputs, dict) or not outputs:
        out.append(f"{at}.outputs: declare what it gives, {{ref: value spec}}")
    else:
        named = [
            spec.get("name") for spec in outputs.values() if isinstance(spec, dict)
        ]
        if len(outputs) > 1 and (
            not all(
                isinstance(n, str) and re.match(r"^[A-Za-z_]\w*$", n) for n in named
            )
            or len(set(named)) != len(named)
        ):
            out.append(
                f"{at}.outputs: with several outputs, give each a name of its own"
                ' ({"name": "blank", ...}); the function returns a dict of them'
            )
        for ref, spec in outputs.items():
            if not isinstance(spec, dict):
                out.append(f"{at}.outputs.{ref}: a value spec (info, unit, attrs)")
                continue
            if spec.get("result_only"):
                if not str(spec.get("does") or "").strip():
                    out.append(f"{at}.outputs.{ref}: say what the result is (does)")
                continue
            out += table.value_problems(f, output_spec(spec), f"{at}.outputs.{ref}")
    return out

def output_spec(spec):
    """A supplement output's value spec as the executor reads it: without its name."""
    return {k: v for k, v in spec.items() if k != "name"}

def result_only(step):
    """The outputs of a supplement step only the results read."""
    return {
        ref
        for ref, spec in (step.get("outputs") or {}).items()
        if is_code(step) and isinstance(spec, dict) and spec.get("result_only")
    }

def step_inputs(step):
    inputs = step.get("inputs")
    refs = (
        {v for v in inputs.values() if isinstance(v, str)}
        if isinstance(inputs, dict)
        else set()
    )
    for key in ("for_each", "if_missing", "copy", "declare"):
        if isinstance(step.get(key), str):
            refs.add(step[key])
    for inner in step.get("steps") or []:
        if isinstance(inner, dict):
            refs |= step_inputs(inner)
    return refs

def form_problems(f, flow):
    """What is missing or wrong in the flow's form, before its values are checked: the
    executor's form (table.flow_problems) for the calls, and the supplement steps."""
    if not isinstance(flow.get("steps"), list):
        return ["steps: a flow needs a list of steps"]
    out = []
    made = set(flow.get("inputs") or {})
    for name, spec in (flow.get("inputs") or {}).items():
        out += table.value_problems(f, input_spec(spec), f"inputs.{name}")
        if (
            isinstance(spec, dict)
            and spec.get("info") == "roi_rect"
            and "value" in spec
        ):
            try:
                table.roi_value(spec["value"])
            except ValueError as exc:
                out.append(f"inputs.{name}: {exc}")
    images = [
        n for n, spec in (flow.get("inputs") or {}).items() if "value" not in spec
    ]
    if len(images) > 1 and "image" not in images:
        out.append(
            "inputs: one input takes the dataset's image (name it 'image'); give the others"
            f" a value: {', '.join(images)}"
        )
    only = set()
    for n, step in enumerate(flow["steps"]):
        at = f"steps[{n}]"
        if not isinstance(step, dict):
            out.append(f"{at}: a step is a JSON object")
            continue
        for ref in sorted(step_inputs(step) & only):
            out.append(
                f"{at}: {ref!r} is a value only the results read; no step takes it"
            )
        only |= result_only(step)
        if is_declare(step):
            if step.get("declare") not in made:
                out.append(
                    f"{at}.declare: {step.get('declare')!r} is made by no earlier step"
                )
            if not isinstance(step.get("as"), dict):
                out.append(
                    f"{at}.as: the value spec it is said to be (info, unit, attrs)"
                )
            else:
                out += table.value_problems(f, step["as"], f"{at}.as")
            if not isinstance(step.get("output"), str) or step["output"] in made:
                out.append(f"{at}.output: a name of its own")
            else:
                made.add(step["output"])
            continue
        if is_code(step):
            out += _code_problems(f, flow, step, at, made)
            made |= set((step.get("outputs") or {}).keys())
            continue
        if _has_alone(step.get("steps") or []):
            out.append(
                f"{at}: a supplement step stands at the outermost level, not in a block"
            )
        if "call" in step:

            one = {"inputs": {r: {} for r in made}, "steps": [step]}
            out += [
                p.replace("steps[0]", at)
                for p in table.flow_problems(f, one)
                if not p.startswith("inputs.")
            ]
        made |= set(step_refs(step))
    for name, ref in (flow.get("results") or {}).items():
        if ref not in made:
            out.append(f"results.{name}: {ref!r} is made by no step")
    if "result" in flow and flow["result"] not in made:
        out.append(f"result: {flow['result']!r} is made by no step")
    if not flow.get("results") and "result" not in flow:
        out.append('results: name the outputs, {"name": ref}')
    if not flow["steps"]:
        out.append("steps: a flow needs at least one step")
    return out

def _has_alone(steps):
    return any(
        stands_alone(s) or _has_alone(s.get("steps") or [])
        for s in steps
        if isinstance(s, dict)
    )

def section_problems(flow):
    """Sections that do not fit the steps: told with the flow, never refusing it."""
    sections = flow.get("sections")
    steps = flow.get("steps") or []
    if not sections:
        return ["sections: no section yet; every step belongs to one (design 3.2)"]
    out = []
    owner = {}
    ids = set()
    top = {}
    for n, step in enumerate(steps):
        if isinstance(step, dict):
            for ref in step_refs(step):
                top[ref] = n
    for k, section in enumerate(sections):
        at = f"sections[{k}]"
        if not isinstance(section, dict):
            out.append(f"{at}: a section is a JSON object")
            continue
        if unknown := set(section) - SECTION_KEYS:
            out.append(f"{at}: unknown keys {sorted(unknown)}")
        sid = section.get("id")
        if not sid or sid in ids:
            out.append(f"{at}.id: a short id of its own")
        ids.add(sid)
        if not str(section.get("name") or "").strip():
            out.append(f"{at}.name: what it is, in a few words")
        if not str(section.get("does") or "").strip():
            out.append(f"{at}.does: what it does, in a sentence")
        for ref in section.get("steps") or []:
            if ref not in top:
                out.append(f"{at}.steps: {ref!r} names no step at the outermost level")
            elif top[ref] in owner and owner[top[ref]] != sid:
                out.append(
                    f"{at}.steps: {ref!r} is also in section {owner[top[ref]]!r}"
                )
            else:
                owner[top[ref]] = sid
    outside = [n for n in range(len(steps)) if n not in owner and step_refs(steps[n])]
    if outside:
        refs = [", ".join(step_refs(steps[n])) for n in outside[:8]]
        out.append(f"sections: steps in no section: {'; '.join(refs)}")
    return out

def bounded(section):
    """A section that says what it takes and gives."""
    return isinstance(section, dict) and ("takes" in section or "gives" in section)

def gives_spec(spec):

    return {"attrs": {}} | {
        k: v for k, v in spec.items() if k not in ("name", "does", "role")
    }

def outlined(flow):
    """Whether the flow's sections say their values (then all of them do)."""
    return any(bounded(s) for s in flow.get("sections") or [])

def within(step):
    """The names a step makes, with those made inside its blocks (a loop's item too)."""
    refs = set(step_refs(step))
    if isinstance(step.get("item"), str):
        refs.add(step["item"])
    for inner in step.get("steps") or []:
        if isinstance(inner, dict):
            refs |= within(inner)
    return refs

def section_steps(flow, section):
    """The outermost steps of a section, in the flow's order."""
    named = set(section.get("steps") or [])
    return [
        step
        for step in flow.get("steps") or []
        if isinstance(step, dict) and named & set(step_refs(step))
    ]

def outline_problems(f, flow):
    """The outline joined: every section says what it takes and gives; each takes a flow's
    input or what an earlier section gives; a ref is given once; the results are given by
    sections. ([], unfilled: the ids of the sections with no steps yet.)"""
    sections = [s for s in flow.get("sections") or [] if isinstance(s, dict)]
    if not outlined(flow):
        return [], []
    out, unfilled = [], []
    inputs = set(flow.get("inputs") or {})
    given = set()
    for k, section in enumerate(sections):
        at = f"sections[{k}]"
        if not bounded(section):
            out.append(
                f"{at}: say what it takes and gives (takes, gives), as the other sections do"
            )
            continue
        takes = section.get("takes")
        if not isinstance(takes, list) or not all(isinstance(t, str) for t in takes):
            out.append(
                f"{at}.takes: a list of what it takes, an input's name or a ref an earlier"
                " section gives"
            )
            takes = []
        for ref in takes:
            if ref not in inputs and ref not in given:
                out.append(
                    f"{at}.takes: {ref!r} is no input of the flow and no earlier section"
                    " gives it"
                )
        gives = section.get("gives")
        if not isinstance(gives, dict) or not gives:
            out.append(
                f"{at}.gives: what it gives, {{ref: value spec}} (info, unit, attrs: the"
                " table's words; does: what it is, in the person's words)"
            )
            gives = {}
        for ref, spec in gives.items():
            where = f"{at}.gives.{ref}"
            if not re.match(r"^@\w+$", ref):
                out.append(f"{where}: a ref of its own, e.g. @20")
            if ref in given or ref in inputs:
                out.append(f"{where}: given already")
            given.add(ref)
            if not isinstance(spec, dict):
                out.append(f"{where}: a value spec (info, unit, attrs)")
                continue
            if "role" in spec and spec["role"] not in OUTPUT_ROLES:
                out.append(f"{where}.role: one of {', '.join(OUTPUT_ROLES)}")
            if spec.get("result_only"):
                if not str(spec.get("does") or "").strip():
                    out.append(f"{where}: say what the result is (does)")
            else:
                out += table.value_problems(f, gives_spec(spec), where)
        if not section_steps(flow, section):
            unfilled.append(section.get("id"))
    for name, ref in (flow.get("results") or {}).items():
        if ref not in given:
            out.append(f"results.{name}: {ref!r} is given by no section")
    return out, unfilled

def boundary_problems(flow):
    """A filled section keeps to what it says: its steps read only what it takes or makes,
    and make every value it gives."""
    out = []
    for k, section in enumerate(flow.get("sections") or []):
        steps = section_steps(flow, section) if bounded(section) else []
        if not steps:
            continue
        at = f"sections[{k}] ({section.get('name')})"
        takes = set(section.get("takes") or [])
        made = set()
        for step in steps:
            made |= within(step)
        for step in steps:
            for ref in sorted(step_inputs(step) - takes - made):
                out.append(
                    f"{at}: {', '.join(step_refs(step))} reads {ref!r}, which the section"
                    " does not take (add it to takes, or make it inside)"
                )
        for ref in section.get("gives") or {}:
            if ref not in made:
                out.append(f"{at}: no step of it makes {ref!r}, which it gives")
    return out

def stand_in(flow):

    inputs = dict(flow.get("inputs") or {})
    results = {}
    for section in flow.get("sections") or []:
        filled = bool(section_steps(flow, section))
        for ref, spec in (section.get("gives") or {}).items():
            if not isinstance(spec, dict) or spec.get("result_only"):
                continue
            if filled:
                results[ref] = ref
            else:
                inputs[ref] = gives_spec(spec)
    return {
        "inputs": inputs,
        "steps": flow.get("steps") or [],
        "files": flow.get("files") or {},
        "results": results,
    }

def kind_problems(f, flow, types):
    """A value a section gives is of the kind it says (info and unit, and the attrs it
    names), as the steps made it."""
    from values import complete

    out = []
    for k, section in enumerate(flow.get("sections") or []):
        if not bounded(section):
            continue
        for ref, spec in (section.get("gives") or {}).items():
            made = types.get(ref)
            if not isinstance(spec, dict) or spec.get("result_only") or made is None:
                continue
            said = complete(f, gives_spec(spec))
            differ = [
                key for key in ("info", "unit") if said.get(key) != made.get(key)
            ] + [
                f"attrs.{key}"
                for key, value in (said.get("attrs") or {}).items()
                if (made.get("attrs") or {}).get(key) != value
            ]
            if made.get("result_only"):

                out.append(
                    f"sections[{k}] ({section.get('name')}): {ref} is said to be"
                    f" {gives_spec(spec)}, but its step makes a value only the results read;"
                    ' give it as {"result_only": true, "does": ...}, or make it of that kind'
                )
                continue
            if differ:
                got = {key: made.get(key) for key in ("info", "unit", "attrs")}
                out.append(
                    f"sections[{k}] ({section.get('name')}): {ref} is said to be"
                    f" {gives_spec(spec)}, but the steps make {got} ({', '.join(differ)})"
                )
    return out

def verify(f, steps, types, warnings=None, *, pending=False):
    """execute.verify_block, with the supplement step: its inputs must be made, its outputs
    are what it declares (as an input is)."""
    import execute
    from values import declared_value

    for step in steps:
        if is_declare(step):
            if step["declare"] not in types:
                raise ValueError(f"declare: {step['declare']} が未定義")
            if step["output"] in types:
                raise ValueError(
                    f"declare: 出力 {step['output']} が既存の値と重なっている"
                )
            f.validate_value(step["as"])
            types[step["output"]] = declared_value(f, step["as"])
            continue
        if is_code(step):
            for name, ref in step["inputs"].items():
                if ref not in types:
                    raise ValueError(f"{step['code']}.{name}: {ref} が未定義")
            for ref, spec in step["outputs"].items():
                if ref in types:
                    raise ValueError(
                        f"{step['code']}: 出力 {ref} が既存の値と重なっている"
                    )
                if spec.get("result_only"):
                    types[ref] = {"result_only": True, "does": spec.get("does")}
                    continue
                f.validate_value(output_spec(spec))
                types[ref] = declared_value(f, output_spec(spec))
            continue

        told = len(warnings) if warnings is not None else 0
        execute.verify_block(f, [step], types, warnings, pending=pending)

        for item in (warnings or [])[told:]:
            if isinstance(item, dict):
                item.setdefault("refs", step_refs(step))
    return types

def check(flow, *, kinds_by_ref=None, facts=None):
    """The flow checked without running it: {ok, problems (refuse a run), sections (told),
    warnings (the executor's), value (what the results are)}."""
    import execute
    from values import declared_value, public_value

    from . import section_checks

    f = table.facts() if facts is None else facts
    if not isinstance(flow, dict):
        return {"ok": False, "problems": ["A flow is a JSON object"], "sections": []}
    outline, unfilled = outline_problems(f, flow)
    if unfilled:

        problems = outline + boundary_problems(flow) + section_checks.problems(flow)
        warnings = []
        if not outline and flow.get("steps"):
            part = check(stand_in(flow), facts=f)

            problems += [p for p in part["problems"] if not p.startswith("results.")]
            warnings = part.get("warnings") or []
            if part["ok"]:
                problems += kind_problems(f, flow, part["value"])
        empty = ", ".join(map(str, unfilled))
        problems.append(f"sections: {empty} not filled yet (flow_edit op=section)")
        return {
            "ok": False,
            "problems": problems,
            "sections": [],
            "warnings": warnings,
            "unfilled": unfilled,
        }
    problems = (
        form_problems(f, flow)
        + outline
        + boundary_problems(flow)
        + section_checks.problems(flow)
    )
    out = {
        "ok": False,
        "problems": problems,
        "sections": section_problems(flow),
        "warnings": [],
    }
    if outlined(flow):
        out["unfilled"] = []
    if problems:
        return out
    warnings = []
    whole, flow = flow, runnable(flow)
    try:
        for spec in flow["inputs"].values():
            f.validate_value(spec)
        types = {name: declared_value(f, spec) for name, spec in flow["inputs"].items()}
        for index, segment in enumerate(segments(flow)):
            if stands_alone(segment):
                verify(f, [segment], types, warnings, pending=True)
                continue
            planned = prepared(f, flow, index, types)
            verify(f, planned["steps"], types, warnings, pending=True)
    except (ValueError, KeyError) as exc:
        message, details = table.explained(f, exc)
        out["problems"] = [message, *(details.get("problems") or [])]
        out["details"] = {k: v for k, v in details.items() if k != "problems"}
        return out
    kinds = kind_problems(f, whole, types)
    if kinds:
        out["problems"] = kinds
        return out
    if kinds_by_ref is not None:
        kinds_by_ref.update(types)
    results = flow.get("results") or {"result": flow.get("result")}
    out |= {
        "ok": True,
        "value": {
            name: types[ref]
            if types[ref].get("result_only")
            else public_value(types[ref])
            for name, ref in results.items()
        },
    } | execute.diagnostic_report(warnings)
    return out

def segments(flow):
    """The outermost steps as runs of executor steps, a supplement step standing alone:
    [[step, ...], code_step, [step, ...], ...]."""
    out, run = [], []
    for step in flow["steps"]:
        if stands_alone(step):
            if run:
                out.append(run)
                run = []
            out.append(step)
        else:
            run.append(step)
    if run:
        out.append(run)
    return out

def live_after(flow, index_of_segment):
    """The names the segments after one (and the results) still read."""
    import memory_plan

    later = segments(flow)[index_of_segment + 1 :]
    live = set((flow.get("results") or {}).values())
    if "result" in flow:
        live.add(flow["result"])
    for segment in reversed(later):
        if is_code(segment):
            live |= set(segment["inputs"].values())
        elif is_declare(segment):
            live.add(segment["declare"])
        else:
            live = memory_plan.free_refs(segment, live)
    return live

def prepared(f, flow, index, types, report=None):

    import memory_plan

    segment = segments(flow)[index]
    made_here = {r for s in segment for r in memory_plan.definitions(s)}
    live = live_after(flow, index) & (memory_plan.free_refs(segment, set()) | made_here)
    part = {
        "inputs": {
            name: {"info": t["info"]} for name, t in types.items() if "info" in t
        },
        "steps": copy.deepcopy(segment),
        "results": {ref: ref for ref in sorted(live)},
        "result": None,
    }
    return memory_plan.prepare_flow(f, part, report=report)
