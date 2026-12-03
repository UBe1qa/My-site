// Renders the recorded chess sound sets in public/sounds/ from a Lumina SFX checkout
// (https://github.com/LuminaBench/lumina-sfx, an offline sound studio; needs Node 22.12+).
//   git clone --depth 1 https://github.com/LuminaBench/lumina-sfx /path/to/lumina-sfx
//   node --experimental-strip-types tools/render-sounds.mjs /path/to/lumina-sfx public/sounds
// Each set maps the seven chess sounds to catalog recipes (layered where one contact is not enough),
// renders three seeded takes for move and capture, trims the tail and brings every sound to a set loudness.
// Licence: the rendered sounds may ship inside an app; they may not be redistributed as a sound pack.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [lumina, out] = process.argv.slice(2);
const imp = (p) => import(pathToFileURL(join(lumina, p)).href);
const { loadDesign } = await imp('scripts/remix-design.mjs');
const { DEFAULT_SEED, renderChannels, SAMPLE_RATE } = await imp('engine/render.ts');
const { checkRecipe } = await imp('qa/check-recipe.mjs');

const L = (id, o = {}) => ({ id, ...o });
const two = (id, o = {}) => [L(id, o), L(id, { ...o, gain: 0.9, offsetSec: o.gap ?? 0.135, macros: { ...(o.macros ?? {}), pitchShift: 2 } })].map(({ gap, ...l }) => l);
const woodLayers = {
  move: [L('map-table-marker-plant')],
  capture: [L('map-table-marker-plant', { macros: { punch: 0.6, size: 0.62 } }), L('map-table-grid-snap', { gain: 0.5, offsetSec: 0.03 })],
  castle: two('map-table-marker-plant'),
  check: [L('map-table-marker-plant', { macros: { punch: 0.4 } }), L('critical-hit-hard-ceramic-doublet', { gain: 0.55, offsetSec: 0.02 })],
  gameover: [L('map-table-board-fold'), L('map-table-route-plotted', { offsetSec: 0.21 })],
  correct: [L('map-table-route-plotted')],
  wrong: [L('map-table-boundary-bump')],
};
export const sets = {
  wood: { label: '따뜻한 나무', layers: woodLayers },
  heavy: { label: '묵직한 나무', layers: woodLayers, macros: { pitchShift: -4, size: 0.8 } },
  bench: { label: '단단한 나무', layers: {
    move: [L('crafting-bench-part-seat')],
    capture: [L('crafting-bench-part-seat', { macros: { punch: 0.6, size: 0.62 } }), L('crafting-bench-jig-step', { gain: 0.35, offsetSec: 0.04 })],
    castle: two('crafting-bench-part-seat'),
    check: [L('crafting-bench-part-seat', { macros: { punch: 0.4 } }), L('parry-confirmed-by-a-sharp-stop', { gain: 0.5, offsetSec: 0.02 })],
    gameover: [L('crafting-bench-tools-away'), L('crafting-bench-assembly-done', { offsetSec: 0.21 })],
    correct: [L('crafting-bench-assembly-done')],
    wrong: [L('crafting-bench-wrong-fitting')],
  } },
  click: { label: '또렷한 클릭', layers: {
    move: [L('menu-item-snaps-into-a-slot')],
    capture: [L('settings-apply-overcentre-latch')],
    castle: two('menu-item-snaps-into-a-slot', { gap: 0.12 }),
    check: [L('critical-hit-hard-ceramic-doublet')],
    gameover: [L('journal-objective-stamped-complete')],
    correct: [L('menu-confirm-pluck')],
    wrong: [L('menu-blocked-double-tap')],
  } },
};
// Loudest 40 ms window, in dBFS, that each kind is brought to (peak kept under -1 dBFS).
const target = { move: -17, capture: -15, castle: -17, check: -15.5, gameover: -16, correct: -17, wrong: -18 };
const takes = { move: 3, capture: 3 };

function wav16(x, sr) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  return b;
}
function finish(x, sr, kind) {
  let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
  let end = x.length; while (end > 1 && Math.abs(x[end - 1]) < peak * 0.001) end--;
  end = Math.min(x.length, end + Math.round(sr * 0.004));
  x = x.slice(0, end);
  const w = Math.round(sr * 0.04); let best = 0, acc = 0;
  for (let i = 0; i < x.length; i++) { acc += x[i] * x[i]; if (i >= w) acc -= x[i - w] * x[i - w]; best = Math.max(best, acc / w); }
  let gain = 10 ** (target[kind] / 20) / Math.sqrt(best);
  gain = Math.min(gain, 10 ** (-1 / 20) / peak);
  const fade = Math.round(sr * 0.003);
  return x.map((v, i) => v * gain * Math.min(1, (x.length - 1 - i) / fade));
}
const manifest = {}, credits = new Map();
for (const set of Object.keys(sets)) rmSync(join(out, set), { recursive: true, force: true });
for (const [set, def] of Object.entries(sets)) {
  mkdirSync(join(out, set), { recursive: true });
  manifest[set] = { label: def.label, sounds: {} };
  for (const [kind, layers] of Object.entries(def.layers)) {
    const spec = { id: `chess-${set}-${kind}`, layers, ...(def.macros ? { macros: def.macros } : {}) };
    const { recipe } = await loadDesign(spec, lumina);
    const qa = await checkRecipe(recipe, { bothLevels: true });
    if (!qa.pass) throw Error('QA failed: ' + spec.id + ' ' + JSON.stringify(qa.variants.filter((v) => !v.pass)).slice(0, 400));
    for (const c of [recipe.recording, ...(recipe.additionalRecordings ?? [])].filter(Boolean)) credits.set(c.url, c);
    manifest[set].sounds[kind] = [];
    for (let i = 0; i < (takes[kind] ?? 1); i++) {
      const ch = renderChannels(recipe, { seed: DEFAULT_SEED + i * 8191, level: 'balanced' });
      const mono = ch.length === 1 ? ch[0] : ch[0].map((v, k) => (v + ch[1][k]) / 2);
      const name = `${kind}${(takes[kind] ?? 1) > 1 ? '-' + (i + 1) : ''}.wav`;
      writeFileSync(join(out, set, name), wav16(finish(mono, SAMPLE_RATE, kind), SAMPLE_RATE));
      manifest[set].sounds[kind].push(`${set}/${name}`);
    }
  }
}
// The source recordings behind these recipes are all CC0; kept next to this script, not shipped.
writeFileSync(new URL('./sound-credits.json', import.meta.url), JSON.stringify([...credits.values()], null, 2) + '\n');
console.log('rendered', Object.keys(manifest).length, 'sets;', credits.size, 'source recordings');
