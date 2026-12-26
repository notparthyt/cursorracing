/**
 * Compact chunked typed-array ring of car poses for instant & full-race replays (up to 20+ min).
 * Frames are allocated lazily in 512-frame chunks (zero GC pressure, 84 B/car/frame) and played
 * back smoothly interpolated at any session time inside the buffered window.
 */
import * as THREE from "three";
import type { CarTelemetry } from "@/types/f1";
import type { ReplayCarState, ReplayFrame } from "./lap-types";
import { nlerpQuat } from "./lap-recorder";
import { CRASH_WORDS, detachedParts, packCrashDamage, unpackCrashDamage, type CrashDebrisEvent, type CrashPart } from './crash-record';

export interface ReplayBufferOptions {
  /** Seconds of history kept (default 1800 = 30 minutes) */
  maxSeconds?: number;
  /** Frames per second stored (default 20) */
  hz?: number;
  /**
   * Most cars recorded side by side (default 32: an online grid of 16 with room for players who leave and come back
   * under a new id). A car whose recording has scrolled out of the window gives its column to the next newcomer; with
   * every column still in the window, a newcomer is not recorded.
   */
  maxCars?: number;
}

export interface ReplayLapMarker {
  lap: number;
  timeS: number;
}

export interface ReplayHighlight {
  timeS: number;
  kind: "overtake" | "incident" | "best-lap" | "pace" | "moment" | "race-finish";
  title: string;
  score: number;
  focusCarId: string;
}

export interface ReplayHighlightClip {
  startS: number;
  endS: number;
  highlight: ReplayHighlight;
  opening?: boolean;
}

export const MIN_HIGHLIGHT_EXPORT_SECONDS = 240;
export const MAX_HIGHLIGHT_EXPORT_SECONDS = 480;
export const HIGHLIGHT_OPENING_SECONDS = 60;

/** Plans a 4–8 minute race reel that starts with an uninterrupted opening and preserves featured events. */
export function replayHighlightExportPlan(
  highlights: readonly ReplayHighlight[],
  startS: number,
  endS: number,
  raceStartS = startS,
  lapOneEndS?: number
): ReplayHighlightClip[] | null {
  const openingStartS = Math.max(startS, Math.min(endS, raceStartS));
  if (endS - openingStartS < MIN_HIGHLIGHT_EXPORT_SECONDS) return null;

  const openingEndS = Math.min(endS, Math.max(openingStartS + HIGHLIGHT_OPENING_SECONDS, lapOneEndS ?? 0));
  const opening: ReplayHighlightClip = {
    startS: openingStartS,
    endS: openingEndS,
    opening: true,
    highlight: {
      timeS: openingStartS + HIGHLIGHT_OPENING_SECONDS / 2,
      kind: "moment",
      title: "Race start · Lap 1",
      score: 32,
      focusCarId: "player",
    },
  };

  const mergeClips = (clips: ReplayHighlightClip[]): ReplayHighlightClip[] => {
    const openingClip = clips.find((clip) => clip.opening);
    const ordered = clips.filter((clip) => !clip.opening).sort((a, b) => a.startS - b.startS);
    const merged: ReplayHighlightClip[] = [];
    for (const clip of ordered) {
      const previous = merged[merged.length - 1];
      if (previous && clip.startS <= previous.endS + 0.1) {
        previous.endS = Math.max(previous.endS, clip.endS);
        if (clip.highlight.score > previous.highlight.score) previous.highlight = clip.highlight;
      } else {
        merged.push({ ...clip });
      }
    }
    return openingClip ? [openingClip, ...merged] : merged;
  };

  const eventClips = (marginS: number): ReplayHighlightClip[] =>
    highlights
      .filter((highlight) => highlight.kind !== "moment" && highlight.timeS >= openingEndS)
      .map((highlight) => ({
        startS: Math.max(openingEndS, highlight.timeS - marginS),
        endS: Math.min(endS, highlight.timeS + marginS),
        highlight,
      }))
      .filter((clip) => clip.endS - clip.startS >= 1);

  let clips = mergeClips([opening, ...eventClips(5)]);
  const clipDuration = () => clips.reduce((total, clip) => total + clip.endS - clip.startS, 0);
  if (clipDuration() > MAX_HIGHLIGHT_EXPORT_SECONDS) clips = mergeClips([opening, ...eventClips(2.5)]);
  if (clipDuration() > MAX_HIGHLIGHT_EXPORT_SECONDS) return null;

  for (const highlight of highlights
    .filter((item) => item.kind === "moment" && item.timeS >= openingEndS && item.timeS < endS)
    .sort((a, b) => b.score - a.score)) {
    if (clipDuration() >= MIN_HIGHLIGHT_EXPORT_SECONDS) break;
    const start = Math.max(openingEndS, highlight.timeS - 8);
    const end = Math.min(endS, highlight.timeS + 8);
    if (!clips.some((clip) => start < clip.endS && end > clip.startS)) {
      clips = mergeClips([...clips, { startS: start, endS: end, highlight }]);
    }
  }

  while (clipDuration() < MIN_HIGHLIGHT_EXPORT_SECONDS) {
    const ordered = [...clips].sort((a, b) => a.startS - b.startS);
    const gaps: { startS: number; endS: number }[] = [];
    let cursor = openingEndS;
    for (const clip of ordered) {
      if (clip.opening || clip.endS <= openingEndS) continue;
      const gapStart = Math.max(cursor, openingEndS);
      if (clip.startS > gapStart) gaps.push({ startS: gapStart, endS: clip.startS });
      cursor = Math.max(cursor, clip.endS);
    }
    if (cursor < endS) gaps.push({ startS: cursor, endS });
    const gap = gaps.sort((a, b) => b.endS - b.startS - (a.endS - a.startS))[0];
    if (!gap || gap.endS - gap.startS < 1) return null;
    const duration = Math.min(24, MIN_HIGHLIGHT_EXPORT_SECONDS - clipDuration(), gap.endS - gap.startS);
    const start = gap.startS + (gap.endS - gap.startS - duration) / 2;
    clips = mergeClips([
      ...clips,
      {
        startS: start,
        endS: start + duration,
        highlight: {
          timeS: start + duration / 2,
          kind: "moment",
          title: "Race moment",
          score: 20,
          focusCarId: "player",
        },
      },
    ]);
    if (clipDuration() > MAX_HIGHLIGHT_EXPORT_SECONDS) return null;
  }

  return clips.sort((a, b) => a.startS - b.startS);
}

export interface ReplayWingEvent {
  timeS: number;
  wing: "front" | "rear";
  open: boolean;
}

