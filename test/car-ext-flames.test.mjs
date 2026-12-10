import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { CarExtParticles } from "../src/lib/render/car-ext-particles.ts";

test("disabling exhaust flames leaves unrelated car particles available", () => {
  const chassis = new THREE.Group();
  const particles = new CarExtParticles(chassis, {
    exhaustFlames: [{ position: [0, 0.3, -2], direction: [0, 0, -1] }],
    particles: [{ kind: "engine_smoke", position: [0, 0.3, -2], direction: [0, 0, -1] }],
  }, { flamesEnabled: false });

  assert.equal(particles.found, true);
  assert.ok(!particles.root.children.some((child) => child.name.startsWith("EXT_EXHAUST_FLAME_")));
  assert.ok(particles.root.children.some((child) => child.name === "EXT_PARTICLE_SMOKE_POOL"));
  particles.dispose();
});
