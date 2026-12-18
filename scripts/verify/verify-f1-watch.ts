import {
  fetchF1WatchDrivers,
  fetchF1WatchReplay,
  fetchF1WatchSessions,
  parseF1TelemetryCsv,
} from "../../src/lib/f1-watch/replay-data";
import {
  createF1WatchTrackProjector,
  parseF1WatchCircuit,
} from "../../src/lib/f1-watch/track-projection";

let failures = 0;
function check(name: string, passes: boolean): void {
  console.log(`${passes ? "PASS" : "FAIL"}  ${name}`);
  if (!passes) failures++;
}

const csv = [
  "Date,DriverNumber,Driver,Team,X,Y,Speed,Throttle,Brake,nGear",
  '2024-01-01T00:00:00Z,1,VER,Red Bull,10,20,280,98,0,8',
  '2024-01-01T00:00:01Z,1,VER,Red Bull,12,23,290,100,0,8',
  '2024-01-01T00:00:00Z,44,HAM,Mercedes,30,40,270,90,5,7',
  '2024-01-01T00:00:01Z,44,HAM,Mercedes,31,42,275,95,0,8',
].join("\n");
const replay = parseF1TelemetryCsv(csv, "race-telemetry.csv");
check("CSV groups telemetry by driver", replay.drivers.length === 2);
check("CSV preserves driver and team labels", replay.drivers[0]?.name === "VER" && replay.drivers[0]?.team === "Red Bull");
check("CSV telemetry is marked as recorded motion", replay.motion === "recorded");
check("CSV parses coordinate, time, and car telemetry samples", replay.drivers[0]?.samples[1]?.timeMs === 1000 && replay.drivers[0]?.samples[1]?.x === 12 && replay.drivers[0]?.samples[1]?.speedKph === 290);
check("CSV parser supports quoted cells and embedded commas", parseF1TelemetryCsv(
  'Date,DriverNumber,Team,X,Y\n2024-01-01T00:00:00Z,1,"Team, A",2,3\n2024-01-01T00:00:01Z,1,"Team, A",4,5',
  "quoted.csv"
).drivers[0]?.team === "Team, A");
const synchronizedCsv = parseF1TelemetryCsv(
  [
    "Date,DriverNumber,X,Y",
    "2024-01-01T00:00:00Z,1,0,1",
    "2024-01-01T00:00:01Z,1,1,1",
    "2024-01-01T00:00:01Z,44,5,5",
    "2024-01-01T00:00:02Z,44,6,5",
  ].join("\n"),
  "full-session.csv"
);
check("Full-session CSV keeps drivers aligned on one shared timeline", synchronizedCsv.drivers[1]?.samples[0]?.timeMs === 1000);
const noTimeCsv = parseF1TelemetryCsv("DriverNumber,X,Y\n1,0,1\n1,1,1\n44,5,5\n44,6,5", "no-time.csv");
check("CSV without timestamps gives each driver's samples a usable fallback clock", noTimeCsv.drivers[1]?.samples[0]?.timeMs === 0);
const distanceCsv = parseF1TelemetryCsv(
  "Date,DriverNumber,X,Y,Distance,RelativeDistance\n2024-01-01T00:00:00Z,1,1,2,100,0.2\n2024-01-01T00:00:01Z,1,2,3,200,0.4",
  "distance.csv"
);
check(
  "CSV parser preserves lap-distance columns for circuit placement",
  distanceCsv.drivers[0]?.samples[1]?.distanceM === 200 && distanceCsv.drivers[0]?.samples[1]?.relativeDistance === 0.4
);

