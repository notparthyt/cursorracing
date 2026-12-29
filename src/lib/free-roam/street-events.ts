/** TownBig street-event data and route construction, adapted from LibreCorsa's street-events/data.ts. */
import type { TownRoadRoute } from "./town-systems";

export interface StreetGate {
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirZ: number;
  widthM: number;
}

export interface SpeedTrap extends StreetGate {
  id: string;
  name: string;
}

export interface SprintTurn {
  atM: number;
  deg: number;
}

export interface Sprint {
  id: string;
  name: string;
  lengthM: number;
  start: StreetGate;
  finish: StreetGate;
  turns: SprintTurn[];
  splits: number[];
  points: Float32Array;
  at: Float32Array;
}

export interface StreetEvents {
  traps: SpeedTrap[];
  sprints: Sprint[];
}

export interface RoutePlace {
  m: number;
  offM: number;
}

/** LibreCorsa route projection constrained to the sprint's nearby distance window. */
export function placeOnRoute(sprint: Sprint, x: number, z: number, fromM: number, toM: number, out: RoutePlace): RoutePlace {
  const { points, at } = sprint;
  let best = Infinity;
  for (let i = 1, k = 3; i < at.length; i++, k += 3) {
    if (at[i] < fromM) continue;
    if (at[i - 1] > toM) break;
    const dx = points[k] - points[k - 3];
    const dz = points[k + 2] - points[k - 1];
    const t = Math.min(Math.max(((x - points[k - 3]) * dx + (z - points[k - 1]) * dz) / (dx * dx + dz * dz || 1), 0), 1);
    const ox = x - points[k - 3] - t * dx;
    const oz = z - points[k - 1] - t * dz;
    const d2 = ox * ox + oz * oz;
    if (d2 < best) {
      best = d2;
      out.m = at[i - 1] + t * (at[i] - at[i - 1]);
    }
  }
  out.offM = Math.sqrt(best);
  return out;
}

function gateAt(route: TownRoadRoute, distance: number, direction: 1 | -1): StreetGate {
  const target = direction === 1 ? distance : route.length - distance;
  let segment = 1;
  while (segment < route.cumulative.length - 1 && route.cumulative[segment] < target) segment++;
  const before = route.points[segment - 1];
  const after = route.points[segment];
  const span = Math.max(1e-4, route.cumulative[segment] - route.cumulative[segment - 1]);
  const t = Math.min(1, Math.max(0, (target - route.cumulative[segment - 1]) / span));
  const dir = (direction === 1 ? 1 : -1) / span;
  const dx = (after.x - before.x) * dir;
  const dz = (after.z - before.z) * dir;
  const length = Math.hypot(dx, dz) || 1;
  return { x: before.x + (after.x - before.x) * t, y: before.y + (after.y - before.y) * t, z: before.z + (after.z - before.z) * t, dirX: dx / length, dirZ: dz / length, widthM: 12 };
}

/** Create a small set of timed challenges directly from the authored TownBig road strips. */
export function buildTownStreetEvents(routes: readonly TownRoadRoute[]): StreetEvents {
  const eligible = routes.filter((route) => route.length >= 360);
  const traps: SpeedTrap[] = [];
  const sprints: Sprint[] = [];
  eligible.forEach((route, index) => {
    if (index % 2 === 0) {
      const gate = gateAt(route, route.length * 0.5, 1);
      traps.push({ ...gate, id: `town-trap-${index + 1}`, name: `TownBig ${index + 1}` });
    }
    if (index % 4 !== 0) return;
    const start = gateAt(route, 8, 1);
    const finish = gateAt(route, route.length - 8, 1);
    const points = new Float32Array(route.points.flatMap((point) => [point.x, point.y, point.z]));
    const at = Float32Array.from(route.cumulative);
    const lengthM = route.length;
    sprints.push({
      id: `town-sprint-${index + 1}`,
      name: `TownBig sprint ${index + 1}`,
      lengthM,
      start,
      finish,
      turns: [],
      splits: [lengthM / 3, (lengthM * 2) / 3],
      points,
      at,
    });
  });
  return { traps, sprints };
}
