// PT3 -> GoatTracker 2 SNG, version 2 ("analysis by synthesis")
//
//  1. The PT3 is traced with the reference player: every row event and every note instance
//     (start frame, duration, note, sample, ornament, volume, envelope state) is recorded.
//  2. For every sound (sample + ornament + envelope class) the real AY output is re-computed frame by
//     frame for the notes that actually use it: pitch (relative or absolute per frame), waveform,
//     level. Buzzers (hardware envelope, optionally gated by the tone) are matched to the closest SID
//     waveform / pulse width / octave by comparing harmonic spectra (timbre.js).
//  3. Wavetables (with silence masks per volume), pulse programs and ADSR values are generated; the
//     ADSR is fitted against the simulated SID envelope, weighted by how long notes really last.
//  4. Instruments are allocated greedily by usage; missing combinations are reached with command 8
//     (wavetable pointer) or command 6 (sustain level). Patterns are de-duplicated (also transposed).
//  5. Tuning: GoatTracker's -G option (A-4 pitch) is computed so that the ZX tuning is matched.
//
// All tunable numbers live in PARAMS (they can be learned on a corpus, see tools/train.mjs).

import { PT3Player, pt3GetTime, PT3_VOL_33, PT3_VOL_35 } from '../engine/pt3.js';
import { AY_DAC } from '../engine/ay.js';
import { GT, emptySong } from '../engine/sng.js';
import { gtFreqTable } from '../engine/gtplay.js';
import { matchBuzz, waveGain } from './timbre.js';
import { renderAyNote, renderSidNote, noteDistance } from './soundlab.js';
import LEARNED from './learned-params.js';

export const DEFAULT_PARAMS = {
  useTuning: 1,          // compute GoatTracker -G tuning to match the ZX note table
  tnPulse: 1,            // tone+noise frames -> pulse (1) or noise (0)
  noiseNoteOffset: 0,    // semitone offset for noise pitch mapping
  levelGamma: 1.0,       // SID level = (AY linear level) ^ gamma
  levelScale: 1.0,       // overall SID level scale
  fitTailFrames: 60,     // frames considered by the ADSR fit
  fitDurWeight: 1,       // weight frames by fraction of notes still sounding
  maskThreshold: 0.004,  // AY linear level below which a frame is written as silent in the wavetable
  retrigRise: 1,         // re-trigger a held note when its volume rises by >= this many levels (0 = off)
  maxTableFrames: 96,    // longest simulated sound
  buzzGainScale: 1.0,    // loudness scale for buzzer frames
  transposeDedupe: 1,    // allow orderlist transposition to share patterns
  fitOverWeight: 1.0,    // ADSR fit: penalty for too loud (dB) relative to too quiet
  maskMerge: 0.12,       // merge silence masks that differ in less than this share of sounding time
  listen: 1,             // pick the best variant per sound by listening tests (AY vs SID render)
  listenMax: 40,         // number of sounds tested (most used first)
  tableRetrig: 1,        // restart the envelope inside the wavetable where the PT3 level rises
  retrigRatio: 1.6,      // level ratio that counts as a rise
  splitNoise: 1,         // separate tables per PT3 noise base for sounds that use SID noise
  rowCost: 0.4,         // listening tests: penalty per wavetable row (space is limited to 255)
  listenFrames: 50,      // length of a test note in frames
};

const AY_CLOCK = 1773400;
const C0 = 16.3516;
const W = (de, en) => ({ de, en });
const s8 = x => (x & 0x80) ? x - 256 : x;
const s16 = x => (x & 0x8000) ? x - 65536 : x;
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const median = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };

// ---------- PT3 sample / ornament ----------
function readSample(d, h, n) {
  const p = h.samples[n & 31];
  const loop = d[p], len = Math.max(1, d[p + 1]);
  const lines = [];
  for (let i = 0; i < len; i++) {
    const o = p + 2 + i * 4;
    lines.push({ b0: d[o] ?? 0, b1: d[o + 1] ?? 0, tone: s16((d[o + 2] ?? 0) | ((d[o + 3] ?? 0) << 8)) });
  }
  return { loop: Math.min(loop, len - 1), len, lines };
}
function readOrnament(d, h, n) {
  const p = h.ornaments[n & 15];
  const loop = d[p], len = Math.max(1, d[p + 1]);
  const vals = [];
  for (let i = 0; i < len; i++) vals.push(s8(d[p + 2 + i] ?? 0));
  return { loop: Math.min(loop, len - 1), len, vals };
}
function simulate(smp, orn, frames) {
  const out = [];
  let sp = 0, op = 0, tonAcc = 0, ampSlide = 0, noiseSlide = 0;
  for (let f = 0; f < frames; f++) {
    const ln = smp.lines[sp];
    const ton = s16((ln.tone + tonAcc) & 0xFFFF);
    if (ln.b1 & 0x40) tonAcc = ton;
    if (ln.b0 & 0x80) { if (ln.b0 & 0x40) { if (ampSlide < 15) ampSlide++; } else if (ampSlide > -15) ampSlide--; }
    const amp = clamp((ln.b1 & 15) + ampSlide, 0, 15);
    let noiseOff = 0;
    if (!(ln.b1 & 0x80)) { noiseOff = ((ln.b0 >> 1) + noiseSlide) & 0xFF; if (ln.b1 & 0x20) noiseSlide = noiseOff; }
    out.push({ amp, ton, noiseOff, orn: orn.vals[op], toneOn: !(ln.b1 & 0x10), noiseOn: !(ln.b1 & 0x80), envBit: !(ln.b0 & 1) });
    if (++sp >= smp.len) sp = smp.loop;
    if (++op >= orn.len) op = orn.loop;
  }
  return out;
}

// ---------- SID envelope simulation for ADSR fitting ----------
const RATE = [9, 32, 63, 95, 149, 220, 267, 313, 392, 977, 1954, 3126, 3907, 11720, 19532, 31251];
const ATTACK_MS = [2, 8, 16, 24, 38, 56, 68, 80, 100, 250, 500, 800, 1000, 3000, 5000, 8000];
const ENV_FRAMES = 160;
const envCache = new Map();
function sidEnvCurve(a, d) {
  const key = a * 16 + d;
  if (envCache.has(key)) return envCache.get(key);
  const out = new Float32Array(ENV_FRAMES);
  let env = 0, attack = true, rc = 0, ec = 0, peakFrame = -1;
  const expP = (e) => e >= 94 ? 1 : e >= 55 ? 2 : e >= 27 ? 4 : e >= 15 ? 8 : e >= 7 ? 16 : 30;
  for (let f = 0; f < ENV_FRAMES; f++) {
    let sum = 0, cyc = 19656;
    while (cyc > 0) {
      const n = cyc < 64 ? cyc : 64;
      rc += n;
      const p = attack ? RATE[a] : RATE[d];
      while (rc >= p) {
        rc -= p;
        if (attack) { env++; if (env >= 255) { env = 255; attack = false; if (peakFrame < 0) peakFrame = f; } }
        else if (env > 0) { if (++ec >= expP(env)) { ec = 0; env--; } }
      }
      sum += env * n; cyc -= n;
    }
    out[f] = sum / 19656 / 255;
  }
  const res = { curve: out, peakFrame: peakFrame < 0 ? ENV_FRAMES : peakFrame };
  envCache.set(key, res);
  return res;
}

