import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

// Capture genuine game frames. The output can be large, so keep it outside Git.
const exe = process.env.CURSORRACING_CAPTURE_EXE || "E:/CursorRacing/packages/CursorRacing-Rust-0179a319.exe";
const output = process.env.CURSORRACING_TRAILER_CAPTURE_DIR || "D:/CursorRacing-trailer/capture";
const shots = [
  { track: "interlagos_f1_2023", weather: "clear", time: "golden_hour", cameras: ["tv_side", "chase_low"] },
  { track: "spa_fenryr_2025", weather: "light_rain", time: "afternoon", cameras: ["helicopter", "cockpit"] },
  { track: "silverstone_2024", weather: "clear", time: "midday", cameras: ["tv_pod", "chase"] },
  { track: "abu_dhabi_2024", weather: "clear", time: "night", cameras: ["tv_side", "chase_low"] },
];
mkdirSync(output, { recursive: true });
const host = spawn(exe, ["--no-browser"], { windowsHide: true, stdio: "ignore" });
const ended = once(host, "exit");
let browser;
try {
  const origin = "http://127.0.0.1:48731";
  for (let i = 0; i < 300; i++) {
    if (await fetch(origin + "/play", { method: "HEAD" }).catch(() => null)) break;
    await delay(100);
  }
  browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist"] });
  for (const shot of shots) {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      await page.addInitScript(({ weather, time }) => {
        localStorage.setItem("bugesera.onboarded", "1");
        localStorage.setItem("bugesera.auto_quality_on_v2", "1");
        localStorage.setItem("bugesera.settings.v1", JSON.stringify({
          camera: "chase", racingLine: false, timeOfDayChosen: true,
          conditions: { weather, timeOfDay: time, timeScale: 0, seed: 1 },
          hud: { virtualMirror: "off", showPlayerNames: false },
          graphics: { quality: "high", autoQuality: false, renderScale: 1 },
          race: { opponents: 9, startMode: "standing" },
        }));
      }, shot);
      console.log("Loading", shot.track);
      await page.goto(origin + "/play?profile&track=" + shot.track + "&car=hyper-rb22", { waitUntil: "domcontentloaded", timeout: 120000 });
      const race = page.getByRole("button", { name: /^race ai/i }).first();
      await race.waitFor({ timeout: 120000 });
      await race.click();
      const start = page.getByRole("button", { name: /^start race/i }).first();
      await start.waitFor({ timeout: 30000 });
      await start.click();
      await page.waitForFunction(() => window.__lcSim?.state().assetsReady && window.__lcSim.session.race.kind === "ai" && window.__lcSim.session.race.field.status().phase === "racing", null, { timeout: 180000 });
      await page.evaluate(() => window.__lcSim.session.toggleAutopilot());
      await page.keyboard.press("h");
      const cdp = await context.newCDPSession(page);
      for (const camera of shot.cameras) {
        await page.evaluate((mode) => window.__lcSim.session.setCameraOverride(mode), camera);
        await delay(1800);
        const dir = join(output, shot.track + "-" + camera);
        mkdirSync(dir, { recursive: true });
        const frames = [];
        cdp.on("Page.screencastFrame", onFrame);
        function onFrame({ data, sessionId, metadata }) {
          const name = String(frames.length).padStart(6, "0") + ".jpg";
          writeFileSync(join(dir, name), Buffer.from(data, "base64"));
          frames.push({ name, time: metadata.timestamp || Date.now() / 1000 });
          void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
        }
        await cdp.send("Page.startScreencast", { format: "jpeg", quality: 94, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
        await delay(7000);
        await cdp.send("Page.stopScreencast");
        cdp.off("Page.screencastFrame", onFrame);
        writeFileSync(join(dir, "frames.json"), JSON.stringify(frames));
        console.log("Captured", shot.track, camera, frames.length);
      }
    } finally {
      await context.close();
    }
  }
} finally {
  await browser?.close();
  host.kill();
  await ended;
}
