from . import check

STEP_KEYS = (
    "call",
    "args",
    "inputs",
    "outputs",
    "code",
    "does",
    "declare",
    "as",
    "steps",
)

def _steps(steps, at=(), out=None):
    """{refs: (where, step)} of every step, the blocks' steps too."""
    out = {} if out is None else out
    for index, step in enumerate(steps or []):
        if not isinstance(step, dict):
            continue
        refs = tuple(check.step_refs(step))
        out[refs or (f"#{'.'.join(map(str, (*at, index)))}",)] = ((*at, index), step)
        if isinstance(step.get("steps"), list):
            _steps(step["steps"], (*at, index), out)
    return out

def _differs(old, new):
    keys = [k for k in STEP_KEYS if k != "steps" and old.get(k) != new.get(k)]
    if "steps" in old or "steps" in new:

        own = {k: v for k, v in old.items() if k != "steps"}
        mine = {k: v for k, v in new.items() if k != "steps"}
        if own != mine and not keys:
            keys = ["block"]
    return keys

def changes(before, after):
    """What after changed from before (None: a flow begun): steps added, removed and changed
    (and in what), and the flow's own parts (inputs, results, sections, files) that changed."""
    if not isinstance(after, dict):
        return {}
    if not isinstance(before, dict):
        return {"begun": True, "steps": len(_steps(after.get("steps")))}
    old, new = _steps(before.get("steps")), _steps(after.get("steps"))
    out = {}
    added = [list(refs) for refs in new if refs not in old]
    removed = [list(refs) for refs in old if refs not in new]
    changed = []
    for refs in new:
        if refs in old:
            keys = _differs(old[refs][1], new[refs][1])
            if keys:
                entry = {"refs": list(refs), "what": keys}
                if "call" in keys:
                    entry["call"] = [old[refs][1].get("call"), new[refs][1].get("call")]
                if "args" in keys:
                    entry["args"] = [old[refs][1].get("args"), new[refs][1].get("args")]
                changed.append(entry)
    if added:
        out["added"] = added
    if removed:
        out["removed"] = removed
    if changed:
        out["changed"] = changed
    order = [r for r in new if r in old]
    if [r for r in old if r in new] != order:
        out["moved"] = True
    for key in ("inputs", "results", "result", "sections"):
        if before.get(key) != after.get(key):
            out.setdefault("flow", []).append(key)
    files_before, files_after = before.get("files") or {}, after.get("files") or {}
    files = sorted(
        p
        for p in set(files_before) | set(files_after)
        if files_before.get(p) != files_after.get(p)
    )
    if files:
        out["files"] = files
    return out
