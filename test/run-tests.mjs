// Self-contained tests (no third-party music files needed). Run: npm test
import fs from 'fs';
import { emptySong, writeSNG, parseSNG, GT } from '../src/engine/sng.js';
import { parsePT3, pt3GetTime } from '../src/engine/pt3.js';
import { parseSIDFile } from '../src/engine/c64sid.js';
import { renderSNG, renderPT3, renderSIDFile, pt3Frames, sidFileFrames } from '../src/engine/render.js';
import { sngToPt3, sidToPt3 } from '../src/convert/sid2pt3.js';
import { pt3ToSng } from '../src/convert/pt3tosng.js';
import { encodePT3 } from '../src/convert/frames2pt3.js';
import { ayRegsToFrames } from '../src/convert/sid2ay.js';

let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? '✔' : '✘'} ${msg}`); if (!cond) fails++; };
const rms = (x) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / Math.max(1, x.length)); };

// ---- 1. synthetic GoatTracker song ----
function makeSong() {
  const s = emptySong();
  s.name = 'Test'; s.author = 'PT3SNG';
  s.ltable[GT.WTBL] = [0x41, 0x41, 0x41, 0xFF, 0x81, 0x41, 0xFF];
  s.rtable[GT.WTBL] = [0x00, 0x04, 0x07, 0x01, 0xC0, 0x00, 0x00];
  s.ltable[GT.PTBL] = [0x88, 0xFF]; s.rtable[GT.PTBL] = [0x00, 0x00];
  s.instr = [null,
    { ad: 0x09, sr: 0xA4, wave: 1, pulse: 1, filter: 0, speed: 0, vibdelay: 0, gatetimer: 2, firstwave: 9, name: 'chord' },
    { ad: 0x05, sr: 0x00, wave: 5, pulse: 1, filter: 0, speed: 0, vibdelay: 0, gatetimer: 2, firstwave: 9, name: 'drum' }];
  const notes = [0, 4, 7, 12, 7, 4, 0, -5];
  const p0 = [], p1 = [];
  for (let r = 0; r < 32; r++) {
    p0.push(r % 4 === 0 ? [GT.FIRSTNOTE + 36 + notes[(r / 4) | 0], 1, r === 0 ? 0x0F : 0, r === 0 ? 6 : 0] : [GT.REST, 0, 0, 0]);
    p1.push(r % 8 === 0 ? [GT.FIRSTNOTE + 30, 2, 0, 0] : [GT.REST, 0, 0, 0]);
  }
  s.patterns = [p0, p1];
  s.songs = [[[0, GT.LOOPSONG, 0], [1, GT.LOOPSONG, 0], [1, GT.LOOPSONG, 0]]];
  return s;
}
const song = makeSong();
const sngBytes = writeSNG(song);
const song2 = parseSNG(sngBytes);
ok(song2.patterns.length === 2 && song2.instr.length === 3 && song2.name === 'Test', 'SNG write/read round trip');
const sAudio = renderSNG(song2, { seconds: 5 });
ok(rms(sAudio.L) > 0.01, `SNG playback produces audio (rms ${rms(sAudio.L).toFixed(3)})`);

// ---- 2. SNG -> PT3 ----
const r1 = sngToPt3(song2, { seconds: 8 });
ok(r1.bytes && r1.bytes.length > 300, `SNG -> PT3 (${r1.bytes.length} bytes, ${r1.patterns} patterns)`);
const pt3 = parsePT3(r1.bytes);
const T = pt3GetTime(pt3);
ok(Math.abs(T.frames - 400) <= 64, `PT3 length ${T.frames} frames (expected ~400)`);
const pAudio = renderPT3(pt3, { seconds: 5 });
ok(rms(pAudio.L) > 0.01, `PT3 playback produces audio (rms ${rms(pAudio.L).toFixed(3)})`);

// ---- 3. PT3 -> SNG ----
const r2 = pt3ToSng(pt3);
const sng3 = parseSNG(writeSNG(r2.song));
ok(sng3.patterns.length > 0 && sng3.instr.filter(Boolean).length > 0, `PT3 -> SNG (${r2.stats.instruments} instruments, ${r2.stats.patterns} patterns)`);
ok(rms(renderSNG(sng3, { seconds: 5 }).L) > 0.01, 'converted SNG plays');

// ---- 4. encoder exactness on synthetic AY frames ----
const frames = [];
let per = 400;
for (let i = 0; i < 1500; i++) {
  per = Math.max(30, Math.min(3000, per + Math.round(Math.sin(i / 7) * 6)));
  const jump = (i % 40) === 0 ? 1.5 : 1;
  frames.push({ noise: 5, ch: [
    { period: Math.round(per * jump), vol: 8 + (i % 8), tone: true, noise: false },
    { period: 200 + (i % 12) * 30, vol: i % 50 < 30 ? 12 : 0, tone: true, noise: false },
    { period: 100, vol: i % 25 < 4 ? 15 - (i % 25) : 0, tone: false, noise: true },
  ] });
}
const enc = encodePT3(frames, { title: 'synthetic' });
const got = ayRegsToFrames(pt3Frames(parsePT3(enc.bytes), frames.length).map(x => x[0]));
let n = 0, volOk = 0, pitchOk = 0, pitchN = 0;
for (let i = 0; i < frames.length; i++) for (let k = 0; k < 3; k++) {
  const a = frames[i].ch[k], b = got[i].ch[k];
  if (!a.vol) continue; n++;
  if (a.vol === b.vol) volOk++;
  if (a.tone) { pitchN++; if (Math.abs(1200 * Math.log2(a.period / b.period)) <= 25) pitchOk++; }
}
ok(volOk === n, `encoder: volume exact in ${volOk}/${n} frames`);
ok(pitchOk / pitchN > 0.97, `encoder: pitch within 25 cents in ${(pitchOk / pitchN * 100).toFixed(1)}% of frames`);

// ---- 5. 6502 + C64 + PSID: hand-assembled mini tune ----
function makePsid() {
  // init ($1000): set volume, AD/SR, pulse, gate on with pulse wave; play ($1020): freq hi += 1
  const code = new Uint8Array(0x40);
  code.set([0xA9, 0x0F, 0x8D, 0x18, 0xD4, 0xA9, 0x09, 0x8D, 0x05, 0xD4, 0xA9, 0xF0, 0x8D, 0x06, 0xD4,
    0xA9, 0x08, 0x8D, 0x03, 0xD4, 0xA9, 0x41, 0x8D, 0x04, 0xD4, 0x60], 0);
  code.set([0xEE, 0x01, 0xD4 - 0x00, 0x60], 0x20); // INC $D401 (SID regs are write only -> use RAM copy below)
  // use RAM counter: INC $20 ; LDA $20 ; STA $D401 ; RTS
  code.set([0xE6, 0x20, 0xA5, 0x20, 0x8D, 0x01, 0xD4, 0x60], 0x20);
  const h = new Uint8Array(0x7C);
  h.set([0x50, 0x53, 0x49, 0x44, 0x00, 0x02, 0x00, 0x7C, 0x10, 0x00, 0x10, 0x00, 0x10, 0x20, 0x00, 0x01, 0x00, 0x01], 0);
  'Test tune'.split('').forEach((c, i) => { h[0x16 + i] = c.charCodeAt(0); });
  const out = new Uint8Array(h.length + code.length); out.set(h); out.set(code, h.length);
  return out;
}
const info = parseSIDFile(makePsid());
ok(info.init === 0x1000 && info.play === 0x1020 && info.name === 'Test tune', 'PSID header parsed');
const sf = sidFileFrames(info, { seconds: 1 });
const f10 = sf.frames[10];
ok(f10.regs[4] === 0x41 && f10.regs[1] > 0 && f10.env[0] > 100, `C64/6502: init + play executed (freq hi ${f10.regs[1]}, env ${f10.env[0]})`);
ok(rms(renderSIDFile(info, { seconds: 2 }).L) > 0.01, 'SID playback produces audio');
const r3 = sidToPt3(info, { seconds: 3 });
ok(r3.bytes && parsePT3(r3.bytes).chips.length === 1, `SID -> PT3 (${r3.bytes.length} bytes)`);

// ---- 6. optional: real files placed in test/ ----
for (const f of fs.existsSync('test') ? fs.readdirSync('test') : []) {
  const p = `test/${f}`;
  try {
    if (/\.pt3$/i.test(f)) { const m = parsePT3(fs.readFileSync(p)); const r = pt3ToSng(m); ok(writeSNG(r.song).length > 100, `${f}: PT3 -> SNG (${r.stats.instruments} instr.)`); }
    if (/\.sng$/i.test(f)) { const r = sngToPt3(parseSNG(fs.readFileSync(p)), { seconds: 30 }); ok(r.bytes.length > 100, `${f}: SNG -> PT3 (${r.bytes.length} bytes)`); }
  } catch (e) { ok(false, `${f}: ${e.message}`); }
}

console.log(fails ? `\n${fails} test(s) failed` : '\nall tests passed');
process.exit(fails ? 1 : 0);
