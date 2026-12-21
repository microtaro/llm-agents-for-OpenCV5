from dataclasses import dataclass
from functools import lru_cache

from ..table import table
from . import color_view

@dataclass(frozen=True)
class Layout:

    raster: bool
    ndim: int | None = None
    component: int | None = None
    space: str | None = None

    def moved(self, n, position):
        if self.space and position is not None:
            return Layout(False, n, position, self.space)
        return Layout(False, n)

    def describe(self):
        view = {"raster": self.raster}
        if self.space and self.component is not None:
            view.update(
                {
                    "component_axis": self.component,
                    "color_space": self.space,
                    "ndim": self.ndim,
                }
            )
        return view

_FIELDS = frozenset(
    {
        "accumulation_frame",
        "accumulation_u16_image",
        "alpha_color_image",
        "bgr_image",
        "bgr_u16_image",
        "blend_weight_map",
        "chromatic_corrected_image",
        "color_boosted_image",
        "color_image",
        "comparison_mask_u8",
        "composite_background",
        "composited_image",
        "corner_response",
        "decoded_image",
        "denoised_image",
        "directional_difference",
        "distance_map",
        "distance_map_u8",
        "drawn_image",
        "edge_map",
        "finite_value_mask",
        "float_color_image",
        "float_gradient_image",
        "float_region_mask",
        "floating_plane",
        "flood_fill_mask",
        "grabcut_label_buffer",
        "grabcut_mask",
        "foreground_codes",
        "qr_rectified",
        "hdr_view",
        "hdr_radiance",
        "gray_float64_image",
        "gray_float_image",
        "gray_image",
        "gray_u16_image",
        "histogram_mask",
        "image_gradient",
        "label_image",
        "label_image_u16",
        "linear_filter_response",
        "local_filter_statistic",
        "markers",
        "mog2_foreground_mask",
        "morphology_response",
        "nearest_zero_labels",
        "offset_label_image",
        "operation_mask",
        "optical_flow_field",
        "pencil_sketch_color",
        "pencil_sketch_gray",
        "pixel_product_sum",
        "pixel_running_average",
        "pixel_square_sum",
        "pixel_sum",
        "pseudocolor_image",
        "raster_color_buffer",
        "raster_depth_buffer",
        "region_mask",
        "remapped_gray_intensity",
        "restorable_image",
        "rgbd_depth_image",
        "rgbd_validity_mask",
        "rgbd_warp_image",
        "signed_binary_image",
        "signed_gradient_image",
        "single_channel_array",
        "stereo_disparity",
        "template_binary_mask",
        "template_match_map",
        "template_patch",
        "template_weight_mask",
        "tracking_image",
        "tracking_probability",
        "undistorted_image",
        "unsigned_gradient_image",
        "w5_bayer_sensor_image",
        "w5_bgra_image",
        "watershed_regions",
    }
)

@lru_cache(maxsize=1024)
def _field(info):
    if not info:
        return False
    return bool(table.facts().ancestors.get(info, {info}) & _FIELDS)

def declared(spec):
    info = spec.get("info")
    shape = spec.get("shape")
    raster = _field(info)
    if raster:
        for size in (3, 4):
            if space := color_view.space_of(spec, [1, 1, size]):
                return Layout(True, 3, 2, space)
    return Layout(raster, len(shape) if shape is not None else None)

def is_raster(shape, spec):
    if not shape or len(shape) not in (2, 3) or not all(shape):
        return False
    if len(shape) == 3 and shape[2] not in (1, 2, 3, 4):
        return False
    spec = spec or {}
    if "layout" in spec:
        return spec["layout"]["raster"]
    if spec.get("info"):
        return _field(spec["info"])

    return min(shape[:2]) > 4

def _constant_axis(value, n):
    return value % n if n and isinstance(value, int) and -n <= value < n else None

