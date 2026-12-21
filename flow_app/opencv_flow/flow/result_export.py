"""Bundle already measured outputs. Never run a flow or include its inputs to do this."""

import csv
import io
import json
import re
from pathlib import PurePosixPath
from tempfile import SpooledTemporaryFile
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from agent_app.images import image_names

from . import comparison, experiments, export_words, outputs, runner

def _csv_field(value):

    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value

def _table(rows):
    text = io.StringIO(newline="")
    writer = csv.writer(text)
    for row in rows:
        writer.writerow([_csv_field(v) for v in row])
    return text.getvalue().encode("utf-8-sig")

def _component(text):

    return re.sub(r"[^\w-]+", "_", text)[:34].strip("_") or "output"

def _file(db, archive, prefix, record):
    sha, ext = record["sha256"], record["ext"]
    file = outputs.find(db, sha, ext)
    name = f"{prefix}.{ext}"
    archive.write(
        file, name, compress_type=ZIP_STORED if ext == "png" else ZIP_DEFLATED
    )
    return {"path": name, "sha256": sha}

def _save(db, archive, prefix, out):
    if not out:
        return None
    if "items" in out and not out.get("sha256"):
        items = [
            _file(db, archive, f"{prefix}/{i:04d}", item)
            for i, item in enumerate(out["items"], 1)
        ]
        n = out.get("len", len(items))
        return {"items": items, "count": n, "incomplete": n > len(items)}
    if not out.get("sha256"):
        return {"value": out["value"]} if "value" in out else {"incomplete": True}
    data = _file(db, archive, prefix, out)
    for key in ("shape", "dtype", "mask", "objects", "len"):
        if key in out:
            data[key] = out[key]
    if (
        out.get("ext") == "json"
        and "value" in out
        and not isinstance(out["value"], (dict, list))
    ):
        data["value"] = out["value"]
    return data

def _measurement(record):
    if record is None:
        return None
    if "mask" in record:
        return record["mask"]["foreground"]
    for key in ("objects", "count", "value", "len", "path"):
        if key in record:
            value = record[key]
            return (
                json.dumps(value, ensure_ascii=False)
                if isinstance(value, (list, dict))
                else value
            )
    return None

def _metadata(run):
    return {
        k: run[k]
        for k in (
            "id",
            "write_id",
            "revision",
            "started_at",
            "finished_at",
            "record_id",
            "trial",
            "moved",
            "images",
            "failed",
            "plan_fallback",
        )
        if k in run
    }

def _status(row):
    if not row:
        return "missing"
    return "failed" if row["refusal"] else "done"

