#!/usr/bin/env python3
"""Project supplied 2026 team paint/decal atlases onto the RB22's existing UVs."""

from __future__ import annotations

import argparse
import heapq
import json
import math
import struct
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image


RB22_GLB = Path("public/cars/hyper-rb22/model/redbull22.glb")
DEFAULT_BAKE_SIZE = 4096
TEAMS = {
    "aston-martin": ("2026-aston-martin-amr26", "f1_2026_amr26.glb"),
    "audi": ("2026-audi-r26", "f1_2026_r26.glb"),
    "cadillac": ("2026-cadillac-mac-26", "f1_2026_mac26.glb"),
    "ferrari": ("2026-ferrari-sf-26", "f1_2026_sf26.glb"),
    "haas": ("2026-haas-vf-26", "fia_f1_2026_car.glb"),
    "mclaren": ("2026-mclaren-mcl40", "f1_2026_mcl40.glb"),
    "mercedes": ("2026-mercedes-w17", "f1_2026_w17.glb"),
    "williams": ("2026-williams-fw48", "f1 2026.glb"),
}
ACCESSOR_FORMATS = {
    5121: ("B", 1),
    5123: ("H", 2),
    5125: ("I", 4),
    5126: ("f", 4),
}
ACCESSOR_WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


@dataclass
class Triangle:
    points: tuple[tuple[float, float, float], ...]
    uvs: tuple[tuple[float, float], ...]
    image: "TextureImage"
    center: tuple[float, float, float]


@dataclass
class TextureImage:
    width: int
    height: int
    channels: int
    pixels: bytes


@dataclass
class KdNode:
    triangle: int
    axis: int
    split: float
    left: "KdNode | None"
    right: "KdNode | None"


def read_glb(path: Path) -> tuple[dict[str, Any], bytes]:
    data = path.read_bytes()
    if data[:4] != b"glTF":
        raise ValueError(f"{path} is not a GLB file")
    offset = 12
    document = None
    binary = b""
    while offset < len(data):
        length, chunk_type = struct.unpack_from("<II", data, offset)
        offset += 8
        chunk = data[offset : offset + length]
        offset += length
        if chunk_type == 0x4E4F534A:
            document = json.loads(chunk.decode("utf-8"))
        elif chunk_type == 0x004E4942:
            binary = chunk
    if document is None:
        raise ValueError(f"{path} has no glTF JSON chunk")
    return document, binary


def read_accessor(document: dict[str, Any], binary: bytes, index: int) -> list[tuple[Any, ...]]:
    accessor = document["accessors"][index]
    view = document["bufferViews"][accessor["bufferView"]]
    format_code, component_bytes = ACCESSOR_FORMATS[accessor["componentType"]]
    width = ACCESSOR_WIDTHS[accessor["type"]]
    element_bytes = component_bytes * width
    stride = view.get("byteStride", element_bytes)
    start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    return [
        struct.unpack_from(f"<{format_code * width}", binary, start + item * stride)
        for item in range(accessor["count"])
    ]


def transform_point(point: tuple[float, ...], node_chain: list[dict[str, Any]]) -> tuple[float, float, float]:
    x, y, z = point
    for node in node_chain:
        if "matrix" in node:
            matrix = node["matrix"]
            x, y, z = (
                matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
                matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
                matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
            )
            continue
        sx, sy, sz = node.get("scale", (1.0, 1.0, 1.0))
        x, y, z = x * sx, y * sy, z * sz
        qx, qy, qz, qw = node.get("rotation", (0.0, 0.0, 0.0, 1.0))
        tx = 2.0 * (qy * z - qz * y)
        ty = 2.0 * (qz * x - qx * z)
        tz = 2.0 * (qx * y - qy * x)
        x += qw * tx + qy * tz - qz * ty
        y += qw * ty + qz * tx - qx * tz
        z += qw * tz + qx * ty - qy * tx
        translation = node.get("translation", (0.0, 0.0, 0.0))
        x, y, z = x + translation[0], y + translation[1], z + translation[2]
    return x, y, z


def node_chains(document: dict[str, Any]) -> list[list[dict[str, Any]]]:
    nodes = document.get("nodes", [])
    parents = {child: index for index, node in enumerate(nodes) for child in node.get("children", [])}
    chains = []
    for index in range(len(nodes)):
        chain = []
        current = index
        while current in parents:
            chain.append(nodes[current])
            current = parents[current]
        chain.append(nodes[current])
        chains.append(list(reversed(chain)))
    return chains


