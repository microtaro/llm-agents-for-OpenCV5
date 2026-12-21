"""Freeze a checked flow and the exact OpenCV call rows it uses as a Python ZIP.

The planner runs here once. The recipient needs numpy and OpenCV, no service,
database, AI account, sample answers or access to the original project.
"""

import ast
import hashlib
import inspect
import io
import json
import re
from dataclasses import dataclass
from importlib.metadata import version
from pathlib import Path, PurePosixPath, PureWindowsPath
from pprint import pformat
from zipfile import ZIP_DEFLATED, ZipFile

import numpy as np
from agent_app.errors import invalid
from agent_app.images import SUFFIXES

from ..table import table
from . import (
    check,
    experiments,
    export_words,
    image_pixels,
    portable,
    portable_verify,
    program_actions,
    runner,
    supplement_child,
)

def _json(value):
    return json.dumps(
        value, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False
    )

def _safe(path):
    if (
        not isinstance(path, str)
        or not path
        or "\\" in path
        or ":" in path
        or "\x00" in path
    ):
        return False
    return (
        not PureWindowsPath(path).drive
        and all(
            part not in ("", ".", "..") and part == part.rstrip(". ")
            for part in path.split("/")
        )
        and not PurePosixPath(path).is_absolute()
    )

def _frozen_inputs(db, dataset, flow, files):
    image = runner.image_input(flow)
    contracts = {}
    for i, (name, spec) in enumerate(flow["inputs"].items()):
        is_path = table.is_path_kind(table.facts(), spec.get("info"))
        contract = check.input_spec(spec) | {"path": is_path}
        contracts[name] = contract
        if name == image:
            continue
        if "value" not in spec:
            raise invalid(f"inputs.{name}: missing fixed value")
        val = spec["value"]
        if spec.get("info") == "roi_rect":
            contract["value"] = table.roi_value(val)
        elif isinstance(val, str):
            if runner._names_an_image(val):
                path = runner.image_path(db, runner.fixed_image(db, dataset, val))
            else:
                path = table.readable(val)

                if not path.is_file() or path.suffix.lower() not in SUFFIXES | {".npy"}:
                    raise invalid(
                        f"inputs.{name}: only image or array references are portable"
                    )
                table.input_value(val, {} if is_path else contract)
            suffix = path.suffix.lower()
            if suffix not in SUFFIXES | {".npy", ".webp", ".tiff", ".tif"}:
                raise invalid(f"inputs.{name}: unsupported file format")
            key = f"refs/input_{i:03d}{suffix}"
            files[key] = path.read_bytes()
            contract["file"] = key
        elif isinstance(val, list):
            binary = io.BytesIO()
            np.save(binary, table.input_value(val, contract), allow_pickle=False)
            key = f"refs/input_{i:03d}.npy"
            files[key] = binary.getvalue()
            contract["file"] = key
        else:
            contract["value"] = val
    return contracts, image

def _plan(flow):
    from values import declared_value

    f = table.facts()
    flow = check.runnable(flow)
    types = {name: declared_value(f, spec) for name, spec in flow["inputs"].items()}
    segments = []
    for index, segment in enumerate(check.segments(flow)):
        if check.stands_alone(segment):
            run = [segment]
        else:
            run = check.prepared(f, flow, index, types)["steps"]
        check.verify(f, run, types, [], pending=False)
        segments.append(run)
    return segments

def _rows(steps, calls, outputs):
    """Only the referenced rows and runtime predicates. No copy of semantic.sqlite3."""
    f = table.facts()
    for step in steps:
        if "steps" in step:
            _rows(step["steps"], calls, outputs)
        if "call" not in step:
            continue
        key = step["call"]
        row = f.calls[key]
        calls[key] = {
            name: row[name]
            for name in (
                "id",
                "execution",
                "kind",
                "fixed_args",
                "python_name",
                "checks_runtime_dtype",
                "numeric_rule",
                "ports",
            )
        }
        for output in step["outputs"].values():
            outputs[output] = {
                k: f.output_by_id[output][k]
                for k in (
                    "id",
                    "port",
                    "projection",
                    "info_id",
                    "when_port",
                    "when_dtype",
                )
            }

