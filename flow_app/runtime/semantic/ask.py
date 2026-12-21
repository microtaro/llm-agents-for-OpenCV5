"""Answer text or structured flow questions using one-step semantic facts."""

import argparse
import json
import sqlite3
import sys
from pathlib import Path

from numeric import complete, validate_numeric
from planner import one_step, typed_answer, validate_request
from type_conditions import CHANNELS_BY_INFO, referenced_args
from value_hierarchy import ancestors
from values import condition_results, output_requested, rank_key, ranking, value

HERE = Path(__file__).resolve().parent
DB = HERE / "semantic.sqlite3"
CATALOG = (
    HERE.parent
    / "catalog"
    / (
        "opencv-"
        + json.loads((HERE.parent / "catalog/sources.json").read_text())["opencv"]
        + ".sqlite3"
    )
)

def _fixed_channels(db, info):
    row = db.execute(
        "SELECT value FROM metadata WHERE key='family_channels'"
    ).fetchone()
    if row:
        return json.loads(row[0])

    kinds = {
        row[0].rsplit(":", 1)[1]
        for row in db.execute("SELECT row FROM derived WHERE rule='type_profile'")
    }
    return {k: 3 if "×3" in info[k]["form"] else 1 for k in kinds}

class Facts:
    def __init__(self, path=DB, *, catalog=CATALOG):
        db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        db.row_factory = sqlite3.Row
        db.execute("ATTACH DATABASE ? AS v5", (f"file:{catalog}?mode=ro",))
        self.info = {r["id"]: dict(r) for r in db.execute("SELECT * FROM info")}
        for kind, channels in _fixed_channels(db, self.info).items():
            if CHANNELS_BY_INFO.setdefault(kind, channels) != channels:
                raise ValueError(f"固定のチャンネル数と一致しません {kind}")
        self.ancestors = ancestors(
            {kind: item["parent_id"] for kind, item in self.info.items()}
        )
        self.unit = {r["id"]: r["meaning"] for r in db.execute("SELECT * FROM unit")}
        self.attributes = {
            r["id"]: json.loads(r["values_json"])
            for r in db.execute("SELECT * FROM attribute")
        }
        self.phrases = [dict(r) for r in db.execute("SELECT * FROM phrase")]
        self.input_terms = {
            r["id"]: json.loads(r["value_json"])
            for r in db.execute("SELECT * FROM input_term")
        }
        self.objectives = {
            r["id"]: r["meaning"] for r in db.execute("SELECT * FROM objective")
        }
        self.methods = [
            decode(r, "requirements", "applicability", "goals")
            for r in db.execute("SELECT * FROM method ORDER BY id")
        ]
        self.calls = {}
        for r in db.execute(
            "SELECT c.*, f.brief FROM call c "
            "LEFT JOIN v5.function_catalog f ON f.name = c.python_name"
        ):
            call = decode(
                r,
                "fixed_args",
                "free_args",
                "preconditions",
                "applicability",
                "semantic_basis",
                "execution",
                "numeric_rule",
                "commutation",
            )
            rule = call.get("numeric_rule") or {}
            call["requires_numeric_search"] = bool(
                rule.get("require_widen")
                or (rule.get("quantization") or {}).get("direction") == "restore"
            )
            call["ports"] = {}
            self.calls[call["id"]] = call
        for r in db.execute("SELECT * FROM call_input ORDER BY rowid"):
            port = self.calls[r["call_id"]]["ports"].setdefault(r["port"], [])
            row = dict(r)
            row.setdefault("dtype_contract", "{}")
            port.append(decode(row, "attributes", "dtype_contract"))
        for call in self.calls.values():
            contracts = [
                row["dtype_contract"] for rows in call["ports"].values() for row in rows
            ]
            call["checks_linked_dtype"] = any(c.get("linked_ports") for c in contracts)
            conditional = [c for c in contracts if len(c.get("cases", ())) > 1]
            call["checks_conditional_dtype"] = bool(conditional)
            call["dtype_args"] = {
                arg
                for c in conditional
                for row in c["cases"]
                for arg in referenced_args(row["when"])
            }
            call["checks_runtime_dtype"] = bool(
                (call.get("numeric_rule") or {}).get("same_operands")
                or any(
                    {"required", "by_ksize", "cases"} & c.keys() or c.get("rejected")
                    for c in contracts
                )
            )
        self.provides = [
            decode(
                dict(r) | {"numeric_rule": dict(r).get("numeric_rule")},
                "attributes",
                "inherit_attrs",
                "numeric_rule",
                "memory_sharing",
            )
            for r in db.execute("SELECT * FROM provides ORDER BY id")
        ]
        self.outputs_by_call = {}
        self.outputs_by_info = {}
        for p in self.provides:
            self.outputs_by_call.setdefault(p["call_id"], []).append(p)
            for parent in self.ancestors[p["info_id"]]:
                self.outputs_by_info.setdefault(parent, []).append(p)
        self.output_by_id = {p["id"]: p for p in self.provides}
        self.evidence = {}
        for r in db.execute("SELECT * FROM evidence ORDER BY subject, kind, ref"):
            self.evidence.setdefault(r["subject"], []).append(
                {
                    "kind": r["kind"],
                    "ref": r["ref"],
                    "detail": r["quote"],
                }
            )
        self.relations = {}
        for r in db.execute(
            "SELECT * FROM call_relation ORDER BY source, target, kind"
        ):
            for call_id in (r["source"], r["target"]):
                self.relations.setdefault(call_id, []).append(dict(r))
        db.close()

    def validate_value(self, spec):
        if spec["info"] not in self.info or spec.get("unit") not in self.unit.keys() | {
            None
        }:
            raise ValueError(f"不明な値 {spec}")
        for name, term in spec["attrs"].items():
            if (
                name not in self.attributes
                or not isinstance(term, str)
                or term.startswith("$")
            ):
                raise ValueError(f"不明な属性 {name}={term}")
            choices = self.attributes[name]
            if choices is not None and term not in choices:
                raise ValueError(f"不明な属性値 {name}={term}")
        validate_numeric(spec)
        if spec.get("range") is not None and spec.get("dtype") is None:
            validate_numeric(complete(self, spec))

    def is_a(self, info, target):
        return target in self.ancestors[info]

    def sources(self, subject):
        evidence = self.evidence.get(subject, [])
        confirmed = any(
            row["kind"] in {"implementation", "verified"} for row in evidence
        )
        return {"status": "根拠あり" if confirmed else "未確認", "entries": evidence}