const lapResultsCsv = [
  ",index,Time,Driver,DriverNumber,LapTime,LapNumber,Sector1Time,Sector2Time,Sector3Time,SpeedI1,SpeedI2,SpeedFL,Team,LapStartTime,Position,drv,team",
  "0,0,0 days 00:01:30.000000,VER,1,0 days 00:01:30.000000,1,20,30,40,220,250,210,Red Bull,0 days 00:00:00.000000,1,VER,Red Bull",
  "1,1,0 days 00:01:31.000000,HAM,44,0 days 00:01:31.000000,1,21,30,40,218,248,207,Mercedes,0 days 00:00:00.000000,2,HAM,Mercedes",
  "2,2,0 days 00:03:00.000000,VER,1,0 days 00:01:30.000000,2,20,30,40,220,250,210,Red Bull,0 days 00:01:30.000000,1,VER,Red Bull",
  "3,3,0 days 00:03:02.000000,HAM,44,0 days 00:01:31.000000,2,21,30,40,218,248,207,Mercedes,0 days 00:01:31.000000,2,HAM,Mercedes",
].join("\n");
const lapReplay = parseF1TelemetryCsv(lapResultsCsv, "test-race.csv", {
  lengthM: 3000,
  sectorFractions: [0.3, 0.65, 1],
});
check("Lap-results CSV reconstructs a multi-driver full-field replay", lapReplay.motion === "sector-reconstruction" && lapReplay.drivers.length === 2);
check(
  "Lap replay uses session clock, sector distances and recorded split speeds",
  lapReplay.drivers[0]?.samples[1]?.timeMs === 20000 &&
    lapReplay.drivers[0]?.samples[1]?.lapProgress === 0.3 &&
    lapReplay.drivers[0]?.samples[2]?.lapProgress === 0.65 &&
    lapReplay.drivers[0]?.samples[2]?.speedKph === 250
);
check(
  "Race replay stages cars in staggered grid slots and stops them at the final line",
  lapReplay.drivers[1]?.samples[0]?.gridOffsetM === -8 &&
    lapReplay.drivers[1]?.samples[0]?.lateralOffsetM === 1.1 &&
    lapReplay.drivers[0]?.samples[lapReplay.drivers[0].samples.length - 1]?.speedKph === 0
);

const circuit = parseF1WatchCircuit({
  metadata: { lengthMeters: 1000, mesh: { url: "/tracks/test/circuit.glb", colliders: ["RoadCollider"] } },
  sectors: [{ endS: 300 }, { endS: 650 }, { endS: 1000 }],
  drsZones: [{ start: 0.2, end: 0.4 }],
  samples: Array.from({ length: 100 }, (_unused, index) => {
    const angle = (Math.PI * 2 * index) / 100;
    return {
      s: (1000 * index) / 100,
      p: [200 * Math.cos(angle) + 30 * Math.cos(2 * angle), 5 + 2 * Math.sin(angle), 90 * Math.sin(angle) + 12 * Math.sin(3 * angle)],
    };
  }),
});
check("Circuit parser exposes sector split points and DRS zones", circuit.sectorFractions[0] === 0.3 && circuit.drsZones[0]?.start === 0.2);
const distanceDriver = {
  number: 1,
  name: "TEST",
  team: "Test",
  colour: "#e10600",
  samples: [0, 500, 999].map((distanceM, index) => ({
    timeMs: index * 1000,
    x: index,
    y: index,
    distanceM,
  })),
};
const distanceProjector = createF1WatchTrackProjector([distanceDriver], circuit);
const halfway = distanceProjector.place(distanceDriver.samples[1], distanceDriver.samples[2], 0);
check(
  "Distance telemetry maps cars onto the circuit's 3D racing line",
  distanceProjector.mode === "distance" && Math.hypot(halfway.x - circuit.points[50].x, halfway.z - circuit.points[50].z) < 1
);
const startLine = distanceProjector.place(
  { ...distanceDriver.samples[2], distanceM: 998 },
  { ...distanceDriver.samples[0], distanceM: 1 },
  0.5
);
check(
  "Track-distance interpolation wraps across the start line",
  Math.hypot(startLine.x - circuit.points[0].x, startLine.z - circuit.points[0].z) < 1
);
const lapProgressDriver = {
  number: 11,
  name: "LAP",
  team: "Test",
  colour: "#e10600",
  samples: [
    { timeMs: 0, x: 0, y: 0, lapProgress: 0, gridOffsetM: -8, lateralOffsetM: 1.1 },
    { timeMs: 1000, x: 0, y: 0, lapProgress: 0.3 },
    { timeMs: 2000, x: 0, y: 0, lapProgress: 0.65 },
  ],
};
const lapProgressProjector = createF1WatchTrackProjector([lapProgressDriver], circuit);
check(
  "Sector-time progress places replay cars on the selected circuit",
  lapProgressProjector.mode === "lap-progress" &&
    lapProgressProjector.place(lapProgressDriver.samples[0], lapProgressDriver.samples[1], 0).s > 950
);

