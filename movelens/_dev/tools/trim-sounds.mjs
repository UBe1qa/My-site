// Trim and level generated sound takes (48 kHz 16-bit WAV, one second each, mostly silence) for the app:
// cut the silence before and after, bring every kind to its target loudness, add short fades.
// usage: node tools/trim-sounds.mjs <dir with kind-N.wav> <out dir>   (writes m1/, m2/, m3/: one take of every kind each)
// The files in public/sounds/studio/ are the takes the owner picked by ear: move 1, capture 2, castle 1, check 3,
// gameover 3, correct 1, wrong 3.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [src, out] = process.argv.slice(2);
const target = { move: -17, capture: -15, castle: -17, check: -15.5, gameover: -16, correct: -17, wrong: -18 };

function read(path) {
  const b = readFileSync(path);
  let p = 12, fmt, data;
  while (p < b.length) {
    const id = b.toString('ascii', p, p + 4), n = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(p + 10), sr: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === 'data') data = b.subarray(p + 8, p + 8 + n);
    p += 8 + n + (n & 1);
  }
  if (!fmt || !data || fmt.bits !== 16) throw Error('unexpected wav: ' + path);
  const n = Math.floor(data.length / 2 / fmt.ch), x = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < fmt.ch; c++) s += data.readInt16LE((i * fmt.ch + c) * 2) / 32768; x[i] = s / fmt.ch; }
  return { sr: fmt.sr, x };
}
function wav16(x, sr) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  return b;
}
function finish(x, sr, kind) {
  // 5 ms envelope; the generated files sit on a noise floor, so cut by level relative to the loudest hit.
  const w = Math.round(sr * 0.005), env = [];
  for (let i = 0; i + w <= x.length; i += w) { let s = 0; for (let k = i; k < i + w; k++) s += x[k] * x[k]; env.push(Math.sqrt(s / w)); }
  const top = Math.max(...env);
  let a = env.findIndex((v) => v > top * 0.03); a = Math.max(0, a * w - Math.round(sr * 0.003));
  let e = env.length - 1; while (e > 0 && env[e] < top * 0.012) e--;   // -38 dB under the loudest 5 ms
  const end = Math.min(x.length, (e + 1) * w + Math.round(sr * 0.03));
  x = Array.from(x.slice(a, end));
  let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
  const ww = Math.round(sr * 0.04); let best = 0, acc = 0;
  for (let i = 0; i < x.length; i++) { acc += x[i] * x[i]; if (i >= ww) acc -= x[i - ww] * x[i - ww]; best = Math.max(best, acc / ww); }
  let gain = 10 ** (target[kind] / 20) / Math.sqrt(best);
  gain = Math.min(gain, 10 ** (-1 / 20) / peak);
  const fin = Math.round(sr * 0.001), fout = Math.round(sr * 0.025);
  return x.map((v, i) => v * gain * Math.min(1, (i + 1) / fin, (x.length - 1 - i) / fout));
}
for (const f of readdirSync(src).filter((f) => /^[a-z]+-[123]\.wav$/.test(f)).sort()) {
  const [, kind, n] = f.match(/^([a-z]+)-([123])\.wav$/);
  const { sr, x } = read(join(src, f));
  const y = finish(x, sr, kind);
  mkdirSync(join(out, 'm' + n), { recursive: true });
  writeFileSync(join(out, 'm' + n, kind + '.wav'), wav16(y, sr));
  console.log(f, '->', `m${n}/${kind}.wav`, (y.length / sr).toFixed(3) + 's');
}
