import * as THREE from "three";
import { compileObjectInsideFrustum } from "../../src/lib/render/compile-slices";
import { setCooperativeTraversalEnabled, traverseObjectCooperatively } from "../../src/lib/render/cooperative-traverse";
import { meshoptWorkerCountFor } from "../../src/lib/render/gltf-loader";

let failed = 0;
function check(name: string, condition: boolean, detail = ""): void {
  if (!condition) {
    failed++;
    console.error(`FAIL ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    console.log(`  ok  ${name}${detail ? ` (${detail})` : ""}`);
  }
}

async function main(): Promise<void> {
  console.log("Cooperative map preparation");
  const root = new THREE.Group();
  root.name = "root";
  const first = new THREE.Group();
  first.name = "first";
  const second = new THREE.Group();
  second.name = "second";
  const nestedA = new THREE.Group();
  nestedA.name = "nested-a";
  const nestedB = new THREE.Group();
  nestedB.name = "nested-b";
  root.add(first, second);
  first.add(nestedA, nestedB);

  let defaultYields = 0;
  await traverseObjectCooperatively(root, () => undefined, { yieldToHost: async () => { defaultYields++; } });
  check("traversal stays synchronous by default", defaultYields === 0, `${defaultYields} yields`);

  setCooperativeTraversalEnabled(true);
  const visited: string[] = [];
  let clock = 0;
  let yields = 0;
  await traverseObjectCooperatively(root, (object) => {
    visited.push(object.name);
    clock += 3;
  }, {
    budgetMs: 5,
    now: () => clock,
    yieldToHost: async () => {
      yields++;
      clock++;
    },
  });
  check("tree order matches Object3D.traverse preorder", visited.join(",") === "root,first,nested-a,nested-b,second", visited.join(","));
  check("large tree yields between browser tasks", yields >= 2, `${yields} yields`);
  setCooperativeTraversalEnabled(false);

  console.log("Conservative shader warm-up frustum");
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  camera.updateWorldMatrix(true, false);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const geometry = new THREE.BufferGeometry();
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  const material = new THREE.MeshBasicMaterial();
  const visible = new THREE.Mesh(geometry, material);
  visible.position.z = -5;
  visible.updateMatrixWorld(true);
  const outside = new THREE.Mesh(geometry, material);
  outside.position.set(100, 0, -5);
  outside.updateMatrixWorld(true);
  check("visible geometry remains in the warm-up", compileObjectInsideFrustum(visible, camera, frustum));
  check("bounded off-camera geometry is deferred", !compileObjectInsideFrustum(outside, camera, frustum));
  const unbounded = new THREE.Mesh(new THREE.BufferGeometry(), material);
  unbounded.position.set(100, 0, -5);
  unbounded.updateMatrixWorld(true);
  check("geometry without a bound stays in the warm-up", compileObjectInsideFrustum(unbounded, camera, frustum));
  const frozen = new THREE.Group();
  frozen.position.x = 100;
  const frozenMesh = new THREE.Mesh(geometry, material);
  frozenMesh.position.z = -5;
  frozen.add(frozenMesh);
  frozen.updateMatrixWorld(true);
  frozen.traverse((object) => { object.matrixAutoUpdate = false; });
  frozen.matrixWorldAutoUpdate = false;
  check("frozen scenery uses its valid world bound", !compileObjectInsideFrustum(frozenMesh, camera, frustum));
  const instanced = new THREE.InstancedMesh(geometry, material, 1);
  instanced.boundingSphere = new THREE.Sphere(new THREE.Vector3(100, 0, -5), 0.5);
  instanced.updateMatrixWorld(true);
  check("instanced geometry uses its instance bound", !compileObjectInsideFrustum(instanced, camera, frustum));

  console.log("Meshopt worker budget by device CPU tier");
  const normalTiers = [[2, 2], [4, 2], [6, 3], [8, 4], [12, 4]] as const;
  for (const [cores, workers] of normalTiers) check(`${cores} logical processors use ${workers} default decode worker(s)`, meshoptWorkerCountFor(cores) === workers);
  const cooperativeTiers = [[2, 1], [4, 2], [6, 3], [8, 4], [12, 4]] as const;
  for (const [cores, workers] of cooperativeTiers) check(`${cores} logical processors use ${workers} opt-in decode worker(s)`, meshoptWorkerCountFor(cores, true) === workers);
  check("unknown CPU count uses the default worker budget", meshoptWorkerCountFor(0) === 2);

  if (failed) process.exitCode = 1;
  else console.log("\nAll cooperative traversal checks passed.");
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
