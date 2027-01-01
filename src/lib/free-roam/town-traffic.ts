import { TrafficSim } from "@/lib/traffic/sim";
import { parseTraffic, type TrafficJson } from "@/lib/traffic/net";
import { parkedShare, trafficPerKm, type TrafficLevel } from "@/lib/traffic/level";
import type { TrafficKind, TrafficModel } from "@/lib/traffic/car";
import type { TownPoint, TownRoadRoute } from "./town-systems";

export const TOWN_TRAFFIC_MODELS: readonly TrafficModel[] = [
  { id: "town-car", kind: "car", length: 4.45, width: 1.82, height: 1.48, wheelbase: 2.66, wheelRadius: 0.34 },
  { id: "town-taxi", kind: "taxi", length: 4.65, width: 1.86, height: 1.52, wheelbase: 2.72, wheelRadius: 0.35 },
  { id: "town-van", kind: "van", length: 5.2, width: 1.95, height: 2.1, wheelbase: 3.2, wheelRadius: 0.36 },
  { id: "town-truck", kind: "truck", length: 7.4, width: 2.35, height: 3.0, wheelbase: 4.1, wheelRadius: 0.43 },
  { id: "town-bus", kind: "bus", length: 10.5, width: 2.5, height: 3.15, wheelbase: 5.2, wheelRadius: 0.44 },
];

interface DirectedLane {
  routeId: number;
  reverseId: number;
  points: TownPoint[];
  start: TownPoint;
  end: TownPoint;
  next: number[];
}

function offsetLane(route: TownRoadRoute, direction: 1 | -1): TownPoint[] {
  const points = direction === 1 ? route.points : [...route.points].reverse();
  return points.map((point, index) => {
    const before = points[Math.max(index - 1, 0)];
    const after = points[Math.min(index + 1, points.length - 1)];
    const dx = after.x - before.x;
    const dz = after.z - before.z;
    const length = Math.hypot(dx, dz) || 1;
    return { x: point.x + dz / length * route.laneOffset, y: point.y, z: point.z - dx / length * route.laneOffset };
  });
}

function encodeLane(points: readonly TownPoint[], next: number[]): TrafficJson["lanes"][number] {
  let previousX = 0;
  let previousY = 0;
  let previousZ = 0;
  const p: number[] = [];
  for (const point of points) {
    const x = Math.round(point.x * 100);
    const y = Math.round(point.y * 100);
    const z = Math.round(point.z * 100);
    p.push(x - previousX, y - previousY, z - previousZ);
    previousX = x;
    previousY = y;
    previousZ = z;
  }
  return { p, v: 13.9, n: next, w: [1.8, 1.8] };
}

/** Convert paired TownBig road edges into the lane graph consumed by LibreCorsa's deterministic traffic simulator. */
export function buildTownTrafficJson(routes: readonly TownRoadRoute[], connectionReachM = 9): TrafficJson {
  const directed: DirectedLane[] = [];
  for (let routeId = 0; routeId < routes.length; routeId++) {
    const forwardId = directed.length;
    const forward = offsetLane(routes[routeId], 1);
    const reverse = offsetLane(routes[routeId], -1);
    directed.push({ routeId, reverseId: forwardId + 1, points: forward, start: forward[0], end: forward[forward.length - 1], next: [] });
    directed.push({ routeId, reverseId: forwardId, points: reverse, start: reverse[0], end: reverse[reverse.length - 1], next: [] });
  }

  for (let laneId = 0; laneId < directed.length; laneId++) {
    const lane = directed[laneId];
    const near = directed
      .map((candidate, id) => ({ id, distance: Math.hypot(candidate.start.x - lane.end.x, candidate.start.z - lane.end.z) }))
      .filter((candidate) => candidate.id !== laneId && candidate.distance <= connectionReachM)
      .sort((a, b) => a.distance - b.distance);
    const onward = near.filter((candidate) => candidate.id !== lane.reverseId).slice(0, 3);
    lane.next = (onward.length ? onward : near.slice(0, 1)).map((candidate) => candidate.id);
    if (lane.next.length === 0) lane.next = [lane.reverseId];
  }

  const bounds = directed.reduce(
    (box, lane) => ({
      minX: Math.min(box.minX, lane.start.x, lane.end.x),
      minZ: Math.min(box.minZ, lane.start.z, lane.end.z),
      maxX: Math.max(box.maxX, lane.start.x, lane.end.x),
      maxZ: Math.max(box.maxZ, lane.start.z, lane.end.z),
    }),
    { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity },
  );
  return {
    version: 1,
    lanes: directed.map((lane) => encodeLane(lane.points, lane.next)),
    rows: [],
    hides: { x: bounds.minX, z: bounds.minZ, cell: 512, nx: 1, nz: 1, bits: "AA==" },
  };
}

export function createTownTrafficSim(routes: readonly TownRoadRoute[], seed = 0x54574e): TrafficSim {
  const sim = new TrafficSim(parseTraffic(buildTownTrafficJson(routes)), TOWN_TRAFFIC_MODELS, seed);
  configureTownTraffic(sim, "normal", 12);
  return sim;
}

/** Use a published city's prepared lane network while retaining the shared deterministic traffic rules. */
export function createTrafficSimFromJson(json: TrafficJson, seed = 0x4341524c): TrafficSim {
  const sim = new TrafficSim(parseTraffic(json), TOWN_TRAFFIC_MODELS, seed);
  configureTownTraffic(sim, "normal", 12);
  return sim;
}

export function configureTownTraffic(sim: TrafficSim, level: TrafficLevel, hour: number): void {
  sim.perKm = trafficPerKm(level, hour);
  sim.parked.fill(parkedShare(level));
}

export function townTrafficModel(kind: TrafficKind): TrafficModel {
  return TOWN_TRAFFIC_MODELS.find((model) => model.kind === kind) ?? TOWN_TRAFFIC_MODELS[0];
}
