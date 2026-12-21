// Rendering helpers: PT3 -> audio, SNG -> audio, SID -> audio, plus SID register frame capture.

import { PT3Player, pt3GetTime, ZX_AY_CLOCK } from './pt3.js';
import { AY } from './ay.js';
import { SID, PAL_CLOCK } from './sid.js';
import { GTPlayer } from './gtplay.js';
import { C64SidMachine } from './c64sid.js';

export const PAL_FRAME = 19656; // 312 lines * 63 cycles

// ---------- PT3 ----------
export function pt3Length(mod) { return pt3GetTime(mod); }

export function renderPT3(mod, { seconds, sampleRate = 44100, stereo = 'ABC', onProgress, mute, startFrame = 0 } = {}) {
  const t = pt3GetTime(mod);
  const frames = Math.max(1, Math.round((seconds ?? (t.frames / 50 + 1)) * 50));
  const spf = sampleRate / 50;
  const total = Math.ceil(frames * spf);
  const L = new Float32Array(total), R = new Float32Array(total);
  const p = new PT3Player(mod);
  const ays = mod.chips.map(() => new AY(ZX_AY_CLOCK, sampleRate, stereo));
  if (mute) ays.forEach((a, ci) => { for (let k = 0; k < 3; k++) a.mute[k] = !!mute[ci * 3 + k]; });
  for (let f = 0; f < startFrame; f++) p.step();
  let pos = 0, acc = 0;
  const tmpL = mod.chips.length > 1 ? new Float32Array(Math.ceil(spf) + 2) : null;
  const tmpR = tmpL ? new Float32Array(tmpL.length) : null;
  for (let f = 0; f < frames; f++) {
    const regs = p.step();
    regs.forEach((r, ci) => {
      for (let i = 0; i < 13; i++) ays[ci].setReg(i, r[i]);
      if (r[13] !== 0xFF) ays[ci].setReg(13, r[13]);
    });
    acc += spf;
    const n = Math.min(Math.floor(acc), total - pos);
    acc -= Math.floor(acc);
    if (n <= 0) continue;
    ays[0].render(L, R, pos, n);
    if (ays.length > 1) {
      ays[1].render(tmpL, tmpR, 0, n);
      for (let i = 0; i < n; i++) { L[pos + i] = (L[pos + i] + tmpL[i]) * 0.7; R[pos + i] = (R[pos + i] + tmpR[i]) * 0.7; }
    }
    pos += n;
    if (onProgress && (f & 255) === 0) onProgress(f / frames);
  }
  return { L: L.subarray(0, pos), R: R.subarray(0, pos), sampleRate, frames, loopFrame: t.loop };
}

// AY register frames from a PT3 (one entry per frame: array of chips, 14 regs each)
export function pt3Frames(mod, frames) {
  const p = new PT3Player(mod);
  const out = [];
  for (let f = 0; f < frames; f++) out.push(p.step().map(r => r.slice()));
  return out;
}

// ---------- SNG (GoatTracker) ----------
export function sngSidFrames(song, sub = 0, { maxFrames = 50 * 600, stopAtLoop = true, model = '6581', a4 = 0 } = {}) {
  const pl = new GTPlayer(song, sub, { a4: a4 || song.a4 || 0 });
  const sid = new SID({ clock: PAL_CLOCK, model });
  const frames = [];
  for (let f = 0; f < maxFrames; f++) {
    const regs = pl.frame();
    writeSidFrame(sid, regs);
    sid.clock(PAL_FRAME);
    frames.push({ regs: regs.slice(), env: sid.envLevels() });
    if (pl.stopped) break;
    if (stopAtLoop && pl.loops[0] > 0 && pl.loops[1] > 0 && pl.loops[2] > 0) break;
  }
  return frames;
}

