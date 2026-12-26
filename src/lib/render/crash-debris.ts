import * as THREE from 'three';
import { CRASH_PARTS, detachedParts, type CrashDebrisEvent, type CrashPart, type CrashVisualFrame } from '../sim/crash-record';
import type { PlayerDamageStatus } from '@/types/f1';

const LIFE_S = 15;
const G = 9.81;

/** Ballistic motion with ground impacts and rolling friction. Evaluated from release time for seeking. */
export function debrisMotion(start: THREE.Vector3, initial: THREE.Vector3, groundY: number, age: number,
  position: THREE.Vector3): void {
  let t = Math.max(0, age), y = Math.max(groundY, start.y), vy = initial.y;
  let x = start.x, z = start.z, vx = initial.x, vz = initial.z;
  for (let bounce = 0; bounce < 6 && t > 0; bounce++) {
    const flight = (vy + Math.sqrt(Math.max(0, vy * vy + 2 * G * (y - groundY)))) / G;
    const step = Math.min(t, flight);
    x += vx * step; z += vz * step;
    y += vy * step - 0.5 * G * step * step;
    t -= step;
    if (t <= 0) break;
    vy = Math.abs(vy - G * step) * 0.32;
    vx *= 0.72; vz *= 0.72; y = groundY;
    if (vy < 0.45) break;
  }
  if (t > 0) {
    const frictionTime = Math.min(t, 2.5);
    const decay = Math.exp(-2 * frictionTime);
    x += vx * (1 - decay) / 2; z += vz * (1 - decay) / 2; y = groundY;
  }
  position.set(x, Math.max(groundY, y), z);
}

interface PartSource { part: CrashPart; objects: THREE.Object3D[]; visible: boolean[] }
interface Released {
  node: THREE.Group; start: THREE.Vector3; velocity: THREE.Vector3; rotation: THREE.Quaternion;
  axis: THREE.Vector3; spin: number; groundY: number; owned: THREE.BufferGeometry[];
}

/** Separates the actual model parts. Geometry is copied only on a release; materials remain shared. */
export function createCrashDebris(root: THREE.Object3D, parts: { part: CrashPart; objects: (THREE.Object3D | null | undefined)[] }[]) {
  const sources: PartSource[] = parts.map(p => ({ part: p.part, objects: p.objects.filter((o): o is THREE.Object3D => Boolean(o)),
    visible: p.objects.filter((o): o is THREE.Object3D => Boolean(o)).map(o => o.visible) }));
  const released = new Map<string, Released>();
  const point = new THREE.Vector3(), q = new THREE.Quaternion();
  const remove = (r: Released) => { r.node.removeFromParent(); for (const g of r.owned) g.dispose(); };
  const clear = () => {
    for (const r of released.values()) remove(r);
    released.clear();
    for (const s of sources) s.objects.forEach((o, i) => { o.visible = s.visible[i]; });
  };
  const create = (event: CrashDebrisEvent, source: PartSource): Released | null => {
    const parent = root.parent;
    if (!parent || !source.objects.length) return null;
    root.updateWorldMatrix(true, true);
    const invRoot = root.matrixWorld.clone().invert();
    const assembly = new THREE.Group();
    const owned: THREE.BufferGeometry[] = [];
    for (const object of source.objects) {
      const copy = object.clone(true);
      copy.visible = true;
      copy.traverse(o => {
        const m = o as THREE.Mesh;
        if (m.isMesh) { m.geometry = m.geometry.clone(); owned.push(m.geometry); }
      });
      copy.matrix.copy(invRoot).multiply(object.matrixWorld);
      copy.matrix.decompose(copy.position, copy.quaternion, copy.scale);
      assembly.add(copy);
    }
    assembly.updateMatrixWorld(true);
    const center = new THREE.Box3().setFromObject(assembly).getCenter(new THREE.Vector3());
    const wrapper = new THREE.Group();
    assembly.position.sub(center);
    wrapper.add(assembly);
    const rotation = new THREE.Quaternion(...event.rotation);
    const start = center.clone().applyQuaternion(rotation).add(new THREE.Vector3(...event.position));
    const direction = new THREE.Vector3();
    const index = CRASH_PARTS.indexOf(event.part);
    if (index === 0) direction.set(0, 0.7, 1);
    else if (index === 1) direction.set(0, 0.7, -1);
    else direction.set(index === 3 || index === 5 ? 1 : -1, 0.8, index < 4 ? 0.35 : -0.35);
    direction.applyQuaternion(rotation).multiplyScalar(index < 2 ? 2.5 : 4);
    const velocity = new THREE.Vector3(...event.velocity).multiplyScalar(0.8).add(direction);
    velocity.y += 1.2;
    const axis = new THREE.Vector3(0.8, 0.3, index % 2 ? 0.6 : -0.6).normalize().applyQuaternion(rotation);
    parent.add(wrapper);
    return { node: wrapper, start, velocity, rotation, axis, spin: 5 + index * 1.1,
      groundY: event.position[1] - 0.27 + (index < 2 ? 0.04 : 0.30), owned };
  };
  return {
    update(damage?: PlayerDamageStatus, frame?: CrashVisualFrame) {
      const missing = new Set(detachedParts(damage));
      for (const s of sources) s.objects.forEach((o, i) => { o.visible = s.visible[i] && !missing.has(s.part); });
      if (!frame) { for (const r of released.values()) remove(r); released.clear(); return; }
      const active = new Set<string>();
      for (const event of frame.events) {
        const age = frame.timeS - event.timeS;
        if (age < 0 || age > LIFE_S) continue;
        const key = `${event.timeS}:${event.part}`;
        const source = sources.find(s => s.part === event.part);
        if (!source) continue;
        let r = released.get(key);
        if (!r) { r = create(event, source) ?? undefined; if (!r) continue; released.set(key, r); }
        active.add(key);
        debrisMotion(r.start, r.velocity, r.groundY, age, point);
        // The scene's parent may be transformed; event poses are world-space.
        root.parent!.worldToLocal(point);
        r.node.position.copy(point);
        q.setFromAxisAngle(r.axis, r.spin * Math.min(age, 1.8));
        r.node.quaternion.copy(q).multiply(r.rotation);
      }
      for (const [key, r] of released) if (!active.has(key)) { remove(r); released.delete(key); }
    },
    dispose: clear,
  };
}
