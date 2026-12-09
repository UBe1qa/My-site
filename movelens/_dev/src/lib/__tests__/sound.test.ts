import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeSettings } from '../settings';
import { SOUND_KINDS, SOUND_SETS, soundFile } from '../sound';

// Every file under public/sounds, as Vite sees it (path -> url); no Node types needed.
const shipped = Object.keys(import.meta.glob('../../../public/sounds/**/*.wav', { query: '?url' })).map((p) =>
  p.replace(/^.*\/public\//, '')
);

describe('recorded sound sets', () => {
  it('ships a file for every sound of every recorded set, and nothing else', () => {
    const wanted: string[] = [];
    for (const set of SOUND_SETS) {
      for (const kind of SOUND_KINDS) {
        const file = soundFile(set, kind);
        if (set === 'classic') expect(file).toBeNull();
        else wanted.push(file!);
      }
    }
    expect(wanted).toHaveLength(SOUND_KINDS.length);
    expect([...shipped].sort()).toEqual([...wanted].sort());
  });

  it('uses the recorded set unless the synthesized one was chosen', () => {
    expect(decodeSettings({}).soundSet).toBe('studio');
    expect(decodeSettings({ soundSet: 'classic' }).soundSet).toBe('classic');
    expect(decodeSettings({ soundSet: 'marble' }).soundSet).toBe('studio');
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

  it('plays the recorded file of each sound', async () => {
    const { playChessSound, preloadSoundSet } = await import('../sound');
    preloadSoundSet('studio');
    await settle();
    playChessSound('move', true, 'studio');
    playChessSound('move', true);
    playChessSound('check', true, 'studio');
    expect(started.map((s) => s.replace(/^.*sounds\//, ''))).toEqual([
      'studio/move.wav',
      'studio/move.wav',
      'studio/check.wav',
    ]);
    expect(oscillators).toBe(0);
  });

  it('still plays the first move when the set was not loaded ahead', async () => {
    const { playChessSound } = await import('../sound');
    playChessSound('capture', true, 'studio');
    await settle();
    expect(started).toHaveLength(1);
    expect(started[0]).toContain('studio/capture.wav');
  });

  it('falls back to the synthesized sound when a file cannot be fetched, and stays silent when muted', async () => {
    const { playChessSound } = await import('../sound');
    failFetch = true;
    playChessSound('move', true, 'studio');
    await settle();
    expect(started).toHaveLength(0);
    expect(oscillators).toBe(1);
    playChessSound('move', true, 'studio');
    await settle();
    expect(oscillators).toBe(2);
    playChessSound('move', false, 'studio');
    playChessSound('move', false, 'classic');
    expect(oscillators).toBe(2);
    playChessSound('capture', true, 'classic');
    expect(oscillators).toBe(4);
  });
});
