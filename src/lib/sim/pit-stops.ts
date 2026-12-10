import * as THREE from 'three';
import type { BuiltTrackData } from '@/lib/track-data';
import type { PitLaneModel } from './pit/pit-lane';
import { createGroundHit, type GroundQuery, type TrackWallQuery } from './f12026-car/TrackColliderQuery';

export interface PitLanePoint {
  progressM: number;
  lateralOffsetM: number;
  position: [number, number, number];
}

export interface PitBox {
  slot: number;
  progressM: number;
  lateralOffsetM: number;
}

export interface PitLaneRoute {
  entryS: number;
  lengthM: number;
  widthM: number;
  speedLimitMs: number;
  points: PitLanePoint[];
  boxes: PitBox[];
}

const PIT_LANE_SPEED_MS = 80 / 3.6;
const MAX_INFERRED_PIT_BOX_SIDE_M = 5;
const PIT_ROUTE_MARGIN_POINTS = 12;
const MAX_PIT_ROUTE_EDGE_TRIM_POINTS = 12;

interface RoutePitLane {
  entryS: number;
  exitS: number;
  widthM: number;
  speedLimitMs: number;
  centerline: readonly number[][];
  boxes: readonly { slot: number; position: [number, number, number] }[];
}

type RouteTrackData = Omit<BuiltTrackData, 'pitLane'> & {
  pitLane: RoutePitLane | null;
  pitBoxes: number;
};

function routeTrackData(track: BuiltTrackData): RouteTrackData {
  const lane: PitLaneModel | null | undefined = track.pitLane;
  if (!lane) return { ...track, pitLane: null, pitBoxes: 0 };
  const centerline = Array.from(lane.px, (x, i) => [x, lane.py[i], lane.pz[i]]);
  const first = centerline[0];
  const last = centerline[centerline.length - 1];
  return {
    ...track,
    pitLane: {
      entryS: track.projectWorldToTrack(first[0], first[2]).s,
      exitS: track.projectWorldToTrack(last[0], last[2]).s,
      widthM: lane.stayCorridorM * 2,
      speedLimitMs: Number.isFinite(lane.limitKmh) && lane.limitKmh > 0
        ? lane.limitKmh / 3.6
        : PIT_LANE_SPEED_MS,
      centerline,
      boxes: lane.boxes.map((box) => ({
        slot: box.index,
        position: [box.x, box.y, box.z],
      })),
    },
    pitBoxes: lane.boxes.length,
  };
}

export const PIT_LANE_APPROACH_BLEND_M = 110;
export const PIT_LANE_YAS_APPROACH_BLEND_M = 75;
export const PIT_BOX_APPROACH_BLEND_M = 45;
export const PIT_BOX_LATERAL_TOLERANCE_M = 1.25;
export const PIT_BOX_WALL_OFFSET_M = 6;

export function pitBoxWallProgressM(boxProgressM: number): number {
  return Math.max(0, boxProgressM - PIT_BOX_WALL_OFFSET_M);
}

const positiveModulo = (value: number, length: number): number => ((value % length) + length) % length;
const signedTrackDelta = (trackS: number, expectedS: number, lapLengthM: number): number => {
  let delta = trackS - expectedS;
  if (delta > lapLengthM / 2) delta -= lapLengthM;
  else if (delta < -lapLengthM / 2) delta += lapLengthM;
  return delta;
};

export function isPitBoxAligned(carOffsetM: number, boxOffsetM: number): boolean {
  return Number.isFinite(carOffsetM) && Number.isFinite(boxOffsetM) &&
    Math.abs(carOffsetM - boxOffsetM) <= PIT_BOX_LATERAL_TOLERANCE_M;
}

function routeOffsetAt(points: readonly PitLanePoint[], progressM: number): number {
  if (progressM <= points[0].progressM) return points[0].lateralOffsetM;
  const last = points[points.length - 1];
  if (progressM >= last.progressM) return last.lateralOffsetM;
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].progressM <= progressM) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[hi];
  const t = (progressM - a.progressM) / Math.max(1e-6, b.progressM - a.progressM);
  return THREE.MathUtils.lerp(a.lateralOffsetM, b.lateralOffsetM, t);
}

