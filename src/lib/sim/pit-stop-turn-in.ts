import * as THREE from 'three';

export type PitTurnInGateState = 'yellow' | 'purple' | 'red';
export type PitTurnInPoint = [number, number, number];

export interface PitTurnInSpline {
  p0: PitTurnInPoint;
  p1: PitTurnInPoint;
  p2: PitTurnInPoint;
  p3: PitTurnInPoint;
}

export const PIT_STOP_TURN_IN_DEFAULTS = {
  optimalWindowS: 0.5,
  lateWindowM: 10,
  averageServiceS: 2.6,
  purpleServiceS: 2.2,
  redServiceS: 3.3,
  minTurnInS: 0.8,
  maxTurnInS: 4,
  turnOutS: 1.4,
  turnInLookAheadS: 0.2,
} as const;

export function pitTurnInGateState(distanceM: number, speedMs: number): {
  state: PitTurnInGateState;
  timeToGateS: number;
} {
  const timeToGateS = distanceM / Math.max(0.1, Math.abs(speedMs));
  if (distanceM < 0) return { state: 'red', timeToGateS };
  return {
    state: timeToGateS <= PIT_STOP_TURN_IN_DEFAULTS.optimalWindowS ? 'purple' : 'yellow',
    timeToGateS,
  };
}

export function pitTurnInServiceDurationS(state: PitTurnInGateState): number {
  switch (state) {
    case 'purple': return PIT_STOP_TURN_IN_DEFAULTS.purpleServiceS;
    case 'red': return PIT_STOP_TURN_IN_DEFAULTS.redServiceS;
    case 'yellow': return PIT_STOP_TURN_IN_DEFAULTS.averageServiceS;
  }
}

export function buildPitTurnInSpline(
  start: readonly number[],
  end: readonly number[],
  startForward: readonly number[],
  endForward: readonly number[],
): PitTurnInSpline {
  const p0 = new THREE.Vector3(start[0], start[1], start[2]);
  const p3 = new THREE.Vector3(end[0], end[1], end[2]);
  const startTangent = new THREE.Vector3(startForward[0], 0, startForward[2]).normalize();
  const endTangent = new THREE.Vector3(endForward[0], 0, endForward[2]).normalize();
  const distanceM = p0.distanceTo(p3);
  const entryHandleM = Math.min(8, distanceM * 0.4);
  const exitHandleM = Math.min(5, distanceM * 0.3);
  const p1 = p0.clone().addScaledVector(startTangent, entryHandleM);
  const p2 = p3.clone().addScaledVector(endTangent, -exitHandleM);
  return {
    p0: p0.toArray(),
    p1: p1.toArray(),
    p2: p2.toArray(),
    p3: p3.toArray(),
  };
}

export function samplePitTurnInSpline(spline: PitTurnInSpline, t: number): PitTurnInPoint {
  const amount = THREE.MathUtils.clamp(t, 0, 1);
  const inverse = 1 - amount;
  const a = inverse * inverse * inverse;
  const b = 3 * inverse * inverse * amount;
  const c = 3 * inverse * amount * amount;
  const d = amount * amount * amount;
  return [
    a * spline.p0[0] + b * spline.p1[0] + c * spline.p2[0] + d * spline.p3[0],
    a * spline.p0[1] + b * spline.p1[1] + c * spline.p2[1] + d * spline.p3[1],
    a * spline.p0[2] + b * spline.p1[2] + c * spline.p2[2] + d * spline.p3[2],
  ];
}
