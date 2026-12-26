import * as THREE from "three";
import type { PlayerDamageStatus } from "@/types/f1";
import { createCrashLattice } from './crash-lattice';
import type { CrushDepths } from '../sim/crush-structure';

type BodyDamage = Pick<PlayerDamageStatus, "front" | "rear" | "left" | "right" | "crush">;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const unit = (x: number) => Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0;

/** Persistent exterior displacement in RB22 body space (+X forward, -Z left). */
export function deformRB22Point(x: number, y: number, z: number, damage: BodyDamage, out: THREE.Vector3): THREE.Vector3 {
  const front = unit(damage.front) * smooth(1.35, 2.55, x);
  const rear = unit(damage.rear) * smooth(1.35, 2.45, -x);
  const side = unit(z < 0 ? damage.left : damage.right) *
    smooth(0.35, 0.85, Math.abs(z)) * (1 - smooth(1.25, 1.85, Math.abs(x)));
  // A continuous field keeps adjacent paint, carbon and decal vertices together.
  const crease = Math.sin(12 * x + 7 * z) * Math.cos(5 * z - 3 * y);
  return out.set(
    x - (damage.crush ? Math.min(0.46, damage.crush[0]) * smooth(1.35, 2.55, x) : 0.30 * front)
      + (damage.crush ? Math.min(0.34, damage.crush[1]) * smooth(1.35, 2.45, -x) : 0.24 * rear),
    y + (0.065 * (front + rear) + 0.045 * side) * crease,
    z - Math.sign(z) * (damage.crush ? Math.min(0.20, damage.crush[z < 0 ? 2 : 3]) : 0.16 * unit(z < 0 ? damage.left : damage.right))
      * smooth(0.35, 0.85, Math.abs(z)) * (1 - smooth(1.25, 1.85, Math.abs(x)))
  );
}

interface DamagedMesh {
  mesh: THREE.Mesh;
  original: THREE.BufferGeometry;
  deformed: THREE.BufferGeometry;
  positions: Float32Array;
  toBody: THREE.Matrix4;
  toLocal: THREE.Matrix4;
}

/** Owns per-car geometry copies only while damaged. Physics and shared source meshes stay unchanged. */
export function createRB22ImpactDeformation(body: THREE.Object3D) {
  const meshes: DamagedMesh[] = [];
  const point = new THREE.Vector3();
  const result = new THREE.Vector3();
  let lastKey = "";

  const reset = () => {
    for (const part of meshes) {
      part.mesh.geometry = part.original;
      part.deformed.dispose();
    }
    meshes.length = 0;
    lastKey = "";
  };

  const prepare = () => {
    body.updateWorldMatrix(true, true);
    const inverseBody = body.matrixWorld.clone().invert();
    body.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh || Array.isArray(mesh.material)) return;
      // Exclude the driver, steering, wheel and lamp assemblies.
      if (!/^(redbull_(paint|carbon[123]|detail|decals|number)|generics2)/i.test(mesh.material.name)) return;
      const original = mesh.geometry;
      const position = original.getAttribute("position");
      if (!position || position.itemSize !== 3) return;
      const toBody = inverseBody.clone().multiply(mesh.matrixWorld);
      const toLocal = toBody.clone().invert();
      const positions = new Float32Array(position.count * 3);
      for (let i = 0; i < position.count; i++) {
        positions[i * 3] = position.getX(i);
        positions[i * 3 + 1] = position.getY(i);
        positions[i * 3 + 2] = position.getZ(i);
      }
      const deformed = original.clone();
      mesh.geometry = deformed;
      meshes.push({ mesh, original, deformed, positions, toBody, toLocal });
    });
  };

  return {
    update(damage: BodyDamage | null | undefined) {
      const values = damage ? [damage.front, damage.rear, damage.left, damage.right].map((v) => Math.round(unit(v) * 40) / 40) : [0, 0, 0, 0];
      const crush = damage?.crush?.map(v => Math.round(Math.max(0, Math.min(0.5, v)) * 200) / 200) as BodyDamage['crush'];
      if (!values.some(Boolean) && !crush?.some(Boolean)) {
        if (meshes.length) reset();
        return;
      }
      const key = [...values, ...(crush ?? [])].join(",");
      if (key === lastKey) return;
      if (!meshes.length) prepare();
      const d = { front: values[0], rear: values[1], left: values[2], right: values[3], crush };
      const lattice = crush?.some(Boolean) ? createCrashLattice(crush as CrushDepths) : null;
      for (const part of meshes) {
        const position = part.deformed.getAttribute("position");
        for (let i = 0; i < position.count; i++) {
          point.fromArray(part.positions, i * 3).applyMatrix4(part.toBody);
          if (lattice) lattice(point.x, point.y, point.z, result);
          else deformRB22Point(point.x, point.y, point.z, d, result);
          result.applyMatrix4(part.toLocal);
          position.setXYZ(i, result.x, result.y, result.z);
        }
        position.needsUpdate = true;
        part.deformed.computeVertexNormals();
        part.deformed.computeBoundingSphere();
        part.deformed.computeBoundingBox();
      }
      lastKey = key;
    },
    dispose: reset,
  };
}