const DEFAULT_MAX_SECONDS = 1800;
const DEFAULT_HZ = 20;
const DEFAULT_MAX_CARS = 32;
/** Tolerance so frames pushed exactly 1/hz apart are not dropped by float error (s) */
const TIME_EPS_S = 1e-6;
/** 512 frames per lazily-allocated chunk (~25.6 s at 20 Hz) */
const CHUNK_SHIFT = 9;
const CHUNK_SIZE = 1 << CHUNK_SHIFT;
const CHUNK_MASK = CHUNK_SIZE - 1;
/** The flag word packs pit, driving aids, warnings and pit-lane state */
const CRASH_AT = 21;
const CAR_STRIDE = CRASH_AT + CRASH_WORDS;
const FLAG_PIT = 1;
const FLAG_DRS_OPEN = 2;
const FLAG_ERS_DEPLOYING = 4;
const FLAG_YELLOW_LIGHTS = 8;
const FLAG_PIT_PHASE_MASK = 48;
const FLAG_PIT_PHASE_IN = 16;
const FLAG_PIT_PHASE_SERVICE = 32;
const FLAG_PIT_PHASE_OUT = 48;
const FLAG_PIT_LIMIT_ZONE = 64;
const FLAG_PIT_AT_BOX = 128;
const FLAG_PIT_TRAFFIC_AHEAD = 256;
const FLAG_HAS_PIT_LANE = 512;

interface ReplayChunk {
  times: Float64Array;
  carCols: number;
  data: Float32Array;
}

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;

function blendPitLane(
  a: ReplayCarState["pitLane"],
  b: ReplayCarState["pitLane"],
  f: number
): ReplayCarState["pitLane"] {
  const selected = f < 0.5 ? a : b;
  if (!selected || !a || !b) return selected;
  const progressA = a.serviceProgress ?? b.serviceProgress;
  const progressB = b.serviceProgress ?? a.serviceProgress;
  return {
    ...selected,
    laneM: lerp(a.laneM, b.laneM, f),
    offsetM: lerp(a.offsetM, b.offsetM, f),
    ...(progressA !== undefined && progressB !== undefined
      ? { serviceProgress: lerp(progressA, progressB, f) }
      : {}),
  };
}

/** Interpolates two poses of the same car: scalars linear, orientation nlerp, gear from the earlier */
function blendCar(a: ReplayCarState, b: ReplayCarState, f: number): ReplayCarState {
  const q = nlerpQuat(a, b, f);
  const pitLane = blendPitLane(a.pitLane, b.pitLane, f);
  return {
    id: a.id,
    x: lerp(a.x, b.x, f),
    y: lerp(a.y, b.y, f),
    z: lerp(a.z, b.z, f),
    qx: q.qx,
    qy: q.qy,
    qz: q.qz,
    qw: q.qw,
    speedKmh: lerp(a.speedKmh, b.speedKmh, f),
    steer: lerp(a.steer, b.steer, f),
    throttle: lerp(a.throttle, b.throttle, f),
    brake: lerp(a.brake, b.brake, f),
    gear: a.gear,
    rpm: lerp(a.rpm, b.rpm, f),
    crashDamage: f < 0.5 ? a.crashDamage : b.crashDamage,
    // `s` interpolates cleanly within a lap, and snaps to the nearer frame when wrapping across the start/finish line
    ...(a.s !== undefined && b.s !== undefined
      ? { s: Math.abs(b.s - a.s) < 500 ? lerp(a.s, b.s, f) : f < 0.5 ? a.s : b.s }
      : a.s !== undefined
        ? { s: a.s }
        : b.s !== undefined
          ? { s: b.s }
          : {}),
    ...(a.lap !== undefined || b.lap !== undefined ? { lap: f < 0.5 ? (a.lap ?? b.lap) : (b.lap ?? a.lap) } : {}),
    ...((f < 0.5 ? a.outLap : b.outLap) ? { outLap: true } : {}),
    ...((f < 0.5 ? a.pit : b.pit) ? { pit: true } : {}),
    ...(pitLane ? { pitLane } : {}),
    drsOpen: f < 0.5 ? a.drsOpen === true : b.drsOpen === true,
    ersDeploying: f < 0.5 ? a.ersDeploying === true : b.ersDeploying === true,
    yellowLights: f < 0.5 ? a.yellowLights === true : b.yellowLights === true,
    ...(a.distM !== undefined && b.distM !== undefined
      ? { distM: lerp(a.distM, b.distM, f) }
      : a.distM !== undefined
        ? { distM: a.distM }
        : b.distM !== undefined
          ? { distM: b.distM }
          : {}),
  };
}

export class ReplayBuffer {
  private readonly capacity: number;
  private readonly minIntervalS: number;
  private readonly maxCars: number;
  private readonly chunks = new Map<number, ReplayChunk>();
  private readonly carIdsList: string[] = [];
  private readonly carIdToCol = new Map<string, number>();
  /** Earliest and latest sequence indices where each car column had a valid sample */
  private readonly carFirstSeq: number[] = [];
  private readonly carLastSeq: number[] = [];
  private readonly recordedWingEvents: ReplayWingEvent[] = [];
  private readonly crashEvents = new Map<string, CrashDebrisEvent[]>();
  private readonly lastDetached = new Map<string, Set<CrashPart>>();
  private wingBaseState = { frontOpen: false, rearOpen: false };
  private wingCurrentState = { frontOpen: false, rearOpen: false };
  /** Monotonic sequence index of the oldest stored frame */
  private headSeq = 0;
  /** Monotonic sequence index of the next frame to write (`count = tailSeq - headSeq`) */
  private tailSeq = 0;

  constructor(opts: ReplayBufferOptions = {}) {
    const maxSeconds = opts.maxSeconds !== undefined && opts.maxSeconds > 0 ? opts.maxSeconds : DEFAULT_MAX_SECONDS;
    const hz = opts.hz !== undefined && opts.hz > 0 ? opts.hz : DEFAULT_HZ;
    this.capacity = Math.ceil(maxSeconds * hz) + 1;
    this.minIntervalS = 1 / hz;
    this.maxCars = opts.maxCars !== undefined && opts.maxCars >= 1 ? Math.floor(opts.maxCars) : DEFAULT_MAX_CARS;
  }

  crashEventsFor(id: string): readonly CrashDebrisEvent[] { return this.crashEvents.get(id) ?? []; }

