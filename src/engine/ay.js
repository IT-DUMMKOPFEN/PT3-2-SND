// AY-3-8910 / AY-3-8912 sound chip emulator (ZX Spectrum 128 style)
// Ticks at clock/8, 17-bit noise LFSR, 16-step envelope, measured AY DAC levels.

export const AY_DAC = [0.0, 0.00999465934234, 0.0144502937362, 0.0210574502174, 0.0307011520562,
  0.0455481803616, 0.0644998855573, 0.107362478065, 0.126588845655, 0.20498970016,
  0.292210269322, 0.372838941024, 0.492530708782, 0.635324635691, 0.805584802014, 1.0];

export class AY {
  constructor(clock = 1773400, sampleRate = 44100, stereo = 'ABC') {
    this.clock = clock;
    this.sampleRate = sampleRate;
    this.step = clock / 8 / sampleRate;
    this.setStereo(stereo);
    this.reset();
  }
  setStereo(mode) {
    // [left, right] gain per channel A,B,C
    if (mode === 'mono') this.pan = [[0.5, 0.5], [0.5, 0.5], [0.5, 0.5]];
    else if (mode === 'ACB') this.pan = [[0.8, 0.2], [0.2, 0.8], [0.5, 0.5]];
    else this.pan = [[0.8, 0.2], [0.5, 0.5], [0.2, 0.8]];
  }
  reset() {
    this.regs = new Uint8Array(16);
    this.toneCnt = [0, 0, 0];
    this.toneOut = [0, 0, 0];
    this.noiseCnt = 0;
    this.lfsr = 1;
    this.noiseOut = 0;
    this.envCnt = 0;
    this.envPos = 0;
    this.envMask = 0;
    this.envHold = false;
    this.envZero = false;
    this.envLevel = 0;
    this.frac = 0;
    this.dcL = 0; this.dcR = 0;
    this.mute = [false, false, false];
  }
  envReset() {
    const s = this.regs[13] & 15;
    this.envPos = 0;
    this.envMask = (s & 4) ? 0 : 15;
    this.envHold = false;
    this.envZero = false;
    this.envCnt = 0;
    this.envLevel = this.envPos ^ this.envMask;
  }
  setReg(r, v) {
    r &= 15;
    const mask = [0xFF, 0x0F, 0xFF, 0x0F, 0xFF, 0x0F, 0x1F, 0xFF, 0x1F, 0x1F, 0x1F, 0xFF, 0xFF, 0x0F, 0xFF, 0xFF];
    this.regs[r] = v & mask[r];
    if (r === 13) this.envReset();
  }
  envStep() {
    if (this.envHold) return;
    this.envPos++;
    const s = this.regs[13] & 15;
    if (this.envPos > 15) {
      if (!(s & 8)) { this.envHold = true; this.envZero = true; this.envLevel = 0; return; }
      if (s & 1) {
        if (s & 2) this.envMask ^= 15;
        this.envHold = true; this.envPos = 15;
      } else {
        this.envPos = 0;
        if (s & 2) this.envMask ^= 15;
      }
    }
    this.envLevel = this.envPos ^ this.envMask;
  }
  // Render count stereo samples into L/R Float32Arrays starting at offset.
  render(L, R, offset, count) {
    const rg = this.regs;
    const tp = [(rg[0] | (rg[1] << 8)) || 1, (rg[2] | (rg[3] << 8)) || 1, (rg[4] | (rg[5] << 8)) || 1];
    const np = (rg[6] & 31) || 1;
    const ep = (rg[11] | (rg[12] << 8)) || 1;
    const mix = rg[7];
    const vol = [rg[8], rg[9], rg[10]];
    const pan = this.pan;
    for (let i = 0; i < count; i++) {
      this.frac += this.step;
      let n = this.frac | 0;
      this.frac -= n;
      let sa = 0, sb = 0, sc = 0;
      const nn = n;
      while (n-- > 0) {
        for (let c = 0; c < 3; c++) {
          if (++this.toneCnt[c] >= tp[c]) { this.toneCnt[c] = 0; this.toneOut[c] ^= 1; }
        }
        if (++this.noiseCnt >= np * 2) {
          this.noiseCnt = 0;
          const bit = ((this.lfsr ^ (this.lfsr >> 3)) & 1);
          this.lfsr = (this.lfsr >> 1) | (bit << 16);
          this.noiseOut = this.lfsr & 1;
        }
        if (++this.envCnt >= ep * 2) { this.envCnt = 0; this.envStep(); }
        const env = this.envLevel;
        for (let c = 0; c < 3; c++) {
          const on = (this.toneOut[c] | ((mix >> c) & 1)) & (this.noiseOut | ((mix >> (c + 3)) & 1));
          if (on) {
            const lv = (vol[c] & 0x10) ? env : (vol[c] & 15);
            const a = AY_DAC[lv];
            if (c === 0) sa += a; else if (c === 1) sb += a; else sc += a;
          }
        }
      }
      if (nn > 0) { sa /= nn; sb /= nn; sc /= nn; }
      if (this.mute[0]) sa = 0; if (this.mute[1]) sb = 0; if (this.mute[2]) sc = 0;
      let l = sa * pan[0][0] + sb * pan[1][0] + sc * pan[2][0];
      let r = sa * pan[0][1] + sb * pan[1][1] + sc * pan[2][1];
      // DC removal
      this.dcL += (l - this.dcL) * 0.0015; this.dcR += (r - this.dcR) * 0.0015;
      L[offset + i] = (l - this.dcL) * 0.62;
      R[offset + i] = (r - this.dcR) * 0.62;
    }
  }
}