def decode(row, *fields):
    data = dict(row)
    for field in fields:
        if data.get(field) is not None:
            data[field] = json.loads(data[field])
    return data

def key(info, unit):
    return f"{info}[{unit or '*'}]"

def resolve(facts, question):

    groups = {}
    for p in facts.phrases:
        groups.setdefault((p["text"], p["slot"]), []).append(p)
    split = question.find("から")
    taken = [False] * len(question)
    matches = []
    for (text, slot), rows in sorted(
        groups.items(), key=lambda kv: (-len(kv[0][0]), kv[0])
    ):
        start = 0
        while (at := question.find(text, start)) != -1:
            if not any(taken[at : at + len(text)]):
                taken[at : at + len(text)] = [True] * len(text)
                role = slot
                if slot == "info":
                    role = "have" if 0 <= split and at < split else "want"
                matches.append(
                    {
                        "text": text,
                        "slot": role,
                        "at": at,
                        "targets": sorted(r["target"] for r in rows),
                        "note": rows[0]["note"],
                    }
                )
            start = at + 1
    matches.sort(key=lambda m: m["at"])
    return matches

class Solver:
    def __init__(self, facts, have, context, arguments):
        self.facts = facts
        self.have = have
        self.context = context
        self.arguments = arguments
        self.nodes = {}
        self.stack = set()

    def judge_input(self, spec):
        basis = self.facts.calls[spec["call_id"]]["semantic_basis"].get(
            spec["port"], ()
        )
        if "dtype" in basis:
            return "dtype を持つ入力を属性付きの問いで指定する"
        for axis, term in spec["attributes"].items():
            if term.startswith("$"):
                return f"{axis} の具体的な値が必要"

            if axis in basis:
                return f"{axis} を持つ入力を属性付きの問いで指定する"
            vocab = self.facts.attributes[axis]
            meaning = vocab[term] if vocab else term
            if self.context.get(axis) != term:
                return f"前提として「{meaning}」が必要"
        return None

    def solve(self, info, unit):
        node_key = key(info, unit)
        if node_key in self.nodes:
            return node_key if self.nodes[node_key]["made_by"] else None
        if node_key in self.stack:
            return None
        self.stack.add(node_key)
        facts = self.facts
        made, rejected = [], []
        in_hand = [
            h for h in self.have if facts.is_a(h, info) and unit in (None, "image")
        ]
        if in_hand:
            made = [{"label": "手元にある", "have": h} for h in in_hand]
        else:
            for p in facts.outputs_by_info.get(info, ()):
                call = facts.calls[p["call_id"]]
                if not output_requested(p, self.context, self.arguments):
                    continue
                if (call["execution"] or {}).get("explicit_only") and call[
                    "id"
                ] not in self.arguments:
                    continue
                label = p["call_id"] + (
                    f"（{p['when_info']}）" if p["when_info"] else ""
                )
                if p["unit_id"] == "inherit":
                    out_unit = unit
                elif unit is not None and p["unit_id"] != unit:
                    rejected.append(
                        {
                            "label": label,
                            "reason": f"{p['info_id']} は {p['unit_id']} 単位で出る",
                        }
                    )
                    continue
                else:
                    out_unit = p["unit_id"]
                polarity = p["attributes"].get("polarity")
                if polarity and self.context.get("polarity") not in (None, polarity):
                    rejected.append(
                        {"label": label, "reason": "出力の極性が指定と一致しない"}
                    )
                    continue
                reason = None
                inputs = {}
                for port, specs in call["ports"].items():
                    spec = specs[0]
                    has_literal = spec["is_argument"] and port in self.arguments.get(
                        call["id"], {}
                    )
                    if has_literal:
                        continue
                    choices = [
                        r
                        for r in specs
                        if p["when_port"] != port or r["info_id"] == p["when_info"]
                    ]
                    need = spec["unit_id"]
                    if need is None and spec["applies"] == "whole":
                        need = "image"
                    elif spec["applies"] == "each" and p["unit_id"] == "inherit":
                        need = out_unit
                    options = [
                        k
                        for r in choices
                        if self.judge_input(r) is None
                        and (k := self.solve(r["info_id"], need))
                    ]
                    if not options:
                        if spec["is_argument"]:
                            continue
                        wanted = "・".join(key(r["info_id"], need) for r in choices)
                        details = [
                            reason for r in choices if (reason := self.judge_input(r))
                        ]
                        reason = f"{port} に渡す {wanted} を作れない" + (
                            f"（{'、'.join(dict.fromkeys(details))}）"
                            if details
                            else ""
                        )
                        break
                    inputs[port] = {
                        "applies": spec["applies"],
                        "direction": spec["direction"],
                        "from": options,
                        "preconditions": [r["attributes"] for r in specs],
                    }
                if reason:
                    rejected.append({"label": label, "reason": reason})
                    continue
                made.append(self.alternative(label, call, p, out_unit, inputs))
            made.sort(
                key=lambda m: (
                    rank_key(m["ranking"]),
                    m["output"]["info"] != info,
                    m["label"],
                )
            )
        self.nodes[node_key] = {
            "value": node_key,
            "info": info,
            "unit": unit,
            "meaning": facts.info[info]["meaning"],
            "attrs": self.context,
            "evidence": facts.sources(f"info:{info}"),
            "made_by": made,
            "not_used": rejected,
        }
        self.stack.discard(node_key)
        return node_key if made else None

    def alternative(self, label, call, p, out_unit, inputs):
        conditions = condition_results(
            self.facts,
            call["applicability"],
            {port: {"attrs": self.context} for port in inputs},
        )
        stages = 1
        supplied = ranking([], 0)
        for spec in inputs.values():
            alternatives = [
                alt.get("ranking", supplied)
                for k in spec["from"]
                for alt in self.nodes[k]["made_by"]
            ]
            best = min(alternatives, key=rank_key)
            conditions.extend(best["applicability"])
            stages += best["stages"]
        return {
            "label": label,
            "call": call["id"],
            "python": call["python_name"],
            "fixed_args": call["fixed_args"],
            "does": call["does"],
            "brief": call["brief"],
            "inputs": inputs,
            "writes": [
                port for port, spec in inputs.items() if spec["direction"] == "inout"
            ],
            "output": {
                "port": p["port"],
                "info": p["info_id"],
                "unit": out_unit or "前段の要素の単位",
                "coverage": p["coverage"],
                "attributes": p["attributes"],
                "inherit_attrs": p["inherit_attrs"],
                "memory_sharing": p.get("memory_sharing"),
                "extract": p["extract"],
                "note": p["note"],
            },
            "decide": [arg for arg in call["free_args"] if arg["name"] not in inputs],
            "preconditions": call["preconditions"],
            "ranking": ranking(conditions, stages),
            "call_note": call["note"],
            "on_empty": call["on_empty"],
            "api_group": call["api_group"],
            "relations": self.facts.relations.get(call["id"], []),
            "sources": {
                "call": self.facts.sources(f"call:{call['id']}"),
                "output": self.facts.sources(f"provides:{p['id']}"),
            },
        }

    def ordered(self, roots):
        """Nodes reachable from the wanted values through usable calls, in visiting order."""
        seen, order, queue = set(), [], list(roots)
        while queue:
            node_key = queue.pop(0)
            if node_key in seen:
                continue
            seen.add(node_key)
            node = self.nodes[node_key]
            order.append(node)
            for alt in node["made_by"]:
                for spec in alt.get("inputs", {}).values():
                    queue.extend(spec["from"])
        return order

