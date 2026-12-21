"""Local Python and NumPy rows, plus projections of OpenCV return values."""

from operator import index

import cv2
import numpy as np

def roi_slice(image, rect):
    _, (left, top, width, height) = rect
    return image[top : top + height, left : left + width]

def filter_area(measurements, min_area):
    stats, centroids = measurements
    return centroids[1:][stats[1:, cv2.CC_STAT_AREA] >= min_area]

def offset_xy(points, rect):
    _, (left, top, _, _) = rect
    return points + (left, top)

def pack_xy(points):
    return np.asarray(points, dtype=np.float64).reshape(-1, 1, 2)

def tag_roi(dark, bright, rect):
    index, _ = rect
    return [
        (index, kind, x, y)
        for kind, points in (("dark", dark), ("bright", bright))
        for (x, y) in points.reshape(-1, 2)
    ]

def collect_rois(batches):
    return "ok", [detection for batch in batches for detection in batch]

def uncalibrated(points):
    if points is not None:
        raise ValueError("未提供の対応点だけを受け取る")
    return "uncalibrated", []

def add(labels, offset):
    return labels + offset

def mask_assign(labels, mask, replacement):
    labels[mask == 255] = replacement
    return labels

def select_index(src, index):
    return np.asarray(src[index])

def slice_ranges(src, ranges):
    return src[tuple(slice(*bounds) for bounds in ranges)]

def select_where(src, mask):
    return src[mask]

def cast_array(src, dtype):
    target = np.dtype(dtype)
    if target.kind not in "iufc":
        raise ValueError("型変換には数値 dtype が必要")
    return src.astype(target)

def cast_plane(src, dtype):
    if src.ndim != 2:
        raise ValueError("単一チャンネル平面への変換には2次元配列が必要")
    return cast_array(src, dtype)

def absolute(src):
    return np.abs(src)

def clip_array(src, low, high):
    return np.clip(src, low, high)

def convert_linear(src, alpha, beta):
    return np.clip(np.rint(src.astype(np.float64) * alpha + beta), 0, 255).astype(
        np.uint8
    )

def divide_to_float32(src, divisor):
    return src.astype(np.float32) / np.float32(divisor)

ARITHMETIC = {
    "add": np.add,
    "subtract": np.subtract,
    "multiply": np.multiply,
    "divide": np.true_divide,
}

COMPARISONS = {
    "eq": np.equal,
    "ne": np.not_equal,
    "lt": np.less,
    "le": np.less_equal,
    "gt": np.greater,
    "ge": np.greater_equal,
}

def elementwise(lhs, rhs, op):
    return np.asarray(ARITHMETIC[op](lhs, rhs))

def compare_elements(lhs, rhs, op):
    return np.asarray(COMPARISONS[op](lhs, rhs))

def assign_where(dst, mask, replacement):
    dst[mask] = replacement
    return dst

def nonzero_indices(src):
    return np.nonzero(src)

def where_indices(condition):
    return np.where(condition)

def group_arrays(first, second):
    return first, second

def wrap_array(src):
    return (src,)

def append_array(arrays, src):
    return (*arrays, src)

def collection_item(arrays, index):
    return arrays[index]

def concatenate_arrays(arrays, axis):
    return np.concatenate(arrays, axis=axis)

def stack_arrays(arrays, axis):
    return np.stack(arrays, axis=axis)

def stack_float_components(x, y):
    return np.stack((x, y), axis=-1)

def reshape_array(src, shape):
    return src.reshape(shape)

def transpose_view(src, order):
    return np.transpose(src, tuple(order))

def asarray(src, dtype=None):
    return np.asarray(src, dtype=dtype)

def roi_rectangle_writeback(image, rect, pt1, pt2, color, thickness):
    view = crop_roi(image, rect)
    cv2.rectangle(view, pt1, pt2, color, thickness)
    return image

def shift_contours(contours, offset):
    for contour in contours:
        contour[..., 0] += offset[0]
        contour[..., 1] += offset[1]
    return contours

REDUCTIONS = {"max": np.max, "min": np.min, "sum": np.sum, "mean": np.mean}