function routePointAt(points: readonly PitLanePoint[], progressM: number): PitLanePoint {
  if (progressM <= points[0].progressM) {
    return { progressM, lateralOffsetM: points[0].lateralOffsetM, position: [...points[0].position] };
  }
  const last = points[points.length - 1];
  if (progressM >= last.progressM) {
    return { progressM, lateralOffsetM: last.lateralOffsetM, position: [...last.position] };
  }
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].progressM <= progressM) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[hi];
  const t = (progressM - a.progressM) / Math.max(1e-6, b.progressM - a.progressM);
  return {
    progressM,
    lateralOffsetM: THREE.MathUtils.lerp(a.lateralOffsetM, b.lateralOffsetM, t),
    position: [
      THREE.MathUtils.lerp(a.position[0], b.position[0], t),
      THREE.MathUtils.lerp(a.position[1], b.position[1], t),
      THREE.MathUtils.lerp(a.position[2], b.position[2], t),
    ],
  };
}

export function smoothAuthoredPitCenterline(centerline: readonly number[][]): [number, number, number][] {
  const positions: [number, number, number][] = [];
  for (let segment = 0; segment < centerline.length - 1; segment++) {
    const start = centerline[segment];
    const end = centerline[segment + 1];
    const distanceM = Math.hypot(end[0] - start[0], end[2] - start[2]);
    const steps = Math.max(1, Math.ceil(distanceM / 5));
    const before = centerline[Math.max(0, segment - 1)];
    const after = centerline[Math.min(centerline.length - 1, segment + 2)];
    for (let step = 0; step < steps; step++) {
      if (step === 0) {
        positions.push([start[0], start[1], start[2]]);
        continue;
      }
      const t = step / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      positions.push([0, 1, 2].map((axis) => 0.5 * (
        2 * start[axis] +
        (-before[axis] + end[axis]) * t +
        (2 * before[axis] - 5 * start[axis] + 4 * end[axis] - after[axis]) * t2 +
        (-before[axis] + 3 * start[axis] - 3 * end[axis] + after[axis]) * t3
      )) as [number, number, number]);
    }
  }
  const last = centerline[centerline.length - 1];
  positions.push([last[0], last[1], last[2]]);
  return positions;
}

/** Preserves complete authored centerlines on data-driven circuits; validates other routes against the loaded mesh. */
export function buildPitLaneRoute(
  track: BuiltTrackData,
  root: THREE.Object3D,
  ground: GroundQuery | null,
  walls: TrackWallQuery
): PitLaneRoute | null {
  const routeTrack = routeTrackData(track);
  if (
    routeTrack.id === 'yas_marina_2021' ||
    routeTrack.id === 'shanghai_blckbox_2021' ||
    routeTrack.id === 'jeddah_f1_2024' ||
    routeTrack.id === 'sepang_chq_2026' ||
    routeTrack.id === 'spa_fenryr_2025' ||
    routeTrack.id === 'interlagos_f1_2023'
  ) {
    return buildAuthoredPitLaneRoute(routeTrack);
  }

  const validated = buildValidatedPitLaneRoute(routeTrack, root, ground, walls);
  if (validated) return validated;
  if (routeTrack.id !== 'singapore_2020' && routeTrack.id !== 'baku_f1_2022') return null;
  return buildAuthoredPitLaneRoute(routeTrack);
}