  private recordCrashEvents(tS: number, cars: readonly ReplayCarState[]): void {
    for (const car of cars) {
      const parts = detachedParts(car.crashDamage);
      const previous = this.lastDetached.get(car.id);
      if (parts.length) {
        for (const part of parts) {
          if (previous?.has(part)) continue;
          const velocity = this.count ? this.velocityAt(this.endS, car.id) : new THREE.Vector3();
          if (velocity.lengthSq() < 0.01) {
            velocity.set(0, 0, car.speedKmh / 3.6).applyQuaternion(new THREE.Quaternion(car.qx, car.qy, car.qz, car.qw));
          }
          const events = this.crashEvents.get(car.id) ?? [];
          events.push({ timeS: tS, part, position: [car.x, car.y, car.z], rotation: [car.qx, car.qy, car.qz, car.qw], velocity: [velocity.x, velocity.y, velocity.z] });
          this.crashEvents.set(car.id, events);
        }
        this.lastDetached.set(car.id, new Set(parts));
      } else this.lastDetached.delete(car.id);
    }
  }

  /** Records a frame (ignored if less than 1/hz after the previous one, or if tS goes backwards — then clear() first) */
  push(tS: number, cars: readonly ReplayCarState[]): void {
    if (!Number.isFinite(tS)) return;
    if (this.count > 0) {
      const last = this.endS;
      if (tS < last) return;
      if (tS - last < this.minIntervalS - TIME_EPS_S) return;
    }
    this.recordCrashEvents(tS, cars);

    const seq = this.tailSeq;
    // The cars already recorded hold their columns for this frame first, so a newcomer never takes one of theirs
    for (let i = 0; i < cars.length; i++) {
      const col = this.carIdToCol.get(cars[i].id);
      if (col !== undefined) this.claim(col, seq);
    }
    for (let i = 0; i < cars.length; i++) {
      const id = cars[i].id;
      if (!this.carIdToCol.has(id)) this.register(id, seq);
    }

    const key = seq >>> CHUNK_SHIFT;
    const off = seq & CHUNK_MASK;
    const neededCols = Math.max(1, this.carIdsList.length);
    let chunk = this.chunks.get(key);
    if (!chunk) {
      const data = new Float32Array(CHUNK_SIZE * neededCols * CAR_STRIDE);
      data.fill(Number.NaN);
      chunk = { times: new Float64Array(CHUNK_SIZE), carCols: neededCols, data };
      this.chunks.set(key, chunk);
    } else if (chunk.carCols < neededCols) {
      // Grow just the active tail chunk when a new car joins mid-chunk
      const oldCols = chunk.carCols;
      const nextData = new Float32Array(CHUNK_SIZE * neededCols * CAR_STRIDE);
      nextData.fill(Number.NaN);
      const oldStride = oldCols * CAR_STRIDE;
      const newStride = neededCols * CAR_STRIDE;
      for (let f = 0; f < off; f++) {
        nextData.set(chunk.data.subarray(f * oldStride, f * oldStride + oldStride), f * newStride);
      }
      chunk.data = nextData;
      chunk.carCols = neededCols;
    } else {
      // Clear this frame slot in case a previous truncateAfter left stale car entries in it
      const frameStride = chunk.carCols * CAR_STRIDE;
      const start = off * frameStride;
      chunk.data.fill(Number.NaN, start, start + frameStride);
    }

    chunk.times[off] = tS;
    const frameBase = off * chunk.carCols * CAR_STRIDE;
    const data = chunk.data;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const col = this.carIdToCol.get(c.id);
      // Over the cap with every column still in the window: this car is not recorded
      if (col === undefined) continue;
      const o = frameBase + col * CAR_STRIDE;
      data[o] = c.x;
      data[o + 1] = c.y;
      data[o + 2] = c.z;
      data[o + 3] = c.qx;
      data[o + 4] = c.qy;
      data[o + 5] = c.qz;
      data[o + 6] = c.qw;
      data[o + 7] = c.speedKmh;
      data[o + 8] = c.steer;
      data[o + 9] = c.throttle;
      data[o + 10] = c.brake;
      data[o + 11] = c.gear;
      data[o + 12] = c.rpm;
      data[o + 13] = c.s ?? Number.NaN;
      data[o + 14] = c.outLap ? -1 : (c.lap ?? Number.NaN);
      data[o + 15] = c.distM ?? Number.NaN;
      const pitLane = c.pitLane;
      const hasPitLane = Boolean(
        pitLane && Number.isFinite(pitLane.laneM) && Number.isFinite(pitLane.offsetM)
      );
      data[o + 17] = hasPitLane && pitLane ? pitLane.laneM : Number.NaN;
      data[o + 18] = hasPitLane && pitLane ? pitLane.offsetM : Number.NaN;
      data[o + 19] = pitLane?.serviceProgress !== undefined && Number.isFinite(pitLane.serviceProgress)
        ? pitLane.serviceProgress
        : Number.NaN;
      data[o + 20] = pitLane?.boxIndex !== undefined && Number.isFinite(pitLane.boxIndex)
        ? pitLane.boxIndex
        : Number.NaN;
      data[o + 16] =
        (c.pit || hasPitLane ? FLAG_PIT : 0) |
        (c.drsOpen ? FLAG_DRS_OPEN : 0) |
        (c.ersDeploying ? FLAG_ERS_DEPLOYING : 0) |
        (c.yellowLights ? FLAG_YELLOW_LIGHTS : 0) |
        (hasPitLane ? FLAG_HAS_PIT_LANE : 0) |
        (pitLane?.phase === "in" ? FLAG_PIT_PHASE_IN : 0) |
        (pitLane?.phase === "service" ? FLAG_PIT_PHASE_SERVICE : 0) |
        (pitLane?.phase === "out" ? FLAG_PIT_PHASE_OUT : 0) |
        (pitLane?.inLimitZone ? FLAG_PIT_LIMIT_ZONE : 0) |
        (pitLane?.atBox ? FLAG_PIT_AT_BOX : 0) |
        (pitLane?.trafficAhead ? FLAG_PIT_TRAFFIC_AHEAD : 0);
      packCrashDamage(data, o + CRASH_AT, c.crashDamage);
    }

