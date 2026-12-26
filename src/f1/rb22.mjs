// RB22 car rig for "2026 Redbull RB22" by Tyler_Dave (CC BY 4.0, see CREDITS.md),
// adapted to LibreCorsa's player and opponent car rigs. The model's authored livery is preserved.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createTreadGrooveGeometry, setTreadCompound } from './tire-visuals.mjs';

const TIRE_COMPOUNDS = Object.freeze({
  soft: true,
  medium: true,
  hard: true,
  intermediate: true,
  wet: true,
});

const CURSORRACING_ASSET_BASE = process.env.NEXT_PUBLIC_GITHUB_PAGES === '1'
  ? 'https://notparthyt.github.io/cursorracing-assets'
  : '';
const rb22Asset = (name) => CURSORRACING_ASSET_BASE
  ? `${CURSORRACING_ASSET_BASE}/${name}`
  : `/cars/hyper-rb22/model/${name}`;
export const RB22_URL = rb22Asset('redbull22.glb');
export const RB22_LOD1_URL = rb22Asset('redbull22-LOD1.glb');
export const RB22_LOD1_OPTIMIZED_URL = rb22Asset('redbull22-LOD1-textured-optimized.glb');
export const DRIVER_SUIT_STYLES = Object.freeze([
  { name: 'Racing Red', hue: 0.005, swatch: '#e53935' },
  { name: 'Ocean Blue', hue: 0.59, swatch: '#1769aa' },
  { name: 'Papaya Orange', hue: 0.075, swatch: '#f47b20' },
  { name: 'Emerald', hue: 0.37, swatch: '#15966b' },
  { name: 'Violet', hue: 0.76, swatch: '#8053b8' },
  { name: 'Sun Yellow', hue: 0.14, swatch: '#e2b924' },
  { name: 'Arctic Cyan', hue: 0.52, swatch: '#32aeb5' },
  { name: 'Hot Pink', hue: 0.91, swatch: '#d94d91' },
  { name: 'Graphite', hue: 0.59, swatch: '#53606b' },
]);
const SUIT_TEXTURES = new WeakMap();
export function createDriverSuitTexture(source, styleIndex) {
  if (!source?.image || typeof document === 'undefined') return source;
  const style = DRIVER_SUIT_STYLES[styleIndex];
  if (!style) throw new RangeError(`Unknown driver suit style: ${styleIndex}`);
  if (styleIndex === 0) return source;
  let variants = SUIT_TEXTURES.get(source);
  if (!variants) SUIT_TEXTURES.set(source, variants = new Map());
  if (variants.has(styleIndex)) return variants.get(styleIndex);
  const size = 1024, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source.image, 0, 0, size, size);
  const image = ctx.getImageData(0, 0, size, size), px = image.data;
  const hueToRgb = (p, q, t) => {
    if (t < 0) t++;
    if (t > 1) t--;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), light = (max + min) / 2;
    if (max - min < 0.055) continue;
    const sat = (max - min) / (1 - Math.abs(2 * light - 1));
    const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat, p = 2 * light - q;
    px[i] = hueToRgb(p, q, style.hue + 1 / 3) * 255;
    px[i + 1] = hueToRgb(p, q, style.hue) * 255;
    px[i + 2] = hueToRgb(p, q, style.hue - 1 / 3) * 255;
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  for (const key of ['colorSpace', 'flipY', 'wrapS', 'wrapT', 'anisotropy', 'channel']) texture[key] = source[key];
  texture.needsUpdate = true;
  variants.set(styleIndex, texture);
  return texture;
}
// All four wheels of each of these materials are one mesh: split per corner at load.
const WHEEL_MATERIAL = /^(discs|redbull_wheel_hub|sidewall)/;
// Parts wholly inside this box (model metres, nose at +z) make up the steering wheel.
const STEERING_BOX = new THREE.Box3(new THREE.Vector3(-0.14, 0.48, 0.63), new THREE.Vector3(0.14, 0.69, 0.81));
const CORNERS = ['front-left', 'front-right', 'rear-left', 'rear-right'];
const MIRRORS = ['mirror-left', 'mirror-right'];
const MODEL_PARTS = new Set(['Wheel_Holder_Cup_L', 'Wheel_Holder_Cup_R', 'RearWing_flap', 'FrontWings-Flap', 'FrontWings-Flap2', 'Lights', 'Yellow_Lights', 'Mirrors']);
const PART_PIVOTS = {
  RearWing_flap: new THREE.Vector3(0, 0.84, -2.165),
  'FrontWings-Flap': new THREE.Vector3(0, 0.2, 2.2),
  'FrontWings-Flap2': new THREE.Vector3(0, 0.2, 2.2),
};
const REAR_FLAP_OPEN_ANGLE = -150;
const REAR_FLAP_PIVOT_OFFSET = [0, 0.095, -0.145];
// Visual wheel travel: the default 0.38 rad front-wheel lock maps to 180°.
// The physics steering angle remains independently limited by maxSteer.
export const STEERING_RATIO = Math.PI / 0.38;
export const HAND_TRANSFER_ANGLE = 150 * Math.PI / 180;
const ARM_STRETCH_THRESHOLD = 0.015;
const MAX_ARM_STRETCH = 0.12;
export function handTransferForAngle(angle, gripZ, lockAngle = HAND_TRANSFER_ANGLE) {
  const side = Math.sign(angle);
  if (!side || gripZ * side >= 0) return 0;
  const t = THREE.MathUtils.clamp((Math.abs(angle) - lockAngle) / (8 * Math.PI / 180), 0, 1);
  return t * t * (3 - 2 * t);
}

function aimBoneAt(bone, endpoint, target, origin, from, to, rotation, worldRotation, parentRotation) {
  bone.getWorldPosition(origin);
  from.subVectors(endpoint, origin).normalize();
  to.subVectors(target, origin).normalize();
  if (from.lengthSq() < 1e-8 || to.lengthSq() < 1e-8) return;
  rotation.setFromUnitVectors(from, to);
  bone.getWorldQuaternion(worldRotation);
  bone.parent.getWorldQuaternion(parentRotation).invert();
  bone.quaternion.copy(parentRotation.multiply(rotation.multiply(worldRotation)));
  bone.updateMatrixWorld(true);
}
function setBoneWorldQuaternion(bone, worldRotation, parentRotation) {
  bone.parent.getWorldQuaternion(parentRotation).invert();
  bone.quaternion.copy(parentRotation.multiply(worldRotation));
  bone.updateMatrixWorld(true);
}
// A flat 4 cm plate on top of the bodywork, left of the cockpit (part of the detail mesh): its
// magenta-and-white metallic texture flashes white in the cockpit view, so it is left out.
const NOSE_PLATE = new THREE.Box3(new THREE.Vector3(0.07, 0.69, 1.11), new THREE.Vector3(0.125, 0.712, 1.165));

export async function loadGLTFAsset(source, manager) {
  const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
  if (typeof document === 'undefined') loader.register(() => ({ name: 'EXT_texture_webp', loadTexture: () => Promise.resolve(null) }));
  return typeof source === 'string' ? loader.loadAsync(source) : loader.parseAsync(source, '');
}

function bindClonedSkinnedMeshes(nodePairs) {
  for (const [source, clone] of nodePairs) {
    if (!source.isSkinnedMesh) continue;
    const bones = source.skeleton.bones.map(bone => nodePairs.get(bone));
    if (bones.some(bone => !bone)) throw new Error(`Could not clone all bones for ${source.name || 'skinned mesh'}`);
    const inverses = source.skeleton.boneInverses.map(matrix => matrix.clone());
    clone.bind(new THREE.Skeleton(bones, inverses), source.bindMatrix.clone());
    clone.bindMode = source.bindMode;
  }
}

function pairObjectTrees(source, clone, pairs) {
  pairs.set(source, clone);
  for (let i = 0; i < source.children.length; i++) pairObjectTrees(source.children[i], clone.children[i], pairs);
}

export function cloneSkinnedModel(source) {
  const clone = source.clone(true), pairs = new Map();
  pairObjectTrees(source, clone, pairs);
  bindClonedSkinnedMeshes(pairs);
  return clone;
}

export function extractDriverRig(scene) {
  const included = new Set();
  const includeAncestors = node => {
    while (node && node !== scene) {
      included.add(node);
      node = node.parent;
    }
  };
  scene.traverse(node => {
    if (!node.isSkinnedMesh) return;
    includeAncestors(node);
    for (const bone of node.skeleton.bones) includeAncestors(bone);
  });
  if (!included.size) return null;

  const pairs = new Map();
  const cloneBranch = source => {
    if (!included.has(source)) return null;
    const clone = source.clone(false);
    pairs.set(source, clone);
    for (const child of source.children) {
      const childClone = cloneBranch(child);
      if (childClone) clone.add(childClone);
    }
    return clone;
  };
  const rig = new THREE.Group();
  for (const child of scene.children) {
    const clone = cloneBranch(child);
    if (clone) rig.add(clone);
  }
  bindClonedSkinnedMeshes(pairs);
  rig.matrixAutoUpdate = false;
  rig.matrix.copy(scene.matrixWorld);
  return rig;
}

// Load once (a URL in the browser, an ArrayBuffer in node, where textures are skipped);
// bake every mesh into model space and split the merged wheel meshes per corner.
export async function loadRB22Template(source = RB22_URL, manager) {
  return prepareRB22Template(await loadGLTFAsset(source, manager));
}

