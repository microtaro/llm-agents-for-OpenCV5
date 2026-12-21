"""Fill typed goals with rows from the semantic table and assemble an executable flow."""

from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from functools import cache, lru_cache
from heapq import heappop, heappush
from itertools import count

from memory_plan import prepare_flow
from numeric import (
    complete,
    cv_same_depth_problem,
    implicit_narrowing,
    input_problem,
    linked_input_problem,
)
from values import (
    OriginMismatch,
    bind_input,
    concrete_identity,
    condition_results,
    declared_value,
    effect,
    from_identity,
    identity,
    input_unit,
    match_attrs,
    matches,
    numeric_effect,
    output_requested,
    rank_key,
    ranking,
    trace_origins,
    value,
    value_key,
)

@dataclass(frozen=True)
class Ref:
    name: str
    value: dict

def row_summary(facts, call, output):
    return {
        "call": call["id"],
        "python": call["python_name"],
        "kind": call["kind"],
        "api_group": call["api_group"],
        "does": call["does"],
        "fixed_args": call["fixed_args"],
        "decide": call["free_args"],
        "preconditions": call["preconditions"],
        "applicability": call["applicability"],
        "semantic_basis": call["semantic_basis"],
        "commutation": call.get("commutation"),
        "inputs": call["ports"],
        "output": output,
        "numeric_rule": output.get("numeric_rule"),
        "sources": {
            "call": facts.sources(f"call:{call['id']}"),
            "output": facts.sources(f"provides:{output['id']}"),
        },
        "relations": facts.relations.get(call["id"], []),
    }

def one_step(facts, direction, wanted, arguments=None):
    """Show rows and any already determined variables. Other ports remain prerequisites."""
    rows = []
    supplied = complete(facts, wanted)
    for call_id, outputs in facts.outputs_by_call.items():
        call = facts.calls[call_id]
        args = (
            call["fixed_args"] | arguments.get(call_id, {})
            if arguments
            else call["fixed_args"]
        )
        for p in outputs:
            options = []
            if direction == "previous" and facts.is_a(p["info_id"], wanted["info"]):
                rule = p.get("numeric_rule") or {}
                depth = p.get("when_dtype") or (
                    rule["target"] if rule.get("dtype") == "fixed" else None
                )
                if wanted.get("dtype") and depth and depth != wanted["dtype"]:
                    continue
                if (
                    wanted.get("unit") not in (None, p["unit_id"])
                    and p["unit_id"] != "inherit"
                ):
                    continue
                attrs = {
                    k: v for k, v in wanted["attrs"].items() if k in p["attributes"]
                }
                can_inherit = {a for axes in p["inherit_attrs"].values() for a in axes}
                bound = {}
                for axis, actual in attrs.items():
                    bound = match_attrs(
                        {axis: p["attributes"][axis]}, {axis: actual}, bound
                    )
                    if bound is None:
                        break
                if (
                    bound is not None
                    and wanted["attrs"].keys() <= p["attributes"].keys() | can_inherit
                ):
                    options.append({"output": p["port"], "bindings": bound})
            elif direction == "next":
                for name, specs in call["ports"].items():
                    for spec in specs:
                        if p["when_port"] == name and p["when_info"] != spec["info_id"]:
                            continue
                        if (
                            p.get("when_dtype")
                            and p["when_port"] == name
                            and supplied.get("dtype") != p["when_dtype"]
                        ):
                            continue
                        bound = bind_input(facts, spec, supplied, {}, args)
                        if bound is None:
                            continue
                        warnings = []
                        if not input_problem(
                            spec,
                            supplied,
                            args,
                            {name: supplied},
                            warnings,
                            call_id,
                        ):
                            options.append(
                                {"input": name, "bindings": bound, "warnings": warnings}
                            )
            if options:
                inputs = {
                    match["input"]: wanted for match in options if "input" in match
                }
                reason = ranking(
                    condition_results(facts, call["applicability"], inputs),
                    1,
                    warnings=[
                        w for match in options for w in match.pop("warnings", ())
                    ],
                )
                rows.append(
                    row_summary(facts, call, p)
                    | {"matches": options, "ranking": reason}
                )
    return sorted(rows, key=lambda row: rank_key(row["ranking"]))

MAX_DEPTH = 10
MAX_DEMANDS = 1024
MAX_RULES = 8192
MAX_VALUES = 2048
MAX_VALUES_PER_DEMAND = 48
MAX_RESERVED_VALUES = 8
MAX_PRODUCERS = 128
MAX_ROW_WORK = 128
MAX_GRAPH_WORK = 300_000
MAX_QUESTION_WORK = 1_400_000
MAX_FLOW_WORK = 25_000
MAX_FLOWS = 512

@dataclass(frozen=True, slots=True)
class Producer:
    call: str
    ports: tuple
    output: str

@dataclass(frozen=True, slots=True)
class Derivation:
    producer: Producer
    inputs: tuple
    value: dict

def origin_key(branch):
    if isinstance(branch, Ref):
        return branch.name
    return (
        branch.producer.output,
        tuple((name, origin_key(child)) for name, _, child in branch.inputs),
    )

def output_bindings(output, wanted):
    """Preclude rows that cannot supply a wanted unit or attribute."""
    if wanted["unit"] and output["unit_id"] not in ("inherit", wanted["unit"]):
        return None
    attrs = output["attributes"]
    inherited = {axis for axes in output["inherit_attrs"].values() for axis in axes}
    if wanted["attrs"].keys() - attrs.keys() - inherited:
        return None
    required = {axis: term for axis, term in wanted["attrs"].items() if axis in attrs}
    return match_attrs({axis: attrs[axis] for axis in required}, required, {})

