// .ay (ZXAYEMUL) files: parser + ZX Spectrum player environment (Z80, AY on ports FFFD/BFFD, beeper on FE).
// Spec: "AY file format" (Sergey Bulba / Patrik Rak). Frames are 69888 T-states (50 Hz).

import { Z80 } from '../vendor/z80/index.js';
import { AY } from './ay.js';
import { ZX_AY_CLOCK } from './pt3.js';

export const ZX_FRAME_T = 69888;
const ZX_CPU = 3500000;

export function parseAY(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const tag = String.fromCharCode(...b.slice(0, 8));
  if (tag !== 'ZXAYEMUL') throw new Error('Keine AY-Datei (ZXAYEMUL)');
  const w = (o) => (b[o] << 8) | b[o + 1];
  const rel = (o) => { const v = w(o); return v === 0 ? 0 : o + ((v & 0x8000) ? v - 0x10000 : v); };
  const str = (o) => { if (!o) return ''; let s = ''; for (let i = o; i < b.length && b[i]; i++) s += String.fromCharCode(b[i]); return s.trim(); };
  const author = str(rel(12)), misc = str(rel(14));
  const nSongs = b[16] + 1, first = b[17];
  const songsPtr = rel(18);
  const songs = [];
  for (let i = 0; i < nSongs; i++) {
    const sp = songsPtr + i * 4;
    const name = str(rel(sp));
    const d = rel(sp + 2);
    const song = {
      name, chans: [b[d], b[d + 1], b[d + 2], b[d + 3]], length: w(d + 4), fade: w(d + 6),
      hiReg: b[d + 8], loReg: b[d + 9], points: null, blocks: [],
    };
    const pp = rel(d + 10), pa = rel(d + 12);
    if (pp) song.points = { stack: w(pp), init: w(pp + 2), inter: w(pp + 4) };
    if (pa) {
      for (let o = pa; o + 6 <= b.length; o += 6) {
        const addr = w(o);
        if (!addr) break;
        let len = w(o + 2);
        const off = rel(o + 4);
        if (!off) continue;
        len = Math.min(len, 0x10000 - addr, b.length - off);
        if (len > 0) song.blocks.push({ addr, data: b.subarray(off, off + len) });
      }
    }
    songs.push(song);
  }
  return { type: 'ay', author, misc, songs, first, fileVersion: b[8], playerVersion: b[9] };
}

export class AYMachine {
  constructor(file, songIndex = file.first) {
    const song = file.songs[Math.max(0, Math.min(file.songs.length - 1, songIndex))];
    this.song = song;
    const mem = this.mem = new Uint8Array(0x10000);
    mem.fill(0xC9, 0, 0x100); mem.fill(0xFF, 0x100, 0x4000);
    mem[0x38] = 0xFB;
    for (const bl of song.blocks) mem.set(bl.data, bl.addr);
    const pts = song.points || { stack: 0, init: 0, inter: 0 };
    const init = pts.init || (song.blocks[0] ? song.blocks[0].addr : 0);
    const inter = pts.inter;
    const lo = (v) => v & 0xFF, hi = (v) => v >> 8;
    const boot = inter === 0
      ? [0xF3, 0xCD, lo(init), hi(init), 0xED, 0x5E, 0xFB, 0x76, 0x18, 0xFA]
      : [0xF3, 0xCD, lo(init), hi(init), 0xED, 0x56, 0xFB, 0x76, 0xCD, lo(inter), hi(inter), 0x18, 0xF7];
    mem.set(boot, 0);
    this.ayReg = 0;
    this.regs = new Uint8Array(16);
    this.regs[7] = 0xFF;
    this.events = []; // {t, r, v} AY writes and {t, beep} speaker changes within the current frame
    this.beep = 0;
    this.writes = 0; this.beepToggles = 0;
    const self = this;
    this.hal = {
      tStateCount: 0,
      readMemory: (a) => mem[a & 0xFFFF],
      writeMemory: (a, v) => { a &= 0xFFFF; if (a >= 0x4000) mem[a] = v & 0xFF; },
      contendMemory() {}, contendPort() {},
      readPort: (p) => {
        if ((p & 0xC002) === 0xC000) return self.regs[self.ayReg & 15];
        return 0xFF;
      },
      writePort: (p, v) => {
        if ((p & 0xC002) === 0xC000) { self.ayReg = v & 15; return; }
        if ((p & 0xC002) === 0x8000) {
          const r = self.ayReg & 15;
          if (r < 14) { self.regs[r] = v; self.events.push({ t: self.hal.tStateCount - self.frameStart, r, v }); self.writes++; }
          return;
        }
        if (!(p & 1)) {
          const nb = (v >> 4) & 1;
          if (nb !== self.beep) { self.beep = nb; self.beepToggles++; self.events.push({ t: self.hal.tStateCount - self.frameStart, beep: nb }); }
        }
      },
    };
    this.cpu = new Z80(this.hal);
    const r = this.cpu.regs;
    const rv = (song.hiReg << 8) | song.loReg;
    r.af = r.bc = r.de = r.hl = r.afPrime = r.bcPrime = r.dePrime = r.hlPrime = r.ix = r.iy = rv;
    r.sp = pts.stack || 0xF000; r.pc = 0; r.i = 3; r.im = 0;
    this.frameStart = 0;
    this.frameNo = 0;
  }