function buildAuthoredPitLaneRoute(track: RouteTrackData): PitLaneRoute | null {
  const lane = track.pitLane;
  if (
    !lane ||
    !(lane.widthM >= 4) ||
    lane.centerline.length < 2 ||
    !lane.boxes?.length
  ) {
    return null;
  }

  const lapLengthM = track.totalLengthM;
  const centerline = lane.centerline;
  const sourcePositions = track.id === 'shanghai_blckbox_2021'
    ? smoothAuthoredPitCenterline(centerline)
    : centerline;
  const points: PitLanePoint[] = [];
  let progressM = 0;
  const first = centerline[0];
  if (first.length !== 3 || !first.every(Number.isFinite)) return null;
  const entryS = track.projectWorldToTrack(first[0], first[2]).s;
  let previous: readonly number[] | null = null;
  for (const source of sourcePositions) {
    if (source.length !== 3 || !source.every(Number.isFinite)) return null;
    if (previous) {
      const distanceM = Math.hypot(source[0] - previous[0], source[2] - previous[2]);
      if (
        distanceM < 0.05 &&
        track.id !== 'yas_marina_2021' &&
        track.id !== 'shanghai_blckbox_2021' &&
        track.id !== 'jeddah_f1_2024' &&
        track.id !== 'sepang_chq_2026' &&
        track.id !== 'spa_fenryr_2025' &&
        track.id !== 'interlagos_f1_2023'
      ) continue;
      progressM += distanceM;
    }
    const position: [number, number, number] = [source[0], source[1], source[2]];
    const expectedS = positiveModulo(entryS + progressM, lapLengthM);
    const projection = track.projectWorldToTrack(position[0], position[2], expectedS);
    points.push({ progressM, lateralOffsetM: projection.lateralOffset, position });
    previous = source;
  }
  const routeLengthM = points[points.length - 1]?.progressM ?? 0;
  if (points.length < 2 || routeLengthM < 100 || routeLengthM >= lapLengthM * 0.5) return null;

  const boxes: PitBox[] = [];
  const seenSlots = new Set<number>();
  for (const authored of lane.boxes) {
    const [x, y, z] = authored.position;
    if (
      !Number.isInteger(authored.slot) ||
      seenSlots.has(authored.slot) ||
      authored.position.length !== 3 ||
      ![x, y, z].every(Number.isFinite)
    ) {
      return null;
    }
    seenSlots.add(authored.slot);
    let nearestDistanceSq = Infinity;
    let nearestProgressM = 0;
    for (let i = 1; i < points.length; i++) {
      const start = points[i - 1];
      const end = points[i];
      const dx = end.position[0] - start.position[0];
      const dz = end.position[2] - start.position[2];
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 0
        ? THREE.MathUtils.clamp(((x - start.position[0]) * dx + (z - start.position[2]) * dz) / lengthSq, 0, 1)
        : 0;
      const distanceSq = (x - start.position[0] - t * dx) ** 2 + (z - start.position[2] - t * dz) ** 2;
      if (distanceSq < nearestDistanceSq) {
        nearestDistanceSq = distanceSq;
        nearestProgressM = THREE.MathUtils.lerp(start.progressM, end.progressM, t);
      }
    }
    if (nearestDistanceSq > 20 ** 2 || nearestProgressM <= 0 || nearestProgressM >= routeLengthM) return null;
    const expectedS = positiveModulo(entryS + nearestProgressM, lapLengthM);
    const projection = track.projectWorldToTrack(x, z, expectedS);
    boxes.push({ slot: authored.slot, progressM: nearestProgressM, lateralOffsetM: projection.lateralOffset });
  }
  boxes.sort((a, b) => a.progressM - b.progressM || a.slot - b.slot);
  if (!boxes.length) return null;

  return {
    entryS,
    lengthM: routeLengthM,
    widthM: lane.widthM,
    speedLimitMs: lane.speedLimitMs,
    points,
    boxes,
  };
}

