// Self-contained tests (no third-party music files needed). Run: npm test
import { emptySong, writeSNG, parseSNG, GT } from '../src/engine/sng.js';
import { parsePT3, pt3GetTime, parseMTC, PT3Player } from '../src/engine/pt3.js';
import { renderSNG, renderPT3, sngCapture } from '../src/engine/render.js';
import { pt3ToIR, findLoop } from '../src/convert/pt3ir.js';
import { irToSng } from '../src/convert/ir2sng.js';
import { sngToPt3 } from '../src/convert/sid2pt3.js';
import { writePT3 } from '../src/convert/pt3write.js';
import { parseSonglengths, detectLoop } from '../src/convert/sidvoices.js';
import { AYMachine } from '../src/engine/zxay.js';
import { md5 } from '../src/util/md5.js';
import { handle } from '../src/core.js';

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
const song2 = parseSNG(writeSNG(song));
ok(song2.patterns.length === 2 && song2.instr.length === 3 && song2.name === 'Test', 'SNG write/read round trip');
ok(rms(renderSNG(song2, { seconds: 5 }).L) > 0.01, 'SNG playback produces audio');
const cap = sngCapture(song2, 0, {});
ok(cap.rowStarts.length === 32 && cap.loopRow === 0, `GoatTracker capture: ${cap.rowStarts.length} rows, loop row ${cap.loopRow}`);

// ---- 2. SNG -> PT3 (structured) ----
const r1 = sngToPt3(song2, {});
const pt3 = parsePT3(r1.bytes);
const T = pt3GetTime(pt3);
ok(r1.stats.rows === 32 && r1.stats.speed === 6, `SNG -> PT3: ${r1.stats.rows} rows, speed ${r1.stats.speed}, ${r1.stats.samples} samples, ${r1.stats.ornaments} ornaments`);
ok(Math.abs(T.frames - 192) <= 6, `PT3 length ${T.frames} frames (expected 192)`);
ok(r1.stats.ornaments >= 1, 'arpeggio became an ornament');
ok(rms(renderPT3(pt3, { seconds: 3 }).L) > 0.01, 'PT3 playback produces audio');

// ---- 3. PT3 -> SNG ----
const ir = pt3ToIR(pt3);
const r2 = irToSng(ir, {});
const sng3 = parseSNG(writeSNG(r2.song));
ok(sng3.patterns.length > 0 && sng3.instr.filter(Boolean).length > 0, `PT3 -> SNG (${r2.stats.instruments} instruments, ${r2.stats.patterns} patterns)`);
ok(rms(renderSNG(sng3, { seconds: 3, a4: r2.song.a4 }).L) > 0.01, 'converted SNG plays');

// ---- 4. PT3 writer: volume, glissando, speed, TurboSound ----
const rowsA = [];
for (let r = 0; r < 16; r++) rowsA.push([r === 0 ? { note: 48, smp: 1, orn: 0, vol: 15, speed: 4 } : r === 4 ? { vol: 5 } : r === 8 ? { gliss: { delay: 1, step: -3 } } : {}, r === 0 ? { note: 36, smp: 1, vol: 3 } : {}, {}]);
const track = { title: 'W', author: 'T', toneTable: 2, speed: 4, samples: [null, { loop: 0, frames: [{ amp: 15, tone: true, noise: false, ton: 0 }] }], ornaments: [{ loop: 0, offsets: [0] }],
  chips: [{ patterns: [{ len: 16, rows: rowsA }], positions: [0], loop: 0 }] };
