/** Reduced-order elastoplastic crash structure. SI units throughout. */
export type CrushZone = 'front' | 'rear' | 'left' | 'right';
export type CrushDepths = [number, number, number, number];
export const CRUSH_ZONES: readonly CrushZone[] = ['front', 'rear', 'left', 'right'];

// Representative game tuning, not measured chassis material properties.
const MATERIAL = {
  front: { stiffness: 18e6, yieldForce: 150e3, hardening: 1.2e6, stroke: 0.46 },
  rear: { stiffness: 20e6, yieldForce: 175e3, hardening: 1.5e6, stroke: 0.34 },
  left: { stiffness: 25e6, yieldForce: 210e3, hardening: 2e6, stroke: 0.20 },
  right: { stiffness: 25e6, yieldForce: 210e3, hardening: 2e6, stroke: 0.20 },
} as const;

export interface CrushResult {
  plasticM: number;
  elasticM: number;
  peakForceN: number;
  restitution: number;
  absorbedJ: number;
}

/** Solve the loading curve by equating normal kinetic energy to elastic and plastic work.
 * Two identical structures in series share the plastic stroke. Unused energy at the
 * stroke limit is dissipated by the rigid stop. Only stored elastic energy can rebound.
 */
export function solveCrushImpact(speedMs: number, effectiveMassKg: number, zone: CrushZone,
  previousM = 0, bodies = 1, maxRestitution = 0.22): CrushResult {
  const speed = Number.isFinite(speedMs) ? Math.max(0, speedMs) : 0;
  const mass = Number.isFinite(effectiveMassKg) ? Math.max(1, effectiveMassKg) : 1;
  const m = MATERIAL[zone];
  const n = bodies === 2 ? 2 : 1;
  const prior = Math.max(0, Math.min(m.stroke, Number.isFinite(previousM) ? previousM : 0));
  const energy = 0.5 * mass * speed * speed;
  if (!energy) return { plasticM: 0, elasticM: 0, peakForceN: 0, restitution: 0, absorbedJ: 0 };
  const k = m.stiffness / n;
  const h = m.hardening / n;
  const yieldN = m.yieldForce + m.hardening * prior;
  const elasticAtYield = yieldN * yieldN / (2 * k);
  let plastic = 0;
  let force: number;
  if (energy <= elasticAtYield) {
    force = Math.sqrt(2 * k * energy);
  } else {
    // E = (Y + h*d)^2/(2k) + Y*d + h*d^2/2.
    const a = 0.5 * h * (1 + h / k);
    const b = yieldN * (1 + h / k);
    const c = elasticAtYield - energy;
    const d = (-2 * c) / (b + Math.sqrt(b * b - 4 * a * c));
    plastic = Math.min(d / n, m.stroke - prior);
    force = yieldN + m.hardening * plastic;
  }
  const elasticEnergy = force * force / (2 * k);
  // Damping in unloading removes most of the stored spring energy.
  const recovered = Math.min(energy, elasticEnergy * 0.35, energy * Math.max(0, Math.min(1, maxRestitution)) ** 2);
  return {
    plasticM: plastic,
    elasticM: force / m.stiffness,
    peakForceN: force,
    restitution: Math.sqrt(recovered / energy),
    absorbedJ: energy - recovered,
  };
}

export function impactZoneFromDirection(forward: number, left: number): CrushZone {
  return Math.abs(forward) >= Math.abs(left) ? (forward >= 0 ? 'front' : 'rear') : (left >= 0 ? 'left' : 'right');
}

/** Update the contact envelope after permanent compression. Keep the centre of mass fixed. */
export function crushedEnvelope(length: number, width: number, centre: number, crush: CrushDepths) {
  const front = Math.min(length * 0.35, Math.max(0, crush[0]));
  const rear = Math.min(length * 0.35, Math.max(0, crush[1]));
  const side = Math.min(width * 0.3, Math.max(0, (crush[2] + crush[3]) * 0.5));
  return { halfLengthM: length - (front + rear) * 0.5, halfWidthM: width - side, centreAheadM: centre + (rear - front) * 0.5 };
}