export function writeSidFrame(sid, regs) {
  for (let c = 0; c < 3; c++) {
    const b = c * 7;
    sid.write(b, regs[b]); sid.write(b + 1, regs[b + 1]); sid.write(b + 2, regs[b + 2]); sid.write(b + 3, regs[b + 3]);
    sid.write(b + 5, regs[b + 5]); sid.write(b + 6, regs[b + 6]);
  }
  for (let c = 0; c < 3; c++) sid.write(c * 7 + 4, regs[c * 7 + 4]);
  sid.write(0x15, regs[0x15]); sid.write(0x16, regs[0x16]); sid.write(0x17, regs[0x17]); sid.write(0x18, regs[0x18]);
}

export function sngLengthFrames(song, sub = 0) {
  const pl = new GTPlayer(song, sub, { a4: song.a4 || 0 });
  let f = 0;
  for (; f < 50 * 900; f++) {
    pl.frame();
    if (pl.stopped) break;
    if (pl.loops[0] > 0 && pl.loops[1] > 0 && pl.loops[2] > 0) break;
  }
  return f;
}

export function renderSNG(song, { sub = 0, seconds, sampleRate = 44100, model = '6581', onProgress, mute, a4 = 0, startFrame = 0 } = {}) {
  const frames = Math.round((seconds ?? (sngLengthFrames(song, sub) / 50 + 1)) * 50);
  const total = Math.ceil(frames * PAL_FRAME * sampleRate / PAL_CLOCK) + 16;
  const out = new Float32Array(total);
  const sid = new SID({ clock: PAL_CLOCK, sampleRate, model });
  if (mute) for (let k = 0; k < 3; k++) sid.mute[k] = !!mute[k];
  const pl = new GTPlayer(song, sub, { a4: a4 || song.a4 || 0 });
  for (let f = 0; f < startFrame; f++) { writeSidFrame(sid, pl.frame()); sid.clock(PAL_FRAME); }
  sid.setOutput(out, 0);
  for (let f = 0; f < frames; f++) {
    writeSidFrame(sid, pl.frame());
    sid.clock(PAL_FRAME);
    if (onProgress && (f & 255) === 0) onProgress(f / frames);
  }
  const mono = out.subarray(0, sid.outPos);
  return { L: mono, R: mono, sampleRate, frames };
}

// ---------- SID files ----------
export function renderSIDFile(info, { song, seconds = 180, sampleRate = 44100, model, onProgress } = {}) {
  const m = new C64SidMachine(info, { song, model, sampleRate });
  const totalCycles = Math.round(seconds * m.clockRate);
  const total = Math.ceil(seconds * sampleRate) + 64;
  const bufs = m.sids.map(() => new Float32Array(total));
  m.sids.forEach((s, i) => s.setOutput(bufs[i], 0));
  const chunk = m.frameCycles;
  let done = 0;
  while (done < totalCycles) {
    const n = Math.min(chunk, totalCycles - done);
    m.run(n);
    done += n;
    if (onProgress && ((done / chunk) & 127) === 0) onProgress(done / totalCycles);
  }
  const len = m.sids[0].outPos;
  if (bufs.length === 1) return { L: bufs[0].subarray(0, len), R: bufs[0].subarray(0, len), sampleRate };
  const L = new Float32Array(len), R = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const a = bufs[0][i], b = bufs[1][i], c = bufs[2] ? bufs[2][i] : 0;
    L[i] = (a * 0.7 + b * 0.3 + c * 0.5) * 0.8; R[i] = (a * 0.3 + b * 0.7 + c * 0.5) * 0.8;
  }
  return { L, R, sampleRate };
}

// SID register state sampled at 50 Hz (the PT3 frame rate)
export function sidFileFrames(info, { song, seconds = 180, model, onProgress } = {}) {
  const m = new C64SidMachine(info, { song, model });
  const step = m.clockRate / 50;
  const frames = [];
  const n = Math.round(seconds * 50);
  let accC = 0;
  for (let f = 0; f < n; f++) {
    accC += step;
    const c = Math.floor(accC); accC -= c;
    m.run(c);
    frames.push(m.sidState(0));
    if (onProgress && (f & 255) === 0) onProgress(f / n);
  }
  return { frames, clock: m.clockRate };
}
