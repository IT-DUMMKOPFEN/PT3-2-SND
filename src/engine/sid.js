// MOS 6581 / 8580 SID emulation (cycle-batched, 4x oversampled output)
// Oscillators with hard sync / ring modulation, 23-bit noise LFSR, ADSR with real rate counters
// (including the ADSR delay bug), state-variable filter with model dependent cutoff curve.

export const PAL_CLOCK = 985248;
export const NTSC_CLOCK = 1022727;

const RATE = [9, 32, 63, 95, 149, 220, 267, 313, 392, 977, 1954, 3126, 3907, 11720, 19532, 31251];
const ATTACK = 0, DECAY = 1, RELEASE = 2;

function expPeriod(env) {
  if (env >= 94) return 1;
  if (env >= 55) return 2;
  if (env >= 27) return 4;
  if (env >= 15) return 8;
  if (env >= 7) return 16;
  return 30;
}

class Voice {
  constructor() { this.reset(); }
  reset() {
    this.freq = 0; this.pw = 0; this.ctrl = 0; this.ad = 0; this.sr = 0;
    this.acc = 0; this.lfsr = 0x7FFFFF; this.env = 0; this.state = RELEASE;
    this.rateCnt = 0; this.expCnt = 0; this.holdZero = true; this.msbRise = false;
  }
  ratePeriod() {
    if (this.state === ATTACK) return RATE[this.ad >> 4];
    if (this.state === DECAY) return RATE[this.ad & 15];
    return RATE[this.sr & 15];
  }
  envStep() {
    if (this.state === ATTACK) {
      this.expCnt = 0;
      this.env = (this.env + 1) & 0xFF;
      if (this.env === 0xFF) this.state = DECAY;
      return;
    }
    if (this.holdZero) return;
    if (++this.expCnt < expPeriod(this.env)) return;
    this.expCnt = 0;
    if (this.state === DECAY) {
      if (this.env !== ((this.sr >> 4) * 17)) this.env = (this.env - 1) & 0xFF;
    } else {
      this.env = (this.env - 1) & 0xFF;
    }
    if (this.env === 0) this.holdZero = true;
  }
  envAdvance(cycles) {
    let rem = cycles;
    while (rem > 0) {
      const p = this.ratePeriod();
      const toHit = this.rateCnt < p ? p - this.rateCnt : (0x8000 - this.rateCnt) + p;
      if (toHit > rem) { this.rateCnt = (this.rateCnt + rem) & 0x7FFF; return; }
      rem -= toHit;
      this.rateCnt = 0;
      this.envStep();
    }
  }
  noiseOut() {
    const r = this.lfsr;
    return (((r >> 22) & 1) << 11) | (((r >> 20) & 1) << 10) | (((r >> 16) & 1) << 9) | (((r >> 13) & 1) << 8) |
      (((r >> 11) & 1) << 7) | (((r >> 7) & 1) << 6) | (((r >> 4) & 1) << 5) | (((r >> 2) & 1) << 4);
  }
  wave(ringSrcAcc) {
    const c = this.ctrl;
    const w = c >> 4;
    if (!w) return -1; // no waveform
    let out = 0xFFF;
    if (w & 1) { // triangle
      let msb = this.acc & 0x800000;
      if (c & 4) msb ^= (ringSrcAcc & 0x800000);
      out &= ((msb ? ~this.acc : this.acc) >> 11) & 0xFFF;
    }
    if (w & 2) out &= this.acc >> 12; // saw
    if (w & 4) out &= ((c & 8) || (this.acc >> 12) >= this.pw) ? 0xFFF : 0; // pulse
    if (w & 8) out &= this.noiseOut();
    return out;
  }
}