def reduce_array(src, op, axis, keepdims):
    if isinstance(axis, list):
        axis = tuple(axis)
    return np.asarray(REDUCTIONS[op](src, axis=axis, keepdims=keepdims))

def reduce_scalar(src, op):
    return REDUCTIONS[op](src).item()

def round_integer(src, dtype):
    target = np.dtype(dtype)
    if target.kind not in "iu":
        raise ValueError("丸め先には整数 dtype が必要")
    limits = np.iinfo(target)
    if src.dtype.kind in "iub":
        rounded = src
        source = np.iinfo(src.dtype) if src.dtype.kind != "b" else None
        too_small = source is not None and source.min < limits.min
        too_large = source is not None and source.max > limits.max
        if (too_small and np.any(rounded < limits.min)) or (
            too_large and np.any(rounded > limits.max)
        ):
            raise ValueError("丸めた値が指定した整数 dtype の範囲外")
    else:
        if src.dtype.kind != "f":
            raise ValueError("丸めには実数配列が必要")
        rounded = np.rint(src.astype(np.result_type(src.dtype, np.float64), copy=False))
        if not np.all(
            np.isfinite(rounded) & (rounded >= limits.min) & (rounded < limits.max + 1)
        ):
            raise ValueError("丸めた値が指定した整数 dtype の範囲外")
    return rounded.astype(target)

def empty_like(src):
    return np.empty_like(src)

def mask_as_uint8(src):
    return src.astype(np.uint8) * 255

def mask_as_bool(src):
    return src != 0

def as_region_mask(src):
    if src.ndim != 2 or src.dtype != np.uint8:
        raise ValueError("領域マスクには2次元の uint8 配列が必要")
    return src

def distance_cutoff(src, fraction):
    if not 0 <= fraction <= 1:
        raise ValueError("最大距離に掛ける係数は0以上1以下")
    return float(np.max(src)) * fraction

def image_size(src):
    height, width = src.shape[:2]
    if min(height, width) == 0:
        raise ValueError("幅と高さはともに正")
    return width, height

def scaled_image_size(size, fx, fy):
    width, height = size
    if min(fx, fy) <= 0 or not np.isfinite([fx, fy]).all():
        raise ValueError("拡大率は正の有限値")
    width, height = round(width * fx), round(height * fy)
    if min(width, height) < 1:
        raise ValueError("拡大率と変換先の幅・高さは正")
    return width, height

def select_ranked_contour(contours, rank, metric):
    if rank < 0:
        raise ValueError("順位はゼロ始まり")
    measure = {
        "area": cv2.contourArea,
        "perimeter": lambda contour: cv2.arcLength(contour, True),
    }[metric]
    return sorted(contours, key=measure, reverse=True)[rank]

def select_related_contour(collection, index, relation):
    contours, hierarchy = collection
    if not 0 <= index < len(contours):
        raise IndexError("参照する輪郭の番号が範囲外")
    column = {"next": 0, "previous": 1, "child": 2, "parent": 3}[relation]
    target = int(hierarchy[0, index, column])
    if target < 0:
        raise IndexError("指定した関係の輪郭がない")
    return contours[target]

def select_components(measurements, min_area):
    stats, centroids = measurements
    labels = np.flatnonzero(stats[1:, cv2.CC_STAT_AREA] >= min_area) + 1
    return labels, stats[labels], centroids[labels]

def selected_component_columns(selected):
    labels, stats, centroids = selected
    return labels, stats[:, :4], stats[:, cv2.CC_STAT_AREA], centroids

def offset_measurements(src, rect, kind):
    _, (left, top, _, _) = rect
    result = np.asarray(src).copy()
    if kind == "bbox" and result.shape[-1:] != (4,):
        raise ValueError("矩形は x, y, 幅, 高さの4要素")
    result[..., :2] += (left, top)
    if kind == "template_best_location":
        return tuple(map(int, result))
    return result