def _definitions(functions):
    """Select definitions by name. A server can outlive edits to a module.
    Its loaded functions' line numbers may point at entirely different
    statements on disk. Read each source file once per export."""
    modules = {}
    for fn in functions:
        path = Path(inspect.getfile(fn))
        if path not in modules:
            source = path.read_text(encoding="utf-8")
            lines = source.splitlines(keepends=True)
            definitions = {}
            for node in ast.parse(source, filename=str(path)).body:
                if isinstance(node, ast.FunctionDef):
                    start = (
                        node.decorator_list[0] if node.decorator_list else node
                    ).lineno
                    definitions[node.name] = "".join(lines[start - 1 : node.end_lineno])
            modules[path] = definitions
        block = modules[path].get(fn.__name__)
        if not block:
            raise invalid(f"Python export cannot find {fn.__name__} in {path.name}")
        yield block

def _compile_sources(script, files):
    """Fail here if a generated module would not even import."""
    for name, data in [("pipeline.py", script), *files.items()]:
        if not name.endswith(".py"):
            continue
        try:
            compile(data, name, "exec", dont_inherit=True)
        except (SyntaxError, ValueError) as exc:
            raise invalid(f"Python export: {name}: {exc}") from exc

def _modules(files):

    import execute
    import memory_plan
    import type_conditions
    import values

    for module in (
        "numeric",
        "numeric_audit",
        "type_conditions",
        "operations",
        "memory_values",
        "model_assets",
    ):
        source = (table.SEMANTIC / (module + ".py")).read_text(encoding="utf-8")
        source = re.sub(
            r"(?m)^from (operations|numeric|type_conditions) import ",
            r"from .\1 import ",
            source,
        )
        if module == "memory_values":
            source = source.replace("import model_assets", "from . import model_assets")
        if module == "type_conditions":
            source += (
                f"\nCHANNELS_BY_INFO.update({type_conditions.CHANNELS_BY_INFO!r})\n"
            )
        files[module + ".py"] = source
    files["__init__.py"] = ""
    files["image_pixels.py"] = inspect.getsource(image_pixels)
    files["portable.py"] = inspect.getsource(portable)
    header = """import threading
import cv2
import numpy as np
from .operations import OPERATIONS, PROJECTIONS
from .memory_values import Copies
from .numeric import FROM_NUMPY, cv_same_depth_problem, input_problem
from .numeric_audit import assess
from .type_conditions import constant, cv_array_dtype, CHANNELS_BY_INFO, port_value
"""
    functions = [
        table.in_fresh_thread,
        memory_plan.written_ports,
        values.image_shape,
        execute.json_result,
        execute.array_spec,
        execute.argument_spec,
        execute.lut_mat_continuous,
        execute.opencv_arg,
        execute.needs_writable_array,
        execute.run_row,
        execute.run_block,
    ]
    files["engine.py"] = header + "\n\n".join(_definitions(functions))
    files["engine.py"] += "\n\n" + next(_definitions([runner._check_inputs])).replace(
        "def _check_inputs(", "def check_inputs("
    ).replace("    import execute\n", "").replace("execute.FROM_NUMPY", "FROM_NUMPY")

def _comment(text):
    return " ".join(str(text or "").splitlines()).replace("\x00", "").strip()

