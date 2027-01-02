// Exercise the actual packaged server. No browser, profile or saved-game access.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { createReadStream, readdirSync } from "node:fs";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const stage = resolve(process.argv[2] ?? "artifacts/native-game");
const exe = resolve(process.argv[3] ?? "artifacts/CursorRacing-Rust.exe");
const origin = "http://127.0.0.1:48731";
const get = (path, options) => fetch(origin + path, { signal: AbortSignal.timeout(5000), ...options });
const play = readFileSync(join(stage, "play.html"), "utf8");
if (await get("/play", { method: "HEAD" }).catch(() => null)) throw new Error("Stop the existing server before testing.");
const server = spawn(exe, ["--no-browser"], { windowsHide: true, stdio: "inherit" });
await once(server, "spawn");
const exit = once(server, "exit");
try {
  let page;
  for (let i = 0; i < 100 && server.exitCode === null; i++) {
    page = await get("/play").catch(() => null);
    if (page) break;
    await delay(150);
  }
  assert.equal(page?.status, 200, "launch failed");
  assert.equal(await page.text() === play, true, "packaged page differs from staged page");
  assert.equal(page.headers.get("cross-origin-opener-policy"), "same-origin");
  assert.equal(page.headers.get("cross-origin-embedder-policy"), "require-corp");
  assert.match(page.headers.get("content-security-policy"), /script-src[^;]*'unsafe-eval'/,
    "Three.js KTX2 Basis worker needs eval permission to initialize its bundled transcoder");
  const freeRoam = await get("/free-roam");
  assert.equal(freeRoam.status, 200, "Free Roam route is not available in the packaged app");
  const freeRoamHtml = await freeRoam.text();
  assert.match(freeRoamHtml, /CursorRacing Free Roam/i, "Free Roam page did not render");
  assert.match(freeRoamHtml, /app\/free-roam\/page-/, "Free Roam client bundle is missing");
  const revalidated = await get("/play", { headers: { "If-None-Match": page.headers.get("etag") } });
  assert.equal(revalidated.status, 304);
  assert.match(revalidated.headers.get("content-security-policy"), /script-src[^;]*'unsafe-eval'/,
    "a revalidated WebView cache must receive the KTX2 worker CSP too");
  assert.equal(revalidated.headers.get("cross-origin-embedder-policy"), "require-corp");
  assert.equal((await get("/play", { method: "POST" })).status, 405);
  assert.equal((await get("/play", { headers: { Origin: "https://other.invalid" } })).status, 403);
  assert.equal((await get("/api")).status, 404);
  const stats = async () => (await get("/runtime/stats")).json();
  const before = await stats();
  const copies = await Promise.all(Array.from({length: 6}, async () => (await get("/tracks/index.json")).text()));
  assert.ok(copies.every(copy => copy === readFileSync(join(stage, "tracks/index.json"), "utf8")));
  const after = await stats();
  assert.equal(after.hits - before.hits, 5);
  assert.equal(after.misses - before.misses, 1);
  assert.ok(after.reserved <= after.limit);
  const chunks = new Set(Array.from(play.matchAll(/src="(\/_next\/static\/[^"]+\.js)"/g), m => m[1]));
  assert.ok(chunks.size > 0, "no static scripts found");
  for (const path of chunks) {
    const r = await get(path, { method: "HEAD" });
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get("content-type"), /javascript/);
    assert.equal(r.headers.get("cache-control"), "private, no-cache", path);
    assert.equal((await get(path, { headers: { "If-None-Match": r.headers.get("etag") } })).status, 304, path);
  }
  const files = readdirSync(stage,{recursive:true,withFileTypes:true}).filter(e=>e.isFile())
    .map(e=>join(e.parentPath,e.name).slice(stage.length).replaceAll("\\","/"));
  const models = files.filter(name=>name.endsWith(".glb"));
  for (const path of models) {
    const r = await get(path, { headers: { Range: "bytes=0-3" } });
    assert.equal(r.status, 206, path);
    assert.equal(await r.text(), "glTF");
    assert.equal(r.headers.get("content-type"), "model/gltf-binary");
    const full = await get(path, { method: "HEAD" });
    assert.equal(full.headers.get("cache-control"), "private, no-cache");
    assert.equal((await get(path, { headers: { "If-None-Match": full.headers.get("etag") } })).status, 304);
  }
  async function digest(stream) {
    const hash=createHash("sha256");
    for await (const part of stream) hash.update(part);
    return hash.digest("hex");
  }
  for (const path of files) {
    const res=await get(path);
    assert.equal(res.status,200,path);
    assert.equal(await digest(res.body),await digest(createReadStream(join(stage,path))),path);
  }
  console.log("PASS",files.length,"asset digests from the running EXE");
  console.log("PASS packaged /play, isolation, conditional cache, method/origin restrictions,", chunks.size, "scripts,", models.length, "model ranges");
} finally {
  if (server.exitCode === null) server.kill();
  await exit;
}