def answer(facts, question, arguments=None):
    matches = resolve(facts, question)
    objectives = {
        term for m in matches if m["slot"] == "objective" for term in m["targets"]
    }
    if len(objectives) > 1:
        return {
            "question": question,
            "goal": {"objective": None},
            "status": "ask",
            "cutoff": 0,
            "ask": {
                "about": "目的",
                "note": "",
                "options": sorted(objectives),
            },
        }
    if len(objectives) == 1:
        request = {
            "objective": next(iter(objectives)),
            "inputs": {
                term: facts.input_terms[term]
                for m in matches
                if m["slot"] == "input"
                for term in m["targets"]
            },
        }
        if "image" in request["inputs"]:
            attrs = {}
            for m in matches:
                if m["slot"] == "attribute":
                    for target in m["targets"]:
                        axis, term = target.split("=", 1)
                        attrs.setdefault(axis, set()).add(term)

            attrs.pop("polarity", None)
            if conflict := next(
                (axis for axis, terms in attrs.items() if len(terms) > 1), None
            ):
                return {
                    "question": question,
                    "goal": request,
                    "status": "ask",
                    "cutoff": 0,
                    "ask": {
                        "about": f"属性（{conflict}）",
                        "note": "",
                        "options": sorted(attrs[conflict]),
                    },
                }
            current = request["inputs"]["image"]
            request["inputs"]["image"] = current | {
                "attrs": current["attrs"]
                | {axis: next(iter(terms)) for axis, terms in attrs.items()}
            }
        return {"question": question, "goal": request} | typed_answer(
            facts, request, arguments or {}
        )

    have = sorted({t for m in matches if m["slot"] == "have" for t in m["targets"]})
    wants = [m for m in matches if m["slot"] == "want"]
    units = sorted({t for m in matches if m["slot"] == "unit" for t in m["targets"]})
    conditions = {}
    for m in matches:
        if m["slot"] == "attribute":
            for target in m["targets"]:
                axis, term = target.split("=", 1)
                conditions.setdefault(axis, set()).add(term)
    goal = {
        "have": have,
        "want": [m["targets"] for m in wants],
        "unit": units[0] if len(units) == 1 else None,
        "attributes": {axis: sorted(terms) for axis, terms in conditions.items()},
        "matched": [{k: m[k] for k in ("text", "slot", "targets")} for m in matches],
        "assumptions": [f"「{m['text']}」: {m['note']}" for m in matches if m["note"]],
    }
    result = {"question": question, "goal": goal, "cutoff": 0}

    def ask(about, options, note=""):
        return result | {
            "status": "ask",
            "ask": {"about": about, "note": note, "options": options},
        }

    if not have:
        accepted = sorted(
            {
                row["info_id"]
                for call in facts.calls.values()
                for rows in call["ports"].values()
                for row in rows
            }
        )
        return ask("手元の値", accepted)
    if not wants:
        return ask("欲しい値", sorted(facts.info))
    if len(units) > 1:
        return ask("単位", units)
    for axis, values in sorted(conditions.items()):
        if len(values) > 1:
            return ask(f"条件（{axis}）", sorted(values))
    chosen = {axis: next(iter(values)) for axis, values in conditions.items()}
    goal["inputs"] = {
        i: value(i, "image", {k: v for k, v in chosen.items() if k != "polarity"})
        for i in have
    }
    goal["wanted_attrs"] = {k: v for k, v in chosen.items() if k == "polarity"}
    unit = goal["unit"]

    for m in wants:
        if len(m["targets"]) > 1:
            options = []
            for target in m["targets"]:
                solver = Solver(facts, have, chosen, arguments or {})
                found = solver.solve(target, unit)
                made = solver.nodes[key(target, unit)]["made_by"] if found else []
                options.append(
                    {
                        "info": target,
                        "meaning": facts.info[target]["meaning"],
                        "available_from": [a["label"] for a in made],
                    }
                )
            return ask(f"「{m['text']}」の意味", options, m["note"])

    solver = Solver(facts, have, chosen, arguments or {})
    roots = [key(m["targets"][0], unit) for m in wants]
    feasible = [solver.solve(m["targets"][0], unit) for m in wants]
    nodes = solver.ordered(roots)
    result |= {"status": "answer" if all(feasible) else "not_available", "wants": roots}
    if len(roots) > 1:
        sets = [
            {a.get("call") for a in solver.nodes[r]["made_by"]} - {None} for r in roots
        ]
        result["one_call"] = sorted(set.intersection(*sets))
    infos = {n["info"] for n in nodes} | {
        a["output"]["info"] for n in nodes for a in n["made_by"] if "output" in a
    }
    used_units = {n["unit"] for n in nodes} | {
        a["output"]["unit"] for n in nodes for a in n["made_by"] if "output" in a
    }
    return result | {
        "nodes": nodes,
        "terms": {i: facts.info[i]["meaning"] for i in sorted(infos)},
        "units": {
            u: facts.unit[u] for u in sorted(used_units - {None}) if u in facts.unit
        },
    }