def defect_coordinates(contour, defects):
    if defects is None:
        return np.empty((0, 3, 2), dtype=np.int32), np.empty(0)
    if defects.ndim != 2 or defects.shape[1] != 4:
        raise ValueError("凸性欠陥は (N, 4) の配列が必要")
    indices = defects[:, :3]
    if np.any(indices < 0) or np.any(indices >= len(contour)):
        raise IndexError("凸性欠陥の添字が元輪郭の範囲外")
    return contour.reshape(-1, 2)[indices], defects[:, 3] / 256.0

def crop_roi(image, rect):
    _, (left, top, width, height) = rect
    return crop_rect(image, (left, top, width, height))

def crop_rect(image, rect):
    left, top, width, height = rect
    rows, cols = image.shape[:2]
    if min(left, top) < 0 or min(width, height) <= 0:
        raise ValueError("矩形の原点は非負、幅と高さは正")
    if left + width > cols or top + height > rows:
        raise ValueError("矩形が画像の外にある")
    return image[top : top + height, left : left + width]

def image_shape(src):
    return src.shape

def image_axes(size):
    return tuple(size)

def padding_difference(current, target):
    if not 0 < current <= target:
        raise ValueError("画像の軸長は正で、拡張後に短くならない")
    return target - current

def zeros_like(src):
    return np.zeros_like(src)

def channel_plane(src, index):
    channels = src.shape[2] if src.ndim == 3 else 1
    if not 0 <= index < channels:
        raise IndexError("チャンネル番号が範囲外")
    return src[..., index] if src.ndim == 3 else src

def merge_planes(planes):
    if not planes or any(
        p.ndim != 2 or p.shape != planes[0].shape or p.dtype != planes[0].dtype
        for p in planes
    ):
        raise ValueError("同じ形・型の2次元平面が必要")
    return np.stack(planes, axis=-1)

def histogram_images(first, second=None):
    if first.dtype not in (np.uint8, np.uint16, np.float32):
        raise ValueError("集計する画像は uint8、uint16 または float32")
    if second is None:
        return (first,)
    if first.shape[:2] != second.shape[:2] or first.dtype != second.dtype:
        raise ValueError("ヒストグラムに渡す画像の大きさと型は一致させる")
    return first, second

def append_histogram_image(images, src):
    histogram_images(images[0], src)
    return (*images, src)

def histogram_mask(src):
    return np.asarray(src != 0, dtype=np.uint8)

def histogram_parameters(channels, bins, ranges):
    channels = tuple(map(index, channels))
    bins = tuple(map(index, bins))
    ranges = tuple(ranges)
    if not channels or len(channels) != len(bins) or len(ranges) != 2 * len(bins):
        raise ValueError("チャンネル・ビン数・範囲の次元をそろえる")
    if min(channels) < 0 or min(bins) < 1:
        raise ValueError("チャンネルは非負、ビン数は正の整数")
    if not np.isfinite(ranges).all() or not all(
        a < b for a, b in zip(ranges[::2], ranges[1::2])
    ):
        raise ValueError("範囲の下端は上端より小さい値")
    return channels, bins, ranges

def scaled_maximum(src, factor):
    return float(np.max(src)) * factor

def image_mean(src):
    return float(np.mean(src))

def indices_xy(indices):
    rows, columns = indices
    return np.column_stack((columns, rows))

def image_indices(src):
    if src.ndim != 2:
        raise ValueError("画像の位置を得るには単一の2次元平面が必要")
    return np.nonzero(src)

def contour_to_points(contour):
    return contour.reshape(-1, 2)

def points_to_contour(points):
    if points.ndim != 2 or points.shape[1] != 2 or points.dtype != np.int32:
        raise ValueError("輪郭には順序付きの int32 の N×2 座標が必要")
    return points.reshape(-1, 1, 2)

def dft_polar(src):
    real, imaginary = cv2.split(src)
    return cv2.cartToPolar(real, imaginary)

def grabcut_foreground(src):
    return np.isin(src, (cv2.GC_FGD, cv2.GC_PR_FGD)).astype(np.uint8) * 255

def grabcut_label_buffer(src):
    return np.zeros(src.shape[:2], np.uint8)

def grabcut_model_buffer(src):
    image_size(src)
    return np.zeros((1, 65), np.float64)

