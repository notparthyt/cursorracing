import * as THREE from 'three';
import type { CrushDepths } from '../sim/crush-structure';

// A small co-rotational spring lattice in each crush zone. End layers are driven
// by the plastic stroke; the interior relaxes under axial, shear and bending springs.
const U = 5, V = 3, W = 3, N = U * V * W;
const index = (u: number, v: number, w: number) => (u * V + v) * W + w;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

interface ZoneGrid {
  kind: number;
  depth: number;
  offsets: Float64Array;
}

function makeGrid(kind: number, depth: number): ZoneGrid {
  const rest = new Float64Array(N * 3), pos = new Float64Array(N * 3);
  const dir = kind === 0 ? [-1, 0, 0] : kind === 1 ? [1, 0, 0] : kind === 2 ? [0, 0, 1] : [0, 0, -1];
  for (let u = 0; u < U; u++) for (let v = 0; v < V; v++) for (let w = 0; w < W; w++) {
    const i = index(u, v, w) * 3, a = u / (U - 1), b = v / (V - 1), c = w / (W - 1);
    const x = kind < 2 ? (kind === 0 ? 1.35 + 1.2 * a : -1.35 - 1.1 * a) : -1.85 + 3.7 * c;
    const z = kind < 2 ? -1.05 + 2.1 * c : (kind === 2 ? -1 : 1) * (0.35 + 0.65 * a);
    rest.set([x, -0.05 + 1.25 * b, z], i);
    // A tiny asymmetry lets the interior buckle when compressed.
    const buckle = u > 0 && u < U - 1 ? Math.sin(Math.PI * a) * Math.sin(Math.PI * b) * depth * 0.015 : 0;
    for (let k = 0; k < 3; k++) pos[i + k] = rest[i + k] + dir[k] * depth * a;
    pos[i + 1] += buckle;
  }
  const springs: { a: number; b: number; length: number; stiffness: number }[] = [];
  for (let u = 0; u < U; u++) for (let v = 0; v < V; v++) for (let w = 0; w < W; w++) {
    for (let du = 0; du <= 2; du++) for (let dv = -1; dv <= 1; dv++) for (let dw = -1; dw <= 1; dw++) {
      if (du === 0 && (dv < 0 || (dv === 0 && dw <= 0))) continue;
      if (du === 2 && (dv !== 0 || dw !== 0)) continue;
      const bu = u + du, bv = v + dv, bw = w + dw;
      if (bu >= U || bv < 0 || bv >= V || bw < 0 || bw >= W) continue;
      const a = index(u, v, w), b = index(bu, bv, bw), ai = a * 3, bi = b * 3;
      const length = Math.hypot(rest[bi] - rest[ai], rest[bi + 1] - rest[ai + 1], rest[bi + 2] - rest[ai + 2]);
      springs.push({ a, b, length, stiffness: du === 2 ? 0.12 : du + Math.abs(dv) + Math.abs(dw) > 1 ? 0.35 : 0.8 });
    }
  }
  const free = (i: number) => { const u = Math.floor(i / (V * W)); return u > 0 && u < U - 1 ? 1 : 0; };
  for (let iteration = 0; iteration < 36; iteration++) for (const s of springs) {
    const wa = free(s.a), wb = free(s.b), sum = wa + wb;
    if (!sum) continue;
    const a = s.a * 3, b = s.b * 3;
    const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-8) continue;
    const correction = s.stiffness * (len - s.length) / (len * sum);
    pos[a] += dx * correction * wa; pos[a + 1] += dy * correction * wa; pos[a + 2] += dz * correction * wa;
    pos[b] -= dx * correction * wb; pos[b + 1] -= dy * correction * wb; pos[b + 2] -= dz * correction * wb;
  }
  for (let i = 0; i < pos.length; i++) pos[i] -= rest[i];
  return { kind, depth, offsets: pos };
}

/** Interpolates the relaxed spring nodes onto every exterior mesh, keeping adjoining panels together. */
export function createCrashLattice(depths: CrushDepths) {
  const grids = depths.map((d, i) => d > 0 ? makeGrid(i, Math.min([0.46, 0.34, 0.20, 0.20][i], d)) : null);
  return (x: number, y: number, z: number, out: THREE.Vector3) => {
    out.set(x, y, z);
    for (let kind = 0; kind < 4; kind++) {
      const grid = grids[kind];
      if (!grid) continue;
      const raw = kind === 0 ? (x - 1.35) / 1.2 : kind === 1 ? (-x - 1.35) / 1.1 :
        ((kind === 2 ? -z : z) - 0.35) / 0.65;
      if (raw <= 0) continue;
      // Side structures end before the nose and tail.
      const fade = kind < 2 ? 1 : clamp((1.85 - Math.abs(x)) / 0.4);
      if (!fade) continue;
      const u = clamp(raw) * (U - 1), v = clamp((y + 0.05) / 1.25) * (V - 1);
      const w = clamp(kind < 2 ? (z + 1.05) / 2.1 : (x + 1.85) / 3.7) * (W - 1);
      const iu = Math.min(U - 2, Math.floor(u)), iv = Math.min(V - 2, Math.floor(v)), iw = Math.min(W - 2, Math.floor(w));
      for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) {
        const weight = fade * (a ? u - iu : 1 - u + iu) * (b ? v - iv : 1 - v + iv) * (c ? w - iw : 1 - w + iw);
        const i = index(iu + a, iv + b, iw + c) * 3;
        out.x += grid.offsets[i] * weight; out.y += grid.offsets[i + 1] * weight; out.z += grid.offsets[i + 2] * weight;
      }
    }
    return out;
  };
}
