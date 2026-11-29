// main.ts — Sunday 29 November 2026, world news in one image.
//
// Draws a newspaper-style front page (1024 x 1024 PNG) summing up the
// ten biggest stories of Sunday 29 November 2026 and writes it to
// $MAKEFUN_OUTPUT_DIR/entry.png.
//
// Node 22, standard library only, no network, no dependencies.
// Fully deterministic: every run writes byte-identical output.

import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

type RGB = [number, number, number];

const W = 1024;
const H = 1024;

const PAPER: RGB = [250, 247, 238];
const WHITE: RGB = [255, 255, 255];
const INK: RGB = [18, 18, 18];
const RED: RGB = [178, 34, 34];
const BLUE: RGB = [28, 62, 120];
const GOLD: RGB = [176, 132, 28];
const TEAL: RGB = [16, 110, 105];
const GREY: RGB = [96, 96, 92];
const LIGHT: RGB = [232, 226, 212];

// ---------------------------------------------------------------------------
// PNG encoding (hand-rolled: IHDR / IDAT / IEND, CRC32, zlib deflate)
// ---------------------------------------------------------------------------

const CRC_TABLE: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE.push(c >>> 0);
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(rgb: Buffer, width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type 2: truecolour RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    rgb.copy(raw, y * (1 + width * 3) + 1, y * width * 3, (y + 1) * width * 3);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Pixel canvas
// ---------------------------------------------------------------------------

const img = Buffer.alloc(W * H * 3);

function setPx(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  img[i] = c[0];
  img[i + 1] = c[1];
  img[i + 2] = c[2];
}

function fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) setPx(xx, yy, c);
  }
}

function hline(x0: number, x1: number, y: number, c: RGB, t = 1): void {
  for (let k = 0; k < t; k++) {
    for (let x = x0; x <= x1; x++) setPx(x, y + k, c);
  }
}

function vline(x: number, y0: number, y1: number, c: RGB, t = 1): void {
  for (let k = 0; k < t; k++) {
    for (let y = y0; y <= y1; y++) setPx(x + k, y, c);
  }
}

// Bresenham line.
function line(x0: number, y0: number, x1: number, y1: number, c: RGB, t = 1): void {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    fillRect(x - Math.floor(t / 2), y - Math.floor(t / 2), t, t, c);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

function circle(cx: number, cy: number, r: number, c: RGB, t = 2): void {
  for (let a = 0; a < 360; a += 2) {
    const rad = (a * Math.PI) / 180;
    const x = Math.round(cx + r * Math.cos(rad));
    const y = Math.round(cy + r * Math.sin(rad));
    fillRect(x - Math.floor(t / 2), y - Math.floor(t / 2), t, t, c);
  }
}

function disc(cx: number, cy: number, r: number, c: RGB): void {
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      if (x * x + y * y <= r * r) setPx(cx + x, cy + y, c);
    }
  }
}

// ---------------------------------------------------------------------------
// 5x7 bitmap font. One row per number, bit 4 = leftmost pixel.
// ---------------------------------------------------------------------------

const FONT: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 21, 19, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 27, 17],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
  "0": [14, 17, 19, 21, 25, 17, 14],
  "1": [4, 12, 4, 4, 4, 4, 14],
  "2": [14, 17, 1, 6, 8, 16, 31],
  "3": [31, 2, 4, 2, 1, 17, 14],
  "4": [2, 6, 10, 18, 31, 2, 2],
  "5": [31, 16, 30, 1, 1, 17, 14],
  "6": [6, 8, 16, 30, 17, 17, 14],
  "7": [31, 1, 2, 4, 8, 8, 8],
  "8": [14, 17, 17, 14, 17, 17, 14],
  "9": [14, 17, 17, 15, 1, 2, 12],
  " ": [0, 0, 0, 0, 0, 0, 0],
  ".": [0, 0, 0, 0, 0, 12, 12],
  ",": [0, 0, 0, 0, 12, 4, 8],
  ":": [0, 12, 0, 0, 12, 0, 0],
  ";": [0, 12, 0, 0, 12, 4, 8],
  "-": [0, 0, 0, 31, 0, 0, 0],
  "!": [4, 4, 4, 4, 4, 0, 4],
  "?": [14, 17, 1, 2, 4, 0, 4],
  "(": [2, 4, 8, 8, 8, 4, 2],
  ")": [8, 4, 2, 2, 2, 4, 8],
  "/": [1, 1, 2, 4, 8, 16, 16],
  "&": [12, 18, 20, 8, 21, 18, 13],
  "%": [25, 25, 2, 4, 8, 19, 19],
  "+": [0, 4, 4, 31, 4, 4, 0],
  "=": [0, 0, 31, 0, 31, 0, 0],
  "'": [4, 4, 8, 0, 0, 0, 0],
  '"': [10, 10, 10, 0, 0, 0, 0],
  $: [4, 15, 20, 14, 5, 30, 4],
  "#": [10, 10, 31, 10, 31, 10, 10],
  "*": [0, 4, 21, 14, 21, 4, 0],
  "<": [2, 4, 8, 16, 8, 4, 2],
  ">": [8, 4, 2, 1, 2, 4, 8],
  _: [0, 0, 0, 0, 0, 0, 31],
  "[": [14, 8, 8, 8, 8, 8, 14],
  "]": [14, 2, 2, 2, 2, 2, 14],
};

