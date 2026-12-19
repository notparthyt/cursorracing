import { readFileSync, writeFileSync } from "node:fs";

const path = "public/tracks/silverstone_2024/track_data.json";
const data = JSON.parse(readFileSync(path, "utf8"));
const { lengthMeters: lap, sampleSpacingM } = data.metadata;
const samples = data.samples;
const step = lap / samples.length;

// CursorRacing's Silverstone route uses the custom start/finish point 50 m after its T9 marker.
const startIndex = Math.round((data.turns.find((turn) => turn.number === 9).sApprox + 50) / step);
const startS = samples[startIndex].s;
const wrap = (s) => ((s - startS) % lap + lap) % lap;
const rotateSampleArray = (items, stride) => items.slice(stride).concat(items.slice(0, stride));
const lerp = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const unit = (a) => {
  const n = Math.hypot(...a) || 1;
  return a.map((x) => x / n);
};

function at(s) {
  const x = (wrap(s) / step) % samples.length;
  const i = Math.floor(x);
  const f = x - i;
  const a = samples[i];
  const b = samples[(i + 1) % samples.length];
  return {
    p: lerp(a.p, b.p, f),
    r: unit(lerp(a.r, b.r, f)),
    t: unit(lerp(a.t, b.t, f)),
    w: a.w + (b.w - a.w) * f,
  };
}

function gateAt(s) {
  const sample = at(s);
  const half = sample.w / 2;
  return {
    s: Math.round(s * 100) / 100,
    left: sample.p.map((x, i) => x - sample.r[i] * half),
    right: sample.p.map((x, i) => x + sample.r[i] * half),
    normal: sample.t,
  };
}

const rotatedSamples = rotateSampleArray(samples, startIndex);
data.samples = rotatedSamples.map((sample, i) => ({ ...sample, s: Math.round(i * step * 10000) / 10000 }));

const boundaryStride = Math.round(startS / data.boundaries.spacingM);
data.boundaries.left = rotateSampleArray(data.boundaries.left, boundaryStride % data.boundaries.left.length);
data.boundaries.right = rotateSampleArray(data.boundaries.right, boundaryStride % data.boundaries.right.length);

data.turns = data.turns.map((turn) => {
  const sApprox = wrap(turn.sApprox);
  return { ...turn, sApprox, sector: Math.min(3, Math.floor(sApprox / (lap / 3)) + 1) };
}).sort((a, b) => a.sApprox - b.sApprox);

data.sectors = [0, 1, 2].map((i) => {
  const start = i * lap / 3;
  const end = (i + 1) * lap / 3;
  return { id: i + 1, startS: start, endS: end, gate: gateAt(start) };
});

const checkpointCount = data.checkpoints.length;
data.checkpoints = Array.from({ length: checkpointCount }, (_, i) => ({
  ...gateAt(i * lap / checkpointCount),
  id: i,
}));

data.spawnGrid = Array.from({ length: data.metadata.pitboxes }, (_, i) => {
  const s = lap - 11.6 - Math.floor(i / 2) * 8;
  const lateral = i % 2 === 0 ? 3.4 : -3.4;
  const sample = at(s);
  const position = sample.p.map((x, axis) => x + sample.r[axis] * lateral);
  const yawRad = Math.atan2(sample.t[0], sample.t[2]);
  return { slot: i + 1, s, lateral, position, yawRad, forward: sample.t };
});

data.pitLane.entryS = wrap(data.pitLane.entryS);
data.pitLane.exitS = wrap(data.pitLane.exitS);
data.drsZones = data.drsZones.map((zone) => {
  const detection = wrap(zone.detection * lap) / lap;
  const start = wrap(zone.start * lap) / lap;
  let end = wrap(zone.end * lap) / lap;
  if (end <= start) end += 1;
  return { ...zone, detection, start, end };
});
data.cameras = data.cameras.map((camera) => ({
  ...camera,
  inPoint: wrap(camera.inPoint * lap) / lap,
  outPoint: wrap(camera.outPoint * lap) / lap,
})).sort((a, b) => a.inPoint - b.inPoint);

for (const key of ["racingLine", "racingLineGt3"]) {
  const line = data.metadata[key];
  if (!line?.brakingZones) continue;
  line.brakingZones = line.brakingZones.flatMap((zone) => {
    const start = wrap(zone.startS);
    const length = zone.endS - zone.startS;
    const end = start + length;
    if (end <= lap) return [{ ...zone, startS: start, endS: end }];
    return [
      { ...zone, startS: start, endS: lap },
      { ...zone, startS: 0, endS: end - lap },
    ];
  }).sort((a, b) => a.startS - b.startS);
}

writeFileSync(path, JSON.stringify(data));
console.log(`Silverstone start line moved to ${startS.toFixed(1)} m after T9; pit entry ${data.pitLane.entryS.toFixed(1)} m, exit ${data.pitLane.exitS.toFixed(1)} m.`);
