import * as THREE from "three";
import type { BuiltTrackData } from "@/lib/track-data";
import type { GraphicsQuality } from "@/lib/settings/player-settings";

/** A visual seasonal event. These venue IDs affect rendering only, never track-surface or tyre data. */
export const WINTER_EVENT_TRACKS = new Set([
  "nurburgring_gp_2016",
  "nurburgring_nordschleife",
  "spa_fenryr_2025",
  "silverstone_2024",
  "cota",
]);

export interface WinterSnowEffect {
  group: THREE.Group;
  update(camera: THREE.Camera): void;
  dispose(): void;
}

export function createSnowfall(quality: GraphicsQuality): WinterSnowEffect | null {
  if (!eligibleQuality(quality)) return null;
  const group = new THREE.Group();
  group.name = "Visual snowfall";
  const particleCount = quality === "ultra" ? 900 : 480;
  const fall = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount; i++) {
    fall[i * 3] = (Math.random() - 0.5) * 42;
    fall[i * 3 + 1] = Math.random() * 18;
    fall[i * 3 + 2] = (Math.random() - 0.5) * 42;
  }
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(fall, 3);
  positions.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", positions);
  const material = new THREE.PointsMaterial({ color: 0xf2f8ff, size: quality === "ultra" ? 0.115 : 0.085, transparent: true, opacity: 0.78, depthWrite: false, sizeAttenuation: true });
  const flakes = new THREE.Points(geometry, material);
  flakes.frustumCulled = false;
  group.add(flakes);
  let last = 0;
  const cameraPosition = new THREE.Vector3();
  return {
    group,
    update(camera) {
      camera.getWorldPosition(cameraPosition);
      group.position.set(cameraPosition.x, cameraPosition.y - 8, cameraPosition.z);
      const now = performance.now();
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      for (let i = 0; i < particleCount; i++) {
        const y = fall[i * 3 + 1] - dt * (quality === "ultra" ? 5.2 : 4.2);
        fall[i * 3 + 1] = y < 0 ? 18 : y;
        fall[i * 3] += dt * 0.38;
        if (fall[i * 3] > 21) fall[i * 3] = -21;
      }
      positions.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

const eligibleQuality = (quality: GraphicsQuality): boolean => quality === "high" || quality === "ultra";

/** Builds shallow, patchy snow drifts on the visual asphalt edges and a bounded camera-following snowfall. */
export function createWinterSnow(track: BuiltTrackData, quality: GraphicsQuality): WinterSnowEffect | null {
  if (!track.id || !WINTER_EVENT_TRACKS.has(track.id) || !eligibleQuality(quality) || track.samples.length < 3) return null;
  const group = new THREE.Group();
  group.name = "Visual winter event";
  const snow = new THREE.MeshStandardMaterial({ color: 0xe9f3f7, roughness: 0.96, metalness: 0, side: THREE.DoubleSide });
  for (const side of [-1, 1] as const) {
    const positions: number[] = [];
    const indices: number[] = [];
    const count = track.samples.length;
    for (let i = 0; i <= count; i++) {
      const sample = track.samples[i % count];
      const wave = Math.sin(i * 1.731 + side * 8.2) * 0.5 + Math.sin(i * 0.417 - side * 2.1) * 0.5;
      // Vary width and coverage so it reads as windblown accumulation rather than a painted stripe.
      const coverage = Math.max(0, Math.min(1, (wave + 0.22) * 1.35));
      const driftWidth = 0.12 + coverage * (quality === "ultra" ? 1.15 : 0.78);
      const edge = sample.width * 0.5 - 0.04;
      const inner = Math.max(0, edge - driftWidth);
      for (const lateral of [inner, edge]) {
        const p = sample.position.clone().addScaledVector(sample.binormal, side * lateral).addScaledVector(sample.normal, 0.018);
        positions.push(p.x, p.y, p.z);
      }
      if (i > 0) {
        const a = (i - 1) * 2;
        const b = a + 1;
        const c = i * 2;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, snow);
    mesh.name = side < 0 ? "Visual snow drift left" : "Visual snow drift right";
    mesh.frustumCulled = true;
    mesh.renderOrder = 1;
    group.add(mesh);
  }

  const snowfall = createSnowfall(quality)!;
  group.add(snowfall.group);
  return {
    group,
    update: (camera) => snowfall.update(camera),
    dispose() {
      group.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      snow.dispose();
      snowfall.dispose();
    },
  };
}

/** Builds visual-only narrow snow banks from TownBig's paired road-edge vertices. */
export function addTownRoadSnow(scene: THREE.Scene, roads: number[][][], quality: GraphicsQuality): THREE.Group | null {
  if (!eligibleQuality(quality)) return null;
  const group = new THREE.Group();
  group.name = "Visual town snow banks";
  const material = new THREE.MeshStandardMaterial({ color: 0xe9f3f7, roughness: 0.98, side: THREE.DoubleSide });
  for (const road of roads) {
    if (road.length < 2) continue;
    for (const side of [-1, 1]) {
      const vertices: number[] = [];
      const indices: number[] = [];
      for (let i = 0; i < road.length; i++) {
        const p = road[i];
        const next = road[Math.min(i + 1, road.length - 1)];
        const dx = next[0] - p[0];
        const dz = next[2] - p[2];
        const length = Math.max(0.001, Math.hypot(dx, dz));
        const nx = -dz / length;
        const nz = dx / length;
        const edgeX = side < 0 ? p[0] : p[3];
        const edgeZ = side < 0 ? p[2] : p[5];
        const inside = quality === "ultra" ? 0.95 : 0.62;
        const outerX = edgeX - nx * side * 0.03;
        const outerZ = edgeZ - nz * side * 0.03;
        const innerX = edgeX + nx * side * inside;
        const innerZ = edgeZ + nz * side * inside;
        const base = vertices.length / 3;
        vertices.push(innerX, p[1] + 0.025, innerZ, outerX, p[1] + 0.025, outerZ);
        if (i > 0) indices.push(base - 2, base, base - 1, base - 1, base, base + 1);
      }
      if (!indices.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = "Visual snow bank";
      group.add(mesh);
    }
  }
  scene.add(group);
  return group;
}