def summary(result):
    if (
        "methods" in result
        or "goals" in result
        or "objective" in result.get("goal", {})
    ):
        return typed_summary(result)
    goal = result["goal"]
    lines = [
        f"Q: {result['question']}",
        f"   goal: have={goal['have']} want={goal['want']} unit={goal['unit']} attributes={goal['attributes']}",
        f"   打ち切り {result['cutoff']} 件",
    ]
    lines += [f"   前提: {a}" for a in goal["assumptions"]]
    if result["status"] == "ask":
        ask = result["ask"]
        lines.append(
            f"   ask: {ask['about']}" + (f"（{ask['note']}）" if ask["note"] else "")
        )
        for o in ask["options"]:
            lines.append(f"     - {json.dumps(o, ensure_ascii=False)}")
        return "\n".join(lines)
    lines.append(f"   status: {result['status']}")
    if "one_call" in result:
        lines.append(f"   1回の呼び出しで全部出せる: {result['one_call']}")
    for node in result["nodes"]:
        lines.append(f"   [{node['value']}]")
        for alt in node["made_by"]:
            if "have" in alt:
                lines.append(f"     - 手元にある（{alt['have']}）")
                continue
            given = "、".join(
                f"{port} ← {'|'.join(spec['from'])}"
                + ("（1個ずつ）" if spec["applies"] == "each" else "")
                for port, spec in alt["inputs"].items()
            )
            out = alt["output"]
            lines.append(
                f"     - {alt['label']} → {out['info']}[{out['unit']}]   {given}"
            )
            extra = []
            if alt["writes"]:
                extra.append(f"書き換えポート {'、'.join(alt['writes'])}")
            if any(source["status"] == "未確認" for source in alt["sources"].values()):
                extra.append("未確認の事実あり")
            extra.extend(ranking_lines(alt["ranking"]))
            if alt["preconditions"]:
                extra.append(f"実行の前提 {'、'.join(alt['preconditions'])}")
            if alt["decide"]:
                extra.append(f"決める: {', '.join(d['name'] for d in alt['decide'])}")
            if extra:
                lines.append(f"         {' / '.join(extra)}")
        for r in node["not_used"]:
            lines.append(f"     × {r['label']}: {r['reason']}")
    return "\n".join(lines)

