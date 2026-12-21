// Core request handler (used by the worker, or directly on the main thread as fallback) – v0.3
import { parsePT3, parseMTC, pt3GetTime } from './engine/pt3.js';
import { parseSNG, writeSNG } from './engine/sng.js';
import { parseSIDFile } from './engine/c64sid.js';
import { parseAY, renderAYFile, ayFileFrames } from './engine/zxay.js';
import { renderPT3, renderSNG, renderSIDFile, sngLengthFrames } from './engine/render.js';
import { pt3ToIR } from './convert/pt3ir.js';
import { irToSng } from './convert/ir2sng.js';
import { sngToPt3, sidToPt3 } from './convert/sid2pt3.js';
import { ayFramesToVoices, detectLoop } from './convert/sidvoices.js';
import { voicesToPT3 } from './convert/voices2pt3.js';
import { comparePt3Sng } from './eval/compare.js';
import { md5 } from './util/md5.js';

const W = (de, en) => ({ de, en });
const txt = (b, n) => String.fromCharCode(...b.slice(0, n));

function detect(name, bytes) {
  const head = txt(bytes, 4);
  if (head === 'PSID' || head === 'RSID') return 'sid';
  if (/^GTS[345!]/.test(head)) return 'sng';
  if (head === 'MTC1') return 'mtc';
  if (txt(bytes, 8) === 'ZXAYEMUL') return 'ay';
  const t = txt(bytes, 30);
  if (/ProTracker 3|Vortex Tracker/.test(t) || /\.pt3$/i.test(name)) return 'pt3';
  if (/\.sng$/i.test(name)) return 'sng';
  if (/\.sid$/i.test(name)) return 'sid';
  throw new Error('unknown-format');
}

const parseModule = (kind, bytes) => (kind === 'mtc' ? parseMTC(bytes) : parsePT3(bytes));

// a PT3 module inside an .ay file (e.g. exported by Vortex Tracker): convert that one directly
function embeddedPT3(ayFile, song) {
  const s = ayFile.songs[song] || ayFile.songs[0];
  for (const bl of s.blocks) {
    const d = bl.data;
    for (let i = 0; i + 30 < d.length; i++) {
      if (d[i] !== 0x50 && d[i] !== 0x56) continue; // 'P' or 'V'
      const t = txt(d.subarray(i, i + 17), 17);
      if (t.startsWith('ProTracker 3.') || t.startsWith('Vortex Tracker II')) {
        try { const m = parsePT3(d.subarray(i)); pt3GetTime(m); return d.slice(i); } catch { /* keep searching */ }
      }
    }
  }
  return null;
}

function describe(kind, bytes) {
  if (kind === 'pt3' || kind === 'mtc') {
    const m = parseModule(kind, bytes);
    const t = pt3GetTime(m);
    return { kind, title: m.title, author: m.author, version: m.version, chips: m.chips.length,
      seconds: t.frames / 50, loopSeconds: t.loop / 50, positions: m.chips[0].h.numPositions, toneTable: m.toneTable, speed: m.chips[0].h.delay };
  }
  if (kind === 'sng') {
    const s = parseSNG(bytes);
    return { kind, title: s.name, author: s.author, copyright: s.copyright, subtunes: s.songs.length, stereo: !!s.stereo,
      instruments: s.instr.filter(Boolean).length, patterns: s.patterns.length, seconds: sngLengthFrames(s, 0) / 50 };
  }
  if (kind === 'ay') {
    const a = parseAY(bytes);
    const s = a.songs[a.first] || a.songs[0];
    return { kind, title: s.name, author: a.author, misc: a.misc, subtunes: a.songs.length, startSong: a.first + 1,
      seconds: s.length ? s.length / 50 : 0, embeddedPT3: !!embeddedPT3(a, a.first) };
  }
  const i = parseSIDFile(bytes);
  return { kind, title: i.name, author: i.author, released: i.released, subtunes: i.songs, startSong: i.start, md5: md5(bytes),
    type: i.type, model: i.model, ntsc: i.ntsc, sids: 1 + (i.sid2 ? 1 : 0) + (i.sid3 ? 1 : 0), load: i.load, init: i.init, play: i.play };
}

function render(kind, bytes, o, progress) {
  if (kind === 'pt3' || kind === 'mtc') return renderPT3(parseModule(kind, bytes), { seconds: o.seconds, stereo: o.stereo, onProgress: progress });
  if (kind === 'sng') {
    const s = parseSNG(bytes);
    const sub = o.sub || 0;
    const secs = o.seconds ?? Math.min(1200, sngLengthFrames(s, sub) / 50 + 1);
    return renderSNG(s, { sub, seconds: secs, model: o.model || '8580', a4: o.a4 || 0, onProgress: progress });
  }
  if (kind === 'ay') {
    const a = parseAY(bytes);
    return renderAYFile(a, { song: o.song ?? a.first, seconds: o.seconds, stereo: o.stereo, onProgress: progress });
  }
  const info = parseSIDFile(bytes);
  return renderSIDFile(info, { song: o.song || info.start, seconds: o.seconds || 180, model: o.model || info.model, onProgress: progress });
}

