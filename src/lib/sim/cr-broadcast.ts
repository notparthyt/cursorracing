/** CR broadcast graphics for the highlight export. Everything is drawn in a 1920-wide design space. */

const RED = "#e10000";
const WHITE = "#fdfdfd";
const INK = "#0b0b0e";
const W = 1920;
const K = 0.874;

/** Seconds into the clip wipe at which the footage is hidden and it is safe to seek. */
export const CLIP_WIPE_CUT_S = 0.8;
export const CLIP_WIPE_END_S = 2.2;
/** The intro starts here so the very first video frame is already covered. */
export const INTRO_FROM_S = 0.7;
export const TITLE_WIPE_END_S = 2.5;
/** The outro stops here, holding on the logo card. */
export const OUTRO_END_S = 1.75;

type Ctx = CanvasRenderingContext2D;

let fontFamily: string | null = null;

export function getBroadcastFontFamily(): string {
  if (fontFamily === null) {
    fontFamily = getComputedStyle(document.body).getPropertyValue("--font-chakra").trim()
      || '"Arial Black", system-ui, sans-serif';
  }
  return fontFamily;
}

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const phase = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const lerp = (a: number, b: number, x: number) => a + (b - a) * x;
const easeOut = (x: number) => 1 - (1 - x) ** 4;
const easeIn = (x: number) => x ** 3;
const easeInOut = (x: number) => (x < 0.5 ? 8 * x ** 4 : 1 - (-2 * x + 2) ** 4 / 2);

function poly(c: Ctx, color: string, points: readonly (readonly [number, number])[]): void {
  c.fillStyle = color;
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fill();
}

/** Slanted block. x is the bottom-left corner. */
function slant(c: Ctx, color: string, x: number, y: number, width: number, height: number): void {
  const k = height * K;
  poly(c, color, [[x + k, y], [x + width + k, y], [x + width, y + height], [x, y + height]]);
}

let logoPaths: [Path2D, Path2D, Path2D] | null = null;

/** Draws the CR mark centred on (x, y). scale 1 is about 1100 units wide. */
function logo(c: Ctx, x: number, y: number, scale: number, part: "both" | "c" | "r" = "both"): void {
  logoPaths ??= [
    new Path2D("M77,768L320,490C355,450 390,434 445,434L803,434L720,530L460,530C430,530 415,540 395,562L216,768Z"),
    new Path2D("M244,768L325,674L595,674L515,768Z"),
    new Path2D("M831,434L1178,434L1033,601C1000,640 970,658 930,664L1025,768L894,768L801,667L757,667L670,768L542,768L716,567L905,567C935,567 948,552 964,532L746,531Z"),
  ];
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  c.translate(-627.5, -601);
  if (part !== "r") {
    c.fillStyle = WHITE;
    c.fill(logoPaths[0]);
    c.fill(logoPaths[1]);
  }
  if (part !== "c") {
    c.fillStyle = RED;
    c.fill(logoPaths[2]);
  }
  c.restore();
}

/** Letter-spaced centred text. rise(i) from 0 to 1 slides each letter up into place. */
function spacedText(c: Ctx, text: string, x: number, y: number, size: number, rise: (i: number) => number = () => 1): void {
  c.save();
  c.font = `italic 900 ${size}px ${getBroadcastFontFamily()}`;
  c.textAlign = "left";
  c.textBaseline = "alphabetic";
  c.fillStyle = WHITE;
  const widths = [...text].map((char) => c.measureText(char).width + size * 0.1);
  let left = x - widths.reduce((sum, width) => sum + width, 0) / 2;
  c.beginPath();
  c.rect(0, y - size, W, size * 1.25);
  c.clip();
  [...text].forEach((char, i) => {
    const a = rise(i);
    if (a > 0) c.fillText(char, left, y + (1 - a) * size * 1.3);
    left += widths[i];
  });
  c.restore();
}