def typed_summary(result):
    lines = [result.get("question", result.get("objective", "")), result["status"]]
    if "cutoff" in result:
        reasons = ", ".join(
            f"{key}={n}" for key, n in result.get("cutoff_by_reason", {}).items()
        )
        lines.append(
            f"打ち切り {result['cutoff']} 件" + (f"（{reasons}）" if reasons else "")
        )
    if "ask" in result:
        prompt = result["ask"]
        lines.append(f"{prompt['about']} {prompt['options']}")
        return "\n".join(lines)

    def display(block, depth=0):
        prefix = "  " * depth
        for goal in block:
            if "goal" in goal:
                lines.append(f"{prefix}{goal['goal']} {goal['value']}")
                for row in goal["candidates"]:
                    status = (
                        " 未確認の事実あり"
                        if any(s["status"] == "未確認" for s in row["sources"].values())
                        else ""
                    )
                    lines.append(f"{prefix}  {row['call']}{status}")
                    lines.extend(
                        f"{prefix}    {item}" for item in ranking_lines(row["ranking"])
                    )
            else:
                tag = "if_missing" if "if_missing" in goal else "for_each"
                lines.append(f"{prefix}{tag} {goal[tag]}")
                display(goal["goals"], depth + 1)

    def display_steps(block, depth=1):
        prefix = "  " * depth
        for step in block:
            if "copy" in step:
                lines.append(f"{prefix}コピー {step['copy']} → {step['output']}")
            elif "call" in step:
                lines.append(f"{prefix}{step['call']}")
            else:
                control = "if_missing" if "if_missing" in step else "for_each"
                lines.append(f"{prefix}{control} {step[control]}")
                display_steps(step["steps"], depth + 1)

    for method in result.get("methods", [result]):
        if "method" in method:
            lines.append(f"{method['method']} {method['meaning']}")
        for name in ("missing_inputs", "unfilled"):
            if name in method:
                lines.append(f"  {name} {method[name]}")
        display(method.get("goals", []), 1)
        if "flow" in method:
            lines.extend(f"  {item}" for item in ranking_lines(method["ranking"]))
            lines.append("  実行順")
            display_steps(method["flow"]["steps"], 2)
            for group in method["flow"].get("memory", {}).get("parallel_groups", ()):
                paths = " / ".join(".".join(str(i + 1) for i in path) for path in group)
                lines.append(f"  並列候補 {paths}")
    return "\n".join(lines)