    this.tailSeq++;
    if (this.count > this.capacity) {
      const oldHeadKey = this.headSeq >>> CHUNK_SHIFT;
      this.headSeq++;
      const newHeadKey = this.headSeq >>> CHUNK_SHIFT;
      if (newHeadKey !== oldHeadKey) this.chunks.delete(oldHeadKey);
    }
    this.pruneWingEvents();
  }

  /** Marks a car's column as written at `seq` */
  private claim(col: number, seq: number): void {
    if (seq < this.carFirstSeq[col]) this.carFirstSeq[col] = seq;
    this.carLastSeq[col] = seq;
  }

  /**
   * Gives a newly seen car a column, claimed at `seq`: one whose car's recording has scrolled out of the window (or was
   * truncated away), else a new one while under `maxCars`. Returns false when every column is still in use.
   */
  private register(id: string, seq: number): boolean {
    let col = -1;
    for (let i = 0; i < this.carIdsList.length; i++) {
      if (this.carLastSeq[i] < this.headSeq) {
        col = i;
        break;
      }
    }
    if (col >= 0) {
      // The old car's samples all lie before the window (never read again), and its column is empty from there on
      this.carIdToCol.delete(this.carIdsList[col]);
      this.carIdsList[col] = id;
      this.carFirstSeq[col] = Number.POSITIVE_INFINITY;
      this.carLastSeq[col] = -1;
    } else if (this.carIdsList.length < this.maxCars) {
      col = this.carIdsList.length;
      this.carIdsList.push(id);
      this.carFirstSeq.push(Number.POSITIVE_INFINITY);
      this.carLastSeq.push(-1);
    } else {
      return false;
    }
    this.carIdToCol.set(id, col);
    this.claim(col, seq);
    return true;
  }

  clear(): void {
    this.crashEvents.clear();
    this.lastDetached.clear();
    this.chunks.clear();
    this.carIdsList.length = 0;
    this.carIdToCol.clear();
    this.carFirstSeq.length = 0;
    this.carLastSeq.length = 0;
    this.headSeq = 0;
    this.tailSeq = 0;
    this.resetWingEvents();
  }

  /**
   * Drops every frame newer than tS (a flashback drives on from there: what was recorded after it never happened).
   * The frame at tS itself, or the one just before it, stays, so the replay picks up where the car was put back.
   */
  truncateAfter(tS: number): void {
    if (Number.isNaN(tS)) return;
    while (this.count > 0 && this.timeAtIndex(this.count - 1) > tS + TIME_EPS_S) {
      this.tailSeq--;
    }
    this.lastDetached.clear();
    for (const [id, events] of this.crashEvents) {
      const kept = events.filter(e => e.timeS <= tS + TIME_EPS_S);
      if (kept.length) this.crashEvents.set(id, kept); else this.crashEvents.delete(id);
    }
    if (this.count) for (const car of this.frameAt(this.endS)?.cars ?? []) {
      this.lastDetached.set(car.id, new Set(detachedParts(car.crashDamage)));
    }
    if (this.count === 0) {
      this.chunks.clear();
      this.headSeq = 0;
      this.tailSeq = 0;
      for (let col = 0; col < this.carIdsList.length; col++) {
        this.carFirstSeq[col] = Number.POSITIVE_INFINITY;
        this.carLastSeq[col] = -1;
      }
      this.resetWingEvents();
    } else {
      const maxKey = (this.tailSeq - 1) >>> CHUNK_SHIFT;
      for (const k of this.chunks.keys()) {
        if (k > maxKey) this.chunks.delete(k);
      }
      // Refresh lastSeq for any car whose last recorded frame was truncated away
      for (let col = 0; col < this.carIdsList.length; col++) {
        if (this.carLastSeq[col] < this.tailSeq) continue;
        let found = -1;
        for (let seq = this.tailSeq - 1; seq >= this.headSeq; seq--) {
          const chunk = this.chunks.get(seq >>> CHUNK_SHIFT);
          if (!chunk || col >= chunk.carCols) continue;
          const off = seq & CHUNK_MASK;
          if (!Number.isNaN(chunk.data[(off * chunk.carCols + col) * CAR_STRIDE])) {
            found = seq;
            break;
          }
        }
        this.carLastSeq[col] = found;
        if (found < 0) this.carFirstSeq[col] = Number.POSITIVE_INFINITY;
      }
      while (this.recordedWingEvents.length > 0) {
        const last = this.recordedWingEvents[this.recordedWingEvents.length - 1];
        if (last.timeS <= tS + TIME_EPS_S) break;
        this.recordedWingEvents.pop();
      }
      this.pruneWingEvents();
      this.wingCurrentState = this.wingStateAt(tS);
    }
  }

  /** Records front/rear flap edges at simulation-tick cadence, independently of the 20 Hz pose samples. */
  recordWingState(timeS: number, frontOpen: boolean, rearOpen: boolean): void {
    if (!Number.isFinite(timeS)) return;
    const last = this.recordedWingEvents[this.recordedWingEvents.length - 1];
    if (last && timeS < last.timeS - TIME_EPS_S) {
      throw new RangeError("ReplayBuffer: wing event time moved backwards without truncating the replay");
    }

    const next = { frontOpen, rearOpen };
    if (next.frontOpen !== this.wingCurrentState.frontOpen) {
      this.recordedWingEvents.push({ timeS, wing: "front", open: next.frontOpen });
    }
    if (next.rearOpen !== this.wingCurrentState.rearOpen) {
      this.recordedWingEvents.push({ timeS, wing: "rear", open: next.rearOpen });
    }
    this.wingCurrentState = next;
  }

  /** Wing transitions still inside the retained pose window, ordered by their simulation timestamp. */
  wingEvents(): readonly ReplayWingEvent[] {
    const start = this.startS;
    const end = this.endS;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return [];
    return this.recordedWingEvents
      .filter((event) => event.timeS >= start - TIME_EPS_S && event.timeS <= end + TIME_EPS_S)
      .map((event) => ({ ...event }));
  }

  /** The recorded flap state at an exact replay timestamp. */
  wingStateAt(timeS: number): { frontOpen: boolean; rearOpen: boolean } {
    const state = { ...this.wingBaseState };
    if (!Number.isFinite(timeS)) return state;
    for (const event of this.recordedWingEvents) {
      if (event.timeS > timeS + TIME_EPS_S) break;
      if (event.wing === "front") state.frontOpen = event.open;
      else state.rearOpen = event.open;
    }
    return state;
  }

  private pruneWingEvents(): void {
    if (this.count === 0) return;
    const start = this.startS;
    while (this.recordedWingEvents.length > 0 && this.recordedWingEvents[0].timeS < start - TIME_EPS_S) {
      const event = this.recordedWingEvents.shift()!;
      if (event.wing === "front") this.wingBaseState.frontOpen = event.open;
      else this.wingBaseState.rearOpen = event.open;
    }
  }

  private resetWingEvents(): void {
    this.recordedWingEvents.length = 0;
    this.wingBaseState = { frontOpen: false, rearOpen: false };
    this.wingCurrentState = { frontOpen: false, rearOpen: false };
  }

  private get count(): number {
    return this.tailSeq - this.headSeq;
  }

  /** Session time of the oldest frame (NaN when empty) */
  get startS(): number {
    return this.count > 0 ? this.timeAtIndex(0) : Number.NaN;
  }

  /** Session time of the newest frame (NaN when empty) */
  get endS(): number {
    return this.count > 0 ? this.timeAtIndex(this.count - 1) : Number.NaN;
  }

  get durationS(): number {
    return this.count > 0 ? this.endS - this.startS : 0;
  }

  get frameCount(): number {
    return this.count;
  }

  /** Car columns allocated (each costs `CAR_STRIDE` floats per frame in every chunk made since it was added) */
  get carColumns(): number {
    return this.carIdsList.length;
  }

  /** Bytes held by the recorded chunks */
  get byteLength(): number {
    let bytes = 0;
    for (const chunk of this.chunks.values()) bytes += chunk.times.byteLength + chunk.data.byteLength;
    return bytes;
  }

  /** Ordered list of car IDs recorded anywhere in the retained window ("player" first when present) */
  carIds(): readonly string[] {
    if (this.count === 0) return [];
    const present: string[] = [];
    for (let col = 0; col < this.carIdsList.length; col++) {
      if (this.carLastSeq[col] >= this.headSeq && this.carFirstSeq[col] < this.tailSeq) {
        present.push(this.carIdsList[col]);
      }
    }
    present.sort((a, b) => (a === "player" ? -1 : b === "player" ? 1 : a.localeCompare(b)));
    return present;
  }

  /** Lap transitions for `"player"` across the buffered window, for timeline markers */
  lapMarkers(): ReplayLapMarker[] {
    const col = this.carIdToCol.get("player");
    if (col === undefined || this.count === 0) return [];
    const out: ReplayLapMarker[] = [];
    let lastLap = -1;
    // Scan in ~0.5 s steps to stay O(duration) and instant even for 30-minute replays
    const step = Math.max(1, Math.round(0.5 / this.minIntervalS));
    for (let i = 0; i < this.count; i += step) {
      const seq = this.headSeq + i;
      const chunk = this.chunks.get(seq >>> CHUNK_SHIFT);
      if (!chunk || col >= chunk.carCols) continue;
      const off = seq & CHUNK_MASK;
      const lap = chunk.data[off * chunk.carCols * CAR_STRIDE + col * CAR_STRIDE + 14];
      if (!Number.isNaN(lap) && lap > 0 && lap !== lastLap) {
        // Refine exact transition frame backwards inside the last step (including the first detected lap when i > 0)
        let exact = i;
        while (exact > Math.max(0, i - step)) {
          const pSeq = this.headSeq + exact - 1;
          const pChunk = this.chunks.get(pSeq >>> CHUNK_SHIFT);
          if (!pChunk || col >= pChunk.carCols) break;
          const pLap = pChunk.data[(pSeq & CHUNK_MASK) * pChunk.carCols * CAR_STRIDE + col * CAR_STRIDE + 14];
          if (pLap !== lap) break;
          exact--;
        }
        out.push({ lap: Math.round(lap), timeS: this.timeAtIndex(exact) });
        lastLap = lap;
      }
    }
    return out;
  }

  /** Ranks notable race moments from sampled replay frames for automatic highlight reels. */
  highlights(limit = 14): ReplayHighlight[] {
    if (this.count < 2 || limit <= 0) return [];
    const candidates: ReplayHighlight[] = [];
    let previousPlayerLap: number | undefined;
    let lapStartedAt = this.startS;
    let bestLapMs = Number.POSITIVE_INFINITY;
    let fastestPlayer: { timeS: number; speedKmh: number } | null = null;
    let lastCleanDriveS = Number.NEGATIVE_INFINITY;
    const previousYellow = new Set<string>();
    const previousPairGaps = new Map<string, number>();
    const sampleStep = Math.max(1, Math.round(0.1 / this.minIntervalS));

    for (let i = 0; i < this.count; i += sampleStep) {
      const timeS = this.timeAtIndex(i);
      const frame = this.frameAt(timeS);
      if (!frame) continue;
      const player = frame.cars.find((car) => car.id === "player");
      if (player) {
        if (player.lap !== undefined && previousPlayerLap !== undefined && player.lap > previousPlayerLap) {
          if (previousPlayerLap === 0) {
            lapStartedAt = timeS;
          } else {
            const lapMs = (timeS - lapStartedAt) * 1000;
            if (lapMs > 0 && lapMs < bestLapMs) {
              bestLapMs = lapMs;
              candidates.push({
                timeS,
                kind: "best-lap",
                title: `Best lap · ${Math.round(lapMs / 1000)} s`,
                score: 125,
                focusCarId: "player",
              });
            }
            lapStartedAt = timeS;
          }
        }
        if (player.lap !== undefined) previousPlayerLap = player.lap;
        if (player.speedKmh >= 280 && (!fastestPlayer || player.speedKmh > fastestPlayer.speedKmh)) {
          fastestPlayer = { timeS, speedKmh: player.speedKmh };
        }
        if (
          timeS - lastCleanDriveS >= 15 &&
          player.speedKmh >= 160 &&
          player.throttle >= 0.9 &&
          player.brake <= 0.05 &&
          Math.abs(player.steer) <= 0.08 &&
          !player.yellowLights
        ) {
          lastCleanDriveS = timeS;
          candidates.push({
            timeS,
            kind: "pace",
            title: "Perfect drive · Smooth full throttle",
            score: 55,
            focusCarId: "player",
          });
        }
      }

      const currentYellow = new Set<string>();
      for (const car of frame.cars) {
        if (car.yellowLights) {
          currentYellow.add(car.id);
          if (!previousYellow.has(car.id)) {
            candidates.push({
              timeS,
              kind: "incident",
              title: `Crash / contact · ${car.id === "player" ? "Player" : car.id.slice(3)}`,
              score: 100,
              focusCarId: car.id,
            });
          }
        }
      }

      const ordered = frame.cars.filter((car) => car.distM !== undefined);
      for (let a = 0; a < ordered.length; a++) {
        for (let b = a + 1; b < ordered.length; b++) {
          const first = ordered[a];
          const second = ordered[b];
          const key = `${first.id}|${second.id}`;
          const gap = first.distM! - second.distM!;
          const priorGap = previousPairGaps.get(key);
          if (priorGap !== undefined && priorGap * gap < 0 && Math.max(Math.abs(priorGap), Math.abs(gap)) < 45) {
            const passer = gap > 0 ? first : second;
            const passed = gap > 0 ? second : first;
            const rank = ordered.filter((car) => car.distM! > passer.distM!).length + 1;
            candidates.push({
              timeS,
              kind: "overtake",
              title: `Overtake · ${passer.id === "player" ? "Player" : passer.id.slice(3)} passes ${passed.id === "player" ? "Player" : passed.id.slice(3)} · P${rank}`,
              score: 80 + (passer.id === "player" || passed.id === "player" ? 20 : 0),
              focusCarId: passer.id,
            });
          }
          previousPairGaps.set(key, gap);
        }
      }
      previousYellow.clear();
      for (const id of currentYellow) previousYellow.add(id);
    }

    const momentCount = this.durationS >= 30 ? Math.min(8, Math.floor(this.durationS / 20)) : 0;
    for (let i = 0; i < momentCount; i++) {
      const timeS = this.startS + (this.durationS * (i + 1)) / (momentCount + 1);
      const player = this.frameAt(timeS)?.cars.find((car) => car.id === "player");
      if (!player || player.speedKmh < 15) continue;
      candidates.push({
        timeS,
        kind: "moment",
        title: player.lap === undefined ? "Race moment" : `Race moment · lap ${player.lap}`,
        score: 32,
        focusCarId: "player",
      });
    }

    if (fastestPlayer) {
      candidates.push({
        timeS: fastestPlayer.timeS,
        kind: "pace",
        title: `Fastest run · ${Math.round(fastestPlayer.speedKmh)} km/h`,
        score: 50 + fastestPlayer.speedKmh / 20,
        focusCarId: "player",
      });
    }

    const ranked = candidates.sort((a, b) => b.score - a.score || a.timeS - b.timeS);
    const moments = ranked.filter((candidate) => candidate.kind === "moment");
    const events = ranked.filter((candidate) => candidate.kind === "overtake" || candidate.kind === "incident");
    const selected: ReplayHighlight[] = [...events];
    const momentSlots = limit >= 3 ? Math.min(3, Math.ceil(limit / 4), moments.length) : 0;
    const otherSlotLimit = Math.max(0, limit - events.length - momentSlots);
    const selectionLimit = events.length + momentSlots + otherSlotLimit;
    const addDistinct = (candidate: ReplayHighlight) => {
      if (selected.some((item) => item.kind === candidate.kind && Math.abs(item.timeS - candidate.timeS) < 12)) return false;
      selected.push(candidate);
      return true;
    };

    const otherHighlights = ranked.filter(
      (item) => item.kind !== "moment" && item.kind !== "overtake" && item.kind !== "incident"
    );
    for (const candidate of otherHighlights) {
      if (selected.length >= events.length + otherSlotLimit) break;
      addDistinct(candidate);
    }

    let addedMoments = 0;
    for (const candidate of moments) {
      if (addedMoments >= momentSlots || selected.length >= selectionLimit) break;
      if (addDistinct(candidate)) addedMoments++;
    }
    if (selected.length < selectionLimit) {
      for (const candidate of [...otherHighlights, ...moments]) {
        if (selected.length >= selectionLimit) break;
        addDistinct(candidate);
      }
    }
    return selected.sort((a, b) => a.timeS - b.timeS);
  }

  /**
   * Interpolated frame at tS clamped to [startS, endS]; null when empty.
   * Cars present in both neighbouring frames are interpolated (nlerp quaternions, linear scalars,
   * gear from the earlier frame); a car present in only one of them is taken from that frame as is.
   */
  frameAt(tS: number): ReplayFrame | null {
    if (this.count === 0 || Number.isNaN(tS)) return null;
    const tc = Math.min(Math.max(tS, this.startS), this.endS);

    const { lo, hi } = this.bracket(tc);
    const tA = this.timeAtIndex(lo);
    const tB = this.timeAtIndex(hi);
    const span = tB - tA;
    const f = span > 0 ? Math.min(Math.max((tc - tA) / span, 0), 1) : 0;

    const seqA = this.headSeq + lo;
    const seqB = this.headSeq + hi;
    const chunkA = this.chunks.get(seqA >>> CHUNK_SHIFT)!;
    const chunkB = this.chunks.get(seqB >>> CHUNK_SHIFT)!;
    const offA = seqA & CHUNK_MASK;
    const offB = seqB & CHUNK_MASK;
    const maxCols = Math.min(this.carIdsList.length, Math.max(chunkA.carCols, chunkB.carCols));
    const cars: ReplayCarState[] = [];

    for (let col = 0; col < maxCols; col++) {
      const carA = col < chunkA.carCols ? this.readCar(chunkA, offA, col) : null;
      const carB = col < chunkB.carCols ? this.readCar(chunkB, offB, col) : null;
      if (f <= 0) {
        if (carA) cars.push(carA);
      } else if (f >= 1) {
        if (carB) cars.push(carB);
      } else if (carA && carB) {
        cars.push(blendCar(carA, carB, f));
      } else if (carA) {
        cars.push(carA);
      } else if (carB) {
        cars.push(carB);
      }
    }
    return { t: tc, cars };
  }

  /** Finite-difference world velocity (m/s) of `carId` around `tS`, for chase & broadcast cameras during replay */
  velocityAt(tS: number, carId: string, out = new THREE.Vector3()): THREE.Vector3 {
    out.set(0, 0, 0);
    const col = this.carIdToCol.get(carId);
    if (col === undefined || this.count < 2 || Number.isNaN(tS)) return out;
    const tc = Math.min(Math.max(tS, this.startS), this.endS);
    const { lo, hi } = this.bracket(tc);
    const i0 = lo === hi && lo > 0 ? lo - 1 : lo;
    const i1 = lo === hi ? hi : hi;
    if (i0 === i1) return out;
    const dt = this.timeAtIndex(i1) - this.timeAtIndex(i0);
    if (!(dt > 1e-5)) return out;
    const seq0 = this.headSeq + i0;
    const seq1 = this.headSeq + i1;
    const c0 = this.chunks.get(seq0 >>> CHUNK_SHIFT);
    const c1 = this.chunks.get(seq1 >>> CHUNK_SHIFT);
    if (!c0 || !c1 || col >= c0.carCols || col >= c1.carCols) return out;
    const o0 = (seq0 & CHUNK_MASK) * c0.carCols * CAR_STRIDE + col * CAR_STRIDE;
    const o1 = (seq1 & CHUNK_MASK) * c1.carCols * CAR_STRIDE + col * CAR_STRIDE;
    const x0 = c0.data[o0];
    const x1 = c1.data[o1];
    if (Number.isNaN(x0) || Number.isNaN(x1)) return out;
    out.set(
      (x1 - x0) / dt,
      (c1.data[o1 + 1] - c0.data[o0 + 1]) / dt,
      (c1.data[o1 + 2] - c0.data[o0 + 2]) / dt
    );
    return out;
  }

  private bracket(tc: number): { lo: number; hi: number } {
    let lo = 0;
    let hi = this.count - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.timeAtIndex(mid) <= tc) lo = mid;
      else hi = mid;
    }
    return { lo, hi };
  }

  private timeAtIndex(i: number): number {
    const seq = this.headSeq + i;
    const chunk = this.chunks.get(seq >>> CHUNK_SHIFT);
    if (!chunk) throw new Error("ReplayBuffer: empty chunk inside stored range");
    return chunk.times[seq & CHUNK_MASK];
  }

  private readCar(chunk: ReplayChunk, off: number, col: number): ReplayCarState | null {
    const o = off * chunk.carCols * CAR_STRIDE + col * CAR_STRIDE;
    const d = chunk.data;
    const x = d[o];
    if (Number.isNaN(x)) return null;
    const s = d[o + 13];
    const lap = d[o + 14];
    const distM = d[o + 15];
    const flags = Math.round(d[o + 16]);
    const pitLaneM = d[o + 17];
    const pitOffsetM = d[o + 18];
    const pitServiceProgress = d[o + 19];
    const pitBoxIndex = d[o + 20];
    const pitPhaseFlags = flags & FLAG_PIT_PHASE_MASK;
    const pitLane = flags & FLAG_HAS_PIT_LANE
      ? {
          laneM: pitLaneM,
          offsetM: pitOffsetM,
          inLimitZone: (flags & FLAG_PIT_LIMIT_ZONE) !== 0,
          ...(pitPhaseFlags === FLAG_PIT_PHASE_IN
            ? { phase: "in" as const }
            : pitPhaseFlags === FLAG_PIT_PHASE_SERVICE
              ? { phase: "service" as const }
              : pitPhaseFlags === FLAG_PIT_PHASE_OUT
                ? { phase: "out" as const }
                : {}),
          ...((flags & FLAG_PIT_AT_BOX) !== 0 ? { atBox: true } : {}),
          ...(Number.isNaN(pitServiceProgress) ? {} : { serviceProgress: pitServiceProgress }),
          ...((flags & FLAG_PIT_TRAFFIC_AHEAD) !== 0 ? { trafficAhead: true } : {}),
          ...(Number.isNaN(pitBoxIndex) ? {} : { boxIndex: pitBoxIndex }),
        }
      : undefined;
    return {
      id: this.carIdsList[col],
      x,
      y: d[o + 1],
      z: d[o + 2],
      qx: d[o + 3],
      qy: d[o + 4],
      qz: d[o + 5],
      qw: d[o + 6],
      speedKmh: d[o + 7],
      steer: d[o + 8],
      throttle: d[o + 9],
      brake: d[o + 10],
      gear: Math.round(d[o + 11]),
      rpm: d[o + 12],
      crashDamage: unpackCrashDamage(d, o + CRASH_AT),
      ...(Number.isNaN(s) ? {} : { s }),
      ...(Number.isNaN(lap) ? {} : lap < 0 ? { lap: 0, outLap: true } : { lap: Math.round(lap) }),
      ...(Number.isNaN(distM) ? {} : { distM }),
      ...(flags & FLAG_PIT ? { pit: true } : {}),
      ...(pitLane ? { pitLane } : {}),
      drsOpen: (flags & FLAG_DRS_OPEN) !== 0,
      ersDeploying: (flags & FLAG_ERS_DEPLOYING) !== 0,
      yellowLights: (flags & FLAG_YELLOW_LIGHTS) !== 0,
    };
  }
}

