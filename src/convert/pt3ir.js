// PT3 -> IR (intermediate tracker representation), v0.3
//
// The PT3 is played once with the reference player. For every row we record the pattern events
// (note, off, sample, ornament, volume, commands) and for every frame the player's internal values
// per channel (note+ornament, sample tone offset, tone slide, amplitude before/after the volume
// table, mixer, envelope, noise). From that we build:
//  * the song grid: positions, rows per position, speed per row, loop position
//  * note instances: a note and all frames until the next note/off on that channel
//  * sounds: sample + ornament + envelope/on-off setup -> one frame sequence (waveform, relative pitch,
//    absolute noise pitch, level shape) used as GoatTracker wavetable / ADSR source
//  * per row effects: pitch slides (from the real slide trajectory: gliss, portamento, envelope slide),
//    note volume (from the real output level), note off, speed changes
// Pitches are in semitones, 0 = C-0, A-4 = 57 at the tuning `a4` (fitted to the PT3 note table).

import { PT3Player, pt3NoteTable, ZX_AY_CLOCK } from '../engine/pt3.js';
import { AY_DAC } from '../engine/ay.js';

const s16 = x => (x & 0x8000) ? (x | ~0xFFFF) : (x & 0xFFFF);
const DAC = AY_DAC.map(v => v / AY_DAC[15]);
const log2 = Math.log2;

// --- tuning: fit A-4 so that GT note = PT3 note + 12 ---
export function fitTuning(noteTable) {
  let sum = 0, n = 0;
  for (let i = 12; i < 84; i++) {
    const f = ZX_AY_CLOCK / (16 * noteTable[i]);
    const gt = i + 12;
    sum += 12 * log2(f / 440) - (gt - 57); n++;
  }
  const off = sum / n; // semitones above 440-grid
  const shift = Math.round(off);
  return { a4: 440 * Math.pow(2, (off - shift) / 12), shift };
}
export const semiOfFreq = (f, a4) => 57 + 12 * log2(f / a4);
export const freqOfPeriod = (p) => ZX_AY_CLOCK / (16 * Math.max(1, p));
// AY noise period -> equivalent SID note frequency (SID noise sample rate ~ F*0.94 Hz, F = 17.03*f)
export const noiseFreq = (n) => 6923 / Math.max(1, n & 31 || 1);
// AY envelope period + shape -> buzzer frequency
export const envFreq = (ep, shape) => ZX_AY_CLOCK / ((shape === 10 || shape === 14 ? 512 : 256) * Math.max(1, ep));

// envelope level (0..1) of a one-shot AY envelope shape at time t (frames) after restart
function envOneShot(shape, ep, t) {
  const stepsPerFrame = ZX_AY_CLOCK / 50 / (16 * Math.max(1, ep)); // 16 steps per 16*256 clocks... (AY: step every 16*ep clocks)
  const pos = t * stepsPerFrame + stepsPerFrame / 2; // middle of frame
  const att = (shape & 4) !== 0;
  if (pos < 16) { const v = Math.floor(pos); return DAC[att ? v : 15 - v]; }
  if (shape < 8) return 0;
  if (shape === 9 || shape === 15) return 0;
  if (shape === 11 || shape === 13) return 1;
  return 0.5; // periodic (should not get here)
}

const PERIODIC = new Set([8, 10, 12, 14]);
// tunables (calibrated on the test corpus)
export const TUNE = { noiseOffset: 0, tnMode: 'N' };

// ---------- run the player and record everything ----------
export function tracePT3(mod, { maxFrames = 50 * 60 * 30 } = {}) {
  const pl = new PT3Player(mod);
  pl.probe = true;
  const nchip = mod.chips.length;
  let pending = [];
  pl.trace = (ci, k, ev) => { pending.push({ ci, k, ev }); };
  const chips = mod.chips.map(() => ({ rows: [], frames: [], envShape: 0xFF, envRestart: 0 }));
  const rowIdx = new Array(nchip).fill(0);
  let stop = false;
  for (let f = 0; f < maxFrames && !stop; f++) {
    for (let ci = 0; ci < nchip; ci++) {
      const st = pl.chip[ci];
      pending = [];
      const posBefore = st.curPos;
      pl.getRegisters(ci);
      if (st.looped) { stop = true; break; }
      const r = pl.regs[ci];
      const C = chips[ci];
      if (r[13] !== 0xFF) { C.envShape = r[13]; C.envRestart = f; }
      if (st.rowStart) {
        if (st.newPosition) { rowIdx[ci] = 0; st.newPosition = false; }
        const ev = [null, null, null];
        for (const p of pending) if (p.ci === ci) ev[p.k] = p.ev;
        C.rows.push({ frame: f, pos: st.curPos, row: rowIdx[ci]++, speed: st.delay, ev });
      }
      void posBefore;
      const ch = st.ch.map((c) => ({
        en: c.enabled, j: c.pj, ton: c.pTon, slide: c.pSlide, ampRaw: c.pAmpRaw, amp: 0,
        note: c.note, vol: c.volume, envOn: c.envEnabled,
      }));
      for (let k = 0; k < 3; k++) { ch[k].amp = r[8 + k]; ch[k].period = r[2 * k] | (r[2 * k + 1] << 8); }
      C.frames.push({
        ch, mixer: r[7], noise: r[6], envPeriod: r[11] | (r[12] << 8), envSlide: st.curEnvSlide,
        envShape: C.envShape, envAge: f - C.envRestart,
      });
    }
    if (!stop) pl.tick++;
  }
  return chips;
}

