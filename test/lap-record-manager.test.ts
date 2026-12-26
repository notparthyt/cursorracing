import test from "node:test";
import assert from "node:assert/strict";
import { lapRecordNotice, saveLapRecord } from "../cloudflare/api/lap-record-manager";
import type { CheckedLap } from "../cloudflare/api/lap-check";
import type { DurableObjectState } from "../cloudflare/api/types";

test("record notices preserve session and category inputs", () => {
  const lap: CheckedLap = {
    version: 1, driverCode: "DRV", sectorTimesMs: [30000, 30000, 31234], recordedAt: 1, sampleHz: 10, data: [],
    trackId: "interlagos_f1_2023", vehicle: "f12026-car", driverName: "Driver",
    lapTimeMs: 91234, conditions: { physicsVersion: 1, assists: "pro", realism: "full", surface: "dry", compound: "soft" },
  };
  const notice = lapRecordNotice(lap, "RaceAI", 12);
  assert.ok(notice);
  assert.equal(notice.post.sessionType, "RaceAI");
  assert.equal(notice.post.laps, 12);
  assert.equal(notice.post.achievement, "Fastest Lap");
  assert.equal(lapRecordNotice(lap, "Unknown", 12), null);
  assert.equal(lapRecordNotice(lap, "RaceAI", 0), null);
});

test("only improvements are posted and a failed delivery can be retried", async () => {
  let best: number | undefined;
  const state = { storage: {
    get: async () => best,
    put: async (_key: string, value: number) => { best = value; },
  } } as unknown as DurableObjectState;
  const notice = { key: "test", timeMs: 90000, post: {
    driverName: "Driver", sessionType: "Practice", achievement: "Fastest Lap", lapTimeMs: 90000, laps: 1, vehicle: "f12026-car",
  } };
  let calls = 0;
  const send = async () => { calls++; };
  await assert.rejects(saveLapRecord(state, notice, "unused", async () => { throw Error("offline"); }));
  assert.equal(best, undefined);
  assert.equal(await saveLapRecord(state, notice, "unused", send), true);
  assert.equal(await saveLapRecord(state, { ...notice, timeMs: 91000 }, "unused", send), false);
  assert.equal(await saveLapRecord(state, { ...notice, timeMs: 89000 }, "unused", send), true);
  assert.equal(calls, 2);
  assert.equal(best, 89000);
});
