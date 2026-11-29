// news-image-20261129 — "The World in One Day": a newspaper front page summing up
// Sunday 29 November 2026. Node 22+, standard library only. No network.
// The program draws the page pixel by pixel into an RGB buffer (with its own
// tiny 5x7 bitmap font), encodes it as a PNG by hand, and writes it to
// MAKEFUN_OUTPUT_DIR/entry.png (or /output/entry.png).
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const W = 1024;
const H = 1024;

// ---------------------------------------------------------------- canvas ----

type RGB = [number, number, number];

class Canvas {
  readonly w = W;
  readonly h = H;
  readonly px = new Uint8Array(W * H * 3);

  constructor() {
    this.fill(0, 0, W, H, PAPER);
  }

  set(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 3;
    this.px[i] = c[0];
    this.px[i + 1] = c[1];
    this.px[i + 2] = c[2];
  }

  fill(x0: number, y0: number, w: number, h: number, c: RGB): void {
    const x1 = Math.max(0, Math.min(W, x0 + w));
    const y1 = Math.max(0, Math.min(H, y0 + h));
    for (let y = Math.max(0, y0); y < y1; y++) {
      for (let x = Math.max(0, x0); x < x1; x++) this.set(x, y, c);
    }
  }

  // Filled circle, centre (cx, cy), radius r.
  disc(cx: number, cy: number, r: number, c: RGB): void {
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= r * r) this.set(x, y, c);
      }
    }
  }

  // Filled triangle through three points.
  tri(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, c: RGB): void {
    const minX = Math.max(0, Math.min(ax, bx, cx));
    const maxX = Math.min(W - 1, Math.max(ax, bx, cx));
    const minY = Math.max(0, Math.min(ay, by, cy));
    const maxY = Math.min(H - 1, Math.max(ay, by, cy));
    const d = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) =>
      (x2 - x1) * (y3 - y1) - (y2 - y1) * (x3 - x1);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const s1 = d(ax, ay, bx, by, x, y);
        const s2 = d(bx, by, cx, cy, x, y);
        const s3 = d(cx, cy, ax, ay, x, y);
        const neg = s1 < 0 || s2 < 0 || s3 < 0;
        const pos = s1 > 0 || s2 > 0 || s3 > 0;
        if (!(neg && pos)) this.set(x, y, c);
      }
    }
  }

  // A straight thick line between two points (Bresenham + square brush).
  line(x0: number, y0: number, x1: number, y1: number, t: number, c: RGB): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
    const r = Math.floor(t / 2);
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + (dx * i) / steps);
      const y = Math.round(y0 + (dy * i) / steps);
      this.fill(x - r, y - r, t, t, c);
    }
  }

  // Rectangle outline, thickness t.
  frame(x0: number, y0: number, w: number, h: number, t: number, c: RGB): void {
    this.fill(x0, y0, w, t, c);
    this.fill(x0, y0 + h - t, w, t, c);
    this.fill(x0, y0, t, h, c);
    this.fill(x0 + w - t, y0, t, h, c);
  }
}

// ---------------------------------------------------------------- palette ---

const PAPER: RGB = [247, 243, 232]; // newsprint cream
const INK: RGB = [24, 24, 26]; // near-black text
const NAVY: RGB = [18, 38, 74]; // masthead blue
const RED: RGB = [178, 34, 34]; // breaking red
const GOLD: RGB = [198, 142, 26]; // accent gold
const TEAL: RGB = [20, 110, 110]; // section teal
const SKY: RGB = [168, 205, 226]; // sky blue panels
const SAND: RGB = [232, 214, 176]; // sand panels
const WHITE: RGB = [255, 255, 255];
const GREY: RGB = [110, 110, 110];
const GREEN: RGB = [28, 130, 62]; // markets up
const DARKRED: RGB = [140, 20, 20];

// ------------------------------------------------------------- PNG output ---

// CRC-32 (IEEE) table, built once at load.
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

