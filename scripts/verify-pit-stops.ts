/**
 * Verifies current PitLaneModel geometry, player stop service, and AI-field pit-assist routing.
 * Run: npx tsx scripts/verify-pit-stops.ts
 */
import { existsSync, readFileSync } from "node:fs";
import { AiOpponentField } from "../src/lib/sim/ai-opponents";
import { createLc26Sim } from "../src/lib/sim/f12026-car/Lc26Sim";
import { WorkerAiField } from "../src/lib/sim/runtime/worker-ai-field";
import type { SimRaceLink } from "../src/lib/sim/runtime/sim-host";
import type { RaceCommand, SimEvent } from "../src/lib/sim/runtime/sim-protocol";
import { PitStopManager } from "../src/lib/sim/pit/pit-stop";
import { AiPitRun, plannedStopLaps } from "../src/lib/sim/pit/ai-pit";
import { pitTurnInGateState, pitTurnInServiceDurationS, buildPitTurnInSpline, samplePitTurnInSpline } from "../src/lib/sim/pit-stop-turn-in";
import { TrackEnvironment } from "../src/lib/sim/track-environment";
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from "../src/lib/track-data";
import type { PitLaneModel } from "../src/lib/sim/pit/pit-lane";
import type { BuiltTrackData } from "../src/lib/track-data";
import type { TireCompound } from "../src/types/f1";
import type { RaceStatus } from "../src/types/f1";

let failed = false;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed = true;
};

const yellow = pitTurnInGateState(6, 10);
const purple = pitTurnInGateState(5, 10);
const red = pitTurnInGateState(-0.1, 10);
check("two-lap races schedule their mandatory stop on lap one", plannedStopLaps(2, 1, () => 0.5).join(",") === "1");
check("races without a mandatory stop do not schedule a stop", plannedStopLaps(2, 0, () => 0.5).length === 0);
check(
  "turn-in gate captures average yellow, optimal purple, and late red windows",
  yellow.state === "yellow" && purple.state === "purple" && red.state === "red" &&
    pitTurnInServiceDurationS(yellow.state) === 2.6 &&
    pitTurnInServiceDurationS(purple.state) === 2.2 &&
    pitTurnInServiceDurationS(red.state) === 3.3
);
const spline = buildPitTurnInSpline([0, 0, 0], [10, 0, 0], [0, 0, 1], [1, 0, 0]);
const splineStart = samplePitTurnInSpline(spline, 0);
const splineEnd = samplePitTurnInSpline(spline, 1);
check(
  "turn-in spline preserves both endpoints",
  splineStart.every((v, i) => v === spline.p0[i]) && splineEnd.every((v, i) => v === spline.p3[i])
);

const circuits = [
  "interlagos_f1_2023",
  "rwanda_official",
  "sepang_chq_2026",
  "yas_marina_2021",
  "baku_f1_2022",
  "jeddah_f1_2024",
  "madrid_2026",
  "monza_f1_2023",
  "shanghai_blckbox_2021",
  "singapore_2020",
  "spa_fenryr_2025",
  "zandvoort_euroracers",
] as const;

const loadTrack = (id: string): BuiltTrackData | null => {
  const dataPath = `public/tracks/${id}/track_data.json`;
  if (!existsSync(dataPath)) return null;
  setActiveTrack(id, JSON.parse(readFileSync(dataPath, "utf8")) as RawTrackJson);
  return getActiveTrackData(1200);
};

const laneSpot = (lane: PitLaneModel, laneM: number) => {
  const point = lane.pointAt(laneM);
  return lane.locate(point.x, point.z, lane.corridorM + 0.1, true);
};

