import type { F1WatchReplayDriver, F1WatchSample } from "./replay-data";

export interface F1WatchCircuitPoint {
  s: number;
  x: number;
  y: number;
  z: number;
  curvature: number;
}

export interface F1WatchCircuitData {
  lengthM: number;
  meshUrl: string;
  colliderNames: string[];
  sectorFractions: number[];
  drsZones: Array<{ start: number; end: number }>;
  points: F1WatchCircuitPoint[];
}

export interface F1WatchTrackPosition {
  x: number;
  y: number;
  z: number;
  heading: number;
  s: number;
  curvature: number;
}

export interface F1WatchTrackProjector {
  mode: "lap-progress" | "relative-distance" | "distance" | "coordinates";
  alignmentErrorM: number | null;
  place(sample: F1WatchSample, next: F1WatchSample, blend: number): F1WatchTrackPosition;
}

interface Point2 {
  x: number;
  z: number;
}

interface SimilarityTransform {
  scale: number;
  cos: number;
  sin: number;
  tx: number;
  tz: number;
  reflectY: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseF1WatchCircuit(value: unknown): F1WatchCircuitData {
  if (!isRecord(value) || !isRecord(value.metadata)) {
    throw new Error("The selected circuit has invalid track data.");
  }
  const lengthM = finite(value.metadata.lengthMeters);
  const mesh = isRecord(value.metadata.mesh) ? value.metadata.mesh : null;
  const meshUrl = typeof mesh?.url === "string" ? mesh.url : "";
  const colliderNames = Array.isArray(mesh?.colliders)
    ? mesh.colliders.filter((name): name is string => typeof name === "string")
    : [];
  if (lengthM === null || lengthM <= 0 || !meshUrl) {
    throw new Error("The selected circuit has no 3D model or valid lap length.");
  }
  if (!Array.isArray(value.samples)) throw new Error("The selected circuit has no racing-line samples.");
  const rawPoints = value.samples.flatMap((entry): Omit<F1WatchCircuitPoint, "curvature">[] => {
    if (!isRecord(entry) || !Array.isArray(entry.p) || entry.p.length < 3) return [];
    const s = finite(entry.s);
    const x = finite(entry.p[0]);
    const y = finite(entry.p[1]);
    const z = finite(entry.p[2]);
    return s === null || x === null || y === null || z === null ? [] : [{ s, x, y, z }];
  }).sort((a, b) => a.s - b.s);
  if (rawPoints.length < 2) throw new Error("The selected circuit has too few racing-line samples.");
  const points = rawPoints.map((point, index): F1WatchCircuitPoint => {
    const previous = rawPoints[(index - 1 + rawPoints.length) % rawPoints.length];
    const next = rawPoints[(index + 1) % rawPoints.length];
    const previousS = index === 0 ? previous.s - lengthM : previous.s;
    const nextS = index === rawPoints.length - 1 ? next.s + lengthM : next.s;
    const incoming = Math.atan2(point.z - previous.z, point.x - previous.x);
    const outgoing = Math.atan2(next.z - point.z, next.x - point.x);
    const angleDelta = Math.atan2(Math.sin(outgoing - incoming), Math.cos(outgoing - incoming));
    return { ...point, curvature: angleDelta / Math.max(0.1, nextS - previousS) };
  });
  const rawSectors = Array.isArray(value.sectors)
    ? value.sectors.flatMap((entry) => {
        if (!isRecord(entry)) return [];
        const endS = finite(entry.endS);
        return endS !== null && endS > 0 && endS <= lengthM ? [endS / lengthM] : [];
      }).sort((a, b) => a - b)
    : [];
  const sectorFractions = rawSectors.length === 3 && rawSectors[2] >= 0.99
    ? rawSectors.map((fraction, index) => index === 2 ? 1 : fraction)
    : [1 / 3, 2 / 3, 1];
  const drsZones = Array.isArray(value.drsZones)
    ? value.drsZones.flatMap((entry) => {
        if (!isRecord(entry)) return [];
        const start = finite(entry.start);
        const end = finite(entry.end);
        return start !== null && end !== null && start >= 0 && end <= 1 && start < end ? [{ start, end }] : [];
      })
    : [];
  return { lengthM, meshUrl, colliderNames, sectorFractions, drsZones, points };
}

function modulo(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

function nearestPoint(point: Point2, route: readonly F1WatchCircuitPoint[]): number {
  let closest = 0;
  let distance = Infinity;
  for (let index = 0; index < route.length; index++) {
    const dx = point.x - route[index].x;
    const dz = point.z - route[index].z;
    const nextDistance = dx * dx + dz * dz;
    if (nextDistance < distance) {
      closest = index;
      distance = nextDistance;
    }
  }
  return closest;
}

function routeTangent(index: number, route: readonly F1WatchCircuitPoint[]): Point2 {
  const previous = route[(index - 1 + route.length) % route.length];
  const next = route[(index + 1) % route.length];
  const dx = next.x - previous.x;
  const dz = next.z - previous.z;
  const length = Math.hypot(dx, dz) || 1;
  return { x: dx / length, z: dz / length };
}

function routeAtDistance(distance: number, circuit: F1WatchCircuitData): F1WatchTrackPosition {
  const s = modulo(distance, circuit.lengthM);
  let low = 0;
  let high = circuit.points.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (circuit.points[middle].s < s) low = middle + 1;
    else high = middle;
  }
  const afterIndex = s > circuit.points[circuit.points.length - 1].s ? 0 : low;
  const beforeIndex = (afterIndex - 1 + circuit.points.length) % circuit.points.length;
  const before = circuit.points[beforeIndex];
  const after = circuit.points[afterIndex];
  const targetS = afterIndex === 0 && s <= circuit.points[0].s ? s + circuit.lengthM : s;
  const startS = before.s;
  const endS = afterIndex < beforeIndex ? after.s + circuit.lengthM : after.s;
  const blend = endS > startS ? Math.max(0, Math.min(1, (targetS - startS) / (endS - startS))) : 0;
  const dx = after.x - before.x;
  const dz = after.z - before.z;
  return {
    x: before.x + dx * blend,
    y: before.y + (after.y - before.y) * blend + 0.22,
    z: before.z + dz * blend,
    heading: Math.atan2(dz, dx),
    s,
    curvature: before.curvature + (after.curvature - before.curvature) * blend,
  };
}

export function positionOnF1WatchCircuit(distanceM: number, circuit: F1WatchCircuitData): F1WatchTrackPosition {
  return routeAtDistance(distanceM, circuit);
}

function reflected(point: Point2, reflectY: boolean): Point2 {
  return { x: point.x, z: reflectY ? -point.z : point.z };
}

function transformPoint(point: Point2, transform: SimilarityTransform): Point2 {
  const source = reflected(point, transform.reflectY);
  return {
    x: transform.scale * (source.x * transform.cos - source.z * transform.sin) + transform.tx,
    z: transform.scale * (source.x * transform.sin + source.z * transform.cos) + transform.tz,
  };
}

function fitTransform(
  pairs: readonly { source: Point2; target: Point2 }[],
  reflectY: boolean
): SimilarityTransform | null {
  if (pairs.length < 2) return null;
  let sourceX = 0;
  let sourceZ = 0;
  let targetX = 0;
  let targetZ = 0;
  for (const pair of pairs) {
    const source = reflected(pair.source, reflectY);
    sourceX += source.x;
    sourceZ += source.z;
    targetX += pair.target.x;
    targetZ += pair.target.z;
  }
  sourceX /= pairs.length;
  sourceZ /= pairs.length;
  targetX /= pairs.length;
  targetZ /= pairs.length;

  let dot = 0;
  let cross = 0;
  let sourceVariance = 0;
  for (const pair of pairs) {
    const source = reflected(pair.source, reflectY);
    const ax = source.x - sourceX;
    const az = source.z - sourceZ;
    const bx = pair.target.x - targetX;
    const bz = pair.target.z - targetZ;
    dot += ax * bx + az * bz;
    cross += ax * bz - az * bx;
    sourceVariance += ax * ax + az * az;
  }
  if (sourceVariance < 1e-8) return null;
  const scale = Math.hypot(dot, cross) / sourceVariance;
  const angle = Math.atan2(cross, dot);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    scale,
    cos,
    sin,
    tx: targetX - scale * (sourceX * cos - sourceZ * sin),
    tz: targetZ - scale * (sourceX * sin + sourceZ * cos),
    reflectY,
  };
}

