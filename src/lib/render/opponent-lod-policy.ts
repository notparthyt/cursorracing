export type OpponentRenderLod = 0 | 1;
export type OpponentGraphicsQuality = "low" | "medium" | "high";

export const OPPONENT_LOD1_ENTER_M = 48;
export const OPPONENT_LOD1_EXIT_M = 42;
export const OPPONENT_LOD1_LOW_ENTER_M = 12;
export const OPPONENT_LOD1_LOW_EXIT_M = 8;

export function nextOpponentRenderLod(
  current: OpponentRenderLod,
  distanceM: number,
  quality: OpponentGraphicsQuality
): OpponentRenderLod {
  const low = quality === "low";
  const enterM = low ? OPPONENT_LOD1_LOW_ENTER_M : OPPONENT_LOD1_ENTER_M;
  const exitM = low ? OPPONENT_LOD1_LOW_EXIT_M : OPPONENT_LOD1_EXIT_M;
  if (!Number.isFinite(distanceM)) return current;
  if (current === 0) return distanceM >= enterM ? 1 : 0;
  return distanceM <= exitM ? 0 : 1;
}
