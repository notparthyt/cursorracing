export const OPEN_F1_API = "https://api.openf1.org/v1";
export const OPEN_F1_FIRST_YEAR = 2023;

export interface F1WatchSession {
  sessionKey: number;
  meetingKey: number;
  name: string;
  type: string;
  dateStart: string;
  circuit: string;
  country: string;
}

export interface F1WatchDriver {
  number: number;
  name: string;
  team: string;
  colour: string;
}

export interface F1WatchSample {
  timeMs: number;
  x: number;
  y: number;
  speedKph?: number;
  throttle?: number;
  brake?: number;
  gear?: number;
}

export interface F1WatchReplayDriver extends F1WatchDriver {
  samples: F1WatchSample[];
}

export interface F1WatchReplay {
  label: string;
  source: "openf1" | "csv";
  drivers: F1WatchReplayDriver[];
}

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : null;
}

function finite(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function teamColour(value: unknown): string {
  const raw = text(value).replace(/^#/, "");
  return /^[\da-f]{6}$/i.test(raw) ? `#${raw}` : "#e10600";
}

async function getArray(path: string, signal?: AbortSignal): Promise<unknown[]> {
  const response = await fetch(`${OPEN_F1_API}/${path}`, { signal });
  if (!response.ok) throw new Error(`OpenF1 request failed (${response.status} ${response.statusText}).`);
  const body: unknown = await response.json();
  if (!Array.isArray(body)) throw new Error("OpenF1 returned an unexpected response.");
  return body;
}

export async function fetchF1WatchSessions(year: number, signal?: AbortSignal): Promise<F1WatchSession[]> {
  const query = new URLSearchParams({ year: String(year) });
  const rows = await getArray(`sessions?${query}`, signal);
  return rows
    .map((value): F1WatchSession | null => {
      const row = record(value);
      if (!row) return null;
      const sessionKey = finite(row.session_key);
      const meetingKey = finite(row.meeting_key);
      const dateStart = text(row.date_start);
      if (sessionKey === null || meetingKey === null || !dateStart) return null;
      return {
        sessionKey,
        meetingKey,
        name: text(row.session_name) || text(row.session_type) || "Session",
        type: text(row.session_type) || "Other",
        dateStart,
        circuit: text(row.circuit_short_name) || text(row.location) || "Unknown circuit",
        country: text(row.country_name),
      };
    })
    .filter((session): session is F1WatchSession => session !== null)
    .sort((a, b) => Date.parse(a.dateStart) - Date.parse(b.dateStart));
}

export async function fetchF1WatchDrivers(sessionKey: number, signal?: AbortSignal): Promise<F1WatchDriver[]> {
  const query = new URLSearchParams({ session_key: String(sessionKey) });
  const rows = await getArray(`drivers?${query}`, signal);
  const drivers = new Map<number, F1WatchDriver>();
  for (const value of rows) {
    const row = record(value);
    if (!row) continue;
    const number = finite(row.driver_number);
    if (number === null || !Number.isInteger(number)) continue;
    const name =
      text(row.name_acronym) ||
      text(row.broadcast_name) ||
      [text(row.first_name), text(row.last_name)].filter(Boolean).join(" ") ||
      `Driver ${number}`;
    drivers.set(number, {
      number,
      name,
      team: text(row.team_name) || "F1",
      colour: teamColour(row.team_colour),
    });
  }
  return [...drivers.values()].sort((a, b) => a.number - b.number);
}

interface TimedTelemetry extends F1WatchSample {
  absoluteTime: number;
}

function parseOpenF1Rows(rows: readonly unknown[], kind: "location" | "car_data"): TimedTelemetry[] {
  const out: TimedTelemetry[] = [];
  for (const value of rows) {
    const row = record(value);
    if (!row) continue;
    const absoluteTime = Date.parse(text(row.date));
    if (!Number.isFinite(absoluteTime)) continue;
    const x = kind === "location" ? finite(row.x) : 0;
    const y = kind === "location" ? finite(row.y) : 0;
    if (x === null || y === null || (kind === "location" && x === 0 && y === 0 && finite(row.z) === 0)) continue;
    const sample: TimedTelemetry = { absoluteTime, timeMs: 0, x, y };
    const speed = kind === "car_data" ? finite(row.speed) : null;
    const throttle = kind === "car_data" ? finite(row.throttle) : null;
    const brake = kind === "car_data" ? finite(row.brake) : null;
    const gear = kind === "car_data" ? finite(row.n_gear) : null;
    if (speed !== null) sample.speedKph = speed;
    if (throttle !== null) sample.throttle = throttle;
    if (brake !== null) sample.brake = brake;
    if (gear !== null) sample.gear = gear;
    out.push(sample);
  }
  return out.sort((a, b) => a.absoluteTime - b.absoluteTime);
}

function nearestTelemetry(samples: readonly TimedTelemetry[], timeMs: number): TimedTelemetry | null {
  if (!samples.length) return null;
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (samples[mid].absoluteTime < timeMs) low = mid + 1;
    else high = mid;
  }
  const after = samples[low];
  const before = samples[Math.max(0, low - 1)];
  return Math.abs(before.absoluteTime - timeMs) <= Math.abs(after.absoluteTime - timeMs) ? before : after;
}

export async function fetchF1WatchReplay(
  session: F1WatchSession,
  driver: F1WatchDriver,
  signal?: AbortSignal
): Promise<F1WatchReplay> {
  const query = new URLSearchParams({
    session_key: String(session.sessionKey),
    driver_number: String(driver.number),
  });
  const [locationRows, carRows] = await Promise.all([
    getArray(`location?${query}`, signal),
    getArray(`car_data?${query}`, signal),
  ]);
  const locations = parseOpenF1Rows(locationRows, "location");
  if (locations.length < 2) throw new Error("OpenF1 has no usable location samples for this driver and session.");
  const carData = parseOpenF1Rows(carRows, "car_data");
  const start = locations[0].absoluteTime;
  return {
    label: `${session.circuit} · ${session.name} · ${driver.name}`,
    source: "openf1",
    drivers: [
      {
        ...driver,
        samples: locations.map((location) => {
          const telemetry = nearestTelemetry(carData, location.absoluteTime);
          const sample: F1WatchSample = { ...location, timeMs: location.absoluteTime - start };
          if (telemetry) {
            if (telemetry.speedKph !== undefined) sample.speedKph = telemetry.speedKph;
            if (telemetry.throttle !== undefined) sample.throttle = telemetry.throttle;
            if (telemetry.brake !== undefined) sample.brake = telemetry.brake;
            if (telemetry.gear !== undefined) sample.gear = telemetry.gear;
          }
          return sample;
        }),
      },
    ],
  };
}

function csvRows(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell.length === 0) {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((part) => part.trim())) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell);
  if (row.some((part) => part.trim())) rows.push(row);
  return rows;
}

