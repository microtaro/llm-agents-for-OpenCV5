"""The executable changes and their owning logic, derived from two immutable programs.

Descriptions, contracts and execution can change independently. A changed
description in a different section is no evidence about the edited operation.
"""

import ast
import re

from . import adjust, changes, check

def _modules(files, entry):
    """The Python entry file and its statically imported local helpers.
    Do not run code to inspect it. Dynamic reads cannot be proven here.
    """
    result = {}
    todo = [entry]
    while todo:
        path = todo.pop()
        if path in result or path not in files:
            continue
        try:
            tree = ast.parse(files[path])
            result[path] = ast.dump(tree)
        except (SyntaxError, ValueError, TypeError):
            result[path] = files[path]
            continue
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                modules = [n.name for n in node.names]
            elif isinstance(node, ast.ImportFrom):
                base = path.split("/")[: -node.level] if node.level else []
                if node.module:
                    base.append(node.module)
                modules = [".".join([*base, n.name]) for n in node.names]
            else:
                continue
            for module in modules:
                components = module.split(".")
                for i in range(1, len(components) + 1):
                    part = "/".join(components[:i])
                    todo.extend([part + ".py", part + "/__init__.py"])
    return result

def _value(spec):
    if not isinstance(spec, dict):
        return spec
    return {k: v for k, v in spec.items() if k not in ("does", "description")}

def program(flow):
    """What will run. Ignore descriptions (including output documentation),
    unreferenced files without a supplement and comments in Python sources."""
    paths = set()

    def executable(step):
        if step.get("code"):
            paths.add(step["code"].rsplit(":", 1)[0])
        result = {
            k: v
            for k, v in step.items()
            if k not in ("does", "note", "reason", "why", "steps")
        }
        if "steps" in step:
            result["steps"] = [executable(item) for item in step["steps"]]
        if isinstance(step.get("outputs"), dict):
            result["outputs"] = {
                ref: _value(spec) for ref, spec in step["outputs"].items()
            }
        if isinstance(result.get("as"), dict):
            result["as"] = _value(result["as"])
        return result

    steps = [executable(s) for s in flow.get("steps", [])]
    files = flow.get("files") or {}
    results = flow.get("results") or (
        {"result": flow["result"]} if flow.get("result") else {}
    )
    return {
        "inputs": {k: _value(v) for k, v in (flow.get("inputs") or {}).items()},
        "results": results,
        "steps": steps,
        "files": {path: _modules(files, path) for path in paths},
    }

def bodies(program):
    """Executable content owned by each graph node. A Python implementation
    can change even if call, argument and input names are all identical."""

    bodies = {f"input:{k}": v for k, v in (program.get("inputs") or {}).items()}
    results = program.get("results") or {}
    if not results and isinstance(program.get("result"), str):
        results = {"result": program["result"]}
    bodies.update({f"result:{k}": v for k, v in results.items()})
    for refs, (_, step) in changes._steps(program.get("steps")).items():
        body = {k: v for k, v in step.items() if k != "steps"}
        if path := step.get("code"):
            body["implementation"] = program["files"].get(path.rsplit(":", 1)[0])
        if refs:
            bodies[refs[0]] = body
    return bodies

def changed_nodes(left, right):
    return {k for k in left.keys() | right.keys() if left.get(k) != right.get(k)}

def number_mentions(flow, moved, conditions):
    """Numbers occurring verbatim in a declared rule or linked condition.
    This signals a possible dependency, not proof the two mean the same.
    """
    out = []
    for m in moved:
        value = m.get("was")
        if not isinstance(value, (float, int)) or value == m["value"]:
            continue
        token = re.escape(str(int(value)) if int(value) == value else str(value))
        pattern = re.compile(r"(?<![\d.@])" + token + r"(?:\.0+)?(?!\d|\.\d)")
        for part in flow.get("sections") or []:
            if not any(
                m["at"] in check.within(st) for st in check.section_steps(flow, part)
            ):
                continue
            plan = [
                c["words"] for c in conditions if c["id"] in (part.get("keeps") or [])
            ]
            logic = [part.get("does", ""), *(part.get("rules") or [])]
            for kind, words in (("plan", plan), ("logic", logic)):
                match = next(
                    (s for s in words if isinstance(s, str) and pattern.search(s)), None
                )
                if match:
                    out.append(
                        {"at": m["at"], "arg": m["arg"], "kind": kind, "text": match}
                    )
                    break
    return out

