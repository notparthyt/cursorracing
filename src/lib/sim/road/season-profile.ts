import { F12007_SIM_PROFILE } from "../f1-2007/F12007Sim";
import { KA100_KART_SIM_PROFILE } from "../kart/Ka100Sim";
import type { CarSimProfile } from "../f12026-car/F12026CarSim";

/** Approximate calibrations using the archive's advertised power and the closest chassis solver. */
export function seasonProfile(id: "formula-renault-35" | "shifter-kart"): CarSimProfile {
  const kart = id === "shifter-kart";
  const base = kart ? KA100_KART_SIM_PROFILE : F12007_SIM_PROFILE;
  const config = structuredClone(base.config);
  config.screenName = kart ? "125 cc Shifter Kart" : "Formula Renault 3.5 2014";
  config.chassis.totalMassKg = kart ? 149 : 690;
  const peak = Math.max(...config.engine.powerCurve.map(([,kw]) => kw));
  config.engine.powerCurve = config.engine.powerCurve.map(([rpm,kw]) => [rpm,kw*(kart ? 30.6 : 395.2)/peak]);
  if (kart) {
    config.gearbox.ratios = [2.77,2.06,1.60,1.30,1.09,0.96];
    config.gearbox.finalDrive = 6;
    config.gearbox.gears.upshift_rpm = 14500;
    config.gearbox.gears.downshift_rpm = 8500;
    config.clutch.maxTorqueNm = 36;
  }
  return {...base, id, model: kart ? "ka100" : "f1-2007", config, speedProfile: undefined};
}