const rotation = 0.8;
const scale = 0.5;
const offsetX = 1200;
const offsetZ = -900;
const coordinateDriver = {
  number: 44,
  name: "FIT",
  team: "Test",
  colour: "#00a19c",
  samples: circuit.points.map((point, index) => ({
    timeMs: index * 100,
    x: ((point.x - offsetX) * Math.cos(rotation) + (point.z - offsetZ) * Math.sin(rotation)) / scale,
    y: (-(point.x - offsetX) * Math.sin(rotation) + (point.z - offsetZ) * Math.cos(rotation)) / scale,
  })),
};
const coordinateProjector = createF1WatchTrackProjector([coordinateDriver], circuit);
const fitted = coordinateProjector.place(coordinateDriver.samples[24], coordinateDriver.samples[25], 0);
check(
  "Coordinate telemetry is aligned and direction-matched to the 3D circuit",
  coordinateProjector.mode === "coordinates" &&
    coordinateProjector.alignmentErrorM !== null &&
    coordinateProjector.alignmentErrorM < 2 &&
    Math.hypot(fitted.x - circuit.points[24].x, fitted.z - circuit.points[24].z) < 3
);

let missingPositionRejected = false;
try {
  parseF1TelemetryCsv("Lap,Speed\n1,200\n2,210", "laps.csv");
} catch (error) {
  missingPositionRejected = error instanceof Error && error.message.includes("neither X/Y");
}
check("CSV import rejects files without positions or usable lap times", missingPositionRejected);

let stationaryRejected = false;
try {
  parseF1TelemetryCsv("DriverNumber,X,Y\n1,0,0\n1,0,0", "stationary.csv");
} catch (error) {
  stationaryRejected = error instanceof Error && error.message.includes("moving car positions");
}
check("CSV import rejects files with no moving car trace", stationaryRejected);

async function verifyOpenF1(): Promise<void> {
  const originalFetch = globalThis.fetch;
  const requests: URL[] = [];
  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    requests.push(url);
    const endpoint = url.pathname.split("/").pop();
    const fixtures: Record<string, unknown[]> = {
      sessions: [{
        session_key: 100,
        meeting_key: 200,
        session_name: "Race",
        session_type: "Race",
        date_start: "2024-03-02T15:00:00Z",
        circuit_short_name: "Bahrain",
        country_name: "Bahrain",
      }],
      drivers: [{
        driver_number: 1,
        name_acronym: "VER",
        team_name: "Red Bull",
        team_colour: "3671C6",
      }],
      location: [
        { date: "2024-03-02T15:00:00Z", x: 10, y: 20, z: 1 },
        { date: "2024-03-02T15:00:01Z", x: 12, y: 23, z: 1 },
      ],
      car_data: [
        { date: "2024-03-02T15:00:00Z", speed: 280, throttle: 98, brake: 0, n_gear: 8 },
        { date: "2024-03-02T15:00:01Z", speed: 290, throttle: 100, brake: 0, n_gear: 8, drs: 10 },
      ],
    };
    return new Response(JSON.stringify(fixtures[endpoint ?? ""] ?? []), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const sessions = await fetchF1WatchSessions(2024);
    check("OpenF1 sessions map event metadata and year filter", sessions[0]?.sessionKey === 100 && requests[0]?.searchParams.get("year") === "2024");
    const drivers = await fetchF1WatchDrivers(100);
    check("OpenF1 drivers map number, team, and colour", drivers[0]?.name === "VER" && drivers[0]?.team === "Red Bull" && drivers[0]?.colour === "#3671C6");
    const replay = await fetchF1WatchReplay(sessions[0], drivers[0]);
    check(
      "OpenF1 replay combines position and car telemetry",
      replay.drivers[0]?.samples[1]?.timeMs === 1000 &&
        replay.drivers[0]?.samples[1]?.x === 12 &&
        replay.drivers[0]?.samples[1]?.speedKph === 290 &&
        replay.drivers[0]?.samples[1]?.drs === 10 &&
        requests.slice(-2).every((url) => url.searchParams.get("session_key") === "100" && url.searchParams.get("driver_number") === "1")
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  if (failures) process.exitCode = 1;
  else console.log("\nAll F1 watch data checks passed.");
}

void verifyOpenF1().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