export function prepareRB22Template(gltf) {
  gltf.scene.updateMatrixWorld(true);
  const meshes = []; gltf.scene.traverse(o => { if (o.isMesh) meshes.push(o); });
  const template = new THREE.Group(), wheels = CORNERS.map(name => Object.assign(new THREE.Group(), { name }));
  const steering = new THREE.Group(); steering.name = 'steering';
  const parts = new Map();
  const partFor = mesh => {
    for (let node = mesh; node; node = node.parent) if (MODEL_PARTS.has(node.name)) return node.name;
    return null;
  };
  const partGroup = name => {
    if (!parts.has(name)) {
      const group = new THREE.Group(); group.name = name;
      const pivot = PART_PIVOTS[name];
      if (pivot) {
        group.position.copy(pivot);
        group.userData.pivotBase = pivot.toArray();
      }
      parts.set(name, group); template.add(group);
    }
    return parts.get(name);
  };
  const addMirror = (geometry, index, material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = MIRRORS[index];
    mesh.userData.mirror = true;
    template.add(mesh);
  };
  const driverSource = gltf.scene.getObjectByName('Sketchfab_model');
  const driver = driverSource ? driverSource.clone(true) : extractDriverRig(gltf.scene);
  if (driver) {
    driver.name = 'driver-rig';
    driver.matrixAutoUpdate = false;
    driver.matrix.copy(driverSource?.matrixWorld ?? gltf.scene.matrixWorld);
    template.add(driver);
  }
  for (const m of meshes) {
    // The driver subtree was already cloned above. Some LODs use ordinary meshes for
    // the helmet and visor, so baking those again leaves an unhideable factory copy.
    let inDriver = false;
    for (let node = m; node; node = node.parent) {
      if (node === driverSource) { inDriver = true; break; }
    }
    if (m.isSkinnedMesh || inDriver) continue;
    const geometry = toFloat(m.geometry).applyMatrix4(m.matrixWorld);
    if (m.material.name.startsWith('redbull_detail')) dropTriangles(geometry, NOSE_PLATE);
    geometry.computeBoundingBox();
    const part = partFor(m);
    if (part === 'Mirrors') {
      splitCorners(geometry).slice(0, 2).forEach((g, i) => { if (g) addMirror(g, i, m.material); });
      continue;
    }
    if (part && part !== 'Lights' && part !== 'Yellow_Lights' && part !== 'Wheel_Holder_Cup_L' && part !== 'Wheel_Holder_Cup_R') {
      const pivot = PART_PIVOTS[part];
      if (pivot) geometry.translate(-pivot.x, -pivot.y, -pivot.z);
      partGroup(part).add(new THREE.Mesh(geometry, m.material));
      continue;
    }
    if (part) {
      partGroup(part).add(new THREE.Mesh(geometry, m.material));
      continue;
    }
    if (WHEEL_MATERIAL.test(m.material.name)) {
      splitCorners(geometry).forEach((g, i) => g && wheels[i].add(new THREE.Mesh(g, m.material)));
      continue;
    }
    // Both mirrors' glass is one mesh: split left / right so each can reflect its own view.
    if (m.material.name.startsWith('redbull_mirror')) {
      splitCorners(geometry).slice(0, 2).forEach((g, i) => { if (g) addMirror(g, i, m.material); });
      continue;
    }
    const mesh = new THREE.Mesh(geometry, m.material); mesh.name = m.name;
    (STEERING_BOX.containsBox(geometry.boundingBox) ? steering : template).add(mesh);
  }
  template.add(steering, ...wheels);
  return template;
}

// A copy with float attributes (meshopt quantizes them, which a transform would clip).
export function toFloat(geometry) {
  const out = new THREE.BufferGeometry(); out.setIndex(geometry.index);
  for (const [name, attr] of Object.entries(geometry.attributes)) {
    const n = attr.itemSize, dst = new Float32Array(attr.count * n), get = ['getX', 'getY', 'getZ', 'getW'];
    for (let i = 0; i < attr.count; i++) for (let j = 0; j < n; j++) dst[i * n + j] = attr[get[j]](i);
    out.setAttribute(name, new THREE.BufferAttribute(dst, n));
  }
  return out;
}

// Remove the triangles whose centroid lies inside box (in place).
function dropTriangles(geometry, box) {
  const pos = geometry.attributes.position, n = geometry.index ? geometry.index.count : pos.count;
  const at = i => geometry.index ? geometry.index.getX(i) : i, c = new THREE.Vector3(), v = new THREE.Vector3(), keep = [];
  for (let i = 0; i < n; i += 3) {
    c.set(0, 0, 0); for (let k = 0; k < 3; k++) c.add(v.fromBufferAttribute(pos, at(i + k)));
    if (!box.containsPoint(c.divideScalar(3))) keep.push(at(i), at(i + 1), at(i + 2));
  }
  geometry.setIndex(keep);
  return geometry;
}

// Split a non-indexed copy of geometry into four by triangle centroid: +z front, +x left.
export function splitCorners(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry, pos = g.attributes.position;
  const buckets = [[], [], [], []];
  for (let t = 0; t < pos.count; t += 3) {
    const x = pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2), z = pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2);
    buckets[(z > 0 ? 0 : 2) + (x > 0 ? 0 : 1)].push(t);
  }
  return buckets.map(tris => {
    if (!tris.length) return null;
    const out = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(g.attributes)) {
      const n = attr.itemSize, src = attr.array, dst = new src.constructor(tris.length * 3 * n);
      tris.forEach((t, k) => dst.set(src.subarray(t * n, (t + 3) * n), k * 3 * n));
      out.setAttribute(name, new THREE.BufferAttribute(dst, n));
    }
    return out;
  });
}

function createSteeringShiftLedBar(root) {
  const steering = root.getObjectByName('steering');
  let source = null;
  steering?.traverse(o => {
    if (!source && o.isMesh && (Array.isArray(o.material) ? o.material : [o.material]).some(m => m.name.startsWith('clearled'))) {
      source = o;
    }
  });
  if (!source?.parent) return [];

  const geometry = source.geometry.clone();
  const index = geometry.index;
  const positions = geometry.attributes.position;
  if (!index || !positions) return [];
  const count = 15;
  const materials = Array.isArray(source.material) ? source.material.slice() : [source.material];
  const materialIndex = materials.findIndex(material => material.name.startsWith('clearled'));
  const baseMaterial = materials[materialIndex];
  if (materialIndex < 0 || !baseMaterial?.isMeshStandardMaterial) return [];

  const originalGroups = geometry.groups.length
    ? geometry.groups.map(group => ({ ...group }))
    : [{ start: 0, count: index.count, materialIndex }];
  const targetGroupIndex = originalGroups.findIndex(group => group.materialIndex === materialIndex);
  if (targetGroupIndex < 0) return [];
  const targetGroup = originalGroups[targetGroupIndex];
  if (targetGroup.count % 3 !== 0) return [];

  const triangles = [];
  for (let offset = targetGroup.start; offset < targetGroup.start + targetGroup.count; offset += 3) {
    const indices = [index.getX(offset), index.getX(offset + 1), index.getX(offset + 2)];
    const x = (positions.getX(indices[0]) + positions.getX(indices[1]) + positions.getX(indices[2])) / 3;
    triangles.push({ indices, x });
  }
  const ordered = triangles.slice().sort((a, b) => a.x - b.x);
  const xSpan = ordered[ordered.length - 1].x - ordered[0].x;
  if (xSpan <= 0) return [];
  const gap = xSpan * 0.08;
  const clusters = [];
  for (const triangle of ordered) {
    const cluster = clusters[clusters.length - 1];
    if (!cluster || triangle.x - cluster.max > gap) {
      clusters.push({ min: triangle.x, max: triangle.x, count: 1 });
    } else {
      cluster.max = triangle.x;
      cluster.count++;
    }
  }
  const center = clusters.reduce((largest, cluster) => cluster.count > largest.count ? cluster : largest);
  if (center.max <= center.min) return [];

  const segments = Array.from({ length: count }, () => []);
  const outside = [];
  for (const triangle of triangles) {
    if (triangle.x < center.min || triangle.x > center.max) {
      outside.push(triangle.indices);
      continue;
    }
    const segment = Math.min(count - 1, Math.floor((triangle.x - center.min) / (center.max - center.min) * count));
    segments[segment].push(triangle.indices);
  }
  if (segments.some(segment => segment.length === 0)) return [];

  const outsideIndices = outside.flat();
  const segmentIndices = segments.map(segment => segment.flat());
  const replacement = index.array.slice();
  replacement.set([...outsideIndices, ...segmentIndices.flat()], targetGroup.start);
  const groups = originalGroups.filter((_, i) => i !== targetGroupIndex);
  if (outsideIndices.length > 0) {
    groups.push({ start: targetGroup.start, count: outsideIndices.length, materialIndex });
  }
  if (groups.length === 0) groups.push({ start: targetGroup.start, count: 0, materialIndex });

  const geometryForSegment = indices => {
    const segmentGeometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
      const values = new Float32Array(indices.length * attribute.itemSize);
      for (let i = 0; i < indices.length; i++) {
        const vertex = indices[i];
        for (let component = 0; component < attribute.itemSize; component++) {
          const value = component === 0 ? attribute.getX(vertex)
            : component === 1 ? attribute.getY(vertex)
              : component === 2 ? attribute.getZ(vertex)
                : attribute.getW(vertex);
          values[i * attribute.itemSize + component] = value;
        }
      }
      segmentGeometry.setAttribute(name, new THREE.Float32BufferAttribute(values, attribute.itemSize));
    }
    const positions = segmentGeometry.attributes.position;
    segmentGeometry.computeBoundingBox();
    const center = segmentGeometry.boundingBox.getCenter(new THREE.Vector3());
    for (let i = 0; i < positions.count; i++) {
      positions.setXYZ(
        i,
        center.x + (positions.getX(i) - center.x) * 1.5,
        center.y + (positions.getY(i) - center.y) * 1.5,
        positions.getZ(i),
      );
    }
    positions.needsUpdate = true;
    segmentGeometry.computeBoundingBox();
    segmentGeometry.computeBoundingSphere();
    return segmentGeometry;
  };
  const ledMaterials = segments.map((_, i) => {
    const material = new THREE.MeshBasicMaterial({
      color: 0x11151c,
      side: THREE.DoubleSide,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    material.name = `RB22_ShiftLED_${i + 1}`;
    const led = new THREE.Mesh(geometryForSegment(segmentIndices[i]), material);
    led.name = material.name;
    led.position.z = 0.006;
    led.renderOrder = 1000;
    source.add(led);
    return material;
  });

  geometry.setIndex(new THREE.BufferAttribute(replacement, 1));
  geometry.clearGroups();
  groups.sort((a, b) => a.start - b.start);
  for (const group of groups) geometry.addGroup(group.start, group.count, group.materialIndex);
  source.geometry = geometry;
  return ledMaterials;
}

function splitRearSignalLights(lights, car, rearAxleX) {
  if (!lights) return null;
  const status = new THREE.Group();
  status.name = 'RB22_RearStatusLight';
  const leds = new THREE.Group();
  leds.name = 'RB22_RearLedLights';
  const meshes = [];
  lights.traverse(o => { if (o.isMesh && !Array.isArray(o.material) && o.geometry.index) meshes.push(o); });
  if (meshes.length === 0) return null;

  car.updateMatrixWorld(true);
  const frameInverse = car.matrixWorld.clone().invert();
  const relative = new THREE.Matrix4();
  const vertices = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const centerLineHalfWidth = 0.3;
  const rearLimit = rearAxleX - 0.25;
  const subset = (geometry, indices) => {
    const copy = geometry.clone();
    copy.setIndex(indices);
    copy.clearGroups();
    copy.computeBoundingBox();
    copy.computeBoundingSphere();
    return copy;
  };
  let separated = false;
  for (const mesh of meshes) {
    const geometry = mesh.geometry;
    const position = geometry.attributes.position;
    const index = geometry.index;
    relative.multiplyMatrices(frameInverse, mesh.matrixWorld);
    const centerIndices = [], ledIndices = [], restIndices = [];
    for (let i = 0; i < index.count; i += 3) {
      for (let vertex = 0; vertex < 3; vertex++) {
        vertices[vertex].fromBufferAttribute(position, index.getX(i + vertex)).applyMatrix4(relative);
      }
      const x = (vertices[0].x + vertices[1].x + vertices[2].x) / 3;
      const z = (vertices[0].z + vertices[1].z + vertices[2].z) / 3;
      const target = x >= rearLimit ? restIndices : Math.abs(z) <= centerLineHalfWidth ? centerIndices : ledIndices;
      target.push(index.getX(i), index.getX(i + 1), index.getX(i + 2));
    }
    if (centerIndices.length === 0 || ledIndices.length === 0) continue;

    mesh.geometry = subset(geometry, restIndices);
    const addSegment = (indices, parent, name) => {
      const segment = mesh.clone(false);
      segment.name = name;
      segment.geometry = subset(geometry, indices);
      segment.material = mesh.material.clone();
      parent.add(segment);
    };
    addSegment(centerIndices, status, 'RB22_RearStatusEmitter');
    addSegment(ledIndices, leds, 'RB22_RearLedEmitter');
    separated = true;
  }
  if (!separated) return null;
  lights.add(status, leds);
  return { status, leds };
}

// A corner's axle direction in car space (+z side): the area-weighted normal of its flat
// brake disc (split corner meshes are non-indexed). Needs current world matrices.
function axleOf(corner) {
  const axis = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  const disc = corner.children.find(m => m.material.name.startsWith('discs'));
  if (!disc) return new THREE.Vector3(0, 0, 1);
  const pos = disc.geometry.attributes.position;
  for (let t = 0; t < pos.count; t += 3) {
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(pos, t + k).applyMatrix4(disc.matrixWorld));
    n.crossVectors(b.sub(a), c.sub(a)); axis.addScaledVector(n, Math.sign(n.z) || 1);
  }
  return axis.normalize();
}