/** Session flags checked before allowing a Flashback / rewind */
export interface FlashbackGate {
  raceKind: "practice" | "ai" | "mp";
  /** True when the AI race carries fixed Weekly Challenge rules */
  weeklyChallengeRace?: boolean;
  /** True when the Weekly Challenge Time Trial is active */
  timeTrialActive?: boolean;
  /** True when a Qualifying session is active */
  qualifyingActive?: boolean;
  /** True when connected to or in an online multiplayer room / lobby or other players are on track */
  inOnlineRoom?: boolean;
  /** Phase of an active AI race ("lights" | "racing" | "finished") */
  aiRacePhase?: "lights" | "racing" | "finished";
}

/**
 * Flashback / rewind is allowed ONLY in solo Practice and regular AI races (while racing).
 * Strictly disallowed in online multiplayer rooms/races, Weekly Challenge (Time Trial or AI race),
 * Qualifying, and before/after an AI race's active racing phase.
 */
export function canFlashback(gate: FlashbackGate): boolean {
  if (gate.raceKind === "mp") return false;
  if (gate.inOnlineRoom) return false;
  if (gate.timeTrialActive) return false;
  if (gate.weeklyChallengeRace) return false;
  if (gate.qualifyingActive) return false;
  if (gate.raceKind === "ai" && gate.aiRacePhase && gate.aiRacePhase !== "racing") return false;
  return gate.raceKind === "practice" || gate.raceKind === "ai";
}

