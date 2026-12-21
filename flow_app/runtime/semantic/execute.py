"""Validate and execute a flow from ask.py, or a flow written using the same row IDs."""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from ask import DB, Facts
from memory_plan import prepare_flow, written_ports
from memory_values import Copies, external_aliases
from numeric import (
    FROM_NUMPY,
    complete,
    cv_same_depth_problem,
    input_problem,
    linked_input_problem,
)
from numeric_audit import assess
from operations import OPERATIONS, PROJECTIONS
from type_conditions import constant, cv_array_dtype
from values import (
    bind_input,
    declared_value,
    effect,
    image_shape,
    public_value,
    trace_origins,
)

def choose_flow(answer, method=None):
    if "steps" in answer:
        return answer
    if "flow" in answer:
        return answer["flow"]
    options = [
        item["flow"]
        for item in answer.get("methods", [])
        if "flow" in item and method in (None, item["method"])
    ]
    if len(options) != 1:
        raise ValueError("実行できる手法を1つ指定してください")
    return options[0]

def check_row(facts, step, types, _fresh_copies, warnings=None, *, pending=False):
    call = facts.calls[step["call"]]
    if call["execution"] is None:
        raise ValueError(f"{call['id']}: 実行記述がない")
    ports = step["inputs"].keys()
    supplied = step.get("args", {}).keys()
    required = {
        name for name, rows in call["ports"].items() if not rows[0]["is_argument"]
    }

    if not required <= ports <= call["ports"].keys():
        missing = sorted(required - ports)
        unknown = sorted(ports - call["ports"].keys())
        raise ValueError(
            f"{call['id']}: 入力ポートが一致しない"
            + (f"（つながっていない入力: {', '.join(missing)}）" if missing else "")
            + (
                f"（無い入力: {', '.join(unknown)}。入力は {', '.join(sorted(call['ports']))}）"
                if unknown
                else ""
            )
        )
    free = {arg["name"] for arg in call["free_args"]}
    optional = {arg["name"] for arg in call["free_args"] if arg.get("optional")}
    bound_args = supplied | (ports - required)
    may_be_pending = call["dtype_args"] if pending else set()
    twice = sorted(ports & supplied)
    unknown_args = sorted(bound_args - free)
    missing_args = sorted(free - bound_args - optional - may_be_pending)
    if twice or unknown_args or missing_args:
        raise ValueError(
            f"{call['id']}: 自由引数 {sorted(free)} は数値指定か値の参照で1回ずつ渡す"
            + (f"（両方で渡している: {', '.join(twice)}）" if twice else "")
            + (f"（無い引数: {', '.join(unknown_args)}）" if unknown_args else "")
            + (f"（渡していない: {', '.join(missing_args)}）" if missing_args else "")
        )
    if extra := sorted(step.get("input_specs", {}).keys() - ports):
        raise ValueError(
            f"{call['id']}: 参照のない入力行が指定されている（{', '.join(extra)}）"
        )
    in_values, selected, bound = {}, {}, {}
    args = call["fixed_args"] | step.get("args", {})
    Copies.check_settings(call["id"], call["execution"], args)
    legacy = set(step.get("copy_inputs", []))
    if legacy - written_ports(call, step):
        raise ValueError(f"{call['id']}: copy_inputs に指定できないポート")
    for port, rows in call["ports"].items():
        if port not in ports:
            continue
        source = step["inputs"][port]
        actual = types[source]
        spec_id = step.get("input_specs", {}).get(port)
        compatible = []
        problem = None
        for spec in rows:
            if spec_id is not None and spec["info_id"] != spec_id:
                continue
            problem = input_problem(spec, actual, args) or problem
            variables = bind_input(facts, spec, actual, bound, args)
            if variables is not None:
                compatible.append((spec, variables))
        if len(compatible) != 1:
            if problem:
                raise ValueError(f"{call['id']}: {problem}")
            raise ValueError(
                f"{call['id']}.{port}: {public_value(actual)} が前提と一致しないか、入力行が複数ある"
            )
        spec, bound = compatible[0]
        in_values[port] = actual
        selected[port] = spec
    if problem := linked_input_problem(call, in_values, selected, args, warnings):
        raise ValueError(f"{call['id']}: {problem}")
    if problem := cv_same_depth_problem(call, in_values, args):
        raise ValueError(f"{call['id']}: {problem}")
    origins = trace_origins(
        call, in_values, step["inputs"], tuple(sorted(step["outputs"]))
    )
    for name, p_id in step["outputs"].items():
        p = facts.output_by_id[p_id]
        if p["call_id"] != call["id"] or name in types:
            raise ValueError(
                f"{call['id']}: 出力行または保存先が一致しない {p_id}, {name}"
            )
        result_type = effect(
            p,
            in_values,
            bound,
            selected,
            facts=facts,
            call=call,
            args=args,
            warnings=warnings,
        )
        if result_type is None:
            raise ValueError(f"{p_id}: この入力では有効な出力にならない")
        if links := origins.get(p["port"]):
            result_type["_lineage"] = links
        facts.validate_value(result_type)
        types[name] = result_type

