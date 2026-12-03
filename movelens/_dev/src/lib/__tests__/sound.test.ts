import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeSettings } from '../settings';
import { SOUND_KINDS, SOUND_SETS, soundFiles } from '../sound';

// Every file under public/sounds, as Vite sees it (path -> url); no Node types needed.
const shipped = Object.keys(import.meta.glob('../../../public/sounds/**/*.wav', { query: '?url' })).map((p) =>
  p.replace(/^.*\/public\//, '')
);

describe('recorded sound sets', () => {
  it('ships a file for every sound of every set, and nothing else', () => {
    const wanted: string[] = [];
    for (const set of SOUND_SETS) {
      for (const kind of SOUND_KINDS) {
        const files = soundFiles(set, kind);
        if (set === 'classic') {
          expect(files).toEqual([]);
          continue;
        }
        expect(files.length).toBe(kind === 'move' || kind === 'capture' ? 3 : 1);
        wanted.push(...files);
      }
    }
    expect([...shipped].sort()).toEqual([...wanted].sort());
  });

  it('keeps the synthesized set when a saved choice is unknown', () => {
    expect(decodeSettings({ soundSet: 'wood' }).soundSet).toBe('wood');
    expect(decodeSettings({ soundSet: 'marble' }).soundSet).toBe('classic');
    expect(decodeSettings({}).soundSet).toBe('classic');
  });
});

describe('playChessSound with files', () => {
  const started: string[] = [];
  let oscillators = 0;
  let failFetch = false;

  class FakeContext {
    state = 'running';
    currentTime = 0;
    destination = {};
    resume() {
      return Promise.resolve();
    }
    decodeAudioData(bytes: ArrayBuffer) {
      return Promise.resolve({ name: new TextDecoder().decode(bytes) } as unknown as AudioBuffer);
    }
    createGain() {
      return { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
    }
    createBufferSource() {
      const src = {
        buffer: null as unknown as { name: string },
        connect() {},
        start: () => started.push(src.buffer.name),
      };
      return src;
    }
    createOscillator() {
      oscillators++;
      return {
        type: '',
        frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
        start() {},
        stop() {},
      };
    }
  }

  beforeEach(() => {
    started.length = 0;
    oscillators = 0;
    failFetch = false;
    vi.resetModules();
    vi.stubGlobal('window', { AudioContext: FakeContext });
    vi.stubGlobal('fetch', async (url: string) => {
      if (failFetch) return { ok: false, status: 404 };
      return { ok: true, arrayBuffer: async () => new TextEncoder().encode(String(url)).buffer };
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('plays the three move takes in turn and one file for the rest', async () => {
    const { playChessSound, preloadSoundSet } = await import('../sound');
    preloadSoundSet('wood');
    await settle();
    for (let i = 0; i < 4; i++) playChessSound('move', true, 'wood');
    playChessSound('check', true, 'wood');
    expect(started.map((s) => s.replace(/^.*sounds\//, ''))).toEqual([
      'wood/move-1.wav',
      'wood/move-2.wav',
      'wood/move-3.wav',
      'wood/move-1.wav',
      'wood/check.wav',
    ]);
    expect(oscillators).toBe(0);
  });

  it('still plays the first move when the set was not loaded ahead', async () => {
    const { playChessSound } = await import('../sound');
    playChessSound('capture', true, 'heavy');
    await settle();
    expect(started).toHaveLength(1);
    expect(started[0]).toContain('heavy/capture-1.wav');
  });

  it('falls back to the synthesized sound when a file cannot be fetched, and stays silent when muted', async () => {
    const { playChessSound } = await import('../sound');
    failFetch = true;
    playChessSound('move', true, 'bench');
    await settle();
    expect(started).toHaveLength(0);
    expect(oscillators).toBe(1);
    playChessSound('move', true, 'bench');
    await settle();
    expect(oscillators).toBe(2);
    playChessSound('move', false, 'bench');
    playChessSound('move', false, 'classic');
    expect(oscillators).toBe(2);
    playChessSound('capture', true, 'classic');
    expect(oscillators).toBe(4);
  });
});