/** Session flags checked before opening the instant / full-race replay */
export interface ReplayOpenGate {
  raceKind: "practice" | "ai" | "mp";
  /** In an online room or lobby, or sharing the circuit with remote players (`isInOnlineRoom`) */
  inOnlineRoom: boolean;
  /** The race's classification is out for the player (the results card's own condition, `race.results`) */
  classified: boolean;
  /** Seconds recorded (`ReplayBuffer.durationS`) */
  recordedS: number;
  /** On track (not in the menus) */
  onTrack: boolean;
}

/**
 * The replay opens offline (practice, an AI race, a career round) with at least a second recorded, and in an online
 * race only once it is over for the player: while it runs the car is driven live on the others' screens. Never in an
 * online room's practice or qualifying, where the car stays live for the others.
 */
export function canOpenReplay(gate: ReplayOpenGate): boolean {
  if (!gate.onTrack || !(gate.recordedS >= 1)) return false;
  if (gate.raceKind === "mp") return gate.classified;
  return !gate.inOnlineRoom;
}

/** How long an online race goes on being recorded after the player's flag, for the others' finishes (s) */
export const ONLINE_REPLAY_TAIL_S = 120;

/** What decides whether this frame goes into the replay */
export interface ReplayRecordGate {
  /** The player drives (not paused, in the menus or in a replay) */
  driving: boolean;
  /** On track and not in a replay (paused, the seat panel and a lost wheel included) */
  onTrack: boolean;
  /** The podium shot plays (its cars are posed, not racing) */
  podium: boolean;
  /** The cool-down lap after the player's flag */
  coolDown: boolean;
  /** An online race (absent offline) */
  online?: {
    /** Recorded seconds since the player's flag (null before it) */
    sinceFlagS: number | null;
    /** Everyone is classified */
    resultsFinal: boolean;
    /** The replay was opened since the flag: what happened while it played was not recorded */
    replayOpened: boolean;
  };
}

