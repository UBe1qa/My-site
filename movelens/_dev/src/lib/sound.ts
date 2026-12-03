export type ChessSoundKind =
  | 'move'
  | 'capture'
  | 'check'
  | 'castle'
  | 'gameover'
  | 'correct'
  | 'wrong';

/** 'classic' is synthesized in the browser; the others are recorded files under sounds/<set>/. */
export type SoundSetId = 'classic' | 'wood' | 'heavy' | 'bench' | 'click';

export const SOUND_SETS: readonly SoundSetId[] = ['classic', 'wood', 'heavy', 'bench', 'click'];
export const SOUND_KINDS: readonly ChessSoundKind[] = [
  'move',
  'capture',
  'castle',
  'check',
  'gameover',
  'correct',
  'wrong',
];

/** The sounds heard most have three takes, played in turn so a run of moves does not sound stamped. */
const TAKES: Partial<Record<ChessSoundKind, number>> = { move: 3, capture: 3 };
const FILE_GAIN = 0.8;

export function soundFiles(set: SoundSetId, kind: ChessSoundKind): string[] {
  if (set === 'classic') return [];
  const n = TAKES[kind] ?? 1;
  return n > 1
    ? Array.from({ length: n }, (_, i) => `sounds/${set}/${kind}-${i + 1}.wav`)
    : [`sounds/${set}/${kind}.wav`];
}

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playWoodTap(ctx: AudioContext, time: number, freq: number, gainPeak: number, dur: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, time);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.42, time + dur);

  gain.gain.setValueAtTime(0.001, time);
  gain.gain.linearRampToValueAtTime(gainPeak, time + 0.006);
  gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(time);
  osc.stop(time + dur + 0.01);
}

function playSynth(ctx: AudioContext, kind: ChessSoundKind) {
  const now = ctx.currentTime;
  switch (kind) {
    case 'move':
      playWoodTap(ctx, now, 210, 0.22, 0.065);
      break;
    case 'capture':
      playWoodTap(ctx, now, 165, 0.34, 0.09);
      playWoodTap(ctx, now + 0.012, 320, 0.14, 0.05);
      break;
    case 'castle':
      playWoodTap(ctx, now, 210, 0.2, 0.06);
      playWoodTap(ctx, now + 0.085, 250, 0.22, 0.065);
      break;
    case 'check':
      playWoodTap(ctx, now, 520, 0.2, 0.09);
      playWoodTap(ctx, now + 0.075, 680, 0.18, 0.12);
      break;
    case 'gameover':
      playWoodTap(ctx, now, 330, 0.18, 0.14);
      playWoodTap(ctx, now + 0.11, 260, 0.2, 0.22);
      break;
    case 'correct':
      playWoodTap(ctx, now, 523.25, 0.18, 0.1);
      playWoodTap(ctx, now + 0.09, 659.25, 0.22, 0.16);
      break;
    case 'wrong':
      playWoodTap(ctx, now, 195, 0.22, 0.12);
      playWoodTap(ctx, now + 0.1, 155, 0.22, 0.16);
      break;
  }
}

// A file that could not be fetched or decoded resolves to null and the synthesized sound plays instead.
const buffers = new Map<string, Promise<AudioBuffer | null>>();
const ready = new Map<string, AudioBuffer | null>();
const turn = new Map<string, number>();

function loadFile(ctx: AudioContext, path: string): Promise<AudioBuffer | null> {
  let p = buffers.get(path);
  if (!p) {
    p = fetch(import.meta.env.BASE_URL + path)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(String(res.status)))))
      .then((bytes) => ctx.decodeAudioData(bytes))
      .catch(() => null)
      .then((buf) => {
        ready.set(path, buf);
        return buf;
      });
    buffers.set(path, p);
  }
  return p;
}

/** Fetch and decode a whole set ahead of the first move. Call from a user gesture (it opens the audio context). */
export function preloadSoundSet(set: SoundSetId): void {
  if (set === 'classic') return;
  try {
    const ctx = getCtx();
    if (!ctx) return;
    for (const kind of SOUND_KINDS) for (const path of soundFiles(set, kind)) void loadFile(ctx, path);
  } catch {
    // ignore Web Audio restriction errors
  }
}

function playBuffer(ctx: AudioContext, buf: AudioBuffer) {
  const src = ctx.createBufferSource();
  const gain = ctx.createGain();
  src.buffer = buf;
  gain.gain.value = FILE_GAIN;
  src.connect(gain);
  gain.connect(ctx.destination);
  src.start();
}

/** How long a sound may arrive late (first play, still decoding) and still belong to the move. */
const LATE_LIMIT_SEC = 0.25;

/**
 * Play one chess sound: a recorded take from the chosen set, or the synthesized one for 'classic'
 * and whenever a file is missing.
 */
export function playChessSound(kind: ChessSoundKind, enabled: boolean, set: SoundSetId = 'classic'): void {
  if (!enabled) return;
  try {
    const ctx = getCtx();
    if (!ctx) return;
    const files = soundFiles(set, kind);
    if (!files.length) {
      playSynth(ctx, kind);
      return;
    }
    const key = `${set}/${kind}`;
    const i = ((turn.get(key) ?? -1) + 1) % files.length;
    turn.set(key, i);
    const path = files[i];
    if (ready.has(path)) {
      const buf = ready.get(path);
      if (buf) playBuffer(ctx, buf);
      else playSynth(ctx, kind);
      return;
    }
    const asked = ctx.currentTime;
    void loadFile(ctx, path).then((buf) => {
      if (!buf) playSynth(ctx, kind);
      else if (ctx.currentTime - asked <= LATE_LIMIT_SEC) playBuffer(ctx, buf);
    });
  } catch {
    // ignore Web Audio restriction errors
  }
}
