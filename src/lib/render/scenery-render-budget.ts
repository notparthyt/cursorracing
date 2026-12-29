import * as THREE from "three";
import { requestGeometryLod } from "./car-lod";
import { mergeStaticMeshesByMaterial } from "./merge-static-meshes";

// Only authored, static scenery is eligible. Road, collision, animated and transparent meshes keep their original graph.
const SCENERY = /(?:tree|canopy|building|house|grandstand|tribune|warehouse|tower)/i;
const MOVING = /(?:collider|physics|light|lamp|drift|anim|start|pit|marsha|flag)/i;
const CELL_M = 256;
const MIN_TRIANGLES = 4096;
const MAX_CANDIDATES = 24;
const MAX_LODS = 12;
const FAR_M = 320;
const NEAR_M = 270;
const INDEX_PAGE_SIZE = 4095; // Keep page boundaries aligned to whole triangles.

const cameraPosition = new THREE.Vector3();
const point = new THREE.Vector3();
const yieldTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The renderer calls update for each view, so mirrors and the main camera choose their own detail. */
class SceneryLod extends THREE.LOD {
  readonly worldBox = new THREE.Box3();
  private far = false;

  override update(camera: THREE.Camera): void {
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) return;
    cameraPosition.setFromMatrixPosition(camera.matrixWorld);
    const distance = this.worldBox.distanceToPoint(cameraPosition) / ((camera as THREE.PerspectiveCamera).zoom || 1);
    this.far = distance > (this.far ? NEAR_M : FAR_M);
    this.levels[0].object.visible = !this.far;
    this.levels[1].object.visible = this.far;
  }
}

function eligible(mesh: THREE.Mesh): boolean {
  const g = mesh.geometry;
  const m = mesh.material;
  if (!mesh.parent || mesh.children.length || mesh.userData.sceneryBatch || (mesh as THREE.InstancedMesh).isInstancedMesh ||
      (mesh as THREE.SkinnedMesh).isSkinnedMesh || Array.isArray(m) || m.transparent || m.alphaTest > 0 ||
      mesh.customDepthMaterial || mesh.customDistanceMaterial ||
      mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender ||
      !mesh.visible || !g.index || g.groups.length || Object.keys(g.morphAttributes).length ||
      g.drawRange.start !== 0 || g.drawRange.count < g.index.count || g.index.count < MIN_TRIANGLES * 3 ||
      g.index.count > 900000 || (g.getAttribute("position")?.count ?? Infinity) > 500000) return false;
  if (!SCENERY.test(`${mesh.name} ${m.name}`) || MOVING.test(`${mesh.name} ${m.name}`)) return false;
  for (let p: THREE.Object3D | null = mesh; p; p = p.parent) {
    if ((p as THREE.LOD).isLOD || !p.visible || p.userData?.collider || p.userData?.hidden || p.userData?.drift || p.userData?.animation) return false;
  }
  return true;
}