/** Builds pit routes when the authored line, tagged pavement, garage footprint and pit walls agree. */
function buildValidatedPitLaneRoute(
  track: RouteTrackData,
  root: THREE.Object3D,
  ground: GroundQuery | null,
  walls: TrackWallQuery
): PitLaneRoute | null {
  const lane = track.pitLane;
  const building = root.getObjectByName('Prop_PitBuilding');
  const boxCount = Math.floor(track.pitBoxes ?? 0);
  if (
    !lane ||
    !ground ||
    !Number.isFinite(lane.entryS) ||
    !Number.isFinite(lane.exitS) ||
    !(lane.widthM >= 4) ||
    lane.centerline.length < 24 ||
    !(boxCount > 0) ||
    (!lane.boxes?.length && !building)
  ) {
    return null;
  }

  const lapLengthM = track.totalLengthM;
  const routeLengthM = positiveModulo(lane.exitS - lane.entryS, lapLengthM);
  if (!(routeLengthM >= 100 && routeLengthM < lapLengthM * 0.5)) return null;

  const points: PitLanePoint[] = [];
  const pointIndices: number[] = [];
  const wallIds = new Int32Array(64);
  const hit = createGroundHit();
  const expectedS = (fraction: number) => positiveModulo(lane.entryS + routeLengthM * fraction, lapLengthM);
  const hasClearance = (
    x: number,
    y: number,
    z: number,
    projection: ReturnType<BuiltTrackData['projectWorldToTrack']>
  ): boolean => {
    let clear = ground.query(x, z, y + 3, hit) &&
      (hit.surface === 'pitlane' || hit.surface === 'runoff' || hit.surface === 'road');
    const b = projection.sample.binormal;
    const bl = Math.hypot(b.x, b.z);
    if (!(bl > 0)) return false;
    for (const side of [-1, 1]) {
      if (
        !ground.query(x + (b.x / bl) * side * 1.1, z + (b.z / bl) * side * 1.1, y + 3, hit) ||
        (hit.surface !== 'pitlane' && hit.surface !== 'runoff' && hit.surface !== 'road')
      ) {
        clear = false;
      }
    }
    return clear && walls.near(x, z, 1.35, wallIds) === 0;
  };
  let previousProgressM = -Infinity;
  let firstProgressM: number | null = null;
  for (let i = 0; i < lane.centerline.length; i++) {
    const [x, y, z] = lane.centerline[i];
    if (![x, y, z].every(Number.isFinite)) return null;
    const fraction = i / (lane.centerline.length - 1);
    const expectedProgressM = routeLengthM * fraction;
    const expectedTrackS = expectedS(fraction);
    const projection = track.projectWorldToTrack(x, z, expectedTrackS);
    const projectedProgressM = expectedProgressM + signedTrackDelta(projection.s, expectedTrackS, lapLengthM);
    if (
      !Number.isFinite(projection.lateralOffset) ||
      projectedProgressM <= previousProgressM ||
      projectedProgressM > routeLengthM + 35 ||
      Math.abs(projectedProgressM - expectedProgressM) > 35
    ) {
      return null;
    }
    let routeClear = hasClearance(x, y, z, projection);
    let segmentProgressM = previousProgressM;
    if (i > 0) {
      const previous = lane.centerline[i - 1];
      const steps = Math.ceil(Math.hypot(x - previous[0], z - previous[2]) / 1);
      for (let step = 1; step < steps; step++) {
        const t = step / steps;
        const fractionAt = (i - 1 + t) / (lane.centerline.length - 1);
        const sampleX = THREE.MathUtils.lerp(previous[0], x, t);
        const sampleY = THREE.MathUtils.lerp(previous[1], y, t);
        const sampleZ = THREE.MathUtils.lerp(previous[2], z, t);
        const sampleExpectedS = expectedS(fractionAt);
        const sampleProjection = track.projectWorldToTrack(sampleX, sampleZ, sampleExpectedS);
        const sampleProgressM =
          routeLengthM * fractionAt + signedTrackDelta(sampleProjection.s, sampleExpectedS, lapLengthM);
        if (
          !Number.isFinite(sampleProjection.lateralOffset) ||
          sampleProgressM <= segmentProgressM ||
          sampleProgressM > routeLengthM + 35 ||
          Math.abs(sampleProgressM - routeLengthM * fractionAt) > 35
        ) {
          return null;
        }
        segmentProgressM = sampleProgressM;
        if (!hasClearance(sampleX, sampleY, sampleZ, sampleProjection)) routeClear = false;
      }
    }
    if (projectedProgressM <= segmentProgressM) return null;
    if (!routeClear) {
      if (i <= MAX_PIT_ROUTE_EDGE_TRIM_POINTS) {
        points.length = 0;
        pointIndices.length = 0;
        firstProgressM = null;
        previousProgressM = projectedProgressM;
        continue;
      }
      if (lane.centerline.length - 1 - i >= MAX_PIT_ROUTE_EDGE_TRIM_POINTS) return null;
      break;
    }
    firstProgressM ??= projectedProgressM;
    points.push({
      progressM: projectedProgressM - firstProgressM,
      lateralOffsetM: projection.lateralOffset,
      position: [x, y, z],
    });
    pointIndices.push(i);
    previousProgressM = projectedProgressM;
  }
  const routeEntryS = positiveModulo(lane.entryS + (firstProgressM ?? 0), lapLengthM);
  const routeLength = points[points.length - 1]?.progressM ?? 0;
  if (points.length < 24 || routeLength < 100 || routeLength >= lapLengthM * 0.5) return null;

  if (lane.boxes?.length) {
    const seenSlots = new Set<number>();
    const boxes: PitBox[] = [];
    for (const authored of lane.boxes) {
      const [x, y, z] = authored.position;
      if (
        !Number.isInteger(authored.slot) ||
        seenSlots.has(authored.slot) ||
        authored.position.length !== 3 ||
        ![x, y, z].every(Number.isFinite)
      ) {
        return null;
      }
      seenSlots.add(authored.slot);
      let nearestIndex = -1;
      let nearestDistanceSq = Infinity;
      for (let i = 0; i < lane.centerline.length; i++) {
        const [laneX, , laneZ] = lane.centerline[i];
        const distanceSq = (x - laneX) ** 2 + (z - laneZ) ** 2;
        if (distanceSq < nearestDistanceSq) {
          nearestIndex = i;
          nearestDistanceSq = distanceSq;
        }
      }
      const routePointIndex = pointIndices.indexOf(nearestIndex);
      if (nearestIndex < 0 || routePointIndex < 0 || nearestDistanceSq > 20 ** 2) return null;
      const nearest = points[routePointIndex];
      const projection = track.projectWorldToTrack(
        x,
        z,
        positiveModulo(routeEntryS + nearest.progressM, lapLengthM)
      );
      const expectedTrackS = positiveModulo(routeEntryS + nearest.progressM, lapLengthM);
      const progressM = nearest.progressM + signedTrackDelta(projection.s, expectedTrackS, lapLengthM);
      if (
        !Number.isFinite(projection.lateralOffset) ||
        Math.abs(progressM - nearest.progressM) > 20 ||
        progressM <= 0 ||
        progressM >= routeLength ||
        !ground.query(x, z, y + 3, hit) ||
        (hit.surface !== 'pitlane' && hit.surface !== 'runoff' && hit.surface !== 'road') ||
        walls.near(x, z, 1.35, wallIds) > 0
      ) {
        return null;
      }
      boxes.push({ slot: authored.slot, progressM, lateralOffsetM: projection.lateralOffset });
    }
    boxes.sort((a, b) => a.progressM - b.progressM || a.slot - b.slot);
    if (!boxes.length) return null;
    return {
      entryS: routeEntryS,
      lengthM: routeLength,
      widthM: lane.widthM,
      speedLimitMs: lane.speedLimitMs,
      points,
      boxes,
    };
  }

  const buildingBounds = new THREE.Box3().setFromObject(building!);
  if (buildingBounds.isEmpty()) return null;
  const buildingCenter = buildingBounds.getCenter(new THREE.Vector3());
  const stallRegion = points.filter((point, index) => {
    if (index < PIT_ROUTE_MARGIN_POINTS || index >= points.length - PIT_ROUTE_MARGIN_POINTS) return false;
    const [x, , z] = lane.centerline[pointIndices[index]];
    return (
      x >= buildingBounds.min.x - 2 &&
      x <= buildingBounds.max.x + 2 &&
      z >= buildingBounds.min.z - 2 &&
      z <= buildingBounds.max.z + 2
    );
  });
  if (stallRegion.length < 4) return null;
  const firstStallProgressM = stallRegion[1].progressM;
  const lastStallProgressM = stallRegion[stallRegion.length - 2].progressM;
  const stallSpanM = lastStallProgressM - firstStallProgressM;
  const stallCount = Math.min(boxCount, Math.floor(stallSpanM / 8));
  if (!(stallCount > 0)) return null;

  const sideOffsetM = Math.min(MAX_INFERRED_PIT_BOX_SIDE_M, Math.max(0, lane.widthM / 2 - 0.5));
  const boxes: PitBox[] = [];
  for (let i = 0; i < stallCount; i++) {
    const progressM = firstStallProgressM + (stallSpanM * (i + 1)) / (stallCount + 1);
    const box = routePointAt(points, progressM);
    const sampleS = positiveModulo(lane.entryS + progressM, lapLengthM);
    const sample = track.getSampleAtDistance(sampleS);
    const b = sample.binormal;
    const towardBuilding =
      (buildingCenter.x - sample.position.x) * b.x + (buildingCenter.z - sample.position.z) * b.z;
    if (Math.abs(towardBuilding) < 1e-3) return null;
    const lateralOffsetM = box.lateralOffsetM + Math.sign(towardBuilding) * sideOffsetM;
    const targetX = sample.position.x + b.x * lateralOffsetM;
    const targetY = sample.position.y + b.y * lateralOffsetM;
    const targetZ = sample.position.z + b.z * lateralOffsetM;
    if (
      !ground.query(targetX, targetZ, targetY + 3, hit) ||
      hit.surface !== 'pitlane' ||
      walls.near(targetX, targetZ, 1.35, wallIds) > 0
    ) {
      return null;
    }
    boxes.push({ ...box, slot: i, lateralOffsetM });
  }

  return {
    entryS: routeEntryS,
    lengthM: routeLength,
    widthM: lane.widthM,
    speedLimitMs: lane.speedLimitMs,
    points,
    boxes,
  };
}

