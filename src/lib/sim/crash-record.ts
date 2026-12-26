import type { PlayerDamageStatus } from '@/types/f1';

export const CRASH_WORDS = 7;
const unit = (v: number) => Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
const pair = (a: number, b: number) => Math.round(unit(a) * 1023) + 1024 * Math.round(unit(b) * 1023);
const unpack = (v: number): [number, number] => [Math.round(v) % 1024 / 1023, Math.floor(Math.round(v) / 1024) / 1023];

/** Compact exact-in-float32 words for the worker and replay streams. */
export function packCrashDamage(out: Float32Array | Float64Array, at: number, d?: PlayerDamageStatus): void {
  if (!d) { out.fill(0, at, at + CRASH_WORDS); return; }
  out[at] = pair(d.front, d.rear);
  out[at + 1] = pair(d.left, d.right);
  out[at + 2] = pair(d.suspension[0], d.suspension[1]);
  out[at + 3] = pair(d.suspension[2], d.suspension[3]);
  const c = d.crush ?? [0, 0, 0, 0];
  out[at + 4] = pair(c[0] * 2, c[1] * 2);
  out[at + 5] = pair(c[2] * 2, c[3] * 2);
  out[at + 6] = 1 | (d.terminal ? 2 : 0) | (d.steerPull === 'left' ? 4 : d.steerPull === 'right' ? 8 : 0)
    | d.punctured.reduce((bits, p, i) => bits | (p ? 1 << (i + 4) : 0), 0);
}

export function unpackCrashDamage(src: Float32Array | Float64Array, at: number): PlayerDamageStatus | undefined {
  const flags = Math.round(src[at + 6]);
  if (!(flags & 1)) return undefined;
  const [front, rear] = unpack(src[at]), [left, right] = unpack(src[at + 1]);
  const [fr, fl] = unpack(src[at + 2]), [rr, rl] = unpack(src[at + 3]);
  const [cf, cr] = unpack(src[at + 4]), [cl, cri] = unpack(src[at + 5]);
  const punctured: PlayerDamageStatus['punctured'] = [4, 5, 6, 7].map(i => Boolean(flags & (1 << i))) as PlayerDamageStatus['punctured'];
  const terminal = Boolean(flags & 2);
  return { front, rear, left, right, suspension: [fr, fl, rr, rl], punctured, terminal,
    crush: [cf / 2, cr / 2, cl / 2, cri / 2],
    overall: terminal ? 1 : Math.min(1, Math.max(front, rear, left, right, fr, fl, rr, rl) * 0.8 + (punctured.some(Boolean) ? 0.25 : 0)),
    steerPull: flags & 4 ? 'left' : flags & 8 ? 'right' : null };
}

export type CrashPart = 'front' | 'rear' | 'fr' | 'fl' | 'rr' | 'rl';
export interface CrashDebrisEvent {
  timeS: number;
  part: CrashPart;
  position: [number, number, number];
  rotation: [number, number, number, number];
  velocity: [number, number, number];
}
export interface CrashVisualFrame { timeS: number; events: readonly CrashDebrisEvent[] }
export interface CrashVisualTimeline { timeS: number; eventsFor: (id: string) => readonly CrashDebrisEvent[] }
export const CRASH_PARTS: readonly CrashPart[] = ['front', 'rear', 'fr', 'fl', 'rr', 'rl'];
export function detachedParts(d?: PlayerDamageStatus): CrashPart[] {
  if (!d) return [];
  return CRASH_PARTS.filter((part, i) => i === 0 ? d.front >= 0.85 : i === 1 ? d.rear >= 0.85 : d.suspension[i - 2] >= 0.999);
}