/** Combine small static scenery pieces within a cell while keeping materials and shadow flags separate. */
async function batchSmallScenery(root: THREE.Object3D, current: () => boolean): Promise<void> {
  const buckets = new Map<THREE.Object3D, Map<string, THREE.Mesh[]>>();
  let vertices = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    const mat = mesh.material, g = mesh.geometry;
    if (!mesh.isMesh || !mesh.parent || mesh.children.length || !mesh.visible ||
        (mesh as THREE.InstancedMesh).isInstancedMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh ||
        !g?.index || g.index.count > 6144 || g.groups.length || Object.keys(g.morphAttributes).length ||
        g.drawRange.start !== 0 || g.drawRange.count < g.index.count || Array.isArray(mat) || !mat ||
        mat.transparent || mat.alphaTest > 0 || mesh.customDepthMaterial || mesh.customDistanceMaterial ||
        mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender || Object.keys(mesh.userData).length ||
        !SCENERY.test(`${mesh.name} ${mat.name}`) || MOVING.test(`${mesh.name} ${mat.name}`)) return;
    for (let p: THREE.Object3D | null = mesh.parent; p; p = p.parent) {
      if (!p.visible || (p as THREE.LOD).isLOD || p.userData?.collider || p.userData?.drift || p.userData?.animation) return;
    }
    const count = g.getAttribute("position")?.count ?? 0;
    if (!count || count > 6000 || vertices + count > 1500000) return;
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingBox) return;
    const centre = g.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
    const key = `${mat.uuid}|${mesh.layers.mask}|${+mesh.castShadow}${+mesh.receiveShadow}|${mesh.renderOrder}|${Math.floor(centre.x / CELL_M)},${Math.floor(centre.z / CELL_M)}`;
    let byCell = buckets.get(mesh.parent);
    if (!byCell) buckets.set(mesh.parent, byCell = new Map());
    let list = byCell.get(key);
    if (!list) byCell.set(key, list = []);
    list.push(mesh);
    vertices += count;
  });
  let slice = performance.now();
  for (const [parent, byCell] of buckets) {
    for (const list of byCell.values()) {
      if (!current()) return;
      if (list.length < 3) continue;
      // Bound each merge so one material cannot monopolize a loading frame.
      for (let start = 0; start < list.length; start += 32) {
        const parts = list.slice(start, start + 32);
        if (parts.length < 3) continue;
        const group = new THREE.Group();
        group.name = "SceneryBatch";
        parent.add(group);
        for (const part of parts) group.add(part);
        if (mergeStaticMeshesByMaterial(group, { namePrefix: "SceneryBatch" }) > 0) {
          for (const child of group.children) child.userData.sceneryBatch = true;
        } else {
          for (const child of [...group.children]) parent.add(child);
          group.removeFromParent();
        }
        if (performance.now() - slice > 5) {
          await yieldTask();
          slice = performance.now();
        }
      }
    }
  }
}

function shareGeometry(src: THREE.BufferGeometry, indices: number[] | Uint16Array | Uint32Array, box: THREE.Box3): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(src.attributes)) out.setAttribute(name, attr);
  out.setIndex(Array.isArray(indices) ? indices : new THREE.BufferAttribute(indices, 1));
  out.boundingBox = box;
  out.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  return out;
}

/** Partition long merged scenery by triangle centre. Vertex buffers remain shared, with tight per-cell bounds. */
export async function splitCells(mesh: THREE.Mesh): Promise<{ indices: Uint16Array | Uint32Array; box: THREE.Box3 }[] | null> {
  const g = mesh.geometry, index = g.index!, pos = g.getAttribute("position");
  const IndexArray = index.array instanceof Uint16Array ? Uint16Array : Uint32Array;
  const triangleCount = Math.floor(index.count / 3);
  const cells = new Map<string, { indexCount: number; box: THREE.Box3; chunks: (Uint16Array | Uint32Array)[]; indices?: Uint16Array | Uint32Array }>();
  const cellList: { indexCount: number; box: THREE.Box3; chunks: (Uint16Array | Uint32Array)[]; indices?: Uint16Array | Uint32Array }[] = [];
  const e = mesh.matrixWorld.elements;
  let slice = performance.now();
  for (let triangle = 0; triangle < triangleCount; triangle++) {
    const i = triangle * 3;
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    const x = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
    const y = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
    const z = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
    const key = `${Math.floor((e[0] * x + e[4] * y + e[8] * z + e[12]) / CELL_M)},${Math.floor((e[2] * x + e[6] * y + e[10] * z + e[14]) / CELL_M)}`;
    let cell = cells.get(key);
    if (!cell) {
      if (cells.size >= 48) return null;
      cell = { indexCount: 0, box: new THREE.Box3(), chunks: [] };
      cells.set(key, cell);
      cellList.push(cell);
    }
    if (cell.indexCount % INDEX_PAGE_SIZE === 0) cell.chunks.push(new IndexArray(INDEX_PAGE_SIZE));
    const chunk = cell.chunks[cell.chunks.length - 1];
    const chunkOffset = cell.indexCount % INDEX_PAGE_SIZE;
    chunk[chunkOffset] = a;
    chunk[chunkOffset + 1] = b;
    chunk[chunkOffset + 2] = c;
    cell.indexCount += 3;
    cell.box.expandByPoint(point.set(pos.getX(a), pos.getY(a), pos.getZ(a)));
    cell.box.expandByPoint(point.set(pos.getX(b), pos.getY(b), pos.getZ(b)));
    cell.box.expandByPoint(point.set(pos.getX(c), pos.getY(c), pos.getZ(c)));
    if (triangle % 4096 === 0 && performance.now() - slice > 5) {
      await yieldTask();
      slice = performance.now();
    }
  }
  if (cells.size < 2 || triangleCount / cells.size < 512) return null;
  const packed = new IndexArray(triangleCount * 3);
  let offset = 0;
  for (const cell of cellList) {
    cell.indices = packed.subarray(offset, offset + cell.indexCount);
    let chunkOffset = offset;
    for (const chunk of cell.chunks) {
      const count = Math.min(chunk.length, offset + cell.indexCount - chunkOffset);
      cell.indices.set(chunk.subarray(0, count), chunkOffset - offset);
      chunkOffset += count;
    }
    offset += cell.indexCount;
  }
  return cellList.map(({ indices, box }) => ({ indices: indices!, box }));
}

