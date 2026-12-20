import { crc32, deflateSync } from 'node:zlib';
import { LIMITS } from '../shared.mts';
import type { Bead, Palette } from './forms.mts';

type Pin = { cells: Bead[] };

function chunk(type: string, bytes: Buffer) {
  const block = Buffer.alloc(12 + bytes.length);
  block.writeUInt32BE(bytes.length);
  block.write(type, 4, 4, 'ascii');
  bytes.copy(block, 8);
  block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4);
  return block;
}

// Three orthographic color maps at one scale. Every row uses PNG filter 0.
type View = { pixels: Bead[]; u: (b: Bead) => number; left: number; width: number };
function strip(views: View[], palette: Palette, top: number, height: number) {
  const width = views.reduce((n, v) => n + v.width + 2, 2);
  const scale = Math.min(16, Math.floor(LIMITS.side / Math.max(width, height + 4)));
  const w = width * scale, h = (height + 4) * scale;
  const row = 1 + 4 * w;
  const data = Buffer.alloc(h * row);
  const colors = new Map(palette.map(({ code, hex }) => [code, Buffer.from((hex.slice(1) + 'ff').slice(0, 8), 'hex')]));
  let start = 2;
  for (const { pixels, u, left, width } of views) {
    for (const b of pixels) {
      const x = scale * (start + u(b) - left), y = scale * (top - b.z + 2);
      const color = colors.get(b.code)!;
      for (let dy = 0; dy < scale; dy++) {
        const offset = (y + dy) * row + 1 + x * 4;
        data.fill(color, offset, offset + 4 * scale);
      }
    }
    start += width + 2;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(data)), chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

export function projections(beads: Bead[], pins: Pin[], palette: Palette) {
  const ends = new Map<Bead, number>();
  pins.forEach(({ cells }, i) => cells.forEach(b => ends.set(b, i + 1)));
  function project(u: (b: Bead) => number, depth: (b: Bead) => number) {
    const pixels = new Map<number, Bead>();
    for (const b of beads) {
      const key = u(b) + 256 * b.z;
      const current = pixels.get(key);
      if (!current || depth(b) < depth(current)) pixels.set(key, b);
    }
    const face = [...pixels.values()];
    const visible = face.map(b => ends.get(b)).filter(id => id !== undefined);
    const columns = face.map(u);
    const left = Math.min(...columns);
    return {
      pixels: face, u, left, width: Math.max(...columns) - left + 1,
      metrics: {
        visible: face.length, colors: new Set(face.map(b => b.code)).size,
        pinBeads: visible.length, exposedPins: [...new Set(visible)].sort((a, b) => a - b),
      },
    };
  }
  const front = project(b => b.x, b => b.y);
  const right = project(b => b.y, b => -b.x);
  const back = project(b => -b.x, b => -b.y);
  const levels = beads.map(b => b.z);
  const top = Math.max(...levels);
  return {
    views: { front: front.metrics, right: right.metrics, back: back.metrics },
    viewsPng: strip([front, right, back], palette, top, top - Math.min(...levels) + 1),
  };
}
