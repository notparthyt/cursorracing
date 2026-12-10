import type { CarTelemetry } from "@/types/f1";

export interface DriverHeadPose {
  pitchRad: number;
  rollRad: number;
  liftM: number;
}

const RESPONSE_S = 0.14;
const MAX_DT_S = 0.25;
const MAX_PITCH_RAD = (8 * Math.PI) / 180;
const MAX_ROLL_RAD = (7 * Math.PI) / 180;
const MAX_LIFT_M = 0.012;

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

export class DriverHeadMotion {
  private readonly pose: DriverHeadPose = { pitchRad: 0, rollRad: 0, liftM: 0 };

  update(telemetry: Pick<CarTelemetry, "longitudinalG" | "lateralG" | "chassisVerticalG">, dtSeconds: number): DriverHeadPose {
    const dt = Number.isFinite(dtSeconds) ? Math.min(MAX_DT_S, Math.max(0, dtSeconds)) : 0;
    const blend = 1 - Math.exp(-dt / RESPONSE_S);
    const targetPitch = clamp(-finiteOr(telemetry.longitudinalG, 0) * 0.035, -MAX_PITCH_RAD, MAX_PITCH_RAD);
    const targetRoll = clamp(-finiteOr(telemetry.lateralG, 0) * 0.035, -MAX_ROLL_RAD, MAX_ROLL_RAD);
    const verticalG = finiteOr(telemetry.chassisVerticalG, 1);
    const targetLift = clamp(-(verticalG - 1) * 0.0045, -MAX_LIFT_M, MAX_LIFT_M);

    this.pose.pitchRad += (targetPitch - this.pose.pitchRad) * blend;
    this.pose.rollRad += (targetRoll - this.pose.rollRad) * blend;
    this.pose.liftM += (targetLift - this.pose.liftM) * blend;
    return this.pose;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