def drawing_result(src, drawn):
    return drawn[-1] if len(drawn) else src.copy()

REINTERPRETATIONS = {
    "as_region_mask": {"src": {"foreground_coverage": "filled_region"}},
}

def split_pair(image):
    """The capture consists of two equally wide monochrome views."""
    if image.ndim != 2 or image.shape[1] % 2 or not image.size:
        raise ValueError("横に並べた同じ幅の濃淡画像が必要です")
    left, right = np.hsplit(image, 2)
    return left.copy(), right.copy()

def ratio_matches(candidates, ratio=0.75):
    """A missing or tied second neighbour cannot establish distinctiveness."""
    if not 0 < ratio < 1:
        raise ValueError("距離比は0より大きく1未満にしてください")
    return tuple(
        first
        for row in candidates
        if len(row) >= 2
        for first, second in [row[:2]]
        if first.queryIdx == second.queryIdx
        and first.trainIdx != second.trainIdx
        and 0 <= first.distance < ratio * second.distance < np.inf
    )

def match_points(keypoints1, keypoints2, matches):
    a, b = [], []
    for m in matches:
        if not (
            0 <= m.queryIdx < len(keypoints1) and 0 <= m.trainIdx < len(keypoints2)
        ):
            raise ValueError("対応の添字が特徴点列の範囲外です")
        a.append(keypoints1[m.queryIdx].pt)
        b.append(keypoints2[m.trainIdx].pt)
    return tuple(np.asarray(pts, np.float32).reshape(-1, 1, 2) for pts in (a, b))

def median_shift(first, second):
    if first.shape != second.shape:
        raise ValueError("対応する2点列の形状が異なります")
    if not first.size:
        return {"count": 0, "dx": None, "dy": None}
    dx, dy = np.median((second - first).reshape(-1, 2), axis=0)
    return {"count": len(first), "dx": float(dx), "dy": float(dy)}

def keypoint_positions(keypoints):
    """Preserve the ordering used by sparse point tracking."""
    return np.asarray([p.pt for p in keypoints], dtype=np.float32).reshape(-1, 1, 2)

def tracked_pairs(first, second, status):
    if not len(first) == len(second) == len(status):
        raise ValueError("追跡点と追跡成否の件数が異なります")
    keep = status.reshape(-1) == 1
    return first[keep], second[keep]

def disparity_pixels(disparity):

    return disparity.astype(np.float32) / np.float32(16)

def exposure_series(dark, middle, bright, seconds):
    frames = (dark, middle, bright)
    if any(
        a.dtype != np.uint8
        or a.ndim != 3
        or a.shape[2] != 3
        or a.shape != middle.shape
        or min(a.shape[:2]) < 32
        for a in frames
    ):
        raise ValueError(
            "露出合成には同じ寸法の32画素以上の8ビットBGR画像3枚が必要です"
        )
    times = np.asarray(seconds, np.float32)
    if (
        times.shape != (3,)
        or not np.isfinite(times).all()
        or times[0] <= 0
        or not np.all(np.diff(times) > 0)
    ):
        raise ValueError("露出時間は短い順に正の値3つを指定します")
    return frames, times

def display_bgr(linear):
    if linear.ndim != 3 or linear.shape[2] != 3 or not np.isfinite(linear).all():
        raise ValueError("表示に必要な有限の3チャンネル画像ではありません")
    return np.rint(np.clip(linear, 0.0, 1.0) * 255).astype(np.uint8)

def order_labelled_quads(points, labels):
    """Keep each undecoded location alongside the empty string it came with."""
    if points.shape != (len(labels), 4, 2) or not np.isfinite(points).all():
        raise ValueError("四隅と文字列を1組ずつ対応付けられません")
    centers = points.mean(axis=1)
    order = np.lexsort((centers[:, 1], centers[:, 0]))
    texts = tuple(labels[i] for i in order)
    return points[order], texts, sum(bool(t) for t in texts)

def image_bounds(image):
    h, w = image.shape[:2]
    return 0, 0, w, h

