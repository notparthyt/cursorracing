"""Add hidden physics-surface, centreline and start helpers to a model-only track GLB."""
import copy
import json
import math
import os
import struct
import sys
from pathlib import Path

import numpy as np
from scipy import ndimage, spatial
from skimage.graph import MCP_Geometric
from skimage.morphology import skeletonize

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts" / "tracks"))
import centreline as cl  # noqa: E402
import ac_mod_lane as ac_lane  # noqa: E402
import glbio  # noqa: E402
import surface as srf  # noqa: E402


def append_accessor(document, binary, data, component_type, element_type, target, *, minmax=False):
    while len(binary) % 4:
        binary.append(0)
    offset = len(binary)
    raw = np.ascontiguousarray(data).tobytes()
    binary.extend(raw)
    view = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw), "target": target}
    document.setdefault("bufferViews", []).append(view)
    accessor = {
        "bufferView": len(document["bufferViews"]) - 1,
        "componentType": component_type,
        "count": int(data.shape[0]),
        "type": element_type,
    }
    if minmax:
        accessor["min"] = np.asarray(data).min(0).astype(float).tolist()
        accessor["max"] = np.asarray(data).max(0).astype(float).tolist()
    document.setdefault("accessors", []).append(accessor)
    return len(document["accessors"]) - 1


def add_line_node(document, binary, name, points, closed):
    positions = np.asarray(points, dtype=np.float32)
    if len(positions) < 2:
        return
    indices = np.column_stack([
        np.arange(len(positions) - 1 + int(closed), dtype=np.uint32),
        np.arange(1, len(positions) + int(closed), dtype=np.uint32) % len(positions),
    ]).reshape(-1)
    position_accessor = append_accessor(document, binary, positions, 5126, "VEC3", 34962, minmax=True)
    index_accessor = append_accessor(document, binary, indices, 5125, "SCALAR", 34963)
    document.setdefault("meshes", []).append({
        "name": name,
        "primitives": [{"attributes": {"POSITION": position_accessor}, "indices": index_accessor, "mode": 1}],
    })
    document.setdefault("nodes", []).append({"name": name, "mesh": len(document["meshes"]) - 1})
    document["scenes"][document.get("scene", 0)]["nodes"].append(len(document["nodes"]) - 1)


def read_glb(path):
    raw = Path(path).read_bytes()
    if raw[:4] != b"glTF" or struct.unpack_from("<I", raw, 4)[0] != 2:
        raise SystemExit(f"{path}: expected a GLB 2 file")
    offset = 12
    document = None
    binary = None
    chunks = []
    while offset < len(raw):
        size, chunk_type = struct.unpack_from("<II", raw, offset)
        chunk = raw[offset + 8:offset + 8 + size]
        if chunk_type == 0x4E4F534A:
            document = json.loads(chunk)
        elif chunk_type == 0x004E4942:
            binary = bytearray(chunk)
        else:
            chunks.append((chunk_type, chunk))
        offset += 8 + size
    if document is None or binary is None:
        raise SystemExit(f"{path}: expected JSON and BIN chunks")
    if len(document.get("buffers", [])) != 1:
        raise SystemExit(f"{path}: expected one embedded binary buffer")
    return document, binary, chunks


