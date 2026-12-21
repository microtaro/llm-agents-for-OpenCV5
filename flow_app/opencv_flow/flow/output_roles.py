"""Which saved values divide a flow into parts a person can inspect?

Only the saved flow and its own plan are inputs. A port may be both a
deliverable and an input to the next part. Result names are identifiers,
never keywords. In particular result_only is a type restriction, not a role.
"""

from collections import defaultdict

from ..table import table
from . import check, section_checks, to_results

def _scalar(spec):
    info = spec.get("info")
    facts = table.facts()

    return (
        "numeric_scalar" in facts.ancestors.get(info, ())
        or info == "boolean_scalar"
        or (facts.info.get(info) or {}).get("form")
        in ("int", "float", "bool", "Python int", "Python float")
    )

def _draws(step, output):

    return step.get("call") == "LineSegmentDetector.drawSegments/default" or (
        isinstance(output, str)
        and "draw_shapes" in section_checks.output_purposes(output)
    )

def _ports(flow):
    """Use actual reads, not every value listed in a section's takes. Only an
    as-yet empty outline has no more specific wiring than its declarations."""
    owners, specs, inputs, drawing, flags = {}, {}, {}, set(), set()
    for order, s in enumerate(flow.get("sections") or []):
        if not isinstance(s, dict):
            continue
        for ref in s.get("steps") or []:
            owners[ref] = order
        for ref, spec in (s.get("gives") or {}).items():
            owners[ref] = order
            if isinstance(spec, dict):
                specs[ref] = spec
            if not s.get("steps"):
                inputs[ref] = set(s.get("takes") or [])
        for e in s.get("expects") or []:
            if (
                isinstance(e, dict)
                and e.get("measure") == "value"
                and e.get("min") == 0
                and e.get("max") == 1
            ):
                flags.add(e.get("on"))
    for step in flow.get("steps") or []:
        if not isinstance(step, dict):
            continue
        refs = check.step_refs(step)
        reads = check.step_inputs(step)
        owner = next((owners[r] for r in refs if r in owners), None)
        for ref in refs:
            inputs[ref] = reads
            if owner is not None:
                owners[ref] = owner
            spec = (step.get("outputs") or {}).get(ref)
            if isinstance(spec, dict):
                specs.setdefault(ref, {"info": spec.get("info")})
            elif isinstance(spec, str):
                port = table.facts().output_by_id.get(spec)
                if port:
                    specs.setdefault(ref, {"info": port["info_id"]})
            if _draws(step, spec):
                drawing.add(ref)
    return owners, specs, inputs, drawing, flags

def describe(flow, plan):
    """One ordered set of roles for the graph and the report, even for old writes.
    A role names an output. It never assigns shared work to one output.
    Never turn an inferred role into an acceptance criterion or assessment.
    """
    results = flow.get("results") or (
        {"result": flow["result"]} if flow.get("result") else {}
    )
    if not results:
        return []
    owners, specs, inputs, drawing, flags = _ports(flow)
    goals = {g["name"] for g in (plan or {}).get("output_goals") or []}
    labels = {d["name"] for d in (plan or {}).get("label_definitions") or []}
    targets = {
        name
        for name in results
        if name in goals or to_results.result_of(name)[0] in labels
    }
    consumers = defaultdict(set)
    for dest, refs in inputs.items():
        for ref in refs:
            if ref in owners and owners[ref] != owners.get(dest):
                consumers[ref].add(owners.get(dest))

    def upstream(start):
        seen, pending, crossing = set(), [start], set()
        while pending:
            at = pending.pop()
            if at in seen:
                continue
            seen.add(at)
            for ref in inputs.get(at, ()):
                if ref in owners and owners[ref] != owners.get(at):
                    crossing.add(ref)
                pending.append(ref)
        return seen, crossing

    scalars = {r for r in results.values() if _scalar(specs.get(r, {}))}
    roles = {}
    for name, ref in results.items():
        spec = specs.get(ref, {})
        info = spec.get("info")
        if name in targets:
            roles[name] = "final"
        elif spec.get("role") in check.OUTPUT_ROLES:
            roles[name] = spec["role"]
        elif not consumers[ref] and (
            ref in drawing or "drawn_image" in table.facts().ancestors.get(info, ())
        ):
            roles[name] = "display"
        elif consumers[ref] and (
            info == "boolean_scalar"
            or (ref in scalars and ref in flags and len(consumers[ref]) > 1)
        ):
            roles[name] = "condition"

    dependencies = {ref: upstream(ref) for ref in results.values()}

    if "final" not in roles.values():
        candidates = {
            n: r for n, r in results.items() if n not in roles and r in inputs
        }
        earlier = set()
        for ref in candidates.values():
            earlier.update(dependencies[ref][0] - {ref})
        ends = {n: r for n, r in candidates.items() if r not in earlier}

        display_inputs = {
            src
            for n, r in results.items()
            if roles.get(n) == "display"
            for src in dependencies[r][0]
            if src != r
        }
        independent = {n: r for n, r in ends.items() if r not in display_inputs}
        ends = independent or ends
        substantial = {owners.get(r) for r in ends.values() if r not in scalars}
        for name, ref in ends.items():
            if owners.get(ref) in substantial and ref in scalars:
                continue
            roles[name] = "final"

    live = {
        ref
        for name, end in results.items()
        if roles.get(name) == "final"
        for ref in dependencies[end][1]
    }

    data_ports = live.intersection(dependencies) - scalars
    shared = {
        r
        for r in scalars & live
        if len(consumers[r]) > 1
        and any(
            r in dependencies[other][0] and consumers[r] & consumers[other]
            for other in data_ports
        )
    }
    for name, ref in results.items():
        if name not in roles:
            if ref in shared:
                roles[name] = "support"
            elif ref in live:
                roles[name] = "intermediate"
            elif ref in scalars:
                roles[name] = "check"
            else:
                roles[name] = "support"

    order = {ref: i for i, ref in enumerate(inputs)}

    def position(item):
        name, ref = item
        return (owners.get(ref, len(owners)), order.get(ref, len(order)), name)

    return [
        {"name": name, "ref": ref, "role": roles[name]}
        for name, ref in sorted(results.items(), key=position)
    ]
