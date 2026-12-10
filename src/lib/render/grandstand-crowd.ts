import * as THREE from "three";

const SEAT_SURFACE_RE = /seat|grandstand|grand.stand|tribune|bleacher|stand(?:[-_ ]|$)/i;
const EXCLUDED_SURFACE_RE = /roof|canopy|foundation|camera|glass|railing|rail|fence|barrier|billboard|sign|support|pillar/i;
const MAX_SPECTATORS = 3_500;
const MAX_SURFACE_SAMPLES = 0.72;
const MAX_TRIANGLE_SAMPLES = 8;
const SHIRT_COLORS = [0x1d4ed8, 0xdc2626, 0x16a34a, 0xf59e0b, 0x9333ea, 0x0891b2, 0xf8fafc, 0x111827];
const SKIN_COLORS = [0xc68642, 0xe0ac69, 0xf1c27d, 0x8d5524, 0xffdbac, 0x6f4e37];

interface Seat {
  position: THREE.Vector3;
  facing: number;
  phase: number;
  shirt: number;
  skin: number;
  scale: number;
}

export interface GrandstandCrowd {
  readonly group: THREE.Group;
  readonly seatCount: number;
  update(nowMs: number, quality: string): void;
  dispose(): void;
}

function isSeatSurface(mesh: THREE.Mesh, material: THREE.Material): boolean {
  const name = `${mesh.name} ${material.name}`;
  return !EXCLUDED_SURFACE_RE.test(name) && SEAT_SURFACE_RE.test(name);
}

function seatsFromModel(root: THREE.Object3D, trackId: string): Seat[] {
  root.updateMatrixWorld(true);
  let seed = 0x9e3779b9;
  for (const char of trackId) seed = (Math.imul(seed ^ char.charCodeAt(0), 0x85ebca6b) + 0xc2b2ae35) >>> 0;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x1_0000_0000;
  };
  const seats: Seat[] = [];
  const occupied = new Set<string>();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const edge = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const world = new THREE.Vector3();

  root.traverse((object) => {
    if (seats.length >= MAX_SPECTATORS || !(object instanceof THREE.Mesh) || !object.visible) return;
    const position = object.geometry.getAttribute("position");
    if (!position) return;
    const index = object.geometry.index;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    const groups = object.geometry.groups.length
      ? object.geometry.groups
      : [{ start: 0, count: index?.count ?? position.count, materialIndex: 0 }];

    for (const group of groups) {
      const material = materials[materials.length === 1 ? 0 : group.materialIndex];
      if (!material || !isSeatSurface(object, material)) continue;
      const end = Math.min(group.start + group.count, index?.count ?? position.count);
      for (let offset = group.start; offset + 2 < end && seats.length < MAX_SPECTATORS; offset += 3) {
        const ia = index ? index.getX(offset) : offset;
        const ib = index ? index.getX(offset + 1) : offset + 1;
        const ic = index ? index.getX(offset + 2) : offset + 2;
        a.fromBufferAttribute(position, ia).applyMatrix4(object.matrixWorld);
        b.fromBufferAttribute(position, ib).applyMatrix4(object.matrixWorld);
        c.fromBufferAttribute(position, ic).applyMatrix4(object.matrixWorld);
        normal.subVectors(b, a).cross(edge.subVectors(c, a));
        const area = normal.length() * 0.5;
        if (normal.y <= 0 || normal.y / (area * 2) < 0.88 || area < MAX_SURFACE_SAMPLES) continue;
        normal.normalize();
        const count = Math.min(MAX_TRIANGLE_SAMPLES, Math.floor(area / MAX_SURFACE_SAMPLES));
        for (let i = 0; i < count && seats.length < MAX_SPECTATORS; i++) {
          const rootR = Math.sqrt(random());
          const r = random();
          world.copy(a).multiplyScalar(1 - rootR)
            .addScaledVector(b, rootR * (1 - r))
            .addScaledVector(c, rootR * r)
            .addScaledVector(normal, 0.025);
          const key = `${Math.round(world.x * 2)}:${Math.round(world.y * 2)}:${Math.round(world.z * 2)}`;
          if (occupied.has(key)) continue;
          occupied.add(key);
          seats.push({
            position: world.clone(),
            facing: 0,
            phase: random() * Math.PI * 2,
            shirt: SHIRT_COLORS[Math.floor(random() * SHIRT_COLORS.length)],
            skin: SKIN_COLORS[Math.floor(random() * SKIN_COLORS.length)],
            scale: 0.82 + random() * 0.34,
          });
        }
      }
    }
  });
  return seats;
}

