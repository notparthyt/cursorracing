import assert from "node:assert/strict";
import test from "node:test";
import {
  HIGHLIGHT_OPENING_SECONDS,
  MAX_HIGHLIGHT_EXPORT_SECONDS,
  MIN_HIGHLIGHT_EXPORT_SECONDS,
  ReplayBuffer,
  replayHighlightClips,
  replayHighlightExportPlan,
} from "../src/lib/sim/replay-buffer.ts";

const carState = (signals = {}) => ({
  id: "player",
  x: 0,
  y: 0,
  z: 0,
  qx: 0,
  qy: 0,
  qz: 0,
  qw: 1,
  speedKmh: 100,
  steer: 0,
  throttle: 1,
  brake: 0,
  gear: 6,
  rpm: 10000,
  ...signals,
});

test("replay frames preserve discrete DRS, ERS and warning-light states", () => {
  const replay = new ReplayBuffer({ maxSeconds: 1, hz: 20 });
  replay.push(0, [carState()]);
  replay.push(0.05, [carState({ drsOpen: true, ersDeploying: true, yellowLights: true })]);

  const before = replay.frameAt(0.024)?.cars[0];
  const after = replay.frameAt(0.026)?.cars[0];
  assert.equal(before?.drsOpen, false);
  assert.equal(before?.ersDeploying, false);
  assert.equal(before?.yellowLights, false);
  assert.equal(after?.drsOpen, true);
  assert.equal(after?.ersDeploying, true);
  assert.equal(after?.yellowLights, true);
});

test("replay highlights rank overtakes and incidents without leaderboard data", () => {
  const replay = new ReplayBuffer({ maxSeconds: 20, hz: 20 });
  const ai = (distM, options = {}) => carState({
    id: "ai_KIG",
    x: 5,
    distM,
    speedKmh: 180,
    ...options,
  });
  replay.push(0, [carState({ distM: 100, lap: 1 }), ai(105)]);
  replay.push(0.05, [carState({ distM: 106, lap: 1 }), ai(104)]);
  replay.push(0.1, [carState({ distM: 112, lap: 1 }), ai(103)]);
  replay.push(0.15, [carState({ distM: 118, lap: 1 }), ai(102)]);
  replay.push(15, [carState({ distM: 1000, lap: 1, yellowLights: true }), ai(1005)]);

  const highlights = replay.highlights();
  assert.ok(highlights.some((item) => item.kind === "overtake" && item.focusCarId === "player"));
  assert.ok(highlights.some((item) => item.kind === "incident" && item.focusCarId === "player"));
  assert.ok(highlights.every((item) => !("leaderboard" in item)));
});

test("replay highlights retain a best-lap pick instead of exporting every lap", () => {
  const replay = new ReplayBuffer({ maxSeconds: 240, hz: 1 });
  replay.push(0, [carState({ lap: 1, distM: 0 })]);
  replay.push(90, [carState({ lap: 2, distM: 5000 })]);
  replay.push(180, [carState({ lap: 3, distM: 10000 })]);

  const highlights = replay.highlights();
  assert.equal(highlights.filter((item) => item.kind === "best-lap").length, 1);
});

test("replay highlights include ordinary moments across the race", () => {
  const replay = new ReplayBuffer({ maxSeconds: 120, hz: 1 });
  for (let timeS = 0; timeS <= 60; timeS++) {
    replay.push(timeS, [carState({ speedKmh: 120 })]);
  }

  const moments = replay.highlights().filter((item) => item.kind === "moment");
  assert.ok(moments.length >= 2);
  assert.ok(moments.every((item) => item.focusCarId === "player"));
});

test("replay ranking preserves ordinary moments in a busy race", () => {
  const replay = new ReplayBuffer({ maxSeconds: 360, hz: 1 });
  for (let timeS = 0; timeS <= 300; timeS++) {
    const playerDistance = timeS;
    const aiDistance = playerDistance + (timeS % 20 < 10 ? -5 : 5);
    replay.push(timeS, [
      carState({ distM: playerDistance }),
      { ...carState(), id: "ai_KIG", distM: aiDistance },
    ]);
  }

  const highlights = replay.highlights();
  assert.ok(highlights.filter((item) => item.kind === "moment").length >= 3);
});

test("highlight exports trim to the highest-ranked clips within replay bounds", () => {
  const highlight = (timeS, score) => ({
    timeS,
    score,
    kind: "pace",
    title: "moment",
    focusCarId: "player",
  });
  const clips = replayHighlightClips([highlight(20, 1), highlight(50, 100)], 10, 55, 1);

  assert.equal(clips.length, 1);
  assert.equal(clips[0].highlight.score, 100);
  assert.equal(clips[0].startS, 44);
  assert.equal(clips[0].endS, 54);
});

test("highlight exports reserve ordinary moments alongside featured events", () => {
  const featured = Array.from({ length: 10 }, (_, index) => ({
    timeS: 10 + index * 10,
    score: 200 - index,
    kind: "overtake",
    title: "Featured event",
    focusCarId: "player",
  }));
  const moments = [25, 55, 85, 115].map((timeS) => ({
    timeS,
    score: 32,
    kind: "moment",
    title: "Race moment",
    focusCarId: "player",
  }));

  const clips = replayHighlightClips([...featured, ...moments], 0, 130);
  assert.equal(clips.length, 8);
  assert.equal(clips.filter((clip) => clip.highlight.kind === "moment").length, 3);
});

test("race highlight exports preserve a continuous opening minute and include every featured event", () => {
  const events = [
    { timeS: 90, kind: "overtake", score: 100 },
    { timeS: 155, kind: "incident", score: 110 },
    { timeS: 260, kind: "overtake", score: 105 },
    { timeS: 360, kind: "pace", score: 55 },
  ].map((event) => ({
    ...event,
    title: "Featured event",
    focusCarId: "player",
  }));
  const clips = replayHighlightExportPlan(events, 0, 500);

  assert.ok(clips);
  assert.equal(clips[0].startS, 0);
  assert.equal(clips[0].endS, HIGHLIGHT_OPENING_SECONDS);
  const duration = clips.reduce((total, clip) => total + clip.endS - clip.startS, 0);
  assert.ok(duration >= MIN_HIGHLIGHT_EXPORT_SECONDS);
  assert.ok(duration <= MAX_HIGHLIGHT_EXPORT_SECONDS);
  for (const event of events) {
    assert.ok(clips.some((clip) => clip.startS <= event.timeS && clip.endS >= event.timeS));
  }
});

test("race highlight exports keep the whole first lap when it takes longer than one minute", () => {
  const clips = replayHighlightExportPlan([], 0, 500, 10, 95);
  assert.ok(clips);
  assert.equal(clips[0].startS, 10);
  assert.equal(clips[0].endS, 95);
});

test("race highlight exports require four minutes and reject reels beyond the eight-minute cap", () => {
  assert.equal(replayHighlightExportPlan([], 0, MIN_HIGHLIGHT_EXPORT_SECONDS - 1), null);
  const events = Array.from({ length: 100 }, (_, index) => ({
    timeS: 70 + index * 5,
    kind: "overtake",
    title: "Overtake",
    score: 100,
    focusCarId: "player",
  }));
  assert.equal(replayHighlightExportPlan(events, 0, 600), null);
  assert.equal(MAX_HIGHLIGHT_EXPORT_SECONDS, 480);
});