def _script(package, flow, segments, words, names, attrs):
    def comment(text):
        return _comment(words.get(text, text))

    lines = [
        '"""Import run(image) or use python pipeline.py IMAGE -o result."""',
        f"from {package}.portable import Execution, main",
        f"from {package}.engine import in_fresh_thread",
        "",
        "",
        "def run(image):",
        '    """Return the named outputs as arrays, numbers and objects."""',
        "    return in_fresh_thread(lambda: _process(image))",
        "",
        "",
        "def _process(image):",
        "    ctx = Execution(image)",
        "    v = ctx.values",
    ]
    parts = {ref: s for s in flow.get("sections", []) for ref in s.get("steps", [])}
    previous = None
    for index, segment in enumerate(segments):
        if index > 0 and segment and not check.stands_alone(segment[0]):
            lines.append("    ctx.separate()")
        for step in segment:
            refs = check.step_refs(step)
            section = next((parts[r] for r in refs if r in parts), None)
            if section and section != previous:
                lines.extend(
                    [
                        "",
                        "    # " + comment(section.get("name")),
                        "    # " + comment(section.get("does")),
                    ]
                )
                previous = section
            if check.is_declare(step):
                lines.append(f"    v[{step['output']!r}] = v[{step['declare']!r}]")
            elif check.is_code(step):
                ports = {r: step["outputs"][r].get("name") for r in refs}
                lines.extend(
                    [
                        "    # " + comment(step.get("does")),
                        f"    ctx.supplement({step['code']!r}, {step['inputs']!r}, {step.get('args', {})!r}, {ports!r})",
                    ]
                )
            else:
                if "call" in step:
                    target = table.facts().calls[step["call"]]["python_name"]
                    lines.append("    # " + _comment(target + " → " + ", ".join(refs)))
                literal = pformat(step, width=92, sort_dicts=False).replace(
                    "\n", "\n        "
                )
                if "call" in step or "copy" in step:
                    lines.append("    ctx.block([" + literal + "])")
                else:
                    lines.extend(
                        [
                            "    early = ctx.block([" + literal + "])",
                            "    if early is not None:",
                            "        return {'result': early[0]}",
                        ]
                    )
    results = flow.get("results") or {"result": flow["result"]}
    lines.extend(
        [
            "",
            "    return {",
            *(f"        {name!r}: v[{ref!r}]," for name, ref in results.items()),
            "    }",
        ]
    )

    entry = "run"
    if any(key != title for key, title in names.items()):
        entry = "run_named"
        lines.extend(
            [
                "",
                "",
                "def run_named(image):",
                f"    from {package}.portable import named_outputs",
                f"    return named_outputs(run(image), {names!r}, {attrs!r})",
            ]
        )
    lines.extend(["", "", 'if __name__ == "__main__":', f"    main({entry})", ""])
    return "\n".join(lines)

def build(db, dataset, write, revision, run=None, *, en=False):
    moved = []
    recorded = {}
    if run:
        if write or revision:
            raise invalid("Choose one run or one version")
        flow = experiments._ran_flow(db, dataset, run)
        record = db.one(
            "SELECT * FROM flow_runs WHERE dataset_id=? AND id=?", (dataset, run)
        )
        write, revision = record["write_id"], record["revision"]
        recorded = json.loads(record["settings_json"] or "{}")
        if record["trial_id"]:
            trial = experiments._trial_run(db, dataset, record["trial_id"], run)
            moved = trial.get("moved", [])
    else:
        flow = experiments.source(db, dataset, write, revision)
    program_actions.PYTHON.require(
        program_actions.program(db, dataset, flow, action=program_actions.PYTHON)
    )
    digest = hashlib.sha256(_json(flow).encode()).hexdigest()
    package = "flow_" + digest[:12]
    files = {}
    _modules(files)
    if en:
        files = {k: export_words.english_runtime(v) for k, v in files.items()}
    inputs, image = _frozen_inputs(db, dataset, flow, files)
    segments = _plan(flow)
    calls, outputs = {}, {}
    for segment in segments:
        _rows(segment, calls, outputs)
    code = flow.get("files") or {}
    if code:
        files["supplement_child.py"] = inspect.getsource(supplement_child)
    code_paths = set()
    for path, text in code.items():
        if (
            not _safe(path)
            or path.casefold() in code_paths
            or not isinstance(text, str)
        ):
            raise invalid("A supplement file name or content is not portable")
        code_paths.add(path.casefold())
        files["steps_src/" + path] = text
    if en:
        for row in calls.values():
            row["ports"] = export_words.english_ports(row["ports"])
    files["contracts.json"] = _json(
        {
            "inputs": inputs,
            "image": image,
            "facts": {"calls": calls, "output_by_id": outputs},
        }
    )
    words, attributes = export_words.example_words(db, dataset, en)
    names = export_words.output_names(flow.get("results") or ["result"], words)
    script = _script(package, flow, segments, words, names, attributes)
    verifier = inspect.getsource(portable_verify) if run else None
    _compile_sources(script, files | ({"verify.py": verifier} if verifier else {}))
    models = {
        model["file"]: {k: model[k] for k in ("sha256", "size", "url")}
        for row in calls.values()
        for model in (row["execution"] or {}).get("models", {}).values()
    }
    current = runner.settings_now()
    fields = (
        "opencv",
        "opencv_wheel",
        "opencv_commit",
        "table_release",
        "table_sha256",
        "numpy",
        "python",
    )
    changed = recorded and any(
        recorded.get(k, current[k]) != current[k]
        for k in ("opencv", "opencv_wheel", "table_sha256", "numpy")
    )
    changes = "\n".join(
        f"- {v['at']} {v['arg']} {v.get('was', '—')} → {v['value']}" for v in moved
    )
    info = _ExportInfo(
        revision=revision,
        write=write,
        changes=changes,
        image=image,
        path_only=inputs[image]["path"],
        names=names,
        fixed_count=len(inputs) - 1,
        file_count=len(code),
        digest=digest,
        run=run,
        models=bool(models),
        changed=bool(changed),
    )
    readme = _readme_en(info) if en else _readme_ja(info)
    result = io.BytesIO()
    with ZipFile(result, "w", compression=ZIP_DEFLATED) as archive:
        if models:
            archive.writestr("models.json", _json(models))
        archive.writestr("pipeline.py", script)
        if verifier:
            archive.writestr("verify.py", verifier)
        archive.writestr("flow.json", _json(flow))
        archive.writestr(
            "source.json",
            _json(
                {
                    "sha256": digest,
                    "export_environment": {k: current[k] for k in fields},
                    "run_environment": {
                        k: recorded[k] for k in fields if k in recorded
                    },
                    "write": write,
                    "revision": revision,
                    "run": run,
                    "moved": moved,
                    "fixed_files": [v["file"] for v in inputs.values() if "file" in v],
                }
            ),
        )
        archive.writestr("README.md", readme)
        archive.writestr(
            "requirements.txt",
            "".join(
                f"{name}=={version(name)}\n"
                for name in ("numpy", "opencv-python-headless")
            ),
        )
        for path, content in files.items():
            archive.writestr(package + "/" + path, content)
    return package + ".zip", result.getvalue()