function faceSeatsTowardTrack(seats: Seat[], spline: THREE.CatmullRomCurve3): void {
  const line = Array.from({ length: 64 }, (_, i) => spline.getPointAt(i / 64));
  for (const seat of seats) {
    let nearest = line[0];
    let nearestDistanceSq = Infinity;
    for (const point of line) {
      const dx = point.x - seat.position.x;
      const dz = point.z - seat.position.z;
      const distanceSq = dx * dx + dz * dz;
      if (distanceSq < nearestDistanceSq) {
        nearest = point;
        nearestDistanceSq = distanceSq;
      }
    }
    seat.facing = Math.atan2(nearest.x - seat.position.x, nearest.z - seat.position.z);
  }
}

export function createGrandstandCrowd(
  root: THREE.Object3D,
  trackId: string,
  spline: THREE.CatmullRomCurve3
): GrandstandCrowd | null {
  const seats = seatsFromModel(root, trackId);
  if (seats.length === 0) return null;
  faceSeatsTowardTrack(seats, spline);

  const group = new THREE.Group();
  group.name = "grandstand-crowd";
  const bodyGeometry = new THREE.BoxGeometry(0.24, 0.34, 0.16);
  const headGeometry = new THREE.SphereGeometry(0.09, 6, 4);
  const bodyMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  const headMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  const bodies = new THREE.InstancedMesh(bodyGeometry, bodyMaterial, seats.length);
  const heads = new THREE.InstancedMesh(headGeometry, headMaterial, seats.length);
  const pose = new THREE.Object3D();
  bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bodies.frustumCulled = false;
  heads.frustumCulled = false;
  bodies.castShadow = false;
  heads.castShadow = false;

  for (let i = 0; i < seats.length; i++) {
    const seat = seats[i];
    bodies.setColorAt(i, new THREE.Color(seat.shirt));
    heads.setColorAt(i, new THREE.Color(seat.skin));
  }

  group.add(bodies, heads);
  let activeQuality = "";
  let lastUpdateMs = -Infinity;

  const update = (nowMs: number, quality: string) => {
    if (quality === activeQuality && nowMs - lastUpdateMs < 120) return;
    activeQuality = quality;
    lastUpdateMs = nowMs;
    const activeCount = Math.min(
      seats.length,
      quality === "ultra" ? MAX_SPECTATORS : quality === "high" ? 2_200 : quality === "medium" ? 900 : 0
    );
    bodies.count = activeCount;
    heads.count = activeCount;
    group.visible = activeCount > 0;
    for (let i = 0; i < activeCount; i++) {
      const seat = seats[i];
      const bob = Math.sin(nowMs * 0.002 + seat.phase) * 0.012;
      pose.position.copy(seat.position);
      pose.position.y += 0.18 + bob;
      pose.rotation.set(Math.sin(nowMs * 0.0015 + seat.phase) * 0.025, seat.facing, 0);
      pose.scale.set(seat.scale, seat.scale, seat.scale);
      pose.updateMatrix();
      bodies.setMatrixAt(i, pose.matrix);
      pose.position.copy(seat.position);
      pose.position.y += 0.18 + bob + 0.25 * seat.scale;
      pose.rotation.x *= 0.35;
      pose.scale.setScalar(seat.scale);
      pose.updateMatrix();
      heads.setMatrixAt(i, pose.matrix);
    }
    if (activeCount > 0) {
      bodies.instanceMatrix.needsUpdate = true;
      heads.instanceMatrix.needsUpdate = true;
    }
  };

  return {
    group,
    seatCount: seats.length,
    update,
    dispose() {
      group.removeFromParent();
      bodyGeometry.dispose();
      headGeometry.dispose();
      bodyMaterial.dispose();
      headMaterial.dispose();
    },
  };
}
