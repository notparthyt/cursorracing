import { createRequire } from "node:module";
import path from "node:path";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import { maskContentKeys } from "./src/lib/content-key-mask";
import { devTestContentRewrites } from "./scripts/lib/dev-test-content";

const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "");
const githubPages = process.env.NEXT_PUBLIC_GITHUB_PAGES === "1";

// Other machines on the LAN testing `next dev` (e.g. NEXT_DEV_ORIGINS=192.168.1.196): Next blocks their dev requests otherwise
const devOrigins = (process.env.NEXT_DEV_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean);

// A git worktree's node_modules live in the main checkout, outside the folder Turbopack takes as its root: name the
// main checkout here (NEXT_TURBOPACK_ROOT=/path/to/librecorsa) to build or run a worktree with Turbopack
const turbopackRoot = process.env.NEXT_TURBOPACK_ROOT;

// Development serves the local catalogue and explicitly configured test packages.
const devFetched: NextConfig["rewrites"] = async () => ({
  beforeFiles: [],
  afterFiles: [],
  fallback: await devTestContentRewrites(),
});

// The key the hosted models are sealed with (docs/HOSTED-CONTENT.md; CI's secret, or .env.local): the bundle gets it
// masked (src/lib/sealed-content.ts reads it), never as written. Without it the game can't open hosted models
const contentSeal = maskContentKeys(process.env.LIBRECORSA_CONTENT_KEY);

// One three.js for the whole bundle. Webpack looks for a package in every node_modules up the tree, including a
// node_modules inside node_modules, which Node skips: a copied node_modules carrying a link to another checkout's then
// gives the libraries' `three` (takram, postprocessing) a second copy, and their `instanceof WebGLRenderer` fails on the
// game's renderer (the physical sky stopped with "reading 'hasFeature'"). Every `three` request goes to the package
// Node finds from here.
const threeDir = path.dirname(path.dirname(createRequire(path.join(process.cwd(), "package.json")).resolve("three")));
const oneThree: Record<string, string> = {
  three$: path.join(threeDir, "build/three.module.js"),
  "three/webgpu$": path.join(threeDir, "build/three.webgpu.js"),
  "three/tsl$": path.join(threeDir, "build/three.tsl.js"),
  "three/addons": path.join(threeDir, "examples/jsm"),
  "three/examples/jsm": path.join(threeDir, "examples/jsm"),
  "three/src": path.join(threeDir, "src"),
};

const nextConfig = (phase: string): NextConfig => ({
  reactStrictMode: true,
  // Keep the large Three.js and track bundles from retaining duplicate compiler strings
  // during the client/server webpack passes on low-memory Windows build hosts.
  experimental: { cpus: 1, webpackMemoryOptimizations: true, webpackBuildWorker: true },
  // Always set: with a `webpack` config and no `turbopack` one, Next 16 stops a default (Turbopack) `next dev` / `next build`
  turbopack: turbopackRoot ? { root: turbopackRoot } : {},
  ...(devOrigins.length ? { allowedDevOrigins: devOrigins } : {}),
  output: "export",
  trailingSlash: githubPages,
  env: { LC_CONTENT_SEAL: contentSeal },
  webpack: (config: { resolve: { alias: Record<string, unknown> }; cache?: boolean | object }) => {
    config.resolve.alias = { ...config.resolve.alias, ...oneThree };
    // The local desktop export has a very large static asset graph. Webpack's in-memory module cache can request
    // multi-gigabyte contiguous allocations on Windows, so this opt-in path trades a slower compile for bounded memory.
    if (process.env.CURSORRACING_BUILD_MEMORY_SAFE === "1") config.cache = false;
    return config;
  },
  images: {
    unoptimized: true,
  },
  ...(basePath
    ? {
        basePath,
        assetPrefix: `${basePath}/`,
      }
    : {}),
  ...(phase === PHASE_DEVELOPMENT_SERVER ? { rewrites: devFetched } : {}),
});

export default nextConfig;

