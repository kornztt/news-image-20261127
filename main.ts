// THE WORLD TODAY — Friday 27 November 2026.
// A 1024x1024 newspaper front page drawn entirely in code: hand-written
// PNG encoder (CRC32 + fixed-Huffman DEFLATE), canvas, and 5x7 bitmap font.
// Node 22 standard library only. No network, no files read, deterministic.
import * as fs from "node:fs";
import * as path from "node:path";

const W = 1024;
const H = 1024;

// ---------- CRC32 ----------
const CRC_TABLE: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(buf: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < buf.length; i++) {
    a = (a + buf[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

// ---------- DEFLATE (fixed Huffman, one block) ----------
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

class BitWriter {
  out: number[] = [];
  cur = 0;
  nbits = 0;
  write(value: number, count: number): void {
    for (let i = 0; i < count; i++) {
      if ((value >> i) & 1) this.cur |= 1 << this.nbits;
      this.nbits++;
      if (this.nbits === 8) {
        this.out.push(this.cur);
        this.cur = 0;
        this.nbits = 0;
      }
    }
  }
  // Huffman codes pack most-significant bit first (RFC 1951).
  writeHuff(code: number, count: number): void {
    for (let i = count - 1; i >= 0; i--) {
      if ((code >> i) & 1) this.cur |= 1 << this.nbits;
      this.nbits++;
      if (this.nbits === 8) {
        this.out.push(this.cur);
        this.cur = 0;
        this.nbits = 0;
      }
    }
  }
  flush(): void {
    if (this.nbits > 0) {
      this.out.push(this.cur);
      this.cur = 0;
      this.nbits = 0;
    }
  }
}

function litCode(sym: number): [number, number] {
  if (sym < 144) return [0x30 + sym, 8];
  if (sym < 256) return [0x190 + (sym - 144), 9];
  if (sym < 280) return [sym - 256, 7];
  return [0xc0 + (sym - 280), 8];
}

function deflateFixed(raw: Uint8Array): Uint8Array {
  const bw = new BitWriter();
  bw.write(1, 1); // BFINAL
  bw.write(1, 2); // BTYPE = fixed Huffman
  const HASH_SIZE = 1 << 15;
  const head = new Int32Array(HASH_SIZE).fill(-1);
  const prev = new Int32Array(raw.length).fill(-1);
  const hashAt = (p: number): number =>
    (((raw[p] << 10) ^ (raw[p + 1] << 5) ^ raw[p + 2]) & (HASH_SIZE - 1)) >>> 0;
  let pos = 0;
  const end = raw.length;
  while (pos < end) {
    let bestLen = 0;
    let bestDist = 0;
    if (pos + 3 <= end) {
      const h = hashAt(pos);
      let cand = head[h];
      let tries = 0;
      while (cand >= 0 && pos - cand <= 32768 && tries < 8) {
        let len = 0;
        const maxLen = Math.min(258, end - pos);
        while (len < maxLen && raw[cand + len] === raw[pos + len]) len++;
        if (len >= 3 && len > bestLen) {
          bestLen = len;
          bestDist = pos - cand;
          if (len >= 258) break;
        }
        cand = prev[cand];
        tries++;
      }
      prev[pos] = head[h];
      head[h] = pos;
    }
    if (bestLen >= 3) {
      // length symbol
      let li = 0;
      while (li < 28 && LEN_BASE[li + 1] <= bestLen) li++;
      if (bestLen === 258) li = 28;
      const sym = 257 + li;
      const [code, bits] = litCode(sym);
      bw.writeHuff(code, bits);
      bw.write(bestLen - LEN_BASE[li], LEN_EXTRA[li]);
      // distance symbol
      let di = 0;
      while (di < 29 && DIST_BASE[di + 1] <= bestDist) di++;
      bw.writeHuff(di, 5);
      bw.write(bestDist - DIST_BASE[di], DIST_EXTRA[di]);
      for (let k = 1; k < bestLen; k++) {
        if (pos + k + 3 <= end) {
          const hh = hashAt(pos + k);
          prev[pos + k] = head[hh];
          head[hh] = pos + k;
        }
      }
      pos += bestLen;
    } else {
      const [code, bits] = litCode(raw[pos]);
      bw.writeHuff(code, bits);
      pos++;
    }
  }
  const [ecode, ebits] = litCode(256);
  bw.writeHuff(ecode, ebits);
  bw.flush();
  return new Uint8Array(bw.out);
}

// ---------- PNG ----------
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcIn = new Uint8Array(4 + data.length);
  crcIn.set(out.subarray(4, 8), 0);
  crcIn.set(data, 4);
  dv.setUint32(8 + data.length, crc32(crcIn));
  return out;
}

function writePng(rgb: Uint8Array, width: number, height: number): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // filter: none
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (1 + width * 3) + 1);
  }
  const comp = deflateFixed(raw);
  const zlib = new Uint8Array(2 + comp.length + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x9c;
  zlib.set(comp, 2);
  new DataView(zlib.buffer).setUint32(2 + comp.length, adler32(raw));
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", zlib), chunk("IEND", new Uint8Array(0))];
  let total = 0;
  for (const p of parts) total += p.length;
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    png.set(p, off);
    off += p.length;
  }
  return png;
}

