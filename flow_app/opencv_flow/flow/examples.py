"""Runnable examples use the normal plan, ontology check, runner and result views.

Only the bundled image generators and flows can be selected. Their reference
files are outside the input folder and are never imported as images or labels.
"""

import hashlib
import json
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache, partial
from pathlib import Path

import cv2
from agent_app.actors import PERSON
from agent_app.db import encoded
from agent_app.errors import invalid, not_found
from examples import (
    code_labels,
    color_charts,
    directional_edges,
    edge_parts,
    faint_lines,
    feature_pairs,
    flat_field,
    motion_pairs,
    tilted_plates,
)

from agent_app import datasets, drafts, images, instructions

from . import check, history, plan_conditions, runner, store

ROOT = Path(edge_parts.__file__).parent

@dataclass(frozen=True)
class Example:
    build: Callable
    index: int
    name: str
    purpose: str
    output: str | None = None
    plane: int | None = None

EXAMPLES = {
    "features": Example(
        feature_pairs.build,
        1,
        "特徴点の照合と移動量",
        "基準画像と対象画像を照合する。曖昧な対応を除いたときの対応線と移動量を比較する。",
        output="対応線",
    ),
    "learned": Example(
        feature_pairs.build,
        3,
        "XFeat と ORB の照合",
        "右17・上11画素動かした部品の一部が隠れている。2種類の記述子を同じ距離比で照合し、対応線と移動量を比較する。",
        output="対応線",
    ),
    "motion": Example(
        motion_pairs.build,
        5,
        "逆向きに動く部品の変位",
        "左右の画像で部品AとBの移動前後を比べる。Farneback法からDIS法に変え、水平変位の符号と距離を調べる。",
        output="水平変位",
    ),
    "codes": Example(
        code_labels.build,
        1,
        "部品のQRコードと読取文字",
        "部品の識別子を左から読み取る。枠の検出と文字の復号を分けて2つの方法を比較する。",
        output="コードの位置",
    ),
    "lines": Example(
        faint_lines.build,
        1,
        "薄い配線と線分の位置",
        "濃淡の補正を強め、薄い配線を拾えるか、無地に線が増えないかを比較する。",
        output="線分の位置",
    ),
    "edges": Example(
        edge_parts.build,
        0,
        "外周エッジ・外接矩形・投影波形",
        "青い部品の外周を抽出し、黄色い部品も加えてエッジ、矩形、波形の変化を調べる。",
    ),
    "fields": Example(
        flat_field.build,
        6,
        "照明むら・区画ごとの偏差",
        "照明の明るさを区画ごとに測定し、小さなむらを許容するときの偏差の変化を調べる。",
        output="区画ごとの符号付き偏差",
    ),
    "plates": Example(
        partial(tilted_plates.build, dim=True),
        3,
        "回転矩形・長辺の傾き",
        "プレートの位置と傾きを左から順に測定する。暗いものも拾えるよう、明るさの条件を調整する。",
    ),
    "colors": Example(
        color_charts.build,
        1,
        "彩度と明度・HSVの各成分",
        "色見本を標準のHSVに変換し、彩度100以上の範囲から明度130未満の画素を外す。",
        output="彩度マスク",
    ),
    "gradients": Example(
        directional_edges.build,
        5,
        "水平微分・境界の強さ",
        "左右の明暗の変化を符号付きで出力する。微分する前に1回ぼかすと、向きや強さ、絶対値が160以上の画素数がどう変わるかを比較する。",
        output="水平微分",
    ),
    "channels": Example(
        color_charts.build,
        0,
        "区画別の平均・3次元配列",
        "4行6列の区画平均を色ごとに求め、赤だけを画像全体の赤の平均との差に変える。",
        output="色別の平均",
        plane=2,
    ),
}

def _target(key, dataset, before, after, image):
    result = {"dataset": dataset, "before": before, "after": after, "image": image}
    example = _settings(key)
    if example.output is not None:
        result["output"] = example.output
    if example.plane is not None:
        result["plane"] = example.plane
    return result

@lru_cache(maxsize=len(EXAMPLES))
def _available(key):

    from opencv_flow.table import table

    import model_assets

    def ready(call):
        spec = table.facts().calls.get(call)
        if not spec:
            return False
        models = (spec.get("execution") or {}).get("models", {})
        return all(model_assets.verified(m["file"], m, optional=True) for m in models.values())

    return all(
        ready(step["call"])
        for item in json.loads((ROOT / "flows" / (key + ".json")).read_bytes())
        for step in item["flow"]["steps"]
        if "call" in step
    )

def _settings(key):
    if key not in EXAMPLES or not _available(key):
        raise not_found("Example")
    return EXAMPLES[key]

@lru_cache(maxsize=len(EXAMPLES))
def _inputs(key):
    build = _settings(key).build
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        build(root)
        return [
            (p.name, p.read_bytes()) for p in sorted((root / "images").glob("*.png"))
        ]