const requestedTrack = process.env.PIT_STOP_TRACK;
const available: { id: string; track: BuiltTrackData; lane: PitLaneModel }[] = [];
for (const id of circuits) {
  if (requestedTrack && requestedTrack !== id) continue;
  const track = loadTrack(id);
  if (!track) continue;
  const lane = track.pitLane;
  check(`${id} has a current pit-lane model with usable stalls`, !!lane && lane.boxes.length >= 4, lane ? `${lane.lengthM.toFixed(0)} m, ${lane.boxes.length} boxes` : "no model");
  if (!lane) continue;
  available.push({ id, track, lane });

  const sampleM = Math.min(lane.rejoinM - 10, lane.leaveM + 50);
  const spot = laneSpot(lane, sampleM);
  const boxesInOrder = lane.boxes.every((box, index) =>
    box.index === index &&
    Number.isFinite(box.x) &&
    Number.isFinite(box.y) &&
    Number.isFinite(box.z) &&
    (index === 0 || lane.boxes[index - 1].laneM <= box.laneM)
  );
  check(
    `${id} projects current lane coordinates and identifies its lane spot`,
    spot !== null && Math.abs(spot.laneM - sampleM) < 3 && Number.isFinite(lane.trackSAt(sampleM)),
    spot ? `${spot.laneM.toFixed(1)} m, speed zone ${spot.inLimitZone}` : "no lane spot"
  );
  check(
    `${id} exposes ordered typed pit boxes and a valid limiter zone`,
    boxesInOrder && lane.limitStartM < lane.limitEndM && lane.limitKmh >= 30 && lane.limitKmh <= 120,
    `${lane.boxes.length} boxes, ${lane.limitKmh} km/h`
  );

  const box = lane.boxes[Math.floor(lane.boxes.length / 2)];
  const manager = new PitStopManager(lane, "soft");
  manager.boxIndex = box.index;
  manager.setStrategy({ boxRequested: true, nextCompound: "hard", repairDamage: true });
  let step = manager.update({
    dtS: 1 / 60,
    lane: { laneM: box.laneM, offsetM: box.offsetM, inLimitZone: true },
    trackS: lane.trackSAt(box.laneM),
    speedMs: 0,
    damage: 0,
    punctures: 0,
    canService: true,
    serviceDurationS: 2.2,
  });
  let serviced: { compound: TireCompound; repair: boolean } | null = step.serviced;
  for (let frame = 0; frame < 40 && !serviced; frame++) {
    step = manager.update({
      dtS: 0.1,
      lane: { laneM: box.laneM, offsetM: box.offsetM, inLimitZone: true },
      trackS: lane.trackSAt(box.laneM),
      speedMs: 0,
      damage: 0,
      punctures: 0,
      canService: true,
      serviceDurationS: 2.2,
    });
    serviced = step.serviced;
  }
  check(
    `${id} pit crew honors captured gate timing and fits the selected compound`,
    serviced?.compound === "hard" && !serviced.repair && step.telemetry.serviceTotalS === 2.2 && step.telemetry.stopsMade === 1,
    `${serviced?.compound ?? "not serviced"}, ${step.telemetry.serviceTotalS.toFixed(1)} s`
  );

  const speeding = new PitStopManager(lane, "soft");
  const speedingStep = speeding.update({
    dtS: 0.5,
    lane: { laneM: lane.limitStartM + 1, offsetM: 0, inLimitZone: true },
    trackS: lane.trackSAt(lane.limitStartM + 1),
    speedMs: (lane.limitKmh + 6) / 3.6,
    damage: 0,
    punctures: 0,
    canService: false,
  });
  check(`${id} detects sustained overspeed in the authored limiter zone`, speedingStep.speeding && speedingStep.telemetry.speedingCount === 1);
}