function createFrontSuspensionLinks(root, car, wheels, matrixLinks) {
  const yAxis = new THREE.Vector3(0, 1, 0);
  const carToRoot = root.matrix.clone().invert();
  const configs = [
    { wheel: wheels[1], main: 'Object_41985', parts: ['Object_41985_1', 'Object_41985_2'], side: -1 },
    { wheel: wheels[0], main: 'Object_42045', parts: ['Object_42045_1'], side: 1 },
    { wheel: wheels[1], main: 'Suspension_Lower_Right', parts: [], side: -1 },
    { wheel: wheels[0], main: 'Suspension_Lower_Left', parts: [], side: 1 },
    { wheel: wheels[1], main: 'Object_42358', parts: ['Object_42358_1'], side: -1 },
    { wheel: wheels[0], main: 'Object_42540', parts: ['Object_42540_1'], side: 1 },
    { wheel: wheels[1], main: 'Object_42470', parts: ['Object_42470_1'], side: -1 },
    { wheel: wheels[0], main: 'Object_42670', parts: ['Object_42670_1'], side: 1 },
  ];
  const rods = configs.map(({ wheel, main, parts, side }) => {
    const mesh = root.getObjectByName(main);
    if (!mesh?.isMesh) throw new Error(`RB22 steering rod mesh ${main} was not found`);
    const geometry = mesh.geometry;
    const position = geometry.attributes.position;
    geometry.computeBoundingBox();
    const innerX = side > 0 ? geometry.boundingBox.min.x : geometry.boundingBox.max.x;
    const outerX = side > 0 ? geometry.boundingBox.max.x : geometry.boundingBox.min.x;
    const endpoint = (x) => {
      const point = new THREE.Vector3();
      let count = 0;
      for (let i = 0; i < position.count; i++) {
        if (Math.abs(position.getX(i) - x) > 0.02) continue;
        point.x += position.getX(i);
        point.y += position.getY(i);
        point.z += position.getZ(i);
        count++;
      }
      if (!count) throw new Error(`RB22 steering rod mesh ${main} has no endpoint vertices`);
      return point.multiplyScalar(1 / count);
    };
    const inner = endpoint(innerX);
    const outer = endpoint(outerX);
    const hubCar = wheel.pivot.position.clone();
    const hub = hubCar.applyMatrix4(carToRoot);
    const restAxis = new THREE.Vector3().subVectors(outer, inner).normalize();
    const outerFromHub = outer.clone().sub(hub);
    const components = [mesh, ...parts.map((name) => {
      const part = root.getObjectByName(name);
      if (!part?.isMesh) throw new Error(`RB22 steering rod part ${name} was not found`);
      return part;
    })].map((part) => {
      if (matrixLinks) {
        if (part.matrixAutoUpdate) part.updateMatrix();
        part.matrixAutoUpdate = false;
        return { part, rest: part.matrix.clone() };
      }
      part.geometry = part.geometry.clone();
      const attr = part.geometry.attributes.position;
      return { geometry: part.geometry, positions: new Float32Array(attr.array), attr };
    });
    const restLength = outer.distanceTo(inner);
    const transform = new THREE.Matrix4();
    const translation = new THREE.Vector3();
    const targetHub = new THREE.Vector3();
    const targetOuter = new THREE.Vector3();
    const targetAxis = new THREE.Vector3();
    const delta = new THREE.Vector3();
    const perpendicular = new THREE.Vector3();
    const point = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    return () => {
      targetHub.copy(wheel.pivot.position).applyMatrix4(carToRoot);
      targetOuter.copy(outerFromHub).applyAxisAngle(yAxis, wheel.pivot.rotation.y).add(targetHub);
      delta.subVectors(targetOuter, inner);
      const length = delta.length();
      targetAxis.copy(delta).normalize();
      rotation.setFromUnitVectors(restAxis, targetAxis);
      const stretch = length / restLength;
      if (matrixLinks) {
        // Rotate about the inner joint and stretch only along the rod. This is
        // R + (stretch - 1) * targetAxis * restAxisᵀ, shared by all its pieces.
        transform.makeRotationFromQuaternion(rotation);
        for (let column = 0; column < 3; column++) {
          const scale = (stretch - 1) * restAxis.getComponent(column);
          transform.elements[column * 4] += targetAxis.x * scale;
          transform.elements[column * 4 + 1] += targetAxis.y * scale;
          transform.elements[column * 4 + 2] += targetAxis.z * scale;
        }
        translation.copy(inner).applyMatrix4(transform).negate().add(inner);
        transform.setPosition(translation);
        for (const { part, rest } of components) {
          part.matrix.multiplyMatrices(rest, transform);
          part.matrixWorldNeedsUpdate = true;
        }
        return;
      }
      for (const { geometry: partGeometry, positions, attr } of components) {
        for (let i = 0; i < attr.count; i++) {
          point.fromArray(positions, i * 3).sub(inner);
          const along = point.dot(restAxis);
          perpendicular.copy(point).addScaledVector(restAxis, -along).applyQuaternion(rotation);
          point.copy(inner).add(perpendicular).addScaledVector(targetAxis, along * stretch);
          attr.setXYZ(i, point.x, point.y, point.z);
        }
        attr.needsUpdate = true;
        partGeometry.computeVertexNormals();
        partGeometry.computeBoundingBox();
        partGeometry.computeBoundingSphere();
      }
    };
  });
  return () => rods.forEach((update) => update());
}