def verify_block(facts, steps, types, warnings=None, *, pending=False):
    for step in steps:
        if "copy" in step:
            output = step["output"]
            if output in types:
                raise ValueError(f"コピーの保存先が既存の値と重なっている {output}")
            types[output] = types[step["copy"]]
            continue
        if "call" in step:
            check_row(facts, step, types, None, warnings, pending=pending)
        elif "if_missing" in step:
            name = step["if_missing"]
            t = types[name]
            if t["attrs"].get("availability") != "present":
                raise ValueError(f"{name}: 分岐する入力に availability=present が必要")
            missing = t | {"attrs": t["attrs"] | {"availability": "missing"}}
            branch = verify_block(
                facts, step["steps"], types | {name: missing}, warnings, pending=pending
            )
            if step["result"] not in branch:
                raise ValueError(f"{name}: 分岐結果が未定義")
        elif "for_each" in step:
            source = types[step["for_each"]]
            item = (
                declared_value(facts, step["item_value"])
                if warnings is not None
                else complete(facts, step["item_value"])
            )
            collected = complete(facts, step["value"])
            facts.validate_value(item)
            facts.validate_value(collected)
            if (
                source["unit"] != "batch"
                or item["unit"] is None
                or collected["unit"] != "batch"
            ):
                raise ValueError("反復には集合と、その要素の値が必要")
            if step["item"] in types or step["collect"] in types:
                raise ValueError("反復の要素・出力名が既存の値と重なっている")
            branch = verify_block(
                facts,
                step["steps"],
                types | {step["item"]: item},
                warnings,
                pending=pending,
            )
            if step["yield"] not in branch:
                raise ValueError("反復結果が未定義")
            types[step["collect"]] = collected
        else:
            raise ValueError(f"不明な制御行 {step}")
    return types

def validate(facts, flow, *, warnings=None, pending=True, memory=None):
    planned = prepare_flow(facts, flow, report=memory)
    return validate_prepared(facts, planned, warnings, pending)

def validate_prepared(facts, flow, warnings, pending):
    for spec in flow["inputs"].values():
        facts.validate_value(spec)
    declare = declared_value if warnings is not None else complete
    types = verify_block(
        facts,
        flow["steps"],
        {name: declare(facts, spec) for name, spec in flow["inputs"].items()},
        warnings,
        pending=pending,
    )
    for ref in flow.get("results", {}).values():
        if ref not in types:
            raise ValueError(f"出力が未定義 {ref}")
    return public_value(types[flow["result"]])

def array_spec(array):
    spec = {
        "dtype": FROM_NUMPY.get(array.dtype, str(array.dtype)),
        "shape": array.shape,
        "continuous": array.flags.c_contiguous,
    }
    if getattr(array, "wrap_channels", None) is False:
        spec.update(channels=1, dims=array.ndim)
    if spec["dtype"] == "s64" and array.size:
        spec.update(range=(int(array.min()), int(array.max())), measured_range=True)
    return spec

def argument_spec(value):
    if isinstance(value, np.ndarray):
        return array_spec(value)
    if (
        isinstance(value, (list, tuple))
        and value
        and all(isinstance(item, np.ndarray) for item in value)
    ):
        members = [array_spec(item) for item in value]
        first = members[0]
        if all(member == first for member in members):
            return first
    return None