// Fit AD/SR to a target level curve (0..1 per frame) with per-frame weights.
let P_OVER = 1;
function fitAdsr(target, weight, segStart) {
  const n = Math.min(target.length, ENV_FRAMES);
  let peak = 0, wsum = 0;
  for (let t = 0; t < n; t++) { if (weight[t] > 0) peak = Math.max(peak, target[t]); wsum += weight[t]; }
  if (peak <= 0.003 || wsum <= 0) return { ad: 0x00, sr: 0x00, err: 0, silent: true };
  const dB = (v) => Math.max(-60, 20 * Math.log10(Math.max(1e-6, v)));
  const tg = target.map(dB);
  let aCands = [0];
  let firstHi = 0;
  for (let f = 0; f < Math.min(n, 12); f++) if (target[f] >= peak * 0.9) { firstHi = f; break; }
  if (firstHi > 0 && target[0] < peak * 0.5) {
    let ai = 0, bd = 1e9;
    for (let i = 0; i < 16; i++) { const dd = Math.abs(Math.log(ATTACK_MS[i]) - Math.log((firstHi + 1) * 20)); if (dd < bd) { bd = dd; ai = i; } }
    aCands = [...new Set([0, Math.max(0, ai - 1), ai, Math.min(15, ai + 1)])];
  }
  let best = { err: Infinity, ad: 0, sr: 0 };
  for (const a of aCands) for (let d = 0; d < 16; d++) {
    const { curve: c, peakFrame } = sidEnvCurve(a, d);
    for (let S = 0; S < 16; S++) {
      const sl = S * 17 / 255;
      let err = 0;
      for (let t = 0; t < n; t++) {
        if (!weight[t]) continue;
        const u = segStart ? t - segStart[t] : t;
        const v = u > peakFrame ? Math.max(c[u], sl) : c[u];
        const e = dB(v) - tg[t];
        err += weight[t] * (e > 0 ? e * P_OVER : -e);
      }
      if (err < best.err) best = { err, ad: (a << 4) | d, sr: (S << 4) | 0, S };
    }
  }
  best.err /= wsum;
  return best;
}

