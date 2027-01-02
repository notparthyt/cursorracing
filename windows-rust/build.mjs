// Node streams the payload after linking. rustc only sees the small asset table.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

const desktop = process.argv.includes('--desktop');
const skipChecks = process.argv.includes('--skip-checks');
const targetTriple = process.argv.find(arg => arg.startsWith('--target='))?.slice('--target='.length) || null;
const args = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
const root = resolve(args[0] ?? 'artifacts/native-game');
const dest = resolve(args[1] ?? (desktop ? 'artifacts/CursorRacing.exe' : 'artifacts/CursorRacing-Rust.exe'));
if (!dest.endsWith('.exe')) throw Error('Expected .exe output');
const work = mkdtempSync(join(tmpdir(), 'cr-rust-'));
const read = path => readFileSync(join(root, path), 'utf8');
const {api} = JSON.parse(read('network.json'));
if (api && !/^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9_-]+)*$/i.test(api)) throw Error('Invalid API');
const connect = api ? new URL(api).origin + ' ' + new URL(api).origin.replace('https:', 'wss:') : '';
const names = [];
for (const entry of readdirSync(root, {recursive:true,withFileTypes:true})) {
  if (entry.isSymbolicLink()) throw Error('Unexpected link');
  if (entry.isDirectory()) continue;
  const name = join(entry.parentPath,entry.name).slice(root.length+1).replaceAll('\\','/');
  const generatedSecurityRoute = /^_next\/static\/chunks\/app\/\.well-known\/security\.txt\/route-[A-Za-z0-9_-]+\.js$/.test(name);
  const hiddenPath = /(^|\/)\./.test(name) && !generatedSecurityRoute;
  if (!entry.isFile() || !/^[A-Za-z0-9_/.-]+$/.test(name) || hiddenPath || /\.(map|tsx?|pem|key|pfx|jks|keystore)$/i.test(name))
    throw Error('Unexpected asset ' + name);
  names.push(name);
}
for (const file of ['play.html','CREDITS.md','LICENSE','LICENSE-F1-MIT','THIRD_PARTY_NOTICES.md',
  ...JSON.parse(read('tracks/index.json')).flatMap(({id}) => [`tracks/${id}/track_data.json`,`tracks/${id}/${id}.glb`])]) {
  if (!names.includes(file)) throw Error('Missing ' + file);
}
let size = 0;
const table = [];
const hashes = new Map();
async function digest(name) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(join(root,name))) hash.update(chunk);
  return hash.digest('hex');
}
for (const name of names.sort()) {
  const n = statSync(join(root,name)).size;
  const hash = await digest(name);
  hashes.set(name, hash);
  table.push(`Asset { name:"${name}", start:${size}, size:${n}, etag:"${hash}" }`);
  size += n;
}
const index = join(work, 'assets.rs');
writeFileSync(index,`const PAYLOAD:u64=${size};
const CONNECT:&str="${connect}";
static FILES:&[Asset]=&[\n${table.join(',\n')}\n];\n`);
const env = { ...process.env, CR_ASSET_INDEX: index };
for (const key in env) if (/BATON/i.test(key)) delete env[key];
function compile(file, flags) {
  execFileSync(env.RUSTC || 'rustc', ['--edition=2021', ...(targetTriple ? ['--target', targetTriple] : []), join(import.meta.dirname,'main.rs'),...flags,'-o',file],
    {stdio:'inherit',env,cwd:work});
}
if (!skipChecks) {
  const test = join(work,'checks.exe');
  compile(test,['--test']);
  execFileSync(test,[],{stdio:'inherit',env});
}
let shell = join(work,'shell.exe');
if (desktop) {
  const cwd = import.meta.dirname;
  const targetDir = resolve(env.CARGO_TARGET_DIR || join(cwd, 'target'));
  const profile = process.argv.includes('--dev') ? 'debug' : 'release';
  const flags = ['--locked', '--target-dir', targetDir];
  if (targetTriple) flags.push('--target', targetTriple);
  if (profile === 'release') flags.push('--release');
  execFileSync('cargo', ['build', ...flags], { cwd, env, stdio: 'inherit' });
  shell = join(targetDir, ...(targetTriple ? [targetTriple] : []), profile, 'CursorRacing.exe');
} else {
  compile(shell,['-Copt-level=3','-Clto=fat','-Ccodegen-units=1','-Cpanic=abort','-Cstrip=symbols','-Ctarget-feature=+crt-static']);
}
const pending = dest + '.partial-' + process.pid;
await pipeline(createReadStream(shell), createWriteStream(pending, {flags:'wx'}));
for (const name of names) {
  const hash = createHash('sha256');
  const input = createReadStream(join(root,name),{highWaterMark:512*1024});
  input.on('data', chunk => hash.update(chunk));
  await pipeline(input,createWriteStream(pending,{flags:'a'}));
  if (hash.digest('hex') !== hashes.get(name)) throw Error('Changed during build: ' + name);
}
const total = statSync(pending).size;
if (total !== statSync(shell).size + size) throw Error('Truncated package');
renameSync(pending,dest);
if (desktop) {
  const loader = [
    join(dirname(shell), 'WebView2Loader.dll'),
    join(dirname(dest), 'WebView2Loader.dll'),
    join(import.meta.dirname, '..', 'packages', 'WebView2Loader.dll'),
    ...(process.env.CARGO_TARGET_DIR
      ? (() => {
          const buildRoot = join(process.env.CARGO_TARGET_DIR, 'release', 'build');
          return readdirSync(buildRoot, { withFileTypes: true })
            .filter(entry => entry.isDirectory() && entry.name === 'webview2-com-sys')
            .flatMap(entry => readdirSync(join(buildRoot, entry.name), { withFileTypes: true })
              .filter(hash => hash.isDirectory())
              .map(hash => join(buildRoot, entry.name, hash.name, 'out', 'x64', 'WebView2Loader.dll')));
        })()
      : []),
  ].find(path => existsSync(path));
  if (!loader) throw Error('Missing WebView2Loader.dll beside the desktop shell or in packages/');
  mkdirSync(dirname(dest), {recursive:true});
  copyFileSync(loader, join(dirname(dest), 'WebView2Loader.dll'));
}
console.log({assets:names.length, shellBytes:total-size, payloadBytes:size, total, dest});