/** Diagonal wipe used between clips. t is in seconds. */
export function drawClipWipe(c: Ctx, width: number, height: number, t: number, label: string): void {
  const H = (height * W) / width;
  const skew = H * K;
  const from = -skew - 300;
  const to = W + 300;
  const edge = (start: number) => lerp(from, to, easeInOut(phase(t, start, start + 0.46)));
  const band = (color: string, enter: number, leave: number) => {
    const left = edge(leave);
    const right = edge(enter);
    if (right > left) slant(c, color, left, 0, right - left, H);
  };

  c.save();
  c.scale(width / W, width / W);
  band(RED, 0.02, 1.68);
  band(WHITE, 0.1, 1.62);
  band(INK, 0.18, 1.55);

  const left = edge(1.55);
  const right = edge(0.18);
  if (right > left) {
    c.save();
    c.beginPath();
    c.moveTo(left + skew, 0);
    c.lineTo(right + skew, 0);
    c.lineTo(right, H);
    c.lineTo(left, H);
    c.clip();
    for (const [y, direction] of [[0, 1], [H - 34, -1]]) {
      const offset = ((t * 900 * direction) % 160 + 160) % 160;
      for (let x = -skew - 320 + offset; x < W + 160; x += 160) {
        slant(c, RED, x, y, 80, 34);
        slant(c, WHITE, x + 80, y, 80, 34);
      }
    }
    slant(c, RED, right - 70, 0, 30, H);
    slant(c, RED, left + 40, 0, 30, H);
    c.restore();
  }

  const exit = easeIn(phase(t, 1.5, 1.82)) * 2100;
  const enterC = easeOut(phase(t, 0.44, 0.82));
  const enterR = easeOut(phase(t, 0.52, 0.9));
  const y = H / 2 - 55;
  if (t > 0.52) {
    logo(c, W / 2 - (1 - enterC) * 1700 + exit, y, 1, "c");
    logo(c, W / 2 + (1 - enterR) * 1700 + exit, y, 1, "r");
  }

  const tag = easeOut(phase(t, 0.72, 1.04));
  if (tag > 0) {
    const tagY = y + 215;
    const x = W / 2 - 360 + exit - 110 * K;
    slant(c, WHITE, x - 34, tagY, 20, 110);
    slant(c, RED, x, tagY, 720 * tag, 110);
    slant(c, WHITE, x + 720 * tag + 14, tagY, 20, 110);
    if (tag > 0.9) spacedText(c, label, W / 2 + exit, tagY + 84, 76);
  }
  c.restore();
}

let buffer: HTMLCanvasElement | null = null;

function titleScene(c: Ctx, H: number, t: number, label: string): void {
  const mid = H / 2;
  [RED, WHITE, INK].forEach((color, layer) => {
    for (let i = 0; i < 6; i++) {
      const start = layer * 0.07 + i * 0.028;
      const a = easeOut(phase(t, start, start + 0.3));
      if (a <= 0) continue;
      const h = H / 6;
      const y = i * h;
      const nose = h * K;
      const length = (W + nose + 20) * a;
      if (i % 2) poly(c, color, [[W, y], [W - length + nose, y], [W - length, y + h + 1], [W, y + h + 1]]);
      else poly(c, color, [[0, y], [length, y], [length - nose, y + h + 1], [0, y + h + 1]]);
    }
  });

  const flag = easeOut(phase(t, 0.45, 0.75));
  if (flag > 0) {
    for (const [y, direction] of [[-70 * (1 - flag), 1], [H - 70 + 70 * (1 - flag), -1]]) {
      for (let row = 0; row < 2; row++) {
        const offset = ((t * 260 * direction) % 70 + 70) % 70;
        c.fillStyle = WHITE;
        for (let x = -140 + offset + row * 35; x < W + 70; x += 70) c.fillRect(x, y + row * 35, 35, 35);
      }
    }
  }

  const lightsIn = easeOut(phase(t, 0.8, 1));
  if (lightsIn > 0) {
    for (let i = 0; i < 5; i++) {
      const x = W / 2 + (i - 2) * 110;
      const y = mid - 300 - 260 * (1 - lightsIn);
      const on = t >= 1.02 + i * 0.13 && t < 1.78;
      for (const [color, radius] of [["#25252c", 44], [on ? "#ff1a1a" : INK, 32]] as const) {
        c.fillStyle = color;
        c.beginPath();
        c.arc(x, y, radius, 0, Math.PI * 2);
        c.fill();
      }
    }
  }

  const slam = phase(t, 0.52, 0.76);
  if (slam > 0) {
    c.globalAlpha = phase(t, 0.52, 0.62);
    logo(c, W / 2, mid - 70, lerp(9, 1, easeIn(slam)));
    c.globalAlpha = 1;
  }

  spacedText(c, label, W / 2, mid + 245, 112, (i) => easeOut(phase(t, 0.84 + i * 0.025, 1.08 + i * 0.025)));
  const line = easeOut(phase(t, 1.05, 1.4)) * 430;
  if (line > 0) slant(c, RED, W / 2 - line, mid + 280, line * 2, 14);
}