def required_input(spec, output, wanted, bindings, allow_range_basis=False):
    attrs = {}
    basis = spec["dtype_contract"].get("range_basis") if allow_range_basis else None
    for axis, term in spec["attributes"].items():
        if basis and axis in basis["attributes"]:
            continue
        if not term.startswith("$") or term in bindings:
            attrs[axis] = bindings.get(term, term)
    for axis in output["inherit_attrs"].get(spec["port"], ()):
        if (
            axis in wanted["attrs"]
            and axis not in output["attributes"]
            and sum(axis in axes for axes in output["inherit_attrs"].values()) == 1
        ):
            term = wanted["attrs"][axis]
            if axis in attrs and attrs[axis] != term:
                return None
            attrs[axis] = term
    unit = input_unit(spec)
    if output["unit_id"] == "inherit" and spec["applies"] == "each" and wanted["unit"]:
        if unit is not None and unit != wanted["unit"]:
            return None
        unit = wanted["unit"]
    return value(spec["info_id"], unit, attrs)

def covers(demand, other):
    return (
        demand[1] in (None, other[1])
        and set(demand[2]) <= set(other[2])
        and demand[3] <= other[3]
    )

def required_origins(execution, port):

    paths = [
        path
        for key in ("same", "distinct")
        for pair in execution.get(key, ())
        for path in pair
    ]
    paths.extend(
        path
        for links in execution.get("origins", {}).values()
        for path in links.values()
    )
    return frozenset(
        path.split(".", 1)[1] for path in paths if path.startswith(port + ".")
    )

def reachable_requirements(facts, requirements, inputs, target_info):
    """Keep only rules whose inputs can be reached, even before checking attributes.

    The index uses info IDs and their ancestors. Ignoring units, attributes and
    types here gives a conservative lower bound on the remaining depth.
    """
    waiting = defaultdict(list)
    available = {info for actual in inputs for info in facts.ancestors[actual["info"]]}
    pending = deque(available)
    missing = set()
    remaining = []
    outputs = defaultdict(list)

    def release(index):
        output_info = requirements[index][0]["info_id"]
        for info in facts.ancestors[output_info]:
            outputs[info].append(index)
            if info not in available:
                available.add(info)
                pending.append(info)

    for i, (_, _, ports) in enumerate(requirements):
        unresolved = 0
        for j, (_, choices) in enumerate(ports):
            possible = {demand[0] for _, demand in choices}
            if possible.isdisjoint(available):
                unresolved += 1
                missing.add((i, j))
                for info in possible:
                    waiting[info].append((i, j))
        remaining.append(unresolved)
        if not unresolved:
            release(i)
    while pending:
        for port in waiting.pop(pending.popleft(), ()):
            if port in missing:
                missing.remove(port)
                i, _ = port
                remaining[i] -= 1
                if not remaining[i]:
                    release(i)

    distances = {}
    visited = {target_info}
    queue = deque([(target_info, 0)])
    while queue:
        info, distance = queue.popleft()
        for i in outputs.get(info, ()):
            if i in distances:
                continue
            distances[i] = distance
            for _, choices in requirements[i][2]:
                for _, demand in choices:
                    need = demand[0]
                    if need not in visited:
                        visited.add(need)
                        queue.append((need, distance + 1))
    return [
        (*row, distances[i]) for i, row in enumerate(requirements) if i in distances
    ]

def relevant_producers(facts, goal, values, producers):
    """Retain producer edges used by some value matching the goal."""
    pending = [i for i, actual in enumerate(values) if matches(facts, actual, goal)]
    retained = {}
    while pending:
        i = pending.pop()
        if i in retained or i not in producers:
            continue
        edges = retained[i] = producers[i]
        pending.extend(source for edge in edges for _, _, source in edge.ports)
    return retained

def cheapest_costs(sources, producers):
    """Propagate minimum tree size through the shared producer graph."""
    dependents = defaultdict(list)
    pending = []
    for result, choices in producers.items():
        for producer in choices:
            entry = [len(producer.ports), 1, result]
            if entry[0] == 0:
                heappush(pending, (1, result))
            for _, _, source in producer.ports:
                dependents[source].append(entry)
    for source in sources:
        heappush(pending, (0, source))
    costs = {}
    while pending:
        cost, key = heappop(pending)
        if key in costs:
            continue
        costs[key] = cost
        for entry in dependents.pop(key, ()):
            entry[0] -= 1
            entry[1] += cost
            if entry[0] == 0:
                heappush(pending, (entry[1], entry[2]))
    return costs

class SearchLimit(Exception):
    pass

