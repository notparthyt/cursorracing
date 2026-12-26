import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { LAUNCHER_ART, PRESS_SCREENSHOTS } from "../../src/lib/press.ts";

const root = "public/press";
const files = [];
for (const [folder, names] of [
  ["screenshots", PRESS_SCREENSHOTS.map(s => s.file)],
  ["launcher", LAUNCHER_ART.filter(s => s.file.endsWith(".jpg")).map(s => s.file)],
]) {
  const thumbs = join(root, folder, "thumbs");
  mkdirSync(thumbs, { recursive: true });
  for (const name of names) {
    await sharp(join(root, folder, name)).resize(1024, 576, { fit: "contain", background: "#090b10" })
      .webp({ quality: 82 }).toFile(join(thumbs, name.replace(/\.jpg$/, ".webp")));
  }
}
for (const s of PRESS_SCREENSHOTS) files.push(["screenshots/" + s.file, join(root, "screenshots", s.file)]);
for (const a of LAUNCHER_ART) files.push(["launcher/" + a.file, join(root, "launcher", a.file)]);
files.push(["logos/banner.png", join(root, "banner.png")]);
files.push(["logos/mark.png", "public/branding/cursor-racing-mark.png"]);
files.push(["CREDITS.md", "CREDITS.md"]);

// Store already-compressed images without recompressing them. The central directory uses ZIP32.
const local = [], central = [];
let offset = 0;
for (const [name, path] of files) {
  const filename = Buffer.from(name);
  const data = readFileSync(path);
  const crc = crc32(data);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x800, 6);
  header.writeUInt16LE(0x21, 12);
  header.writeUInt32LE(crc, 14);
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(filename.length, 26);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(20, 4);
  header.copy(entry, 6, 4, 30);
  entry.writeUInt32LE(offset, 42);
  local.push(header, filename, data);
  central.push(entry, filename);
  offset += header.length + filename.length + data.length;
}
const directory = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(directory.length, 12);
end.writeUInt32LE(offset, 16);
writeFileSync(join(root, "cursorracing-press-kit.zip"), Buffer.concat([...local, directory, end]));
console.log("CursorRacing press thumbnails and ZIP created");
