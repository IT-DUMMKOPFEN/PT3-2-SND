// "Listening test" for single sounds: renders one note on the AY (exactly like the PT3 player) and the
// candidate GoatTracker instrument on the SID (firstwave frame, wavetable frames, ADSR, pulse width)
// and returns a perceptual distance (loudness + mel spectrum). Used to pick the best variant per sound.

import { AY } from '../engine/ay.js';
import { SID } from '../engine/sid.js';
import { features } from '../eval/compare.js';

const SR = 22050;
const PAL_FRAME = 19656;

export function renderAyNote(frames) {
  // frames: [{period, amp(0..15 or 16=env), tone, noise, noisePeriod, envPeriod, envShape(first frame)}]
  const ay = new AY(1773400, SR, 'mono');
  const spf = SR / 50, n = Math.ceil(frames.length * spf) + 1024;
  const L = new Float32Array(n), R = new Float32Array(n);
  let pos = 0, acc = 0;
  frames.forEach((f, i) => {
    ay.setReg(0, f.period & 0xFF); ay.setReg(1, (f.period >> 8) & 15);
    ay.setReg(6, f.noisePeriod & 31);
    ay.setReg(7, 0x36 | (f.tone ? 0 : 1) | (f.noise ? 0 : 8));
    ay.setReg(8, f.amp);
    ay.setReg(11, f.envPeriod & 0xFF); ay.setReg(12, (f.envPeriod >> 8) & 0xFF);
    if (i === 0 && f.envShape !== undefined) ay.setReg(13, f.envShape);
    acc += spf; const k = Math.floor(acc); acc -= k;
    ay.render(L, R, pos, k); pos += k;
  });
  return L.subarray(0, pos);
}

export function renderSidNote(frames, ad, sr, model = '6581') {
  // frames: [{ctrl, freq, pw}] – frame 0 is the GoatTracker "firstwave" frame
  const sid = new SID({ sampleRate: SR, model });
  const n = Math.ceil(frames.length * PAL_FRAME * SR / 985248) + 1024;
  const out = new Float32Array(n);
  sid.setOutput(out, 0);
  sid.write(24, 15); sid.write(5, ad); sid.write(6, sr);
  for (const f of frames) {
    sid.write(0, f.freq & 0xFF); sid.write(1, f.freq >> 8);
    sid.write(2, f.pw & 0xFF); sid.write(3, (f.pw >> 8) & 15);
    sid.write(4, f.ctrl);
    sid.clock(PAL_FRAME);
  }
  return out.subarray(0, sid.outPos);
}

export function noteDistance(ayAudio, sidAudio, lag = 1) {
  const A = features(ayAudio), B = features(sidAudio);
  let loud = 0, spec = 0, cnt = 0;
  for (let i = 0; i < A.loud.length && i + lag < B.loud.length; i++) {
    const la = A.loud[i], lb = B.loud[i + lag];
    if (la < -55 && lb < -55) continue;
    cnt++;
    loud += Math.min(30, Math.abs(Math.max(la, -60) - Math.max(lb, -60)));
    const sa = A.spec[i], sb = B.spec[i + lag];
    const ma = Math.max(...sa), mb = Math.max(...sb);
    let d = 0;
    for (let k = 0; k < sa.length; k++) d += Math.abs(Math.max(sa[k] - ma, -40) - Math.max(sb[k] - mb, -40));
    spec += d / sa.length;
  }
  if (!cnt) return 0;
  return 2.2 * loud / cnt + 3.0 * spec / cnt;
}
