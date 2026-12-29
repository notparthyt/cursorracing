export type TrafficLevel = "off" | "light" | "normal" | "heavy";
export type TownEventMode = "sprint" | "clean-run";

export interface TownPoint {
  x: number;
  y: number;
  z: number;
}

export interface TownRoadRoute {
  points: readonly TownPoint[];
  cumulative: readonly number[];
  length: number;
  laneOffset: number;
}

export interface TownRoadSample extends TownPoint {
  yaw: number;
}

export const TRAFFIC_LEVELS: readonly TrafficLevel[] = ["off", "light", "normal", "heavy"];

export function trafficCountForLevel(level: TrafficLevel, roadCount: number): number {
  if (roadCount <= 0 || level === "off") return 0;
  const target = level === "light" ? 4 : level === "normal" ? 9 : 16;
  return Math.min(target, Math.max(1, Math.floor(roadCount * 0.12)));
}

/** Build reusable centreline paths from TownBig's paired road-edge samples. */
export function buildTownRoadRoutes(roads: readonly (readonly (readonly number[])[])[], minimumLengthM = 70): TownRoadRoute[] {
  const routes: TownRoadRoute[] = [];
  for (const road of roads) {
    const points: TownPoint[] = [];
    for (const pair of road) {
      if (pair.length < 6 || !pair.slice(0, 6).every(Number.isFinite)) continue;
      const point = { x: (pair[0] + pair[3]) * 0.5, y: (pair[1] + pair[4]) * 0.5, z: (pair[2] + pair[5]) * 0.5 };
      const previous = points[points.length - 1];
      if (!previous || Math.hypot(point.x - previous.x, point.z - previous.z) > 0.75) points.push(point);
    }
    if (points.length < 3) continue;
    const cumulative = [0];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      cumulative.push(cumulative[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
    }
    const length = cumulative[cumulative.length - 1];
    if (length >= minimumLengthM) routes.push({ points, cumulative, length, laneOffset: 1.7 });
  }
  return routes;
}

/** Interpolate a road point and heading at a looped route distance. */
export function sampleTownRoad(route: TownRoadRoute, distanceM: number, direction: 1 | -1 = 1): TownRoadSample {
  const distance = ((distanceM % route.length) + route.length) % route.length;
  let segment = 1;
  while (segment < route.cumulative.length - 1 && route.cumulative[segment] < distance) segment++;
  const a = route.points[segment - 1];
  const b = route.points[segment];
  const span = Math.max(1e-4, route.cumulative[segment] - route.cumulative[segment - 1]);
  const t = (distance - route.cumulative[segment - 1]) / span;
  const dx = (b.x - a.x) * direction;
  const dz = (b.z - a.z) * direction;
  const sideX = dz / Math.max(1e-4, Math.hypot(dx, dz));
  const sideZ = -dx / Math.max(1e-4, Math.hypot(dx, dz));
  return {
    x: a.x + (b.x - a.x) * t + sideX * route.laneOffset,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t + sideZ * route.laneOffset,
    yaw: Math.atan2(dx, dz),
  };
}

/** A soft, bounded consequence for impacts, expressed as accumulated damage percentage. */
export function damageFromImpact(relativeSpeedMps: number, enabled: boolean): number {
  if (!enabled || !Number.isFinite(relativeSpeedMps)) return 0;
  return Math.max(0, Math.min(24, Math.round((Math.abs(relativeSpeedMps) - 2.5) * 1.7)));
}

/** Keep a heavily damaged road car controllable while reducing its available power. */
export function enginePowerFactor(damagePercent: number): number {
  return Math.max(0.45, Math.min(1, 1 - Math.max(0, Math.min(100, damagePercent)) * 0.0055));
}

export function townEventDuration(mode: TownEventMode): number {
  return mode === "sprint" ? 30 : 60;
}

export function townEventDistanceReward(mode: TownEventMode, distanceM: number, clean: boolean): number {
  const distance = Math.max(0, Math.round(distanceM));
  return mode === "clean-run" && !clean ? 0 : distance;
}