/**
 * Offline, every driving frame up to the player's flag (the field waits with a paused player, and the replay ends at
 * the flag). An online race goes on around the player: every frame on track is recorded, paused or under the podium
 * shot too (the player's car standing where it waits), so the others never jump across a gap; and after the flag it
 * is recorded on until they are all classified, for at most `ONLINE_REPLAY_TAIL_S`, and not again once a replay has
 * been watched (the cars would jump across what went unrecorded while it played).
 */
export function recordsReplayFrame(gate: ReplayRecordGate): boolean {
  const o = gate.online;
  if (o) {
    if (!gate.onTrack) return false;
    return !gate.coolDown || (!o.resultsFinal && !o.replayOpened && (o.sinceFlagS ?? 0) < ONLINE_REPLAY_TAIL_S);
  }
  if (!gate.driving || gate.podium) return false;
  return !gate.coolDown;
}

/** True when the player is in any multiplayer room/lobby or sharing the circuit with remote peers */
export function isInOnlineRoom(
  status: { mode: string; roomCode: string; state: string; connectedWebRtcPeers: number } | null | undefined,
  peersOnTrack: number
): boolean {
  if (peersOnTrack > 0) return true;
  if (!status) return false;
  if (status.connectedWebRtcPeers > 0) return true;
  if (status.roomCode.length > 0) return true;
  if (status.state === "signaling" || status.state === "connected") return true;
  return false;
}