def lut_mat_continuous(table, spec):

    if (
        spec["continuous"]
        or not table.dtype.isnative
        or spec["dtype"] == "s64"
        and cv_array_dtype(spec) == "s32"
    ):
        return True
    shape, strides = table.shape, table.strides
    if any(
        size > 1 and stride < minimum
        for size, stride, minimum in zip(
            shape, strides, (*strides[1:], table.itemsize), strict=True
        )
    ):
        return True
    if shape and shape[-1] > 1 and strides[-1] != table.itemsize:
        return True
    return (
        len(shape) == 3
        and spec.get("dims", 2) == 2
        and (strides[-2] != table.itemsize * shape[-1])
    )

def opencv_arg(value):

    if (
        isinstance(value, list)
        and value
        and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in value)
    ):
        return tuple(value)
    return value

def run_row(facts, step, objects, copies, audit=None):
    call = facts.calls[step["call"]]
    execution = call["execution"]
    kwargs = {port: objects[name] for port, name in step["inputs"].items()}
    for port in written_ports(call, step) - set(execution.get("writeback", ())):
        if needs_writable_array(kwargs[port], opencv=call["kind"] == "opencv"):
            kwargs[port] = copies.clone(kwargs[port])
            if copies.report is not None:
                copies.report.append(
                    {"call": call["id"], "port": port, "reason": "writable_layout"}
                )
    kwargs.update(
        {
            key: opencv_arg(constant(arg))
            if call["kind"] == "opencv"
            else constant(arg)
            for key, arg in (call["fixed_args"] | step.get("args", {})).items()
        }
    )
    for port in execution.get("private_inputs", ()):
        kwargs[port] = copies.clone(kwargs[port])
    receiver = execution.get("receiver")
    resource = execution.get("artifact")
    if execution.get("base_method"):
        resource = {"base": execution["base_method"]}
    if execution.get("default_receiver"):
        owner = call["python_name"].removeprefix("cv2.").rsplit(".", 1)[0]
        if not owner.isidentifier() or owner.startswith("_"):
            raise ValueError("公開設定型が必要です")
        factory = getattr(cv2, owner)
        receiver_obj = factory()
        copies.remember(receiver_obj, factory, {})
    else:
        receiver_obj = kwargs.pop(receiver) if receiver else None
    if receiver:
        method = call["python_name"].rsplit(".", 1)[1]
        if execution.get("isolated"):
            receiver_obj = copies.fork(receiver_obj)
        fn = Copies.method(receiver_obj, method, resource)
    elif call["kind"] == "opencv":
        fn = cv2
        for part in call["python_name"].removeprefix("cv2.").split("."):
            if not part.isidentifier() or part.startswith("_"):
                raise ValueError(f"公開 API 名ではありません: {part}")
            fn = getattr(fn, part)
    else:
        fn = OPERATIONS[call["python_name"]]
    ports = execution["returns"]
    specs = step.get("input_specs", {})
    refs = {
        port: next((row for row in rows if row["info_id"] == specs.get(port)), rows[0])
        for port, rows in call["ports"].items()
        if port in step["inputs"]
    }
    each = next((port for port, row in refs.items() if row["applies"] == "each"), None)
    outputs = [facts.output_by_id[p_id] for p_id in step["outputs"].values()]
    preserving = [p for p in outputs if p.get("when_dtype")]

    def call_once(args):
        Copies.check_settings(call["id"], execution, args)
        copies.check_layout(call["id"], execution, receiver_obj, args)
        if call["checks_runtime_dtype"]:
            actual = {
                port: spec for port in refs if (spec := argument_spec(args.get(port)))
            }
            if call["python_name"] == "cv2.LUT" and "lut" in actual:
                table = actual["lut"]
                table["continuous"] = lut_mat_continuous(args["lut"], table)
            for port, spec in actual.items():
                if problem := input_problem(refs[port], spec, args, actual):
                    raise ValueError(f"{call['id']}: {problem}")
            if problem := cv_same_depth_problem(call, actual, args):
                raise ValueError(f"{call['id']}: {problem}")
        if names := execution.get("matrices"):
            a, b = (args[n] for n in names)
            if (
                a.ndim != 2
                or b.ndim != 2
                or a.shape[1] != b.shape[1]
                or a.dtype != b.dtype
            ):
                raise ValueError(f"{call['id']}: 記述子の列数または型が異なります")
        if names := execution.get("equal_images"):
            a, b = (args[n] for n in names)
            height, width = execution["minimum"]
            if (
                a.shape != b.shape
                or a.ndim != 2
                or a.shape[0] < height
                or a.shape[1] < width
            ):
                raise ValueError(
                    f"{call['id']}: 同じ大きさで幅{width}・高さ{height}以上の濃淡画像が必要です"
                )
        for name, required in execution.get("requires_settings", {}).items():
            if getattr(receiver_obj, name)() != required:
                raise ValueError(f"{call['id']}: {name} は {required} が必要です")
        for port in execution.get("finite_inputs", ()):
            if not np.isfinite(args[port]).all():
                raise ValueError(f"{call['id']}: {port} に非有限値があります")
        if names := execution.get("size_matches"):
            size, canvas = (args[n] for n in names)
            if tuple(size) != canvas.shape[:2][::-1]:
                raise ValueError(f"{call['id']}: 寸法と画像の大きさが異なります")
        if (names := execution.get("same_grid")) and len(
            {tuple(args[key].shape[:2]) for key in names}
        ) != 1:
            raise ValueError(f"{call['id']}: 入力の画素数と配置が異なります")
        if names := execution.get("match_indices"):
            a, b, matches = (args[n] for n in names)
            for row in matches:
                for m in row if isinstance(row, (tuple, list)) else (row,):
                    if not (0 <= m.queryIdx < len(a) and 0 <= m.trainIdx < len(b)):
                        raise ValueError(
                            f"{call['id']}: 対応の添字が特徴点列の範囲外です"
                        )

        for dest, source in execution.get("aligned_outputs", {}).items():
            src = args[source]
            if src.size:
                buffer = np.empty(src.nbytes + 63, dtype=np.uint8)
                offset = -buffer.ctypes.data % 64
                view = buffer[offset : offset + src.nbytes].view(src.dtype)
                args = {**args, dest: view.reshape(src.shape)}
        args, fields = Copies.fields(execution, args)
        absent = execution.get("on_no_rows")
        if absent and not len(args[absent["input"]]):
            raw = dict(absent["outputs"])
            result = None
        else:
            with copies.artifact(resource, args) as (actual, stored):
                result = fn(**actual)
            Copies.verify_columns(execution, receiver_obj, args)
            returned = () if not ports else (result,) if len(ports) == 1 else result
            raw = dict(zip(ports, returned, strict=True))
            raw.update(stored)
        Copies.convert_bytes(execution, raw)
        if any(not raw[key] for key in execution.get("require_result", ())):
            raise ValueError(f"{call['id']}: 取得結果が空でした")
        raw.update(
            {
                key: args[name]
                for key, name in execution.get("private_outputs", {}).items()
            }
        )
        for port in execution.get("finite_outputs", ()):
            if raw[port] is None or not np.isfinite(raw[port]).all():
                raise ValueError(f"{call['id']}: {port} で有限の値を計算できません")
        for port, (shape, dtype) in execution.get("empty_arrays", {}).items():
            item = raw[port]
            if item is None or not len(item):
                raw[port] = np.empty(shape, dtype=dtype)
        if source := execution.get("row_source"):
            count = len(args[source])
            for port, (tail, dtype) in execution["row_layouts"].items():
                shape = (count, *tail)
                if not count and raw[port] is None:
                    raw[port] = np.empty(shape, dtype=dtype)
                data = raw[port]
                if data is None or data.shape != shape or data.dtype != np.dtype(dtype):
                    raise ValueError(
                        f"{call['id']}: {port} の形状または型が測定結果と異なります"
                    )
        if rows := execution.get("rows"):
            matrix, series, columns, dtype = rows
            if raw[matrix] is None and not raw[series]:
                raw[matrix] = np.empty((0, columns), dtype=dtype)
            data = raw[matrix]
            if (
                data is None
                or data.shape != (len(raw[series]), columns)
                or data.dtype != np.dtype(dtype)
            ):
                raise ValueError(
                    f"{call['id']}: {matrix} の型・形状が {series} と一致しません"
                )
        raw.update(
            (output, args[port])
            for output, port in execution.get("argument_outputs", {}).items()
        )
        if execution.get("receiver_output"):
            raw[execution["receiver_output"]] = receiver_obj
            copies.transition(receiver_obj, method, args, resource)
        if execution.get("factory") or (
            not receiver and isinstance(result, cv2.Algorithm) and not step["inputs"]
        ):
            copies.remember(result, fn, args, fields)
        for provided in preserving:
            source = args[provided["when_port"]]
            result = raw[provided["port"]]
            dtype = provided["when_dtype"]
            if (
                not isinstance(source, np.ndarray)
                or not isinstance(result, np.ndarray)
                or FROM_NUMPY.get(source.dtype) != dtype
                or FROM_NUMPY.get(result.dtype) != dtype
                or result.shape
                != image_shape(
                    provided["info_id"],
                    {"shape": source.shape},
                    opencv=call["kind"] == "opencv",
                )
            ):
                raise ValueError(f"{provided['id']}: 入力画像の形と型を保持しなかった")
        if audit is not None:
            checked = set()
            for provided in outputs:
                port, rule = provided["port"], provided.get("numeric_rule")
                if not rule or port in checked:
                    continue
                checked.add(port)
                if entry := assess(call, rule, args, raw.get(port)):
                    audit.append({"call": call["id"], "output": provided["id"]} | entry)
        return raw

    def project(raw, p):
        names = p["port"].split(",")
        contents = tuple(raw[name.strip()] for name in names)
        if projection := p["projection"]:
            return PROJECTIONS[projection](*contents)
        return contents[0] if len(contents) == 1 else contents

    if each:
        raw = [call_once(kwargs | {each: item}) for item in kwargs[each]]
        for name, p_id in step["outputs"].items():
            objects[name] = [project(r, facts.output_by_id[p_id]) for r in raw]
    else:
        raw = call_once(kwargs)
        for name, p_id in step["outputs"].items():
            objects[name] = project(raw, facts.output_by_id[p_id])