if (available.length) {
  const { id, track, lane } = available[0];
  const startS = lane.entryTrackS(35);
  const player = createLc26Sim(track, null);
  const field = new AiOpponentField(track, player, [], new TrackEnvironment(track), { seed: 42, learning: false });
  field.raceLaps = 3;
  field.startRace(false);
  player.teleportToDistance(startS, 25);
  const queued = field.requestPitStop(false, "hard");
  const assistAccepted = queued && field.requestPitBoxAssist();
  check(`${id} accepts a player pit request and explicit pit-box assist`, queued && assistAccepted);

  let capturedGate = false;
  let sawLimit = false;
  let maxLaneOffsetM = 0;
  let serviceReleased = false;
  let completed = false;
  for (let frame = 0; assistAccepted && frame < 6500; frame++) {
    player.step(1 / 60, { throttle: 0.6 });
    field.update(1 / 60);
    const pit = field.status().pitStop;
    const run = field.pitAssistDriving;
    if (run) {
      const interaction = pit?.boxInteraction;
      capturedGate ||= Boolean(interaction?.gateState && interaction.splinePoints?.entry.length === 4 && interaction.splinePoints.exit.length === 4);
      if (field.pitLaneSpeedLimitMs !== null) sawLimit = true;
      const projection = lane.nearestLaneM(player.worldPosition.x, player.worldPosition.z);
      maxLaneOffsetM = Math.max(maxLaneOffsetM, Math.abs(projection.offsetM));
      if (pit?.phase === "service" && !serviceReleased) {
        player.tireCompound = "hard";
        player.fitNewTyres?.();
        field.completePitStopAssist();
        serviceReleased = true;
      }
    } else if (serviceReleased && pit?.served) {
      completed = true;
      break;
    }
  }
  check(
    `${id} field drives the player through its PitLaneModel box and back to the circuit`,
    assistAccepted && capturedGate && sawLimit && serviceReleased && completed && field.status().pitStop?.served === true &&
      player.tireCompound === "hard" && maxLaneOffsetM <= lane.stayCorridorM,
    `gate ${capturedGate}, limiter ${sawLimit}, service ${serviceReleased}, completed ${completed}, max lane offset ${maxLaneOffsetM.toFixed(1)} m`
  );

  const workerCommands: RaceCommand[] = [];
  const listenerRef: { current: ((event: SimEvent) => void) | null } = { current: null };
  const link: SimRaceLink = {
    post: (command) => workerCommands.push(command),
    listen: (listener) => {
      listenerRef.current = listener;
      return () => { listenerRef.current = null; };
    },
    placeTwin: () => 0,
    failed: false,
    wallNowMs: () => 0,
  };
  const workerField = new WorkerAiField(link, new TrackEnvironment(track), player, 0, 50, () => null);
  workerField.startRace(false);
  const startCommand = workerCommands.find((command) => command.op === "start");
  if (startCommand?.op === "start") {
    const pitStatus = {
      supported: true,
      phase: "lane",
      assistActive: true,
      speedLimitMs: lane.limitKmh / 3.6,
    } as NonNullable<RaceStatus["pitStop"]>;
    listenerRef.current?.({
      type: "race",
      car: 1,
      race: startCommand.race,
      epoch: 0,
      status: { phase: "racing", lightsOn: 0, position: 1, fieldSize: 1, lap: 1, standings: [], pitStop: pitStatus } as RaceStatus,
      frozen: false,
      rulesActive: true,
      road: { wetness: null, spray: 0, rubber: 0 },
    });
  }
  const workerAccepted =
    workerField.requestPitStop(true, "hard") &&
    workerField.requestPitBoxAssist() &&
    workerField.takePitAssistControl();
  workerField.completePitStopAssist();
  const workerPitOps = workerCommands.filter((command) =>
    command.op === "pitRequest" || command.op === "pitBoxAssist" ||
    command.op === "pitTakeover" || command.op === "pitServiceComplete"
  ).map((command) => command.op);
  check(
    `${id} worker race forwards pit request, assist, takeover, and service completion`,
    workerAccepted &&
      workerField.pitAssistDriving &&
      workerField.pitLaneSpeedLimitMs === lane.limitKmh / 3.6 &&
      workerPitOps.join(",") === "pitRequest,pitBoxAssist,pitTakeover,pitServiceComplete",
    workerPitOps.join(",")
  );
}

if (failed) process.exit(1);
console.log("Pit-stop verification passed.");
