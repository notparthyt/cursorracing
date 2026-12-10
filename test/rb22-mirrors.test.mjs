import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";
import { WingMirrors } from "../src/lib/render/wing-mirrors.ts";
import { buildRB22Car, loadRB22Template } from "../src/f1/rb22.mjs";

const bytes = await fs.readFile(new URL("../public/cars/hyper-rb22/model/redbull22.glb", import.meta.url));
const template = await loadRB22Template(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

test("RB22 mirror meshes accept live wing-mirror surfaces", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });
  const materials = [...new Set(car.mirrors.map((mirror) => mirror.material.name))];
  const state = {
    target: null,
    viewport: new THREE.Vector4(2, 3, 640, 480),
    scissor: new THREE.Vector4(4, 5, 600, 400),
    scissorTest: true,
    renderCount: 0,
    cameraDirection: new THREE.Vector3(),
  };
  const renderer = {
    getRenderTarget: () => state.target,
    setRenderTarget: (target) => { state.target = target; },
    getViewport: (target) => target.copy(state.viewport),
    setViewport: (...args) => {
      if (args[0]?.isVector4) state.viewport.copy(args[0]);
      else state.viewport.set(...args);
    },
    getScissor: (target) => target.copy(state.scissor),
    setScissor: (...args) => {
      if (args[0]?.isVector4) state.scissor.copy(args[0]);
      else state.scissor.set(...args);
    },
    getScissorTest: () => state.scissorTest,
    setScissorTest: (enabled) => { state.scissorTest = enabled; },
    compile: () => {},
    clear: () => {},
    render: (_scene, camera) => {
      state.renderCount++;
      state.cameraDirection.copy(camera.getWorldDirection(new THREE.Vector3()));
    },
    shadowMap: { autoUpdate: true },
  };
  const mirrors = new WingMirrors(renderer, new THREE.Scene(), car.group, {
    materials,
    eyeInModel: new THREE.Vector3(...car.eye),
  });

  assert.equal(mirrors.found, true);
  assert.equal(mirrors.coversSides, true);
  car.group.rotation.y = 0.4;
  const viewportBefore = state.viewport.clone();
  const scissorBefore = state.scissor.clone();
  mirrors.update(0, true, car.group);
  assert.ok(state.renderCount > 0);
  const expectedRear = new THREE.Vector3(0, 0, -1).applyQuaternion(car.group.getWorldQuaternion(new THREE.Quaternion()));
  assert.ok(state.cameraDirection.dot(expectedRear) > 0.999, "mirror camera faces opposite the car's forward direction");
  assert.equal(state.scissorTest, true);
  assert.ok(state.viewport.equals(viewportBefore));
  assert.ok(state.scissor.equals(scissorBefore));
  for (const mirror of car.mirrors) {
    assert.equal(mirror.material.type, "MeshBasicMaterial");
    const uv = mirror.geometry.getAttribute("uv");
    const u = Array.from({ length: uv.count }, (_, index) => uv.getX(index));
    assert.ok(Math.max(...u) - Math.min(...u) > 0.9);
  }
  mirrors.dispose();
});

test("RB22 wing mirrors display the shared rear-view mirror texture", () => {
  const car = buildRB22Car(template, { wheelbase: 3.6, frontWeight: 0.45 }, { originalLivery: true });
  const materials = [...new Set(car.mirrors.map((mirror) => mirror.material.name))];
  const texture = new THREE.Texture();
  const renderer = {
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    compile: () => {},
    shadowMap: { autoUpdate: true },
  };
  const mirrors = new WingMirrors(renderer, new THREE.Scene(), car.group, {
    materials,
    eyeInModel: new THREE.Vector3(...car.eye),
    texture,
  });

  mirrors.update(0, true, car.group);
  for (const mirror of car.mirrors) assert.equal(mirror.material.map, texture);

  mirrors.dispose();
  texture.dispose();
});
