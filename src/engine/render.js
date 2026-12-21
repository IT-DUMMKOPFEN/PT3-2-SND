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
  for (let f = 0; f < startFrame; f++) {
    // keep the chip state (envelope shape!) while skipping
    p.step().forEach((r, ci) => {
      for (let i = 0; i < 13; i++) ays[ci].setReg(i, r[i]);
      if (r[13] !== 0xFF) ays[ci].setReg(13, r[13]);
    });
  }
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
      // TurboSound: chip 1 more left, chip 2 more right, chip 3 centre
      const pan = [[0.8, 0.45], [0.45, 0.8], [0.6, 0.6]];
      for (let i = 0; i < n; i++) { L[pos + i] *= pan[0][0]; R[pos + i] *= pan[0][1]; }
      for (let c = 1; c < ays.length; c++) {
        ays[c].render(tmpL, tmpR, 0, n);
        const p = pan[Math.min(c, 2)];
        for (let i = 0; i < n; i++) { L[pos + i] += tmpL[i] * p[0]; R[pos + i] += tmpR[i] * p[1]; }
      }
      const g = ays.length > 2 ? 0.62 : 0.78;
      for (let i = 0; i < n; i++) { L[pos + i] *= g; R[pos + i] *= g; }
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
    if (stopAtLoop && pl.loops.every(x => x > 0)) break;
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
  for (; f < 50 * 1500; f++) {
    pl.frame();
    if (pl.stopped) break;
    if (pl.loops.every(x => x > 0)) break;
  }
  return f;
}

export function renderSNG(song, { sub = 0, seconds, sampleRate = 44100, model = '8580', onProgress, mute, a4 = 0, startFrame = 0 } = {}) {
  const frames = Math.round((seconds ?? (sngLengthFrames(song, sub) / 50 + 1)) * 50);
  const total = Math.ceil(frames * PAL_FRAME * sampleRate / PAL_CLOCK) + 16;
  const pl = new GTPlayer(song, sub, { a4: a4 || song.a4 || 0 });
  const nsid = pl.nsid;
  const outs = [], sids = [];
  for (let i = 0; i < nsid; i++) {
    const sid = new SID({ clock: PAL_CLOCK, sampleRate, model });
    if (mute) for (let k = 0; k < 3; k++) sid.mute[k] = !!mute[i * 3 + k];
    sids.push(sid); outs.push(new Float32Array(total));
  }
  const step = () => {
    const regs = pl.frame();
    sids.forEach((sid, i) => { writeSidFrame(sid, i ? regs.subarray(25 * i) : regs); });
  };
  for (let f = 0; f < startFrame; f++) { step(); sids.forEach(s => s.clock(PAL_FRAME)); }
  sids.forEach((sid, i) => sid.setOutput(outs[i], 0));
  for (let f = 0; f < frames; f++) {
    step();
    sids.forEach(s => s.clock(PAL_FRAME));
    if (onProgress && (f & 255) === 0) onProgress(f / frames);
  }
  const len = sids[0].outPos;
  if (nsid === 1) { const mono = outs[0].subarray(0, len); return { L: mono, R: mono, sampleRate, frames }; }
  const L = new Float32Array(len), R = new Float32Array(len);
  for (let i = 0; i < len; i++) { const a = outs[0][i], b = outs[1][i]; L[i] = (a * 0.75 + b * 0.25) * 0.85; R[i] = (a * 0.25 + b * 0.75) * 0.85; }
  return { L, R, sampleRate, frames };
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
    const st = m.sids.map((_, i) => m.sidState(i));
    if (st.length === 1) frames.push(st[0]);
    else { const regs = new Uint8Array(25 * st.length); st.forEach((x, i) => regs.set(x.regs, 25 * i)); frames.push({ regs, env: st.flatMap(x => x.env) }); }
    if (onProgress && (f & 255) === 0) onProgress(f / n);
  }
  return { frames, clock: m.clockRate, nsid: m.sids.length };
}

// GoatTracker song capture for SNG -> PT3: SID registers + envelopes per frame, row starts,
// channel-0 pattern starts (row indices) and the loop row.
export function sngCapture(song, sub = 0, { model = '8580', maxFrames = 50 * 1500, a4 = 0 } = {}) {
  const pl = new GTPlayer(song, sub, { a4: a4 || song.a4 || 0 });
  const nsid = pl.nsid;
  const sids = Array.from({ length: nsid }, () => new SID({ clock: PAL_CLOCK, model }));
  const frames = [], rowStarts = [], bounds = [0];
  const posStart = new Map();
  let loopRow = -1, stopAt = -1;
  const c0 = pl.chn[0];
  for (let f = 0; f < maxFrames; f++) {
    if (stopAt >= 0 && f >= stopAt) break;
    c0.switched = false; c0.looped = false;
    const regs = pl.frame();
    sids.forEach((sid, i) => { writeSidFrame(sid, i ? regs.subarray(25 * i) : regs); sid.clock(PAL_FRAME); });
    const env = [];
    sids.forEach(sid => env.push(...sid.envLevels()));
    frames.push({ regs: regs.slice(), env });
    if (pl.stopped) break;
    if (c0.tick === 0 && stopAt < 0) {
      const ri = rowStarts.length;
      rowStarts.push(f);
      if (c0.switched) {
        if (c0.looped) {
          loopRow = posStart.has(c0.loadedPos) ? posStart.get(c0.loadedPos) : 0;
          stopAt = f + (ri > 0 ? rowStarts[ri] - rowStarts[ri - 1] : 6);
          continue;
        }
        if (!posStart.has(c0.loadedPos)) posStart.set(c0.loadedPos, ri + 1);
        bounds.push(ri + 1);
      }
    }
  }
  return { frames, rowStarts, bounds: bounds.filter(b => b < rowStarts.length), loopRow, loopFrame: loopRow >= 0 ? rowStarts[loopRow] : -1, nsid };
}
