import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { solveCrushImpact, crushedEnvelope } from '../src/lib/sim/crush-structure';
import { CarDamage } from '../src/lib/sim/car-damage';
import { damageStatusOf } from '../src/lib/sim/player-damage';
import { CRASH_WORDS, detachedParts, packCrashDamage, unpackCrashDamage } from '../src/lib/sim/crash-record';
import { ReplayBuffer } from '../src/lib/sim/replay-buffer';
import { createCrashDebris, debrisMotion } from '../src/lib/render/crash-debris';
import { createCrashLattice } from '../src/lib/render/crash-lattice';

test('crush consumes energy, hardens and stays within the available stroke', () => {
  const tap = solveCrushImpact(1, 700, 'front');
  const hit = solveCrushImpact(18, 700, 'front');
  const hard = solveCrushImpact(100, 700, 'front', 0.4);
  assert.equal(tap.plasticM, 0);
  assert.ok(hit.plasticM > 0 && hit.plasticM < 0.46);
  assert.ok(hard.plasticM <= 0.0600001);
  assert.ok(hit.restitution < tap.restitution && hit.absorbedJ > 0);
  const envelope = crushedEnvelope(2.7, 1, 0.1, [0.3, 0.1, 0.08, 0.02]);
  assert.ok(Math.abs(envelope.halfLengthM - 2.5) < 1e-9);
  assert.ok(Math.abs(envelope.centreAheadM) < 1e-9);
});

test('spring lattice anchors the tub and compresses the impacted end', () => {
  const sample = createCrashLattice([0.25, 0, 0, 0]);
  const p = new THREE.Vector3();
  assert.deepEqual(sample(1.35, 0.4, 0, p).toArray(), [1.35, 0.4, 0]);
  assert.ok(Math.abs(sample(2.55, 0.4, 0, p).x - 2.30) < 1e-8);
  const middle = sample(1.95, 0.4, 0, p).clone();
  assert.ok(middle.x < 1.95 && middle.x > 1.70);
  assert.deepEqual(sample(-2.4, 0.4, 0, p).toArray(), [-2.4, 0.4, 0]);
});

test('damage snapshots and compact streams preserve deformation and detached parts', () => {
  const damage = new CarDamage('full', 2.7, 1, () => 1);
  damage.registerImpact({ localX: 0, localZ: 2.7, speedMs: 25, source: 'wall' });
  const snap = damage.snapshot();
  assert.ok(damage.crush[0] > 0);
  const status = damageStatusOf(damage)!;
  assert.ok(detachedParts(status).includes('front'));
  const words = new Float32Array(CRASH_WORDS);
  packCrashDamage(words, 0, status);
  const decoded = unpackCrashDamage(words, 0)!;
  assert.ok(Math.abs(decoded.crush![0] - status.crush![0]) < 0.001);
  damage.reset();
  damage.restore(snap);
  assert.deepEqual(damage.crush, snap.crush);
});

test('replay records release once and discards future events on flashback', () => {
  const buffer = new ReplayBuffer({ maxSeconds: 10, hz: 20 });
  const base = { id: 'player', x: 0, y: 1, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speedKmh: 100,
    steer: 0, throttle: 0, brake: 0, gear: 1, rpm: 1000 };
  const damage = { front: 1, rear: 0, left: 0, right: 0, suspension: [0, 0, 0, 0] as [number, number, number, number],
    punctured: [false, false, false, false] as [boolean, boolean, boolean, boolean], overall: 0.8, terminal: false };
  buffer.push(0, [base]);
  buffer.push(0.05, [{ ...base, z: 1, crashDamage: damage }]);
  buffer.push(0.1, [{ ...base, z: 2, crashDamage: damage }]);
  assert.equal(buffer.crashEventsFor('player').length, 1);
  assert.equal(buffer.frameAt(0.1)?.cars[0].crashDamage?.front, 1);
  buffer.truncateAfter(0);
  assert.equal(buffer.crashEventsFor('player').length, 0);
  buffer.push(0.05, [{ ...base, crashDamage: damage }]);
  assert.equal(buffer.crashEventsFor('player').length, 1);
});

test('released mesh moves independently, seeks and restores its source', () => {
  const scene = new THREE.Group(), root = new THREE.Group();
  const part = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 0.4), new THREE.MeshBasicMaterial());
  root.add(part); scene.add(root);
  const debris = createCrashDebris(root, [{ part: 'front', objects: [part] }]);
  const status = { front: 1, rear: 0, left: 0, right: 0, suspension: [0, 0, 0, 0] as [number, number, number, number],
    punctured: [false, false, false, false] as [boolean, boolean, boolean, boolean], overall: 0.8, terminal: false };
  const events = [{ timeS: 1, part: 'front' as const, position: [0, 1, 0] as [number, number, number],
    rotation: [0, 0, 0, 1] as [number, number, number, number], velocity: [0, 0, 10] as [number, number, number] }];
  debris.update(status, { timeS: 1.2, events });
  assert.equal(part.visible, false);
  assert.equal(scene.children.length, 2);
  const first = scene.children[1].position.clone();
  debris.update(status, { timeS: 1.4, events });
  assert.ok(scene.children[1].position.distanceTo(first) > 0.1);
  debris.update(undefined, { timeS: 0.9, events });
  assert.equal(part.visible, true);
  assert.equal(scene.children.length, 1);
  const p = new THREE.Vector3();
  debrisMotion(new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 3, 0), 0, 10, p);
  assert.equal(p.y, 0);
  debris.dispose(); part.geometry.dispose(); part.material.dispose();
});