def ranking_lines(reason):
    labels = {
        "mismatch": "条件に合わない",
        "assumed": "適用時の仮定",
        "met": "満たす条件",
    }
    return [
        (
            f"順位の理由　条件の不一致 {reason['condition_mismatches']}、"
            f"未使用 {reason['unused_stages']} 段、仮定 {reason['assumptions']}、全 {reason['stages']} 段"
        ),
        *[f"{labels[c['status']]}　{c['note']}" for c in reason["applicability"]],
        *[
            f"{'型' if w['kind'] == 'conditional_input_dtype' else '値域'}の警告　{w['call']}　{w['reason']}"
            + (f"（{w['dtype']}、計算上 {w['range']}）" if "range" in w else "")
            + (
                "。候補 " + "／".join(w["alternatives"])
                if w.get("alternatives")
                else ""
            )
            for w in reason.get("numeric_warnings", ())
        ],
        *[
            f"量子化の最大絶対誤差　{entry['call']}　{entry['max_abs_error']:.8g}"
            for entry in reason.get("quantization_bounds", ())
        ],
    ]

def flow_signature(flow):
    steps = []
    for step in flow["steps"]:
        if "copy" in step:
            continue
        if "call" in step:
            steps.append(step["call"])
        elif "if_missing" in step:
            steps.append({"if_missing": flow_signature(step)})
        else:
            steps.append({"for_each": flow_signature(step)})
    return steps