def point_rows(points):
    if points is None:
        return np.empty((0, 2), np.float32)
    data = np.asarray(points)
    if (
        data.ndim not in (2, 3)
        or data.shape[-1] != 2
        or (data.ndim == 3 and data.shape[1] != 1)
    ):
        raise ValueError("座標は1点あたり2成分で指定してください")
    return data.reshape(-1, 2)

def triangle_edges(triangles):
    """Discard virtual boundary vertices by using the bounded triangle list."""
    t = triangles.reshape(-1, 3, 2)
    ends = np.stack([t, np.roll(t, -1, axis=1)], axis=2).reshape(-1, 2, 2)
    if len(ends):
        _, indices = np.unique(
            np.sort(ends.view(np.uint64).reshape(-1, 2), axis=1),
            axis=0,
            return_index=True,
        )
        ends = ends[np.sort(indices)]
    return ends.reshape(-1, 4)

def descriptor_set(matrix):
    if (
        len(matrix) < 2
        or matrix.ndim != 2
        or matrix.shape[1] != 128
        or not np.isfinite(matrix).all()
    ):
        raise ValueError("SIFTの記述子が2行以上必要です")
    return (matrix,)

def ranked_matches(indices, distances):
    if (
        indices.shape != distances.shape
        or indices.ndim != 2
        or np.any(indices < 0)
        or not np.isfinite(distances).all()
    ):
        raise ValueError("近傍の添字と距離が一致しません")
    return tuple(
        tuple(cv2.DMatch(i, int(j), 0, float(d)) for j, d in zip(ids, row, strict=True))
        for i, (ids, row) in enumerate(zip(indices, distances, strict=True))
    )

def visible_points(grid):
    xyz = grid.reshape(-1, 4)[:, :3]
    return np.ascontiguousarray(xyz[np.isfinite(xyz).all(axis=1)])

def pair_images(first, second):
    return first, second

def translation_initial(reference):
    if reference.ndim != 2:
        raise ValueError("基準には濃淡画像が必要です")
    return np.eye(2, 3, dtype=np.float32)

def feature_subset(image, keypoints, descriptors, count):
    """Bound pairwise matching cost while keeping row and point order aligned."""
    if len(keypoints) != len(descriptors) or not 2 <= count <= 256:
        raise ValueError("特徴点と記述子の件数または選択数が不正です")
    if len(keypoints) < 2 or image.min() == image.max():
        raise ValueError("照合できる濃淡の変化または特徴点がありません")
    points = keypoints[:count]
    coords = keypoint_positions(points).reshape(-1, 2)
    return points, descriptors[:count].copy(), coords, tuple(image.shape[:2][::-1])