class Planner:
    def __init__(
        self,
        facts,
        arguments,
        *,
        require_arguments=False,
        alternatives=False,
        extra_steps=1,
    ):
        self.facts = facts
        self.arguments = arguments
        self.require_arguments = require_arguments
        self.alternatives = alternatives
        self.extra_steps = extra_steps
        self.numeric_inputs = False
        self.ids = count(1)
        self.cutoff = Counter()
        self.question_work = 0
        self.flow_work = 0
        self.requirements = lru_cache(maxsize=32)(self.requirements)
        self.reachable = lru_cache(maxsize=12)(self.reachable)
        self.call_rank = {}
        self.missing_shape_args = set()
        self.params = {
            c["id"]: c["fixed_args"] | arguments.get(c["id"], {})
            for c in facts.calls.values()
        }
        for call_id, call in facts.calls.items():
            inputs = arguments.get(call_id, {})
            missing = [
                arg
                for arg in call["free_args"]
                if arg["name"] not in inputs
                and "from_value" not in arg
                and not arg.get("optional")
            ]
            if any(arg.get("determines_shape") for arg in missing):
                self.missing_shape_args.add(call_id)
            executable = call["execution"] is not None and not missing
            verified = facts.sources(f"call:{call_id}")["status"] == "根拠あり"
            self.call_rank[call_id] = (not executable, not verified, call_id)

    def cutoff_report(self):
        return {
            "cutoff": sum(self.cutoff.values()),
            "cutoff_by_reason": dict(self.cutoff),
        }

    def requirements(
        self,
        target,
        symbolic_args=False,
        ranges=False,
        allow_range_basis=False,
        provided=(),
    ):
        """Walk backwards over possible outputs and push known constraints into ports."""
        target = (*target, frozenset())
        pending = deque([(target, 0)])
        seen = defaultdict(dict, {target[0]: {target: 0}})
        size = 1
        rule_count = 0
        rows = {}
        facts = self.facts
        while pending:
            demand, distance = pending.popleft()
            info, unit, attrs, origins = demand
            if demand not in seen[info]:
                continue
            wanted = value(info, unit, dict(attrs))
            if (
                distance
                and not origins
                and any(matches(facts, from_identity(src), wanted) for src in provided)
            ):
                continue
            for output in facts.outputs_by_info.get(info, ()):
                call_id = output["call_id"]
                call = facts.calls[call_id]
                execution = call["execution"] or {}
                if origins and not origins.issubset(
                    execution.get("origins", {}).get(output["port"], {})
                ):
                    continue
                if not output_requested(output, wanted["attrs"], self.arguments):
                    continue
                if (call["execution"] or {}).get(
                    "explicit_only"
                ) and call_id not in self.arguments:
                    continue
                if not ranges and call["requires_numeric_search"]:
                    continue
                if self.require_arguments and self.call_rank[call_id][0]:
                    continue
                if call_id in self.missing_shape_args and not (
                    wanted["attrs"].keys() & output["attributes"].keys()
                ):

                    continue
                if call["execution"] is None and not self.alternatives:
                    continue
                bindings = output_bindings(output, wanted)
                if bindings is None:
                    continue
                ports = []
                for name, specs in call["ports"].items():
                    if specs[0]["is_argument"] and (
                        symbolic_args or name in self.arguments.get(call_id, {})
                    ):
                        continue
                    choices = []
                    for spec in specs:
                        if (
                            output["when_port"] == name
                            and output["when_info"] != spec["info_id"]
                        ):
                            continue
                        if required := required_input(
                            spec, output, wanted, bindings, allow_range_basis
                        ):
                            choices.append((spec, identity(required)))
                    if not choices:
                        break
                    if provided and not required_origins(execution, name):
                        direct = [
                            (spec, key)
                            for spec, key in choices
                            if any(
                                matches(facts, from_identity(src), from_identity(key))
                                for src in provided
                            )
                        ]
                        if direct:
                            choices = direct
                    ports.append((name, choices))
                else:
                    if rule_count == MAX_RULES:
                        self.cutoff["rules"] += 1
                        continue
                    rule_count += 1
                    rows.setdefault(call_id, []).append(
                        (output, demand, ports, distance)
                    )
                    for port, choices in ports:
                        required_links = required_origins(execution, port)
                        for _, spec_key in choices:
                            required = (*spec_key, required_links)
                            bucket = seen[required[0]]
                            if any(covers(other, required) for other in bucket):
                                continue
                            shadowed = {
                                other
                                for other, level in bucket.items()
                                if level == distance + 1 and covers(required, other)
                            }
                            if size == MAX_DEMANDS and not shadowed:
                                self.cutoff["demands"] += 1
                                continue
                            size += 1 - len(shadowed)
                            for other in shadowed:
                                del bucket[other]
                            bucket[required] = distance + 1
                            pending.append((required, distance + 1))
        ordered = sorted(
            (
                (distance, output, demand, ports)
                for rules in rows.values()
                for output, demand, ports, distance in rules
                if demand in seen[demand[0]]
            ),
            key=lambda row: (row[0], self.call_rank[row[1]["call_id"]], row[1]["id"]),
        )
        return [
            (output, value(info, unit, dict(attrs)), ports)
            for _, output, (info, unit, attrs, _), ports in ordered
        ]

    def combinations(
        self, ports, options, first_new, tick, args, bindings=None, new=False
    ):
        if not ports:
            if new:
                yield (), bindings or {}
            return
        (name, choices), *rest = ports
        for spec, demand in choices:
            for index, actual in options(demand):
                if not rest and not new and index < first_new:
                    continue
                tick()
                bound = bind_input(self.facts, spec, actual, bindings or {}, args)
                if bound is None:
                    continue
                for tail, final in self.combinations(
                    rest,
                    options,
                    first_new,
                    tick,
                    args,
                    bound,
                    new or index >= first_new,
                ):
                    yield ((name, spec["info_id"], index), *tail), final

    def reachable(self, inputs, target, symbolic_args=False, ranges=False):
        """Find reachable concrete values in breadth layers and store bounded producer edges."""
        values = [complete(self.facts, from_identity(key)) for key in inputs]
        value_counts = Counter()
        index = {key: i for i, key in enumerate(inputs)}
        producers = defaultdict(list)
        facts = self.facts
        goal = from_identity(target)
        allow_range_basis = (
            ranges
            and (goal.get("dtype") or facts.info[goal["info"]].get("default_dtype"))
            == "f32"
        )

        tracked = any(
            any(
                k in (facts.calls[out["call_id"]]["execution"] or {})
                for k in ("origins", "same", "distinct")
            )
            for out in facts.outputs_by_info.get(goal["info"], ())
        )
        requirements = self.requirements(
            target[:3],
            symbolic_args,
            ranges,
            allow_range_basis,
            inputs if tracked else (),
        )
        requirements = reachable_requirements(facts, requirements, values, goal["info"])

        constrained = defaultdict(dict)
        for _, _, ports, _ in requirements:
            for _, choices in ports:
                for _, demand in choices:
                    if demand[2]:
                        constrained[demand[0]][demand] = None
        reserved = Counter()

        def reserve(actual):
            for parent in sorted(facts.ancestors[actual["info"]]):
                for demand in constrained[parent]:
                    _, unit, attrs = demand
                    if (
                        reserved[demand] < MAX_RESERVED_VALUES
                        and unit in (None, actual["unit"])
                        and all(
                            actual["attrs"].get(axis) == term for axis, term in attrs
                        )
                    ):
                        reserved[demand] += 1
                        return True
            return False

        previous_end = 0
        work = 0

        def tick():
            nonlocal work
            if self.question_work == MAX_QUESTION_WORK:
                raise SearchLimit("question_work")
            if work == MAX_GRAPH_WORK:
                raise SearchLimit("graph_work")
            work += 1
            self.question_work += 1

        goal_depth = (
            0 if any(matches(facts, actual, goal) for actual in values) else None
        )
        for depth in range(1, MAX_DEPTH + 2):

            tried = set()
            end = len(values)
            by_info = defaultdict(list)
            for i, actual in enumerate(values):
                for info in facts.ancestors[actual["info"]]:
                    by_info[info].append((i, actual))

            @lru_cache(maxsize=MAX_DEMANDS)
            def options(demand, by_info=by_info):
                info, unit, attrs = demand
                return [
                    (i, actual)
                    for i, actual in by_info[info]
                    if unit in (None, actual["unit"])
                    and all(actual["attrs"].get(axis) == term for axis, term in attrs)
                ]

            horizon = (
                MAX_DEPTH
                if goal_depth is None
                else min(MAX_DEPTH, goal_depth + self.extra_steps)
            )
            try:
                for output, wanted, ports, distance in requirements:
                    if depth + distance > horizon + 1:
                        continue
                    call_id = output["call_id"]
                    call = facts.calls[call_id]
                    args = self.params[call_id]
                    bucket = output["info_id"], identity(wanted)
                    tick()
                    if any(
                        not any(options(d) for _, d in choices) for _, choices in ports
                    ):
                        continue
                    if not ports and depth != 1:
                        continue
                    if ports and not any(
                        options(d)[-1][0] >= previous_end
                        for _, choices in ports
                        for _, d in choices
                        if options(d)
                    ):
                        continue
                    ordered_ports = sorted(
                        ports,
                        key=lambda port: sum(len(options(d)) for _, d in port[1]),
                    )
                    row_work = 0

                    def tick_row():
                        nonlocal row_work
                        if row_work == MAX_ROW_WORK:
                            raise SearchLimit("row_work")
                        row_work += 1
                        tick()

                    try:
                        for links, bindings in self.combinations(
                            ordered_ports,
                            options,
                            previous_end,
                            tick_row,
                            args,
                            new=not ports,
                        ):
                            edge = Producer(call_id, tuple(sorted(links)), output["id"])
                            if edge in tried:
                                continue
                            specs = {
                                port: next(
                                    r
                                    for r in call["ports"][port]
                                    if r["info_id"] == info
                                )
                                for port, info, _ in links
                            }
                            selected = {port: values[i] for port, _, i in links}
                            if ranges and (
                                linked_input_problem(call, selected, specs, args)
                                or cv_same_depth_problem(call, selected, args)
                                or implicit_narrowing(call, selected, args)
                            ):
                                continue
                            actual = effect(
                                output,
                                selected,
                                bindings,
                                specs,
                                facts=facts
                                if ranges or output.get("when_dtype")
                                else None,
                                call=call,
                                args=args,
                                ranges=ranges,
                            )
                            if actual is None or not matches(facts, actual, wanted):
                                continue
                            tried.add(edge)
                            key = concrete_identity(actual, ranges)
                            i = index.get(key)
                            if i is not None and any(
                                source == i for _, _, source in links
                            ):
                                continue
                            if depth > MAX_DEPTH or (
                                goal_depth is not None
                                and depth > goal_depth + self.extra_steps
                            ):
                                self.cutoff[
                                    "depth" if depth > MAX_DEPTH else "goal_horizon"
                                ] += 1
                                continue
                            if i is None:
                                if len(values) >= MAX_VALUES:
                                    self.cutoff["values"] += 1
                                    continue
                                if value_counts[
                                    bucket
                                ] >= MAX_VALUES_PER_DEMAND and not reserve(actual):
                                    self.cutoff["values_per_demand"] += 1
                                    continue
                                i = index[key] = len(values)
                                values.append(
                                    actual if ranges else complete(facts, actual)
                                )
                                value_counts[bucket] += 1
                            if len(producers[i]) == MAX_PRODUCERS:
                                self.cutoff["producers"] += 1
                                continue
                            producers[i].append(edge)
                    except SearchLimit as err:
                        if err.args[0] != "row_work":
                            raise
                        self.cutoff["row_work"] += 1
            except SearchLimit as err:
                self.cutoff[err.args[0]] += 1
                break
            if end == len(values):
                break
            if goal_depth is None and any(
                matches(facts, actual, goal) for actual in values[end:]
            ):
                goal_depth = depth
            previous_end = end
        retained = relevant_producers(facts, goal, values, producers)
        costs = cheapest_costs(range(len(inputs)), retained)
        return values, index, retained, costs

    def observes_ranges(self, wanted):
        return self.numeric_inputs or bool(
            wanted.get("dtype")
            or wanted.get("range")
            or wanted["info"]
            in {
                "numeric_array",
                "directional_difference",
                "boolean_array",
                "float_region_mask",
            }
            or {
                "difference_kind",
                "change_direction",
                "derivative_value",
                "array_comparison",
            }
            & wanted["attrs"].keys()
        )

    def graph(self, env, wanted, symbolic_args=False):
        ranges = self.observes_ranges(wanted)
        inputs = tuple(
            dict.fromkeys(concrete_identity(ref.value, ranges) for ref in env.values())
        )
        return self.reachable(inputs, concrete_identity(wanted), symbolic_args, ranges)

    def derivations(self, env, wanted, lineage, *, graph=None, extra_steps=0):
        values, index, producers, costs = graph or self.graph(env, wanted)
        ranges = self.observes_ranges(wanted)
        sources = defaultdict(list)
        for ref in {ref.name: ref for ref in env.values()}.values():
            sources[index[concrete_identity(ref.value, ranges)]].append(ref)

        def tick():
            if self.flow_work == MAX_FLOW_WORK:
                raise SearchLimit("flow_work")
            self.flow_work += 1

        def combine(ports, path, budget, depth):
            if not ports:
                yield (), budget
                return
            (port, spec, key), *remaining = ports
            reserve = sum(costs[source] for _, _, source in remaining)
            for upstream, unused in derive(key, path, budget - reserve, depth):
                for tail, rest in combine(remaining, path, unused + reserve, depth):
                    yield ((port, spec, upstream), *tail), rest

        def edge_cost(edge):
            return 1 + sum(costs[source] for _, _, source in edge.ports)

        @cache
        def ordered_edges(key):
            return sorted(
                producers.get(key, ()),
                key=lambda edge: (
                    edge_cost(edge),
                    self.call_rank[edge.call][:2],

                    -len(
                        (self.facts.calls[edge.call]["execution"] or {}).get(
                            "origins", {}
                        )
                    ),
                    len(edge.ports),
                    self.call_rank[edge.call],
                    edge.ports,
                    edge.output,
                ),
            )

        def derive(key, path, budget, depth):
            tick()
            if key in path:
                return
            if costs[key] > budget or depth < 0:
                self.cutoff["tree_budget" if depth >= 0 else "tree_depth"] += 1
                return
            available = [
                ref
                for ref in sources[key]
                if all(
                    concrete_identity(values[i], ranges)
                    not in lineage.get(ref.name, ())
                    for i in path
                )
            ]
            for ref in available:
                yield ref, budget
            if any(ref.name in lineage for ref in available):
                return
            for edge in ordered_edges(key):
                if edge_cost(edge) > budget or depth == 0:
                    self.cutoff["tree_budget" if depth else "tree_depth"] += 1
                    continue
                for inputs, rest in combine(
                    edge.ports, path | {key}, budget - 1, depth - 1
                ):
                    actual = (
                        values[key]
                        if ranges
                        else self.derived_value(edge, inputs, values[key])
                    )
                    if actual is None:
                        continue
                    call = self.facts.calls[edge.call]
                    execution = call["execution"] or {}
                    if any(k in execution for k in ("origins", "same", "distinct")):
                        source_keys = {p: origin_key(child) for p, _, child in inputs}
                        incoming = {p: child.value for p, _, child in inputs}
                        stamp = (edge.call, tuple(source_keys.items()))
                        try:
                            origins = trace_origins(call, incoming, source_keys, stamp)
                        except OriginMismatch:
                            continue
                        port = self.facts.output_by_id[edge.output]["port"]
                        if port in origins:
                            actual = actual | {"_lineage": origins[port]}
                    yield Derivation(edge, inputs, actual), rest

        goals = sorted(
            (
                i
                for i, actual in enumerate(values)
                if matches(self.facts, actual, wanted)
            ),
            key=costs.__getitem__,
        )
        if goals:
            budget = costs[goals[0]] + extra_steps
            for key in goals:
                for tree, _ in derive(key, frozenset(), budget, MAX_DEPTH):
                    yield tree

    def new_ref(self, spec):
        return Ref(f"@{next(self.ids)}", spec)

    def row_step(self, call_id, inputs, specs):
        call = self.facts.calls[call_id]
        params = self.arguments.get(call_id, {})
        return {
            "call": call_id,
            "inputs": {port: ref.name for port, ref in inputs.items()},
            "input_specs": {port: row["info_id"] for port, row in specs.items()},
            "args": {
                item["name"]: params[item["name"]]
                for item in call["free_args"]
                if item["name"] in params
            },
            "outputs": {},
        }

    def fill(self, wanted, env, steps, calls, lineage, *, symbolic_args=False):
        graph = self.graph(env, wanted, symbolic_args)
        values, _, producers, costs = graph
        selected, best, minimum = None, None, None
        try:
            for tree in self.derivations(
                env, wanted, lineage, graph=graph, extra_steps=self.extra_steps
            ):
                score = rank_key(self.tree_ranking(tree))
                if minimum is None:
                    minimum = score[-1]
                if best is None or score < best:
                    selected, best = tree, score
                if best == (0, 0, 0, 0, 0, minimum):
                    break
        except SearchLimit as err:
            self.cutoff[err.args[0]] += 1
        candidates = {}
        for i, actual in enumerate(values):
            if not matches(self.facts, actual, wanted):
                continue
            for producer in producers.get(i, ()):
                call = self.facts.calls[producer.call]
                output = self.facts.output_by_id[producer.output]
                inputs = {port: values[source] for port, _, source in producer.ports}
                reason = ranking(
                    condition_results(self.facts, call["applicability"], inputs),
                    1 + sum(costs[source] for _, _, source in producer.ports),
                    warnings=self.row_warnings(call, output, inputs),
                )
                previous = candidates.get(producer.output)

                if previous is None or (reason["stages"], rank_key(reason)) < (
                    previous[0]["stages"],
                    rank_key(previous[0]),
                ):
                    candidates[producer.output] = reason, call, output, inputs, actual
        rows = [
            row_summary(self.facts, call, output)
            | {
                "matched_inputs": inputs,
                "concrete_output": actual,
                "ranking": reason,
            }
            for reason, call, output, inputs, actual in sorted(
                candidates.values(),
                key=lambda row: (
                    rank_key(row[0]),
                    self.call_rank[row[1]["id"]],
                    row[2]["id"],
                ),
            )
        ]
        if selected is None:
            if (
                not symbolic_args
                and not self.require_arguments
                and any(
                    any(
                        rows[0]["is_argument"]
                        for rows in self.facts.calls[output["call_id"]][
                            "ports"
                        ].values()
                    )
                    for output, _, _ in self.requirements(identity(wanted))
                )
            ):
                return self.fill(wanted, env, steps, calls, lineage, symbolic_args=True)
            return None, rows
        return self.emit(selected, steps, calls, lineage), rows

    def tree_ranking(self, tree):
        if isinstance(tree, Ref):
            return ranking([], 0)
        call = self.facts.calls[tree.producer.call]
        inputs = {port: branch.value for port, _, branch in tree.inputs}
        conditions = condition_results(self.facts, call["applicability"], inputs)
        warnings = self.row_warnings(
            call, self.facts.output_by_id[tree.producer.output], inputs
        )
        stages = 1
        for _, _, branch in tree.inputs:
            reason = self.tree_ranking(branch)
            conditions.extend(reason["applicability"])
            warnings.extend(reason["numeric_warnings"])
            stages += reason["stages"]
        return ranking(conditions, stages, warnings=warnings)

    def row_warnings(self, call, output, inputs):
        warnings = []
        if call["checks_conditional_dtype"]:
            selected = {
                port: next(
                    (
                        s
                        for s in call["ports"][port]
                        if self.facts.is_a(actual["info"], s["info_id"])
                    ),
                    call["ports"][port][0],
                )
                for port, actual in inputs.items()
            }
            linked_input_problem(
                call, inputs, selected, self.params[call["id"]], warnings
            )
        if output.get("numeric_rule"):
            numeric_effect(
                call,
                output,
                {
                    "attrs": {},
                    "dtype": self.facts.info[output["info_id"]]["default_dtype"],
                },
                inputs,
                self.params[call["id"]],
                warnings,
            )
        return warnings

    def derived_value(self, edge, branches, spec):
        """Replay a numerical effect when the graph shares different intervals."""
        call = self.facts.calls[edge.call]
        args = self.params[edge.call]
        inputs = {port: branch.value for port, _, branch in branches}
        if (
            cv_same_depth_problem(call, inputs, args)
            or implicit_narrowing(call, inputs, args)
            or any(
                input_problem(row, inputs[port], args, inputs)
                for port, info, _ in branches
                for row in call["ports"][port]
                if row["info_id"] == info
            )
        ):
            return None
        output = self.facts.output_by_id[edge.output]
        return numeric_effect(call, output, spec, inputs, args)

    def goals(self, goals, env, inherited=None):
        steps, report = [], []
        calls, lineage = {}, dict(inherited or {})
        for goal in goals:
            if "if_missing" in goal:
                name = goal["if_missing"]
                ref = env[name]
                narrowed = ref.value | {
                    "attrs": ref.value["attrs"] | {"availability": "missing"}
                }
                branch = env | {name: Ref(ref.name, narrowed)}
                block, details, missing = self.goals(goal["then"], branch, lineage)
                report.append({"if_missing": name, "goals": details})
                if missing:
                    return steps, report, missing
                steps.append(
                    {
                        "if_missing": ref.name,
                        "steps": block,
                        "result": branch[goal["result"]].name,
                    }
                )
            elif "for_each" in goal:
                item = goal["item"]
                loop = env | {
                    item: self.new_ref(complete(self.facts, goal["item_value"]))
                }
                block, details, missing = self.goals(goal["goals"], loop, lineage)
                report.append({"for_each": goal["for_each"], "goals": details})
                if missing:
                    return steps, report, missing
                collected = self.new_ref(complete(self.facts, goal["value"]))
                steps.append(
                    {
                        "for_each": env[goal["for_each"]].name,
                        "item": loop[item].name,
                        "enumerate": goal.get("enumerate", False),
                        "item_value": goal["item_value"],
                        "steps": block,
                        "yield": loop[goal["result"]].name,
                        "collect": collected.name,
                        "value": collected.value,
                    }
                )
                env[goal["collect"]] = collected
            else:
                found, candidates = self.fill(goal["value"], env, steps, calls, lineage)
                report.append(
                    {
                        "goal": goal["id"],
                        "value": goal["value"],
                        "selected": found.name if found else None,
                        "candidates": candidates,
                    }
                )
                if not found:
                    return steps, report, value_key(goal["value"])
                env[goal["id"]] = found
        return steps, report, None

    def method(self, method, supplied):
        requirements = method["requirements"]
        report = {
            "method": method["id"],
            "meaning": method["meaning"],
            "requires": requirements,
            "conditions": condition_results(
                self.facts, method["applicability"], supplied
            ),
            "evidence": self.facts.sources(f"method:{method['id']}"),
        }
        inputs, problem = method_inputs(self.facts, method, supplied)
        if problem:
            return report | problem
        return report | self.assemble(inputs, method["goals"], report["conditions"])

    def assemble(self, inputs, goals, conditions=(), outputs=None):
        self.numeric_inputs = explicit_numeric(inputs)
        inputs = {name: complete(self.facts, spec) for name, spec in inputs.items()}
        env = {name: Ref(name, spec) for name, spec in inputs.items()}
        steps, report, missing = self.goals(goals, env)
        result = {"goals": report}
        if missing:
            return result | {"unfilled": missing}
        flow = {
            "inputs": inputs,
            "steps": steps,
            "result": env["result"].name
            if outputs is None
            else env[next(iter(outputs.values()))].name,
        }
        if outputs is not None:
            flow["results"] = {name: env[goal].name for name, goal in outputs.items()}
        flow = self.plan_memory(flow)
        return result | {
            "flow": flow,
            "ranking": flow_ranking(self.facts, flow, conditions),
        }

    def emit(self, tree, steps, calls, lineage):
        if isinstance(tree, Ref):
            return tree
        producer = tree.producer
        inputs, specs = {}, {}
        call = self.facts.calls[producer.call]
        for port, info, subtree in tree.inputs:
            inputs[port] = self.emit(subtree, steps, calls, lineage)
            specs[port] = next(
                row for row in call["ports"][port] if row["info_id"] == info
            )
        invocation = (
            producer.call,
            tuple(
                (port, ref.name, specs[port]["info_id"]) for port, ref in inputs.items()
            ),
        )
        if invocation in calls:
            index = calls[invocation]
            step = steps[index]
            for name, output in step["outputs"].items():
                if output == producer.output:
                    return Ref(name, tree.value)
        else:
            index = calls[invocation] = len(steps)
            step = self.row_step(producer.call, inputs, specs)
            steps.append(step)
        ref = self.new_ref(tree.value)
        lineage[ref.name] = set(lineage_keys(tree.value)).union(
            *(lineage.get(r.name, lineage_keys(r.value)) for r in inputs.values())
        )
        steps[index] = step | {"outputs": step["outputs"] | {ref.name: producer.output}}
        return ref

    def plan_memory(self, flow):
        memory = {}
        return prepare_flow(self.facts, flow, report=memory) | {"memory": memory}

