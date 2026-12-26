import type { AeroRideHeightMap } from "../f12026-car/F12026CarConfig";
import { AERO_WASM_BASE64 } from "./aero-bytes";
import { evaluateAeroMapJs } from "./aero-map";

type Result = { cl: number; cd: number; balance: number };
interface Kernel {
  memory: WebAssembly.Memory;
  buffer_ptr(): number;
  buffer_capacity(): number;
  eval_aero_map(offset: number, columns: number, rows: number, front: number, rear: number): void;
}
interface PackedMap { offset: number; columns: number; rows: number }
let kernel: Kernel | null | undefined;
let memory: Float64Array | undefined;
let nextOffset = 3;
let useWasm: boolean | undefined;
const maps = new WeakMap<AeroRideHeightMap, PackedMap | null>();

function initialize(): Kernel | null {
  if (kernel !== undefined) return kernel;
  try {
    const bytes = Uint8Array.from(atob(AERO_WASM_BASE64), c => c.charCodeAt(0));
    kernel = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as unknown as Kernel;
    memory = new Float64Array(kernel.memory.buffer, kernel.buffer_ptr(), kernel.buffer_capacity());
  } catch {
    kernel = null;
  }
  return kernel;
}

export function aeroWasmAvailable(): boolean {
  return initialize() !== null;
}

function pack(map: AeroRideHeightMap): PackedMap | null {
  if (maps.has(map)) return maps.get(map)!;
  const columns = map.frontRh.length, rows = map.rearRh.length;
  const count = columns + rows + 3 * columns * rows;
  const tables = [map.cl, map.cd, map.balance];
  if (!memory || !columns || !rows || nextOffset + count > memory.length ||
      !map.frontRh.every(Number.isFinite) || !map.rearRh.every(Number.isFinite) ||
      tables.some(t => t.length !== rows || t.some(r => r.length !== columns || !r.every(Number.isFinite)))) {
    maps.set(map, null);
    return null;
  }
  const offset = nextOffset;
  memory.set(map.frontRh, nextOffset); nextOffset += columns;
  memory.set(map.rearRh, nextOffset); nextOffset += rows;
  for (const table of tables) for (const row of table) {
    memory.set(row, nextOffset); nextOffset += columns;
  }
  const packed = { offset, columns, rows };
  maps.set(map, packed);
  return packed;
}

/** Direct kernel entry for parity tests and measurements. */
export function evaluateAeroMapWasm(map: AeroRideHeightMap, front: number, rear: number, out: Result): boolean {
  const wasm = initialize();
  const packed = wasm && Number.isFinite(front) && Number.isFinite(rear) ? pack(map) : null;
  if (!wasm || !memory || !packed) return false;
  wasm.eval_aero_map(packed.offset, packed.columns, packed.rows, front, rear);
  out.cl = memory[0];
  out.cd = memory[1];
  out.balance = memory[2];
  return true;
}

/** Measure once per worker. Small lookups can be faster in JavaScript on some CPUs. */
function selectKernel(map: AeroRideHeightMap): boolean {
  if (!initialize() || typeof performance === "undefined") return false;
  const out = { cl: 0, cd: 0, balance: 0 };
  if (!evaluateAeroMapWasm(map, map.frontRh[0], map.rearRh[0], out)) return false;
  const run = (wasm: boolean, count: number): number => {
    const start = performance.now();
    let checksum = 0;
    for (let i = 0; i < count; i++) {
      const front = (i % 101) * 0.001, rear = ((i * 7) % 101) * 0.001;
      if (wasm) evaluateAeroMapWasm(map, front, rear, out);
      else evaluateAeroMapJs(map, front, rear, out);
      checksum += out.cl;
    }
    if (!Number.isFinite(checksum)) return Infinity;
    return performance.now() - start;
  };
  run(false, 12000);
  run(true, 12000);
  const js: number[] = [], native: number[] = [];
  for (let i = 0; i < 3; i++) {
    js.push(run(false, 30000));
    native.push(run(true, 30000));
  }
  return native.sort((a, b) => a - b)[1] < js.sort((a, b) => a - b)[1] * 0.9;
}

/** Keep the faster equivalent implementation for the lifetime of the simulation worker. */
export function evaluateAeroMap(map: AeroRideHeightMap, front: number, rear: number, out: Result): void {
  if (useWasm === undefined) useWasm = selectKernel(map);
  if (useWasm && evaluateAeroMapWasm(map, front, rear, out)) return;
  evaluateAeroMapJs(map, front, rear, out);
}
