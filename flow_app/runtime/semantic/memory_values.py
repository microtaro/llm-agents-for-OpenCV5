"""Runtime duplication of arrays, collections and OpenCV objects."""

import os
from contextlib import contextmanager
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2
import model_assets
import numpy as np

class Copies:
    def __init__(self, report=None):
        self.factories = {}
        self.written = set()
        self.report = report

    @staticmethod
    def setting_arrays(execution, args):
        for key, spec in execution.get("first_column", {}).items():
            a = np.asarray(args[key], dtype=spec["dtype"])
            if a.shape != (execution["limits"][key]["length"],):
                raise ValueError(f"{key}: 段別の設定値の長さが不正です")

            args = args | {key: np.repeat(a[:, None], a.size, axis=1)}
        return args

    @staticmethod
    def verify_columns(execution, obj, args):
        for key, spec in execution.get("first_column", {}).items():
            actual = getattr(obj, spec["getter"])()
            if (
                not isinstance(actual, np.ndarray)
                or actual.dtype != np.dtype(spec["dtype"])
                or not np.array_equal(actual, args[key][:, 0])
            ):
                raise ValueError(f"{key}: 段別の設定値を正しく読み戻せません")

    @staticmethod
    def fields(execution, args):
        args = model_assets.arguments(execution, Copies.setting_arrays(execution, args))
        keys = execution.get("initial_fields", ())
        if not keys:
            return args, {}
        return (
            {k: v for k, v in args.items() if k not in keys},
            {k: args[k] for k in keys},
        )

    @staticmethod
    def initialize(obj, fields):

        for key, v in fields.items():
            if (
                not key.isidentifier()
                or key.startswith("_")
                or not hasattr(type(obj), key)
            ):
                raise ValueError(f"公開された設定項目ではありません {key}")
            old = getattr(obj, key)
            if isinstance(old, np.ndarray):
                v = np.asarray(v, dtype=old.dtype)
                if v.shape != old.shape or not np.isfinite(v).all():
                    raise ValueError(f"設定行列の次元または値が不正です {key}")
            elif isinstance(old, tuple) and isinstance(v, (tuple, list)):
                if not v:
                    raise ValueError(f"設定列が空です {key}")
            elif isinstance(old, str) and isinstance(v, str):
                setattr(obj, key, v)
                if getattr(obj, key) != v:
                    raise ValueError(f"文字列の設定の読戻しが不一致です {key}")
                continue
            elif type(old) not in (int, bool, float):
                raise ValueError(f"未対応の設定項目です {key}")
            setattr(obj, key, v)
            if not np.allclose(getattr(obj, key), v):
                raise ValueError(f"設定の読戻しが不一致です {key}")

    def remember(self, obj, factory, args, fields=None):
        self.factories[id(obj)] = obj, factory, self.clone(args), ()
        if fields:
            self.initialize(obj, fields)
            self.transition(obj, None, fields)

    @staticmethod
    def convert_bytes(execution, raw):
        for name, mode in execution.get("binary_outputs", {}).items():
            payload = raw[name]
            if mode == "one":
                raw[name] = np.frombuffer(payload or b"", dtype=np.uint8).copy()
            else:
                raw[name] = tuple(
                    np.frombuffer(b, dtype=np.uint8).copy() for b in payload
                )

    def fork(self, obj):
        if id(obj) not in self.factories:
            raise ValueError("作成元の不明な処理器は独立した枝に複製できません")
        return self.clone(obj)

    @staticmethod
    def method(obj, method, resource):

        if resource and resource.get("base"):
            owner = getattr(cv2, resource["base"])
            if not isinstance(obj, owner):
                raise ValueError("保存時の基底クラスが一致しません")
            return getattr(owner, method).__get__(obj)
        return getattr(obj, method)

    @contextmanager
    def artifact(self, resource, args):
        """Scope parameters and indexes to one execution. Never take a user path."""
        outputs = {}
        if not resource:
            yield args, outputs
            return
        if "port" not in resource and resource.keys() == {"base"}:
            yield args, outputs
            return
        port = resource["port"]
        tag = resource["format"]
        writing = "output" in resource
        if resource.get("anonymous"):

            if os.name != "posix" or writing or args[port] is not None:
                raise ValueError(
                    "一時ファイルを使う構築には POSIX の実行環境が必要です"
                )
            with TemporaryDirectory(prefix="opencv-flow-") as tmp:
                path = Path(tmp) / "workspace"
                yield args | {port: str(path)}, outputs
                if not path.is_file() or not path.stat().st_size:
                    raise ValueError("作業用の一時ファイルが作成されませんでした")
            return
        if not writing:
            data = args[port]
            if (
                not isinstance(data, np.ndarray)
                or data.dtype != np.uint8
                or data.ndim != 1
                or (tag, sha256(data.tobytes()).digest()) not in self.written
            ):
                raise ValueError("この実行内で保存した未変更のデータだけを復元できます")
            payload = data.tobytes()
        if resource.get("storage"):
            if writing:
                store = cv2.FileStorage(
                    "settings.yml", cv2.FILE_STORAGE_WRITE | cv2.FILE_STORAGE_MEMORY
                )
            else:
                store = cv2.FileStorage(
                    payload.decode("utf-8"),
                    cv2.FILE_STORAGE_READ | cv2.FILE_STORAGE_MEMORY,
                )
            try:
                item = store if writing else store.getNode(resource["node"])
                if not writing and item.empty():
                    raise ValueError("指定した設定が見つかりません")
                yield args | {port: item}, outputs
                if writing:
                    payload = store.releaseAndGetString().encode("utf-8")
            finally:
                store.release()
        else:
            with TemporaryDirectory(prefix="opencv-flow-") as tmp:
                path = Path(tmp) / ("index.ann" if tag == "ann" else "settings.yml")
                if not writing:
                    path.write_bytes(payload)
                yield args | {port: str(path)}, outputs
                if writing:
                    payload = path.read_bytes()
        if writing:
            if not payload:
                raise ValueError("保存したデータが空です")
            self.written.add((tag, sha256(payload).digest()))
            outputs[resource["output"]] = np.frombuffer(payload, dtype=np.uint8).copy()

    def transition(self, obj, method, args, resource=None):
        """Only for declared, replayable transitions. No bound object is shared."""
        if id(obj) in self.factories:
            _, factory, initial, steps = self.factories[id(obj)]
            self.factories[id(obj)] = (
                obj,
                factory,
                initial,
                (*steps, (method, self.clone(args), resource)),
            )

    def saved_argument(self, obj, name):
        if id(obj) in self.factories:
            _, _, initial, steps = self.factories[id(obj)]
            for _, params, _ in reversed(steps):
                if name in params:
                    return params[name]
            if name in initial:
                return initial[name]
        raise ValueError(f"処理器の設定 {name} を取得できません")

    def check_layout(self, call_id, execution, obj, args):
        for params in execution.get("frame_series", ()):
            frames = args[params["frames"]]
            if (
                len(frames) != len(args[params["durations"]])
                or len({v.shape for v in frames}) != 1
                or not all(
                    v.dtype == np.uint8 and v.ndim == 3 and v.shape[2] == 3
                    for v in frames
                )
            ):
                raise ValueError(
                    f"{call_id}: 各フレームの寸法や型、表示時間の個数が一致しません"
                )
        for method, required in execution.get("receiver_values", {}).items():
            if getattr(obj, method)() != required:
                raise ValueError(f"{call_id}: {method} の値は {required} が必要です")
        for port, ref in execution.get("previous_grid", {}).items():
            if args[port].shape != self.saved_argument(obj, ref).shape:
                raise ValueError(f"{call_id}: 前のフレームと寸法が異なります")
        for method in execution.get("has_history", ()):
            if not len(getattr(obj, method)()):
                raise ValueError(f"{call_id}: 有効な履歴がまだありません")
        for key in execution.get("distortion4", ()):
            mat = args[key]
            if mat.shape not in ((4,), (1, 4), (4, 1)) or not np.isfinite(mat).all():
                raise ValueError(f"{call_id}: 歪み係数を4個指定してください")
        for key in execution.get("sizes", ()):
            w, h = args[key]
            if (
                type(w) is not int
                or type(h) is not int
                or not (0 < w <= 8192 and 0 < h <= 8192)
            ):
                raise ValueError(f"{call_id}: 寸法が範囲外です")
        if series := execution.get("point_series"):
            columns = [args[p] for p in series]
            if (
                not all(isinstance(v, (list, tuple)) for v in columns)
                or len({len(v) for v in columns}) != 1
                or len(columns[0]) < 3
            ):
                raise ValueError(f"{call_id}: 各列に同数の3組以上の観測が必要です")
            for frame in zip(*columns, strict=True):
                if (
                    len({len(v) for v in frame}) != 1
                    or len(frame[0]) < 6
                    or any(
                        not isinstance(v, np.ndarray)
                        or v.shape[1:] != (1, dimension)
                        or v.dtype != np.float64
                        or not np.isfinite(v).all()
                        for v, dimension in zip(frame, series.values(), strict=True)
                    )
                ):
                    raise ValueError(
                        f"{call_id}: 観測の点数、座標の次元または型が不一致です"
                    )
        if (keys := execution.get("parallel_rows")) and len(
            {len(args[key]) for key in keys}
        ) != 1:
            raise ValueError(f"{call_id}: 対応点の数が一致しません")
        if spec := execution.get("spatial_grid"):
            points = args[spec["points"]]
            resolution = args[spec["resolution"]]
            if (
                points.ndim != 2
                or points.shape[1] != 3
                or not len(points)
                or not np.isfinite(points).all()
                or np.max(np.abs(points)) > 1e5
            ):
                raise ValueError(
                    f"{call_id}: 有限な XYZ 座標を1点1行で指定してください"
                )
            extent = np.ptp(points, axis=0).max()
            if extent < 1 or not 2 <= extent / resolution <= 2**16:
                raise ValueError(
                    f"{call_id}: 点群の広がりと分解能の組み合わせが範囲外です"
                )
        if execution.get("nonempty_index"):
            self.saved_argument(obj, "pointCloud")
            if obj.empty():
                raise ValueError(f"{call_id}: 空の空間索引です")
        for port in execution.get("query_xyz", ()):
            point = np.asarray(args[port])
            if (
                point.shape != (3,)
                or not np.isfinite(point).all()
                or np.max(np.abs(point)) > 1e5
            ):
                raise ValueError(f"{call_id}: 有限な XYZ 座標を指定してください")
            self.saved_argument(obj, "pointCloud")
            if obj.empty():
                raise ValueError(f"{call_id}: 空の空間索引です")
        for port in execution.get("inside_index", ()):
            if not obj.isPointInBound(args[port]):
                raise ValueError(f"{call_id}: 指定位置が空間索引の範囲外です")
        for port, count in execution.get("max_rows", {}).items():
            if len(args[port]) > count:
                raise ValueError(f"{call_id}: {port} は{count}行以下にしてください")
        for port, count in execution.get("min_rows", {}).items():
            if len(args[port]) < count:
                raise ValueError(f"{call_id}: {port} は{count}行以上必要です")
        for param, getter in execution.get("at_most", {}).items():
            if args[param] > getattr(obj, getter)():
                raise ValueError(f"{call_id}: {param} が登録件数を超えています")
        for port in execution.get("rectangles", ()):
            left, top, w, h = args[port]
            if (
                not all(type(v) is int and abs(v) <= 1000000 for v in (left, top, w, h))
                or min(w, h) <= 0
            ):
                raise ValueError(f"{call_id}: 矩形の指定が不正です")
        for key, frame in execution.get("inside_image", {}).items():
            x, y, w, h = args[key]
            rows, cols = args[frame].shape[:2]
            if min(x, y) < 0 or min(w, h) < 8 or x + w > cols or y + h > rows:
                raise ValueError(
                    f"{call_id}: 画像内で一辺8画素以上の矩形を指定してください"
                )
        for name in execution.get("registered_points", ()):
            if not len(self.saved_argument(obj, name)):
                raise ValueError(f"{call_id}: 登録した点がありません")
        for port, source in execution.get("inside_rect", {}).items():
            x, y, w, h = self.saved_argument(obj, source)
            pts = np.asarray(args[port])
            if (
                pts.ndim not in (1, 2)
                or pts.shape[-1] != 2
                or (
                    not pts.size and port not in execution.get("allow_empty_points", ())
                )
                or not np.all((pts >= [x, y]) & (pts < [x + w, y + h]))
            ):
                raise ValueError(f"{call_id}: 矩形内に1点以上を指定してください")
        for port, shape in execution.get("array_shapes", {}).items():
            v = args[port]
            if (
                not isinstance(v, np.ndarray)
                or v.ndim != len(shape)
                or any(
                    size is not None and size != actual
                    for size, actual in zip(shape, v.shape, strict=True)
                )
            ):
                raise ValueError(f"{call_id}: {port} の形状が {shape} と一致しません")
        for port in execution.get("intrinsics", ()):
            mat = args[port]
            if (
                mat.shape != (3, 3)
                or not np.isfinite(mat).all()
                or min(mat[0, 0], mat[1, 1]) <= 0
                or not np.allclose(mat[2], [0, 0, 1])
            ):
                raise ValueError(f"{call_id}: カメラの内部パラメータが不正です")
        for port in execution.get("rigid", ()):
            pose = args[port]
            if (
                pose.shape != (4, 4)
                or not np.isfinite(pose).all()
                or not np.allclose(pose[3], [0, 0, 0, 1])
                or not np.allclose(pose[:3, :3].T @ pose[:3, :3], np.eye(3), atol=1e-4)
                or np.linalg.det(pose[:3, :3]) <= 0
            ):
                raise ValueError(f"{call_id}: 姿勢には同次座標の剛体変換が必要です")
        for port, (lo, hi) in execution.get("element_bounds", {}).items():
            v = args[port]
            if not np.all((lo <= v) & (v <= hi)):
                raise ValueError(
                    f"{call_id}: {port} の各値は {lo}〜{hi} にしてください"
                )
        for port, names in execution.get("grid_settings", {}).items():
            source = obj
            if names.get("factory_arg"):
                if id(obj) not in self.factories:
                    raise ValueError(f"{call_id}: 生成時の寸法が不明です")
                source = self.factories[id(obj)][2][names["factory_arg"]]
            dims = (
                getattr(source, names["height"])(),
                getattr(source, names["width"])(),
            )
            image = args[port]
            if names.get("read"):
                image = getattr(image, names["read"])()
            if image.shape[:2] != dims:
                raise ValueError(
                    f"{call_id}: {port} の寸法が設定値 {dims} と異なります"
                )
        for key, props in execution.get("object_settings", {}).items():
            if any(
                not np.array_equal(getattr(args[key], getter)(), val)
                for getter, val in props.items()
            ):
                raise ValueError(f"{call_id}: {key} の設定は {props} が必要です")

    @staticmethod
    def check_settings(call_id, execution, args):
        for port, maximum in execution.get("text_bytes", {}).items():
            val = args.get(port)
            if (
                not isinstance(val, str)
                or not (0 < len(val.encode("utf8")) <= maximum)
                or chr(0) in val
            ):
                raise ValueError(
                    f"{call_id}: {port} は空でない{maximum}バイト以内の文字列にしてください"
                )
        for name, spec in execution.get("limits", {}).items():
            if name not in args:
                continue
            value = args[name]
            if isinstance(value, tuple):
                value = list(value)
            if "length" in spec:
                ok = (
                    isinstance(value, list)
                    and len(value) == spec["length"]
                    and all(
                        type(v)
                        in ((int,) if spec.get("integer", True) else (int, float))
                        and spec["min"] <= v <= spec["max"]
                        for v in value
                    )
                )
            elif "choices" in spec:
                ok = any(
                    type(value) is type(item)
                    and value == item
                    and (
                        not isinstance(item, list)
                        or all(
                            type(x) is type(y) for x, y in zip(value, item, strict=True)
                        )
                    )
                    for item in spec["choices"]
                )
            else:
                ok = (
                    type(value) in ((int,) if spec["integer"] else (int, float))
                    and spec["min"] <= value <= spec["max"]
                    and (not spec.get("multiple") or value % spec["multiple"] == 0)
                    and (not spec.get("odd") or value % 2 == 1)
                )
            if not ok:
                raise ValueError(f"{call_id}: {name} が設定範囲外です {spec}")

    def clone(self, obj, memo=None, *, policy=None):
        if memo is None:
            memo = {}
        key = id(obj)
        if key in memo:
            return memo[key]
        if policy == "share":
            result = obj
        elif key in self.factories:
            _, factory, args, steps = self.factories[key]
            result = factory(**self.clone(args))
            for method, params, resource in steps:
                if method is None:
                    self.initialize(result, self.clone(params))
                else:
                    with self.artifact(resource, self.clone(params)) as (call_args, _):
                        returned = self.method(result, method, resource)(**call_args)
                        if resource and resource.get("anonymous") and not returned:
                            raise ValueError("一時ファイルを使う処理を再現できません")
            self.factories[id(result)] = result, factory, args, steps
        elif isinstance(obj, cv2.KeyPoint):
            result = cv2.KeyPoint(
                *obj.pt, obj.size, obj.angle, obj.response, obj.octave, obj.class_id
            )
        elif isinstance(obj, cv2.DMatch):
            result = cv2.DMatch(obj.queryIdx, obj.trainIdx, obj.imgIdx, obj.distance)
        elif isinstance(obj, cv2.CLAHE | cv2.LineSegmentDetector):
            result = obj
        elif policy == "recreate" or isinstance(obj, cv2.Algorithm):
            raise ValueError(
                f"{type(obj).__name__}: 作成関数と引数がなく、枝用に再作成できない"
            )
        elif isinstance(obj, np.ndarray):
            result = obj.copy()
            if obj.dtype.hasobject:
                memo[key] = result
                if obj.dtype.fields:
                    fields = {
                        name: obj[name]
                        for name in obj.dtype.names
                        if obj.dtype[name].hasobject
                    }
                    for name, field in fields.items():
                        result[name] = self.clone(field, memo)
                else:
                    for index in np.ndindex(obj.shape):
                        result[index] = self.clone(obj[index], memo)
        elif type(obj) is list:
            result = []
            memo[key] = result
            result.extend(self.clone(item, memo) for item in obj)
        elif type(obj) is tuple:
            items = tuple(self.clone(item, memo) for item in obj)
            result = memo.get(key, items)
        elif type(obj) is dict:
            result = {}
            memo[key] = result
            result.update(
                (self.clone(k, memo), self.clone(v, memo)) for k, v in obj.items()
            )
        else:
            result = deepcopy(obj, memo)
        memo[key] = result
        return result

def mutable_members(value):
    """Find buffers and object identities in external values supplied by the caller."""
    stack, seen, arrays, identities = [value], set(), [], set()
    while stack:
        item = stack.pop()
        key = id(item)
        if key in seen:
            continue
        seen.add(key)
        if isinstance(item, np.ndarray):
            arrays.append(item)
            if item.dtype.hasobject:
                if item.dtype.fields:
                    stack.extend(item[name] for name in item.dtype.names)
                else:
                    stack.extend(item.flat)
        elif isinstance(item, list | dict | cv2.Algorithm | cv2.KeyPoint | cv2.DMatch):
            identities.add(key)
            if isinstance(item, list):
                stack.extend(item)
            elif isinstance(item, dict):
                stack.extend(item.values())
        elif isinstance(item, tuple):
            stack.extend(item)
    return arrays, identities

def external_aliases(inputs):
    if len(inputs) < 2:
        return
    items = []
    for name, value in inputs.items():
        arrays, identities = mutable_members(value)
        for other, buffers, objects in items:
            if identities & objects or any(
                np.may_share_memory(a, b) for a in arrays for b in buffers
            ):
                yield name, other
        items.append((name, arrays, identities))