def needs_writable_array(obj, *, opencv):
    if isinstance(obj, (list, tuple)):
        return any(needs_writable_array(item, opencv=opencv) for item in obj)
    if not isinstance(obj, np.ndarray):
        return False
    if not obj.flags.writeable:
        return True
    if not opencv or obj.flags.c_contiguous or not obj.size:
        return False
    sizes, strides = obj.shape, obj.strides
    if any(
        size > 1 and stride < minimum
        for size, stride, minimum in zip(
            sizes, strides, (*strides[1:], obj.itemsize), strict=True
        )
    ):
        return True
    if sizes[-1] > 1 and strides[-1] != obj.itemsize:
        return True
    return (
        obj.ndim == 3
        and getattr(obj, "wrap_channels", None) is not False
        and sizes[-1] <= 512
        and strides[-2] != obj.itemsize * sizes[-1]
    )

def run_block(facts, steps, objects, copies, audit=None):
    for step in steps:
        if "copy" in step:
            objects[step["output"]] = copies.clone(
                objects[step["copy"]], policy=step.get("policy")
            )
        elif "call" in step:
            run_row(facts, step, objects, copies, audit)
        elif "if_missing" in step:
            if objects.get(step["if_missing"]) is None:
                local = dict(objects)
                result = run_block(facts, step["steps"], local, copies, audit)
                return result if result else (local[step["result"]],)
        else:
            batch = []
            for index, item in enumerate(objects[step["for_each"]]):
                local = objects | {
                    step["item"]: (index, item)
                    if step.get("enumerate", False)
                    else item
                }
                early = run_block(facts, step["steps"], local, copies, audit)
                if early:
                    return early
                batch.append(local[step["yield"]])
            objects[step["collect"]] = batch
    return None