// ---------- 5x7 bitmap font (each glyph: 7 rows, 5 bits) ----------
const FONT: Record<string, number[]> = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1e],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  "0": [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  "1": [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  "2": [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  "3": [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  "4": [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  "5": [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  "6": [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  "7": [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  "8": [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  "9": [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  " ": [0, 0, 0, 0, 0, 0, 0],
  ".": [0, 0, 0, 0, 0, 0x0c, 0x0c],
  ",": [0, 0, 0, 0, 0x0c, 0x04, 0x08],
  "'": [0x04, 0x04, 0x08, 0, 0, 0, 0],
  ":": [0, 0x0c, 0x0c, 0, 0x0c, 0x0c, 0],
  ";": [0, 0x0c, 0x0c, 0, 0x0c, 0x04, 0x08],
  "-": [0, 0, 0, 0x0e, 0, 0, 0],
  "(": [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ")": [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  "%": [0x19, 0x1a, 0x02, 0x04, 0x08, 0x0b, 0x13],
  "/": [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  "!": [0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04],
  "?": [0x0e, 0x11, 0x01, 0x06, 0x04, 0x00, 0x04],
  "&": [0x0c, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0d],
  "+": [0, 0x04, 0x04, 0x1f, 0x04, 0x04, 0],
  "=": [0, 0, 0x1f, 0, 0x1f, 0, 0],
  '"': [0x0a, 0x0a, 0x0a, 0, 0, 0, 0],
  $: [0x04, 0x0f, 0x14, 0x0e, 0x05, 0x1e, 0x04],
  "·": [0, 0, 0, 0x0c, 0x0c, 0, 0],
  "—": [0, 0, 0, 0x1f, 0, 0, 0],
};

// ---------- Canvas ----------
type RGB = [number, number, number];
const PAPER: RGB = [247, 242, 231];
const INK: RGB = [17, 17, 17];
const RED: RGB = [176, 30, 36];
const NAVY: RGB = [29, 53, 87];
const BLUE: RGB = [42, 111, 151];
const SKY: RGB = [188, 216, 232];
const SEA: RGB = [38, 96, 130];
const SAND: RGB = [214, 196, 160];
const WHITE: RGB = [255, 255, 255];
const GREY: RGB = [120, 116, 108];
const ORANGE: RGB = [232, 116, 32];
const YELLOW: RGB = [240, 196, 64];
const GREEN: RGB = [46, 125, 72];
const LIGHTGREY: RGB = [226, 220, 208];

const buf = new Uint8Array(W * H * 3);
function fillAll(c: RGB): void {
  for (let i = 0; i < W * H; i++) {
    buf[i * 3] = c[0];
    buf[i * 3 + 1] = c[1];
    buf[i * 3 + 2] = c[2];
  }
}
function px(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  buf[i] = c[0];
  buf[i + 1] = c[1];
  buf[i + 2] = c[2];
}
function rect(x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const x1 = Math.min(W, x + w);
  const y1 = Math.min(H, y + h);
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) px(xx, yy, c);
  }
}
function hline(x: number, y: number, w: number, c: RGB, t = 1): void {
  rect(x, y, w, t, c);
}
function vline(x: number, y: number, h: number, c: RGB, t = 1): void {
  rect(x, y, t, h, c);
}
function line(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    px(x, y, c);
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
function circle(cx: number, cy: number, r: number, c: RGB): void {
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      if (x * x + y * y <= r * r) px(cx + x, cy + y, c);
    }
  }
}
function triangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, c: RGB): void {
  const minX = Math.min(x0, x1, x2);
  const maxX = Math.max(x0, x1, x2);
  const minY = Math.min(y0, y1, y2);
  const maxY = Math.max(y0, y1, y2);
  const d = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
  if (d === 0) return;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const a = ((x1 - x) * (y2 - y) - (y1 - y) * (x2 - x)) / d;
      const b = ((x2 - x) * (y0 - y) - (y2 - y) * (x0 - x)) / d;
      const cc = 1 - a - b;
      if (a >= 0 && b >= 0 && cc >= 0) px(x, y, c);
    }
  }
}

// ---------- Text ----------
function textWidth(s: string, scale: number): number {
  return s.length * 6 * scale - scale;
}
function drawText(s: string, x: number, y: number, scale: number, c: RGB): void {
  let cx = x;
  for (const ch of s) {
    const g = FONT[ch] ?? FONT[" "];
    for (let r = 0; r < 7; r++) {
      for (let col = 0; col < 5; col++) {
        if ((g[r] >> (4 - col)) & 1) rect(cx + col * scale, y + r * scale, scale, scale, c);
      }
    }
    cx += 6 * scale;
  }
}
function drawCentered(s: string, cx: number, y: number, scale: number, c: RGB): void {
  drawText(s, cx - Math.floor(textWidth(s, scale) / 2), y, scale, c);
}
function wrap(s: string, maxW: number, scale: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? cur + " " + w : w;
    if (textWidth(t, scale) <= maxW) {
      cur = t;
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}
function drawPara(s: string, x: number, y: number, maxW: number, scale: number, c: RGB, lh: number): number {
  const lines = wrap(s, maxW, scale);
  for (let i = 0; i < lines.length; i++) drawText(lines[i], x, y + i * lh, scale, c);
  return y + lines.length * lh;
}

// ---------- Illustrations ----------
function drawWaves(x: number, y: number, w: number, c: RGB): void {
  for (let row = 0; row < 2; row++) {
    for (let xx = x + (row % 2) * 14; xx < x + w - 18; xx += 28) {
      hline(xx, y + row * 8, 16, c, 2);
    }
  }
}

function drawShip(x: number, y: number, w: number, hull: RGB): void {
  // hull with sloped bow
  rect(x, y, w - 26, 22, hull);
  triangle(x + w - 26, y, x + w, y + 11, x + w - 26, y + 22, hull);
  rect(x + 14, y - 18, 34, 18, WHITE);
  rect(x + 20, y - 14, 8, 6, NAVY);
  rect(x + 32, y - 14, 8, 6, NAVY);
  vline(x + w - 60, y - 34, 34, INK, 2);
}

function drawExplosion(cx: number, cy: number, r: number): void {
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const x2 = cx + Math.round(Math.cos(a) * r);
    const y2 = cy + Math.round(Math.sin(a) * r);
    triangle(cx, cy, x2 - 6, y2 - 6, x2 + 6, y2 + 6, ORANGE);
  }
  circle(cx, cy, Math.round(r * 0.55), YELLOW);
  circle(cx, cy, Math.round(r * 0.3), WHITE);
  circle(cx - r, cy - r - 2, 9, GREY);
  circle(cx + r - 4, cy - r - 6, 11, GREY);
  circle(cx + 4, cy - r - 10, 8, GREY);
}

// ---------- Page ----------
function drawPage(): void {
  fillAll(PAPER);
  // outer frame
  rect(8, 8, 1008, 4, INK);
  rect(8, 1012, 1008, 4, INK);
  rect(8, 8, 4, 1008, INK);
  rect(1012, 8, 4, 1008, INK);

  // masthead
  drawCentered("THE WORLD TODAY", 512, 28, 7, INK);
  drawText("NO. 27", 28, 92, 2, INK);
  drawCentered("FRIDAY 27 NOVEMBER 2026", 512, 90, 2, RED);
  drawText("ONE DOLLAR", 996 - textWidth("ONE DOLLAR", 2), 92, 2, INK);
  hline(28, 114, 968, INK, 2);
  hline(28, 118, 968, INK, 1);

  // lead headline
  drawCentered("U.S. HITS 14 PARTNERS", 512, 130, 5, INK);
  drawCentered("WITH NEW TARIFFS", 512, 173, 5, INK);

  // lead image: container ship under tariff skies
  const ix = 28;
  const iy = 216;
  const iw = 968;
  const ih = 240;
  rect(ix, iy, iw, ih, SKY);
  circle(912, 258, 26, YELLOW);
  // factory skyline, left
  rect(ix + 20, 300, 70, 68, NAVY);
  rect(ix + 100, 316, 54, 52, NAVY);
  rect(ix + 164, 292, 60, 76, NAVY);
  rect(ix + 34, 268, 10, 34, NAVY);
  rect(ix + 116, 284, 10, 34, NAVY);
  rect(ix + 180, 262, 10, 32, NAVY);
  circle(ix + 39, 258, 9, GREY);
  circle(ix + 121, 274, 8, GREY);
  circle(ix + 185, 252, 9, GREY);
  // sea
  rect(ix, iy + 188, iw, 20, SEA);
  drawWaves(ix + 12, iy + 192, iw - 24, WHITE);
  // container ship
  const shipY = iy + 144;
  const cols: RGB[] = [RED, BLUE, GREEN, YELLOW, ORANGE, NAVY, RED, BLUE, GREEN, YELLOW];
  for (let row = 0; row < 2; row++) {
    for (let k = 0; k < 10; k++) {
      const cx0 = ix + 180 + k * 68;
      rect(cx0, shipY - 56 + row * 28, 62, 26, cols[k]);
      rect(cx0, shipY - 56 + row * 28, 62, 2, INK);
    }
  }
  drawText("%", ix + 180 + 2 * 68 + 24, shipY - 56, 3, WHITE);
  drawText("%", ix + 180 + 6 * 68 + 24, shipY - 28, 3, WHITE);
  rect(ix + 160, shipY, 700, 44, INK);
  triangle(ix + 860, shipY, ix + 920, shipY + 22, ix + 860, shipY + 44, INK);
  rect(ix + 176, shipY - 16, 40, 16, WHITE);
  // banner strip
  rect(ix, iy + 208, iw, 32, RED);
  drawCentered("CHINA 20% · EU 15% · JAPAN 15% — BEIJING RESERVES RIGHT TO ACT", 512, iy + 216, 2, WHITE);
  // image frame
  rect(ix, iy, iw, 2, INK);
  rect(ix, iy + ih - 2, iw, 2, INK);
  rect(ix, iy, 2, ih, INK);
  rect(ix + iw - 2, iy, 2, ih, INK);

  // standfirst
  drawCentered("WASHINGTON PROPOSES DUTIES AFTER AN 8-MONTH PROBE OF FACTORY OVERCAPACITY.", 512, 466, 2, INK);
  drawCentered("A HEARING IS SET FOR JANUARY; CHINA SAYS IT RESERVES THE RIGHT TO ACT.", 512, 486, 2, INK);
  hline(28, 514, 968, INK, 2);

  // row B: two stories
  // left: grain ships
  drawText("BLACK SEA", 28, 530, 2, RED);
  drawText("GRAIN SHIPS HIT", 28, 550, 3, INK);
  drawText("OFF ODESA", 28, 578, 3, INK);
  const gx = 28;
  const gy = 612;
  rect(gx, gy, 472, 88, SKY);
  rect(gx, gy + 56, 472, 32, SEA);
  drawWaves(gx + 10, gy + 62, 452, WHITE);
  drawShip(gx + 30, gy + 52, 150, NAVY);
  drawShip(gx + 280, gy + 52, 150, INK);
  drawExplosion(gx + 110, gy + 34, 22);
  rect(gx, gy, 472, 2, INK);
  rect(gx, gy + 86, 472, 2, INK);
  rect(gx, gy, 2, 88, INK);
  rect(gx + 470, gy, 2, 88, INK);
  drawPara("RUSSIA STRIKES TWO VESSELS CARRYING 100,000+ TONNES OF GRAIN, KYIV SAYS.", 28, 708, 472, 2, INK, 16);

  // right: GDP
  drawText("WASHINGTON", 524, 530, 2, RED);
  drawText("TRUMP CALLS GDP", 524, 550, 3, INK);
  drawText("'FAKE,' SEEKS PROBE", 524, 578, 3, INK);
  const cx0 = 524;
  const cy0 = 612;
  rect(cx0, cy0, 472, 88, LIGHTGREY);
  hline(cx0 + 40, cy0 + 74, 400, INK, 2);
  vline(cx0 + 40, cy0 + 14, 60, INK, 2);
  rect(cx0 + 120, cy0 + 40, 90, 34, GREY);
  rect(cx0 + 290, cy0 + 31, 90, 43, RED);
  drawText("3.4%", cx0 + 138, cy0 + 48, 2, WHITE);
  drawText("4.3%", cx0 + 308, cy0 + 39, 2, WHITE);
  drawText("OCT 29", cx0 + 132, cy0 + 76, 1, INK);
  drawText("NOV 25", cx0 + 302, cy0 + 76, 1, INK);
  line(cx0 + 165, cy0 + 36, cx0 + 330, cy0 + 24, ORANGE);
  triangle(cx0 + 330, cy0 + 24, cx0 + 318, cy0 + 18, cx0 + 318, cy0 + 30, ORANGE);
  rect(cx0, cy0, 472, 2, INK);
  rect(cx0, cy0 + 86, 472, 2, INK);
  rect(cx0, cy0, 2, 88, INK);
  rect(cx0 + 470, cy0, 2, 88, INK);
  drawPara("Q3 GROWTH REVISED UP TO 4.3% FROM 3.4%; PRESIDENT DEMANDS AN INQUIRY.", 524, 708, 472, 2, INK, 16);

  hline(28, 764, 968, INK, 2);

  // briefs: 2 columns x 4 rows
  const items: [string, string][] = [
    ["UK — VERDICT", "WILLIAMS, 33, GUILTY ON 14 COUNTS."],
    ["SERBIA — VOTE SET FOR DEC. 27", "PRESIDENTIAL POLL AFTER OCTOBER WIN."],
    ["GUINEA-BISSAU — VOTE DELAYED", "ELECTIONS MOVED TO NOV. 2028."],
    ["KOREA — RATE RISES TO 3.25%", "CENTRAL BANK RESUMES RATE HIKES."],
    ["SPACE — FCC CLEARS 1M SATELLITES", "SPACEX 'STARMIND' AI DATA CENTRES."],
    ["SPORT — STEELERS CUT RODGERS", "FOUR-TIME MVP CUT AFTER BENCHING ROW."],
    ["U.S. — FAMILY OF 6 DIE IN CRASH", "PLANE DOWN OFF MISSISSIPPI COAST."],
    ["MUSIC — DURAN DURAN'S TAYLOR, 65", "GUITARIST DIED MONDAY, AGED 65."],
  ];
  for (let i = 0; i < items.length; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const bx = col === 0 ? 28 : 524;
    const by = 778 + row * 40;
    drawText(items[i][0], bx, by, 2, RED);
    drawText(items[i][1], bx, by + 16, 2, INK);
  }
  vline(512, 778, 160, GREY, 1);

  // footer
  hline(28, 952, 968, INK, 1);
  drawCentered("SOURCES: REUTERS · AP — FRIDAY 27 NOVEMBER 2026", 512, 964, 2, GREY);
}

function main(): void {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "out";
  fs.mkdirSync(outDir, { recursive: true });
  drawPage();
  const png = writePng(buf, W, H);
  fs.writeFileSync(path.join(outDir, "entry.png"), png);
}

main();
