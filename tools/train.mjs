// Learn the global conversion parameters on a PT3 corpus.
//
//   node tools/train.mjs <folder with .pt3> [--passes 2] [--seconds 30] [--threads 2]
//
// The corpus is split into a training half and a test half (every 2nd song). For every parameter the
// candidate values are tried (coordinate descent); a value is kept when the mean similarity score
// (src/eval/compare.js: per channel loudness + mel spectrum, original PT3 vs converted SNG) on the
// training half improves. The test half is only measured, never used for decisions.
// Result: src/convert/learned-params.js and tools/training-report.json

import fs from 'fs';
import path from 'path';
import os from 'os';
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));

const SPACE = {
  tnPulse: [0, 1],
  levelGamma: [0.85, 1.0, 1.15],
  levelScale: [0.85, 1.0, 1.15],
  fitOverWeight: [0.6, 1.0, 1.6],
  retrigRise: [0, 1, 2],
  tableRetrig: [0, 1],
  retrigRatio: [1.4, 1.6, 2.2],
  maskThreshold: [0.002, 0.004, 0.008],
  maskMerge: [0.05, 0.12, 0.25],
  splitNoise: [0, 1],
  rowCost: [0.1, 0.4, 1.0],
  buzzGainScale: [0.8, 1.0, 1.25],
  noiseNoteOffset: [-5, 0, 5],
  fitDurWeight: [0, 1],
  listenFrames: [30, 50, 80],
};

async function evalSongs(files, params, seconds) {
  const { parsePT3, pt3GetTime } = await import('../src/engine/pt3.js');
  const { pt3ToSng } = await import('../src/convert/pt3tosng.js');
  const { comparePt3Sng } = await import('../src/eval/compare.js');
  const out = [];
  for (const f of files) {
    try {
      const m = parsePT3(fs.readFileSync(f));
      const len = pt3GetTime(m).frames / 50;
      const start = Math.max(0, Math.min(len * 0.3, len - seconds - 1));
      const r = pt3ToSng(m, { params: { ...params, useLearned: 0 } });
      const c = comparePt3Sng(m, r.song, { seconds: Math.min(seconds, Math.max(5, len - start - 1)), startSeconds: start });
      out.push(c.total.score);
    } catch (e) { out.push(0); }
  }
  return out;
}

if (!isMainThread) {
  const { files, params, seconds } = workerData;
  evalSongs(files, params, seconds).then(r => parentPort.postMessage(r));
} else {
  const args = process.argv.slice(2);
  const dir = args[0];
  if (!dir) { console.log('usage: node tools/train.mjs <pt3-folder> [--passes 2] [--seconds 30] [--threads 2]'); process.exit(1); }
  const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? +args[i + 1] : d; };
  const passes = opt('passes', 2), seconds = opt('seconds', 30), threads = opt('threads', Math.max(1, Math.min(4, os.cpus().length)));
  const all = fs.readdirSync(dir).filter(f => /\.pt3$/i.test(f) && !f.startsWith('._')).sort().map(f => path.join(dir, f));
  const train = all.filter((_, i) => i % 2 === 0), test = all.filter((_, i) => i % 2 === 1);
  const runPar = (files, params) => new Promise((resolve) => {
    const chunks = Array.from({ length: threads }, (_, t) => files.filter((_, i) => i % threads === t));
    let done = 0; const res = new Array(files.length);
    chunks.forEach((ch, t) => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { files: ch, params, seconds } });
      w.on('message', (r) => { r.forEach((v, i) => { res[i * threads + t] = v; }); if (++done === threads) resolve(res); });
    });
  });
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const { DEFAULT_PARAMS } = await import('../src/convert/pt3tosng.js');
  let best = {};
  for (const k of Object.keys(SPACE)) best[k] = DEFAULT_PARAMS[k];
  const log = [];
  const t0 = Date.now();
  let bestScore = mean(await runPar(train, best));
  const testBefore = mean(await runPar(test, best));
  console.log(`start: train ${bestScore.toFixed(2)}  test ${testBefore.toFixed(2)}  (${train.length}/${test.length} songs)`);
  for (let p = 0; p < passes; p++) {
    let improved = false;
    for (const [k, vals] of Object.entries(SPACE)) {
      for (const v of vals) {
        if (v === best[k]) continue;
        const cand = { ...best, [k]: v };
        const sc = mean(await runPar(train, cand));
        log.push({ pass: p, param: k, value: v, score: sc });
        const mark = sc > bestScore + 0.05 ? '  <- besser' : '';
        console.log(`pass ${p + 1} ${k}=${v}: ${sc.toFixed(2)}${mark}  [${((Date.now() - t0) / 60000).toFixed(1)} min]`);
        if (sc > bestScore + 0.05) { bestScore = sc; best = cand; improved = true; }
      }
    }
    if (!improved) break;
  }
  const testAfter = mean(await runPar(test, best));
  console.log(`result: train ${bestScore.toFixed(2)}  test ${testBefore.toFixed(2)} -> ${testAfter.toFixed(2)}`);
  const learned = {};
  for (const k of Object.keys(best)) if (best[k] !== DEFAULT_PARAMS[k]) learned[k] = best[k];
  fs.writeFileSync(path.join(here, '../src/convert/learned-params.js'),
    `// Parameters learned on a PT3 corpus with tools/train.mjs (${all.length} songs, ${new Date().toISOString().slice(0, 10)})\n` +
    `// training score ${bestScore.toFixed(2)}, test score ${testBefore.toFixed(2)} -> ${testAfter.toFixed(2)}\n` +
    `export default ${JSON.stringify(learned, null, 2)};\n`);
  fs.writeFileSync(path.join(here, 'training-report.json'), JSON.stringify({ songs: all.length, train: train.length, test: test.length, seconds,
    trainScore: bestScore, testBefore, testAfter, learned, log }, null, 2));
}
