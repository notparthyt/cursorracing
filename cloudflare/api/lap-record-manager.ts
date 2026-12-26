import type { DurableObjectState, Env } from "./types";
import type { CheckedLap } from "./lap-check";
import { postLeaderboardRecord, type LeaderboardLapPost } from "./leaderboard-webhook";

type RecordNotice = {
  key: string;
  timeMs: number;
  post: LeaderboardLapPost;
};

/** Keep the best reported lap for each circuit, vehicle and lap class. */
export function lapRecordNotice(rec: CheckedLap, sessionType: unknown, laps: unknown): RecordNotice | null {
  if (sessionType !== "Practice" && sessionType !== "RaceAI" && sessionType !== "Multiplayer") return null;
  if (typeof laps !== "number" || !Number.isInteger(laps) || laps < 1 || laps > 1000) return null;
  const c = rec.conditions;
  return {
    key: [rec.trackId, rec.vehicle, c.physicsVersion, c.assists, c.realism, c.surface].join("|"),
    timeMs: Math.round(rec.lapTimeMs),
    post: { driverName: rec.driverName, sessionType, achievement: "Fastest Lap", lapTimeMs: Math.round(rec.lapTimeMs), laps, vehicle: rec.vehicle },
  };
}

/** Process one record at a time so simultaneous improvements cannot overwrite each other. */
export async function saveLapRecord(
  state: DurableObjectState,
  notice: RecordNotice,
  webhook: string,
  send: typeof postLeaderboardRecord = postLeaderboardRecord
): Promise<boolean> {
  const previous = await state.storage.get<number>("best");
  if (previous !== undefined && previous <= notice.timeMs) return false;
  await send(webhook, notice.post);
  await state.storage.put("best", notice.timeMs);
  return true;
}

/** One object per lap class. Failed deliveries can be retried with the same lap. */
export class LapRecordManager {
  private pending: Promise<unknown> = Promise.resolve();
  constructor(private readonly state: DurableObjectState, private readonly env: Env) {}

  async fetch(request: Request): Promise<Response> {
    const webhook = this.env.DISCORD_LEADERBOARD_WEBHOOK;
    if (!webhook) return Response.json({ ok: false }, { status: 503 });
    const notice = await request.json() as RecordNotice;
    const task = this.pending.then(() => saveLapRecord(this.state, notice, webhook));
    this.pending = task.catch(() => {});
    try {
      return Response.json({ ok: true, posted: await task });
    } catch {
      return Response.json({ ok: false }, { status: 502 });
    }
  }
}