// Encode the canvas as a true-colour PNG (8-bit, colour type 2), no ancillary
// chunks, so the output is fully deterministic: two runs write identical bytes.
function encodePng(cv: Canvas): Uint8Array {
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, cv.w);
  iv.setUint32(4, cv.h);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const raw = new Uint8Array((cv.w * 3 + 1) * cv.h);
  for (let y = 0; y < cv.h; y++) {
    raw[y * (cv.w * 3 + 1)] = 0; // filter: none
    raw.set(cv.px.subarray(y * cv.w * 3, (y + 1) * cv.w * 3), y * (cv.w * 3 + 1) + 1);
  }
  const idat = deflateSync(raw, { level: 9 });

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const png = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    png.set(p, at);
    at += p.length;
  }
  return png;
}

// ------------------------------------------------------------ 5x7 bitmap font

// Each glyph is 7 rows of 5 cells; '#' is ink, '.' is blank.
const GLYPHS: Record<string, string[]> = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#.###', '#...#', '#...#', '.###.'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '##..#', '#.#.#', '#..##', '#..##', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '.#.#.'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  '0': ['.###.', '#..##', '#.#.#', '##..#', '#...#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  '3': ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '...#.', '..#..', '..#..', '..#..'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'],
  ',': ['.....', '.....', '.....', '.....', '.....', '.##..', '.#...'],
  ':': ['.....', '.##..', '.....', '.##..', '.....', '.##..', '.....'],
  ';': ['.....', '.##..', '.....', '.##..', '.....', '.##..', '.#...'],
  "'": ['..#..', '..#..', '..#..', '.....', '.....', '.....', '.....'],
  '-': ['.....', '.....', '.....', '.###.', '.....', '.....', '.....'],
  '/': ['....#', '....#', '...#.', '..#..', '.#...', '#....', '#....'],
  '(': ['...##', '..#..', '.#...', '.#...', '.#...', '..#..', '...##'],
  ')': ['##...', '..#..', '...#.', '...#.', '...#.', '..#..', '##...'],
  '&': ['.##..', '#..#.', '#.#..', '.#...', '#.#.#', '#..#.', '.##.#'],
  '%': ['##..#', '##.#.', '...#.', '..#..', '.#...', '#.##.', '#..##'],
  '+': ['.....', '..#..', '..#..', '.###.', '..#..', '..#..', '.....'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'],
  '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
  $: ['..#..', '.####', '#.#..', '.###.', '..#.#', '####.', '..#..'],
  '"': ['.#.#.', '.#.#.', '.#.#.', '.....', '.....', '.....', '.....'],
  '=': ['.....', '.....', '.###.', '.....', '.###.', '.....', '.....'],
  _: ['.....', '.....', '.....', '.....', '.....', '.....', '.####'],
};

const CHAR_W = 5;
const CHAR_H = 7;

// Width in pixels of `text` rendered at scale `s` (1 px gap between letters).
function textWidth(text: string, s: number): number {
  return text.length === 0 ? 0 : text.length * (CHAR_W + 1) * s - s;
}

// Draw one line of text, upper-cased, at (x, y) in colour `c`, scale `s`.
function drawText(cv: Canvas, text: string, x: number, y: number, s: number, c: RGB): void {
  let cx = x;
  for (const ch of text.toUpperCase()) {
    const g = GLYPHS[ch] ?? GLYPHS['?']!;
    for (let r = 0; r < CHAR_H; r++) {
      const row = g[r]!;
      for (let col = 0; col < CHAR_W; col++) {
        if (row[col] === '#') cv.fill(cx + col * s, y + r * s, s, s, c);
      }
    }
    cx += (CHAR_W + 1) * s;
  }
}

// Centred text on one line.
function drawTextCentred(cv: Canvas, text: string, cx: number, y: number, s: number, c: RGB): void {
  drawText(cv, text, cx - Math.floor(textWidth(text, s) / 2), y, s, c);
}

// Word-wrap `text` into lines that fit `maxW` pixels at scale `s`.
function wrap(text: string, s: number, maxW: number): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const trial = cur === '' ? w : `${cur} ${w}`;
    if (textWidth(trial, s) <= maxW || cur === '') cur = trial;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur !== '') lines.push(cur);
  return lines;
}

