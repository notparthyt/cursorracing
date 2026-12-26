// Exercise the deployed room service with two isolated browser profiles.
import { build } from "esbuild";
import { chromium } from "playwright-core";

const api = process.env.CURSORRACING_TEST_API || "https://cursorracing-multiplayer.cursorracing.workers.dev/api";
const site = process.env.CURSORRACING_TEST_SITE || "https://cursorracing.vercel.app";
const relay = process.argv.includes("--relay");
const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    import { MultiplayerSyncManager } from "./src/lib/sim/multiplayer-sync";
    import { encodeState, stateInfoJson } from "./src/lib/net/state-codec";
    window.manager = new MultiplayerSyncManager();
    window.peer = () => [...manager.rtcPeers.values()][0];
    window.received = [];
    manager.onPeerState = p => received.push(p.trackS);
    window.sendTest = n => {
      const packet = {
      peerId: manager.localPeerId, timestampMs: performance.now(), seq: 1,
      pos: [0,0,0], quat: [0,0,0,1], linVel: [0,0,0], angVel: [0,0,0],
      steerAngle: 0, throttle: 1, brake: 0, wheelRPMs: [0,0,0,0],
      trackS: n, speedKmh: 40, driverCode: "TST", teamColorHex: "#223344"
      };
      peer().dc.send(encodeState(packet, stateInfoJson(packet)));
    };
  ` },
  define: { "process.env.NEXT_PUBLIC_ONLINE_API": JSON.stringify(api), "process.env": "{}" },
  bundle: true, write: false, platform: "browser", logLevel: "silent",
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const pages = [await browser.newPage(), await browser.newPage()];
  for (const page of pages) {
    await page.route(site + "/__room-test", route => route.fulfill({ contentType: "text/html", body: "<title>Room test</title>" }));
    await page.goto(site + "/__room-test");
    if (relay) await page.evaluate(() => {
      const RTC = RTCPeerConnection;
      window.RTCPeerConnection = class extends RTC {
        constructor(config) { super({ ...config, iceTransportPolicy: "relay" }); }
      };
    });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
  }
  const code = await pages[0].evaluate(() => manager.hostRoom());
  await new Promise(resolve => setTimeout(resolve, 2500));
  await pages[1].evaluate(code => manager.joinRoom(code), code);
  await Promise.all(pages.map(page => page.waitForFunction(
    () => peer()?.dc?.readyState === "open" && peer()?.ctl?.readyState === "open", null, { timeout: 45000 }
  )));
  for (let i = 0; i < 2; i++) await pages[i].evaluate(n => sendTest(n), 100 + i);
  await Promise.all(pages.map((page, i) => page.waitForFunction(n => received.includes(n), 101 - i, { timeout: 10000 })));
  console.log("PASS", relay ? "relay-only" : "direct/default", "live room and bidirectional telemetry");
} finally {
  await browser.close();
}