def _reduce(source, args):
    raw = args.get("axis")
    axes = raw if isinstance(raw, (list, tuple)) else [raw]
    removed = {_constant_axis(i, source.ndim) for i in axes}
    if None in removed or not source.ndim:
        return Layout(False)
    keep = args.get("keepdims", False)
    n = source.ndim if keep else source.ndim - len(removed)
    c = source.component
    if source.raster and removed == {2} and source.ndim == 3:
        return Layout(True, n)
    if c is None or c in removed:
        return Layout(False, n)
    return source.moved(n, c if keep else c - sum(i < c for i in removed))

def _reshape(source, args):
    shape = args.get("shape")
    if not isinstance(shape, (tuple, list)) or not shape:
        return Layout(False)

    if (
        source.space
        and source.component == source.ndim - 1
        and shape[-1] == color_view.channel_count(source.space)
    ):
        return source.moved(len(shape), len(shape) - 1)
    return Layout(False, len(shape))

def _transpose(source, args):
    order = args.get("order")
    if not isinstance(order, (tuple, list)):
        return Layout(False)
    axes = [_constant_axis(i, len(order)) for i in order]
    if (
        source.component is None
        or source.component not in axes
        or len(order) != source.ndim
    ):
        return Layout(False, len(order))
    if axes == list(range(len(order))):
        return source
    return source.moved(len(order), axes.index(source.component))

_AXIS_OPERATIONS = {
    "reshape_array": _reshape,
    "transpose_view": _transpose,
    "reduce_array": _reduce,
}
_SAME_AXES = frozenset(
    {
        "absolute",
        "clip_array",
        "cast_array",
        "round_integer",
        "zeros_like",
        "empty_like",
        "asarray",
    }
)

def _broadcast(inputs):

    layouts = list(inputs.values())
    if not layouts:
        return Layout(False)
    if len(layouts) == 1:
        return layouts[0]
    n = max((s.ndim or 0) for s in layouts)
    tagged = {
        (s.space, s.ndim - s.component)
        for s in layouts
        if s.space and s.component is not None
    }
    raster = any(s.raster and (not s.ndim or s.ndim == n) for s in layouts)
    if len(tagged) != 1 or any(s.ndim is None for s in layouts):
        return Layout(raster)
    space, tail = next(iter(tagged))
    return Layout(raster, n, n - tail, space)

def layouts(flow, kinds):
    """Compute once per program, using the operation identities verified by the table."""
    found = {
        name: declared(kinds.get(name) or spec)
        for name, spec in flow.get("inputs", {}).items()
    }
    raster_groups = set()
    calls = table.facts().calls
    for step in flow.get("steps", []):
        call = calls.get(step.get("call")) or {}
        op = call.get("python_name") if call.get("kind") == "numpy" else None
        ports = step.get("inputs") or {}
        inputs = {
            k: found[v] for k, v in ports.items() if isinstance(v, str) and v in found
        }
        src = inputs.get("src")
        transform = _AXIS_OPERATIONS.get(op)
        for ref in step.get("outputs", {}):
            spec = kinds.get(ref) or {}
            view = declared(spec)
            operation = call.get("python_name")
            if spec.get("info") == "channel_planes" or (
                operation == "group_arrays"
                and inputs.keys() == ports.keys()
                and inputs
                and all(v.raster for v in inputs.values())
            ):
                raster_groups.add(ref)
            elif operation in {"cv2.merge", "merge_planes"}:
                group = ports.get("mv", ports.get("planes"))
                if isinstance(group, str) and group in raster_groups:
                    view = Layout(True, 3)
            elif src and transform:
                view = transform(src, step.get("args") or {})
            elif src and op in _SAME_AXES:
                view = src
            elif (call.get("numeric_rule") or {}).get("shape") == "broadcast":
                view = _broadcast(inputs)
            found[ref] = view
    return {ref: layout.describe() for ref, layout in found.items()}

def components(spec, shape):
    layout = spec.get("layout") or {}
    axis = layout.get("component_axis")
    space = layout.get("color_space")
    if (
        axis is not None
        and space
        and len(shape) == layout.get("ndim")
        and shape[axis] == color_view.channel_count(space)
    ):
        return {"axis": axis, "space": space}
    return None
