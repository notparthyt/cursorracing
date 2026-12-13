export const AI_PIT_CREW_REACH_M = 80;
export const MAX_ACTIVE_AI_PIT_CREWS = 1;

export interface AiPitCrewCandidate {
  peerId: string;
  distanceM: number;
  atBox: boolean;
  servicing: boolean;
  approaching?: boolean;
}

export function selectActiveAiPitCrews(candidates: readonly AiPitCrewCandidate[]): Set<string> {
  return new Set(
    candidates
      .filter(
        (candidate) =>
          (candidate.atBox || candidate.servicing || candidate.approaching) &&
          Number.isFinite(candidate.distanceM) &&
          candidate.distanceM >= 0 &&
          candidate.distanceM <= AI_PIT_CREW_REACH_M
      )
      .sort(
        (a, b) =>
          Number(b.servicing) - Number(a.servicing) ||
          Number(b.atBox) - Number(a.atBox) ||
          a.distanceM - b.distanceM ||
          a.peerId.localeCompare(b.peerId)
      )
      .slice(0, MAX_ACTIVE_AI_PIT_CREWS)
      .map((candidate) => candidate.peerId)
  );
}