@dataclass(frozen=True)
class _ExportInfo:
    revision: int | None
    write: int | None
    changes: str
    image: str
    path_only: bool
    names: dict[str, str]
    fixed_count: int
    file_count: int
    digest: str
    run: str | None
    models: bool
    changed: bool

def _readme_ja(info: _ExportInfo):
    changes = info.changes
    label = f"第{info.revision}版" if info.revision else f"下書き {info.write}"
    if changes:
        label += " の試行値"
        changes = (
            "試した値で実行します。工程の説明や計画にある元の数値は書き換えていません。\n\n"
            + changes
            + "\n"
        )
    readme = f"""# OpenCV フロー・{label}

{changes}
Python 3.12 以降。展開した場所で次のコマンドを実行します。

    python -m pip install -r requirements.txt
    python pipeline.py input.png -o result

複数枚は python pipeline.py a.png b.png -o result と指定できます。
結果は results.json に保存します。配列は .npy に保存し、対応する画像には PNG も付きます。

## ほかのプログラムから呼ぶ

    from pipeline import run
    outputs = run("input.png")
    print(outputs.keys())

入力 {info.image!r} はファイルのパス{"です。" if info.path_only else "または OpenCV で読み込んだ NumPy 配列です。カラーは BGR 順です。"}
画像を配列として読み込む際は、深度とチャンネルを保ったまま EXIF の向きに合わせます。NumPy 配列で直接渡す場合は表示と同じ向きにしてください。ファイルパスを受け取る処理では各関数の読み込み設定に従います。
出力キーは {list(info.names)!r} です。
実行する処理と引数は pipeline.py にあります。flow.json は書き出した時点の構成です。
同梱の固定入力は {info.fixed_count} 件、補助ファイルは {info.file_count} 件です。
補助コードも実行されるため、内容を確認したうえで使ってください。
外部に渡す場合は refs 内の固定入力とコードも渡すことになります。
アプリのデータベース、AI、ネットワーク接続は実行時に不要です。
実験と同じ条件で結果を確かめてからお使いください。

Flow SHA-256  {info.digest}
"""
    if info.run:
        readme += f"""
## 保存済みの実験と照合する

アプリの同じ実験（{info.run}）で「全件を保存」を押し、結果 ZIP を取得します。
結果 ZIP は展開せずに指定します。images は元の入力画像を入れたフォルダーです。

    python verify.py results.zip images

画像ファイルの SHA-256 で入力を照合し、比較先の全件で処理を実行し直します。
保存時のファイル名は変えても構いません。サブフォルダーは検索しません。
配列の型、形、各要素と JSON の値を比較します。浮動小数も許容誤差なしで比較します。
不一致、入力不足、処理失敗、保存の省略があれば該当画像を表示し、終了コードを 0 以外にします。
保存した出力の再現を確かめる機能です。処理が目的に合っているかは別途確認してください。
"""
    if info.models:
        readme += """
## この処理に必要なモデル

重みはこの ZIP に含まれません。models.json に記載したファイルを用意し、
利用条件を確認のうえ pipeline.py と同じ場所の models フォルダーに配置してください。
各ファイルは読み込み前に SHA-256 とサイズを照合します。自動ダウンロードは行いません。
"""
    if info.changed:
        readme += """
## 保存時と書き出し時の環境

この実験を保存したときと、今回の書き出しに使った環境または関数表が異なります。
双方の記録は source.json にあります。同じ入力で verify.py を実行して結果を確認してください。
"""
    return readme

