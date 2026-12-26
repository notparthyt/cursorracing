import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";

// Native bundles keep their models for offline play.
if (process.env.NEXT_PUBLIC_CURSORRACING_LOCAL === "1") process.exit(0);

const root = resolve(process.argv[2] || "out");
const models = JSON.parse(readFileSync("src/lib/generated/model-streams.json", "utf8"));
let count = 0;
for (const key of Object.keys(models)) {
  const file = resolve(root, "." + key);
  const rel = relative(root, file);
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || !key.endsWith(".glb")) throw new Error("Invalid model path");
  if (existsSync(file)) { unlinkSync(file); count++; }
}
console.log("Removed", count, "streamed models from the web export");