def method_inputs(facts, method, supplied):
    missing = [
        req["id"]
        for req in method["requirements"]
        if req["id"] not in supplied
        or not matches(facts, supplied[req["id"]], req["value"])
    ]
    if missing:
        return None, {"missing_inputs": missing}
    return dict(supplied), None

class CandidatePlanner(Planner):
    def __init__(self, facts, arguments, extra_steps):
        super().__init__(facts, arguments, alternatives=True, extra_steps=extra_steps)

    def goal_options(self, goal, env, steps, calls, lineage):
        if "if_missing" in goal:
            name = goal["if_missing"]
            ref = env[name]
            narrowed = ref.value | {
                "attrs": ref.value["attrs"] | {"availability": "missing"}
            }
            for block, branch in self.blocks(
                goal["then"], env | {name: Ref(ref.name, narrowed)}, lineage
            ):
                step = {
                    "if_missing": ref.name,
                    "steps": block,
                    "result": branch[goal["result"]].name,
                }
                yield env, [*steps, step], calls, lineage
        elif "for_each" in goal:
            item = self.new_ref(complete(self.facts, goal["item_value"]))
            for block, branch in self.blocks(
                goal["goals"], env | {goal["item"]: item}, lineage
            ):
                collected = self.new_ref(complete(self.facts, goal["value"]))
                step = {
                    "for_each": env[goal["for_each"]].name,
                    "item": item.name,
                    "enumerate": goal.get("enumerate", False),
                    "item_value": item.value,
                    "steps": block,
                    "yield": branch[goal["result"]].name,
                    "collect": collected.name,
                    "value": collected.value,
                }
                yield (
                    env | {goal["collect"]: collected},
                    [*steps, step],
                    calls,
                    lineage | {collected.name: set(lineage_keys(collected.value))},
                )
        else:
            for tree in self.derivations(
                env, goal["value"], lineage, extra_steps=self.extra_steps
            ):
                block, invocations, dependencies = (
                    list(steps),
                    dict(calls),
                    dict(lineage),
                )
                ref = self.emit(tree, block, invocations, dependencies)
                yield env | {goal["id"]: ref}, block, invocations, dependencies

    def blocks(self, goals, env, inherited=None, *, reuse_goals=True):
        def expand(index, scope, steps, calls, lineage):
            if index == len(goals):
                yield steps, scope
                return
            choices = self.goal_options(
                goals[index], scope if reuse_goals else env, steps, calls, lineage
            )

            active = deque()
            while True:
                choice = next(choices, None)
                if choice is not None:
                    selected, block, invocations, dependencies = choice
                    active.append(
                        expand(
                            index + 1,
                            scope | selected,
                            block,
                            invocations,
                            dependencies,
                        )
                    )
                if not active:
                    return
                branch = active.popleft()
                if result := next(branch, None):
                    active.append(branch)
                    yield result

        yield from expand(0, env, [], {}, inherited or {})

    def flows(self, inputs, goals, outputs=None):
        self.numeric_inputs = explicit_numeric(inputs)
        inputs = {name: complete(self.facts, spec) for name, spec in inputs.items()}
        env = {name: Ref(name, spec) for name, spec in inputs.items()}
        for steps, scope in self.blocks(goals, env, reuse_goals=outputs is None):
            flow = {"inputs": inputs, "steps": steps}
            if outputs is None:
                flow["result"] = scope["result"].name
            else:
                flow["results"] = {
                    name: scope[goal].name for name, goal in outputs.items()
                }
                flow["result"] = next(iter(flow["results"].values()))
            yield self.plan_memory(flow)

