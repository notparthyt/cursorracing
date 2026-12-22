(() => {
  if (window !== top || location.origin !== "http://127.0.0.1:48731") return;
  let panel, timer, frame, renderer;
  let last = 0;
  const intervals = [];
  window.addEventListener("cr:renderer", event => { renderer = event.detail; });
  function sample(time) {
    if (last) intervals.push(time - last);
    last = time;
    frame = requestAnimationFrame(sample);
  }
  async function refresh() {
    const current = panel;
    renderer = null;
    window.dispatchEvent(new Event("cr:sample"));
    const stats = renderer;
    const times = intervals.splice(0).sort((a, b) => a - b);
    const fps = Math.round(1000 * times.length / times.reduce((a, b) => a + b, 0));
    const rows = ["CursorRacing    /    F9"];
    if (times.length) rows.push(fps + " fps    p95 " + times[Math.ceil(times.length * .95) - 1].toFixed(1) + " ms");
    if (stats) {
      rows.push(stats.backend + "    " + stats.width + " × " + stats.height,
        "Simulation    " + (stats.worker ? "worker" : "main thread"),
        stats.textures + " textures    " + stats.geometries + " geometries",
        "Latest render    " + stats.calls + " calls");
    }
    try {
      const cache = await (await fetch("/runtime/stats")).json();
      rows.push("Cache    " + (cache.reserved / 1048576).toFixed(2) + " / " + cache.limit / 1048576 + " MiB",
        cache.hits + " hits    " + cache.misses + " misses");
    } catch { rows.push("Cache unavailable"); }
    current.textContent = rows.join("\n");
  }
  window.addEventListener("keydown", event => {
    if (event.code !== "F9" || event.repeat || !document.body) return;
    event.preventDefault();
    if (panel) {
      panel.remove();
      panel = null;
      clearInterval(timer);
      cancelAnimationFrame(frame);
      intervals.length = last = 0;
      return;
    }
    panel = document.createElement("pre");
    panel.id = "cr-diagnostics";
    panel.style.cssText = "position:fixed;top:12px;right:12px;z-index:2147483647;pointer-events:none;margin:0;padding:12px 16px;background:#101418ed;color:white;border-left:3px solid #ff7140;font:13px/1.55 Consolas,monospace";
    document.body.append(panel);
    frame = requestAnimationFrame(sample);
    timer = setInterval(refresh, 1000);
    refresh();
  });
})();