// Our livery replaces Red Bull's: the paint is refilled in the car's colour, the decals are
// cleared, the sponsor names are projected onto both, and the race-number mesh is hidden.
export const SPONSORS = ['CursorRacing', 'notparthyt', 'CR', 'C1'];
export const GITHUB = 'github.com/notparthyt/F1';
// Label slots in model space (nose +z, left +x, up +y): centre c, facing n, w x h metres.
// Text reads along b (default: left to right seen from outside, tops up, or forward on
// upward faces) and is projected along n onto the texels within `depth` that face n.
// role: the index into the car's rotated sponsor list, 'github' or 'number'.
const v = (x, y, z) => new THREE.Vector3(x, y, z).normalize();
const mirror = s => ({ ...s, c: [-s.c[0], s.c[1], s.c[2]], n: new THREE.Vector3(-s.n.x, s.n.y, s.n.z) });
const sides = s => [s, mirror(s)];
export const LIVERY_SLOTS = [
  ...sides({ role: 'stripe', c: [0.58, 0.32, -0.5], n: v(1, 0, -0.3), w: 0.78, h: 0.055 }),
  ...sides({ role: 'sidepod', c: [0.575, 0.41, -0.35], n: v(1, 0, -0.3), w: 1.0, h: 0.2 }), // sidepod
  ...sides({ role: 'japan', c: [0.575, 0.41, -0.35], n: v(1, 0, -0.3), w: 1.0, h: 0.2 }), // Japan GP dragon mark on the proven sidepod paint area
  // Engine cover spine, either side of the fin, tops toward the fin: read from the car's side,
  // that runs rearward on the left and forward on the right.
  { role: 0, c: [0.062, 0.86, -0.95], n: v(0, 1, 0), b: v(0, 0, -1), w: 0.64, h: 0.09 },
  { role: 0, c: [-0.062, 0.86, -0.95], n: v(0, 1, 0), b: v(0, 0, 1), w: 0.64, h: 0.09 },
  { role: 1, on: 'decals', c: [0, 0.845, -2.167], n: v(0, 0.94, 0.33), w: 0.9, h: 0.05 }, // rear wing
  ...sides({ role: 2, c: [0.62, 0.3, 2.42], n: v(1, 0, 0), w: 0.4, h: 0.16 }), // front wing endplates (the right one's decal area is cut short)
  ...sides({ role: 3, on: 'decals', c: [0.39, 0.16, 2.61], n: v(0, 1, 0), w: 0.55, h: 0.14 }), // front wing
  ...sides({ role: 3, c: [0.57, 0.8, -2.1], n: v(1, 0, 0), w: 0.4, h: 0.2 }), // rear wing endplates
  { role: 'number', c: [0, 0.425, 2.38], n: v(0, 0.93, 0.36), b: v(1, 0, 0), w: 0.26, h: 0.24 }, // nose tip, upright seen from the front
  ...sides({ role: 'github', c: [0.54, 0.555, -0.35], n: v(1, 0.35, -0.3), w: 0.9, h: 0.07 }), // above the title
];
// The halo's front cross bar, facing the driver: one label in the middle and the same one on
// either side. Its UVs are mirrored and ~1 cm per texel, too coarse for text, so these are
// decal meshes (the bar's own triangles lifted 2 mm) with their own texture. The bar curves
// every way, so the labels are laid out as the driver sees it, flat in the cockpit camera's
// image plane (x right, y up, as tangents of the view angle): there the middle of the bar's
// visible band is level (y ~0.32) all the way across; the labels sit above it so they
// don't look like they bend off the bar's lower edge as it curves away.
const HALO_EYE = new THREE.Vector3(0, 0.77, 0.167), HALO_PITCH = 4 * Math.PI / 180; // cockpit camera, model space
export const HALO_SLOTS = [
  { role: 0, x: 0, y: 0.347, w: 0.5, h: 0.075 },
  { role: 1, x: -0.62, y: 0.347, w: 0.34, h: 0.07 },
  { role: 1, x: 0.62, y: 0.347, w: 0.34, h: 0.07 },
];
const HALO = new WeakMap(); // template -> one decal geometry per HALO_SLOTS entry

// The paint triangles of the bar facing the eye under each slot, lifted off the surface,
// with UVs across the slot's label (0..1; the label canvas is transparent outside).
export function haloGeometries(template, slots = HALO_SLOTS) {
  const meshes = [];
  template.traverse(o => { if (o.isMesh && o.material.name.startsWith(LAYERS.paint)) meshes.push(o); });
  if (!meshes.length) throw new Error('Could not find paint meshes for halo livery');
  const F = new THREE.Vector3(0, -Math.sin(HALO_PITCH), Math.cos(HALO_PITCH)), U = new THREE.Vector3(0, Math.cos(HALO_PITCH), Math.sin(HALO_PITCH));
  const p = new THREE.Vector3(), d = new THREE.Vector3(), nrm = new THREE.Vector3();
  return slots.map(s => {
    const pos = [], uv = [];
    for (const mesh of meshes) {
      const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry, P = g.attributes.position, N = g.attributes.normal;
      for (let i = 0; i < P.count; i += 3) {
        nrm.set(0, 0, 0); const st = [];
        for (let k = 0; k < 3; k++) {
          p.fromBufferAttribute(P, i + k); nrm.add(d.fromBufferAttribute(N, i + k));
          d.subVectors(p, HALO_EYE);
          if (p.y < 0.75 || p.z < 0.3 || p.z > 0.75 || d.dot(F) <= 0) break;
          st.push([(-d.x / d.dot(F) - s.x) / s.w + 0.5, (d.dot(U) / d.dot(F) - s.y) / s.h + 0.5]);
        }
        if (st.length < 3 || nrm.dot(d) >= 0 || !st.some(([u, v]) => u > 0 && u < 1 && v > 0 && v < 1)) continue;
        for (let k = 0; k < 3; k++) {
          p.fromBufferAttribute(P, i + k).addScaledVector(nrm.fromBufferAttribute(N, i + k), 0.002); pos.push(p.x, p.y, p.z);
          uv.push(...st[k]);
        }
      }
    }
    if (!pos.length) return null;
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    out.computeVertexNormals();
    return out;
  });
}
const PAINT_SIZE = 1024;
const TEXELS = new WeakMap(); // template -> liveryTexels, worked out once
const TEAM_LIVERY_MAPS = new WeakMap(); // template -> cached team paint/decal maps

// The texels under each slot, from rasterising the UVs (they wrap) of its layer's mesh,
// slot.on: the paint (default) or the decals, which only exist where Red Bull's logos were.
// Per slot { idx, s, t } (texel index, local metres along b and up). Texels the UV layout
// shares between two places (mirrored panels) are left out, or a label would show twice.
export const LAYERS = { paint: 'redbull_paint', decals: 'redbull_decals' };
export function liveryTexels(template, slots = LIVERY_SLOTS, size = PAINT_SIZE) {
  const out = [];
  for (const [layer, material] of Object.entries(LAYERS)) {
    const keys = slots.flatMap((s, k) => (s.on ?? 'paint') === layer ? [k] : []);
    const meshes = [];
    template.traverse(o => { if (o.isMesh && o.material.name.startsWith(material)) meshes.push(o); });
    const parts = meshes.map(mesh => rasterSlots(mesh, keys.map(k => slots[k]), size));
    keys.forEach((key, j) => {
      const hits = parts.map(part => part[j]).filter(Boolean);
      const count = hits.reduce((sum, hit) => sum + hit.idx.length, 0);
      const idx = new Int32Array(count), s = new Float32Array(count), t = new Float32Array(count);
      let offset = 0;
      for (const hit of hits) {
        idx.set(hit.idx, offset); s.set(hit.s, offset); t.set(hit.t, offset);
        offset += hit.idx.length;
      }
      out[key] = {
        idx, s, t,
      };
    });
  }
  return out;
}

// A slot's frame: centre c, facing n, reading direction b, up u, half sizes w and h.
function frameOf(s) {
  const n = s.n, b = (s.b ?? new THREE.Vector3(0, Math.abs(n.y) > 0.7 ? 0 : 1, Math.abs(n.y) > 0.7 ? 1 : 0).cross(n)).clone().normalize();
  return { c: new THREE.Vector3(...s.c), n, b, u: n.clone().cross(b), w: s.w / 2, h: s.h / 2, depth: s.depth ?? 0.12 };
}

function rasterSlots(mesh, slots, size) {
  const frames = slots.map(frameOf);
  const first = new Float32Array(size * size * 3), seen = new Uint8Array(size * size), shared = new Uint8Array(size * size);
  const hits = frames.map(() => []);
  const g = mesh.geometry, P = g.attributes.position, N = g.attributes.normal, UV = g.attributes.uv, I = g.index;
  const p = new THREE.Vector3(), nrm = new THREE.Vector3(), d = new THREE.Vector3(), vi = [0, 0, 0], ux = [0, 0, 0], uy = [0, 0, 0];
  for (let i = 0; i < (I ? I.count : P.count); i += 3) {
    for (let k = 0; k < 3; k++) { vi[k] = I ? I.getX(i + k) : i + k; ux[k] = UV.getX(vi[k]) * size; uy[k] = UV.getY(vi[k]) * size; }
    const det = (uy[1] - uy[2]) * (ux[0] - ux[2]) + (ux[2] - ux[1]) * (uy[0] - uy[2]);
    if (!det) continue;
    for (let y = Math.floor(Math.min(...uy)); y < Math.ceil(Math.max(...uy)); y++)
      for (let x = Math.floor(Math.min(...ux)); x < Math.ceil(Math.max(...ux)); x++) {
        const a = ((uy[1] - uy[2]) * (x + 0.5 - ux[2]) + (ux[2] - ux[1]) * (y + 0.5 - uy[2])) / det;
        const bb = ((uy[2] - uy[0]) * (x + 0.5 - ux[2]) + (ux[0] - ux[2]) * (y + 0.5 - uy[2])) / det, cc = 1 - a - bb;
        if (a < 0 || bb < 0 || cc < 0) continue;
        p.set(0, 0, 0); nrm.set(0, 0, 0);
        [a, bb, cc].forEach((w, k) => { p.x += w * P.getX(vi[k]); p.y += w * P.getY(vi[k]); p.z += w * P.getZ(vi[k]);
          nrm.x += w * N.getX(vi[k]); nrm.y += w * N.getY(vi[k]); nrm.z += w * N.getZ(vi[k]); });
        const t = ((y % size) + size) % size * size + ((x % size) + size) % size;
        if (!seen[t]) { seen[t] = 1; p.toArray(first, t * 3); }
        else if (Math.hypot(p.x - first[t * 3], p.y - first[t * 3 + 1], p.z - first[t * 3 + 2]) > 0.05) { shared[t] = 1; continue; }
        nrm.normalize();
        frames.forEach((f, k) => {
          d.subVectors(p, f.c);
          const s = d.dot(f.b), up = d.dot(f.u);
          if (Math.abs(s) < f.w && Math.abs(up) < f.h && Math.abs(d.dot(f.n)) < f.depth && nrm.dot(f.n) > 0.5) hits[k].push(t, s, up);
        });
      }
  }
  return hits.map(h => {
    const keep = []; for (let k = 0; k < h.length; k += 3) if (!shared[h[k]]) keep.push(k);
    return { idx: Int32Array.from(keep, k => h[k]), s: Float32Array.from(keep, k => h[k + 1]), t: Float32Array.from(keep, k => h[k + 2]) };
  });
}