def run_flow(facts, flow, inputs, report=None):
    static = [] if report is not None else None
    memory = {} if report is not None else None
    flow = plan_for_inputs(facts, flow, inputs, memory)
    validate_prepared(facts, flow, static, False)
    audit = [] if report is not None else None
    runtime_copies = [] if report is not None else None
    early, objects = run_validated(
        facts, flow, inputs, audit, prepared=True, runtime_copies=runtime_copies
    )
    if report is not None:
        memory["runtime_copies"] = runtime_copies
        report.update(diagnostic_report(static), numeric_checks=audit, memory=memory)
    return early, objects

def diagnostic_report(diagnostics):
    return {
        "warnings": [
            item for item in diagnostics if item["kind"] != "quantization_bound"
        ],
        "quantization_bounds": [
            item for item in diagnostics if item["kind"] == "quantization_bound"
        ],
    }

def plan_for_inputs(facts, flow, inputs, memory=None):
    supplied = {name: inputs[name] for name in flow["inputs"] if name in inputs}
    return prepare_flow(
        facts, flow, external_aliases=external_aliases(supplied), report=memory
    )

def run_validated(
    facts, flow, inputs, audit=None, *, prepared=False, runtime_copies=None
):
    """Apply an already validated flow to one input set, checking runtime types."""
    if not prepared:
        flow = plan_for_inputs(facts, flow, inputs)
    optional = {step["if_missing"] for step in flow["steps"] if "if_missing" in step}
    objects = {
        name: inputs.get(name) if name in optional else inputs[name]
        for name in flow["inputs"]
    }
    for name, spec in flow["inputs"].items():
        obj = objects[name]
        if (members := spec.get("item_dtypes")) is not None and obj is not None:
            if not isinstance(obj, (tuple, list)) or len(obj) != len(members):
                raise ValueError(f"{name}: item_dtypes と同じ要素数の配列集合が必要")
            for index, (expected, item) in enumerate(zip(members, obj, strict=True)):
                if expected is not None and (
                    not isinstance(item, np.ndarray)
                    or FROM_NUMPY.get(item.dtype) != expected
                ):
                    raise ValueError(f"{name}[{index}]: dtype={expected} の配列が必要")
        if (
            spec.get("shape") is not None
            and isinstance(obj, np.ndarray)
            and (tuple(spec["shape"]) != obj.shape)
        ):
            raise ValueError(
                f"{name}: shape={spec['shape']} が必要。実際は {obj.shape}"
            )
        if (
            spec.get("dtype")
            and isinstance(obj, np.ndarray)
            and FROM_NUMPY.get(obj.dtype) != spec["dtype"]
        ):
            raise ValueError(
                f"{name}: dtype={spec['dtype']} が必要。実際の dtype={obj.dtype}"
            )
    early = run_block(facts, flow["steps"], objects, Copies(runtime_copies), audit)
    return early, objects