def signature(result):
    if "methods" in result:
        return {
            "status": result["status"],
            "methods": {
                m["method"]: flow_signature(m["flow"])
                if "flow" in m
                else m.get(
                    "missing_inputs", m.get("failed_condition", m.get("unfilled"))
                )
                for m in result["methods"]
            },
        }
    if result["status"] == "ask":
        options = [
            o["info"] if isinstance(o, dict) else o for o in result["ask"]["options"]
        ]
        return {"status": "ask", "about": result["ask"]["about"], "options": options}
    nodes = {}
    for node in result["nodes"]:
        nodes[node["value"]] = [
            f"have:{a['have']}"
            if "have" in a
            else f"{a['label']}>{a['output']['info']}"
            for a in node["made_by"]
        ]
    return {"status": result["status"], "nodes": nodes}

def check(facts, path):
    failures = 0
    for case in json.loads(path.read_text("utf-8")):
        if "goal" in case:
            result = typed_answer(facts, case["goal"], {}, require_arguments=True)
            got = {"status": result["status"]}
            if "flow" in result:
                steps = flow_signature(result["flow"])
                if case.get("direct") and len(steps) != 1:
                    got = {"status": "not_available"}
                else:
                    got["steps"] = steps
        else:
            result = answer(facts, case["q"])
            got = signature(result)
        expected = {k: v for k, v in case.items() if k not in {"q", "goal", "direct"}}
        ok = got == expected
        failures += not ok
        print(f"{'PASS' if ok else 'FAIL'}  {case['q']}")
        if result["cutoff"]:
            print(f"      cutoff {result['cutoff']} {result['cutoff_by_reason']}")
        if not ok:
            print(f"      expected {json.dumps(expected, ensure_ascii=False)}")
            print(f"      got      {json.dumps(got, ensure_ascii=False)}")
    return failures

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("question", nargs="?", help="要求の文")
    group.add_argument(
        "--check",
        type=Path,
        nargs="?",
        const=HERE / "questions.json",
        help="問いと期待する答えの一覧で、答えが変わっていないか確かめる",
    )
    group.add_argument(
        "--record",
        type=Path,
        help="問いの一覧に、いまの答えを期待する答えとして書き込む",
    )
    group.add_argument("--goal", type=Path, help="属性付きの問いを JSON から読む")
    group.add_argument("--next", help="入力値の JSON に続く1段を表示")
    group.add_argument("--previous", help="出力値の JSON を作る1段を表示")
    parser.add_argument(
        "--args", type=Path, help="呼び方IDごとに呼ぶ側の引数を入れた JSON"
    )
    parser.add_argument("--db", type=Path, default=DB)
    parser.add_argument("--summary", action="store_true", help="値ごとに候補を表示する")
    args = parser.parse_args()
    facts = Facts(args.db)
    if args.check:
        sys.exit(1 if check(facts, args.check) else 0)
    if args.record:
        cases = [
            {"q": c["q"]} | signature(answer(facts, c["q"]))
            for c in json.loads(args.record.read_text("utf-8"))
        ]
        args.record.write_text(
            json.dumps(cases, ensure_ascii=False, indent=2) + "\n", "utf-8"
        )
        return
    arguments = json.loads(args.args.read_text("utf-8")) if args.args else {}
    if args.next or args.previous:
        wanted = json.loads(args.next or args.previous)
        facts.validate_value(wanted)
        validate_request(facts, {}, arguments)
        rows = one_step(facts, "next" if args.next else "previous", wanted, arguments)
        print(json.dumps(rows, ensure_ascii=False, indent=2))
        return
    result = (
        typed_answer(facts, json.loads(args.goal.read_text("utf-8")), arguments)
        if args.goal
        else answer(facts, args.question, arguments)
    )
    print(
        summary(result)
        if args.summary
        else json.dumps(result, ensure_ascii=False, indent=2)
    )

if __name__ == "__main__":
    main()