function glyph(ch: string): number[] {
  return FONT[ch] ?? [0, 0, 0, 0, 0, 0, 0];
}

function drawChar(ch: string, x: number, y: number, s: number, c: RGB): void {
  const g = glyph(ch);
  for (let r = 0; r < 7; r++) {
    for (let col = 0; col < 5; col++) {
      if ((g[r] >> (4 - col)) & 1) fillRect(x + col * s, y + r * s, s, s, c);
    }
  }
}

function textWidth(s: string, scale: number): number {
  return s.length === 0 ? 0 : s.length * 6 * scale - scale;
}

function drawText(s: string, x: number, y: number, scale: number, c: RGB): void {
  // The bitmap font holds capitals only, so normalise every string here.
  const up = s.toUpperCase();
  for (let i = 0; i < up.length; i++) {
    drawChar(up[i], x + i * 6 * scale, y, scale, c);
  }
}

function drawTextCentred(s: string, cx: number, y: number, scale: number, c: RGB): void {
  drawText(s, cx - Math.floor(textWidth(s, scale) / 2), y, scale, c);
}

// Greedy word wrap to a pixel width.
function wrapText(s: string, maxW: number, scale: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const test = cur === "" ? w : cur + " " + w;
    if (textWidth(test, scale) <= maxW) {
      cur = test;
    } else {
      if (cur !== "") lines.push(cur);
      cur = w;
    }
  }
  if (cur !== "") lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------------------
// Front page layout
// ---------------------------------------------------------------------------

interface Story {
  kicker: string;
  color: RGB;
  icon: string;
  headline: string;
  summary: string;
}

// The ten stories of Sunday 29 November 2026, lead story first.
const STORIES: Story[] = [
  {
    kicker: "TAIWAN",
    color: RED,
    icon: "ballot",
    headline: "KMT SWEEPS LOCAL POLLS, NUCLEAR VOTE PASSES",
    summary:
      "The opposition Kuomintang wins big in local elections as voters back restarting nuclear power.",
  },
  {
    kicker: "SPAIN",
    color: GOLD,
    icon: "vote",
    headline: "SPAIN VOTES IN SNAP GENERAL ELECTION",
    summary: "Spaniards vote in a snap election after months of political deadlock.",
  },
  {
    kicker: "LOS ANGELES",
    color: BLUE,
    icon: "quake",
    headline: "MAGNITUDE 5.0 QUAKE SHAKES LOS ANGELES",
    summary: "A magnitude 5.0 quake rattles the city, the strongest in years.",
  },
  {
    kicker: "STRAIT OF HORMUZ",
    color: TEAL,
    icon: "tanker",
    headline: "TWO MORE TANKERS HIT MINES IN HORMUZ",
    summary: "Two tankers strike mines in the strait, rattling shipping.",
  },
  {
    kicker: "ISRAEL",
    color: BLUE,
    icon: "unity",
    headline: "NETANYAHU OFFERS EISENKOT FIRST TURN AS PM",
    summary: "Netanyahu offers Eisenkot the premiership first in a unity deal.",
  },
  {
    kicker: "NEW ZEALAND",
    color: GOLD,
    icon: "scale",
    headline: "NZ DEADLOCK AS KINGMAKER HOLDS THE CARDS",
    summary: "The election ends deadlocked, the kingmaker courted by both sides.",
  },
  {
    kicker: "AFGHANISTAN",
    color: RED,
    icon: "school",
    headline: "KUNAR SCHOOL BLAST TOLL RISES TO 10 DEAD",
    summary: "The death toll from the blast at a school in Kunar climbs to ten.",
  },
  {
    kicker: "EBOLA",
    color: TEAL,
    icon: "cross",
    headline: "KENYA FREES LAST EBOLA PATIENT, DRC TOLL PASSES 5,300",
    summary: "Kenya frees its last Ebola patient as the DR Congo toll tops 5,300.",
  },
  {
    kicker: "NORWAY",
    color: BLUE,
    icon: "oil",
    headline: "NORWAY COURT VOIDS CLIMATE-DISPUTED OIL LICENCES",
    summary: "The supreme court voids oil licences challenged on climate grounds.",
  },
  {
    kicker: "TENNIS",
    color: GOLD,
    icon: "tennis",
    headline: "SPAIN REACHES DAVIS CUP FINAL",
    summary: "Spain books a place in the Davis Cup final after a hard-fought tie.",
  },
];