// Draw wrapped paragraph text; returns the y just below the last line.
function drawPara(cv: Canvas, text: string, x: number, y: number, s: number, maxW: number, c: RGB, gap = 3): number {
  const lines = wrap(text, s, maxW);
  let yy = y;
  for (const line of lines) {
    drawText(cv, line, x, yy, s, c);
    yy += CHAR_H * s + gap;
  }
  return yy;
}

// ------------------------------------------------------------ icons & panels

// Ballot box with a voting slip going in.
function iconBallot(cv: Canvas, x: number, y: number, s: number): void {
  cv.fill(x, y + 22 * s, 30 * s, 18 * s, NAVY);
  cv.fill(x + 3 * s, y + 25 * s, 24 * s, 3 * s, WHITE);
  cv.fill(x + 12 * s, y + 8 * s, 8 * s, 16 * s, WHITE);
  cv.frame(x + 12 * s, y + 8 * s, 8 * s, 16 * s, 1, INK);
  cv.line(x + 14 * s, y + 16 * s, x + 16 * s, y + 20 * s, 2, GREEN);
  cv.line(x + 16 * s, y + 20 * s, x + 21 * s, y + 11 * s, 2, GREEN);
}

// Seismograph zigzag: a quake trace across a strip.
function iconQuake(cv: Canvas, x: number, y: number, s: number): void {
  cv.fill(x, y, 48 * s, 40 * s, WHITE);
  cv.frame(x, y, 48 * s, 40 * s, 2, INK);
  const pts: [number, number][] = [
    [4, 20], [10, 20], [14, 8], [18, 32], [22, 12], [26, 28], [30, 20], [36, 20], [40, 10], [44, 20],
  ];
  for (let i = 0; i < pts.length - 1; i++) {
    cv.line(x + pts[i]![0] * s, y + pts[i]![1] * s, x + pts[i + 1]![0] * s, y + pts[i + 1]![1] * s, 2, RED);
  }
}

// Oil tanker at sea: hull, bridge, funnels, waves.
function iconTanker(cv: Canvas, x: number, y: number, s: number): void {
  cv.fill(x, y + 20 * s, 48 * s, 12 * s, DARKRED);
  cv.tri(x, y + 20 * s, x + 10 * s, y + 20 * s, x, y + 32 * s, DARKRED);
  cv.fill(x + 30 * s, y + 8 * s, 12 * s, 12 * s, NAVY);
  cv.fill(x + 10 * s, y + 14 * s, 4 * s, 6 * s, INK);
  cv.fill(x + 18 * s, y + 14 * s, 4 * s, 6 * s, INK);
  for (let i = 0; i < 3; i++) {
    cv.line(x + i * 16 * s, y + 38 * s, x + 8 * s + i * 16 * s, y + 38 * s, 2, TEAL);
  }
}

// Two speech bubbles: talks under way.
function iconTalks(cv: Canvas, x: number, y: number, s: number): void {
  cv.fill(x, y, 26 * s, 18 * s, WHITE);
  cv.frame(x, y, 26 * s, 18 * s, 2, NAVY);
  cv.tri(x + 4 * s, y + 18 * s, x + 10 * s, y + 18 * s, x + 4 * s, y + 24 * s, NAVY);
  cv.fill(x + 22 * s, y + 16 * s, 26 * s, 18 * s, SKY);
  cv.frame(x + 22 * s, y + 16 * s, 26 * s, 18 * s, 2, NAVY);
  cv.tri(x + 38 * s, y + 34 * s, x + 44 * s, y + 34 * s, x + 44 * s, y + 40 * s, NAVY);
  drawText(cv, '...', x + 7 * s, y + 5 * s, 1, NAVY);
  drawText(cv, '...', x + 29 * s, y + 21 * s, 1, NAVY);
}

// Parliament building: dome over columns.
function iconParliament(cv: Canvas, x: number, y: number, s: number): void {
  cv.disc(x + 24 * s, y + 14 * s, 10 * s, NAVY);
  cv.fill(x + 14 * s, y + 14 * s, 20 * s, 4 * s, NAVY);
  cv.fill(x, y + 18 * s, 48 * s, 4 * s, NAVY);
  for (const cx of [4, 15, 26, 37]) cv.fill(x + cx * s, y + 22 * s, 6 * s, 18 * s, NAVY);
  cv.fill(x, y + 42 * s, 48 * s, 4 * s, NAVY);
}

