import type {
  PitCrewChoreographyState,
  PitCrewMotionContext,
  PitCrewPhase,
} from "@/lib/render/pit-crew";
import { AI_PIT_CREW_REACH_M } from "@/lib/render/pit-crew-budget";

export const PIT_CREW_APPROACH_REACH_M = AI_PIT_CREW_REACH_M;
export const PIT_CREW_ALIGNMENT_REACH_M = 8;
export const PIT_CREW_TRAFFIC_CLEAR_S = 0.35;
export const PIT_CREW_FRONT_CLEAR_S = 0.55;

const approachPhases = new Set<PitCrewPhase>(["approach", "box_entry", "turn_in", "lane"]);
const exitPhases = new Set<PitCrewPhase>(["turn_out", "box_exit", "exit", "released"]);
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
};

export class PitCrewChoreography {
  private currentState: PitCrewChoreographyState = "IDLE";
  private elapsedS = 0;
  private trafficClearS = 0;

  get state(): PitCrewChoreographyState {
    return this.currentState;
  }

  get stateProgress(): number {
    if (this.currentState === "CLEARING_FRONT_AND_RELEASE") {
      return smooth(this.elapsedS / PIT_CREW_FRONT_CLEAR_S);
    }
    return 0;
  }

  update(
    phase: PitCrewPhase,
    dtSeconds: number,
    serviceProgress: number | undefined,
    context: PitCrewMotionContext = {}
  ): PitCrewChoreographyState {
    const dt = Number.isFinite(dtSeconds) ? Math.min(0.1, Math.max(0, dtSeconds)) : 0;
    const distanceM = Number.isFinite(context.distanceM)
      ? Math.max(0, context.distanceM as number)
      : Number.POSITIVE_INFINITY;
    const progress = Number.isFinite(serviceProgress) ? clamp01(serviceProgress as number) : 0;
    const trafficAhead = context.trafficAhead === true;

    if (context.retired) {
      this.enter("DONE");
      return this.currentState;
    }

    if (context.replayPlayback) {
      this.trafficClearS = 0;
      this.elapsedS = 0;
      if (phase === "service") {
        this.currentState = progress >= 1 ? "WAITING_FOR_TRAFFIC" : "CHANGING_TIRES";
      } else if (exitPhases.has(phase)) {
        this.currentState = "CLEARING_FRONT_AND_RELEASE";
      } else if (approachPhases.has(phase) && distanceM <= PIT_CREW_APPROACH_REACH_M) {
        this.currentState = distanceM <= PIT_CREW_ALIGNMENT_REACH_M ? "ALIGNING" : "OPENING_SPACE";
      } else {
        this.currentState = "IDLE";
      }
      return this.currentState;
    }

    switch (this.currentState) {
      case "IDLE":
        if (phase === "service") this.enter("CHANGING_TIRES");
        else if (approachPhases.has(phase) && distanceM <= PIT_CREW_APPROACH_REACH_M) {
          this.enter(distanceM <= PIT_CREW_ALIGNMENT_REACH_M ? "ALIGNING" : "OPENING_SPACE");
        }
        break;
      case "OPENING_SPACE":
        if (phase === "service") this.enter("CHANGING_TIRES");
        else if (distanceM <= PIT_CREW_ALIGNMENT_REACH_M) this.enter("ALIGNING");
        else if (!approachPhases.has(phase)) this.enter("IDLE");
        break;
      case "ALIGNING":
        if (phase === "service") this.enter("CHANGING_TIRES");
        else if (distanceM > PIT_CREW_ALIGNMENT_REACH_M + 2) this.enter("OPENING_SPACE");
        else if (!approachPhases.has(phase)) this.enter("IDLE");
        break;
      case "CHANGING_TIRES":
        if (phase === "service" && progress < 1) break;
        this.trafficClearS = 0;
        this.enter("WAITING_FOR_TRAFFIC");
        break;
      case "WAITING_FOR_TRAFFIC":
        if (trafficAhead) this.trafficClearS = 0;
        else this.trafficClearS += dt;
        if (exitPhases.has(phase)) this.enter("CLEARING_FRONT_AND_RELEASE");
        else if (this.trafficClearS >= PIT_CREW_TRAFFIC_CLEAR_S) this.enter("CLEARING_FRONT_AND_RELEASE");
        break;
      case "CLEARING_FRONT_AND_RELEASE":
        if (trafficAhead && phase === "service") {
          this.trafficClearS = 0;
          this.enter("WAITING_FOR_TRAFFIC");
        } else if (this.elapsedS >= PIT_CREW_FRONT_CLEAR_S) {
          this.enter("DONE");
        }
        break;
      case "DONE":
        if (phase === "idle" || (approachPhases.has(phase) && distanceM > PIT_CREW_ALIGNMENT_REACH_M)) {
          this.enter("IDLE");
        }
        break;
    }

    if (
      this.currentState === "WAITING_FOR_TRAFFIC" ||
      this.currentState === "CLEARING_FRONT_AND_RELEASE"
    ) {
      this.elapsedS += dt;
    }
    return this.currentState;
  }

  private enter(state: PitCrewChoreographyState): void {
    if (state === this.currentState) return;
    this.currentState = state;
    this.elapsedS = 0;
  }
}

export function pitCrewOpeningProgress(distanceM: number): number {
  if (!Number.isFinite(distanceM)) return 0;
  return smooth(
    (PIT_CREW_APPROACH_REACH_M - distanceM) /
      (PIT_CREW_APPROACH_REACH_M - PIT_CREW_ALIGNMENT_REACH_M)
  );
}

export function pitCrewAlignmentProgress(distanceM: number): number {
  if (!Number.isFinite(distanceM)) return 0;
  return smooth(1 - distanceM / PIT_CREW_ALIGNMENT_REACH_M);
}