def _write(db, archive, dataset, runs, en):
    sides = {
        side: {row["image_id"]: row for row in run["results"]}
        for side, run in runs.items()
    }
    keys = {
        side: sorted({key for row in records.values() for key in row["outputs"]})
        for side, records in sides.items()
    }
    ids = {image for records in sides.values() for image in records}
    names = image_names(db, ids)
    ordered = [i for i in runner.dataset_images(db, dataset) if i in ids]
    ordered.extend(sorted(ids - set(ordered)))
    common = set(keys.get("before", [])) & set(keys["after"])
    schema = {}
    if "before" in runs:
        schema = {
            "added": sorted(set(keys["after"]) - common),
            "removed": sorted(set(keys["before"]) - common),
        }

    words, _ = export_words.example_words(db, dataset, en)
    titles = export_words.output_names(
        (k for side in keys.values() for k in side), words
    )
    fields = ["image", "image_id", "changed_outputs"]
    for side, labels in keys.items():
        fields.append(side + ".status")
        fields.extend(f"{side}.output.{titles[k]}" for k in labels)
    rows = [fields]
    images = []
    for i, image in enumerate(ordered, 1):
        name = PurePosixPath((names.get(image) or image).replace("\\", "/")).name
        left = sides.get("before", {}).get(image)
        right = sides["after"].get(image)
        changed = None
        if common and _status(left) == _status(right) == "done":
            changed = [
                k
                for k in comparison.changes(left["outputs"], right["outputs"])
                if k in common
            ]
        values = [
            name,
            image,
            " | ".join(titles[k] for k in changed) if changed is not None else None,
        ]
        item = {"name": name, "image_id": image, "changed": changed}
        for side, records in sides.items():
            row = records.get(image)
            data = {"status": _status(row), "outputs": {}}
            values.append(data["status"])
            for j, label in enumerate(keys[side], 1):
                out = row["outputs"].get(label) if row else None
                prefix = f"{side}/{i:04d}_{_component(PurePosixPath(name).stem)}/{j:03d}_{_component(titles[label])}"
                entry = _save(db, archive, prefix, out)
                if entry is not None:
                    data["outputs"][label] = entry
                values.append(_measurement(entry))
            if row:
                for key in ("samples", "unpaired", "answers", "ms"):
                    if key in row:
                        data[key] = row[key]
            item[side] = data
        images.append(item)
        rows.append(values)
    archive.writestr("results.csv", _table(rows))
    manifest = {
        "schema": 1,
        "runs": {k: _metadata(v) for k, v in runs.items()},
        "columns": schema,
        "images": images,
    }
    if any(name != label for name, label in titles.items()):
        manifest["display_names"] = titles
    archive.writestr(
        "manifest.json",
        json.dumps(manifest, ensure_ascii=False, indent=2, allow_nan=False),
    )
    archive.writestr("README.txt", (README_EN if en else README).encode("utf-8-sig"))

README = """実験結果 / Saved flow results

results.csv は実験の全画像を1行ずつ収録しています。after が選択した実験、before が比較元です。
changed_outputs は両方で成功した画像の共通出力で変化した項目です。追加・削除は manifest.json の columns にあります。
数値・判定は値、マスクは白画素数、図形・リストは個数、その他の画像・配列はファイル名を示します。
manifest.json から出力ごとのファイルをたどれます。status が missing は記録なし、failed は処理失敗です。
出力リストの保存上限を超えた場合は incomplete が true です。見本は書き出し時点の計画のものです。
入力画像や会話は同梱していません。元画像を含む処理結果が出力される場合があります。

Each row is one image. Columns are values, foreground pixels, object/list counts or file paths.
See manifest.json for exact output paths, SHA-256, trial values, missing data and reference checks.
The before/ and after/ files are the saved outputs, without overlays. No pipeline was re-run.
"""

README_EN = """Saved flow results

Each row in results.csv is one input image. The selected run is "after" and the comparison run is "before".
The columns show values, foreground pixel counts, object or list counts, or file paths.
changed_outputs lists changes to shared outputs when both runs succeeded.
See columns in manifest.json for added and removed outputs. display_names, when present,
maps the original output keys to the column labels and file names used in this export.

The manifest records paths, SHA-256 digests, trial settings and reference checks.
"missing" means no record exists. "failed" means processing failed.
"incomplete" marks truncated outputs. Reference checks use the plan at export time.
The saved files are unchanged. No flow was run again. The archive excludes chats and
source files, but a processing result may include the original image.
"""

def build(db, dataset, run_id, before=None, *, en=False):
    runs = {}
    if before:
        runs["before"] = experiments.outcome(db, dataset, before)
    runs["after"] = experiments.outcome(db, dataset, run_id)

    stream = SpooledTemporaryFile(max_size=8 * 1024 * 1024, mode="w+b")  # noqa: SIM115
    try:
        with ZipFile(stream, "w", compression=ZIP_DEFLATED, compresslevel=3) as archive:
            _write(db, archive, dataset, runs, en)
        stream.seek(0)
        return stream
    except BaseException:
        stream.close()
        raise

def chunks(stream):
    with stream:
        while chunk := stream.read(256 * 1024):
            yield chunk