@lru_cache(maxsize=len(EXAMPLES))
def preview(key):
    import numpy as np

    index = _settings(key).index
    data = _inputs(key)[index][1]
    image = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    ok, png = cv2.imencode(
        ".png",
        cv2.resize(
            image,
            (360, round(360 * image.shape[0] / image.shape[1])),
            interpolation=cv2.INTER_AREA,
        ),
    )
    if not ok:
        raise invalid("Could not make the preview")
    return png.tobytes()

def _source(key):
    _settings(key)
    return (ROOT / "flows" / (key + ".json")).read_bytes()

def _key(key, data, version):
    return {
        "op": "example",
        "key": key,
        "digest": hashlib.sha256(data).hexdigest(),
        "version": version,
    }

def _replayed_pair(db, dataset, initial, images):
    """Prefer a complete replay of both original revisions on this release.
    Never mix releases, trials, edits, or runs on a subset of the images."""
    from opencv_flow.table import table

    release = table.TABLES.identity
    original = [item["id"] for item in initial]
    if not release or all(
        json.loads(item["settings_json"] or "{}").get("table_release") == release
        for item in initial
    ):
        return original
    pair = []
    for item in initial:
        rows = db.execute(
            "SELECT id FROM flow_runs WHERE dataset_id=? AND revision=?"
            " AND trial_id IS NULL AND state='done' AND failed=0"
            " AND json_extract(settings_json,'$.table_release')=? ORDER BY started_at",
            (dataset, item["revision"], release),
        )
        candidate = next(
            (r["id"] for r in rows if store.images_of_run(db, r["id"]) == images),
            None,
        )
        if not candidate:
            return original
        pair.append(candidate)
    return pair

def _existing(db, key, data):
    """An unchanged generated pair can always be reopened. Human edits
    create separate versions and never overwrite these two saved runs."""
    rows = db.execute(
        "SELECT a.dataset_id,a.id AS before_id,b.id AS after_id FROM flow_draft_writes a"
        " JOIN flow_draft_writes b ON a.dataset_id=b.dataset_id"
        " WHERE a.operation_json=? AND b.operation_json=? ORDER BY a.id DESC",
        tuple(encoded(_key(key, data, v)) for v in (1, 2)),
    )
    for row in rows:
        dataset = row["dataset_id"]
        initial = [
            db.one(
                "SELECT id,revision,settings_json FROM flow_runs WHERE dataset_id=? AND write_id=? AND trial_id IS NULL"
                " AND state='done' AND failed=0 ORDER BY started_at LIMIT 1",
                (dataset, row[col]),
            )
            for col in ("before_id", "after_id")
        ]
        if not all(initial):
            continue
        before, after = (r["id"] for r in initial)
        inputs = datasets.image_ids(db, dataset)
        if len(inputs) > _settings(key).index and set(inputs) == store.images_of_run(
            db, before
        ) == store.images_of_run(db, after):
            before, after = _replayed_pair(db, dataset, initial, set(inputs))
            return _target(key, dataset, before, after, inputs[_settings(key).index])
    return None

def catalog(db):
    return {
        key: _existing(db, key, _source(key)) for key in EXAMPLES if _available(key)
    }

def open_example(db, key, by):
    source = _source(key)
    if existing := _existing(db, key, source):
        return existing
    example = _settings(key)
    index, name, purpose = example.index, example.name, example.purpose
    versions = json.loads(source)
    for item in versions:
        plan, flow = item["plan"], item["flow"]
        instructions.InstructionInput.model_validate(plan)
        problems = plan_conditions.placement_problems(
            flow, plan_conditions.conditions(plan)
        )
        report = check.check(flow)
        if problems or not report["ok"]:
            raise invalid(
                "The bundled flow is invalid", problems=problems + report["problems"]
            )
    batch = _inputs(key)
    origin = datasets.GeneratedOrigin(
        kind="generated", how={"note": "flow_app/examples/" + key}
    )
    with db.transaction():
        if existing := _existing(db, key, source):
            return existing
        ids = [
            images.store_image(db, data, filename, origin=origin.model_dump())["id"]
            for filename, data in batch
        ]
        dataset = datasets.create_dataset(
            db,
            datasets.DatasetInput(
                name="作例 ｜ " + name, purpose=purpose, image_ids=ids, origin=origin
            ),
            by,
        )["id"]
        runs = []
        for v, item in enumerate(versions, 1):
            drafts.write_plan(
                db,
                dataset,
                lambda _, item=item: drafts.for_other_images(item["plan"]),
                PERSON,
                tell=False,
            )
            draft = store.write(
                db,
                dataset,
                lambda _, item=item: item["flow"],
                PERSON,
                operation=_key(key, source, v),
                reason=item["reason"],
            )
            write = draft["write_id"]
            revision = store.version_from_write(db, dataset, write, PERSON)
            run = runner.run_images(
                db,
                dataset,
                item["flow"],
                None,
                revision=revision,
                write_id=write,
                actor=PERSON,
                record=True,
            )
            if run["failed"]:
                raise invalid("The bundled flow failed", failed=run["failed"])
            history.closed(db, dataset, write, run["id"], PERSON)
            runs.append(run["id"])
        return _target(key, dataset, runs[0], runs[1], ids[index])