def image_from_gltf(
    document: dict[str, Any], binary: bytes, image_index: int, glb_path: Path
) -> TextureImage:
    image = document["images"][image_index]
    if "bufferView" in image:
        view = document["bufferViews"][image["bufferView"]]
        start = view.get("byteOffset", 0)
        encoded = binary[start : start + view["byteLength"]]
    elif "uri" in image:
        encoded = (glb_path.parent / image["uri"]).read_bytes()
    else:
        raise ValueError(f"Image {image_index} in {glb_path} has no data")
    with Image.open(BytesIO(encoded)) as source:
        decoded = source.convert("RGBA")
        return TextureImage(decoded.width, decoded.height, 4, decoded.tobytes())


def material_image(
    document: dict[str, Any], binary: bytes, material_index: int, glb_path: Path,
    image_cache: dict[int, TextureImage],
) -> TextureImage | None:
    material = document["materials"][material_index]
    pbr = material.get("pbrMetallicRoughness", {})
    texture_info = pbr.get("baseColorTexture")
    if not texture_info:
        return None
    texture = document["textures"][texture_info["index"]]
    source_index = texture.get("source")
    if source_index is None:
        extensions = texture.get("extensions", {})
        source_index = (
            extensions.get("KHR_texture_basisu", {}).get("source")
            or extensions.get("EXT_texture_webp", {}).get("source")
        )
    if source_index is None:
        return None
    if source_index not in image_cache:
        image_cache[source_index] = image_from_gltf(document, binary, source_index, glb_path)
    return image_cache[source_index]


def is_paint(name: str) -> bool:
    lowered = name.lower()
    return (
        "paint" in lowered
        or lowered.startswith("chasis")
        or lowered.startswith("chassis")
    ) and not any(term in lowered for term in ("decal", "steer", "wheel", "_sw_"))


def is_decal(name: str) -> bool:
    lowered = name.lower()
    return "decal" in lowered and not any(term in lowered for term in ("steer", "wheel", "_sw_"))


def surface_triangles(
    document: dict[str, Any],
    binary: bytes,
    glb_path: Path,
    selector: Any,
) -> list[Triangle]:
    chains = node_chains(document)
    image_cache: dict[int, TextureImage] = {}
    triangles = []
    for node_index, node in enumerate(document.get("nodes", [])):
        if "mesh" not in node:
            continue
        mesh = document["meshes"][node["mesh"]]
        for primitive in mesh.get("primitives", []):
            material_index = primitive.get("material")
            if material_index is None:
                continue
            name = document["materials"][material_index].get("name", "")
            if not selector(name):
                continue
            image = material_image(
                document, binary, material_index, glb_path, image_cache
            )
            if image is None:
                continue
            attributes = primitive["attributes"]
            if "TEXCOORD_0" not in attributes:
                continue
            positions = read_accessor(document, binary, attributes["POSITION"])
            uvs = read_accessor(document, binary, attributes["TEXCOORD_0"])
            if "indices" in primitive:
                indices = [row[0] for row in read_accessor(document, binary, primitive["indices"])]
            else:
                indices = list(range(len(positions)))
            if primitive.get("mode", 4) != 4:
                continue
            for offset in range(0, len(indices) - 2, 3):
                ids = indices[offset : offset + 3]
                points = tuple(transform_point(positions[i], chains[node_index]) for i in ids)
                uv_triangle = tuple((float(uvs[i][0]), float(uvs[i][1])) for i in ids)
                center = tuple(sum(point[axis] for point in points) / 3.0 for axis in range(3))
                triangles.append(Triangle(points, uv_triangle, image, center))
    return triangles


def build_kd_tree(triangles: list[Triangle], indices: list[int] | None = None, depth: int = 0) -> KdNode | None:
    if indices is None:
        indices = list(range(len(triangles)))
    if not indices:
        return None
    axis = depth % 3
    indices.sort(key=lambda index: triangles[index].center[axis])
    middle = len(indices) // 2
    triangle_index = indices[middle]
    return KdNode(
        triangle_index,
        axis,
        triangles[triangle_index].center[axis],
        build_kd_tree(triangles, indices[:middle], depth + 1),
        build_kd_tree(triangles, indices[middle + 1 :], depth + 1),
    )


