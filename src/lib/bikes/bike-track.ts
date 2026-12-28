import * as THREE from "three";
import type { RawTrackJson } from "@/lib/track-json";

type Sample = RawTrackJson["samples"][number];
const wrap = (x: number, n: number) => ((x % n) + n) % n;
export function bikeTrackSampler(raw: RawTrackJson) {
  const samples = raw.samples, length = raw.metadata.lengthMeters;
  if (samples.length < 3 || !(length > 0)) throw new Error("Invalid circuit samples");
  function at(s: number) {
    const d = wrap(s, length);
    let lo = 0, hi = samples.length - 1;
    while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (samples[m].s <= d) lo = m; else hi = m - 1; }
    const a = samples[lo], b = samples[(lo + 1) % samples.length];
    const span = (lo === samples.length - 1 ? length + b.s : b.s) - a.s;
    const f = span > 0 ? Math.max(0, Math.min(1, (d - a.s) / span)) : 0;
    const p = new THREE.Vector3(...a.p as [number, number, number]).lerp(new THREE.Vector3(...b.p as [number, number, number]), f);
    const t = new THREE.Vector3(...a.t as [number, number, number]).lerp(new THREE.Vector3(...b.t as [number, number, number]), f);
    return { p, yaw: Math.atan2(t.x, t.z), pitch: -Math.atan2(t.y, Math.hypot(t.x, t.z)),
      bank: a.b + (b.b - a.b) * f, width: (a.w + (b.w - a.w) * f) / 2 };
  }
  function curvature(s: number) {
    const a = at(s - 5).yaw, b = at(s + 5).yaw;
    return Math.atan2(Math.sin(b - a), Math.cos(b - a)) / 10;
  }
  // A closed braking envelope lets AI slow down before the corner, including across the finish line.
  const speeds = samples.map(a => Math.min(65, Math.sqrt(9.81 * 0.85 / Math.max(0.002, Math.abs(curvature(a.s))))));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = samples.length - 1; i >= 0; i--) {
      const next = (i + 1) % samples.length;
      const ds = next === 0 ? length - samples[i].s + samples[0].s : samples[next].s - samples[i].s;
      speeds[i] = Math.min(speeds[i], Math.sqrt(speeds[next] ** 2 + 10 * Math.max(0, ds)));
    }
  }
  function targetSpeed(s: number) {
    const d = wrap(s, length);
    let lo = 0, hi = samples.length - 1;
    while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (samples[m].s <= d) lo = m; else hi = m - 1; }
    return speeds[lo];
  }
  return { at, curvature, targetSpeed, length, samples };
}
export function makeFallbackRoad(samples: Sample[]) {
  const pos: number[] = [], indices: number[] = [];
  for (let i = 0; i <= samples.length; i++) {
    const a = samples[i % samples.length], yaw = Math.atan2(a.t[0], a.t[2]);
    for (const side of [-1, 1]) {
      const w = side * a.w / 2;
      pos.push(a.p[0] + Math.cos(yaw) * w, a.p[1] - 0.03, a.p[2] - Math.sin(yaw) * w);
    }
    if (i) { const n = i * 2; indices.push(n - 2, n, n - 1, n - 1, n, n + 1); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices); geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x42464b, roughness: 0.95, side: THREE.DoubleSide }));
}
