import re

from ..table import table
from . import adjust, check, section_checks

def _section_of(flow):
    """{ref: (section id, its order)} of the steps the sections name, and the sections."""
    sections = [s for s in flow.get("sections") or [] if isinstance(s, dict)]
    out = {}
    for order, section in enumerate(sections):
        for ref in section.get("steps") or []:
            out.setdefault(ref, (str(section.get("id")), order))
    listed = [
        {
            "id": str(s.get("id")),
            "name": s.get("name") or "",
            "does": s.get("does") or "",
            "rules": s.get("rules") or [],
            "order": order,
        }

        | (
            {
                "takes": s.get("takes") or [],
                "gives": s.get("gives") or {},
                "filled": bool(check.section_steps(flow, s)),
            }
            if check.bounded(s)
            else {}
        )

        | _checked_by(s)
        for order, s in enumerate(sections)
    ]
    return out, listed

def _checked_by(section):
    """A section's tools (each purpose word with its meaning), assumptions (with the table's
    meaning of the attribute value) and expectations."""
    out = {}
    if isinstance(section.get("uses"), list):
        meanings = section_checks.purpose_meanings()
        out["uses"] = [
            {"word": w, "meaning": meanings.get(w, "")}
            for w in section["uses"]
            if isinstance(w, str)
        ]
    if isinstance(section.get("assumes"), list):
        out["assumes"] = [
            a | {"meaning": section_checks.ASSUMPTIONS.get(a.get("is"), ("",))[0]}
            for a in section["assumes"]
            if isinstance(a, dict)
        ]
    if isinstance(section.get("expects"), list):
        out["expects"] = [
            e | {"meaning": section_checks.MEASURES.get(e.get("measure"), ("",))[0]}
            for e in section["expects"]
            if isinstance(e, dict)
        ]
    return out

def _says(flow):
    """{ref: words} of the values the sections give: what is passed between them, said on
    the lines that carry it (its does, else its kind)."""
    out = {}
    for section in flow.get("sections") or []:
        if check.bounded(section):
            for ref, spec in (section.get("gives") or {}).items():
                if isinstance(spec, dict):
                    out[ref] = spec.get("does") or spec.get("info") or ref
    return out

def _short(value):
    text = repr(value)
    return text if len(text) <= 60 else text[:57] + "..."

def _implementation(role, call):
    """Use the registry, not a function name or an import inside user code."""
    if role == "code":
        return "custom"
    if role == "call":
        return (table.facts().calls.get(call) or {}).get("kind")
    return None

def _table_does(call):
    """What the table says a call does, in Japanese (every call of the table has it); "" for a
    call the table does not have."""
    found = table.facts().calls.get(call)
    return (found or {}).get("does") or ""

def _free_args(call):
    """The names of a call's free arguments in the table (what a person tunes: thresh, ...,
    not a code like dtype or lineType) and their meanings; {} for a call the table does not have."""
    found = table.facts().calls.get(call)
    return {
        a["name"]: a.get("meaning") or ""
        for a in (found or {}).get("free_args") or []
        if a.get("name")
    }