function pt3ModToSng(mod, opts) {
  const chipSel = opts.chip === undefined || opts.chip === 'all' ? undefined : [Math.min(mod.chips.length - 1, +opts.chip)];
  const ir = pt3ToIR(mod, { chipSel });
  const res = irToSng(ir, { voiceMode: opts.voiceMode || 'mono', tuning: opts.tuning || 'zx', gateTimer: opts.gateTimer ?? 2 });
  return { bytes: writeSNG(res.song), kind: 'sng', a4: res.song.a4 || 0, stereo: !!res.song.stereo, warnings: res.warnings, stats: res.stats };
}

function ayToPt3(bytes, opts, progress) {
  const a = parseAY(bytes);
  const song = opts.song ?? a.first;
  const emb = embeddedPT3(a, song);
  if (emb) return { bytes: emb, kind: 'pt3', warnings: [W('Die AY-Datei enthält ein PT3-Modul – es wurde direkt übernommen.', 'The AY file contains a PT3 module – it was taken over directly.')], stats: {} };
  const s = a.songs[song] || a.songs[0];
  const secs = opts.seconds || (s.length ? s.length / 50 : 180);
  const cap = ayFileFrames(a, { song, seconds: secs });
  progress && progress(0.5);
  const warnings = [];
  if (cap.beeper) throw new Error(opts.lang === 'en' ? 'Beeper music (1 bit) cannot be converted into tracker notes – playback only.' : 'Beeper-Musik (1 Bit) lässt sich nicht in Tracker-Noten umwandeln – nur Abspielen möglich.');
  if (cap.digital) warnings.push(W('Sample-Wiedergabe über die AY-Lautstärke erkannt: die Umwandlung ist nur grob.', 'Sample playback through the AY volume detected: the conversion is only rough.'));
  let voices = ayFramesToVoices(cap.frames);
  let loopFrame = -1;
  if (!opts.seconds && !s.length) {
    const lp = detectLoop(voices);
    if (lp) { voices = voices.map(v => v.slice(0, lp.start + lp.length)); loopFrame = lp.start; }
  }
  const res = voicesToPT3(voices, { title: s.name, author: a.author, loopFrame });
  if (!res.stats.samples) throw new Error(opts.lang === 'en' ? 'No AY notes found (digital/sample music?) – playback only.' : 'Keine AY-Noten gefunden (Digi-/Sample-Musik?) – nur Abspielen möglich.');
  return { bytes: res.bytes, kind: 'pt3', warnings: [...warnings, ...res.warnings], stats: res.stats };
}

export function handle(data, post) {
  const { id, cmd, name, bytes, kind, opts = {} } = data;
  const progress = (p) => post({ id, progress: p });
  try {
    if (cmd === 'info') {
      const k = detect(name || '', bytes);
      post({ id, ok: true, result: describe(k, bytes) });
    } else if (cmd === 'render') {
      const r = render(kind, bytes, opts, progress);
      const L = new Float32Array(r.L), R = r.R === r.L ? L : new Float32Array(r.R);
      post({ id, ok: true, result: { L, R, sampleRate: r.sampleRate } }, R === L ? [L.buffer] : [L.buffer, R.buffer]);
    } else if (cmd === 'score') {
      // similarity of original PT3 and converted SNG (0..100), measured on up to 40 s of music (mono conversions)
      const m = parseModule(opts.srcKind || 'pt3', bytes);
      const song = parseSNG(opts.sng); song.a4 = opts.a4 || 0;
      const len = pt3GetTime(m).frames / 50;
      const start = Math.max(0, Math.min(len * 0.25, len - 41));
      const c = comparePt3Sng(m, song, { seconds: Math.min(40, Math.max(5, len - start - 1)), startSeconds: start, chip: opts.chip || 0, a4: opts.a4 || 0 });
      post({ id, ok: true, result: { total: c.total.score, channels: c.channels.map(x => x.score) } });
    } else if (cmd === 'convert') {
      let out;
      if (kind === 'pt3' || kind === 'mtc') out = pt3ModToSng(parseModule(kind, bytes), opts);
      else if (kind === 'ay') {
        const p = ayToPt3(bytes, opts, progress);
        if (opts.target === 'sng') { const g = pt3ModToSng(parsePT3(p.bytes), opts); out = { ...g, warnings: [...p.warnings, ...g.warnings] }; }
        else out = p;
      } else if (kind === 'sng') {
        const res = sngToPt3(parseSNG(bytes), { sub: opts.sub || 0, model: opts.model || '8580', voiceMap: opts.voiceMap, onProgress: progress });
        out = { bytes: res.bytes, kind: 'pt3', warnings: res.warnings, stats: res.stats };
      } else {
        const info = parseSIDFile(bytes);
        const res = sidToPt3(info, { song: opts.song || info.start, seconds: opts.seconds || undefined, model: opts.model || info.model, voiceMap: opts.voiceMap, onProgress: progress });
        out = { bytes: res.bytes, kind: 'pt3', warnings: res.warnings, stats: res.stats };
      }
      post({ id, ok: true, result: out });
    }
  } catch (err) {
    post({ id, ok: false, error: String(err && err.message || err) });
  }
}
