import { ZONDA_C12R_SIM_PROFILE } from "../proto/ZondaC12rSim";
import type { CarSimProfile } from "../f12026-car/F12026CarSim";

/** Estimated hypercar calibration on the shared closed-wheel solver. */
export function specialProfile(id: string, massKg: number, wheelbase: number, peakKw: number): CarSimProfile {
  const base = ZONDA_C12R_SIM_PROFILE;
  const config = structuredClone(base.config);
  config.screenName = id === "bugatti-bolide" ? "Bugatti Bolide" : "Koenigsegg Jesko";
  config.chassis.totalMassKg = massKg;
  config.chassis.wheelbase = wheelbase;
  const peak = Math.max(...config.engine.powerCurve.map(([, kw]) => kw));
  config.engine.powerCurve = config.engine.powerCurve.map(([rpm, kw]) => [rpm, kw * peakKw / peak]);
  return {
    ...base,
    id,
    model: "zonda-c12r",
    config,
    speedProfile: undefined,
  };
}