def _readme_en(info: _ExportInfo):
    changes = info.changes
    version = f"Version {info.revision}" if info.revision else f"Draft {info.write}"
    if changes:
        version += " with trial values"
        changes = (
            "This export uses the trial values below. The plan and step descriptions "
            "still describe the original values.\n\n" + changes + "\n"
        )
    named = any(key != title for key, title in info.names.items())
    entry = "run_named" if named else "run"
    input_type = (
        "a file path"
        if info.path_only
        else "a file path or a NumPy array in OpenCV format (BGR for color)"
    )
    readme = f"""# OpenCV flow · {version}

{changes}
Use Python 3.12 or later. From the extracted directory, run

    python -m pip install -r requirements.txt
    python pipeline.py input.png -o result

For several images, run python pipeline.py a.png b.png -o result.
The program writes results.json, lossless .npy arrays and PNG previews where supported.

## Call from Python

    from pipeline import {entry}
    outputs = {entry}("input.png")
    print(outputs.keys())

Input {info.image!r} accepts {input_type}. When loading a file as an array, the reader applies
EXIF orientation and preserves depth and channels. Orient arrays as displayed before passing
them directly. Functions taking file paths use their own image loading options.
Output labels are {list(info.names.values())!r}.
"""
    if named:
        readme += """
The command line and run_named use English example labels. For the original keys used by
the saved flow and verify.py, call run(image). Both use the same operations and values.
"""
    readme += f"""
See pipeline.py for the operations and arguments. flow.json preserves the original flow.
The package includes {info.fixed_count} fixed inputs and {info.file_count} supplemental files. Review any supplemental
code before running it. Sharing this package also shares that code and the fixed inputs in refs.
The flow runs without an app database, AI service or network connection.
Check it against the original experiment before relying on its results.

Flow SHA-256  {info.digest}
"""
    if info.run:
        readme += f"""
## Verify against the saved run

For run {info.run}, choose “Save all results (CSV and files)” in the app. Keep that ZIP compressed.
Put the original input files in the images directory and run

    python verify.py results.zip images

The verifier identifies inputs by SHA-256 and runs the flow on every saved target image.
Renamed files work. Subdirectories are skipped. It compares array types, shapes, elements
and JSON values exactly, including floating-point values. Mismatches, missing inputs,
processing failures and incomplete outputs are reported with a nonzero exit code.
This checks reproducibility. Assess whether the results meet your goal separately.
"""
    if info.models:
        readme += """
## Required models

Weights are excluded. Review the terms for each file in models.json and place the files in
the models directory beside pipeline.py. The loader checks size and SHA-256 before use.
It does not download weights.
"""
    if info.changed:
        readme += """
## Environment change

The runtime or function table changed between the saved run and export. See source.json
for both environments. Run verify.py on the original files to check reproducibility.
"""
    return readme
