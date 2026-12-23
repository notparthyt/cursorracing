import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, mkdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const [outputArg, ...inputs] = process.argv.slice(2);
if (!outputArg || inputs.length === 0) throw new Error("Usage: node scripts/release/split-large-assets.mjs <output-dir> <file>...");

const output = resolve(outputArg);
mkdirSync(output, { recursive: true });
const partBytes = 1_800_000_000;
const lines = [];
const files = [];

for (const inputArg of inputs) {
  const input = resolve(inputArg);
  const length = statSync(input).size;
  const fullHash = createHash("sha256");
  let partNo = 0;
  for (let start = 0; start < length; start += partBytes) {
    partNo++;
    const end = Math.min(length - 1, start + partBytes - 1);
    const name = `${basename(input)}.part${String(partNo).padStart(2, "0")}`;
    const dest = join(output, name);
    const partHash = createHash("sha256");
    const track = new Transform({
      transform(chunk, _encoding, callback) {
        partHash.update(chunk);
        fullHash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(
      createReadStream(input, { start, end }),
      track,
      createWriteStream(dest, { flags: "wx" }),
    );
    lines.push(`${partHash.digest("hex")}  ${name}`);
    files.push({ name, size: end - start + 1 });
    console.log(`Created ${name} (${end - start + 1} bytes)`);
  }
  lines.push(`${fullHash.digest("hex")}  ${basename(input)}  # assembled file`);
}

writeFileSync(join(output, "SHA256SUMS.txt"), `${lines.join("\n")}\n`, { flag: "wx" });
writeFileSync(join(output, "release-parts.json"), `${JSON.stringify({ partBytes, files }, null, 2)}\n`, { flag: "wx" });
console.log(`Wrote ${files.length} part files to ${output}`);