// Red cross on a white field: medical aid.
function iconCross(cv: Canvas, x: number, y: number, s: number): void {
  cv.fill(x, y, 48 * s, 48 * s, WHITE);
  cv.frame(x, y, 48 * s, 48 * s, 2, INK);
  cv.fill(x + 19 * s, y + 8 * s, 10 * s, 32 * s, RED);
  cv.fill(x + 8 * s, y + 19 * s, 32 * s, 10 * s, RED);
}

// Virus: spiked disc, for the Ebola story.
function iconVirus(cv: Canvas, cx: number, cy: number, r: number): void {
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5;
    cv.line(cx, cy, Math.round(cx + Math.cos(a) * (r + 8)), Math.round(cy + Math.sin(a) * (r + 8)), 3, TEAL);
  }
  cv.disc(cx, cy, r, GREEN);
  cv.disc(cx - 6, cy - 6, 4, WHITE);
  cv.disc(cx + 7, cy + 5, 3, WHITE);
}

// Oil pumpjack silhouette.
function iconPumpjack(cv: Canvas, x: number, y: number, s: number): void {
  cv.line(x + 6 * s, y + 40 * s, x + 22 * s, y + 8 * s, 3, INK);
  cv.line(x + 38 * s, y + 40 * s, x + 22 * s, y + 8 * s, 3, INK);
  cv.line(x + 22 * s, y + 8 * s, x + 44 * s, y + 4 * s, 3, INK);
  cv.line(x + 44 * s, y + 4 * s, x + 44 * s, y + 12 * s, 3, INK);
  cv.line(x + 44 * s, y + 12 * s, x + 44 * s, y + 40 * s, 2, INK);
  cv.fill(x, y + 40 * s, 48 * s, 4 * s, INK);
  cv.disc(x + 22 * s, y + 8 * s, 3 * s, RED);
}

// A news story panel: accent bar, kicker, headline, body, optional icon.
function panel(
  cv: Canvas,
  x: number,
  y: number,
  w: number,
  h: number,
  accent: RGB,
  kicker: string,
  headline: string,
  body: string,
  icon?: (cv: Canvas) => void,
  headReserve = 130,
): void {
  cv.fill(x, y, w, h, WHITE);
  cv.frame(x, y, w, h, 2, INK);
  cv.fill(x, y, w, 8, accent);
  let ty = y + 18;
  drawText(cv, kicker, x + 14, ty, 2, accent);
  ty += 24;
  const headW = icon ? w - headReserve : w - 28;
  const headLines = wrap(headline, 3, headW);
  for (const line of headLines) {
    drawText(cv, line, x + 14, ty, 3, INK);
    ty += 26;
  }
  ty += 4;
  drawPara(cv, body, x + 14, ty, 2, w - 28, INK, 4);
  if (icon) icon(cv);
}

// ------------------------------------------------------------ the front page

