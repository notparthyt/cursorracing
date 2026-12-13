import type * as THREE from "three";

export type PitCrewChoreographyState =
  | "IDLE"
  | "OPENING_SPACE"
  | "ALIGNING"
  | "CHANGING_TIRES"
  | "WAITING_FOR_TRAFFIC"
  | "CLEARING_FRONT_AND_RELEASE"
  | "DONE";

export type PitCrewPhase =
  | "idle"
  | "queued"
  | "approach"
  | "lane"
  | "box_entry"
  | "turn_in"
  | "stop_go"
  | "service"
  | "turn_out"
  | "box_exit"
  | "exit"
  | "released";

export interface PitCrewMotionContext {
  distanceM?: number;
  trafficAhead?: boolean;
  garageSideSign?: -1 | 1;
  retired?: boolean;
}

export interface PitCrew {
  group: THREE.Group;
  setWheels: (wheels: readonly THREE.Object3D[]) => void;
  setTeamColor: (primary: string, accent?: string) => void;
  update: (
    phase: PitCrewPhase,
    dtSeconds: number,
    serviceProgress?: number,
    context?: PitCrewMotionContext
  ) => void;
  choreographyState: () => PitCrewChoreographyState;
  dispose: () => void;
}