const headerKey = (value: string) => value.replace(/[^a-z\d]/gi, "").toLowerCase();

function timeFromCsv(value: string): number | null {
  const raw = value.trim();
  if (!raw) return null;
  const date = Date.parse(raw);
  if (Number.isFinite(date) && /[-T/]/.test(raw)) return date;
  const clock = raw.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d+))?$/);
  if (clock) {
    const hours = Number(clock[1] ?? 0);
    const minutes = Number(clock[2]);
    const seconds = Number(clock[3]);
    const fraction = Number(`0.${clock[4] ?? "0"}`);
    return ((hours * 60 + minutes) * 60 + seconds + fraction) * 1000;
  }
  const numeric = finite(raw);
  if (numeric === null) return null;
  return Math.abs(numeric) > 1e9 ? numeric : numeric * 1000;
}

function cellAt(row: readonly string[], indexes: ReadonlyMap<string, number>, ...names: string[]): string {
  for (const name of names) {
    const index = indexes.get(name);
    if (index !== undefined) return row[index] ?? "";
  }
  return "";
}

export function parseF1TelemetryCsv(csv: string, fileName: string): F1WatchReplay {
  const rows = csvRows(csv);
  if (rows.length < 3) throw new Error("The CSV must include a header and at least two telemetry samples.");
  const indexes = new Map(rows[0].map((value, index) => [headerKey(value), index]));
  const xIndex = indexes.get("x");
  const yIndex = indexes.get("y");
  if (xIndex === undefined || yIndex === undefined) {
    throw new Error("This CSV has no X/Y car-position columns. Import the TracingInsights telemetry CSV, not laps or weather.");
  }

  const rawSamples = new Map<string, Array<{ sample: F1WatchSample; absoluteTime: number }>>();
  const metadata = new Map<string, F1WatchDriver>();
  const importedNumbers = new Map<string, number>();
  rows.slice(1).forEach((row, rowIndex) => {
    const x = finite(row[xIndex]);
    const y = finite(row[yIndex]);
    if (x === null || y === null || (x === 0 && y === 0)) return;
    const explicitNumber = cellAt(row, indexes, "drivernumber", "drivernumber").trim();
    const driverLabel = cellAt(row, indexes, "driver", "drivername", "broadcastname", "nameacronym").trim();
    const rawDriver = explicitNumber || driverLabel;
    const number = finite(explicitNumber || driverLabel);
    const numericDriver = number !== null && Number.isInteger(number) ? number : null;
    const driverKey = numericDriver !== null ? String(numericDriver) : rawDriver ? rawDriver.toLowerCase() : "0";
    if (numericDriver === null && rawDriver && !importedNumbers.has(driverKey)) importedNumbers.set(driverKey, -importedNumbers.size - 1);
    const driverNumber = numericDriver ?? importedNumbers.get(driverKey) ?? 0;
    const existing = metadata.get(driverKey);
    const name =
      cellAt(row, indexes, "nameacronym", "abbreviation", "drivername", "broadcastname", "driver") ||
      rawDriver ||
      (driverNumber ? `Driver ${driverNumber}` : "Imported driver");
    const team = cellAt(row, indexes, "teamname", "team") || "Imported data";
    metadata.set(driverKey, {
      number: driverNumber,
      name: existing?.name ?? name,
      team: existing?.team === "Imported data" ? team : existing?.team ?? team,
      colour: teamColour(cellAt(row, indexes, "teamcolour", "teamcolor") || existing?.colour),
    });

    const dateTime = cellAt(row, indexes, "date", "datetime", "timestamp", "sessiontime", "time");
    const absoluteTime = timeFromCsv(dateTime) ?? rowIndex * 100;
    const speed = finite(cellAt(row, indexes, "speed", "speedkph"));
    const throttle = finite(cellAt(row, indexes, "throttle"));
    const brake = finite(cellAt(row, indexes, "brake"));
    const gear = finite(cellAt(row, indexes, "ngear", "gear"));
    const sample: F1WatchSample = { timeMs: 0, x, y };
    if (speed !== null) sample.speedKph = speed;
    if (throttle !== null) sample.throttle = throttle;
    if (brake !== null) sample.brake = brake;
    if (gear !== null) sample.gear = gear;
    const samples = rawSamples.get(driverKey) ?? [];
    samples.push({ sample, absoluteTime });
    rawSamples.set(driverKey, samples);
  });

  const drivers: F1WatchReplayDriver[] = [];
  for (const [driverKey, samples] of rawSamples) {
    samples.sort((a, b) => a.absoluteTime - b.absoluteTime);
    const start = samples[0]?.absoluteTime ?? 0;
    const normalized = samples.map(({ sample, absoluteTime }) => ({ ...sample, timeMs: absoluteTime - start }));
    const uniquePositions = new Set(normalized.map((sample) => `${sample.x},${sample.y}`));
    if (normalized.length < 2 || uniquePositions.size < 2) continue;
    drivers.push({ ...metadata.get(driverKey)!, samples: normalized });
  }
  drivers.sort((a, b) => a.number - b.number);
  if (!drivers.length) throw new Error("No moving car positions were found in this CSV.");
  return { label: fileName.replace(/\.csv$/i, ""), source: "csv", drivers };
}