def explicit_numeric(inputs):
    return any(
        {"dtype", "range", "kernel_weights", "shape"} & spec.keys()
        for spec in inputs.values()
    )

def lineage_keys(spec):
    return concrete_identity(spec), concrete_identity(spec, False)

def validate_request(facts, inputs, arguments):
    for name, spec in inputs.items():
        if name.startswith("@") or spec.get("unit") is None:
            raise ValueError(f"{name}: 入力の名前に @ は使えず、単位の指定が必要")
        facts.validate_value(spec)
    for call_id, params in arguments.items():
        if call_id not in facts.calls:
            raise ValueError(f"不明な呼び方 {call_id}")
        if unknown := params.keys() - {
            arg["name"] for arg in facts.calls[call_id]["free_args"]
        }:
            raise ValueError(f"{call_id}: 呼ぶ側の引数にない {sorted(unknown)}")

def typed_answer(facts, request, arguments, *, require_arguments=False):
    inputs = request["inputs"]
    validate_request(facts, inputs, arguments)
    if objective := request.get("objective"):
        planner = Planner(facts, arguments, require_arguments=require_arguments)
        if objective not in facts.objectives:
            raise ValueError(f"不明な目的 {objective}")
        methods = [
            planner.method(method, inputs)
            for method in facts.methods
            if method["objective_id"] == objective
        ]
        methods.sort(
            key=lambda method: (
                "flow" not in method,
                rank_key(method["ranking"]) if "ranking" in method else (),
            )
        )
        return {
            "status": "answer"
            if any("flow" in method for method in methods)
            else "not_available",
            "objective": objective,
            "methods": methods,
        } | planner.cutoff_report()
    if ("want" in request) == ("wants" in request):
        raise ValueError("want または wants の一方に欲しい値を指定する")
    wanted = request.get("wants", {"result": request.get("want")})
    if not wanted:
        raise ValueError("wants に少なくとも1つの欲しい値を指定する")
    goals, outputs = [], {}
    for i, (name, spec) in enumerate(wanted.items()):
        facts.validate_value(spec)
        goal = f"@output{i}" if "wants" in request else "result"
        outputs[name] = goal
        goals.append({"id": goal, "value": spec})

    extra = (
        2 if any("change_direction" in spec["attrs"] for spec in wanted.values()) else 1
    )
    planner = Planner(
        facts, arguments, require_arguments=require_arguments, extra_steps=extra
    )
    result = planner.assemble(
        inputs, goals, outputs=outputs if "wants" in request else None
    )
    return (
        {"status": "answer" if "flow" in result else "not_available"}
        | result
        | planner.cutoff_report()
    )