const pw = parsePT3(writePT3(track));
const pl = new PT3Player(pw);
const fr = []; for (let i = 0; i < 64; i++) fr.push(pl.step()[0].slice());
ok(fr[0][8] === 15 && fr[0][9] === 3, `volume column: A=${fr[0][8]} B=${fr[0][9]}`);
ok(fr[17][8] === 5, `volume change on row 4: ${fr[17][8]}`);
const per = (f) => fr[f][0] | (fr[f][1] << 8);
ok(per(40) < per(33), `glissando lowers the period: ${per(33)} -> ${per(40)}`);
ok(pt3GetTime(pw).frames === 64, `speed command: ${pt3GetTime(pw).frames} frames`);
const ts = parsePT3(writePT3({ ...track, chips: [track.chips[0], track.chips[0]] }));
ok(ts.chips.length === 2, 'TurboSound (02TS) written and read');
ok(irToSng(pt3ToIR(ts), { voiceMode: 'stereo' }).song.stereo === true, 'TurboSound -> GoatTracker Stereo (6 voices)');
ok(irToSng(pt3ToIR(ts), { voiceMode: 'mono' }).song.stereo === false, 'TurboSound -> 3 voices (mixdown)');
const st = parseSNG(writeSNG(irToSng(pt3ToIR(ts), { voiceMode: 'stereo' }).song));
ok(st.stereo && st.songs[0].length === 6, 'GTS! stereo song round trip');

// ---- 5. MTC container ----
const pt3b = writePT3(track);
const chunk = (id, body) => { const b = new Uint8Array(8 + body.length + (body.length & 1)); b.set([...id].map(c => c.charCodeAt(0))); new DataView(b.buffer).setUint32(4, body.length); b.set(body, 8); return b; };
const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const name = chunk('NAME', new TextEncoder().encode('Three'));
const trk = chunk('TRCK', chunk('DATA', pt3b));
const body = cat(name, trk, trk, trk);
const mtc = parseMTC(chunk('MTC1', body));
ok(mtc.chips.length === 3 && mtc.title === 'Three', `MTC with ${mtc.chips.length} AY chips`);

// ---- 6. Z80 / AY machine: tiny program writing AY registers ----
const prog = [0x01, 0xFD, 0xFF, 0x3E, 0x08, 0xED, 0x79, 0x01, 0xFD, 0xBF, 0x3E, 0x0C, 0xED, 0x79, 0xC9]; // LD BC,FFFD; LD A,8; OUT (C),A; LD BC,BFFD; LD A,12; OUT (C),A; RET
const ayFile = { first: 0, songs: [{ name: 't', length: 0, hiReg: 0, loReg: 0, points: { stack: 0xF000, init: 0x8000, inter: 0x8000 }, blocks: [{ addr: 0x8000, data: new Uint8Array(prog) }] }] };
const m = new AYMachine(ayFile, 0);
m.frame(); const f2 = m.frame();
ok(f2.regs[8] === 12, `Z80 OUT to AY register 8: ${f2.regs[8]}`);

// ---- 7. helpers ----
ok(md5(new TextEncoder().encode('The quick brown fox jumps over the lazy dog')) === '9e107d9d372bb6826bd81d3542a419d6', 'MD5');
const sl = parseSonglengths('; /MUSICIANS/X/x.sid\n0123456789abcdef0123456789abcdef=2:03 0:45.500\n');
ok(sl.get('0123456789abcdef0123456789abcdef')[1] === 45.5, 'Songlengths.md5 parser');
ok(findLoop([1, 2, 3, 2, 3, 2, 3]).period === 2, 'loop detection (sequence)');
const vv = [[...Array(300)].map((_, i) => ({ on: true, noise: false, pitch: 60 + ((i / 25) | 0) % 4, level: 0.8, onset: i % 25 === 0 }))];
const lp = detectLoop(vv, { minLen: 50 });
ok(lp && lp.length === 100, `loop detection (voices): ${lp && lp.length}`);

// ---- 8. core handler ----
const call = (msg) => new Promise((res, rej) => handle({ id: 1, ...msg }, (x) => { if (x.progress !== undefined) return; x.ok ? res(x.result) : rej(new Error(x.error)); }));
const info = await call({ cmd: 'info', name: 'a.pt3', bytes: r1.bytes });
ok(info.kind === 'pt3', 'core: info');
const conv = await call({ cmd: 'convert', kind: 'pt3', bytes: r1.bytes, opts: { target: 'sng' } });
ok(conv.kind === 'sng' && conv.bytes.length > 100, 'core: PT3 -> SNG');
const back = await call({ cmd: 'convert', kind: 'sng', bytes: conv.bytes, opts: {} });
ok(back.kind === 'pt3', 'core: SNG -> PT3');

if (fails) { console.log(`\n${fails} test(s) failed`); process.exit(1); }
console.log('\nall tests passed');
