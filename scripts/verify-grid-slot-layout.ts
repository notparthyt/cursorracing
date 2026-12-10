import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  getActiveTrackData,
  getSpawnGridSlot,
  setActiveTrack,
  type GridSlotDef,
  type RawTrackJson,
} from "../src/lib/track-data";

for (const id of ["spa_fenryr_2025", "singapore_2020"]) {
  const path = `public/tracks/${id}/track_data.json`;
  const raw = JSON.parse(readFileSync(path, "utf8")) as RawTrackJson;
  setActiveTrack(id, raw);
  const track = getActiveTrackData();
  const authored = track.spawnGrid.map((slot) => ({ ...slot, position: [...slot.position] as [number, number, number] }));
  const slots: GridSlotDef[] = [];
  for (let index = 0; index < 22; index++) {
    const slot = getSpawnGridSlot(track, index);
    assert.ok(slot, `${id}: slot ${index + 1} exists`);
    slots.push(slot);
  }
  assert.deepEqual(slots.slice(0, authored.length), authored, `${id}: authored slots stay unchanged`);
  assert.equal(new Set(slots.map((slot) => slot.slot)).size, 22, `${id}: slot numbers are unique`);

  for (let index = 1; index < slots.length; index++) {
    const previous = slots[index - 1]!;
    const current = slots[index]!;
    const gap = ((previous.s - current.s) % track.totalLengthM + track.totalLengthM) % track.totalLengthM;
    assert.ok(Math.abs(gap - 8) < 0.01, `${id}: slot ${index + 1} remains 8 m behind its predecessor`);
    const dx = previous.position[0] - current.position[0];
    const dy = previous.position[1] - current.position[1];
    const dz = previous.position[2] - current.position[2];
    assert.ok(Math.hypot(dx, dy, dz) > 4, `${id}: slot ${index + 1} does not overlap its predecessor`);
  }

  const first = slots[0]!;
  const distanceBeforeStart = track.totalLengthM - first.s;
  assert.ok(first.s > track.totalLengthM / 2 && distanceBeforeStart > 0 && distanceBeforeStart < 20, `${id}: pole slot remains before S/F`);
  assert.equal(getSpawnGridSlot(track, -1), null, `${id}: negative slot index is rejected`);
  console.log(`PASS ${id}: ${authored.length} authored slots preserved, 22 unique grid positions, pole ${distanceBeforeStart.toFixed(1)} m before S/F`);
}