function covarianceAngle(points: readonly Point2[]): { centerX: number; centerZ: number; angle: number; variance: number } {
  const centerX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const centerZ = points.reduce((sum, point) => sum + point.z, 0) / points.length;
  let xx = 0;
  let zz = 0;
  let xz = 0;
  for (const point of points) {
    const x = point.x - centerX;
    const z = point.z - centerZ;
    xx += x * x;
    zz += z * z;
    xz += x * z;
  }
  return { centerX, centerZ, angle: Math.atan2(2 * xz, xx - zz) / 2, variance: (xx + zz) / points.length };
}

function alignCoordinates(
  driver: F1WatchReplayDriver,
  circuit: F1WatchCircuitData
): { transform: SimilarityTransform; errorM: number; route: readonly F1WatchCircuitPoint[] } {
  const stride = Math.max(1, Math.ceil(driver.samples.length / 256));
  const source = driver.samples
    .filter((_sample, index) => index % stride === 0)
    .map((sample) => ({ x: sample.x, z: sample.y }));
  const routeStride = Math.max(1, Math.ceil(circuit.points.length / 512));
  const route = circuit.points.filter((_point, index) => index % routeStride === 0);
  if (source.length < 8 || route.length < 8) {
    throw new Error("Not enough telemetry positions to align this replay to the selected circuit.");
  }

  const routeStats = covarianceAngle(route.map((point) => ({ x: point.x, z: point.z })));
  let best: { transform: SimilarityTransform; errorM: number; score: number; direction: number } | null = null;
  for (const reflectY of [false, true]) {
    const reflectedSource = source.map((point) => reflected(point, reflectY));
    const sourceStats = covarianceAngle(reflectedSource);
    if (sourceStats.variance < 1e-8) continue;
    const scale = Math.sqrt(routeStats.variance / sourceStats.variance);
    for (const offset of [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2]) {
      const angle = routeStats.angle - sourceStats.angle + offset;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      let transform: SimilarityTransform = {
        scale,
        cos,
        sin,
        tx: routeStats.centerX - scale * (sourceStats.centerX * cos - sourceStats.centerZ * sin),
        tz: routeStats.centerZ - scale * (sourceStats.centerX * sin + sourceStats.centerZ * cos),
        reflectY,
      };

      for (let iteration = 0; iteration < 10; iteration++) {
        const pairs = source.map((point) => {
          const world = transformPoint(point, transform);
          const index = nearestPoint(world, route);
          const target = route[index];
          const dx = world.x - target.x;
          const dz = world.z - target.z;
          return { source: point, target: { x: target.x, z: target.z }, distance: dx * dx + dz * dz };
        }).sort((a, b) => a.distance - b.distance);
        const keep = Math.max(8, Math.floor(pairs.length * 0.8));
        const nextTransform = fitTransform(pairs.slice(0, keep), reflectY);
        if (!nextTransform) break;
        transform = nextTransform;
      }

      const distances = source.map((point) => {
        const world = transformPoint(point, transform);
        const target = route[nearestPoint(world, route)];
        return (world.x - target.x) ** 2 + (world.z - target.z) ** 2;
      }).sort((a, b) => a - b);
      const keptDistances = distances.slice(0, Math.max(8, Math.floor(distances.length * 0.8)));
      const errorM = Math.sqrt(keptDistances.reduce((sum, distance) => sum + distance, 0) / keptDistances.length);

      let directionTotal = 0;
      let directionCount = 0;
      const directionStride = Math.max(1, Math.floor(driver.samples.length / 256));
      for (let index = 0; index < driver.samples.length - 1; index += directionStride) {
        const current = driver.samples[index];
        const next = driver.samples[index + 1];
        const from = transformPoint({ x: current.x, z: current.y }, transform);
        const to = transformPoint({ x: next.x, z: next.y }, transform);
        const dx = to.x - from.x;
        const dz = to.z - from.z;
        const distance = Math.hypot(dx, dz);
        if (distance < 0.05 || distance > 120) continue;
        const tangent = routeTangent(nearestPoint(from, route), route);
        directionTotal += (dx * tangent.x + dz * tangent.z) / distance;
        directionCount++;
      }
      const direction = directionCount ? directionTotal / directionCount : 0;
      const score = errorM + Math.max(0, 0.2 - direction) * 20;
      if (!best || score < best.score) best = { transform, errorM, score, direction };
    }
  }

  if (!best || best.errorM > 100 || best.direction < -0.1) {
    throw new Error("Telemetry did not align closely with this circuit. Choose the matching circuit or import a telemetry CSV with distance data.");
  }
  return { transform: best.transform, errorM: best.errorM, route: circuit.points };
}