  // run one 50 Hz frame; returns {regs (copy of 14 AY regs at frame end), events, envWritten}
  frame() {
    const hal = this.hal, cpu = this.cpu;
    this.events = [];
    this.frameStart = hal.tStateCount;
    if (this.frameNo > 0 && cpu.regs.iff1) cpu.maskableInterrupt();
    const end = this.frameStart + ZX_FRAME_T;
    let guard = 0;
    while (hal.tStateCount < end && guard++ < 200000) cpu.step();
    this.frameNo++;
    const envWritten = this.events.some(e => e.r === 13);
    return { regs: this.regs.slice(0, 14), events: this.events, envWritten };
  }
}

// render audio (AY with sub-frame register timing + beeper)
export function renderAYFile(file, { song = file.first, seconds, sampleRate = 44100, stereo = 'ABC', onProgress, startFrame = 0 } = {}) {
  const m = new AYMachine(file, song);
  const len = m.song.length || 0;
  const frames = Math.round((seconds ?? (len ? len / 50 + 1 : 180)) * 50);
  const ay = new AY(ZX_AY_CLOCK, sampleRate, stereo);
  const spf = sampleRate / 50;
  const total = Math.ceil(frames * spf) + 4;
  const L = new Float32Array(total), R = new Float32Array(total);
  for (let f = 0; f < startFrame; f++) { const fr = m.frame(); for (const e of fr.events) if (e.r !== undefined) ay.setReg(e.r, e.v); }
  let pos = 0, acc = 0, beepLevel = m.beep;
  for (let f = 0; f < frames; f++) {
    const fr = m.frame();
    acc += spf;
    const n = Math.min(Math.floor(acc), total - pos);
    acc -= Math.floor(acc);
    let cur = 0;
    const beepSeg = [];
    for (const e of fr.events) {
      const at = Math.min(n, Math.floor(e.t / ZX_FRAME_T * n));
      if (at > cur) { ay.render(L, R, pos + cur, at - cur); beepSeg.push([cur, at, beepLevel]); cur = at; }
      if (e.r !== undefined) ay.setReg(e.r, e.v); else beepLevel = e.beep;
    }
    if (n > cur) { ay.render(L, R, pos + cur, n - cur); beepSeg.push([cur, n, beepLevel]); }
    if (m.beepToggles) for (const [a, b, lv] of beepSeg) for (let i = a; i < b; i++) { const v = lv ? 0.25 : -0.25; L[pos + i] += v; R[pos + i] += v; }
    pos += n;
    if (onProgress && (f & 255) === 0) onProgress(f / frames);
  }
  // remove DC of the beeper
  if (m.beepToggles) { let dc = 0; for (let i = 0; i < pos; i++) { dc += (L[i] - dc) * 0.001; L[i] -= dc; R[i] -= dc; } }
  return { L: L.subarray(0, pos), R: R.subarray(0, pos), sampleRate, frames, beeper: m.beepToggles > 0, writes: m.writes };
}

// AY register frames (50 Hz) for conversion; R13 = 0xFF when the envelope was not restarted
export function ayFileFrames(file, { song = file.first, seconds } = {}) {
  const m = new AYMachine(file, song);
  const len = m.song.length || 0;
  const n = Math.round((seconds ?? (len ? len / 50 : 180)) * 50);
  const frames = [];
  let writes = 0, maxWrites = 0;
  for (let f = 0; f < n; f++) {
    const fr = m.frame();
    const r = new Uint8Array(14); r.set(fr.regs);
    if (!fr.envWritten) r[13] = 0xFF;
    frames.push([r]);
    const w = fr.events.filter(e => e.r !== undefined).length;
    writes += w; maxWrites = Math.max(maxWrites, w);
  }
  return { frames, beeper: m.beepToggles > 50 && writes < n, digital: maxWrites > 60, lengthFrames: len };
}
export { ZX_CPU };
