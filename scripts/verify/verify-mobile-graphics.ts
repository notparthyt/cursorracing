import { autoMobileGraphicsModeFor, mobileGraphicsModeEnabled } from "../../src/lib/vr/headset";
import { parsePlayerSettings } from "../../src/lib/settings/player-settings";

let failed = 0;
function check(name: string, ok: boolean): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failed++;
}

check("Auto mode enables for phones without relying on memory hints", autoMobileGraphicsModeFor({ phone: true }));
check("Auto mode enables at the 4 GB memory target", autoMobileGraphicsModeFor({ phone: false, deviceMemoryGiB: 4, logicalProcessors: 8 }));
check("Auto mode enables on devices with four or fewer CPU threads", autoMobileGraphicsModeFor({ phone: false, deviceMemoryGiB: 8, logicalProcessors: 4 }));
check("Auto mode stays off for an unconstrained desktop", !autoMobileGraphicsModeFor({ phone: false, deviceMemoryGiB: 8, logicalProcessors: 8 }));
check("Manual On overrides detection", mobileGraphicsModeEnabled("on"));
check("Manual Off overrides detection", !mobileGraphicsModeEnabled("off"));
check("Mobile mode survives settings parsing", parsePlayerSettings({ graphics: { mobileMode: "on" } }).graphics.mobileMode === "on");
check("Older saves default to automatic mobile mode", parsePlayerSettings({}).graphics.mobileMode === "auto");

if (failed) process.exitCode = 1;
else console.log("\nAll mobile graphics checks passed.");