// ---------- loop detection on a feature sequence ----------
// returns {start, period}: seq[i] == seq[i+period] for i >= start (within the sequence)
export function findLoop(seq, eq = (a, b) => a === b) {
  const n = seq.length;
  if (n <= 1) return { start: Math.max(0, n - 1), period: 1 };
  let best = { start: n - 1, period: 1, cost: n };
  for (let p = 1; p <= Math.min(64, n >> 1); p++) {
    // smallest start s such that the tail from s is p-periodic
    let s = n - p;
    while (s > 0 && eq(seq[s - 1], seq[s - 1 + p])) s--;
    if (n - s < 2 * p && p > 1) continue; // need at least two periods of evidence
    const cost = s + p;
    if (cost < best.cost) best = { start: s, period: p, cost };
  }
  return { start: best.start, period: best.period };
}

// ---------- main ----------
// chipSel: array of chip indices to convert (e.g. [0] or [0,1])
export function pt3ToIR(mod, { chipSel } = {}) {
  const traced = tracePT3(mod);
  const chipIdx = chipSel || mod.chips.map((_, i) => i);
  const nt = pt3NoteTable(mod.toneTable, mod.version);
  const tun = fitTuning(nt);
  const a4 = tun.a4, shift = tun.shift;
  const warnings = [];
  const ir = {
    title: mod.title, author: mod.author, a4, shift, source: 'pt3',
    channels: [], // per IR channel: {chip, k}
    grid: null,   // rows: [{frame, pos, row, speed}] of chip 0 (the timing master)
    loopPos: mod.chips[0].h.loopPosition,
    numPositions: mod.chips[0].h.numPositions,
    sounds: [], notes: [], warnings,
  };
  const master = traced[0];
  ir.grid = master.rows.map(r => ({ frame: r.frame, pos: r.pos, row: r.row, speed: r.speed }));
  ir.totalFrames = master.frames.length;
  ir.loopFrame = (master.rows.find(r => r.pos === ir.loopPos && r.row === 0) || { frame: 0 }).frame;

  const soundMap = new Map();
  const semiP = (p) => semiOfFreq(freqOfPeriod(p), a4);
  ir.semiP = semiP; ir.noteTable = nt;

  for (const ci of chipIdx) {
    const C = traced[ci];
    if (!C) continue;
    for (let k = 0; k < 3; k++) {
      const chan = { chip: ci, k, rows: [] };
      const irc = ir.channels.length;
      ir.channels.push(chan);
      // note starts on this channel
      const starts = [];
      C.rows.forEach((r, ri) => {
        const ev = r.ev[k];
        if (ev && (ev.note !== undefined || ev.off)) starts.push({ ri, frame: r.frame, ev });
      });
      for (let si = 0; si < starts.length; si++) {
        const s = starts[si];
        if (!s.ev || s.ev.note === undefined) continue;
        const end = si + 1 < starts.length ? starts[si + 1].frame : C.frames.length;
        const st = s.ev.state;
        const f0 = C.frames[s.frame];
        if (!f0) continue;
        const baseNote = s.ev.porta ? s.ev.porta.to : st.note; // porta: target note is written in the row
        // classify every frame of the instance
        const frames = [];
        let envUsedPeriodic = false;
        const tonePitch0 = semiP(nt[Math.max(0, Math.min(95, st.note))]);
        const envSlide0 = C.frames[s.frame] ? C.frames[s.frame].envSlide : 0;
        for (let f = s.frame; f < end && f < s.frame + 256; f++) {
          const F = C.frames[f];
          const c = F.ch[k];
          const toneOn = !(F.mixer & (1 << k));
          const noiseOn = !(F.mixer & (8 << k));
          const envBit = (c.amp & 16) !== 0;
          let level = 0, w = '0', rel = 0, abs = -1, buzz = false, sc = 0, ps = null, lvRaw = 0;
          if (c.en) {
            if (envBit) {
              const sh = F.envShape & 15;
              if (PERIODIC.has(sh)) {
                level = 1; buzz = true; envUsedPeriodic = true;
                const epBase = (F.envPeriod - (F.envSlide - envSlide0)) & 0xFFFF; // without the slide since note start
                if (toneOn) { w = 'S'; }
                else w = (sh === 10 || sh === 14) ? 'T' : 'S';
                if (!toneOn) {
                  abs = semiOfFreq(envFreq(epBase, sh), a4);
                  ps = semiOfFreq(envFreq(F.envPeriod, sh), a4);
                  sc = (ps - abs) * 100;
                }
              } else {
                level = envOneShot(sh, F.envPeriod, F.envAge);
              }
            } else { level = DAC[c.amp & 15]; lvRaw = DAC[c.ampRaw & 15]; }
            if (!buzz) {
              if (noiseOn && (!toneOn || TUNE.tnMode === 'N')) { w = 'N'; abs = semiOfFreq(noiseFreq(F.noise), a4) + TUNE.noiseOffset; }
              else if (toneOn) w = 'P';
              else { w = '0'; level = 0; }
            }
            if (w === 'P' || w === 'S' && abs < 0 || w === 'T' && abs < 0) {
              // pitch without the pattern slide (that one becomes a GoatTracker command)
              const pNo = (nt[Math.max(0, Math.min(95, c.j))] + c.ton) & 0xFFF;
              rel = semiP(pNo) - tonePitch0;
              ps = semiP((pNo + c.slide) & 0xFFF);
              sc = (ps - semiP(pNo)) * 100;
            }
          }
          if (envBit || !c.en) lvRaw = level;
          if (w === '0') lvRaw = 0;
          if (level < 0.004) { level = 0; }
          frames.push({ w, rel, abs, level, lvRaw, sc, ps, buzz, vol: c.vol });
        }
        if (!frames.length) continue;
        // buzzer without tone: the row note is the buzzer pitch
        let gtNote;
        const first = frames.find(x => x.level > 0) || frames[0];
        if ((first.w === 'S' || first.w === 'T') && first.abs >= 0) gtNote = Math.round(first.abs);
        else gtNote = baseNote + 12 + shift;
        gtNote = Math.max(0, Math.min(95, gtNote));
        // sound key: what the note "is" independent of pitch and volume
        const usesNoise = frames.some(x => x.w === 'N');
        const key = [ci, st.smp, st.orn, st.env ? (C.frames[s.frame].envShape & 15) : '-', s.ev.onoff ? s.ev.onoff.join('/') : '',
          s.ev.smpOfs ?? '', s.ev.ornOfs ?? '', usesNoise ? (C.frames[s.frame].noise & 31) : ''].join('|');
        let snd = soundMap.get(key);
        if (!snd) {
          snd = { id: ir.sounds.length, key, smp: st.smp, orn: st.orn, env: st.env, tmpl: null, uses: 0, notes: [], name: `S${st.smp}${st.orn ? ' O' + st.orn : ''}${st.env ? ' E' : ''}` };
          soundMap.set(key, snd); ir.sounds.push(snd);
        }
        snd.uses++;
        // template = longest instance (cap 128 frames), relative pitch rounded to semitones
        const feat = frames.map(x => ({
          w: x.w, rel: x.abs >= 0 ? null : Math.round(x.rel), abs: x.abs >= 0 ? Math.round(x.abs) : null,
          lv: x.level,
        }));
        // template: longest instance at the sound's most common volume with constant volume
        const constVol = frames.every(x => x.vol === frames[0].vol);
        snd.volCount = snd.volCount || new Map();
        snd.volCount.set(frames[0].vol, (snd.volCount.get(frames[0].vol) || 0) + 1);
        if (!s.ev.porta) {
          snd.cands = snd.cands || [];
          snd.cands.push({ feat: feat.slice(0, 128), vol: frames[0].vol, constVol });
        }
        if (!snd.cands) snd.tmplPorta = feat.slice(0, 128);
        const note = {
          irc, ri: s.ri, frame: s.frame, end, snd: snd.id, gtNote, pt3Note: st.note, frames,
          porta: s.ev.porta ? true : false, vol: st.vol, off: false,
        };
        snd.notes.push(ir.notes.length);
        ir.notes.push(note);
      }
      chan.events = starts.map(s => ({ ri: s.ri, frame: s.frame, off: !!s.ev.off, note: s.ev.note !== undefined }));
      chan.rowsOf = C.rows;
      chan.framesOf = C.frames;
    }
  }
  for (const snd of ir.sounds) {
    if (!snd.cands) continue;
    let topVol = 15, bc = -1;
    for (const [v, c] of snd.volCount) if (c > bc) { bc = c; topVol = v; }
    let best = null;
    for (const c of snd.cands) {
      const score = (c.constVol ? 1000 : 0) + (c.vol === topVol ? 500 : 0) + c.feat.length;
      if (!best || score > best.score) best = { score, c };
    }
    snd.tmpl = best.c.feat;
    delete snd.cands;
  }
  return ir;
}