def nearest_triangles(
    point: tuple[float, float, float],
    root: KdNode,
    triangles: list[Triangle],
    count: int = 16,
) -> list[int]:
    heap: list[tuple[float, int]] = []

    def visit(node: KdNode | None) -> None:
        if node is None:
            return
        center = node.split
        delta = point[node.axis] - center
        triangle = node.triangle
        tri_center = triangles[triangle].center
        distance = sum((point[axis] - tri_center[axis]) ** 2 for axis in range(3))
        if len(heap) < count:
            heapq.heappush(heap, (-distance, triangle))
        elif distance < -heap[0][0]:
            heapq.heapreplace(heap, (-distance, triangle))
        near, far = (node.left, node.right) if delta < 0 else (node.right, node.left)
        visit(near)
        if len(heap) < count or delta * delta < -heap[0][0]:
            visit(far)

    visit(root)
    return [triangle for _, triangle in heap]


def closest_point_barycentric(
    point: tuple[float, float, float], triangle: Triangle
) -> tuple[float, tuple[float, float, float]]:
    a, b, c = triangle.points
    ab = tuple(b[i] - a[i] for i in range(3))
    ac = tuple(c[i] - a[i] for i in range(3))
    ap = tuple(point[i] - a[i] for i in range(3))
    d00 = sum(v * v for v in ab)
    d01 = sum(ab[i] * ac[i] for i in range(3))
    d11 = sum(v * v for v in ac)
    d20 = sum(ap[i] * ab[i] for i in range(3))
    d21 = sum(ap[i] * ac[i] for i in range(3))
    denominator = d00 * d11 - d01 * d01
    if abs(denominator) < 1e-16:
        return math.inf, (1.0, 0.0, 0.0)
    v = (d11 * d20 - d01 * d21) / denominator
    w = (d00 * d21 - d01 * d20) / denominator
    u = 1.0 - v - w
    if u >= 0.0 and v >= 0.0 and w >= 0.0:
        return sum((point[i] - (u * a[i] + v * b[i] + w * c[i])) ** 2 for i in range(3)), (u, v, w)

    candidates = []
    for start, end, bary_start, bary_end in (
        (a, b, (1.0, 0.0, 0.0), (0.0, 1.0, 0.0)),
        (b, c, (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)),
        (c, a, (0.0, 0.0, 1.0), (1.0, 0.0, 0.0)),
    ):
        edge = tuple(end[i] - start[i] for i in range(3))
        length = sum(value * value for value in edge)
        t = 0.0 if length == 0 else max(
            0.0, min(1.0, sum((point[i] - start[i]) * edge[i] for i in range(3)) / length)
        )
        bary = tuple(bary_start[i] * (1.0 - t) + bary_end[i] * t for i in range(3))
        projected = tuple(sum(bary[j] * triangle.points[j][i] for j in range(3)) for i in range(3))
        distance = sum((point[i] - projected[i]) ** 2 for i in range(3))
        candidates.append((distance, bary))
    return min(candidates, key=lambda candidate: candidate[0])


def sample_image(image: TextureImage, u: float, v: float) -> tuple[int, int, int, int]:
    u %= 1.0
    v %= 1.0
    x = u * (image.width - 1)
    y = v * (image.height - 1)
    x0, y0 = int(x), int(y)
    x1, y1 = min(image.width - 1, x0 + 1), min(image.height - 1, y0 + 1)
    fx, fy = x - x0, y - y0
    offsets = (
        (y0 * image.width + x0) * 4,
        (y0 * image.width + x1) * 4,
        (y1 * image.width + x0) * 4,
        (y1 * image.width + x1) * 4,
    )
    a, b, c, d = (image.pixels[offset : offset + 4] for offset in offsets)
    return tuple(
        round(
            (a[channel] * (1 - fx) + b[channel] * fx) * (1 - fy)
            + (c[channel] * (1 - fx) + d[channel] * fx) * fy
        )
        for channel in range(4)
    )


def wrapped_uv_tiles(
    uvs: tuple[tuple[float, float], ...],
) -> list[tuple[tuple[float, float], ...]]:
    unwrapped = [list(uvs[0])]
    for u, v in uvs[1:]:
        unwrapped.append([
            u + round(unwrapped[0][0] - u),
            v + round(unwrapped[0][1] - v),
        ])
    min_u = math.floor(min(uv[0] for uv in unwrapped))
    max_u = math.floor(max(uv[0] for uv in unwrapped))
    min_v = math.floor(min(uv[1] for uv in unwrapped))
    max_v = math.floor(max(uv[1] for uv in unwrapped))
    return [
        tuple((u - tile_u, v - tile_v) for u, v in unwrapped)
        for tile_u in range(min_u, max_u + 1)
        for tile_v in range(min_v, max_v + 1)
    ]


