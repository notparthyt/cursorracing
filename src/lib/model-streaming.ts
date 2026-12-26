import models from "./generated/model-streams.json";

const catalogue: Record<string, { oid: string; url: string }> = models;
const base = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "");
const origin = (process.env.NEXT_PUBLIC_CURSORRACING_ASSET_ORIGIN || "").replace(/\/+$/, "");
const enabled = process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_CURSORRACING_LOCAL !== "1";

/** Only replace authored model URLs listed in the build manifest. Mods and local bundles stay local. */
export function streamModelUrl(url: string): string {
  if (!enabled || !url.startsWith("/")) return url;
  const path = base && url.startsWith(base + "/") ? url.slice(base.length) : url;
  const model = catalogue[path];
  if (!model) return url;
  return origin ? `${origin}${path}?v=${model.oid}` : model.url;
}
