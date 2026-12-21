"""Insert copies and find independent steps using the table's memory contracts."""

from collections import Counter, defaultdict
from itertools import count

def written_ports(call, step):
    return {
        port
        for port in step["inputs"]
        if call["ports"].get(port, [{}])[0].get("direction") == "inout"
    }

def result_refs(flow):
    return {flow["result"], *flow.get("results", {}).values()}

def can_share(mode, step):
    if isinstance(mode, dict):
        return not isinstance(step.get("args", {}).get(mode["argument"]), list)
    return mode != "never"

def references(step):
    """Return the references a step reads from its enclosing scope."""
    if "call" in step:
        return set(step["inputs"].values())
    if "copy" in step:
        return {step["copy"]}
    if "if_missing" in step:
        return free_refs(step["steps"], {step["result"]}) | {step["if_missing"]}
    return (loop_refs(step) - {step["item"]}) | {step["for_each"]}

def loop_refs(step):
    return free_refs(step["steps"], {step["yield"]})

def definitions(step):
    if "call" in step:
        return step["outputs"].keys()
    if "copy" in step:
        return {step["output"]}
    if "for_each" in step:
        return {step["collect"]}
    return set()

def free_refs(steps, live):
    for step in reversed(steps):
        live = (live - definitions(step)) | references(step)
    return live

def replan_protection(facts, flow):
    """Opt in to reconsidering the protection copies used by old planners."""

    def block(steps, terminal):
        uses = Counter(terminal)
        for step in steps:
            uses.update(references(step))
        pending = {}
        for step in steps:
            if "copy" in step:
                pending[step["output"]] = step
                continue
            if "call" in step:
                call = facts.calls[step["call"]]
                inputs = dict(step["inputs"])
                same_call = Counter(inputs.values())
                for port in written_ports(call, step):
                    ref = inputs[port]
                    if ref in pending and uses[ref] == same_call[ref] == 1:
                        inputs[port] = pending.pop(ref)["copy"]
                yield from pending.values()
                pending.clear()
                yield {k: v for k, v in step.items() if k != "copy_inputs"} | {
                    "inputs": inputs
                }
                continue
            yield from pending.values()
            pending.clear()
            child_end = (
                {step["result"]}
                if "if_missing" in step
                else {step["yield"]}
                | (loop_refs(step) - {step["item"]})
                | {step["for_each"]}
            )
            yield step | {"steps": list(block(step["steps"], terminal | child_end))}
        yield from pending.values()

    return flow | {"steps": list(block(flow["steps"], result_refs(flow)))}