def rasterize(
    target_triangles: list[Triangle],
    source_triangles: list[Triangle],
    size: int,
    overlay_triangles: list[Triangle] | None = None,
    overlay_max_distance: float = 0.12,
) -> bytes:
    tree = build_kd_tree(source_triangles)
    if tree is None:
        raise ValueError("No matching source triangles were found")
    overlay_tree = build_kd_tree(overlay_triangles) if overlay_triangles else None
    output = bytearray((0, 0, 0) * (size * size))
    output_pixels = np.frombuffer(output, dtype=np.uint8).reshape(size * size, 3)
    written = np.zeros(size * size, dtype=np.bool_)
    image_arrays: dict[int, np.ndarray] = {}

    def sample_batch(image: TextureImage, u: np.ndarray, v: np.ndarray) -> np.ndarray:
        key = id(image)
        pixels = image_arrays.get(key)
        if pixels is None:
            pixels = np.frombuffer(image.pixels, dtype=np.uint8).reshape(image.height, image.width, 4)
            image_arrays[key] = pixels
        x = np.mod(u, 1.0) * (image.width - 1)
        y = np.mod(v, 1.0) * (image.height - 1)
        x0 = np.floor(x).astype(np.int32)
        y0 = np.floor(y).astype(np.int32)
        x1 = np.minimum(image.width - 1, x0 + 1)
        y1 = np.minimum(image.height - 1, y0 + 1)
        fx = (x - x0).astype(np.float32)[:, None]
        fy = (y - y0).astype(np.float32)[:, None]
        a = pixels[y0, x0].astype(np.float32)
        b = pixels[y0, x1].astype(np.float32)
        c = pixels[y1, x0].astype(np.float32)
        d = pixels[y1, x1].astype(np.float32)
        return np.rint((a * (1.0 - fx) + b * fx) * (1.0 - fy) + (c * (1.0 - fx) + d * fx) * fy)

    overlaid = 0
    for target in target_triangles:
        best_distance = math.inf
        best_triangle = None
        for source_index in nearest_triangles(target.center, tree, source_triangles):
            source = source_triangles[source_index]
            distance, _ = closest_point_barycentric(target.center, source)
            if distance < best_distance:
                best_distance, best_triangle = distance, source
        if best_triangle is None:
            continue
        overlay_triangle = None
        if overlay_tree and overlay_triangles:
            overlay_distance = math.inf
            for overlay_index in nearest_triangles(target.center, overlay_tree, overlay_triangles):
                candidate = overlay_triangles[overlay_index]
                distance, _ = closest_point_barycentric(target.center, candidate)
                if distance < overlay_distance:
                    overlay_distance, overlay_triangle = distance, candidate
        target_radius = max(
            math.sqrt(sum((point[axis] - target.center[axis]) ** 2 for axis in range(3)))
            for point in target.points
        )
        if math.sqrt(overlay_distance) > overlay_max_distance + target_radius:
            overlay_triangle = None
        overlay_uvs = wrapped_uv_tiles(overlay_triangle.uvs)[0] if overlay_triangle else None
        overlay_vertex_bary = []
        overlay_vertex_delta = []
        if overlay_triangle:
            for point in target.points:
                _, bary = closest_point_barycentric(point, overlay_triangle)
                projected = tuple(
                    sum(bary[i] * overlay_triangle.points[i][axis] for i in range(3))
                    for axis in range(3)
                )
                overlay_vertex_bary.append(bary)
                overlay_vertex_delta.append(tuple(point[axis] - projected[axis] for axis in range(3)))
        source_vertex_bary = [
            closest_point_barycentric(point, best_triangle)[1]
            for point in target.points
        ]
        source_vertex_bary_array = np.asarray(source_vertex_bary, dtype=np.float64)
        source_uv_array = np.asarray(best_triangle.uvs, dtype=np.float64)
        if overlay_triangle:
            overlay_vertex_bary_array = np.asarray(overlay_vertex_bary, dtype=np.float64)
            overlay_vertex_delta_array = np.asarray(overlay_vertex_delta, dtype=np.float64)
            overlay_uv_array = np.asarray(overlay_uvs, dtype=np.float64)
        for uv in wrapped_uv_tiles(target.uvs):
            px = [coord[0] * size for coord in uv]
            py = [coord[1] * size for coord in uv]
            x0, x1 = max(0, int(min(px))), min(size - 1, int(max(px)))
            y0, y1 = max(0, int(min(py))), min(size - 1, int(max(py)))
            denominator = (py[1] - py[2]) * (px[0] - px[2]) + (px[2] - px[1]) * (py[0] - py[2])
            if abs(denominator) < 1e-12:
                continue
            xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
            x_centers = xs.ravel().astype(np.float64) + 0.5
            y_centers = ys.ravel().astype(np.float64) + 0.5
            alpha = ((py[1] - py[2]) * (x_centers - px[2]) + (px[2] - px[1]) * (y_centers - py[2])) / denominator
            beta = ((py[2] - py[0]) * (x_centers - px[2]) + (px[0] - px[2]) * (y_centers - py[2])) / denominator
            gamma = 1.0 - alpha - beta
            inside = (alpha >= -1e-5) & (beta >= -1e-5) & (gamma >= -1e-5)
            if not np.any(inside):
                continue
            indices = (ys.ravel()[inside] * size + xs.ravel()[inside]).astype(np.int64)
            weights = np.column_stack((alpha[inside], beta[inside], gamma[inside]))
            source_bary = weights @ source_vertex_bary_array
            source_uv = source_bary @ source_uv_array
            colors = sample_batch(best_triangle.image, source_uv[:, 0], source_uv[:, 1])
            if overlay_triangle and overlay_uvs:
                decal_bary = weights @ overlay_vertex_bary_array
                decal_delta = weights @ overlay_vertex_delta_array
                within_overlay = np.einsum("ij,ij->i", decal_delta, decal_delta) <= overlay_max_distance**2
                if np.any(within_overlay):
                    decal_uv = decal_bary[within_overlay] @ overlay_uv_array
                    decal = sample_batch(overlay_triangle.image, decal_uv[:, 0], decal_uv[:, 1])
                    opacity = decal[:, 3:4] / 255.0
                    visible = opacity[:, 0] > 0
                    colors[within_overlay, :3] = np.rint(
                        decal[:, :3] * opacity + colors[within_overlay, :3] * (1.0 - opacity)
                    )
                    overlaid += int(np.count_nonzero(visible))
            output_pixels[indices] = colors[:, :3].astype(np.uint8)
            written[indices] = True
    covered = int(np.count_nonzero(written))
    if covered == 0:
        raise ValueError("The target material has no rasterized UV pixels")
    print(f"    projected {covered:,} texels from {len(source_triangles):,} source triangles")
    if overlay_tree:
        print(f"    composited source decal texels: {overlaid:,}")
    return bytes(output)