function copyTransform(from: THREE.Object3D, to: THREE.Object3D): void {
  to.position.copy(from.position);
  to.quaternion.copy(from.quaternion);
  to.scale.copy(from.scale);
  to.layers.mask = from.layers.mask;
}

function resetTransform(obj: THREE.Object3D): void {
  obj.position.set(0, 0, 0);
  obj.quaternion.identity();
  obj.scale.set(1, 1, 1);
  obj.updateMatrix();
}

/** Prepare during circuit loading. No geometry is generated or uploaded in the driving loop. */
export async function prepareSceneryRendering(root: THREE.Object3D, current: () => boolean): Promise<void> {
  root.updateMatrixWorld(true);
  await batchSmallScenery(root, current);
  if (!current()) return;
  const candidates: THREE.Mesh[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && eligible(mesh)) candidates.push(mesh);
  });
  candidates.sort((a, b) => b.geometry.index!.count - a.geometry.index!.count);
  let lods = 0;
  for (const mesh of candidates.slice(0, MAX_CANDIDATES)) {
    if (!current()) return;
    const source = mesh.geometry;
    if (!source.boundingBox) source.computeBoundingBox();
    if (!source.boundingBox) continue;
    const worldBox = source.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
    const size = worldBox.getSize(new THREE.Vector3());
    if (Math.max(size.x, size.z) > CELL_M) {
      const cells = await splitCells(mesh);
      if (!current()) return;
      if (cells) {
        const parent = mesh.parent!;
        const group = new THREE.Group();
        group.name = `${mesh.name}_Spatial`;
        copyTransform(mesh, group);
        parent.add(group);
        mesh.removeFromParent();
        resetTransform(mesh);
        for (let i = 0; i < cells.length; i++) {
          const cell = cells[i];
          const part = i === 0 ? mesh : new THREE.Mesh(source, mesh.material);
          if (i !== 0) {
            part.name = `${mesh.name}_Cell${i}`;
            part.castShadow = mesh.castShadow;
            part.receiveShadow = mesh.receiveShadow;
            part.layers.mask = mesh.layers.mask;
            part.renderOrder = mesh.renderOrder;
          }
          part.geometry = shareGeometry(source, cell.indices, cell.box);
          group.add(part);
        }
        continue;
      }
    }
    if (lods >= MAX_LODS) continue;
    const farGeometry = await requestGeometryLod(source, 0.22, 0.006);
    if (!current()) return;
    if (!farGeometry || !mesh.parent) continue;
    const parent = mesh.parent;
    const lod = new SceneryLod();
    lod.name = `${mesh.name}_Detail`;
    lod.worldBox.copy(worldBox);
    copyTransform(mesh, lod);
    const farMesh = new THREE.Mesh(farGeometry, mesh.material);
    farMesh.name = `${mesh.name}_Far`;
    farMesh.castShadow = mesh.castShadow;
    farMesh.receiveShadow = mesh.receiveShadow;
    farMesh.layers.mask = mesh.layers.mask;
    farMesh.renderOrder = mesh.renderOrder;
    mesh.removeFromParent();
    resetTransform(mesh);
    lod.addLevel(mesh, 0);
    lod.addLevel(farMesh, FAR_M);
    parent.add(lod);
    lod.updateMatrixWorld(true);
    lods++;
  }
}