function drawBox(x: number, y: number, w: number, h: number): void {
  fillRect(x, y, w, h, WHITE);
  hline(x, x + w - 1, y, INK, 2);
  hline(x, x + w - 1, y + h - 2, INK, 2);
  vline(x, y, y + h - 1, INK, 2);
  vline(x + w - 2, y, y + h - 1, INK, 2);
}

// Small pictogram for a story, drawn on a 12x12 grid scaled by u.
function drawIcon(kind: string, x: number, y: number, u: number, c: RGB): void {
  const px = (gx: number, gy: number, w = 1, h = 1, col: RGB = c): void => {
    fillRect(x + gx * u, y + gy * u, w * u, h * u, col);
  };
  const gl = (x0: number, y0: number, x1: number, y1: number, t = 1): void => {
    line(x + x0 * u, y + y0 * u, x + x1 * u, y + y1 * u, c, Math.max(1, Math.floor(u / 2)) * t);
  };
  if (kind === "ballot") {
    px(4, 0, 4, 3, WHITE); // ballot paper sticking out of the box
    line(x + 4 * u, y, x + 8 * u, y, INK, 1);
    line(x + 4 * u, y, x + 4 * u, y + 3 * u, INK, 1);
    line(x + 8 * u, y, x + 8 * u, y + 3 * u, INK, 1);
    px(1, 4, 10, 7); // the ballot box
    px(4, 4, 4, 1, WHITE); // slot
    gl(3, 7, 5, 9); // tick mark on the box
    gl(5, 9, 9, 5);
  } else if (kind === "vote") {
    circle(x + 6 * u, y + 6 * u, 5 * u, c, 2);
    gl(3, 6, 5, 8); // check inside the circle
    gl(5, 8, 9, 4);
  } else if (kind === "quake") {
    gl(0, 3, 12, 3); // ground line, split by the crack
    gl(0, 9, 4, 9);
    gl(8, 9, 12, 9);
    gl(5, 0, 7, 4); // zigzag crack
    gl(7, 4, 5, 8);
    gl(5, 8, 7, 12);
  } else if (kind === "tanker") {
    px(3, 3, 2, 3); // containers
    px(6, 3, 2, 3);
    px(9, 4, 1, 2); // funnel
    px(1, 6, 10, 3); // hull
    gl(0, 11, 3, 11); // waves
    gl(4, 11, 8, 11);
    gl(9, 11, 12, 11);
  } else if (kind === "unity") {
    circle(x + 4 * u, y + 6 * u, 3 * u, c, 2); // two linked rings
    circle(x + 8 * u, y + 6 * u, 3 * u, c, 2);
    px(5, 5, 2, 2);
  } else if (kind === "scale") {
    gl(6, 1, 6, 10); // pole
    gl(2, 2, 10, 2); // beam
    gl(2, 2, 1, 5); // left pan strings
    gl(2, 2, 3, 5);
    px(0, 5, 4, 1); // left pan
    gl(10, 2, 9, 5); // right pan strings
    gl(10, 2, 11, 5);
    px(8, 5, 4, 1); // right pan
    gl(4, 10, 8, 10); // base
  } else if (kind === "school") {
    gl(1, 5, 6, 1); // roof
    gl(6, 1, 11, 5);
    px(2, 5, 1, 6); // walls
    px(9, 5, 1, 6);
    px(2, 10, 8, 1);
    px(5, 8, 2, 3); // door
  } else if (kind === "cross") {
    circle(x + 6 * u, y + 6 * u, 5 * u, c, 2);
    px(5, 3, 2, 6); // medical cross
    px(3, 5, 6, 2);
  } else if (kind === "oil") {
    gl(6, 1, 3, 7); // drop outline
    gl(6, 1, 9, 7);
    disc(x + 6 * u, y + 8 * u, 3 * u, c); // drop body
    px(5, 6, 2, 1, WHITE); // highlight
  } else if (kind === "tennis") {
    circle(x + 6 * u, y + 6 * u, 5 * u, c, 2); // ball
    gl(4, 1, 4, 11); // curved seams, drawn straight
    gl(8, 1, 8, 11);
  }
}