def transparent_atlas(size: int) -> bytes:
    return bytes(size * size * 4)


def save_atlas(data: bytes, path: Path, size: int, alpha: bool) -> None:
    image = Image.frombytes("RGBA" if alpha else "RGB", (size, size), data)
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, format="PNG", optimize=True)
    print(f"    wrote {path} ({path.stat().st_size / 1024:.0f} KiB)")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", required=True, type=Path, help="directory containing extracted 2026 team folders")
    parser.add_argument("--team", choices=sorted(TEAMS), action="append", help="team to bake; repeat to select multiple")
    parser.add_argument("--size", type=int, default=DEFAULT_BAKE_SIZE, help="output atlas size (default: 4096)")
    args = parser.parse_args()

    project_root = Path(__file__).resolve().parents[2]
    target_path = project_root / RB22_GLB
    target_document, target_binary = read_glb(target_path)
    target_paint = surface_triangles(target_document, target_binary, target_path, lambda name: name.lower().startswith("redbull_paint"))
    target_decals = surface_triangles(target_document, target_binary, target_path, lambda name: name.lower().startswith("redbull_decals"))
    if not target_paint or not target_decals:
        raise ValueError("The RB22 GLB is missing its expected paint or decal geometry")
    paint_size = args.size
    decal_size = args.size
    teams = args.team or list(TEAMS)

    for team in teams:
        folder, source_name = TEAMS[team]
        source_path = args.source_root / folder / "source" / source_name
        source_document, source_binary = read_glb(source_path)
        source_paint = surface_triangles(
            source_document, source_binary, source_path, is_paint
        )
        source_decals = surface_triangles(
            source_document, source_binary, source_path, is_decal
        )
        if not source_paint:
            raise ValueError(f"{team}: source GLB needs textured paint surfaces")
        print(f"Baking {team}: {len(source_paint):,} paint and {len(source_decals):,} decal source triangles")
        paint_data = rasterize(
            target_paint,
            source_paint,
            paint_size,
            overlay_triangles=source_decals,
        )
        decal_data = transparent_atlas(decal_size)
        output = project_root / "public" / "cars" / "hyper-rb22" / "skins" / team
        save_atlas(paint_data, output / "paint.png", paint_size, False)
        save_atlas(decal_data, output / "decals.png", decal_size, True)


if __name__ == "__main__":
    main()