def _explanation(part):
    """Follow words, without mistaking a ref rename for a rewrite."""
    return (
        part.get("does") or "",
        tuple(part.get("rules") or ()),
        sorted(
            v["does"]
            for v in (part.get("gives") or {}).values()
            if isinstance(v, dict) and v.get("does")
        ),
    )

def _owners(flow, changed):
    touched = set()
    refs = set(changed)
    for name, ref in (flow.get("results") or {"result": flow.get("result")}).items():
        if f"result:{name}" in changed and isinstance(ref, str):
            refs.add(ref)
    inputs = {name for name in flow.get("inputs") or {} if f"input:{name}" in changed}
    for part in flow.get("sections") or []:
        for step in check.section_steps(flow, part):
            if refs.intersection(check.within(step)) or any(
                isinstance(ref, str) and ref in inputs
                for _, st in changes._steps([step]).values()
                for ref in [
                    *(st.get("inputs") or {}).values(),
                    st.get("declare"),
                    st.get("copy"),
                    st.get("for_each"),
                    st.get("if_missing"),
                ]
            ):
                touched.add(part["id"])
                break
    return touched

def _fixed_values(left, right):
    """A port on the same operation can now read a renamed constant.
    Only use actual edges. Similar names and positions do not pair inputs.
    """
    for ref, prev in left.items():
        if ref not in right or not ref.startswith("@"):
            continue
        later = right[ref]
        if not (prev.get("call") or prev.get("code")) or any(
            prev.get(k) != later.get(k) for k in ("call", "code")
        ):
            continue
        for port, was in (prev.get("inputs") or {}).items():
            now = (later.get("inputs") or {}).get(port)
            a, b = left.get(f"input:{was}"), right.get(f"input:{now}")
            if (
                not isinstance(a, dict)
                or not isinstance(b, dict)
                or "value" not in a
                or "value" not in b
                or a["value"] == b["value"]
            ):
                continue
            values = [a["value"], b["value"]]
            if not (adjust.constant(was, a) and adjust.constant(now, b)):
                continue
            yield {
                "at": ref,
                "port": port,
                "old_name": was,
                "name": now,
                "before": values[0],
                "after": values[1],
            }

def _moved_numbers(left, right):
    """Only comparable arguments on the same operation, never just an equal ref."""
    for ref, prev in left.items():
        if ref not in right or not ref.startswith("@"):
            continue
        later = right[ref]
        if not prev.get("call") or prev["call"] != later.get("call"):
            continue
        old, new = prev.get("args") or {}, later.get("args") or {}
        for k, v in old.items():
            if (
                type(v) in (float, int)
                and type(new.get(k)) in (float, int)
                and new[k] != v
            ):
                yield {"at": ref, "arg": k, "was": v, "value": new[k]}

def assessment(before, after, previous, current, conditions=()):
    """Section ownership, human description and comparable prior numbers.

    Affected sections are the union of the owners on both sides (e.g. when
    moving a function). Wording is not a proof of algorithmic correctness.
    """
    left, right = bodies(previous), bodies(current)
    touched = changed_nodes(left, right)
    owners = _owners(before, touched) | _owners(after, touched)
    past, present = (
        {p["id"]: p for p in flow.get("sections") or []} for flow in (before, after)
    )
    parts = []
    for key in dict.fromkeys([*present, *past]):
        if key not in owners:
            continue
        a, b = past.get(key), present.get(key)
        status = (
            "added"
            if not a
            else "removed"
            if not b
            else "updated"
            if _explanation(a) != _explanation(b)
            else "unchanged"
        )
        parts.append(
            {"id": key, "name": (b or a).get("name") or key, "description": status}
        )
    moved = list(_moved_numbers(left, right))
    previous_values = {(m["at"], m["arg"]): m for m in moved}
    mentions = [
        previous_values[(m["at"], m["arg"])] | m
        for m in number_mentions(after, moved, conditions)
    ]
    return {
        "fixed": list(_fixed_values(left, right)),
        "executable": previous != current,
        "sections": parts,
        "mentions": mentions,
    }