def flow_graph(flow, pictures=None):

    pictures = pictures or {}
    owner, sections = _section_of(flow)
    says = _says(flow)
    nodes, edges, producer = {}, {}, {}

    empty = [
        (order, s)
        for order, s in enumerate(flow.get("sections") or [])
        if check.bounded(s) and not check.section_steps(flow, s)
    ]
    for _, section in empty:
        for ref in section.get("gives") or {}:
            producer[ref] = f"outline:{section.get('id')}"
    for name, spec in (flow.get("inputs") or {}).items():
        node = f"input:{name}"
        constant = isinstance(spec, dict) and "value" in spec
        nodes[node] = {
            "id": node,
            "kind": "input",
            "name": name,
            "files": [
                {"name": _short(spec["value"]) if constant else name, "file": None}
            ],
            "constant": constant,
        }
        producer[name] = node

    def walk(steps, block=None, top=None):
        for step in steps:
            if not isinstance(step, dict):
                continue
            refs = check.step_refs(step)
            here = top if top is not None else (refs[0] if refs else None)
            if "for_each" in step or "if_missing" in step:
                inner = step.get("steps") or []
                label = (
                    f"for_each {step.get('for_each')}"
                    if "for_each" in step
                    else f"if_missing {step.get('if_missing')}"
                )
                walk(inner, label, here)
                if "collect" in step and step.get("yield") in producer:
                    producer[step["collect"]] = producer[step["yield"]]
                if "result" in step and step.get("result") in producer:
                    producer.setdefault(step["result"], producer[step["result"]])
                continue
            if "copy" in step:
                if step.get("copy") in producer:
                    producer[step["output"]] = producer[step["copy"]]
                continue
            if not refs:
                continue
            node = refs[0]
            section, order = owner.get(here, owner.get(node, ("", -1)))
            if check.is_declare(step):
                role, call, ports = "declare", "declare", {"value": step.get("declare")}
            elif check.is_code(step):
                role, call, ports = "code", step["code"], step.get("inputs") or {}
            else:
                role, call, ports = (
                    "call",
                    step.get("call", ""),
                    step.get("inputs") or {},
                )
            function, _, form = (
                call.partition("/") if role == "call" else (call, "", "")
            )
            if role == "code":
                function = call.split(":")[0].rsplit("/", 1)[-1].removesuffix(".py")
            parameters = _free_args(call) if role == "call" else {}
            nodes[node] = {
                "id": node,
                "kind": "step",
                "role": role,
                "implementation": _implementation(role, call),
                "call": call,
                "function": function,
                "form": form,
                "part": section,
                "order": order,
                "args": step.get("args") or {},
                "ports": list(ports),
                "outputs": [{"name": ref, "file": pictures.get(ref)} for ref in refs],
                "does": step.get("does") or "",
                "table_does": _table_does(call) if role == "call" else "",
                "free_args": list(parameters),
                "arg_meanings": parameters,
                "block": block,
            }
            if role == "declare":
                nodes[node]["as"] = step.get("as") or {}
            for port, ref in ports.items():
                source = producer.get(ref) if isinstance(ref, str) else None
                if source:
                    key = f"{source}>{node}:{port}"
                    edges[key] = {
                        "id": key,
                        "source": source,
                        "target": node,
                        "port": port,
                        "label": ref,
                    } | ({"says": says[ref]} if ref in says else {})
            for ref in refs:
                producer[ref] = node

    walk(flow.get("steps") or [])
    for target in adjust.constants(flow).values():
        for ref in dict.fromkeys(x["step"] for x in target["uses"]):
            if ref in nodes:
                nodes[ref].setdefault("fixed_inputs", []).append(target)
    for order, section in empty:
        node = f"outline:{section.get('id')}"
        takes = [t for t in section.get("takes") or [] if isinstance(t, str)]
        nodes[node] = {
            "id": node,
            "kind": "step",
            "role": "outline",
            "call": "",
            "function": section.get("name") or "",
            "form": "",
            "part": str(section.get("id")),
            "order": order,
            "args": {},
            "ports": ["in"],
            "outputs": [
                {"name": ref, "file": None} for ref in section.get("gives") or {}
            ],
            "does": section.get("does") or "",
            "table_does": "",
            "block": None,
        }
        for ref in takes:
            if ref in producer:
                key = f"{producer[ref]}>{node}:{ref}"
                edges[key] = {
                    "id": key,
                    "source": producer[ref],
                    "target": node,
                    "port": "in",
                    "label": ref,
                } | ({"says": says[ref]} if ref in says else {})
    results = flow.get("results") or (
        {"result": flow["result"]} if isinstance(flow.get("result"), str) else {}
    )
    for name, ref in results.items():
        node = f"result:{name}"
        nodes[node] = {
            "id": node,
            "kind": "result",
            "name": name,
            "files": [{"name": name, "file": pictures.get(ref)}],
        }
        if ref in producer:
            key = f"{producer[ref]}>{node}:{name}"
            edges[key] = {
                "id": key,
                "source": producer[ref],
                "target": node,
                "port": name,
                "label": ref,
            } | ({"says": says[ref]} if ref in says else {})
    return {
        "nodes": list(nodes.values()),
        "edges": list(edges.values()),
        "sections": sections,
    }

AT = re.compile(r"^steps\[(\d+)\]((?:\.steps\[\d+\])*)")
SECTION_AT = re.compile(r"^sections\[(\d+)\]")

def _section_node(flow, k, text):

    sections = [s for s in flow.get("sections") or [] if isinstance(s, dict)]
    if k >= len(sections):
        return None
    steps = check.section_steps(flow, sections[k])
    node_of = {
        ref: check.step_refs(step)[0] for step in steps for ref in check.step_refs(step)
    }
    named = re.search(r"\):\s*(@\w+)", text)
    if named and named[1] in node_of:
        return node_of[named[1]]
    if steps:
        return check.step_refs(steps[0])[0]
    return f"outline:{sections[k].get('id')}" if check.bounded(sections[k]) else None

def _node_at(flow, text):
    """The node a problem's place names (steps[3], steps[5].steps[2], results.x,
    sections[2]), or None."""
    section = SECTION_AT.match(text)
    if section:
        return _section_node(flow, int(section[1]), text)
    match = AT.match(text)
    if match:
        path = [int(match[1]), *map(int, re.findall(r"\[(\d+)\]", match[2]))]
        steps, step = flow.get("steps") or [], None
        for index in path:
            if not isinstance(steps, list) or index >= len(steps):
                return None
            step = steps[index]
            steps = step.get("steps") if isinstance(step, dict) else None
        refs = check.step_refs(step) if isinstance(step, dict) else []
        return refs[0] if refs else None
    if text.startswith("results."):
        return f"result:{text.split(':')[0].split('.')[1]}"
    return None

def problems(flow, found):

    out = []
    by_call = {}

    def calls(steps):
        for step in steps or []:
            if isinstance(step, dict):
                if "call" in step and check.step_refs(step):
                    by_call.setdefault(step["call"], []).append(
                        check.step_refs(step)[0]
                    )
                calls(step.get("steps"))

    calls(flow.get("steps"))
    for text in found.get("problems") or []:
        node = _node_at(flow, text)
        if node is None:

            named = by_call.get(text.split(":", 1)[0].strip(), [])
            node = named[0] if len(named) == 1 else None
        out.append({"node": node, "level": "red", "text": text})
    for item in found.get("warnings") or []:
        refs = item.get("refs") if isinstance(item, dict) else None
        if isinstance(item, dict):
            reason = item.get("reason") or item.get("message")
            text = f"{item.get('kind')}: {reason}" if reason else str(item.get("kind"))
        else:
            text = str(item)
        detail = (
            {k: v for k, v in item.items() if k not in ("refs",)}
            if isinstance(item, dict)
            else {}
        )
        out.append(
            {
                "node": refs[0] if refs else None,
                "level": "yellow",
                "text": str(text),
                "detail": detail,
            }
        )
    for text in found.get("sections") or []:
        out.append({"node": None, "level": "yellow", "text": text})
    return out