/** Extracts a `restorePose` target (x, z, yawRad, speedMs, s, lapCount) from a recorded replay car state */
export function poseFromReplayCar(car: ReplayCarState): {
  x: number;
  z: number;
  yawRad: number;
  speedMs: number;
  s?: number;
  lapCount?: number;
  outLap?: boolean;
  pitLane?: boolean;
} {
  const len = Math.hypot(car.qx, car.qy, car.qz, car.qw) || 1;
  const qx = car.qx / len;
  const qy = car.qy / len;
  const qz = car.qz / len;
  const qw = car.qw / len;
  const fx = 2 * (qx * qz + qw * qy);
  const fz = 1 - 2 * (qx * qx + qy * qy);
  return {
    x: car.x,
    z: car.z,
    yawRad: Math.atan2(fx, fz),
    speedMs: Math.max(0, car.speedKmh / 3.6),
    ...(car.s !== undefined ? { s: car.s } : {}),
    ...(car.lap !== undefined ? { lapCount: car.lap, outLap: Boolean(car.outLap) } : {}),
    pitLane: car.pit === true,
  };
}

/** Input flags that decide whether replay car and opponent audio should play on this frame */
export interface ReplayAudioGate {
  replaying: boolean;
  playing: boolean;
  frozen: boolean;
  speed: number;
  focusedCarId: string;
  hasFocusedFrame: boolean;
}

/**
 * Resolves replay audio playback gating: engine & opponent audio play only during forward active playback
 * (`speed > 0`, unpaused, unfrozen). Pausing, scrubbing at 0x, or reversing mutes cleanly; when focusing an AI car
 * that is absent in the current frame (e.g. retired), the focused engine voice stays muted while nearby cars remain audible.
 */
export function replayAudioState(gate: ReplayAudioGate): { active: boolean; focusEngine: boolean } {
  const active = gate.replaying && gate.playing && !gate.frozen && Number.isFinite(gate.speed) && gate.speed > 0;
  const focusEngine = active && (gate.focusedCarId === "player" || gate.hasFocusedFrame);
  return { active, focusEngine };
}

/**
 * Produces a clean baseline `CarTelemetry` snapshot for replay playback so stale live surface/slip/kerb/stall flags
 * from the instant replay opened never produce stuck tyre squeal, kerb roar, or a silent stalled engine.
 */
export function sanitizeReplayTelemetry(base: CarTelemetry): CarTelemetry {
  return {
    ...base,
    race: base.race ? { ...base.race, pitStop: undefined } : base.race,
    pit: undefined,
    pitLane: undefined,
    replayPlayback: true,
    longitudinalG: 0,
    lateralG: 0,
    verticalG: 1,
    manualOverrideActive: false,
    surface: "asphalt",
    wheelSurfaces: ["asphalt", "asphalt", "asphalt", "asphalt"],
    onKerbLeft: false,
    onKerbRight: false,
    wheelSlipRatios: [0, 0, 0, 0],
    wheelSlipAnglesDeg: [0, 0, 0, 0],
    tireSlipRatio: [0, 0, 0, 0],
    suspensionVelocityMs: [0, 0, 0, 0],
    wheelLoadsN: [3200, 3200, 3800, 3800],
    turboBoostBar: 1,
    mgukPowerKw: 0,
    engineStalled: false,
    iceOff: false,
    driveshaftRadS: undefined,
    driveshaftTorqueNm: undefined,
    mguRpm: undefined,
    liveTuner: undefined,
    f12026: undefined,
  };
}

/** Writes one recorded replay car's audio/visual channels into a sanitized `CarTelemetry` buffer in place */
export function applyReplayCarTelemetry(target: CarTelemetry, car: ReplayCarState): void {
  const throttle = Number.isFinite(car.throttle) ? Math.max(0, Math.min(1, car.throttle)) : 0;
  target.speedKmh = Number.isFinite(car.speedKmh) ? Math.max(0, car.speedKmh) : 0;
  target.steering = Number.isFinite(car.steer) ? car.steer : 0;
  target.throttle = throttle;
  target.brake = Number.isFinite(car.brake) ? Math.max(0, Math.min(1, car.brake)) : 0;
  target.gear = Number.isFinite(car.gear) ? car.gear : 0;
  target.rpm = Number.isFinite(car.rpm) ? Math.max(0, car.rpm) : 0;
  target.activeAeroMode = car.drsOpen === true ? "X_MODE" : "Z_MODE";
  target.mgukPowerKw = car.ersDeploying === true ? Math.max(target.mgukPowerKw, 1) : 0;
  target.turboBoostBar = 1 + throttle * 2;
  target.pit = undefined;
  target.pitLane = car.pitLane ?? null;
  target.replayPlayback = true;
  target.practiceDamage = car.crashDamage;
  if (target.race) target.race = { ...target.race, damage: car.crashDamage };
  target.onKerbLeft = false;
  target.onKerbRight = false;
  target.engineStalled = false;
  target.iceOff = false;
}