// ---------- main ----------
export function pt3ToSng(mod, { chip = 0, gateTimer = 'auto', name, author, params } = {}) {
  const P = { ...DEFAULT_PARAMS, ...((params && params.useLearned === 0) ? {} : LEARNED), ...(params || {}) };
  P_OVER = P.fitOverWeight;
  const warnings = [];
  const chipIdx = Math.min(chip, mod.chips.length - 1);
  if (mod.chips.length > 1) warnings.push(W(`TurboSound-Modul (6 Stimmen): Chip ${chipIdx + 1} wird umgewandelt.`, `TurboSound module (6 voices): chip ${chipIdx + 1} is converted.`));
  const c = mod.chips[chipIdx];
  const d = c.data, h = c.h;
  const version = c.version ?? mod.version;
  const VOL = version <= 4 ? PT3_VOL_33 : PT3_VOL_35;
  const player = new PT3Player(mod);
  const noteTable = player.chip[chipIdx].noteTable;
  const T = pt3GetTime(mod);

  // ---- tuning ----
  const devs = [];
  for (let n = 12; n < 84; n++) { const g = 12 * Math.log2(AY_CLOCK / (16 * noteTable[n]) / C0); devs.push(g - Math.round(g)); }
  const dev = median(devs); // semitones, -0.5..0.5
  const a4 = P.useTuning ? Math.round(440 * Math.pow(2, dev / 12) * 10) / 10 : 0;
  const c0t = C0 * Math.pow(2, (P.useTuning ? dev : 0) / 12);
  const hzToNote = (hz) => 12 * Math.log2(hz / c0t);
  const periodToNote = (p) => hzToNote(AY_CLOCK / (16 * Math.max(1, p)));
  const freqTable = gtFreqTable(a4);

  // ---- trace ----
  const rows = [];
  let cur = null;
  player.trace = (ci, k, ev) => { if (ci === chipIdx && cur) cur.ev[k] = ev; };
  let frame = 0;
  for (let f = 0; f < T.frames; f++) {
    cur = { ev: [null, null, null], frame: f };
    player.step();
    const st = player.chip[chipIdx];
    if (st.rowStart) { cur.pos = st.curPos; cur.delay = st.delay; rows.push(cur); }
    frame++;
  }
  const groups = [];
  rows.forEach((r, i) => {
    r.idx = i;
    if (!groups.length || groups[groups.length - 1].pos !== r.pos) groups.push({ pos: r.pos, rows: [] });
    groups[groups.length - 1].rows.push(r);
  });

  // ---- caches ----
  const smpCache = new Map(), ornCache = new Map();
  const getSmp = (n) => { if (!smpCache.has(n)) smpCache.set(n, readSample(d, h, n)); return smpCache.get(n); };
  const getOrn = (n) => { if (!ornCache.has(n)) ornCache.set(n, readOrnament(d, h, n)); return ornCache.get(n); };
  const usesEnv = (n) => getSmp(n).lines.some(l => !(l.b0 & 1));
  // noise base only matters if the sample has frames that become SID noise
  const usesNoise = (n) => getSmp(n).lines.some(l => !(l.b1 & 0x80));

  // ---- note instances ----
  let envType;
  const inst = [];
  const open = [null, null, null];
  for (const r of rows) {
    for (let k = 0; k < 3; k++) {
      const ev = r.ev[k];
      if (!ev) continue;
      if (ev.envType !== undefined) envType = ev.envType;
      const close = () => { if (open[k]) { open[k].dur = r.frame - open[k].start; open[k] = null; } };
      if (ev.off) close();
      else if (ev.note !== undefined && !ev.porta) {
        close();
        const s = ev.state;
        const ni = { k, start: r.frame, dur: 0, note: ev.note, smp: s.smp, orn: s.orn, vol: s.vol, ev,
          envOn: s.env && usesEnv(s.smp), envType, envPeriod: s.envPeriod || 1, noiseBase: s.noiseBase };
        ev._inst = ni; inst.push(ni); open[k] = ni;
      } else if (ev.porta && open[k]) ev._inst = open[k];
    }
  }
  for (let k = 0; k < 3; k++) if (open[k]) open[k].dur = T.frames - open[k].start;

  // ---- sound keys ----
  const isRep = (s) => s === 8 || s === 10 || s === 12 || s === 14;
  for (const ni of inst) {
    let env = 'n';
    if (ni.envOn && ni.envType !== undefined) {
      if (isRep(ni.envType)) {
        const ratio = noteTable[ni.note] / Math.max(1, ni.envPeriod);
        ni.ratio = ratio;
        env = `b${ni.envType}:${Math.round(Math.log2(Math.max(0.25, ratio)) * 4) / 4}`;
      } else {
        const ms = 256 * ni.envPeriod / AY_CLOCK * 1000;
        env = `o${ni.envType}:${Math.round(Math.log2(Math.max(1, ms)) * 2)}`;
        ni.osMs = ms;
      }
    }
    ni.env = env;
    ni.K = `${ni.smp}|${ni.orn}|${env}|*`;
  }

  // ---- per sound analysis: frames, pitch mode, waveform, level ----
  const byK = new Map();
  for (const ni of inst) { if (!byK.has(ni.K)) byK.set(ni.K, []); byK.get(ni.K).push(ni); }
  const sounds = new Map();
  const analyzeSound = (K, list, cfg) => {
    const first = list[0];
    const smp = getSmp(first.smp), orn = getOrn(first.orn);
    const maxDur = Math.min(P.maxTableFrames, Math.max(...list.map(x => x.dur)) + 2);
    const F = Math.max(4, maxDur);
    const sim = simulate(smp, orn, F);
    // representative instances (by note / env period)
    const reps = new Map();
    for (const ni of list) { const rk = ni.note + ':' + ni.envPeriod; const r = reps.get(rk) || { ni, count: 0 }; r.count++; reps.set(rk, r); }
    const repList = [...reps.values()].sort((a, b) => b.count - a.count).slice(0, 8);
    const envKind = first.env[0];
    const shape = first.envType;
    // per frame: wave, level (vol independent part), and per representative pitch
    const frames = [];
    for (let f = 0; f < F; f++) {
      const s = sim[f];
      const envActive = envKind !== 'n' && s.envBit;
      let wave = 0, pw = 0x800, kind = 'silent', gain = 1, fixedLevel = null, buzz = null;
      if (envActive && envKind === 'b') {
        const toneOn = s.toneOn;
        const mb = matchBuzz(shape, first.ratio || 16, toneOn);
        buzz = mb.alts[Math.min(cfg.buzzAlt || 0, mb.alts.length - 1)] || mb;
        wave = buzz.wave; pw = buzz.pw; kind = toneOn ? 'buzzT' : 'buzz';
        fixedLevel = Math.min(1, buzz.gain * P.buzzGainScale);
      } else if (s.noiseOn && (!s.toneOn || cfg.tn === 1 || (cfg.tn === 2 && (f & 1)))) { wave = 0x81; kind = 'noise'; gain = waveGain(0x81); }
      else if (s.toneOn) { wave = 0x41; kind = 'tone'; }
      else if (envActive) { wave = 0x41; kind = 'tone'; } // one-shot envelope without tone: keep a carrier
      frames.push({ s, wave, pw, kind, gain, fixedLevel, buzz, envActive });
    }
    // pitch per frame for each representative
    const pitch = repList.map(({ ni }) => {
      const gs = [];
      for (let f = 0; f < F; f++) {
        const fr = frames[f], s = fr.s;
        let g = null;
        if (fr.kind === 'noise') {
          const np = ((ni.noiseBase + s.noiseOff) & 31) || 1;
          g = hzToNote(AY_CLOCK / (256 * np)) + P.noiseNoteOffset;
        } else if (fr.kind === 'tone' || fr.kind === 'buzzT') {
          let j = ni.note + s.orn; j = j < 0 ? 0 : j > 95 ? 95 : j;
          const per = (noteTable[j] + s.ton) & 0xFFF;
          g = periodToNote(per) + (fr.kind === 'buzzT' ? 12 * fr.buzz.octave : 0);
        } else if (fr.kind === 'buzz') {
          const steps = (shape === 10 || shape === 14) ? 32 : 16;
          g = hzToNote(AY_CLOCK / (16 * steps * Math.max(1, ni.envPeriod))) + 12 * fr.buzz.octave;
          g += s.orn; // ornament transposes the (envelope) note in VT's auto-envelope usage
        }
        gs.push(g);
      }
      // base note: median of (pitch - ornament) over tonal frames
      const cand = [];
      gs.forEach((g, f) => { if (g !== null && frames[f].kind !== 'noise') cand.push(g - (frames[f].kind === 'buzz' ? frames[f].s.orn : frames[f].s.orn)); });
      let base = cand.length ? Math.round(median(cand)) : Math.round(periodToNote(noteTable[ni.note]));
      base = clamp(base, 0, 92);
      return { gs, base, count: 0 };
    });
    repList.forEach((r, i) => { pitch[i].count = r.count; });
    // decide per frame: relative or absolute note
    const noteBytes = [];
    for (let f = 0; f < F; f++) {
      const fr = frames[f];
      if (fr.kind === 'silent') { noteBytes.push(0x80); continue; }
      const rel = [], abs = [], w = [];
      pitch.forEach(p => { if (p.gs[f] !== null) { rel.push(p.gs[f] - p.base); abs.push(p.gs[f]); w.push(p.count); } });
      const spread = (a) => Math.max(...a) - Math.min(...a);
      const wmean = (a) => a.reduce((s, v, i) => s + v * w[i], 0) / w.reduce((s, v) => s + v, 0);
      let byte;
      if (fr.kind === 'noise' || (spread(abs) <= 0.6 && spread(rel) > 0.6)) {
        const a = clamp(Math.round(wmean(abs)), 1, 95); byte = 0x80 + a;
      } else {
        const r = clamp(Math.round(spread(rel) <= 0.6 ? wmean(rel) : median(rel)), -32, 95);
        byte = r >= 0 ? r : 0x80 + r;
      }
      noteBytes.push(byte);
    }
    // base note per representative note (pattern note)
    const baseOf = new Map();
    repList.forEach((r, i) => baseOf.set(r.ni.note + ':' + r.ni.envPeriod, pitch[i].base));
    // duration weights
    const durW = new Float32Array(F);
    for (const ni of list) for (let f = 0; f < Math.min(F, ni.dur); f++) durW[f] += 1;
    for (let f = 0; f < F; f++) durW[f] = P.fitDurWeight ? durW[f] / list.length : 1;
    const hasTN = sim.some(x => x.toneOn && x.noiseOn);
    const hasBuzz = frames.some(x => x.buzz);
    return { K, list, frames, noteBytes, baseOf, durW, F, first, smp, orn, cfg, hasTN, hasBuzz, sim, repList, pitch };
  };
  for (const [K, list] of byK) sounds.set(K, analyzeSound(K, list, { tn: P.tnPulse ? 0 : 1, buzzAlt: 0 }));

  // level of a frame for a given PT3 volume
  const levelAt = (fr, vol) => {
    if (fr.kind === 'silent') return 0;
    if (fr.fixedLevel !== null) return fr.fixedLevel;
    const lin = AY_DAC[VOL[vol][fr.s.amp]];
    return Math.min(1, P.levelScale * Math.pow(lin, P.levelGamma) / fr.gain);
  };
  // one-shot envelope frames: amplitude from the envelope shape
  const osLevel = (snd, f, ni) => {
    const frames = Math.max(1, (ni.osMs || 20) / 20);
    const sh = ni.envType, x = Math.min(1, f / frames);
    if (sh <= 3 || sh === 9) return AY_DAC[Math.round(15 * (1 - x))];
    if ((sh >= 4 && sh <= 7) || sh === 15) return f < frames ? AY_DAC[Math.round(15 * x)] : 0;
    if (sh === 11) return f < frames ? AY_DAC[Math.round(15 * (1 - x))] : 1;
    if (sh === 13) return AY_DAC[Math.round(15 * x)];
    return 1;
  };

  // ADSR fit for a sound at a PT3 volume
  function fitSound(snd, vol) {
    const tgt = [], wts = [], seg = [];
    const n = Math.min(snd.F, P.fitTailFrames);
    const tk = tableKeyFor(snd, vol);
    let start = 0;
    for (let f = 0; f < n; f++) {
      if (tk.retrig[f]) start = f;
      seg.push(start);
      const fr = snd.frames[f];
      const lv = fr.envActive && snd.first.env[0] === 'o' ? osLevel(snd, f, snd.first) * (fr.kind === 'silent' ? 0 : 1) : levelAt(fr, vol);
      if (lv <= P.maskThreshold || tk.retrig[f + 1]) { tgt.push(0); wts.push(0); continue; }
      tgt.push(lv); wts.push(snd.durW[f] || 0.02);
    }
    return fitAdsr(tgt, wts, seg);
  }

  // AY register frames of one note (for listening tests)
  const ayFramesFor = (snd, ni, F) => {
    const out = [];
    for (let f = 0; f < F; f++) {
      const s = snd.sim[f];
      let j = ni.note + s.orn; j = j < 0 ? 0 : j > 95 ? 95 : j;
      const period = (noteTable[j] + s.ton) & 0xFFF;
      let amp = VOL[ni.vol][s.amp];
      if (s.envBit && ni.envOn) amp |= 0x10;
      out.push({ period, amp, tone: s.toneOn, noise: s.noiseOn, noisePeriod: (ni.noiseBase + s.noiseOff) & 31, envPeriod: ni.envPeriod, envShape: ni.envOn ? ni.envType : undefined });
    }
    return out;
  };
  // SID register frames of the same note as GoatTracker would play it
  const sidFramesFor = (snd, ni, F, fit) => {
    const base = snd.baseOf.get(ni.note + ':' + ni.envPeriod) ?? 48;
    const tk = tableKeyFor(snd, ni.vol);
    const out = [{ ctrl: 0x08, freq: 0, pw: 0x800 }];
    let freq = 0, pw = 0x800, wave = 0x41;
    for (let f = 0; f < F - 1; f++) {
      const fr = snd.frames[f];
      if (!tk.mask[f] || fr.kind === 'silent') { out.push({ ctrl: 0x01, freq, pw }); continue; }
      const nb = snd.noteBytes[f];
      const note = nb >= 0x80 ? (nb === 0x80 ? null : nb - 0x80) : (nb >= 0x60 ? base + nb - 0x80 : base + nb);
      if (note !== null) freq = freqTable[clamp(note, 0, 95)];
      wave = fr.wave; if (fr.wave === 0x41) pw = fr.pw;
      out.push({ ctrl: tk.retrig[f + 1] ? wave & 0xFE : wave | 1, freq, pw });
    }
    void fit;
    return out;
  };

  // ---- tables: wavetable variant per (sound, silence mask of volume) ----
  const tableOf = new Map(); // key -> {rowsL, rowsR, loopRow, pulse:[...]}
  const levelsOf = (snd, vol) => snd.frames.map((fr, f) => (fr.envActive && snd.first.env[0] === 'o' ? osLevel(snd, f, snd.first) : levelAt(fr, vol)));
  const rawMask = (snd, vol) => levelsOf(snd, vol).map(lv => (lv > P.maskThreshold ? 1 : 0));
  // frames where the level rises clearly: the envelope is restarted (gate off on the frame before)
  const retrigOf = (snd, vol, mask) => {
    const lv = levelsOf(snd, vol), r = mask.map(() => 0);
    if (!P.tableRetrig) return r;
    for (let f = 2; f < lv.length; f++) {
      if (mask[f] && lv[f] > lv[f - 1] * P.retrigRatio && lv[f] - lv[f - 1] > 0.04) r[f] = 1;
    }
    return r;
  };
  const tableKeyFor = (snd, vol) => {
    let mask = rawMask(snd, vol);
    // merge with the mask of the most used volume when they differ only where notes rarely last
    if (!snd.domMask) {
      const vc = new Map(); snd.list.forEach(ni => vc.set(ni.vol, (vc.get(ni.vol) || 0) + 1));
      snd.domMask = rawMask(snd, [...vc.entries()].sort((a, b) => b[1] - a[1])[0][0]);
    }
    let diff = 0, tot = 0;
    mask.forEach((m, f) => { const w = snd.durW[f] || 0; tot += w; if (m !== snd.domMask[f]) diff += w; });
    if (tot > 0 && diff / tot < P.maskMerge) mask = snd.domMask;
    const rt = retrigOf(snd, vol, mask);
    return { key: snd.K + '#' + mask.join('') + (rt.some(x => x) ? '!' + rt.join('') : ''), mask, retrig: rt };
  };
  function buildTable(snd, mask, cap, retrig) {
    const fr = snd.frames.map((x, f) => {
      if (!mask[f] || x.kind === 'silent') return { wave: 0xE1, note: 0x80, pw: null };
      return { wave: x.wave, note: snd.noteBytes[f], pw: x.wave === 0x41 ? x.pw : null };
    });
    if (retrig) for (let f = 1; f < fr.length; f++) if (retrig[f]) fr[f - 1] = { ...fr[f - 1], wave: fr[f - 1].wave === 0xE1 ? 0xE0 : fr[f - 1].wave & 0xFE };
    // carry pitch through silent frames so that the run-length coding stays compact
    const N = fr.length;
    const eq = (a, b) => a.wave === b.wave && a.note === b.note;
    let bestI = N, bestP = 0, bestCost = Infinity;
    for (let p = 1; p <= Math.min(64, N >> 1); p++) {
      let t = N - p - 1;
      while (t >= 0 && eq(fr[t], fr[t + p])) t--;
      const i = t + 1;
      if (N - i < 2 * p) continue;
      if (i + p < bestCost) { bestCost = i + p; bestI = i; bestP = p; }
    }
    let frames, loopTo;
    if (bestP === 0) { frames = fr; loopTo = -1; }
    else if (bestP === 1) { frames = fr.slice(0, bestI + 1); loopTo = -1; }
    else { frames = fr.slice(0, bestI + bestP); loopTo = bestI; }
    const rowsL = [], rowsR = [], frameRow = [];
    let i = 0;
    while (i < frames.length && rowsL.length < cap - 1) {
      const fx = frames[i];
      frameRow[i] = rowsL.length;
      rowsL.push(fx.wave); rowsR.push(fx.note);
      let j = i + 1;
      while (j < frames.length && eq(frames[j], fx) && j !== loopTo) j++;
      let run = j - i - 1, fi = i + 1;
      while (run > 0 && rowsL.length < cap - 1) {
        const dl = Math.min(16, run);
        frameRow[fi] = rowsL.length; rowsL.push(dl - 1); rowsR.push(0x80);
        run -= dl; fi += dl;
      }
      i = j;
    }
    const truncated = i < frames.length;
    const loopRow = (!truncated && loopTo >= 0 && frameRow[loopTo] !== undefined) ? frameRow[loopTo] : -1;
    // pulse program
    const pws = []; let last = null;
    fr.forEach((x, f) => { if (x.pw !== null && x.pw !== last) { pws.push({ f, pw: x.pw }); last = x.pw; } });
    return { rowsL, rowsR, loopRow, pws };
  }

  // ---- listening tests: pick the best variant per sound (tone+noise handling, buzzer waveform) ----
  const listenStats = { sounds: 0, changed: 0 };
  if (P.listen) {
    const order = [...sounds.values()].map(snd => ({ snd, w: snd.list.reduce((a, x) => a + Math.min(x.dur, 200), 0) }))
      .filter(x => x.snd.hasTN || x.snd.hasBuzz).sort((a, b) => b.w - a.w).slice(0, P.listenMax);
    for (const { snd } of order) {
      const cfgs = [];
      const tnOpts = snd.hasTN ? [0, 1, 2] : [snd.cfg.tn];
      const bzOpts = snd.hasBuzz ? [0, 1, 2] : [0];
      for (const tn of tnOpts) for (const bz of bzOpts) cfgs.push({ tn, buzzAlt: bz });
      if (cfgs.length < 2) continue;
      // representative note instance: most used
      const rep = snd.repList[0].ni;
      const F = Math.min(snd.F, P.listenFrames, Math.max(8, Math.round(median(snd.list.map(x => x.dur))) + 2));
      const ayAudio = renderAyNote(ayFramesFor(snd, rep, F));
      let best = null;
      for (const cfg of cfgs) {
        const v = analyzeSound(snd.K, snd.list, cfg);
        const fit = fitSound(v, rep.vol);
        const tkv = tableKeyFor(v, rep.vol);
        const rowsNeeded = buildTable(v, tkv.mask, 256, tkv.retrig).rowsL.length;
        const d = noteDistance(ayAudio, renderSidNote(sidFramesFor(v, rep, F, fit), fit.ad, fit.sr)) + P.rowCost * rowsNeeded;
        if (P.debugListen && snd.K.startsWith(P.debugListen)) console.log('LISTEN', snd.K, JSON.stringify(cfg), d.toFixed(2), 'adsr', fit.ad.toString(16), fit.sr.toString(16), 'F', F, 'rep', rep.note, rep.vol);
        if (!best || d < best.d - 0.01) best = { d, v, cfg };
      }
      listenStats.sounds++;
      if (best.cfg.tn !== snd.cfg.tn || best.cfg.buzzAlt !== snd.cfg.buzzAlt) listenStats.changed++;
      best.v.listenD = best.d;
      sounds.set(snd.K, best.v);
    }
  }



  // ---- split sounds by PT3 noise base where the chosen variant really produces SID noise ----
  for (const [K0, snd] of [...sounds]) {
    if (!P.splitNoise || !snd.frames.some(fr => fr.kind === 'noise') || !usesNoise(snd.first.smp)) continue;
    const parts = new Map();
    for (const ni of snd.list) { const nb = ni.noiseBase; if (!parts.has(nb)) parts.set(nb, []); parts.get(nb).push(ni); }
    if (parts.size < 2) continue;
    sounds.delete(K0);
    for (const [nb, list] of parts) {
      const K = K0.replace(/\|\*$/, '|' + nb);
      list.forEach(ni => { ni.K = K; });
      const v = analyzeSound(K, list, snd.cfg);
      sounds.set(K, v);
    }
  }
  byK.clear();
  for (const ni of inst) { if (!byK.has(ni.K)) byK.set(ni.K, []); byK.get(ni.K).push(ni); }

  // ---- instrument allocation ----
  const volKey = (ni) => ni.vol;
  const combos = new Map(); // K|vol -> count
  for (const ni of inst) { const k = ni.K + '|' + volKey(ni); combos.set(k, (combos.get(k) || 0) + 1); }
  const kCount = new Map(); for (const ni of inst) kCount.set(ni.K, (kCount.get(ni.K) || 0) + 1);
  const family = (K) => K.split('|').filter((_, i) => i === 0 || i === 2).join('|'); // sample + envelope class
  const chosen = []; const chosenSet = new Set();
  const add = (k) => { if (!chosenSet.has(k) && chosen.length < 63) { chosen.push(k); chosenSet.add(k); } };
  // 1) each family once (most used combo), 2) each sound once, 3) more volume variants by usage
  const combosSorted = [...combos.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
  const famSeen = new Set();
  for (const k of combosSorted) { const K = k.slice(0, k.lastIndexOf('|')); const fm = family(K); if (!famSeen.has(fm)) { famSeen.add(fm); add(k); } }
  const kSeen = new Set(chosen.map(k => k.slice(0, k.lastIndexOf('|'))));
  for (const k of combosSorted) { const K = k.slice(0, k.lastIndexOf('|')); if (!kSeen.has(K)) { kSeen.add(K); add(k); } }
  for (const k of combosSorted) add(k);
  if (famSeen.size > 63) warnings.push(W('Mehr als 63 verschiedene Grundklänge – seltene Klänge werden angenähert.', 'More than 63 basic sounds – rare sounds are approximated.'));

  // ---- build song: tables, instruments ----
  const song = emptySong();
  song.name = (name ?? mod.title ?? '').slice(0, 31);
  song.author = (author ?? mod.author ?? '').slice(0, 31);
  song.copyright = a4 ? `PT3 -> GT -G${a4}` : 'converted from PT3';
  song.a4 = a4;
  const lt = song.ltable, rt = song.rtable;

  // tables needed: for every chosen instrument and every (sound, vol) used by notes (cmd 8 targets)
  const needTables = new Map(); // tableKey -> {snd, mask, uses}
  const tableKeyCache = new Map();
  const tkFor = (K, vol) => {
    const ck = K + '|' + vol;
    if (!tableKeyCache.has(ck)) tableKeyCache.set(ck, tableKeyFor(sounds.get(K), vol));
    return tableKeyCache.get(ck);
  };
  for (const ni of inst) {
    const tk = tkFor(ni.K, ni.vol);
    const e = needTables.get(tk.key) || { snd: sounds.get(ni.K), mask: tk.mask, retrig: tk.retrig, uses: 0, K: ni.K };
    e.uses += Math.min(ni.dur, 200) + 10; needTables.set(tk.key, e);
  }
  // budget: the 255 wavetable rows are shared by suffix sharing; long tables are capped (water filling)
  const tkeys = [...needTables.keys()].sort((a, b) => needTables.get(b).uses - needTables.get(a).uses);
  function layout(caps, include) {
    const L = [], R = [], blocks = [], starts = new Map();
    const inc = new Set(include);
    for (const k of tkeys) {
      if (!inc.has(k)) continue;
      const e = needTables.get(k);
      const cap = typeof caps === 'number' ? caps : (caps.get(k) ?? 256);
      if (!e.builtFor || e.builtFor !== cap) { e.built = buildTable(e.snd, e.mask, cap, e.retrig); e.builtFor = cap; }
      const b = e.built;
      const n = b.rowsL.length;
      let reuse = null;
      for (let s = 0; s < n && !reuse; s++) {
        for (const E of blocks) {
          const m = n - s, es = E.n - m;
          if (es < 0) continue;
          if ((b.loopRow >= 0) !== (E.loopRow >= 0)) continue;
          if (b.loopRow >= 0 && !(b.loopRow >= s && E.loopRow === es + (b.loopRow - s))) continue;
          let ok = true;
          for (let i = 0; i < m && ok; i++) ok = E.rowsL[es + i] === b.rowsL[s + i] && E.rowsR[es + i] === b.rowsR[s + i];
          if (ok) { reuse = { s, at: E.start + es }; break; }
        }
      }
      if (reuse && reuse.s === 0) { starts.set(k, reuse.at); continue; }
      const start = L.length + 1;
      if (reuse) { L.push(...b.rowsL.slice(0, reuse.s), 0xFF); R.push(...b.rowsR.slice(0, reuse.s), reuse.at); }
      else {
        L.push(...b.rowsL, 0xFF); R.push(...b.rowsR, b.loopRow >= 0 ? start + b.loopRow : 0);
        blocks.push({ start, n, rowsL: b.rowsL, rowsR: b.rowsR, loopRow: b.loopRow });
      }
      starts.set(k, start);
    }
    return { L, R, starts };
  }
  // greedy budget by usage: frequent sounds keep their full table, rare ones get shorter or fall back
  const caps = new Map();
  let lay = layout(caps, []);
  let shortened = 0, dropped = 0;
  for (const k of tkeys) {
    const full = buildTable(needTables.get(k).snd, needTables.get(k).mask, 256, needTables.get(k).retrig).rowsL.length;
    let ok = false;
    for (const c of [256, 48, 32, 24, 16, 12, 8, 6, 4, 3]) {
      if (c !== 256 && c > full) continue;
      caps.set(k, c);
      const l2 = layout(caps, [...caps.keys()]);
      if (l2.L.length <= 255) { lay = l2; ok = true; if (c !== 256) shortened++; break; }
    }
    if (!ok) { caps.delete(k); dropped++; }
  }
  lay = layout(caps, [...caps.keys()]);
  if (P.debugTables) for (const k of tkeys) console.log('TBL', String(needTables.get(k).uses).padStart(6), caps.has(k) ? String(buildTable(needTables.get(k).snd, needTables.get(k).mask, caps.get(k)).rowsL.length).padStart(3) : ' --', k.slice(0, 60));
  if (shortened) warnings.push(W(`Wavetable-Platz (255 Zeilen): ${shortened} selten genutzte Klänge wurden gekürzt.`, `Wavetable space (255 rows): ${shortened} rarely used sounds were shortened.`));
  if (dropped) warnings.push(W(`${dropped} seltene Klangvarianten nutzen die Tabelle eines verwandten Klangs.`, `${dropped} rare sound variants use the table of a related sound.`));
  lt[GT.WTBL].push(...lay.L); rt[GT.WTBL].push(...lay.R);
  // fallback: a table of the same sound with another silence mask, else of the same sample family
  const tableStart = (key) => {
    if (lay.starts.has(key)) return lay.starts.get(key);
    const K = needTables.get(key)?.K;
    if (K) {
      for (const [k2, st] of lay.starts) if (needTables.get(k2).K === K) return st;
      const K3 = K.split('|').slice(0, 3).join('|');
      for (const [k2, st] of lay.starts) if (needTables.get(k2).K.split('|').slice(0, 3).join('|') === K3) return st;
      for (const [k2, st] of lay.starts) if (family(needTables.get(k2).K) === family(K)) return st;
    }
    return lay.starts.values().next().value || 0;
  };

  // pulse programs (shared, deduplicated)
  const pulseProgs = new Map();
  const pulseFor = (pws) => {
    const list = pws.length ? pws : [{ f: 0, pw: 0x800 }];
    const key = list.map(x => x.f + ':' + x.pw).join(',');
    if (pulseProgs.has(key)) return pulseProgs.get(key);
    const rowsL = [], rowsR = [];
    let t = 0;
    list.forEach((x, i) => {
      if (i > 0) { let wait = x.f - t - 1; while (wait > 0) { const w = Math.min(127, wait); rowsL.push(w); rowsR.push(0); wait -= w; } }
      rowsL.push(0x80 | ((x.pw >> 8) & 15)); rowsR.push(x.pw & 0xFF);
      t = x.f;
    });
    rowsL.push(0xFF); rowsR.push(0);
    if (lt[GT.PTBL].length + rowsL.length > 255) return 1;
    const start = lt[GT.PTBL].length + 1;
    lt[GT.PTBL].push(...rowsL); rt[GT.PTBL].push(...rowsR);
    pulseProgs.set(key, start);
    return start;
  };
  pulseFor([]); // default 50 % program at position 1

  // instruments
  const instrNum = new Map(); // K|vol -> number
  const instrInfo = [];
  const fitCache = new Map();
  const fitFor = (K, vol) => {
    const ck = K + '|' + vol;
    if (fitCache.has(ck)) return fitCache.get(ck);
    const r = fitSound(sounds.get(K), vol);
    fitCache.set(ck, r);
    return r;
  };
  void fitFor;
  const fitCache0 = null; void fitCache0;
  const fitForOld = (K, vol) => {
    const ck = K + '|' + vol;
    const snd = sounds.get(K);
    const tgt = [], wts = [];
    const n = Math.min(snd.F, P.fitTailFrames);
    for (let f = 0; f < n; f++) {
      const fr = snd.frames[f];
      const lv = fr.envActive && snd.first.env[0] === 'o' ? osLevel(snd, f, snd.first) * (fr.kind === 'silent' ? 0 : 1) : levelAt(fr, vol);
      // silent frames are produced by the wavetable, so they don't constrain the envelope
      if (lv <= P.maskThreshold) { tgt.push(0); wts.push(0); continue; }
      tgt.push(lv); wts.push(snd.durW[f] || 0.02);
    }
    const r = fitAdsr(tgt, wts);
    fitCache.set(ck, r);
    return r;
  };
  chosen.forEach((ck, idx) => {
    const cut = ck.lastIndexOf('|');
    const K = ck.slice(0, cut), vol = +ck.slice(cut + 1);
    const snd = sounds.get(K);
    const tk = tkFor(K, vol);
    const fit = fitFor(K, vol);
    const ne = needTables.get(tk.key);
    const pulse = ne && ne.built ? pulseFor(ne.built.pws) : 1;
    const num = idx + 1;
    instrNum.set(ck, num);
    instrInfo[num] = { K, vol, tableKey: tk.key };
    const [smpN, ornN, env] = K.split('|');
    song.instr[num] = {
      ad: fit.ad, sr: fit.sr, wave: tableStart(tk.key), pulse, filter: 0, speed: 0, vibdelay: 0,
      gatetimer: 0x41, firstwave: 0x08,
      name: `S${smpN}O${ornN}${env !== 'n' ? env.replace(':', '') : ''}V${vol.toString(16)}`.slice(0, 16),
    };
  });
  if (gateTimer !== 'auto') {
    let minDelay = 255; for (const r of rows) minDelay = Math.min(minDelay, r.delay);
    const gt = clamp(gateTimer | 0, 1, Math.max(1, clamp(minDelay, 2, 127) - 1));
    for (let i = 1; i < song.instr.length; i++) if (song.instr[i]) { song.instr[i].gatetimer = gt; song.instr[i].firstwave = 0x09; }
  }

  // how to play a note instance: instrument + optional command
  const famOf = (K) => family(K);
  const instrByK = new Map(), instrByFam = new Map();
  chosen.forEach((ck) => {
    const K = ck.slice(0, ck.lastIndexOf('|'));
    if (!instrByK.has(K)) instrByK.set(K, []);
    instrByK.get(K).push(ck);
    const fm = famOf(K);
    if (!instrByFam.has(fm)) instrByFam.set(fm, []);
    instrByFam.get(fm).push(ck);
  });
  const sustainFor = (K, vol) => fitFor(K, vol).sr;
  const playFor = (ni) => {
    const exact = ni.K + '|' + ni.vol;
    if (instrNum.has(exact)) return { num: instrNum.get(exact) };
    const sameK = instrByK.get(ni.K);
    const tk = tkFor(ni.K, ni.vol);
    if (sameK) {
      // closest volume, then fix the level with command 6 (and the table with 8 if masks differ)
      const best = sameK.map(ck => ({ ck, v: +ck.slice(ck.lastIndexOf('|') + 1) })).sort((a, b) => Math.abs(a.v - ni.vol) - Math.abs(b.v - ni.vol))[0];
      const info = instrInfo[instrNum.get(best.ck)];
      if (info.tableKey !== tk.key && tableStart(tk.key)) return { num: instrNum.get(best.ck), cmd: [8, tableStart(tk.key)], alt: [6, sustainFor(ni.K, ni.vol)] };
      return { num: instrNum.get(best.ck), cmd: [6, sustainFor(ni.K, ni.vol)] };
    }
    const fam = instrByFam.get(famOf(ni.K));
    const pool = fam || chosen;
    const best = pool.map(ck => ({ ck, v: +ck.slice(ck.lastIndexOf('|') + 1) })).sort((a, b) => Math.abs(a.v - ni.vol) - Math.abs(b.v - ni.vol))[0];
    const ts = tableStart(tk.key);
    return { num: instrNum.get(best.ck), cmd: ts ? [8, ts] : [6, sustainFor(ni.K, ni.vol)] };
  };

  // ---- speed table helper ----
  const stbl = new Map();
  const speedIndex = (hi, lo) => {
    const key = hi * 256 + lo;
    if (stbl.has(key)) return stbl.get(key);
    if (lt[GT.STBL].length >= 255) return 0;
    lt[GT.STBL].push(hi); rt[GT.STBL].push(lo);
    stbl.set(key, lt[GT.STBL].length);
    return lt[GT.STBL].length;
  };
  const glideSpeed = (gtNote, ptNote, step, delay) => {
    const Pp = noteTable[clamp(ptNote, 0, 95)];
    const f = freqTable[clamp(gtNote, 0, 95)];
    return clamp(Math.round(f * Math.abs(step) / Pp / Math.max(1, delay)), 0, 0x7FFF);
  };
  let minDelay = 255;
  for (const r of rows) minDelay = Math.min(minDelay, r.delay);
  if (minDelay < 2) warnings.push(W('Tempo 1 kommt vor – GoatTracker kann minimal Tempo 2; diese Stellen laufen langsamer.', 'Speed 1 occurs – GoatTracker supports at least tempo 2; these parts play slower.'));
  const tempoCmd = (delay) => { const dl = clamp(delay, 2, 127); return dl === 2 ? [0x0E, speedIndex(2, 2)] : [0x0F, dl]; };

  // ---- patterns ----
  const noteFor = (ni) => {
    const snd = sounds.get(ni.K);
    const b = snd.baseOf.get(ni.note + ':' + ni.envPeriod);
    if (b !== undefined) return b;
    // unseen representative: derive from the nearest known note
    const first = [...snd.baseOf.entries()][0];
    const n0 = +first[0].split(':')[0];
    return clamp(first[1] + (ni.note - n0), 0, 92);
  };
  const chState = [0, 1, 2].map(() => ({ playing: false, inst: null, gtNote: 0, ptNote: 0, vol: 15, cont: null, num: 0 }));
  let lastDelay = -1;
  const gtRowsAll = [];
  for (const g of groups) {
    const gtRows = [[], [], []];
    for (const r of g.rows) {
      const cells = [0, 1, 2].map(() => [GT.REST, 0, 0, 0]);
      let wantTempo = null;
      if (r.delay !== lastDelay) { wantTempo = r.delay; lastDelay = r.delay; }
      for (let k = 0; k < 3; k++) {
        const ev = r.ev[k], cs = chState[k], cell = cells[k];
        if (ev) {
          if (ev.off) { cell[0] = GT.KEYOFF; cs.playing = false; cs.cont = null; }
          else if (ev.note !== undefined && !ev.porta && ev._inst) {
            const ni = ev._inst;
            const pl = playFor(ni);
            const gtNote = noteFor(ni);
            cell[0] = GT.FIRSTNOTE + gtNote; cell[1] = pl.num;
            cs.cont = null;
            if (ev.gliss) {
              const sp = glideSpeed(gtNote, ni.note, ev.gliss.step, ev.gliss.delay);
              const idx = sp ? speedIndex(sp >> 8, sp & 0xFF) : 0;
              cell[2] = ev.gliss.step > 0 ? 2 : 1; cell[3] = idx;
              cs.cont = idx ? [cell[2], idx] : null;
            } else if (pl.cmd) { cell[2] = pl.cmd[0]; cell[3] = pl.cmd[1]; }
            cs.playing = true; cs.inst = ni; cs.gtNote = gtNote; cs.ptNote = ni.note; cs.vol = ni.vol; cs.num = pl.num;
          } else if (ev.porta && cs.inst) {
            const target = ev.porta.to;
            const gtNote = clamp(cs.gtNote + (target - cs.ptNote), 0, 92);
            const sp = glideSpeed(gtNote, target, ev.porta.step, ev.porta.delay);
            const idx = speedIndex(sp >> 8, sp & 0xFF);
            cell[0] = GT.FIRSTNOTE + gtNote; cell[1] = 0; cell[2] = 3; cell[3] = idx;
            cs.cont = [3, idx]; cs.gtNote = gtNote; cs.ptNote = target;
          } else {
            if (ev.gliss && cs.playing) {
              const sp = glideSpeed(cs.gtNote, cs.ptNote, ev.gliss.step, ev.gliss.delay);
              const idx = sp ? speedIndex(sp >> 8, sp & 0xFF) : 0;
              cell[2] = ev.gliss.step > 0 ? 2 : 1; cell[3] = idx;
              cs.cont = idx ? [cell[2], idx] : null;
            }
            if (ev.vol !== undefined && cs.playing && cs.inst && ev.vol !== cs.vol && !cell[2]) {
              const rise = ev.vol - cs.vol;
              if (P.retrigRise > 0 && rise >= P.retrigRise) {
                const ni = { ...cs.inst, vol: ev.vol, K: cs.inst.K };
                const pl = playFor(ni);
                cell[0] = GT.FIRSTNOTE + cs.gtNote; cell[1] = pl.num;
                if (pl.cmd) { cell[2] = pl.cmd[0]; cell[3] = pl.cmd[1]; }
              } else { cell[2] = 6; cell[3] = sustainFor(cs.inst.K, ev.vol); }
            }
            if (ev.vol !== undefined) cs.vol = ev.vol;
          }
        } else if (cs.cont && cs.playing) { cell[2] = cs.cont[0]; cell[3] = cs.cont[1]; }
      }
      if (wantTempo !== null) {
        const [cmd, data] = tempoCmd(wantTempo);
        let placed = false;
        for (const k of [0, 1, 2]) if (!cells[k][2]) { cells[k][2] = cmd; cells[k][3] = data; placed = true; break; }
        if (!placed) { cells[2][2] = cmd; cells[2][3] = data; }
      }
      for (let k = 0; k < 3; k++) gtRows[k].push(cells[k]);
    }
    gtRowsAll.push(gtRows);
  }

  // ---- pattern de-duplication (exact, then transposed) ----
  const patKey = new Map(); const tpKey = new Map();
  song.patterns = [];
  const orders = [[], [], []];
  const curTrans = [null, null, null];
  const groupStart = [];
  const exactKey = (rowsArr) => rowsArr.map(r => r.join(',')).join(';');
  const relKey = (rowsArr) => {
    const notes = rowsArr.filter(r => r[0] < GT.REST).map(r => r[0]);
    if (!notes.length) return null;
    const mn = Math.min(...notes);
    return { key: rowsArr.map(r => (r[0] < GT.REST ? 'n' + (r[0] - mn) : r[0]) + ',' + r[1] + ',' + r[2] + ',' + r[3]).join(';'), mn, mx: Math.max(...notes) };
  };
  let limitHit = false;
  for (let gi = 0; gi < gtRowsAll.length && !limitHit; gi++) {
    const gtRows = gtRowsAll[gi];
    const n = gtRows[0].length;
    const plan = [];
    for (let s = 0; s < n; s += GT.MAX_PATTROWS) {
      for (let k = 0; k < 3; k++) {
        const chunk = gtRows[k].slice(s, s + GT.MAX_PATTROWS);
        const ek = exactKey(chunk);
        if (patKey.has(ek)) { plan.push({ k, id: patKey.get(ek), trans: 0 }); continue; }
        const rk = P.transposeDedupe ? relKey(chunk) : null;
        if (rk && tpKey.has(rk.key)) {
          const e = tpKey.get(rk.key);
          const t = rk.mn - e.mn;
          if (t >= -15 && t <= 14) { plan.push({ k, id: e.id, trans: t }); continue; }
        }
        plan.push({ k, chunk, ek, rk, trans: 0 });
      }
    }
    const newCount = plan.filter(p => p.chunk).length;
    const extraOrders = [0, 1, 2].map(k => plan.filter(p => p.k === k).reduce((acc, p) => acc + 1 + (p.trans !== (curTrans[k] ?? 0) ? 1 : 0), 0));
    if (song.patterns.length + newCount > GT.MAX_PATT || Math.max(...orders.map((o, k) => o.length + extraOrders[k])) > GT.MAX_SONGLEN) {
      warnings.push(W(`GoatTracker-Limit (208 Patterns / 254 Orderlist-Einträge) erreicht – Song nach ${gi} von ${gtRowsAll.length} Positionen gekürzt.`,
        `GoatTracker limit (208 patterns / 254 orderlist entries) reached – song shortened after ${gi} of ${gtRowsAll.length} positions.`));
      limitHit = true; break;
    }
    groupStart.push(orders[0].length);
    for (const p of plan) {
      let id = p.id;
      if (p.chunk) {
        id = song.patterns.length; song.patterns.push(p.chunk);
        patKey.set(p.ek, id);
        if (p.rk && !tpKey.has(p.rk.key)) tpKey.set(p.rk.key, { id, mn: p.rk.mn });
      }
      if ((curTrans[p.k] ?? 0) !== p.trans || (curTrans[p.k] === null && p.trans !== 0)) { orders[p.k].push(GT.TRANSUP + p.trans); curTrans[p.k] = p.trans; }
      orders[p.k].push(id);
    }
  }
  // transposition must be reset at the loop target: the loop restarts with the state at its first pattern
  const loopGroup = Math.max(0, groups.findIndex(g => g.pos === h.loopPosition));
  const restartIdx = [0, 1, 2].map(k => {
    // find index in orders[k] corresponding to loopGroup: count entries before it
    return null;
  });
  song.songs = [orders.map((o, k) => {
    let restart = 0;
    // walk orders to locate start of loop group (number of pattern entries per group is equal per channel)
    let patCount = 0, gIdx = 0, entriesPerGroup = [];
    for (let gi2 = 0; gi2 < groupStart.length; gi2++) entriesPerGroup.push((gi2 + 1 < groupStart.length ? groupStart[gi2 + 1] : orders[0].length) - groupStart[gi2]);
    let targetPat = 0;
    for (let gi2 = 0; gi2 < Math.min(loopGroup, groupStart.length); gi2++) targetPat += Math.ceil(gtRowsAll[gi2][0].length / GT.MAX_PATTROWS);
    for (let i = 0; i < o.length; i++) {
      if (o[i] >= GT.TRANSDOWN && o[i] < GT.LOOPSONG) continue;
      if (patCount === targetPat) { restart = i; while (restart > 0 && o[restart - 1] >= GT.TRANSDOWN && o[restart - 1] < GT.LOOPSONG) restart--; break; }
      patCount++;
    }
    // make sure the loop target sets its transpose explicitly
    const ol = o.slice();
    if (ol.length && !(ol[restart] >= GT.TRANSDOWN && ol[restart] < GT.LOOPSONG)) {
      // find active transpose at restart
      let tr = 0;
      for (let i = 0; i < restart; i++) if (ol[i] >= GT.TRANSDOWN && ol[i] < GT.LOOPSONG) tr = ol[i] - GT.TRANSUP;
      if (tr !== 0 || ol.slice(restart).some(v => v >= GT.TRANSDOWN && v < GT.LOOPSONG)) ol.splice(restart, 0, GT.TRANSUP + tr);
    }
    if (ol.length && !(ol[0] >= GT.TRANSDOWN && ol[0] < GT.LOOPSONG) && ol.some(v => v >= GT.TRANSDOWN && v < GT.LOOPSONG)) { ol.unshift(GT.TRANSUP); restart++; }
    return [...ol.slice(0, GT.MAX_SONGLEN), GT.LOOPSONG, Math.min(restart, ol.length - 1)];
  })];
  void restartIdx; void frame;

  if (a4 && Math.abs(a4 - 440) > 1) warnings.push(W(`Stimmung: Das Original ist auf A-4 = ${a4} Hz gestimmt. In GoatTracker mit „-G${a4}" starten (gilt auch für den SID-Export); die Vorschau nutzt diese Stimmung bereits.`,
    `Tuning: the original is tuned to A-4 = ${a4} Hz. Start GoatTracker with "-G${a4}" (also used for SID export); the preview already uses this tuning.`));
  return {
    song, warnings,
    debug: P.debug ? { sounds: [...byK.entries()].map(([K, l]) => [K, l.length, l.reduce((a, x) => a + x.dur, 0)]).sort((a, b) => b[2] - a[2]), chosen } : undefined,
    stats: { listened: listenStats.sounds, listenChanged: listenStats.changed, instruments: chosen.length, sounds: byK.size, patterns: song.patterns.length, wavetable: lt[GT.WTBL].length, pulsetable: lt[GT.PTBL].length,
      speedtable: lt[GT.STBL].length, orderlist: orders[0].length, a4, notes: inst.length },
  };
}