function drawStoryBox(x: number, y: number, w: number, h: number, st: Story, big: boolean): void {
  drawBox(x, y, w, h);
  const barH = big ? 30 : 26;
  fillRect(x + 2, y + 2, w - 4, barH, st.color);
  const kickY = y + 2 + Math.floor((barH - 14) / 2);
  drawText(st.kicker, x + 12, kickY, 2, WHITE);
  const pad = 12;
  const headScale = big ? 3 : 2;
  const iconRoom = big ? 84 : 0;
  const headW = w - pad * 2 - iconRoom;
  const headLines = wrapText(st.headline, headW, headScale);
  let ty = y + barH + 10;
  for (const ln of headLines.slice(0, big ? 2 : 3)) {
    drawText(ln, x + pad, ty, headScale, INK);
    ty += 7 * headScale + 5;
  }
  const sumLines = wrapText(st.summary, headW, 2);
  ty += 2;
  for (const ln of sumLines.slice(0, 3)) {
    drawText(ln, x + pad, ty, 2, GREY);
    ty += 7 * 2 + 4;
  }
  if (big) {
    drawIcon(st.icon, x + w - 72, y + barH + 12, 5, st.color);
  } else {
    drawIcon(st.icon, x + w - 48, y + h - 48, 3, st.color);
  }
}

function drawMasthead(): void {
  fillRect(0, 0, W, 100, INK);
  drawTextCentred("THE WORLD TODAY", W / 2, 24, 7, WHITE);
  drawTextCentred("THE DAY IN ONE PAGE", W / 2, 80, 2, GOLD);
  drawTextCentred("SUNDAY 29 NOVEMBER 2026", W / 2, 116, 3, RED);
  hline(24, W - 25, 152, INK, 3);
}

function drawFooter(): void {
  drawTextCentred("ONE DAY - TEN STORIES - SUNDAY 29 NOVEMBER 2026", W / 2, 1006, 2, GREY);
}

function main(): void {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "out";
  fillRect(0, 0, W, H, PAPER);
  drawMasthead();
  if (STORIES.length > 0) {
    drawStoryBox(24, 168, 976, 196, STORIES[0], true);
    // Teaser strip across the bottom of the lead box.
    fillRect(26, 168 + 196 - 32, 972, 28, LIGHT);
    drawTextCentred(
      "ALSO TODAY: SPAIN VOTES - LA SHAKEN - HORMUZ TANKERS HIT - DAVIS CUP FINAL",
      W / 2,
      168 + 196 - 32 + 7,
      2,
      INK,
    );
    const rest = STORIES.slice(1);
    const bw = 312;
    const bh = 192;
    for (let i = 0; i < rest.length; i++) {
      const col = i % 3;
      const row = Math.floor(i / 3);
      drawStoryBox(24 + col * (bw + 20), 384 + row * (bh + 20), bw, bh, rest[i], false);
    }
  }
  drawFooter();
  const png = encodePng(img, W, H);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "entry.png"), png);
  console.log(`wrote ${png.length} bytes to ${path.join(outDir, "entry.png")}`);
}

main();
