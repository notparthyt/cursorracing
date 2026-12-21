// Run with node scripts/verify/browser-textures.mjs using installed Chrome (no browser download).
import { chromium } from "playwright-core";
import { build } from "esbuild";
import assert from "node:assert/strict";

const bundle = await build({
  stdin: { contents: `
    import { createGltfLoader } from "./src/lib/render/gltf-loader";
    import { PHONE_CAR_TEXTURE_BUDGET } from "./src/lib/render/gltf-texture-budget";
    import * as THREE from "three";
    window.measure = async () => {
      const bytes = await (await fetch("/model.glb")).arrayBuffer();
      const renderer = new THREE.WebGLRenderer();
      const gl = renderer.getContext(), ext = gl.getExtension("WEBGL_debug_renderer_info");
      const gpu = ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
      const samples = [];
      for (let i = 0; i < 5; i++) {
        const loader = createGltfLoader({embeddedTextureBudget: PHONE_CAR_TEXTURE_BUDGET});
        const start = performance.now();
        const { scene } = await loader.parseAsync(bytes.slice(0), "");
        const parsed = performance.now();
        const textures = new Set(), images = new Set();
        scene.traverse(m => {
          if (!m.isMesh) return;
          for (const mat of [m.material].flat()) for (const v of Object.values(mat)) {
            if (v?.isTexture) { textures.add(v); images.add(v.image); }
          }
        });
        for (const texture of textures) renderer.initTexture(texture);
        gl.finish();
        const upload = performance.now() - parsed;
        const MiB = [...images].reduce((n, im) => n + im.width * im.height * 16 / 3, 0) / 1048576;
        samples.push({ms: Math.round(parsed-start), upload: Math.round(upload), MiB: +MiB.toFixed(2),
          maps: textures.size, images: images.size, filters: [...new Set([...textures].map(t => t.minFilter))]});
        for (const texture of textures) texture.dispose();
        for (const im of images) im.close?.();
      }
      renderer.dispose();
      return {gpu, samples};
    };
  `, resolveDir: process.cwd() },
  bundle: true, write: false, define: { "process.env": "{}" },
});
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.on("pageerror", error => console.error(error));
  await page.route("**/*", route => new URL(route.request().url()).pathname === "/model.glb"
    ? route.fulfill({path:"public/cars/hyper-rb22/model/redbull22-LOD1.glb"})
    : route.fulfill({contentType:"text/html",body:"<!doctype html><title>Texture test</title>"}));
  await page.goto("http://127.0.0.1/");
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const result = await page.evaluate(() => window.measure());
  console.log(JSON.stringify(result));
  assert.ok(result.samples.every(s => s.images === 34 && s.maps === 34 && !s.filters.includes(1007) && s.MiB > 0 && s.MiB <= 96), "Phone car budget was bypassed");
} finally {
  await browser.close();
}