export function pitLaneProgress(route: PitLaneRoute, lapLengthM: number, trackS: number): number {
  return positiveModulo(trackS - route.entryS, lapLengthM);
}

export function pitLaneOffsetAt(route: PitLaneRoute, progressM: number): number {
  return routeOffsetAt(route.points, progressM);
}

export function pitLanePositionAt(route: PitLaneRoute, progressM: number): [number, number, number] {
  return routePointAt(route.points, progressM).position;
}

export function pitLaneProjectionAtWorld(
  route: PitLaneRoute,
  x: number,
  z: number,
  progressHintM?: number
): { progressM: number; distanceM: number } {
  let nearestDistanceSq = Infinity;
  let nearestProgressM = 0;
  for (let i = 1; i < route.points.length; i++) {
    const a = route.points[i - 1];
    const b = route.points[i];
    const dx = b.position[0] - a.position[0];
    const dz = b.position[2] - a.position[2];
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq > 0
      ? THREE.MathUtils.clamp(((x - a.position[0]) * dx + (z - a.position[2]) * dz) / lengthSq, 0, 1)
      : 0;
    const px = a.position[0] + t * dx;
    const pz = a.position[2] + t * dz;
    const distanceSq = (x - px) ** 2 + (z - pz) ** 2;
    const progressM = THREE.MathUtils.lerp(a.progressM, b.progressM, t);
    if (
      progressHintM !== undefined &&
      Math.abs(progressM - progressHintM) > 15
    ) {
      continue;
    }
    if (distanceSq < nearestDistanceSq) {
      nearestDistanceSq = distanceSq;
      nearestProgressM = progressM;
    }
  }
  if (progressHintM !== undefined) {
    if (!Number.isFinite(nearestDistanceSq)) return pitLaneProjectionAtWorld(route, x, z);
    if (Math.sqrt(nearestDistanceSq) > route.widthM * 0.65) {
      const unrestricted = pitLaneProjectionAtWorld(route, x, z);
      if (
        unrestricted.progressM >= progressHintM - 15 &&
        unrestricted.progressM <= progressHintM + 30 &&
        unrestricted.distanceM < Math.sqrt(nearestDistanceSq)
      ) {
        return unrestricted;
      }
    }
  }
  return { progressM: nearestProgressM, distanceM: Math.sqrt(nearestDistanceSq) };
}

export function pitLaneProgressAtWorld(route: PitLaneRoute, x: number, z: number): number {
  return pitLaneProjectionAtWorld(route, x, z).progressM;
}