def flow_ranking(facts, flow, conditions=()):
    """Count steps outside the backward slice and evaluate conditions on concrete ports."""

    def live_steps(steps, wanted):
        live = set()
        early_return = False
        for step in reversed(steps):
            if "if_missing" in step:
                nested, needed, _ = live_steps(step["steps"], {step["result"]})
                live.update(nested)
                wanted |= needed | {step["if_missing"]}
                early_return = True
            elif "for_each" in step:
                used = step["collect"] in wanted
                nested, needed, may_return = live_steps(
                    step["steps"], {step["yield"]} if used else set()
                )
                if not used and not may_return:
                    continue
                early_return |= may_return
                live.update(nested)
                wanted |= (needed - {step["item"]}) | {step["for_each"]}
            elif "copy" in step:
                if step["output"] not in wanted:
                    continue
                wanted.add(step["copy"])
            else:
                if not wanted.intersection(step["outputs"]):
                    continue
                wanted.update(step["inputs"].values())
            live.add(id(step))
        return live, wanted, early_return

    def visit(steps, specs):
        stages = 0
        for step in steps:
            stages += 1
            if "copy" in step:
                specs[step["output"]] = specs[step["copy"]]
            elif "call" in step:
                call = facts.calls[step["call"]]
                inputs = {
                    name: specs[source] for name, source in step["inputs"].items()
                }
                if id(step) in live and call["applicability"]:
                    applicable.extend(
                        condition_results(facts, call["applicability"], inputs)
                    )
                selected = {
                    name: next(
                        row for row in call["ports"][name] if row["info_id"] == info
                    )
                    for name, info in step["input_specs"].items()
                }
                bindings = {}
                args = call["fixed_args"] | step.get("args", {})
                for name, row in selected.items():
                    bindings = bind_input(facts, row, inputs[name], bindings, args)
                if id(step) in live:
                    linked_input_problem(call, inputs, selected, args, warnings)
                for name, output in step["outputs"].items():
                    specs[name] = effect(
                        facts.output_by_id[output],
                        inputs,
                        bindings,
                        selected,
                        facts=facts,
                        call=call,
                        args=args,
                        warnings=warnings if id(step) in live else None,
                        track_dtype=True,
                    )
            elif "for_each" in step:
                stages += visit(
                    step["steps"],
                    specs | {step["item"]: declared_value(facts, step["item_value"])},
                )
                specs[step["collect"]] = complete(facts, step["value"])
            else:
                name = step["if_missing"]
                narrowed = specs[name] | {
                    "attrs": specs[name]["attrs"] | {"availability": "missing"}
                }
                stages += visit(step["steps"], specs | {name: narrowed})
        return stages

    live, _, _ = live_steps(
        flow["steps"], set(flow.get("results", {"result": flow["result"]}).values())
    )
    applicable = list(conditions)
    warnings = []
    stages = visit(
        flow["steps"],
        {name: declared_value(facts, spec) for name, spec in flow["inputs"].items()},
    )
    return ranking(applicable, stages, stages - len(live), warnings)
