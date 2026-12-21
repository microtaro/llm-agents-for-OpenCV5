"""Resolve a box drawn on a flow to stable parts of its saved program.

The browser knows screen coordinates. Only the server's copy of the
specified write/version supplies operations, section rules and port values.
"""

from agent_app.errors import not_found

from . import graph, implementation

def describe(flow, targets):
    drawing = graph.flow_graph(flow)
    nodes = {n["id"]: n for n in drawing["nodes"]}
    sections = {f"section:{s['id']}": s for s in flow.get("sections") or []}
    edges = {f"edge:{e['id']}": e for e in drawing["edges"]}
    result = []
    selected = set()
    for tid in dict.fromkeys(targets):
        if tid in sections:
            part = sections[tid]
            members = [n for n in nodes.values() if n.get("part") == str(part["id"])]
            selected.update(n["id"] for n in members)
            result.append(
                {
                    "key": tid,
                    "kind": "section",
                    "name": part.get("name") or str(part["id"]),
                    "section": str(part["id"]),
                    "purpose": part.get("does"),
                    "takes": part.get("takes"),
                    "gives": list(part.get("gives") or {}),
                    "steps": part.get("steps") or [],
                    "keeps": part.get("keeps") or [],
                }
            )
        elif tid in nodes:
            node = nodes[tid]
            selected.add(tid)
            result.append(
                {
                    "key": tid,
                    "kind": node["kind"],
                    "name": node.get("name")
                    or f"{tid} {node.get('function', '')}".strip(),
                    **{
                        k: node[k]
                        for k in ("part", "call", "args", "does", "block", "constant")
                        if k in node
                    },
                    "outputs": [o["name"] for o in node.get("outputs", [])],
                }
            )
        elif tid in edges:
            e = edges[tid]
            result.append(
                {
                    "key": tid,
                    "kind": "edge",
                    "name": f"{e['label']} → {e['target']}.{e['port']}",
                    **{k: e[k] for k in ("source", "target", "label", "port")},
                }
            )
        else:
            raise not_found("Selected flow item")
    links = [
        {k: e[k] for k in ("source", "target", "port", "label")}
        for tid, e in edges.items()
        if tid in targets or e["source"] in selected or e["target"] in selected
    ]
    return {"selection": result, "connections": links}

def _walk(links, start):
    """All nodes reachable in one direction, including the start nodes."""
    found = set(start)
    queue = list(start)
    while queue:
        node = queue.pop()
        for other in links.get(node, ()):
            if other not in found:
                found.add(other)
                queue.append(other)
    return found

def impact(before, after, old_program, new_program, targets):
    """Locate executable edits relative to the selected region. This is a
    structural check, not a judgement about the intent or detection accuracy."""
    left, right = implementation.bodies(old_program), implementation.bodies(new_program)
    touched = implementation.changed_nodes(left, right)
    if not touched:
        return {"relation": "unknown"}
    direct = set()
    upstream = set()
    downstream = set()
    selected = set(targets)
    edges = []
    names = {}
    for flow in (before, after):
        diagram = graph.flow_graph(flow)
        prior = {}
        following = {}
        inside = set()
        sources = set()
        sinks = set()
        ids = set()
        for node in diagram["nodes"]:
            key = node["id"]
            names[key] = node.get("function") or node.get("name") or key
            if key in selected or (
                node.get("part") and "section:" + node["part"] in selected
            ):
                inside.add(key)
        for link in diagram["edges"]:
            a, b = link["source"], link["target"]
            prior.setdefault(b, set()).add(a)
            following.setdefault(a, set()).add(b)
            edge = "edge:" + link["id"]
            if edge in selected:
                ids.add(edge)
                sources.add(a)
                sinks.add(b)
        edges.append(ids)
        direct.update(inside & touched)
        upstream.update(_walk(prior, inside | sources) & touched)
        downstream.update(_walk(following, inside | sinks) & touched)
    upstream -= direct
    downstream -= direct | upstream
    fresh = edges[0] != edges[1]

    relation = (
        "direct"
        if direct or fresh
        else "upstream"
        if upstream
        else "downstream"
        if downstream
        else "outside"
        if touched <= names.keys()
        else "unknown"
    )
    related = direct | upstream | downstream
    edits = []
    for group in (direct, upstream, downstream, touched - related):
        for key in sorted(group):
            if key not in names:
                continue
            entry = {"node": key, "name": names[key]}
            if key.startswith("@") and key in right:
                entry["ref"] = key
            inputs = [side.get(key, {}) for side in (left, right)]
            if key.startswith("@") and all(isinstance(v, dict) for v in inputs):
                a, b = (v.get("args") or {} for v in inputs)
                moved = [k for k in a.keys() & b.keys() if a[k] != b[k]]
                if len(moved) == 1:
                    arg = moved[0]
                    if all(type(v[arg]) in (int, float) for v in (a, b)):
                        entry.update(arg=arg, was=a[arg], now=b[arg])
            edits.append(entry)
    return {"relation": relation, "count": len(touched), "edits": edits[:5]}