OPERATIONS = {
    "feature_subset": feature_subset,
    "pair_images": pair_images,
    "translation_initial": translation_initial,
    "visible_points": visible_points,
    "descriptor_set": descriptor_set,
    "ranked_matches": ranked_matches,
    "image_bounds": image_bounds,
    "point_rows": point_rows,
    "triangle_edges": triangle_edges,
    "order_labelled_quads": order_labelled_quads,
    "exposure_series": exposure_series,
    "display_bgr": display_bgr,
    "split_pair": split_pair,
    "keypoint_positions": keypoint_positions,
    "tracked_pairs": tracked_pairs,
    "ratio_matches": ratio_matches,
    "match_points": match_points,
    "median_shift": median_shift,
    "disparity_pixels": disparity_pixels,
    "roi_slice": roi_slice,
    "filter_area": filter_area,
    "offset_xy": offset_xy,
    "pack_xy": pack_xy,
    "tag_roi": tag_roi,
    "collect_rois": collect_rois,
    "uncalibrated": uncalibrated,
    "add": add,
    "mask_assign": mask_assign,
    "select_index": select_index,
    "slice_ranges": slice_ranges,
    "select_where": select_where,
    "cast_array": cast_array,
    "cast_plane": cast_plane,
    "absolute": absolute,
    "clip_array": clip_array,
    "convert_linear": convert_linear,
    "divide_to_float32": divide_to_float32,
    "elementwise": elementwise,
    "compare_elements": compare_elements,
    "assign_where": assign_where,
    "nonzero_indices": nonzero_indices,
    "where_indices": where_indices,
    "group_arrays": group_arrays,
    "wrap_array": wrap_array,
    "append_array": append_array,
    "collection_item": collection_item,
    "concatenate_arrays": concatenate_arrays,
    "stack_arrays": stack_arrays,
    "stack_float_components": stack_float_components,
    "reshape_array": reshape_array,
    "transpose_view": transpose_view,
    "asarray": asarray,
    "roi_rectangle_writeback": roi_rectangle_writeback,
    "shift_contours": shift_contours,
    "reduce_array": reduce_array,
    "reduce_scalar": reduce_scalar,
    "round_integer": round_integer,
    "empty_like": empty_like,
    "mask_as_uint8": mask_as_uint8,
    "mask_as_bool": mask_as_bool,
    "as_region_mask": as_region_mask,
    "distance_cutoff": distance_cutoff,
    "image_size": image_size,
    "scaled_image_size": scaled_image_size,
    "select_ranked_contour": select_ranked_contour,
    "select_related_contour": select_related_contour,
    "select_components": select_components,
    "selected_component_columns": selected_component_columns,
    "offset_measurements": offset_measurements,
    "defect_coordinates": defect_coordinates,
    "crop_roi": crop_roi,
    "crop_rect": crop_rect,
    "image_shape": image_shape,
    "image_axes": image_axes,
    "padding_difference": padding_difference,
    "zeros_like": zeros_like,
    "channel_plane": channel_plane,
    "merge_planes": merge_planes,
    "histogram_images": histogram_images,
    "append_histogram_image": append_histogram_image,
    "histogram_mask": histogram_mask,
    "histogram_parameters": histogram_parameters,
    "scaled_maximum": scaled_maximum,
    "image_mean": image_mean,
    "indices_xy": indices_xy,
    "image_indices": image_indices,
    "contour_to_points": contour_to_points,
    "points_to_contour": points_to_contour,
    "dft_polar": dft_polar,
    "grabcut_foreground": grabcut_foreground,
    "grabcut_label_buffer": grabcut_label_buffer,
    "grabcut_model_buffer": grabcut_model_buffer,
    "drawing_result": drawing_result,
}

def hierarchy_rows(hierarchy):
    return [] if hierarchy is None else hierarchy[0]

def contour_depths(hierarchy):
    depths = []
    for row in hierarchy:
        parent = row[3]
        depth = 0
        while parent != -1:
            parent = hierarchy[parent][3]
            depth += 1
        depths.append(depth)
    return depths

def contours_outer_tree(contours, hierarchy):
    return [
        contour
        for contour, depth in zip(contours, contour_depths(hierarchy_rows(hierarchy)))
        if depth % 2 == 0
    ]

def parents_tree(hierarchy):
    rows = hierarchy_rows(hierarchy)
    return [row[3] for row, depth in zip(rows, contour_depths(rows)) if depth % 2 == 1]

def array_metadata(array):
    return {"dtype": str(array.dtype), "shape": list(array.shape)}

PROJECTIONS = {
    "array_metadata": array_metadata,
    "contours_outer_ccomp": lambda contours, hierarchy: [
        c for c, row in zip(contours, hierarchy_rows(hierarchy)) if row[3] == -1
    ],
    "contours_holes_ccomp": lambda contours, hierarchy: [
        c for c, row in zip(contours, hierarchy_rows(hierarchy)) if row[3] != -1
    ],
    "parents": lambda hierarchy: [row[3] for row in hierarchy_rows(hierarchy)],
    "hierarchy": hierarchy_rows,
    "contours_outer_tree": contours_outer_tree,
    "parents_tree": parents_tree,
    "boxes": lambda stats: stats[1:, :4],
    "areas": lambda stats: stats[1:, cv2.CC_STAT_AREA],
    "points_or_empty": lambda points: (
        np.empty((0, 1, 2), np.float64) if points is None else points
    ),
    "centers": lambda centroids: centroids[1:],
    "count_foreground": lambda n: n - 1,
}
