"""Render one comparison cell from the same typed preview as the interactive view."""

from dataclasses import dataclass

import cv2
import numpy as np

from . import check, coordinates, visuals

_BG = (55, 36, 20)
_INK = (201, 237, 93)

def spec_for(flow, show):
    if not flow or not show:
        return None
    kinds = {}
    if not check.check(flow, kinds_by_ref=kinds)["ok"]:
        return None
    results = flow.get("results") or {"result": flow.get("result")}
    return coordinates.viewed_specs(flow, kinds).get(results.get(show, show))

def _label(img, text, x=6, y=18):
    cv2.putText(
        img,
        text,
        (x, y),
        cv2.FONT_HERSHEY_SIMPLEX,
        min(1.0, max(0.35, img.shape[1] / 560)),
        (242, 242, 242),
        1,
        cv2.LINE_AA,
    )

@dataclass
class Scaled:
    """Only a bounded sample of each value waits for the rest of the sheet."""

    group: tuple
    limits: list
    width: int
    parts: list | None = None
    field: np.ndarray | None = None

    def draw(self, bounds):
        if self.field is not None:
            from .visual_delta import signed_colors

            pixels = signed_colors(self.field, max(bounds))
            height = round(self.width * pixels.shape[0] / pixels.shape[1])
            return cv2.resize(
                pixels,
                (self.width, max(1, min(self.width * 4, height))),
                interpolation=cv2.INTER_NEAREST,
            )
        return _plot(self.parts, self.width, bounds if self.limits else [])

def finish(cells):
    """Compare like fields on a common scale, without retaining the inputs."""
    ranges = {}
    for panel in cells.values():
        if isinstance(panel, Scaled):
            ranges.setdefault(panel.group, []).extend(panel.limits)
    for key, panel in cells.items():
        if isinstance(panel, Scaled):
            cells[key] = panel.draw(ranges[panel.group])

def _group(spec, mode):

    return (
        spec.get("info"),
        spec.get("unit"),
        (spec.get("attrs") or {}).get("frame"),
        mode,
    )

def signed(value, spec, limit, width):
    from .visual_delta import signed_sample

    field = signed_sample(value, width).copy()
    return Scaled(_group(spec, "signed"), [limit], width, field=field)

def _numeric(value, spec, view, width):

    n = (view.get("slice") or {}).get("total", 1)
    parts = [
        view,
        *(visuals.preview(value, spec, plane=i) for i in range(1, min(4, n))),
    ]
    limits = [p[k] for p in parts for k in ("min", "max") if p and k in p]
    return Scaled(_group(spec, view["mode"]), limits, width, parts=parts)

