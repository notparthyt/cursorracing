import assert from "node:assert/strict";
import test from "node:test";
import worker from "../cloudflare/cursorracing-assets/worker.js";

const oid = "a".repeat(64);
const url = "https://assets.example/tracks/test/test.glb?v=" + oid;
const data = new Uint8Array([1, 2, 3, 4, 5]);
const bucket = {
  async head(key) {
    if (key.endsWith(".br")) return {size: 3, httpEtag: '"br"'};
    return {size: data.length, httpEtag: '"original"'};
  },
  async get(key, options) {
    if (options.onlyIf.get("If-None-Match") === '"original"') return this.head(key);
    if (options.range) return {
      ...await this.head(key), body: data.slice(1, 3), range: {offset: 1, length: 2}
    };
    return {...await this.head(key), body: key.endsWith(".br") ? data.slice(0, 3) : data};
  }
};

test("model delivery selects encoded variants and preserves byte ranges", async () => {
  const env = {MODELS: bucket};
  const br = await worker.fetch(new Request(url, {headers: {"Accept-Encoding": "br, gzip"}}), env);
  assert.equal(br.headers.get("Content-Encoding"), "br");
  assert.equal(br.headers.get("X-File-Size"), "5");
  const range = await worker.fetch(new Request(url, {headers: {"Range": "bytes=1-2", "Accept-Encoding": "br"}}), env);
  assert.equal(range.status, 206);
  assert.equal(range.headers.get("Content-Encoding"), null);
  assert.equal(range.headers.get("Content-Range"), "bytes 1-2/5");
  assert.deepEqual([...new Uint8Array(await range.arrayBuffer())], [2, 3]);
  const unchanged = await worker.fetch(new Request(url, {headers: {"If-None-Match": '"original"'}}), env);
  assert.equal(unchanged.status, 304);
  const missing = await worker.fetch(new Request("https://assets.example/test.glb"), env);
  assert.equal(missing.status, 404);
});
