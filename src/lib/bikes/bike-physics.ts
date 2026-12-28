/** Fixed-step motorcycle simulation in circuit coordinates. SI units throughout. */
export interface BikeInput { throttle: number; frontBrake: number; rearBrake: number; steer: number }
export interface BikeState {
  s: number; offset: number; headingError: number; speed: number; lean: number;
  rider: number; gear: number; rpm: number; fork: number; shock: number;
  frontTemp: number; rearTemp: number; frontBrakeTemp: number; rearBrakeTemp: number;
  clutch: number; slip: number; spin: number; fallen: number; distance: number;
}
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
export const BIKE_STEP = 1 / 120;
const RATIOS = [2.6, 2.03, 1.67, 1.43, 1.25, 1.12];
export function newBikeState(): BikeState {
  return { s: 0, offset: 0, headingError: 0, speed: 0, lean: 0, rider: 0, gear: 1,
    rpm: 4000, fork: 0, shock: 0, frontTemp: 65, rearTemp: 65, frontBrakeTemp: 100,
    rearBrakeTemp: 85, clutch: 0, slip: 0, spin: 0, fallen: 0, distance: 0 };
}
export function stepBike(b: BikeState, input: BikeInput, curvature: number, halfWidth: number, dt = BIKE_STEP): void {
  const gas = clamp(input.throttle, 0, 1);
  const front = clamp(input.frontBrake, 0, 1), rear = clamp(input.rearBrake, 0, 1);
  const steer = clamp(input.steer, -1, 1);
  const off = Math.abs(b.offset) > halfWidth;
  if (b.fallen > 0) {
    b.fallen = Math.max(0, b.fallen - dt);
    b.speed *= Math.exp(-4 * dt);
    if (b.fallen === 0) { b.lean = 0; b.headingError = 0; b.offset = 0; b.speed = 0; }
    return;
  }
  // Lean demand follows steering, with a lower limit at walking speed.
  const maxLean = off ? 0.55 : 1.12;
  const demand = steer * maxLean * Math.min(1, b.speed / 12);
  b.lean += (demand - b.lean) * (1 - Math.exp(-4.5 * dt));
  b.rider += (b.lean * 0.55 - b.rider) * (1 - Math.exp(-5 * dt));
  const ratio = RATIOS[b.gear - 1] * 6.4;
  b.rpm = clamp(b.speed / 0.32 * ratio * 60 / (2 * Math.PI), 4000, 18000);
  if (b.rpm > 16500 && b.gear < 6) b.gear++;
  else if (b.rpm < 8000 && b.gear > 1) b.gear--;
  const torque = 105 * (0.65 + 0.35 * Math.sin(Math.PI * clamp((b.rpm - 4000) / 16000, 0, 1)));
  // Automatic clutch slips at launch and briefly while engine speed catches the next ratio.
  b.clutch += (clamp(0.45 + b.speed / 8 + (1 - gas) * 0.55, 0, 1) - b.clutch) * (1 - Math.exp(-9 * dt));
  const requestedDrive = gas * torque * ratio * 0.91 / 0.32 * b.clutch;
  const drag = 0.5 * 1.2 * 0.32 * b.speed * b.speed + 35 + (off ? 220 : 0);
  const lateralG = Math.tan(b.lean) * 9.81;
  const thermalGrip = clamp(1 - Math.abs((b.frontTemp + b.rearTemp) * 0.5 - 85) * 0.0015, 0.82, 1);
  const grip = (off ? 0.72 : 1.55) * thermalGrip;
  const longitudinalLimit = 245 * Math.sqrt(Math.max(0.025, (grip * 9.81) ** 2 - lateralG ** 2));
  const rearDriveLimit = longitudinalLimit * clamp(0.58 + requestedDrive / 30000, 0.58, 0.85);
  const drive = Math.min(requestedDrive, rearDriveLimit);
  b.slip += (clamp((requestedDrive - drive) / Math.max(1, rearDriveLimit), 0, 1) - b.slip) * (1 - Math.exp(-12 * dt));
  const fade = clamp(1 - Math.max(0, b.frontBrakeTemp - 650) / 1400, 0.65, 1);
  const brakeForce = Math.min(11000 * front * fade + 3200 * rear, longitudinalLimit);
  const acceleration = clamp(drive - drag - brakeForce, -longitudinalLimit, longitudinalLimit) / 245;
  b.speed = clamp(b.speed + acceleration * dt, 0, 100);
  const yawRate = 9.81 * Math.tan(b.lean) / Math.max(3, b.speed);
  const along = b.speed * Math.cos(b.headingError) / Math.max(0.5, 1 - curvature * b.offset);
  b.s += along * dt;
  b.distance += Math.max(0, along * dt);
  b.offset += b.speed * Math.sin(b.headingError) * dt;
  b.headingError += (yawRate - curvature * along) * dt;
  b.headingError = Math.atan2(Math.sin(b.headingError), Math.cos(b.headingError));
  b.spin += b.speed / 0.32 * dt;
  b.fork += (clamp(front * 0.085 - gas * 0.018, -0.02, 0.09) - b.fork) * (1 - Math.exp(-12 * dt));
  b.shock += (clamp(gas * 0.045 - front * 0.02, -0.02, 0.05) - b.shock) * (1 - Math.exp(-10 * dt));
  b.frontTemp += (front * b.speed * 0.035 - (b.frontTemp - 65) * 0.015) * dt;
  b.rearTemp += (gas * b.speed * 0.025 - (b.rearTemp - 65) * 0.012) * dt;
  b.frontBrakeTemp += (front * b.speed * 0.7 - (b.frontBrakeTemp - 80) * (0.012 + b.speed * 0.0004)) * dt;
  b.rearBrakeTemp += (rear * b.speed * 0.35 - (b.rearBrakeTemp - 70) * (0.015 + b.speed * 0.0003)) * dt;
  if ((off && b.speed > 32 && Math.abs(b.lean) > 0.48) || Math.abs(b.headingError) > 1.05 ||
      Math.abs(lateralG) > grip * 9.81) b.fallen = 2.5;
}
/** Look ahead along the same circuit used by the player, braking before high curvature. */
export function bikeAiInput(b: BikeState, curvature: number, lookAheadCurvature: number, targetSpeed?: number, targetOffset = 0): BikeInput {
  const lateralAccel = b.speed ** 2 * curvature - 2.8 * b.speed * b.headingError - 1.8 * (b.offset - targetOffset);
  const targetLean = Math.atan(lateralAccel / 9.81);
  const target = targetSpeed ?? Math.min(65, Math.sqrt(9.81 * 0.85 / Math.max(0.002, Math.abs(lookAheadCurvature))));
  return { steer: clamp(targetLean / 1.12, -1, 1),
    throttle: clamp((target - b.speed) / 8 + 0.15, 0, 1),
    frontBrake: clamp((b.speed - target) / 12, 0, 1), rearBrake: 0 };
}
