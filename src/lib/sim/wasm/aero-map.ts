import type { AeroRideHeightMap } from "../f12026-car/F12026CarConfig";

/** Zero-alloc bilinear look-up of CL, CD and balance in a ride-height map (single axis search for all three tables) */
export function evaluateAeroMapJs(map: AeroRideHeightMap, front: number, rear: number, out: { cl: number; cd: number; balance: number }): void {
  const rearRh = map.rearRh;
  const nr = rearRh.length;
  let r0: number;
  let r1: number;
  let tr: number;
  if (rear <= rearRh[0]) {
    r0 = r1 = 0;
    tr = 0;
  } else if (rear >= rearRh[nr - 1]) {
    r0 = r1 = nr - 1;
    tr = 0;
  } else {
    let i = 0;
    while (i < nr - 2 && rear > rearRh[i + 1]) i++;
    r0 = i;
    r1 = i + 1;
    const span = rearRh[r1] - rearRh[r0];
    tr = span > 0 ? (rear - rearRh[r0]) / span : 0;
  }

  const frontRh = map.frontRh;
  const nc = frontRh.length;
  let c0: number;
  let c1: number;
  let tc: number;
  if (front <= frontRh[0]) {
    c0 = c1 = 0;
    tc = 0;
  } else if (front >= frontRh[nc - 1]) {
    c0 = c1 = nc - 1;
    tc = 0;
  } else {
    let i = 0;
    while (i < nc - 2 && front > frontRh[i + 1]) i++;
    c0 = i;
    c1 = i + 1;
    const span = frontRh[c1] - frontRh[c0];
    tc = span > 0 ? (front - frontRh[c0]) / span : 0;
  }

  const clR0 = map.cl[r0];
  const clR1 = map.cl[r1];
  const clTop = clR0[c0] + (clR0[c1] - clR0[c0]) * tc;
  const clBot = clR1[c0] + (clR1[c1] - clR1[c0]) * tc;
  out.cl = clTop + (clBot - clTop) * tr;

  const cdR0 = map.cd[r0];
  const cdR1 = map.cd[r1];
  const cdTop = cdR0[c0] + (cdR0[c1] - cdR0[c0]) * tc;
  const cdBot = cdR1[c0] + (cdR1[c1] - cdR1[c0]) * tc;
  out.cd = cdTop + (cdBot - cdTop) * tr;

  const balR0 = map.balance[r0];
  const balR1 = map.balance[r1];
  const balTop = balR0[c0] + (balR0[c1] - balR0[c0]) * tc;
  const balBot = balR1[c0] + (balR1[c1] - balR1[c0]) * tc;
  out.balance = balTop + (balBot - balTop) * tr;
}