export class SID {
  constructor({ clock = PAL_CLOCK, sampleRate = 44100, model = '6581' } = {}) {
    this.clockRate = clock;
    this.sampleRate = sampleRate;
    this.model = model;
    this.over = 4;
    this.cps = clock / (sampleRate * this.over);
    this.v = [new Voice(), new Voice(), new Voice()];
    this.reset();
  }
  reset() {
    this.v.forEach(v => v.reset());
    this.regs = new Uint8Array(32);
    this.fc = 0; this.res = 0; this.filt = 0; this.mode = 0; this.vol = 0;
    this.lp = 0; this.bp = 0; this.subLeft = Math.floor(this.cps); this.subFrac = this.cps - this.subLeft;
    this.acc = 0; this.accN = 0; this.pre = 0; this.dc = 0;
    this.outBuf = null; this.outPos = 0; this.outMax = 0;
    this.mute = [false, false, false];
    this.lastWave = [0, 0, 0];
    this.updateFilter();
  }
  setOutput(buf, pos = 0) { this.outBuf = buf; this.outPos = pos; this.outMax = buf ? buf.length : 0; }
  updateFilter() {
    const reg = this.fc;
    let f;
    if (this.model === '8580') f = 30 + reg * 5.8;
    else f = 215 + 17500 / (1 + Math.exp(-(reg - 1350) / 190));
    const fs = this.sampleRate * this.over;
    this.w0 = Math.min(1.4, 2 * Math.sin(Math.PI * Math.min(f, fs * 0.2) / fs));
    const qmax = this.model === '8580' ? 3.2 : 2.0;
    const q = 0.707 + (qmax - 0.707) * (this.res / 15);
    this.damp = 1 / q;
  }
  write(reg, val) {
    reg &= 31; val &= 0xFF;
    this.regs[reg] = val;
    if (reg < 21) {
      const v = this.v[(reg / 7) | 0], r = reg % 7;
      switch (r) {
        case 0: v.freq = (v.freq & 0xFF00) | val; break;
        case 1: v.freq = (v.freq & 0xFF) | (val << 8); break;
        case 2: v.pw = (v.pw & 0xF00) | val; break;
        case 3: v.pw = (v.pw & 0xFF) | ((val & 15) << 8); break;
        case 4: {
          const old = v.ctrl;
          v.ctrl = val;
          if ((val & 1) && !(old & 1)) { v.state = ATTACK; v.holdZero = false; }
          else if (!(val & 1) && (old & 1)) { v.state = RELEASE; }
          if (val & 8) { v.acc = 0; v.lfsr = 0x7FFFFF; }
          break;
        }
        case 5: v.ad = val; break;
        case 6: v.sr = val; break;
      }
    } else if (reg === 21) { this.fc = (this.fc & 0x7F8) | (val & 7); this.updateFilter(); }
    else if (reg === 22) { this.fc = (this.fc & 7) | (val << 3); this.updateFilter(); }
    else if (reg === 23) { this.res = val >> 4; this.filt = val & 15; this.updateFilter(); }
    else if (reg === 24) { this.mode = val >> 4; this.vol = val & 15; }
  }
  read(reg) {
    reg &= 31;
    if (reg === 25 || reg === 26) return 0xFF;
    if (reg === 27) { const w = this.v[2].wave(this.v[1].acc); return w < 0 ? 0 : (w >> 4) & 0xFF; }
    if (reg === 28) return this.v[2].env;
    return 0;
  }
  envLevels() { return [this.v[0].env, this.v[1].env, this.v[2].env]; }

  advance(n) {
    const v = this.v;
    for (let i = 0; i < 3; i++) {
      const x = v[i];
      x.msbRise = false;
      if (x.ctrl & 8) { x.acc = 0; continue; }
      const old = x.acc;
      const s = old + x.freq * n;
      x.msbRise = (old < 0x800000 && s >= 0x800000) || s >= 0x1800000;
      {
        const e = Math.floor((s - 0x80000) / 0x100000) - Math.floor((old - 0x80000) / 0x100000);
        if (e > 0) {
          let r = x.lfsr;
          const k = e > 24 ? 24 : e;
          for (let j = 0; j < k; j++) r = ((r << 1) | (((r >> 22) ^ (r >> 17)) & 1)) & 0x7FFFFF;
          x.lfsr = r;
        }
      }
      x.acc = s & 0xFFFFFF;
    }
    // hard sync: voice i synced by voice (i+2)%3
    for (let i = 0; i < 3; i++) {
      const x = v[i];
      if ((x.ctrl & 2) && v[(i + 2) % 3].msbRise) x.acc = 0;
    }
    v[0].envAdvance(n); v[1].envAdvance(n); v[2].envAdvance(n);
  }

  substepOutput() {
    const v = this.v;
    let filtIn = 0, direct = 0;
    const is6581 = this.model !== '8580';
    for (let i = 0; i < 3; i++) {
      const x = v[i];
      let w = x.wave(v[(i + 2) % 3].acc);
      if (w < 0) { // floating DAC: slowly decays to zero level
        this.lastWave[i] *= 0.9995; w = this.lastWave[i];
      } else this.lastWave[i] = w;
      let o = is6581 ? (w - 0x380) * x.env : (w - 0x800) * x.env;
      if (this.mute[i]) o = 0;
      if (this.filt & (1 << i)) filtIn += o;
      else if (!(i === 2 && (this.mode & 8))) direct += o;
    }
    let fo = 0;
    if (this.filt & 7) {
      const hp = filtIn - this.lp - this.damp * this.bp;
      this.bp += this.w0 * hp;
      this.lp += this.w0 * this.bp;
      if (this.mode & 1) fo += this.lp;
      if (this.mode & 2) fo += this.bp;
      if (this.mode & 4) fo += hp;
    } else { this.lp *= 0.999; this.bp *= 0.999; }
    const dcBias = is6581 ? 0x200 * 255 : 0;
    const out = (direct + fo + dcBias) * this.vol / 15;
    // gentle pre-decimation lowpass
    this.pre += (out - this.pre) * 0.55;
    this.acc += this.pre;
    if (++this.accN >= this.over) {
      let s = this.acc / this.accN / 3370000; // calibrated: pulse at env 255 == AY square at level 15
      this.acc = 0; this.accN = 0;
      this.dc += (s - this.dc) * 0.0008;
      s -= this.dc;
      if (this.outBuf && this.outPos < this.outMax) this.outBuf[this.outPos++] = s;
    }
  }

  // Advance the chip by n cycles. When an output buffer is set, samples are produced.
  clock(n) {
    const produce = !!this.outBuf;
    if (!produce) {
      while (n > 0) { const t = n > 64 ? 64 : n; this.advance(t); n -= t; }
      return;
    }
    while (n > 0) {
      const take = n < this.subLeft ? n : this.subLeft;
      this.advance(take);
      n -= take; this.subLeft -= take;
      if (this.subLeft <= 0) {
        if (produce) this.substepOutput();
        this.subFrac += this.cps;
        this.subLeft = Math.floor(this.subFrac);
        this.subFrac -= this.subLeft;
      }
    }
  }
}