def _plot(parts, width, limits):
    view = parts[0]
    n = (view.get("slice") or {}).get("total", 1)
    h = max(80, width // 2)
    img = np.full((h + 28, width, 3), _BG, np.uint8)
    if not limits:
        _label(img, "No finite values")
        return img
    lo, hi = min(limits), max(limits)
    span = hi - lo or 1
    if not np.isfinite(span):
        _label(img, "Out of range")
        return img
    _label(img, f"{lo:.4g} .. {hi:.4g}" + (f"   1-{len(parts)}/{n}" if n > 1 else ""))
    if view["mode"] == "graph":
        values = view["data"][0]
        slots = view.get("indices", range(len(values)))
        last = None
        for i, v in zip(slots, values, strict=True):
            if not np.isfinite(v):
                last = None
                continue
            xy = (
                round(4 + (width - 9) * i / max(1, view["count"] - 1)),
                round(26 + (h - 6) * (hi - v) / span),
            )
            if last is not None:
                cv2.line(img, last, xy, _INK, 2, cv2.LINE_AA)
            else:
                cv2.circle(img, xy, 2, _INK, -1)
            last = xy
        return img
    cols = 2 if n > 1 else 1
    w = width // cols
    height = h // (2 if n > 2 else 1)
    for i, part in enumerate(parts):
        if not part:
            continue
        x, y = (i % cols) * w, 26 + (i // cols) * height
        a = np.asarray(part["data"], np.float64)
        valid = np.isfinite(a)
        t = np.zeros_like(a)
        t[valid] = (a[valid] - lo) / span if hi != lo else 0.5

        hls = np.empty((*a.shape, 3), dtype=np.float32)
        if lo < 0 <= hi:
            f = np.where(valid, np.abs(a) / max(abs(lo), hi), 0)
            hls[..., 0] = np.where(a > 0, 165, 30)
            hls[..., 1] = 0.24 + 0.42 * np.sqrt(f)
            hls[..., 2] = 0.24 + 0.48 * f
        else:
            hls[..., 0] = 225 - t * 65
            hls[..., 1] = 0.18 + t * 0.54
            hls[..., 2] = 0.64
        patch = (
            (cv2.cvtColor(hls, cv2.COLOR_HLS2BGR) * 255).clip(0, 255).astype(np.uint8)
        )
        if lo < 0 <= hi:
            patch[a == 0] = (74, 56, 41)
        patch[~valid] = (125, 90, 146)
        img[y : y + height - 2, x : x + w - 2] = cv2.resize(
            patch, (w - 2, height - 2), interpolation=cv2.INTER_NEAREST
        )
    return img

def _geometry(view, image, width):

    if not isinstance(image, np.ndarray) or view.get("frame", "camera") != "camera":
        panel = np.full((max(64, width // 2), width, 3), _BG, np.uint8)
        _label(panel, f"{view['mode']} x {view['count']}")
        return panel
    from ..pictures import as_image

    h, w = image.shape[:2]
    k = width / w
    height = max(1, min(4 * width, round(h * k)))
    img = np.asarray(as_image(image).convert("L"))
    out = cv2.cvtColor(cv2.resize(img, (width, height)), cv2.COLOR_GRAY2BGR) // 2

    def point(x, y):
        return tuple(
            np.clip(np.rint([x * k, y * height / h]), -1e6, 1e6).astype(int).tolist()
        )

    def poly(points, closed):
        pts = np.array([point(x, y) for x, y in points], dtype=np.int32)
        if len(pts) > 1:
            cv2.polylines(out, [pts], closed, _INK, 2, cv2.LINE_AA)
        elif len(pts):
            cv2.circle(out, tuple(pts[0]), 2, _INK, -1)

    data = view["data"]
    mode = view["mode"]
    if mode in ("path", "polygon"):
        start = 0
        for length in view.get("groups", [len(data)]):
            poly(data[start : start + length], mode == "polygon")
            start += length
    else:
        for x, y, *args in data:
            if mode == "rect":
                cv2.rectangle(
                    out, point(x, y), point(x + args[0], y + args[1]), _INK, 2
                )
            elif mode == "segments":
                cv2.line(out, point(x, y), point(*args), _INK, 2)
            elif mode in ("points", "circles"):
                cv2.circle(
                    out,
                    point(x, y),
                    min(1_000_000, max(1, round(args[0] * k))) if args else 3,
                    _INK,
                    2 if args else -1,
                )
            elif mode in ("rotated", "ellipse"):
                a, b, theta = args
                if max(abs(x), abs(y), a, b, abs(theta)) > 1e7:
                    continue
                if mode == "rotated":
                    poly(cv2.boxPoints(((x, y), (a, b), theta)), True)
                else:
                    cv2.ellipse(
                        out, point(x, y), point(a / 2, b / 2), theta, 0, 360, _INK, 2
                    )
    return out

def draw(value, spec, image, width):
    if not spec or value is None:
        return None
    view = visuals.preview(value, spec)
    if view:
        if view["mode"] in {"graph", "matrix"}:
            return _numeric(value, spec, view, width)
        return _geometry(view, image, width)
    if isinstance(value, (float, int, np.number)):
        cell = np.full((max(64, width // 2), width, 3), _BG, np.uint8)
        _label(cell, str(value), y=cell.shape[0] // 2)
        return cell
    return None