const css = c => `#${new THREE.Color(c).getHexString()}`;
// Light text on dark paint and dark on light.
const inkFor = paint => { const c = new THREE.Color(paint); return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b > 0.45 ? 0x111418 : 0xf4f4f4; };

// A slot's label drawn at PX pixels per metre, on a transparent canvas.
function drawLabel(slot, text, color, PX) {
  const lw = Math.ceil(slot.w * PX), lh = Math.ceil(slot.h * PX), label = document.createElement('canvas');
  label.width = lw; label.height = lh;
  const l = label.getContext('2d'), font = px => `${slot.role === 'github' ? 600 : 800} ${px}px "Helvetica Neue", Arial, sans-serif`;
  let px = lh * 0.8; l.font = font(px);
  px = Math.min(px, px * lw * 0.94 / l.measureText(text).width); l.font = font(px);
  l.fillStyle = css(color);
  l.textAlign = 'center'; l.textBaseline = 'middle'; l.fillText(text, lw / 2, lh / 2);
  return label;
}

function drawJapanDragon(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const scale = height / 180;
  ctx.scale(scale, scale);
  const w = width / scale;
  const red = '#d81722';
  const ink = '#101319';
  const ivory = '#f4f1e8';

  // Sun disc and fine rays echo the white, black and crimson RB21 Japan bodywork.
  ctx.save();
  ctx.translate(92, 90);
  ctx.strokeStyle = red;
  ctx.lineWidth = 2.2;
  for (let ray = 0; ray < 12; ray++) {
    const a = ray * Math.PI / 6;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 42, Math.sin(a) * 42);
    ctx.lineTo(Math.cos(a) * 68, Math.sin(a) * 68);
    ctx.stroke();
  }
  ctx.fillStyle = red;
  ctx.beginPath();
  ctx.arc(0, 0, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // One continuous brush stroke forms a dragon neck, with a sharp head and scale marks.
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 15;
  ctx.beginPath();
  ctx.moveTo(142, 132);
  ctx.bezierCurveTo(238, 168, 257, 28, 352, 54);
  ctx.bezierCurveTo(433, 77, 453, 151, 540, 113);
  ctx.bezierCurveTo(610, 82, 662, 31, 742, 57);
  ctx.stroke();
  ctx.strokeStyle = red;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(142, 132);
  ctx.bezierCurveTo(238, 168, 257, 28, 352, 54);
  ctx.bezierCurveTo(433, 77, 453, 151, 540, 113);
  ctx.bezierCurveTo(610, 82, 662, 31, 742, 57);
  ctx.stroke();

  ctx.fillStyle = red;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(684, 42);
  ctx.lineTo(736, 26);
  ctx.lineTo(764, 40);
  ctx.lineTo(816, 36);
  ctx.lineTo(790, 58);
  ctx.lineTo(827, 75);
  ctx.lineTo(774, 71);
  ctx.lineTo(746, 93);
  ctx.lineTo(736, 72);
  ctx.lineTo(700, 72);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = ivory;
  ctx.beginPath();
  ctx.arc(775, 50, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(776, 50, 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = ivory;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(777, 69);
  ctx.lineTo(795, 66);
  ctx.stroke();
  for (let i = 0; i < 7; i++) {
    const x = 361 + i * 48;
    const y = 60 + Math.sin(i * 0.8) * 24;
    ctx.beginPath();
    ctx.moveTo(x - 8, y - 6);
    ctx.lineTo(x + 8, y);
    ctx.lineTo(x - 8, y + 6);
    ctx.stroke();
  }

  // Feathered tail strokes tie the mark into the black lower sidepod.
  ctx.strokeStyle = red;
  ctx.lineWidth = 4;
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.moveTo(145, 124 + i * 4);
    ctx.quadraticCurveTo(205, 112 + i * 5, 260, 115 + i * 8);
    ctx.stroke();
  }
  if (w < 820) ctx.clearRect(width * 0.88, 0, width * 0.12, height);
  return canvas;
}

// One car's paint and decal textures (browser only): the paint refilled in the car's colour,
// the decals cleared, and each slot's label baked into its layer.
export function liveryTextures(texels, { paint, accent, secondary = accent, teamLabel, index = 0, japan = false }, slots = LIVERY_SLOTS, size = PAINT_SIZE) {
  const names = teamLabel
    ? [teamLabel.toUpperCase(), 'RACING', '2026', teamLabel.toUpperCase()]
    : SPONSORS.map((_, k) => SPONSORS[(k + index) % SPONSORS.length]);
  const PX = 800; // label pixels per metre
  const layers = Object.fromEntries(Object.keys(LAYERS).map(layer => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (layer === 'paint') { ctx.fillStyle = css(paint); ctx.fillRect(0, 0, size, size); }
    return [layer, { canvas, ctx, image: ctx.getImageData(0, 0, size, size) }];
  }));
  slots.forEach((slot, k) => {
    if (slot.role === 'japan' && !japan) return;
    if (slot.role === 'sidepod' && japan) return;
    const layer = slot.on ?? 'paint', out = layers[layer].image.data;
    const text = slot.role === 'github' ? GITHUB : slot.role === 'number' ? String(index + 1) : names[slot.role === 'sidepod' ? 0 : slot.role];
    // Decals sit on dark carbon: light text there.
    let label;
    if (slot.role === 'stripe') {
      label = document.createElement('canvas');
      label.width = Math.ceil(slot.w * PX);
      label.height = Math.ceil(slot.h * PX);
      const stripe = label.getContext('2d');
      stripe.fillStyle = css(secondary);
      stripe.fillRect(0, 0, label.width, label.height);
    } else if (slot.role === 'japan' && japan) {
      label = drawJapanDragon(Math.ceil(slot.w * PX), Math.ceil(slot.h * PX));
    } else {
      label = drawLabel(slot, text, slot.role === 0 || slot.role === 'number' ? accent : layer === 'paint' ? inkFor(paint) : 0xf4f4f4, PX);
    }
    const lw = label.width, lh = label.height, l = label.getContext('2d');
    const src = l.getImageData(0, 0, lw, lh).data, { idx, s, t } = texels[k];
    for (let i = 0; i < idx.length; i++) {
      const x = Math.min(lw - 1, Math.floor((s[i] / slot.w + 0.5) * lw)), y = Math.min(lh - 1, Math.floor((0.5 - t[i] / slot.h) * lh));
      const q = (y * lw + x) * 4, a = src[q + 3] / 255, o = idx[i] * 4, da = out[o + 3] / 255, oa = a + da * (1 - a);
      if (!oa) continue;
      for (let c = 0; c < 3; c++) out[o + c] = (src[q + c] * a + out[o + c] * da * (1 - a)) / oa;
      out[o + 3] = oa * 255;
    }
  });
  return Object.fromEntries(Object.entries(layers).map(([layer, { canvas, ctx, image }]) => {
    ctx.putImageData(image, 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    Object.assign(texture, { colorSpace: THREE.SRGBColorSpace, flipY: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 16 });
    return [layer, texture];
  }));
}

export function createRB22LiveryMaps(template, options) {
  if (!TEXELS.has(template)) TEXELS.set(template, liveryTexels(template));
  let cache = TEAM_LIVERY_MAPS.get(template);
  if (!cache) TEAM_LIVERY_MAPS.set(template, cache = new Map());
  const key = `${options.paint}|${options.accent}|${options.secondary ?? options.accent}|${options.teamLabel ?? ''}|${options.index ?? 0}|${options.japan ? 1 : 0}`;
  if (!cache.has(key)) {
    cache.set(key, {
      ...liveryTextures(TEXELS.get(template), options),
      accent: options.accent,
    });
  }
  return cache.get(key);
}

// The steering wheel's decal texture without its two ORACLE logos (the wide one across the top
// of the wheel and the small upright one), as [x0, y0, x1, y1] fractions of the image.
const WHEEL_LOGOS = [[250 / 1024, 934 / 1024, 770 / 1024, 1008 / 1024], [976 / 1024, 704 / 1024, 1010 / 1024, 890 / 1024]];
const WHEEL_DECALS = new WeakMap(); // source texture -> cleaned copy, shared by every car
function wheelDecals(map) {
  if (!map?.image) return map;
  if (!WHEEL_DECALS.has(map)) {
    const { width: w, height: h } = map.image, canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d'); ctx.drawImage(map.image, 0, 0);
    for (const [x0, y0, x1, y1] of WHEEL_LOGOS) ctx.clearRect(x0 * w, y0 * h, (x1 - x0) * w, (y1 - y0) * h);
    const texture = new THREE.CanvasTexture(canvas);
    for (const k of ['colorSpace', 'flipY', 'wrapS', 'wrapT', 'anisotropy', 'channel']) texture[k] = map[k];
    WHEEL_DECALS.set(map, texture);
  }
  return WHEEL_DECALS.get(map);
}

// livery: { paint, accent, helmet } hex colours and index (the car's place in the sponsor
// rotation and its race number, index + 1). Without a DOM (node) the paint stays as modelled.
export function buildRB22Car(template, config, {
  matrixLinks = false,
  paint = 0x0e1626, accent = 0x39e0ae, helmet = 0x1e2a6e, index = 0, suitIndex = 0, originalLivery = false,
} = {}) {
  const physical = o => new THREE.MeshPhysicalMaterial(o);
  const car = new THREE.Group(); car.name = 'f1-car';
  const root = template.clone(true);
  template.traverse(source => {
    if (!source.isSkinnedMesh) return;
    const target = root.getObjectByName(source.name);
    if (!target?.isSkinnedMesh) return;
    const bones = source.skeleton.bones.map(bone => root.getObjectByName(bone.name));
    if (bones.some(bone => !bone)) throw new Error(`Could not clone driver skeleton for ${source.name}`);
    target.bind(new THREE.Skeleton(bones, source.skeleton.boneInverses.map(matrix => matrix.clone())), source.bindMatrix.clone());
  });
  // Nose +z, left +x -> nose +x, left -z; then put the front axle on the physics front axle.
  root.rotation.y = Math.PI / 2; car.add(root);
  const mirrorCopies = new Map();
  const mirrorGlass = material => {
    if (!material?.isMeshStandardMaterial) return material;
    let copy = mirrorCopies.get(material);
    if (!copy) {
      copy = material.clone();
      copy.color.setRGB(0.78, 0.8, 0.83);
      copy.metalness = 1;
      copy.roughness = 0.04;
      copy.metalnessMap = null;
      copy.roughnessMap = null;
      mirrorCopies.set(material, copy);
    }
    return copy;
  };
  root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  root.traverse(o => {
    if (!o.isMesh || !o.userData.mirror) return;
    o.material = Array.isArray(o.material) ? o.material.map(mirrorGlass) : mirrorGlass(o.material);
  });
  const shiftLedMaterials = createSteeringShiftLedBar(root);
  const originalAppearance = new Map();
  root.traverse(o => {
    if (o.isMesh) originalAppearance.set(o, { material: o.material, visible: o.visible });
  });
  const haloLabels = [];
  if (typeof document !== 'undefined' && !originalLivery) {
    if (!TEXELS.has(template)) TEXELS.set(template, liveryTexels(template));
    const maps = liveryTextures(TEXELS.get(template), { paint, accent, index }), materials = new Map();
    const repaint = (o, set) => { if (!materials.has(o.material)) materials.set(o.material, Object.assign(o.material.clone(), set)); o.material = materials.get(o.material); };
    root.traverse(o => {
      if (!o.isMesh) return;
      const name = o.material.name;
      // The model's clearcoat is a perfect mirror (roughness 0): on sharp creases it pins the
      // sun into tiny white specks. A little roughness spreads them into a soft sheen.
      if (name.startsWith(LAYERS.paint)) repaint(o, { map: maps.paint, clearcoatRoughness: 0.18 });
      else if (name.startsWith(LAYERS.decals)) repaint(o, { map: maps.decals });
      else if (name.startsWith('redbull_color')) repaint(o, { color: new THREE.Color(accent) });
      else if (name.startsWith('redbull_number')) o.visible = false;
      else if (name.startsWith('sw_decals')) repaint(o, { map: wheelDecals(o.material.map) });
    });
    if (!HALO.has(template)) HALO.set(template, haloGeometries(template));
    const names = SPONSORS.map((_, k) => SPONSORS[(k + index) % SPONSORS.length]);
    HALO.get(template).forEach((geometry, k) => {
      if (!geometry) return;
      const slot = HALO_SLOTS[k], map = new THREE.CanvasTexture(drawLabel(slot, names[slot.role], slot.role === 0 ? accent : inkFor(paint), 2400));
      Object.assign(map, { colorSpace: THREE.SRGBColorSpace, anisotropy: 16 });
      const decal = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -4 }));
      decal.name = 'halo-label'; root.add(decal);
      haloLabels.push({ decal, map, slot, defaultText: names[slot.role], color: slot.role === 0 ? accent : inkFor(paint) });
    });
  }
  const setDriverName = name => {
    for (const label of haloLabels) {
      label.map.dispose();
      label.map = new THREE.CanvasTexture(drawLabel(label.slot, label.slot.role === 1 && name ? name : label.defaultText, label.color, 2400));
      Object.assign(label.map, { colorSpace: THREE.SRGBColorSpace, anisotropy: 16 });
      label.decal.material.map = label.map;
      label.decal.material.needsUpdate = true;
    }
  };
  const setDriverSuit = styleIndex => {
    if (!Number.isInteger(styleIndex) || !DRIVER_SUIT_STYLES[styleIndex]) throw new RangeError('Driver suit style must be an index from 0 to 8');
    root.traverse(o => {
      if (!o.isMesh || !/M_Clothes/i.test(o.material?.name ?? '')) return;
      const base = originalAppearance.get(o)?.material ?? o.material;
      const material = base.clone();
      material.map = createDriverSuitTexture(base.map, styleIndex);
      material.needsUpdate = true;
      o.material = material;
    });
    return DRIVER_SUIT_STYLES[styleIndex].name;
  };
  if (!originalLivery) setDriverSuit(suitIndex);
  const box = o => { car.updateMatrixWorld(true); return new THREE.Box3().setFromObject(o); };
  const F = config.wheelbase * (1 - config.frontWeight);
  root.position.x = F - box(root.getObjectByName(CORNERS[0])).getCenter(new THREE.Vector3()).x;

  // Wheels: the whole corner (tyre, rim, disc) spins about its hub, on the wheel's own
  // axle: the front wheels are modelled with camber, and spun about the car's lateral
  // axis instead they wobble.
  const tireMarkings = [];
  const treadGeometries = new Map();
  const treadMaterial = new THREE.MeshStandardMaterial({
    color: 0x080a0c, roughness: 1, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  const wheels = CORNERS.map((name, i) => {
    const node = root.getObjectByName(name), hub = box(node).getCenter(new THREE.Vector3());
    const bounds = box(node).getSize(new THREE.Vector3());
    const tireMaterials = [];
    node.traverse(o => {
      if (!o.isMesh) return;
      const current = Array.isArray(o.material) ? o.material : [o.material];
      const updated = current.map(material => {
        if (!material?.isMeshStandardMaterial || !material.name.startsWith('sidewall')) return material;
        const copy = material.clone();
        tireMaterials.push({ material: copy, metalness: copy.metalness, roughness: copy.roughness });
        return copy;
      });
      o.material = Array.isArray(o.material) ? updated : updated[0];
    });
    const pivot = new THREE.Group(); pivot.position.copy(hub); car.add(pivot);
    const axle = new THREE.Group(); axle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axleOf(node)); pivot.add(axle);
    const spin = new THREE.Group(); axle.add(spin); car.updateMatrixWorld(true);
    spin.attach(node);
    const radius = Math.max(bounds.x, bounds.y) * 0.48;
    const width = Math.max(0.12, bounds.z);
    const sidewallMaterial = new THREE.MeshStandardMaterial({ color: 0xff3b30, roughness: 0.75 });
    const sidewalls = [-1, 1].map(face => {
      const sidewall = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.8, 0.01, 5, 48), sidewallMaterial);
      sidewall.name = `tire-outline-${i}`;
      sidewall.position.z = face * width * 0.48;
      spin.add(sidewall);
      return sidewall;
    });
    const treadRadius = Math.max(bounds.x, bounds.y) * 0.5 - 0.0035;
    const treadHalfWidth = width * 0.36;
    const treadKey = `${treadRadius}:${treadHalfWidth}`;
    if (!treadGeometries.has(treadKey))
      treadGeometries.set(treadKey, createTreadGrooveGeometry(treadRadius, treadHalfWidth));
    const tread = new THREE.Mesh(treadGeometries.get(treadKey), treadMaterial);
    tread.name = `tire-tread-${i}`;
    spin.add(tread);
    tireMarkings.push({ sidewalls, tread });
    return { pivot, spin, front: i < 2, tireMaterials };
  });

  for (const [name, i] of [['Wheel_Holder_Cup_L', 0], ['Wheel_Holder_Cup_R', 1]]) {
    const holder = root.getObjectByName(name);
    if (holder) { car.updateMatrixWorld(true); wheels[i].pivot.attach(holder); }
  }
  root.updateMatrix();
  const updateSuspension = createFrontSuspensionLinks(root, car, wheels, matrixLinks);
  const drsFlap = root.getObjectByName('RearWing_flap') ?? new THREE.Group();
  const frontWingFlap = root.getObjectByName('FrontWings-Flap');
  const frontWingFlap2 = root.getObjectByName('FrontWings-Flap2');
  if (!drsFlap.parent) car.add(drsFlap);
  if (frontWingFlap) frontWingFlap.userData.closedRotation = frontWingFlap.rotation.x;
  if (frontWingFlap2) frontWingFlap2.userData.closedRotation = frontWingFlap2.rotation.x;
  drsFlap.userData.closedRotation = drsFlap.rotation.x;
  drsFlap.userData.openingDirection = -1;
  drsFlap.userData.openAngle = REAR_FLAP_OPEN_ANGLE * Math.PI / 180;
  const rearFlapBasePivot = drsFlap.userData.pivotBase
    ? new THREE.Vector3().fromArray(drsFlap.userData.pivotBase)
    : drsFlap.position.clone();
  const rearFlapBaseChildren = drsFlap.children.map(child => child.position.clone());
  drsFlap.userData.pivotOffset = [...REAR_FLAP_PIVOT_OFFSET];
  drsFlap.userData.angleDegrees = REAR_FLAP_OPEN_ANGLE;
  const setRearFlap = ({ pivotOffset = REAR_FLAP_PIVOT_OFFSET, angle = REAR_FLAP_OPEN_ANGLE } = {}) => {
    if (!Array.isArray(pivotOffset) || pivotOffset.length !== 3 || !pivotOffset.every(Number.isFinite))
      throw new TypeError('Rear flap pivotOffset must be an array of three finite numbers');
    if (!Number.isFinite(angle) || angle < -360 || angle > 360)
      throw new RangeError('Rear flap angle must be between -360 and 360 degrees');
    const pivot = rearFlapBasePivot.clone().add(new THREE.Vector3(...pivotOffset));
    drsFlap.children.forEach((child, i) => child.position.copy(rearFlapBaseChildren[i]).add(rearFlapBasePivot).sub(pivot));
    drsFlap.position.copy(pivot);
    drsFlap.userData.openAngle = angle * Math.PI / 180;
    drsFlap.userData.pivotOffset = [...pivotOffset];
    drsFlap.userData.angleDegrees = angle;
    return { pivotOffset: [...pivotOffset], angle };
  };
  setRearFlap();
  const rearLights = root.getObjectByName('Lights');
  const yellowLights = root.getObjectByName('Yellow_Lights');
  if (yellowLights) yellowLights.visible = false;
  const cloneLightMaterials = group => group?.traverse(o => {
    if (!o.isMesh) return;
    o.material = Array.isArray(o.material) ? o.material.map(material => material.clone()) : o.material.clone();
    const appearance = originalAppearance.get(o);
    if (appearance) originalAppearance.set(o, { ...appearance, material: o.material });
  });
  const setEmissive = (group, color, intensity, offColor = 0x501015) => group?.traverse(o => {
    if (!o.isMesh) return;
    const materials = Array.isArray(o.material) ? o.material : [o.material];
    for (const material of materials) {
      if (!('emissive' in material)) continue;
      material.color.setHex(intensity > 0 ? color : offColor);
      material.emissive.setHex(color);
      material.emissiveIntensity = intensity;
    }
  });
  cloneLightMaterials(rearLights);
  cloneLightMaterials(yellowLights);
  const rearAxleX = (wheels[2].pivot.position.x + wheels[3].pivot.position.x) / 2;
  const rearLampParts = splitRearSignalLights(rearLights, car, rearAxleX);
  const rearStatusLights = rearLampParts?.status;
  const rearLedLights = rearLampParts?.leds;
  setEmissive(rearLights, 0xff1414, 0);
  setEmissive(yellowLights, 0xffb400, 0, 0x332008);
  const updateSignalLights = ({ throttle = 0, brake = 0, mgukPowerKw = 0, rainIntensity = 0, skyLight = 0, yellowWarning = false, time = 0 } = {}) => {
    const blinkOn = Math.sin(time * Math.PI * 4) >= 0;
    const rainActive = rainIntensity > 0.05;
    const nightOrRain = skyLight < 0.25 || rainActive;
    const braking = brake > 0.05;
    const deploying = throttle > 0.05 && mgukPowerKw > 0.5;
    const rearRedOn = rainActive ? blinkOn : braking;
    const statusOn = deploying && (!nightOrRain || blinkOn);
    const statusIntensity = THREE.MathUtils.lerp(3.2, 12, 1 - THREE.MathUtils.clamp(skyLight, 0, 1));
    if (rearStatusLights) {
      setEmissive(rearStatusLights, rearRedOn ? 0xff1414 : 0xb000ff, rearRedOn ? 12 : statusOn ? statusIntensity : 0);
      setEmissive(rearLedLights, 0xff1414, rearRedOn ? 12 : 0);
    } else {
      setEmissive(rearLights, rainActive || braking ? 0xff1414 : 0xb000ff, rearRedOn || statusOn ? (statusOn && !rainActive && !braking ? statusIntensity : 12) : 0);
    }
    if (yellowLights) yellowLights.visible = yellowWarning && blinkOn;
    setEmissive(yellowLights, 0xffb400, yellowWarning && blinkOn ? 3.5 : 0, 0x332008);
  };
  updateSignalLights();

  // Steering wheel turns about its column (steeringWheel.rotation.x).
  const steer = root.getObjectByName('steering'), sc = box(steer).getCenter(new THREE.Vector3());
  const steeringWheel = new THREE.Group(); steeringWheel.name = 'steering-wheel';
  steeringWheel.position.copy(sc); car.add(steeringWheel); car.updateMatrixWorld(true);
  steeringWheel.attach(steer);

  const rig = root.getObjectByName('driver-rig');
  const driver = rig ? [rig] : [];
  const setDriverVisible = visible => driver.forEach(part => { part.visible = visible; });
  const skeleton = rig && (() => { let found; rig.traverse(o => { if (!found && o.isSkinnedMesh) found = o.skeleton; }); return found; })();
  const driverNeck = skeleton?.bones[6] ?? null;
  const driverHead = skeleton?.bones[7] ?? null;
  const elbowBones = [skeleton?.bones[10] ?? null, skeleton?.bones[34] ?? null];
  const handBones = [skeleton?.bones[11] ?? null, skeleton?.bones[35] ?? null];
  const fingerChains = {
    shiftDown: [16, 17, 18, 19].map(index => skeleton?.bones[index]).filter(Boolean),
    shiftUp: [40, 41, 42, 43].map(index => skeleton?.bones[index]).filter(Boolean),
    x: [12, 13, 14, 15].map(index => skeleton?.bones[index]).filter(Boolean),
    b: [36, 37, 38, 39].map(index => skeleton?.bones[index]).filter(Boolean),
  };
  const fingerRest = new Map(
    Object.values(fingerChains).flat().map(bone => [bone, bone.quaternion.clone()])
  );
  const fingerAxis = new THREE.Vector3(1, 0, 0);
  const fingerRotation = new THREE.Quaternion();
  let driverGesture = null;
  let driverGestureTime = 0;
  const triggerDriverGesture = gesture => {
    driverGesture = gesture;
    driverGestureTime = 0;
  };
  const updateDriverGesture = dt => {
    if (!driverGesture) {
      driverGestureTime = 0;
      for (const chain of Object.values(fingerChains)) {
        chain.forEach(bone => bone.quaternion.copy(fingerRest.get(bone)));
      }
      return;
    }
    driverGestureTime += Math.max(0, dt);
    const duration = driverGesture === 'shiftUp' || driverGesture === 'shiftDown' ? 0.28 : 0.34;
    const phase = THREE.MathUtils.clamp(driverGestureTime / duration, 0, 1);
    if (phase >= 1) {
      for (const chain of Object.values(fingerChains)) {
        chain.forEach(bone => bone.quaternion.copy(fingerRest.get(bone)));
      }
      driverGesture = null;
      return;
    }
    const curl = Math.sin(Math.PI * phase) * 0.68;
    for (const [action, chain] of Object.entries(fingerChains)) {
      const active = action === driverGesture;
      chain.forEach((bone, index) => {
        bone.quaternion.copy(fingerRest.get(bone));
        if (active) {
          fingerRotation.setFromAxisAngle(fingerAxis, curl * (0.55 + index * 0.12));
          bone.quaternion.multiply(fingerRotation);
        }
      });
    }
  };
  const driverElbows = elbowBones.filter(Boolean), driverHands = handBones.filter(Boolean);
  const arms = elbowBones.flatMap((fore, i) => {
    const hand = handBones[i], upper = fore?.parent;
    return upper && hand ? [{ upper, fore, hand, handIndex: i }] : [];
  });
  car.updateMatrixWorld(true);
  const wheelRotation = steeringWheel.getWorldQuaternion(new THREE.Quaternion()).invert();
  for (const arm of arms) {
    arm.rest = {
      upper: arm.upper.quaternion.clone(),
      fore: arm.fore.quaternion.clone(),
      hand: arm.hand.quaternion.clone(),
      handPosition: arm.hand.position.clone(),
    };
    const shoulder = arm.upper.getWorldPosition(new THREE.Vector3());
    const elbow = arm.fore.getWorldPosition(new THREE.Vector3());
    const hand = arm.hand.getWorldPosition(new THREE.Vector3());
    arm.upperLength = shoulder.distanceTo(elbow);
    arm.foreLength = elbow.distanceTo(hand);
    arm.grip = steeringWheel.worldToLocal(hand.clone());
    arm.handRotation = wheelRotation.clone().multiply(arm.hand.getWorldQuaternion(new THREE.Quaternion()));
    arm.pole = root.worldToLocal(elbow.clone());
  }
  const shoulder = new THREE.Vector3(), target = new THREE.Vector3(), reachableTarget = new THREE.Vector3();
  const wristTarget = new THREE.Vector3(), direction = new THREE.Vector3();
  const pole = new THREE.Vector3(), elbowTarget = new THREE.Vector3(), endpoint = new THREE.Vector3();
  const origin = new THREE.Vector3(), from = new THREE.Vector3(), to = new THREE.Vector3();
  const rotation = new THREE.Quaternion(), wheelWorldRotation = new THREE.Quaternion();
  const boneWorldRotation = new THREE.Quaternion(), parentRotation = new THREE.Quaternion();
  const wheelAxis = new THREE.Vector3(1, 0, 0), transferRotation = new THREE.Quaternion();
  const updateArms = (lockAngle = HAND_TRANSFER_ANGLE) => {
    const wheelAngle = steeringWheel.rotation.x;
    const side = Math.sign(wheelAngle);
    for (const arm of arms) {
      arm.upper.quaternion.copy(arm.rest.upper);
      arm.fore.quaternion.copy(arm.rest.fore);
      arm.hand.quaternion.copy(arm.rest.hand);
      arm.hand.position.copy(arm.rest.handPosition);
    }
    // The driver is reparented to the sprung chassis after the model is built. Refresh its entire skeleton
    // before solving, including the shoulder ancestors that moved with the chassis this frame.
    rig?.updateWorldMatrix(true, true, true);
    steeringWheel.updateWorldMatrix(true, false, true);
    for (const arm of arms) arm.upper.updateWorldMatrix(true, true, true);
    steeringWheel.getWorldQuaternion(wheelWorldRotation);
    for (const arm of arms) {
      arm.upper.getWorldPosition(shoulder);
      // At extreme lock, only the hand opposite the steering direction crosses to the loaded side.
      const transfer = handTransferForAngle(wheelAngle, arm.grip.z, lockAngle);
      let gripTurn = 0;
      if (transfer > 0) {
        const radius = Math.hypot(arm.grip.y, arm.grip.z);
        const vertical = (arm.handIndex === 0 ? 1 : -1) * radius * 0.28;
        const endZ = side * Math.sqrt(Math.max(0, radius * radius - vertical * vertical));
        const startAngle = Math.atan2(arm.grip.y, arm.grip.z);
        const endAngle = Math.atan2(vertical, endZ);
        const delta = Math.atan2(Math.sin(endAngle - startAngle), Math.cos(endAngle - startAngle));
        gripTurn = delta * transfer;
        const gripAngle = startAngle + gripTurn;
        target.set(arm.grip.x, radius * Math.sin(gripAngle), radius * Math.cos(gripAngle));
      } else target.copy(arm.grip);
      steeringWheel.localToWorld(target);
      direction.subVectors(target, shoulder);
      const maxReach = arm.upperLength + arm.foreLength - 1e-4;
      const minReach = Math.abs(arm.upperLength - arm.foreLength) + 1e-4;
      const targetReach = direction.length();
      const reach = THREE.MathUtils.clamp(targetReach, minReach, maxReach);
      const wristReach = targetReach > maxReach + ARM_STRETCH_THRESHOLD
        ? Math.min(targetReach, maxReach + MAX_ARM_STRETCH)
        : reach;
      direction.normalize();
      reachableTarget.copy(shoulder).addScaledVector(direction, wristReach);

      root.localToWorld(pole.copy(arm.pole)).sub(shoulder);
      pole.addScaledVector(direction, -pole.dot(direction));
      if (pole.lengthSq() < 1e-8) {
        pole.set(0, 1, 0).addScaledVector(direction, -direction.y);
        if (pole.lengthSq() < 1e-8) pole.set(1, 0, 0).addScaledVector(direction, -direction.x);
      }
      pole.normalize();
      const along = (arm.upperLength ** 2 - arm.foreLength ** 2 + reach ** 2) / (2 * reach);
      const height = Math.sqrt(Math.max(arm.upperLength ** 2 - along ** 2, 0));
      elbowTarget.copy(shoulder).addScaledVector(direction, along).addScaledVector(pole, height);

      arm.fore.getWorldPosition(endpoint);
      aimBoneAt(arm.upper, endpoint, elbowTarget, origin, from, to, rotation, boneWorldRotation, parentRotation);
      arm.hand.getWorldPosition(endpoint);
      aimBoneAt(arm.fore, endpoint, reachableTarget, origin, from, to, rotation, boneWorldRotation, parentRotation);
      arm.fore.updateWorldMatrix(true, false);
      wristTarget.copy(reachableTarget);
      arm.fore.worldToLocal(wristTarget);
      arm.hand.position.copy(wristTarget);
      arm.hand.updateMatrixWorld(true);
      transferRotation.setFromAxisAngle(wheelAxis, -gripTurn);
      rotation.copy(wheelWorldRotation).multiply(transferRotation).multiply(arm.handRotation);
      setBoneWorldQuaternion(arm.hand, rotation, parentRotation);
    }
  };
  const driverRest = {
    neck: driverNeck?.quaternion.clone() ?? null,
    head: driverHead?.quaternion.clone() ?? null,
    headPosition: driverHead?.position.clone() ?? null,
  };
  const eye = driverHead
    ? car.worldToLocal(driverHead.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.07, 0)))
    : new THREE.Vector3(sc.x - 0.55, 0.77, 0);
  const visorEye = new THREE.Vector3(0.6, 0.8, 0.005);

  const gameAppearance = new Map();
  root.traverse(o => {
    if (o.isMesh) gameAppearance.set(o, { material: o.material, visible: o.visible });
  });
  const customMaterials = new WeakMap();
  let customLiveryMaps = null, originalLiveryEnabled = false;
  const forLiveryObjects = callback => {
    root.traverse(callback);
    for (const name of ['Wheel_Holder_Cup_L', 'Wheel_Holder_Cup_R']) {
      car.getObjectByName(name)?.traverse(callback);
    }
  };
  const applyCustomLivery = () => {
    if (!customLiveryMaps || originalLiveryEnabled) return;
    let materials = customMaterials.get(customLiveryMaps);
    if (!materials) customMaterials.set(customLiveryMaps, materials = new Map());
    const materialFor = (base, map, color, transparent = false) => {
      if (materials.has(base)) return materials.get(base);
      const material = base.clone();
      if (map) {
        material.map = map;
        material.color.set(0xffffff);
        material.transparent = transparent;
        if (transparent) material.depthWrite = false;
      } else if (color !== undefined) {
        material.color.setHex(color);
      }
      material.needsUpdate = true;
      materials.set(base, material);
      return material;
    };
    forLiveryObjects(o => {
      if (!o.isMesh) return;
      const baseMaterials = Array.isArray(o.material) ? o.material : [o.material];
      let hide = false;
      const nextMaterials = baseMaterials.map(base => {
        const name = base?.name ?? '';
        if (name.startsWith(LAYERS.paint)) return materialFor(base, customLiveryMaps.paint);
        if (name.startsWith(LAYERS.decals)) return materialFor(base, customLiveryMaps.decals, undefined, true);
        if (name.startsWith('redbull_color')) return materialFor(base, null, customLiveryMaps.accent ?? 0xffffff);
        if (name.startsWith('redbull_number')) hide = true;
        return base;
      });
      if (hide) {
        o.visible = false;
      }
      o.material = Array.isArray(o.material) ? nextMaterials : nextMaterials[0];
    });
  };
  const setCustomLivery = maps => {
    if (maps !== null && (!maps?.paint?.isTexture || !maps?.decals?.isTexture)) {
      throw new TypeError('Custom livery must contain paint and decal textures');
    }
    customLiveryMaps = maps;
    setOriginalLivery(originalLiveryEnabled);
    return !!maps;
  };
  const setOriginalLivery = enabled => {
    originalLiveryEnabled = !!enabled;
    forLiveryObjects(o => {
      if (o.isMesh && o.userData.mirror) return;
      if (o.isMesh && o.name === 'halo-label') {
        o.visible = !enabled;
        return;
      }
      const appearance = (enabled ? originalAppearance : gameAppearance).get(o);
      if (appearance) {
        o.material = appearance.material;
        o.visible = appearance.visible;
      }
    });
    if (!enabled) applyCustomLivery();
    return enabled;
  };

  const body = new THREE.Group(); body.name = 'sprung-body';
  const pivots = new Set(wheels.map(w => w.pivot));
  car.children.filter(o => !pivots.has(o)).forEach(o => body.add(o));
  car.add(body);
  const headMotion = new THREE.Euler(), headRotation = new THREE.Quaternion();
  const neckMotion = new THREE.Euler(), neckRotation = new THREE.Quaternion();
  const headOffset = new THREE.Vector3();
  const headWorldOrigin = new THREE.Vector3(), headParentOrigin = new THREE.Vector3();
  const updateHead = ({ ax = 0, ay = 0, steer = 0, speed = 0, time = 0 } = {}) => {
    if (!driverHead || !driverRest.head || !driverRest.headPosition) return;
    const clamp = (value, limit) => THREE.MathUtils.clamp(value, -limit, limit);
    const vibration = THREE.MathUtils.clamp(speed / 80, 0, 1);
    headMotion.set(
      clamp(-ax * 0.006, 0.18) + Math.sin(time * 3.2) * vibration * 0.065,
      clamp(steer * 0.28, 0.2) + Math.sin(time * 1.7) * vibration * 0.075,
      clamp(-ay * 0.006, 0.18) + Math.sin(time * 2.6 + 0.7) * vibration * 0.08,
    );
    headRotation.setFromEuler(headMotion);
    driverHead.quaternion.copy(driverRest.head).multiply(headRotation);
    if (driverNeck && driverRest.neck) {
      neckMotion.set(headMotion.x * 0.35, headMotion.y * 0.35, headMotion.z * 0.35);
      neckRotation.setFromEuler(neckMotion);
      driverNeck.quaternion.copy(driverRest.neck).multiply(neckRotation);
    }

    headOffset.set(
      clamp(-ax * 0.0025, 0.05),
      Math.sin(time * 1.7) * vibration * 0.025,
      clamp(ay * 0.0025, 0.05),
    );
    body.updateWorldMatrix(true, false);
    driverHead.parent.updateWorldMatrix(true, false);
    headWorldOrigin.set(0, 0, 0);
    body.localToWorld(headWorldOrigin);
    headParentOrigin.copy(headWorldOrigin);
    body.localToWorld(headOffset);
    driverHead.parent.worldToLocal(headOffset);
    driverHead.parent.worldToLocal(headParentOrigin);
    headOffset.sub(headParentOrigin);
    driverHead.position.copy(driverRest.headPosition).add(headOffset);
  };
  updateHead();
  const visor = new THREE.Object3D();
  if (driverHead) {
    car.updateMatrixWorld(true);
    visor.position.copy(driverHead.worldToLocal(car.localToWorld(visorEye)));
    const cameraTilt = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(-4 * Math.PI / 180, -Math.PI / 2, 0, 'YXZ'),
    );
    const headRotationAtRest = driverHead.getWorldQuaternion(new THREE.Quaternion()).invert();
    const cameraRotationAtRest = body.getWorldQuaternion(new THREE.Quaternion()).multiply(cameraTilt);
    visor.quaternion.copy(headRotationAtRest.multiply(cameraRotationAtRest));
    driverHead.add(visor);
  } else {
    visor.position.copy(visorEye);
    body.add(visor);
  }
  visor.name = 'driver-visor-camera';
  updateArms();
  const updateTireWear = wearPct => {
    wheels.forEach((wheel, i) => {
      const age = THREE.MathUtils.clamp(wearPct[i] / 100, 0, 1);
      for (const entry of wheel.tireMaterials) {
        entry.material.metalness = THREE.MathUtils.lerp(entry.metalness, 0.05, age);
        entry.material.roughness = THREE.MathUtils.lerp(entry.roughness, 0.92, age);
      }
    });
  };
  const setTireCompound = compound => {
    if (!TIRE_COMPOUNDS[compound]) throw new RangeError(`Unknown tire compound: ${compound}`);
    const color = compound === 'wet' ? 0x258bff : compound === 'intermediate' ? 0x38d66b
      : compound === 'soft' ? 0xff3b30 : compound === 'medium' ? 0xffd60a : 0xf2f2f2;
    for (const marking of tireMarkings) marking.sidewalls.forEach(sidewall => sidewall.material.color.setHex(color));
    setTreadCompound(tireMarkings.map(marking => marking.tread), compound);
    updateTireWear([0, 0, 0, 0]);
    return compound;
  };
  setTireCompound('medium');
  return { group: car, body, wheels, driver, setDriverVisible, setTireCompound, updateTireWear, setDriverSuit, setCustomLivery, setDriverName, driverNeck, driverHead, visor, driverElbows, driverHands, driverRest, updateHead, updateArms, triggerDriverGesture, updateDriverGesture, updateSuspension, drsFlap, setRearFlap, setOriginalLivery, frontWingFlap, frontWingFlap2, steeringWheel, shiftLedMaterials,
    rearLights, rearStatusLights, rearLedLights, yellowLights, mirrors: MIRRORS.map(name => root.getObjectByName(name)).filter(Boolean), updateSignalLights, eye: [eye.x, eye.y, eye.z] };
}