function drawPage(): Canvas {
  const cv = new Canvas();

  // ---- masthead -----------------------------------------------------------
  cv.fill(0, 0, W, 116, NAVY);
  drawTextCentred(cv, 'THE WORLD IN ONE DAY', W / 2, 12, 2, GOLD);
  drawTextCentred(cv, 'SUNDAY 29 NOVEMBER 2026', W / 2, 40, 4, WHITE);
  drawTextCentred(cv, "THE DAY'S WORLD NEWS IN ONE PICTURE", W / 2, 82, 2, WHITE);
  cv.fill(24, 106, W - 48, 3, GOLD);

  // ---- lead story: Taiwan votes -------------------------------------------
  panel(
    cv, 24, 132, 616, 320, NAVY,
    'LEAD STORY - TAIWAN',
    'KMT WINS TAIWAN LOCALS, NUCLEAR VOTE PASSES',
    'The opposition KMT took 11 of 22 mayor and county posts against 10 for the DPP. Voters backed restarting nuclear power, 62% to 38%.',
    (c) => iconBallot(c, 566, 168, 1),
  );
  drawPara(cv, "The result is a blow to President Lai's DPP, a year into his term.", 38, 310, 2, 588, INK, 4);
  // The day's numbers, as three small stat boxes.
  const stats: [string, string][] = [
    ['11', 'KMT SEATS'],
    ['62%', 'YES TO NUCLEAR'],
    ['22', 'SEATS AT STAKE'],
  ];
  stats.forEach(([num, label], i) => {
    const bx = 38 + i * 192;
    cv.fill(bx, 372, 184, 60, SAND);
    cv.frame(bx, 372, 184, 60, 2, INK);
    drawText(cv, num, bx + 12, 380, 3, DARKRED);
    drawText(cv, label, bx + 12, 408, 2, INK);
  });

  // ---- right column: Spain votes and the Los Angeles quake ----------------
  panel(
    cv, 656, 132, 344, 156, TEAL,
    'SPAIN - SNAP ELECTION',
    'SPAIN VOTES TODAY',
    '38.7 million vote for 350 Congress seats. Polls put the right ahead; 176 seats for a majority.',
  );
  panel(
    cv, 656, 296, 344, 156, RED,
    'UNITED STATES - CALIFORNIA',
    'QUAKE SHAKES LOS ANGELES',
    'A magnitude 5.0 quake rattled Los Angeles, shaking homes near LAX.',
    (c) => iconQuake(c, 930, 340, 1),
    100,
  );

  // ---- middle row: Hormuz, Israel, New Zealand -----------------------------
  panel(
    cv, 24, 468, 315, 232, DARKRED,
    'STRAIT OF HORMUZ',
    'TWO TANKERS HIT MINES',
    "Iran's navy says two more tankers exploded after hitting mines near Khasab port.",
    (c) => iconTanker(c, 250, 520, 1),
    100,
  );
  panel(
    cv, 354, 468, 315, 232, NAVY,
    'ISRAEL',
    'NETANYAHU OFFERS RIVAL THE TOP JOB',
    'Netanyahu offers ex-general Eisenkot the premiership first in a unity rotation. Talks open today.',
    (c) => iconTalks(c, 580, 520, 1),
    100,
  );
  panel(
    cv, 684, 468, 315, 232, TEAL,
    'NEW ZEALAND',
    'NEW ZEALAND DEADLOCK',
    'No party won a majority, leaving an outsider kingmaker to decide the next government.',
    (c) => iconParliament(c, 910, 520, 1),
    100,
  );

  // ---- bottom row: Kunar, Ebola, Norway -----------------------------------
  panel(
    cv, 24, 716, 315, 218, RED,
    'AFGHANISTAN - KUNAR',
    'SCHOOL BLAST TOLL RISES TO 10',
    "Saturday's depot blast beside a school in Asadabad killed 10 and hurt 110, most of them children.",
    (c) => iconCross(c, 262, 768, 1),
    100,
  );
  panel(
    cv, 354, 716, 315, 218, GREEN,
    'AFRICA - EBOLA',
    'LAST EBOLA PATIENT GOES HOME',
    'Kenya discharged its last Ebola patient as the DRC death toll passed 5,300.',
    (c) => iconVirus(c, 612, 800, 14),
    100,
  );
  panel(
    cv, 684, 716, 315, 218, NAVY,
    'NORWAY',
    'COURT VOIDS OIL LICENCES',
    'The supreme court ruled climate-disputed oil licences invalid in a landmark climate case.',
    (c) => iconPumpjack(c, 910, 764, 1),
    100,
  );

  // ---- footer --------------------------------------------------------------
  cv.fill(0, 950, W, 74, NAVY);
  drawTextCentred(cv, 'DAVIS CUP: SPAIN BEAT BRITAIN 2-0 TO REACH THE FINAL - ALCARAZ STARS', W / 2, 962, 2, WHITE);
  drawTextCentred(cv, '29 NOVEMBER 2026 - WORLD NEWS IN ONE IMAGE', W / 2, 992, 2, GOLD);

  return cv;
}

// --------------------------------------------------------------------- main --

const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
mkdirSync(outDir, { recursive: true });
const png = encodePng(drawPage());
const outPath = join(outDir, 'entry.png');
writeFileSync(outPath, png);
console.log(`wrote ${outPath}: ${png.length} bytes, ${W}x${H} px`);