def prepare_flow(facts, flow, *, external_aliases=(), report=None):
    """Resolve write protection after the full flow, including its results, is known."""
    serial = count()
    roots = {name: {next(serial)} for name in flow["inputs"]}
    policies = {
        name: facts.info.get(spec["info"], {}).get("copy_policy")
        for name, spec in flow["inputs"].items()
    }
    for left, right in external_aliases:
        token = next(serial)
        roots[left].add(token)
        roots[right].add(token)

    def memory(scope, names):
        return set().union(*(scope.get(name, ()) for name in names))

    def block(steps, scope, policy, live, prefix=()):
        following = []
        for step in reversed(steps):
            live = live - definitions(step)
            following.append(live)
            live = live | references(step)

        prepared = []

        producers = {}
        last_writer, last_reader = {}, {}
        layers = defaultdict(list)

        def record(step, reads, writes, *, control=False):
            if report is not None:
                if control:
                    flush_layers()
                    producers.clear()
                    last_writer.clear()
                    last_reader.clear()
                else:
                    dependencies = (
                        *(producers.get(ref, -1) for ref in references(step)),
                        *(last_writer.get(token, -1) for token in reads | writes),
                        *(last_reader.get(token, -1) for token in writes),
                    )
                    layer = 1 + max(dependencies, default=-1)
                    layers[layer].append([*prefix, len(prepared)])
                    for ref in definitions(step):
                        producers[ref] = layer
                    for token in reads:
                        last_reader[token] = max(layer, last_reader.get(token, -1))
                    for token in writes:
                        last_writer[token] = layer
            prepared.append(step)

        def flush_layers():
            if report is not None:
                report["parallel_groups"].extend(
                    paths for _, paths in sorted(layers.items()) if len(paths) > 1
                )
                layers.clear()

        def copy(source, output, reason=None):
            step = {"copy": source, "output": output}
            if reason:
                step["reason"] = reason
            target_policy = policy.get(source)
            if target_policy == "share" and reason == "live_alias":
                raise ValueError(
                    f"{source}: 共有するオブジェクトの書き換えを隔離できない"
                )
            if target_policy is not None:
                step["policy"] = target_policy
            scope[output] = (
                set(scope.get(source, ()))
                if target_policy == "share"
                else {next(serial)}
            )
            policy[output] = target_policy
            record(step, scope.get(source, set()), set())
            if report is not None:
                if target_policy == "recreate":
                    report["memory_warnings"].append(
                        {"kind": "state_recreated", "value": source, "output": output}
                    )
                report["copies"].append({"path": [*prefix, len(prepared) - 1], **step})
                report["copy_count"] += 1

        for step, later in zip(steps, reversed(following), strict=True):
            if "copy" in step:
                copy(step["copy"], step["output"], step.get("reason"))
                continue
            if "call" not in step:
                local, local_policy = dict(scope), dict(policy)
                if "if_missing" in step:
                    terminal = {step["result"]}
                else:
                    local[step["item"]] = set(scope.get(step["for_each"], ()))
                    terminal = (
                        later
                        | {step["yield"], step["for_each"]}
                        | (loop_refs(step) - {step["item"]})
                    )
                child = block(
                    step["steps"],
                    local,
                    local_policy,
                    terminal,
                    (*prefix, len(prepared)),
                )
                if "for_each" in step:
                    scope[step["collect"]] = {next(serial)} | local.get(
                        step["yield"], set()
                    )
                record(step | {"steps": child}, set(), set(), control=True)
                continue

            call = facts.calls[step["call"]]
            settings = call["execution"] or {}
            writeback = set(settings.get("writeback", ()))
            writers = written_ports(call, step)
            inputs = dict(step["inputs"])
            legacy = set(step.get("copy_inputs", ()))
            if legacy - writers or legacy & writeback:
                raise ValueError(f"{call['id']}: copy_inputs に指定できないポート")
            future = memory(scope, later)
            for port, source in step["inputs"].items():
                if port not in writers - writeback:
                    continue
                other = memory(
                    scope, (ref for name, ref in inputs.items() if name != port)
                )
                if port in legacy or scope.get(source, set()) & (future | other):
                    output = f"@copy{next(serial)}"
                    while output in scope or output in reserved:
                        output = f"@copy{next(serial)}"
                    copy(source, output, "explicit" if port in legacy else "live_alias")
                    inputs[port] = output

            reads = memory(scope, inputs.values())
            writes = memory(
                scope,
                (
                    inputs[p]
                    for p in writers
                    | (set(settings.get("scratch", ())) & inputs.keys())
                ),
            )
            raw = {}
            for name, output in step["outputs"].items():
                row = facts.output_by_id[output]
                contract = row.get("memory_sharing")
                links = (
                    {p: "conditional" for p in inputs} if contract is None else contract
                )
                aliases = memory(
                    scope,
                    (
                        inputs[p]
                        for p, mode in links.items()
                        if p in inputs and can_share(mode, step)
                    ),
                )

                for port in row["port"].split(","):
                    port = port.strip()
                    if port not in raw:
                        raw[port] = next(serial)
                    aliases.add(raw[port])
                scope[name] = aliases
                policy[name] = facts.info[row["info_id"]].get("copy_policy")
            new = {k: v for k, v in step.items() if k != "copy_inputs"} | {
                "inputs": inputs
            }
            record(new, reads, writes)
        flush_layers()
        return prepared

    def all_names(steps):
        for step in steps:
            yield from definitions(step)
            if "item" in step:
                yield step["item"]
            yield from all_names(step.get("steps", ()))

    reserved = set(all_names(flow["steps"])) | flow["inputs"].keys()
    if report is not None:
        report.update(copy_count=0, copies=[], memory_warnings=[], parallel_groups=[])
    return flow | {"steps": block(flow["steps"], roots, policies, result_refs(flow))}