/** Title card for the intro and outro: slats, start lights, then a split-open exit. */
export function drawTitleWipe(c: Ctx, width: number, height: number, t: number, label: string): void {
  buffer ??= document.createElement("canvas");
  if (buffer.width !== width || buffer.height !== height) {
    buffer.width = width;
    buffer.height = height;
  }
  const b = buffer.getContext("2d");
  if (!b) return;
  b.setTransform(1, 0, 0, 1, 0, 0);
  b.clearRect(0, 0, width, height);
  b.setTransform(width / W, 0, 0, width / W, 0, 0);
  titleScene(b, (height * W) / width, t, label);

  const open = easeInOut(phase(t, 1.84, 2.38));
  if (open <= 0) {
    c.drawImage(buffer, 0, 0);
    return;
  }
  const half = Math.round(height / 2);
  const shift = open * (half + 30);
  const stripe = Math.max(2, Math.round((14 * width) / W));
  c.drawImage(buffer, 0, 0, width, half, 0, -shift, width, half);
  c.drawImage(buffer, 0, half, width, height - half, 0, half + shift, width, height - half);
  c.fillStyle = RED;
  c.fillRect(0, half - shift - stripe, width, stripe);
  c.fillRect(0, half + shift, width, stripe);
}

export interface TowerRow {
  label: string;
  color: string;
  isPlayer: boolean;
}

/** Timing tower (top left) and player position badge (top right). */
export function drawTimingTower(c: Ctx, width: number, rows: readonly TowerRow[], lapText: string): void {
  if (!rows.length) return;
  const left = 32;
  const top = 32;
  const tower = 330;
  const header = 62;
  const row = 30;

  c.save();
  c.scale(width / W, width / W);
  c.textBaseline = "middle";

  c.fillStyle = "rgba(11, 11, 14, 0.92)";
  c.fillRect(left, top, tower, header + rows.length * row + 6);
  logo(c, left + 66, top + header / 2, 0.09);
  slant(c, RED, left + 150, top, tower - 150 - header * K, header);
  c.fillStyle = RED;
  c.fillRect(left + tower - 60, top, 60, header);
  c.fillStyle = WHITE;
  c.textAlign = "right";
  c.font = `italic 900 22px ${getBroadcastFontFamily()}`;
  c.fillText(lapText, left + tower - 14, top + header / 2);
  c.fillRect(left, top + header, tower, 3);

  c.textAlign = "left";
  rows.forEach((car, i) => {
    const y = top + header + 4 + i * row;
    if (car.isPlayer) {
      c.fillStyle = RED;
      c.fillRect(left, y, tower, row);
    }
    slant(c, WHITE, left + 6, y + 5, 30, row - 10);
    c.fillStyle = INK;
    c.textAlign = "center";
    c.font = `italic 900 14px ${getBroadcastFontFamily()}`;
    c.fillText(String(i + 1), left + 30, y + row / 2 + 1);
    slant(c, car.color, left + 66, y + 6, 6, row - 12);
    c.textAlign = "left";
    c.fillStyle = WHITE;
    c.font = `italic ${car.isPlayer ? 900 : 700} 17px ${getBroadcastFontFamily()}`;
    c.fillText(car.label, left + 96, y + row / 2 + 1);
  });

  const player = rows.findIndex((car) => car.isPlayer);
  const badge = W - 32 - 210;
  slant(c, INK, badge, top, 150, 72);
  slant(c, RED, badge - 22, top, 12, 72);
  c.fillStyle = WHITE;
  c.textAlign = "center";
  c.font = `italic 900 44px ${getBroadcastFontFamily()}`;
  c.fillText(player >= 0 ? `P${player + 1}` : "P--", badge + 75 + 36 * K, top + 38);
  c.restore();
}
