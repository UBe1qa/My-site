export type ChessSoundKind =
  | 'move'
  | 'capture'
  | 'check'
  | 'castle'
  | 'gameover'
  | 'correct'
  | 'wrong';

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

/**
 * Synthesize crisp wooden chess sounds via Web Audio API (zero external audio files).
 */
export function playChessSound(kind: ChessSoundKind, enabled: boolean): void {
  if (!enabled) return;
  try {
    const ctx = getCtx();
    if (!ctx) return;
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
  } catch {
    // ignore Web Audio restriction errors
  }
}
