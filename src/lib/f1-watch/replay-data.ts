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
  distanceM?: number;
  relativeDistance?: number;
  lapProgress?: number;
  lateralOffsetM?: number;
  gridOffsetM?: number;
  travelDistanceM?: number;
  speedKph?: number;
  throttle?: number;
  brake?: number;
  gear?: number;
  drs?: number;
}

export interface F1WatchReplayDriver extends F1WatchDriver {
  samples: F1WatchSample[];
}

export interface F1WatchReplay {
  label: string;
  source: "openf1" | "csv";
  motion: "recorded" | "sector-reconstruction";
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
    const drs = kind === "car_data" ? finite(row.drs) : null;
    if (speed !== null) sample.speedKph = speed;
    if (throttle !== null) sample.throttle = throttle;
    if (brake !== null) sample.brake = brake;
    if (gear !== null) sample.gear = gear;
    if (drs !== null) sample.drs = drs;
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
  let travelledSoFar = 0;
  return {
    label: `${session.circuit} · ${session.name} · ${driver.name}`,
    source: "openf1",
    motion: "recorded",
    drivers: [
      {
        ...driver,
        samples: locations.map((location, index) => {
          const telemetry = nearestTelemetry(carData, location.absoluteTime);
          const sample: F1WatchSample = { ...location, timeMs: location.absoluteTime - start };
          if (index > 0) {
            const previous = locations[index - 1];
            const travelled = Math.hypot(location.x - previous.x, location.y - previous.y);
            if (travelled < 100) travelledSoFar += travelled;
          }
          sample.travelDistanceM = travelledSoFar;
          if (telemetry) {
            if (telemetry.speedKph !== undefined) sample.speedKph = telemetry.speedKph;
            if (telemetry.throttle !== undefined) sample.throttle = telemetry.throttle;
            if (telemetry.brake !== undefined) sample.brake = telemetry.brake;
            if (telemetry.gear !== undefined) sample.gear = telemetry.gear;
            if (telemetry.drs !== undefined) sample.drs = telemetry.drs;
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
  const duration = raw.match(/^(?:(\d+)\s+days?\s+)?(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d+))?$/i);
  if (duration) {
    const days = Number(duration[1] ?? 0);
    const hours = Number(duration[2]);
    const minutes = Number(duration[3]);
    const seconds = Number(duration[4]);
    const fraction = Number(`0.${duration[5] ?? "0"}`);
    return (((days * 24 + hours) * 60 + minutes) * 60 + seconds + fraction) * 1000;
  }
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

const TEAM_COLOURS: Readonly<Record<string, string>> = {
  "aston martin": "#00665e",
  alphatauri: "#6692ff",
  alpine: "#ff87bc",
  ferrari: "#e8002d",
  haas: "#b6babd",
  mclaren: "#ff8000",
  mercedes: "#27f4d2",
  "racing bulls": "#6692ff",
  "red bull": "#3671c6",
  "red bull racing": "#3671c6",
  sauber: "#52e252",
  williams: "#64c4ff",
};

interface LapResult {
  driverKey: string;
  lapNumber: number;
  startMs: number;
  endMs: number;
  durationMs: number;
  sectorDurationsMs: number[];
  speedsKph: Array<number | null>;
  position: number | null;
}

export interface F1WatchCsvTrackInfo {
  lengthM: number;
  sectorFractions: readonly number[];
}

function parseF1LapResultsCsv(
  rows: readonly string[][],
  indexes: ReadonlyMap<string, number>,
  fileName: string,
  trackInfo: F1WatchCsvTrackInfo
): F1WatchReplay {
  const metadata = new Map<string, F1WatchDriver>();
  const lapResults = new Map<string, LapResult[]>();
  const rawPositions = new Map<string, number | null>();
  const explicitNumbers = new Map<string, number>();
  const isRace = /\brace\b/i.test(fileName);
  const parsedSectorFractions =
    trackInfo.sectorFractions.length === 3 &&
    trackInfo.sectorFractions.every((value, index) =>
      Number.isFinite(value) && value > (index ? trackInfo.sectorFractions[index - 1] : 0) && value <= 1
    )
      ? [...trackInfo.sectorFractions]
      : [1 / 3, 2 / 3, 1];
  const timelineStarts: number[] = [];

  for (const row of rows.slice(1)) {
    const explicitNumber = cellAt(row, indexes, "drivernumber").trim();
    const driverLabel = cellAt(row, indexes, "driver", "drivername", "nameacronym").trim();
    const rawDriver = explicitNumber || driverLabel;
    if (!rawDriver) continue;
    const number = finite(explicitNumber || driverLabel);
    const numericDriver = number !== null && Number.isInteger(number) ? number : null;
    const driverKey = numericDriver !== null ? String(numericDriver) : rawDriver.toLowerCase();
    if (numericDriver === null && !explicitNumbers.has(driverKey)) explicitNumbers.set(driverKey, -explicitNumbers.size - 1);
    const driverNumber = numericDriver ?? explicitNumbers.get(driverKey) ?? 0;
    const team = cellAt(row, indexes, "teamname", "team") || "Imported data";
    const existing = metadata.get(driverKey);
    const colour = TEAM_COLOURS[team.toLowerCase()] ?? "#3671c6";
    metadata.set(driverKey, {
      number: driverNumber,
      name: existing?.name ?? (driverLabel || `Driver ${driverNumber}`),
      team: existing?.team === "Imported data" ? team : existing?.team ?? team,
      colour: existing?.colour ?? colour,
    });

    const lapNumber = finite(cellAt(row, indexes, "lapnumber", "lap"));
    if (lapNumber === null || lapNumber < 1) continue;
    const lapStart = timeFromCsv(cellAt(row, indexes, "lapstarttime"));
    const recordedEnd = timeFromCsv(cellAt(row, indexes, "time"));
    const directLapTime =
      timeFromCsv(cellAt(row, indexes, "laptime")) ??
      (() => {
        const seconds = finite(cellAt(row, indexes, "laptimeseconds", "laptimeinseconds"));
        return seconds === null ? null : seconds * 1000;
      })();
    if (!isRace && directLapTime === null) continue;
    const sectorDurationsMs = [1, 2, 3].map((sector) =>
      timeFromCsv(cellAt(row, indexes, `sector${sector}time`))
    );
    const sectorSessionTimes = [1, 2, 3].map((sector) =>
      timeFromCsv(cellAt(row, indexes, `sector${sector}sessiontime`))
    );
    const startMs =
      lapStart ??
      (recordedEnd !== null && directLapTime !== null ? recordedEnd - directLapTime : null);
    const endMs =
      recordedEnd ??
      (startMs !== null && directLapTime !== null ? startMs + directLapTime : null);
    if (startMs === null || endMs === null || endMs <= startMs) continue;
    timelineStarts.push(startMs);
    const durationMs = directLapTime && directLapTime > 0 ? directLapTime : endMs - startMs;
    if (durationMs <= 0) continue;

    for (let index = 0; index < sectorDurationsMs.length; index++) {
      if (sectorDurationsMs[index] !== null) continue;
      const previousBoundary = index === 0 ? startMs : sectorSessionTimes[index - 1];
      const boundary = sectorSessionTimes[index];
      if (previousBoundary !== null && boundary !== null && boundary > previousBoundary) {
        sectorDurationsMs[index] = boundary - previousBoundary;
      }
    }

    const knownTotal = sectorDurationsMs.reduce<number>((sum, value) => sum + (value ?? 0), 0);
    const missingIndices = sectorDurationsMs.flatMap((value, index) => value === null ? [index] : []);
    if (knownTotal > durationMs && knownTotal > 0) {
      for (let index = 0; index < sectorDurationsMs.length; index++) {
        if (sectorDurationsMs[index] !== null) {
          sectorDurationsMs[index] = (sectorDurationsMs[index]! * durationMs) / knownTotal;
        }
      }
    } else if (missingIndices.length) {
      const remaining = Math.max(0, durationMs - knownTotal);
      const fractions = [0, ...parsedSectorFractions];
      const missingWeight = missingIndices.reduce(
        (sum, index) => sum + fractions[index + 1] - fractions[index],
        0
      );
      for (const index of missingIndices) {
        const weight = fractions[index + 1] - fractions[index];
        sectorDurationsMs[index] = missingWeight > 0 ? (remaining * weight) / missingWeight : remaining / missingIndices.length;
      }
    }

    const resolvedDurations = sectorDurationsMs.map((value) => value ?? durationMs / 3);
    const resolvedTotal = resolvedDurations.reduce((sum, value) => sum + value, 0);
    const normalizedDurations = resolvedDurations.map((value) => value * durationMs / resolvedTotal);
    const speedsKph = [
      finite(cellAt(row, indexes, "speedi1")),
      finite(cellAt(row, indexes, "speedi2")),
      finite(cellAt(row, indexes, "speedfl")),
    ];
    const position = finite(cellAt(row, indexes, "position"));
    const result: LapResult = {
      driverKey,
      lapNumber,
      startMs,
      endMs,
      durationMs,
      sectorDurationsMs: normalizedDurations,
      speedsKph,
      position,
    };
    const driverResults = lapResults.get(driverKey) ?? [];
    driverResults.push(result);
    lapResults.set(driverKey, driverResults);
    if (lapNumber === 1 || !rawPositions.has(driverKey)) rawPositions.set(driverKey, position);
  }

  if (!lapResults.size || !timelineStarts.length) {
    throw new Error("This CSV has neither X/Y position telemetry nor usable lap and sector timing data.");
  }

  const sessionStart = Math.min(...timelineStarts);
  const lapOneStarts = [...lapResults.values()].flatMap((laps) =>
    laps.filter((lap) => lap.lapNumber === 1).map((lap) => lap.startMs)
  );
  const raceStart = isRace && lapOneStarts.length ? Math.min(...lapOneStarts) : sessionStart;
  const gridOrder = [...lapResults.keys()].sort((a, b) => {
    const aPosition = rawPositions.get(a);
    const bPosition = rawPositions.get(b);
    if (aPosition !== null && bPosition !== null && aPosition !== undefined && bPosition !== undefined && aPosition !== bPosition) {
      return aPosition - bPosition;
    }
    return (metadata.get(a)?.number ?? 0) - (metadata.get(b)?.number ?? 0);
  });
  const gridRanks = new Map(gridOrder.map((driverKey, index) => [driverKey, index]));
  const drivers: F1WatchReplayDriver[] = [];

  for (const [driverKey, laps] of lapResults) {
    laps.sort((a, b) => a.lapNumber - b.lapNumber || a.startMs - b.startMs);
    const rank = gridRanks.get(driverKey) ?? 0;
    const samples: F1WatchSample[] = [{
      timeMs: 0,
      x: 0,
      y: 0,
      lapProgress: 0,
      lateralOffsetM: isRace ? (rank % 2 === 0 ? -1.1 : 1.1) : 0,
      gridOffsetM: isRace ? -rank * 8 : 0,
      speedKph: 0,
    }];

    for (const lap of laps) {
      const lapStartMs = isRace && lap.lapNumber === 1 ? raceStart : lap.startMs;
      let cursor = lapStartMs;
      for (let sectorIndex = 0; sectorIndex < 3; sectorIndex++) {
        cursor += lap.sectorDurationsMs[sectorIndex];
        const progress = lap.lapNumber - 1 + parsedSectorFractions[sectorIndex];
        const fraction = parsedSectorFractions[sectorIndex] - (sectorIndex ? parsedSectorFractions[sectorIndex - 1] : 0);
        const distanceM = trackInfo.lengthM * fraction;
        const averageSpeed = distanceM / Math.max(0.1, lap.sectorDurationsMs[sectorIndex]) * 3.6;
        const recordedSpeed = lap.speedsKph[sectorIndex];
        samples.push({
          timeMs: Math.max(0, cursor - sessionStart),
          x: 0,
          y: 0,
          lapProgress: progress,
          speedKph: recordedSpeed ?? Math.max(0, Math.min(360, averageSpeed)),
        });
      }
    }
    samples.sort((a, b) => a.timeMs - b.timeMs);
    const uniqueSamples = samples.filter((sample, index) => index === 0 || sample.timeMs > samples[index - 1].timeMs);
    const finalSample = uniqueSamples[uniqueSamples.length - 1];
    if (finalSample) finalSample.speedKph = 0;
    if (uniqueSamples.length < 2) continue;
    drivers.push({ ...metadata.get(driverKey)!, samples: uniqueSamples });
  }

  drivers.sort((a, b) => a.number - b.number);
  if (!drivers.length) throw new Error("No usable lap timing samples were found in this CSV.");
  return {
    label: fileName.replace(/\.csv$/i, ""),
    source: "csv",
    motion: "sector-reconstruction",
    drivers,
  };
}

export function parseF1TelemetryCsv(
  csv: string,
  fileName: string,
  trackInfo: F1WatchCsvTrackInfo = { lengthM: 0, sectorFractions: [] }
): F1WatchReplay {
  const rows = csvRows(csv);
  if (rows.length < 3) throw new Error("The CSV must include a header and at least two telemetry samples.");
  const indexes = new Map(rows[0].map((value, index) => [headerKey(value), index]));
  const xIndex = indexes.get("x");
  const yIndex = indexes.get("y");
  if (xIndex === undefined || yIndex === undefined) {
    return parseF1LapResultsCsv(rows, indexes, fileName, trackInfo);
  }

  const rawSamples = new Map<string, Array<{ sample: F1WatchSample; absoluteTime: number }>>();
  const metadata = new Map<string, F1WatchDriver>();
  const importedNumbers = new Map<string, number>();
  const hasTimeColumn = ["date", "datetime", "timestamp", "sessiontime", "time"].some((name) => indexes.has(name));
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
    const samples = rawSamples.get(driverKey) ?? [];
    const absoluteTime = timeFromCsv(dateTime) ?? (hasTimeColumn ? rowIndex : samples.length) * 100;
    const speed = finite(cellAt(row, indexes, "speed", "speedkph"));
    const throttle = finite(cellAt(row, indexes, "throttle"));
    const brake = finite(cellAt(row, indexes, "brake"));
    const gear = finite(cellAt(row, indexes, "ngear", "gear"));
    const sample: F1WatchSample = { timeMs: 0, x, y };
    const distance = finite(cellAt(row, indexes, "distance", "distancem", "lapdistance"));
    const relativeDistance = finite(cellAt(row, indexes, "relativedistance", "relativeposition"));
    if (distance !== null) sample.distanceM = distance;
    if (relativeDistance !== null) sample.relativeDistance = relativeDistance;
    if (speed !== null) sample.speedKph = speed;
    if (throttle !== null) sample.throttle = throttle;
    if (brake !== null) sample.brake = brake;
    if (gear !== null) sample.gear = gear;
    samples.push({ sample, absoluteTime });
    rawSamples.set(driverKey, samples);
  });

  let sessionStart = Infinity;
  for (const samples of rawSamples.values()) {
    for (const { absoluteTime } of samples) sessionStart = Math.min(sessionStart, absoluteTime);
  }

  const drivers: F1WatchReplayDriver[] = [];
  for (const [driverKey, samples] of rawSamples) {
    samples.sort((a, b) => a.absoluteTime - b.absoluteTime);
    const normalized = samples.map(({ sample, absoluteTime }) => ({ ...sample, timeMs: absoluteTime - sessionStart }));
    const uniquePositions = new Set(normalized.map((sample) => `${sample.x},${sample.y}`));
    if (normalized.length < 2 || uniquePositions.size < 2) continue;
    drivers.push({ ...metadata.get(driverKey)!, samples: normalized });
  }
  drivers.sort((a, b) => a.number - b.number);
  if (!drivers.length) throw new Error("No moving car positions were found in this CSV.");
  return { label: fileName.replace(/\.csv$/i, ""), source: "csv", motion: "recorded", drivers };
}
