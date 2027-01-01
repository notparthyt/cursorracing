(() => {
  if (window !== top || location.origin !== "http://127.0.0.1:48731") return;
  localStorage.setItem("bugesera.onboarded", "1");
  localStorage.setItem("bugesera.auto_quality_on_v2", "1");
  const params = new URLSearchParams(location.search);
  const grid = params.has("gridTest");
  const sustained = params.has("sustainTest");
  localStorage.setItem("bugesera.settings.v1", JSON.stringify({
    graphics: {quality:params.get("qualityTest") || "medium", autoQuality:false},
    race: {opponents: grid ? 21 : 5, startMode:"standing"},
  }));
  let setup = false;
  let clicked = false;
  window.addEventListener("error", event => { document.title = "Testing error " + event.message; });
  window.addEventListener("DOMContentLoaded", () => { document.title = "Testing menu"; });
  const poll = setInterval(() => {
    if (!clicked) {
      const label = grid ? (setup ? /^start race/i : /^race ai/i) : /^drive\b/i;
      const drive = [...document.querySelectorAll("button")].find(b => label.test(b.innerText.trim()) && !b.disabled);
      if (!drive) return;
      drive.click();
      if (grid && !setup) {
        setup = true;
        document.title = "Testing race setup";
        return;
      }
      clicked = true;
      document.title = "Testing warm-up";
    }
    if (!window.__lcSim?.state().assetsReady) return;
    if (grid) {
      const race = window.__lcSim.session.race;
      if (race.kind !== "ai" || race.field.status().phase !== "racing") return;
    } else if (!document.body.innerText.includes("LAP TIME")) return;
    clearInterval(poll);
    document.title = "Testing grid";
    const ready = Math.round(performance.now());
    const toggle = () => window.dispatchEvent(new KeyboardEvent("keydown", {code:"F9"}));
    toggle();
    const times = [];
    let frame;
    let peakSpeed = 0;
    function sample(time) {
      times.push(time);
      // A launch can end in contact before the brake marker on a full grid.
      peakSpeed = Math.max(peakSpeed, window.__lcSim.session.getTelemetry().speedKmh);
      frame = requestAnimationFrame(sample);
    }
    frame = requestAnimationFrame(sample);
    if (sustained) {
      window.__lcSim.session.toggleAutopilot();
    } else {
      window.dispatchEvent(new KeyboardEvent("keydown", {code:"ArrowUp", key:"ArrowUp"}));
      setTimeout(() => {
        window.dispatchEvent(new KeyboardEvent("keyup", {code:"ArrowUp", key:"ArrowUp"}));
        window.dispatchEvent(new KeyboardEvent("keydown", {code:"ArrowDown", key:"ArrowDown"}));
      }, 5500);
      setTimeout(() => {
        window.dispatchEvent(new KeyboardEvent("keyup", {code:"ArrowDown", key:"ArrowDown"}));
      }, 8500);
    }
    setTimeout(() => {
      cancelAnimationFrame(frame);
      const intervals = times.slice(1).map((time, i) => time - times[i]).sort((a, b) => a - b);
      const average = Math.round(1000 * intervals.length / (times.at(-1) - times[0]));
      const p95 = intervals[Math.ceil(intervals.length * .95) - 1];
      const report = document.getElementById("cr-diagnostics")?.textContent || "";
      toggle();
      const cars = grid ? window.__lcSim.session.race.field.status().standings.length : 1;
      const pool = window.__lcVisualFx?.carPoolStats?.();
      const workerActive = !grid || report.includes("Simulation    worker");
      const ok = workerActive && cars === (grid ? 22 : 1) && peakSpeed > 25 && report.includes("Cache    ") && report.includes("textures") &&
        report.includes("fps") && !document.getElementById("cr-diagnostics");
      const perf = sustained ? (window.__lcSim.session.perfReport?.() || "").split("\n").filter(line => line.includes("draws")).slice(-2).join(" | ") : "";
      document.title = (ok && average > 0 ? "PASS " : "FAIL ") + cars + " cars " + ready + " ms peak " + Math.round(peakSpeed) +
        " km/h | " + (sustained ? "45s" : "12s") + " avg " + average + " fps p95 " + p95?.toFixed(1) + " ms | latest " + report.replaceAll("\n", " | ") +
        (pool ? " | opponent pool " + pool.draws + " draws / " + pool.instances + " instances" : "") + (perf ? " | " + perf : "");
    }, sustained ? 45000 : 12000);
  }, 150);
})();