export function createF1WatchTrackProjector(
  drivers: readonly F1WatchReplayDriver[],
  circuit: F1WatchCircuitData
): F1WatchTrackProjector {
  const referenceDriver = [...drivers].sort((a, b) => b.samples.length - a.samples.length)[0];
  if (!referenceDriver || referenceDriver.samples.length < 2) {
    throw new Error("The replay has no usable telemetry positions.");
  }

  const hasLapProgress = drivers.some((driver) =>
    driver.samples.some((sample) => sample.lapProgress !== undefined && Number.isFinite(sample.lapProgress))
  );
  const hasRelativeDistance = drivers.some((driver) =>
    driver.samples.some((sample) => sample.relativeDistance !== undefined && Number.isFinite(sample.relativeDistance))
  );
  let maxDistance = 0;
  for (const driver of drivers) {
    for (const sample of driver.samples) {
      if (sample.distanceM !== undefined) maxDistance = Math.max(maxDistance, sample.distanceM);
    }
  }
  const hasDistance = maxDistance > 0;
  const mode = hasLapProgress
    ? "lap-progress"
    : hasRelativeDistance ? "relative-distance" : hasDistance ? "distance" : "coordinates";
  const lapDistanceM = maxDistance > circuit.lengthM * 1.5 ? circuit.lengthM : maxDistance;
  const alignment = mode === "coordinates" ? alignCoordinates(referenceDriver, circuit) : null;

  const sampleDistance = (sample: F1WatchSample): number => {
    if (mode === "lap-progress") {
      return modulo((sample.lapProgress ?? 0) * circuit.lengthM + (sample.gridOffsetM ?? 0), circuit.lengthM);
    }
    if (mode === "relative-distance") {
      const relative = sample.relativeDistance ?? 0;
      const normalized = relative > 1 && relative <= 100 ? relative / 100 : relative;
      return modulo(normalized * circuit.lengthM, circuit.lengthM);
    }
    if (mode === "distance") {
      const raw = sample.distanceM ?? 0;
      if (maxDistance > circuit.lengthM * 1.5) return modulo(raw, circuit.lengthM);
      return modulo(raw, lapDistanceM) * circuit.lengthM / lapDistanceM;
    }
    return 0;
  };

  return {
    mode,
    alignmentErrorM: alignment?.errorM ?? null,
    place(sample, next, blend) {
      if (mode !== "coordinates") {
        const start = sampleDistance(sample);
        const end = sampleDistance(next);
        let delta = end - start;
        if (delta < -circuit.lengthM / 2) delta += circuit.lengthM;
        else if (delta > circuit.lengthM / 2) delta -= circuit.lengthM;
        const position = routeAtDistance(start + delta * blend, circuit);
        const lateralStart = sample.lateralOffsetM ?? 0;
        const lateralEnd = next.lateralOffsetM ?? 0;
        const lateral = lateralStart + (lateralEnd - lateralStart) * blend;
        position.x -= Math.sin(position.heading) * lateral;
        position.z += Math.cos(position.heading) * lateral;
        return position;
      }

      const transform = alignment!.transform;
      const current = transformPoint({ x: sample.x, z: sample.y }, transform);
      const following = transformPoint({ x: next.x, z: next.y }, transform);
      const x = current.x + (following.x - current.x) * blend;
      const z = current.z + (following.z - current.z) * blend;
      const nearestIndex = nearestPoint({ x, z }, circuit.points);
      const nearest = circuit.points[nearestIndex];
      const tangent = routeTangent(nearestIndex, circuit.points);
      const lateral = Math.max(-3, Math.min(3, (x - nearest.x) * -tangent.z + (z - nearest.z) * tangent.x));
      const routePosition = routeAtDistance(nearest.s, circuit);
      const dx = following.x - current.x;
      const dz = following.z - current.z;
      return {
        x: routePosition.x - tangent.z * lateral,
        y: routePosition.y,
        z: routePosition.z + tangent.x * lateral,
        heading: Math.hypot(dx, dz) > 0.001 ? Math.atan2(dz, dx) : routePosition.heading,
        s: nearest.s,
        curvature: nearest.curvature,
      };
    },
  };
}
