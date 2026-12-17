import {
  fetchF1WatchDrivers,
  fetchF1WatchReplay,
  fetchF1WatchSessions,
  parseF1TelemetryCsv,
} from "../../src/lib/f1-watch/replay-data";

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
check("CSV parses coordinate, time, and car telemetry samples", replay.drivers[0]?.samples[1]?.timeMs === 1000 && replay.drivers[0]?.samples[1]?.x === 12 && replay.drivers[0]?.samples[1]?.speedKph === 290);
check("CSV parser supports quoted cells and embedded commas", parseF1TelemetryCsv(
  'Date,DriverNumber,Team,X,Y\n2024-01-01T00:00:00Z,1,"Team, A",2,3\n2024-01-01T00:00:01Z,1,"Team, A",4,5',
  "quoted.csv"
).drivers[0]?.team === "Team, A");

let missingPositionRejected = false;
try {
  parseF1TelemetryCsv("Lap,Speed\n1,200\n2,210", "laps.csv");
} catch (error) {
  missingPositionRejected = error instanceof Error && error.message.includes("X/Y");
}
check("CSV import rejects laps/weather files without positions", missingPositionRejected);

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
        { date: "2024-03-02T15:00:01Z", speed: 290, throttle: 100, brake: 0, n_gear: 8 },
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