def execute(facts, flow, inputs, *, report=None):
    early, objects = run_flow(facts, flow, inputs, report)
    return early[0] if early else objects[flow["result"]]

def execute_outputs(facts, flow, inputs, *, report=None):
    early, objects = run_flow(facts, flow, inputs, report)
    if early:
        raise ValueError("早期終了のある手法は単一の結果を返す")
    return {name: objects[ref] for name, ref in flow["results"].items()}

def json_result(value):
    if isinstance(value, cv2.KeyPoint):
        return {
            k: getattr(value, k)
            for k in ("pt", "size", "angle", "response", "octave", "class_id")
        }
    if isinstance(value, cv2.DMatch):
        return {
            k: getattr(value, k) for k in ("queryIdx", "trainIdx", "imgIdx", "distance")
        }
    if isinstance(value, np.ndarray):
        return value.tolist()
    if isinstance(value, np.generic):
        return value.item()
    raise TypeError(type(value).__name__)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("flow", type=Path, help="ask.py の JSON 出力、またはフロー本体")
    parser.add_argument(
        "inputs", type=Path, nargs="?", help="入力の JSON または NumPy .npz"
    )
    parser.add_argument("--method", help="候補が複数の場合に選ぶ手法ID")
    parser.add_argument("--db", type=Path, default=DB)
    args = parser.parse_args()
    facts = Facts(args.db)
    flow = choose_flow(json.loads(args.flow.read_text("utf-8")), args.method)
    if not args.inputs:
        warnings = []
        memory = {}
        result = validate(facts, flow, warnings=warnings, memory=memory)
        print(
            json.dumps(
                {"value": result, "memory": memory} | diagnostic_report(warnings),
                ensure_ascii=False,
            )
        )
        return
    if args.inputs.suffix == ".npz":
        with np.load(args.inputs, allow_pickle=False) as arrays:
            inputs = dict(arrays)
    else:
        inputs = json.loads(args.inputs.read_text("utf-8"))
    report = {}
    run = execute_outputs if "results" in flow else execute
    report["result"] = run(facts, flow, inputs, report=report)
    print(json.dumps(report, ensure_ascii=False, default=json_result))

if __name__ == "__main__":
    main()