def write_glb(path, document, binary, other_chunks):
    while len(binary) % 4:
        binary.append(0)
    document["buffers"][0]["byteLength"] = len(binary)
    json_chunk = json.dumps(document, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    json_chunk += b" " * ((4 - len(json_chunk) % 4) % 4)
    chunks = [(0x4E4F534A, json_chunk), (0x004E4942, bytes(binary)), *other_chunks]
    out = bytearray(struct.pack("<III", 0x46546C67, 2, 12 + sum(8 + len(data) for _, data in chunks)))
    for chunk_type, data in chunks:
        out.extend(struct.pack("<II", len(data), chunk_type))
        out.extend(data)
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_bytes(out)


def mesh_triangles(primitives, material_names, wanted):
    wanted = set(wanted)
    found = []
    for primitive in primitives:
        if primitive.mat < 0 or material_names[primitive.mat] not in wanted:
            continue
        triangles = primitive.v[primitive.f]
        normal = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
        normal_length = np.linalg.norm(normal, axis=1)
        horizontal = np.abs(normal[:, 1]) > 0.6 * normal_length
        found.append(triangles[horizontal])
    return np.concatenate([triangles for triangles in found if len(triangles)], axis=0) if any(len(x) for x in found) else np.empty((0, 3, 3))


def world_xz(raster, pixels):
    return np.column_stack([
        raster.lo[0] + pixels[:, 1] * raster.res,
        raster.lo[1] + pixels[:, 0] * raster.res,
    ])


def align_reference_line(reference, target, expected_length):
    """Fit an existing circuit route to the current mesh, then validate that it follows the mesh center."""
    source = np.asarray(reference, dtype=np.float64)
    target_tree = spatial.cKDTree(target)
    source_center = source.mean(0)
    target_center = target.mean(0)
    best = None
    for angle in np.linspace(-math.pi, math.pi, 24, endpoint=False):
        initial_rotation = np.asarray([
            [math.cos(angle), -math.sin(angle)],
            [math.sin(angle), math.cos(angle)],
        ])
        aligned = (source - source_center) @ initial_rotation + target_center
        rotation = initial_rotation
        scale = 1.0
        translation = target_center - source_center @ rotation
        for _ in range(50):
            distances, nearest = target_tree.query(aligned)
            cutoff = max(8.0, float(np.percentile(distances, 85)))
            keep = distances <= cutoff
            x = source[keep]
            y = target[nearest[keep]]
            x_mean, y_mean = x.mean(0), y.mean(0)
            covariance = (x - x_mean).T @ (y - y_mean)
            u, singular, vt = np.linalg.svd(covariance)
            rotation = u @ vt
            if np.linalg.det(rotation) < 0:
                u[:, -1] *= -1
                rotation = u @ vt
                singular[-1] *= -1
            scale = float(singular.sum() / np.maximum(np.sum((x - x_mean) ** 2), 1e-9))
            translation = y_mean - scale * x_mean @ rotation
            aligned_next = scale * source @ rotation + translation
            if np.linalg.norm(aligned_next - aligned) / len(source) < 1e-5:
                aligned = aligned_next
                break
            aligned = aligned_next
        distances, _ = target_tree.query(aligned)
        score = float(np.median(distances) + np.mean(np.minimum(distances, 20.0)) * 0.2)
        if best is None or score < best[0]:
            best = (score, aligned, scale, distances)
    if best is None or float(np.percentile(best[3], 95)) > 6.0:
        percentile = float(np.percentile(best[3], 95)) if best is not None else float("inf")
        raise SystemExit(f"Reference route does not align to the licensed road mesh (95th percentile {percentile:.1f} m)")
    return best[1], best[2], best[3]


def height_line(triangles, xz):
    soup = srf.TriSoup(triangles, np.zeros(len(triangles), np.int32), np.zeros((len(triangles), 3), np.float32))
    fallback_y = float(np.median(triangles[:, :, 1]))
    line = np.column_stack([xz[:, 0], np.zeros(len(xz)), xz[:, 1]])
    line[:, 1] = [
        (height[0] if (height := soup.height_near(float(x), float(z), fallback_y, window=30.0)) is not None else fallback_y)
        for x, z in xz
    ]
    start_y = soup.height_near(float(xz[0, 0]), float(xz[0, 1]), fallback_y, window=30.0)
    start = np.asarray([xz[0, 0], start_y[0] if start_y is not None else fallback_y, xz[0, 1]])
    return line, start


def centreline_from_surface(triangles, config):
    description = config["name"]
    if len(triangles) == 0:
        raise SystemExit(f"No horizontal triangles found for {description}")
    raster, trace, road = cl.build_masks(triangles, np.zeros(len(triangles), np.int32), [0], [], res=0.5)
    core = ac_lane.skeleton_core(road)
    reference_path = config.get("referenceTrackData")
    if reference_path:
        reference_data = json.loads((ROOT / reference_path).read_text(encoding="utf-8"))
        reference_xz = np.asarray([[sample["p"][0], sample["p"][2]] for sample in reference_data["samples"]], dtype=np.float64)
        target_xz = world_xz(raster, np.argwhere(core > 0))
        xz, fit_scale, distances = align_reference_line(reference_xz, target_xz, float(config["expectedLengthM"]))
        xz = cl.resample_closed(xz, 1.0)[0]
        reference_start = xz[0].copy()
        xz = cl.recentre(raster, road, xz, 1.0, iters=3, max_shift=3.0, keep_radius=True)
        xz = cl.smooth_closed_keep_radius(xz, 1.2)
        length = float(np.linalg.norm(np.roll(xz, -1, axis=0) - xz, axis=1).sum())
        model_scale = float(config["expectedLengthM"]) / length
        if not 0.70 <= model_scale <= 1.40:
            raise SystemExit(f"{config['name']} mesh scale would need an implausible {model_scale:.3f} multiplier")
        area = 0.5 * float(np.sum(xz[:, 0] * np.roll(xz[:, 1], -1) - np.roll(xz[:, 0], -1) * xz[:, 1]))
        is_clockwise = area > 0.0
        if is_clockwise != (config.get("direction", "clockwise") == "clockwise"):
            xz = xz[::-1].copy()
        start_index = int(np.argmin(np.linalg.norm(xz - reference_start, axis=1)))
        xz = np.roll(xz, -start_index, axis=0)
        forward = xz[min(5, len(xz) - 1)] - xz[0]
        forward /= np.linalg.norm(forward)
        line, start = height_line(triangles, xz)
        print(f"{config['name']}: route fitted x{fit_scale:.4f} to mesh; median mesh gap {np.median(distances):.2f} m; "
              f"recentred lap {length:.1f} m")
        return raster, road, xz, line, start, forward, length, model_scale

    pixels = np.argwhere(core > 0)
    if len(pixels) < 100:
        raise SystemExit(f"{description} road mesh does not produce a continuous centreline")

    # Contract the mostly degree-2 medial skeleton into junction-to-junction paths. This keeps narrow track
    # sections connected even where a full-road shortest path would cut across an adjacent hairpin or pit road.
    height, width = core.shape
    pixel_ids = np.full(core.shape, -1, np.int32)
    pixel_ids[pixels[:, 0], pixels[:, 1]] = np.arange(len(pixels))
    neighbours = [[] for _ in range(len(pixels))]
    for index, (row, col) in enumerate(pixels):
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                if not (dr or dc):
                    continue
                rr, cc = row + dr, col + dc
                if 0 <= rr < height and 0 <= cc < width and pixel_ids[rr, cc] >= 0:
                    neighbours[index].append(int(pixel_ids[rr, cc]))
    degree = np.asarray([len(items) for items in neighbours])
    branch = degree != 2
    branch_mask = np.zeros(core.shape, np.uint8)
    branch_mask[pixels[branch, 0], pixels[branch, 1]] = 1
    branch_labels, branch_count = ndimage.label(branch_mask, structure=np.ones((3, 3), np.uint8))
    node_of = np.asarray([branch_labels[row, col] - 1 for row, col in pixels], dtype=np.int32)
    edges = []
    visited_pixel_edges = set()

    def edge_key(a, b):
        return (a, b) if a < b else (b, a)

    for index in np.flatnonzero(branch):
        start_node = int(node_of[index])
        if start_node < 0:
            continue
        for next_pixel in neighbours[index]:
            if node_of[next_pixel] == start_node or edge_key(int(index), next_pixel) in visited_pixel_edges:
                continue
            path = [int(index), next_pixel]
            visited_pixel_edges.add(edge_key(int(index), next_pixel))
            previous, current = int(index), next_pixel
            while not branch[current]:
                options = [candidate for candidate in neighbours[current] if candidate != previous]
                if len(options) != 1:
                    break
                following = options[0]
                visited_pixel_edges.add(edge_key(current, following))
                path.append(following)
                previous, current = current, following
            end_node = int(node_of[current])
            if end_node < 0:
                continue
            path_array = np.asarray(path, dtype=np.int32)
            edge_length = float(np.linalg.norm(np.diff(pixels[path_array], axis=0), axis=1).sum() * raster.res)
            edges.append((start_node, end_node, path_array, edge_length))

    if not branch_count:
        # A simple loop has no junction pixels. Walk it once from any pixel.
        first = 0
        previous, current = -1, int(neighbours[first][0])
        cycle_pixels = [first, current]
        while current != first:
            options = [candidate for candidate in neighbours[current] if candidate != previous]
            if not options:
                raise SystemExit(f"{description} medial skeleton is open; add manual centerline waypoints")
            following = options[0]
            previous, current = current, following
            if current != first:
                cycle_pixels.append(current)
        candidates = [(float(np.linalg.norm(np.diff(pixels[cycle_pixels], axis=0), axis=1).sum() * raster.res), cycle_pixels)]
        xz = world_xz(raster, pixels[np.asarray(cycle_pixels, dtype=np.int32)])
        xz, length = cl.resample_closed(xz, 1.0)
    else:
        incident = [[] for _ in range(branch_count)]
        for edge_index, (start_node, end_node, _, _) in enumerate(edges):
            incident[start_node].append(edge_index)
            if end_node != start_node:
                incident[end_node].append(edge_index)
        # Enumerate the small junction graph's simple cycles, keeping their pixel paths for reconstruction.
        cycle_candidates = {}
        calls = 0

        def search_cycles(start_node, node, visited_nodes, edge_path, path_length):
            nonlocal calls
            calls += 1
            if calls > 3_000_000:
                return
            for edge_index in incident[node]:
                edge_start, edge_end, _, edge_length = edges[edge_index]
                next_node = edge_end if edge_start == node else edge_start
                next_length = path_length + edge_length
                if next_node == start_node:
                    path = edge_path + [edge_index]
                    if len(path) >= 2 or edge_start == edge_end:
                        cycle_candidates.setdefault(tuple(sorted(path)), (next_length, path))
                elif next_node > start_node and next_node not in visited_nodes:
                    search_cycles(start_node, next_node, visited_nodes | {next_node}, edge_path + [edge_index], next_length)

        for start_node in range(branch_count):
            search_cycles(start_node, start_node, {start_node}, [], 0.0)
        expected_length = float(config["expectedLengthM"])
        # Ignore little loops made by adjacent road branches. Where the mesh has a short medial gap, close its
        # longest open chain with a connector constrained to the actual road mesh.
        cycles = [item for item in cycle_candidates.values()
                  if expected_length * 0.65 <= item[0] <= expected_length * 1.35]
        cycles.sort(key=lambda item: abs(item[0] - expected_length))
        if cycles:
            cycle_length, edge_path = cycles[0]
            cycle_pixels = []
            current_node = None
            for edge_index in edge_path:
                edge_start, edge_end, path, _ = edges[edge_index]
                if current_node is None:
                    current_node = edge_start
                    cycle_pixels.extend(path.tolist())
                    current_node = edge_end
                elif edge_start == current_node:
                    cycle_pixels.extend(path[1:].tolist())
                    current_node = edge_end
                else:
                    cycle_pixels.extend(path[::-1][1:].tolist())
                    current_node = edge_start
            candidates = [(cycle_length, cycle_pixels)]
        else:
            candidates = []
        # Tracks with a short break in their medial skeleton (Austin's start/finish merge) use the longest road
        # chain and a bounded, road-only connector between its endpoints.
        if not candidates:
            if not edges:
                raise SystemExit(f"{description} road mesh has no traceable lap")
            edge = max(edges, key=lambda item: item[3])
            path_pixels = edge[2].tolist()
            endpoints = pixels[np.asarray([path_pixels[0], path_pixels[-1]])]
            margin_px = int(round(180.0 / raster.res))
            row0 = max(0, int(endpoints[:, 0].min()) - margin_px)
            row1 = min(height, int(endpoints[:, 0].max()) + margin_px + 1)
            col0 = max(0, int(endpoints[:, 1].min()) - margin_px)
            col1 = min(width, int(endpoints[:, 1].max()) + margin_px + 1)
            road_roi = road[row0:row1, col0:col1] > 0
            distance = ndimage.distance_transform_edt(road_roi) * raster.res
            costs = np.full(road_roi.shape, np.inf)
            costs[road_roi] = 1.0 + 8.0 * np.clip(1.0 - distance[road_roi] / 4.0, 0.0, 1.0) ** 2
            start_rc = tuple((endpoints[1] - np.asarray([row0, col0])).tolist())
            end_rc = tuple((endpoints[0] - np.asarray([row0, col0])).tolist())
            connector_router = MCP_Geometric(costs, fully_connected=True)
            connector_router.find_costs([start_rc], [end_rc])
            try:
                connector = np.asarray(connector_router.traceback(end_rc), dtype=np.int32)
            except ValueError as error:
                raise SystemExit(f"{description} medial line has an open break that cannot be closed on its road mesh") from error
            connector[:, 0] += row0
            connector[:, 1] += col0
            # The shortest road connector can fall just outside the one-pixel skeleton. Convert its coordinates
            # directly instead of snapping them back onto the open skeleton.
            connector_xz = world_xz(raster, connector)
            path_xz = world_xz(raster, pixels[np.asarray(path_pixels, dtype=np.int32)])
            xz = np.vstack([path_xz, connector_xz[1:-1]])
            xz, length = cl.resample_closed(xz, 1.0)
        if candidates:
            cycle_length, cycle_pixels = candidates[0]
            if len(cycle_pixels) < 100:
                raise SystemExit(f"{description} medial centerline is too short")
            xz = world_xz(raster, pixels[np.asarray(cycle_pixels, dtype=np.int32)])
            xz, length = cl.resample_closed(xz, 1.0)

    if len(xz) < 100:
        raise SystemExit(f"{description} road mesh does not produce a complete racing lap")
    xz = cl.smooth_closed_keep_radius(xz, 1.2)
    # Both supplied models are scans whose world-unit scale differs from the published circuit distance.
    length = float(np.linalg.norm(np.roll(xz, -1, axis=0) - xz, axis=1).sum())
    model_scale = float(config["expectedLengthM"]) / length
    if not 0.70 <= model_scale <= 1.40:
        raise SystemExit(f"{description} mesh scale would need an implausible {model_scale:.3f} multiplier")
    area = 0.5 * float(np.sum(xz[:, 0] * np.roll(xz[:, 1], -1) - np.roll(xz[:, 0], -1) * xz[:, 1]))
    is_clockwise = area > 0.0
    want_clockwise = config.get("direction", "clockwise") == "clockwise"
    if is_clockwise != want_clockwise:
        xz = xz[::-1].copy()
    # Put the grid on the longest straight and point the start arrow clockwise along the lap.
    tree = spatial.cKDTree(xz)
    best_start = None
    for candidate in range(0, len(xz), max(1, len(xz) // 1500)):
        nearby = tree.query_ball_point(xz[candidate], 120.0)
        if len(nearby) < 35:
            continue
        local = xz[nearby]
        centred = local - local.mean(0)
        values = np.linalg.eigvalsh(centred.T @ centred / max(1, len(local)))
        score = float(values[1] / max(values[0], 1e-4)) * math.sqrt(len(local))
        if best_start is None or score > best_start[0]:
            best_start = (score, candidate)
    if best_start is None:
        raise SystemExit(f"Could not find a straight start segment on {description}")
    xz = np.roll(xz, -best_start[1], axis=0)
    tangent = xz[min(5, len(xz) - 1)] - xz[0]
    forward = tangent / np.linalg.norm(tangent)
    line = np.column_stack([xz[:, 0], np.zeros(len(xz)), xz[:, 1]])
    line, start3 = height_line(triangles, xz)
    return raster, road, xz, line, start3, forward, length, model_scale


def open_line_from_surface(triangles):
    if len(triangles) == 0:
        return None
    raster, _, road = cl.build_masks(triangles, np.zeros(len(triangles), np.int32), [0], [], res=0.5, margin=20.0)
    skeleton = skeletonize(road > 0)
    labels, count = ndimage.label(skeleton, structure=np.ones((3, 3), np.uint8))
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    component = int(sizes.argmax())
    component_mask = labels == component
    neighbour_count = ndimage.convolve(skeleton.astype(np.uint8), np.ones((3, 3), np.uint8), mode="constant")
    endpoints = np.argwhere(skeleton & component_mask & (neighbour_count == 2))
    if len(endpoints) < 2:
        return None
    endpoints_xz = world_xz(raster, endpoints)
    pair = max(
        ((i, j) for i in range(len(endpoints)) for j in range(i + 1, len(endpoints))),
        key=lambda ij: float(np.linalg.norm(endpoints_xz[ij[0]] - endpoints_xz[ij[1]])),
    )
    cost = np.where(component_mask, 1.0, np.inf)
    router = MCP_Geometric(cost, fully_connected=True)
    router.find_costs([tuple(endpoints[pair[0]])])
    pixels = np.asarray(router.traceback(tuple(endpoints[pair[1]])), dtype=np.int64)
    xz = world_xz(raster, pixels)
    xz = np.stack([
        ndimage.gaussian_filter1d(xz[:, 0], 2.0, mode="nearest"),
        ndimage.gaussian_filter1d(xz[:, 1], 2.0, mode="nearest"),
    ], axis=1)
    xz[0], xz[-1] = endpoints_xz[pair[0]], endpoints_xz[pair[1]]
    return xz


def add_surface_helpers(document, source_nodes, config):
    material_names = {i: material.get("name", "") for i, material in enumerate(document.get("materials", []))}
    surfaces = config["surfaces"]
    for category, wanted in surfaces.items():
        if category not in {"road", "kerb", "runoff", "gravel", "grass", "wall", "pitlane"}:
            raise SystemExit(f"Unknown physics surface category {category}")
        match = set(wanted)
        matched = False
        for source_index in source_nodes:
            source = document["nodes"][source_index]
            if "mesh" not in source:
                continue
            mesh = document["meshes"][source["mesh"]]
            primitives = [
                copy.deepcopy(primitive)
                for primitive in mesh["primitives"]
                if primitive.get("material", -1) >= 0 and material_names[primitive["material"]] in match
            ]
            if not primitives:
                continue
            helper_name = "Track_PitLane_Surface" if category == "pitlane" else f"Track_{category.title()}"
            helper_mesh = copy.deepcopy(mesh)
            helper_mesh["primitives"] = primitives
            document.setdefault("meshes", []).append(helper_mesh)
            node = {k: copy.deepcopy(v) for k, v in source.items() if k != "children"}
            node["name"] = helper_name
            node["mesh"] = len(document["meshes"]) - 1
            document.setdefault("nodes", []).append(node)
            document["scenes"][document.get("scene", 0)]["nodes"].append(len(document["nodes"]) - 1)
            matched = True
        if wanted and not matched:
            raise SystemExit(f"No source mesh primitives matched {category}: {', '.join(wanted)}")


def main():
    if len(sys.argv) != 4:
        raise SystemExit("usage: py -3.14 scripts/tracks/annotate-mesh-track.py settings.json source.glb output.glb")
    settings_path, source_path, output_path = map(Path, sys.argv[1:])
    config = json.loads(settings_path.read_text(encoding="utf-8"))
    document, binary, other_chunks = read_glb(source_path)
    if document.get("extensionsRequired"):
        raise SystemExit("Decode required glTF extensions before annotating this model")
    source_nodes = list(document["scenes"][document.get("scene", 0)]["nodes"])
    material_names = {i: material.get("name", "") for i, material in enumerate(document.get("materials", []))}
    primitives = glbio.prims(document, bytes(binary))
    road_triangles = mesh_triangles(primitives, material_names, config["surfaces"]["road"])
    raster, road_mask, xz, line, start, forward, length, model_scale = centreline_from_surface(road_triangles, config)

    # The converter reads GLTF local +Y as the start arrow, so rotate that up vector into the lap tangent.
    quaternion = np.asarray([
        forward[1] / math.sqrt(2.0),
        0.0,
        -forward[0] / math.sqrt(2.0),
        1.0 / math.sqrt(2.0),
    ])

    add_surface_helpers(document, source_nodes, config)
    add_line_node(document, binary, "Track_Centreline", line, closed=True)
    document["nodes"].append({"name": "Track_Start", "translation": start.tolist(), "rotation": quaternion.tolist()})
    document["scenes"][document.get("scene", 0)]["nodes"].append(len(document["nodes"]) - 1)

    pit_names = config.get("pitLineMaterials", [])
    if pit_names:
        pit_triangles = mesh_triangles(primitives, material_names, pit_names)
        pit_xz = open_line_from_surface(pit_triangles)
        if pit_xz is not None and len(pit_xz) >= 20:
            pit_soup = srf.TriSoup(pit_triangles, np.zeros(len(pit_triangles), np.int32), np.zeros((len(pit_triangles), 3), np.float32))
            fallback_y = float(np.median(pit_triangles[:, :, 1]))
            pit_line = np.column_stack([pit_xz[:, 0], np.zeros(len(pit_xz)), pit_xz[:, 1]])
            pit_line[:, 1] = [
                (height[0] if (height := pit_soup.height_near(float(x), float(z), fallback_y, window=10.0)) is not None else fallback_y)
                for x, z in pit_xz
            ]
            add_line_node(document, binary, "Track_PitLane", pit_line, closed=False)
        else:
            print("Pit-lane centerline not inferred; the mesh has no continuous open center path.")

    # Source scans use differing world units. Scale the scenery and generated helpers together so physics follows it.
    scene = document["scenes"][document.get("scene", 0)]
    children = list(scene["nodes"])
    document.setdefault("nodes", []).append({
        "name": "Track_Model_Scale",
        "children": children,
        "scale": [model_scale, model_scale, model_scale],
    })
    scene["nodes"] = [len(document["nodes"]) - 1]

    write_glb(output_path, document, binary, other_chunks)
    print(f"{config['name']}: mesh centreline {length:.1f} m scaled x{model_scale:.4f} to {config['expectedLengthM']:.1f} m; "
          f"start ({start[0]:.1f}, {start[1]:.1f}, {start[2]:.1f}); output {output_path}")


if __name__ == "__main__":
    main()
