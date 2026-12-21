// Core request handler (used by the worker, or directly on the main thread as fallback)
import { parsePT3, pt3GetTime } from './engine/pt3.js';
import { parseSNG, writeSNG } from './engine/sng.js';
import { parseSIDFile } from './engine/c64sid.js';
import { renderPT3, renderSNG, renderSIDFile, sngLengthFrames } from './engine/render.js';
import { pt3ToSng } from './convert/pt3tosng.js';
import { comparePt3Sng } from './eval/compare.js';
import { optimizeSong } from './convert/optimize.js';
import { sngToPt3, sidToPt3 } from './convert/sid2pt3.js';

function detect(name, bytes) {
  const head = String.fromCharCode(...bytes.slice(0, 4));
  if (head === 'PSID' || head === 'RSID') return 'sid';
  if (/^GTS[345]/.test(head)) return 'sng';
  const t = String.fromCharCode(...bytes.slice(0, 30));
  if (/ProTracker 3|Vortex Tracker/.test(t) || /\.pt3$/i.test(name)) return 'pt3';
  if (/\.sng$/i.test(name)) return 'sng';
  if (/\.sid$/i.test(name)) return 'sid';
  throw new Error('unknown-format');
}

function describe(kind, bytes) {
  if (kind === 'pt3') {
    const m = parsePT3(bytes);
    const t = pt3GetTime(m);
    return { kind, title: m.title, author: m.author, version: m.version, chips: m.chips.length,
      seconds: t.frames / 50, loopSeconds: t.loop / 50, positions: m.chips[0].h.numPositions, toneTable: m.toneTable, speed: m.chips[0].h.delay };
  }
  if (kind === 'sng') {
    const s = parseSNG(bytes);
    return { kind, title: s.name, author: s.author, copyright: s.copyright, subtunes: s.songs.length,
      instruments: s.instr.filter(Boolean).length, patterns: s.patterns.length, seconds: sngLengthFrames(s, 0) / 50 };
  }
  const i = parseSIDFile(bytes);
  return { kind, title: i.name, author: i.author, released: i.released, subtunes: i.songs, startSong: i.start,
    type: i.type, model: i.model, ntsc: i.ntsc, sids: 1 + (i.sid2 ? 1 : 0) + (i.sid3 ? 1 : 0), load: i.load, init: i.init, play: i.play };
}

function render(kind, bytes, o, progress) {
  if (kind === 'pt3') return renderPT3(parsePT3(bytes), { seconds: o.seconds, stereo: o.stereo, onProgress: progress });
  if (kind === 'sng') {
    const s = parseSNG(bytes);
    const sub = o.sub || 0;
    const secs = o.seconds ?? Math.min(1200, sngLengthFrames(s, sub) / 50 + 1);
    return renderSNG(s, { sub, seconds: secs, model: o.model, a4: o.a4 || 0, onProgress: progress });
  }
  const info = parseSIDFile(bytes);
  return renderSIDFile(info, { song: o.song || info.start, seconds: o.seconds || 180, model: o.model || info.model, onProgress: progress });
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
      // similarity of original PT3 and converted SNG (0..100), measured on up to 40 s of music
      const m = parsePT3(bytes);
      const song = parseSNG(opts.sng); song.a4 = opts.a4 || 0;
      const len = pt3GetTime(m).frames / 50;
      const start = Math.max(0, Math.min(len * 0.25, len - 41));
      const c = comparePt3Sng(m, song, { seconds: Math.min(40, Math.max(5, len - start - 1)), startSeconds: start, chip: opts.chip || 0, a4: opts.a4 || 0 });
      post({ id, ok: true, result: { total: c.total.score, channels: c.channels.map(x => x.score) } });
    } else if (cmd === 'convert') {
      let out;
      if (opts.target === 'sng') {
        const mod = parsePT3(bytes);
        const base = { listen: opts.listen === false ? 0 : 1 };
        let res, opt = null;
        if (opts.thorough) {
          opt = optimizeSong(mod, { chip: opts.chip || 0, gateTimer: opts.gateTimer ?? 'auto', base, onProgress: progress });
          res = opt.result;
        } else res = pt3ToSng(mod, { chip: opts.chip || 0, gateTimer: opts.gateTimer ?? 'auto', params: base });
        const stats = { ...res.stats };
        if (opt) { stats.optimized = `${opt.startScore.toFixed(1)} → ${opt.score.toFixed(1)}`; }
        out = { bytes: writeSNG(res.song), kind: 'sng', a4: res.song.a4 || 0, warnings: res.warnings, stats };
      } else if (kind === 'sng') {
        const res = sngToPt3(parseSNG(bytes), { sub: opts.sub || 0, seconds: opts.seconds || undefined, model: opts.model, voiceMap: opts.voiceMap, volumeBoost: opts.volumeBoost, filterApprox: opts.filterApprox, onProgress: progress });
        out = { bytes: res.bytes, kind: 'pt3', warnings: res.warnings, stats: { patterns: res.patterns, positions: res.positions, patLen: res.patLen, toneTable: res.toneTable, frames: res.frames, tolCents: res.tolCents } };
      } else {
        const info = parseSIDFile(bytes);
        const res = sidToPt3(info, { song: opts.song || info.start, seconds: opts.seconds || 180, model: opts.model || info.model, voiceMap: opts.voiceMap, volumeBoost: opts.volumeBoost, filterApprox: opts.filterApprox, onProgress: progress });
        out = { bytes: res.bytes, kind: 'pt3', warnings: res.warnings, stats: { patterns: res.patterns, positions: res.positions, patLen: res.patLen, toneTable: res.toneTable, frames: res.frames, tolCents: res.tolCents } };
      }
      post({ id, ok: true, result: out });
    }
  } catch (err) {
    post({ id, ok: false, error: String(err && err.message || err) });
  }
}
