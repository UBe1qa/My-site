/**
 * Read a chess position from a picture (screenshot, broadcast frame, book diagram).
 *
 * Recognition is the MIT library @scoriiu/fenshot: it finds the board by its grid lines and reads
 * the 64 squares with a small CNN (1.3 MB ONNX) on onnxruntime-web, all inside the browser.
 * Nothing is uploaded. The library, the model and the 15 MB wasm runtime are only fetched the
 * first time someone scans, so the normal review page does not get heavier.
 *
 * The three files (model, wasm runtime and its loader) are emitted by Vite as hashed assets;
 * importing them with `?url` only gives their address, nothing is downloaded until a scan.
 */
import modelUrl from '@scoriiu/fenshot/model/chess-tiles-v2.onnx?url';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';

export interface ScanResult {
  /** FEN board field, always read with White at the bottom of the picture. */
  placement: string;
  /** Per-square confidence as an 8x8 grid in the same order as the placement: row 0 = rank 8, col 0 = file a. */
  confidence: number[][];
  minConfidence: number;
  /** false when some square is doubtful: the editor marks those squares. */
  reliable: boolean;
  /** The picture looked like it was taken from Black's side, so the read was turned around. */
  flipped: boolean;
  /** Where the board is in the picture, in the picture's own pixels. */
  box: { x0: number; y0: number; x1: number; y1: number };
  imageWidth: number;
  imageHeight: number;
}

type Fenshot = typeof import('@scoriiu/fenshot');
type Recognizer = ReturnType<Fenshot['createRecognizer']>;

let recognizerPromise: Promise<{ lib: Fenshot; rec: Recognizer }> | null = null;

function loadRecognizer() {
  if (!recognizerPromise) {
    recognizerPromise = import('@scoriiu/fenshot')
      .then((lib) => {
        const abs = (u: string) => new URL(u, window.location.href).href;
        const rec = lib.createRecognizer({
          modelUrl: abs(modelUrl),
          wasmPaths: { mjs: abs(ortMjsUrl), wasm: abs(ortWasmUrl) },
        });
        return { lib, rec };
      })
      .catch((err) => {
        recognizerPromise = null;
        throw err;
      });
  }
  return recognizerPromise;
}

/** Start downloading the recognizer early (e.g. when the scan tab opens). */
export function warmUpScanner(): void {
  void loadRecognizer()
    .then(({ rec }) => rec.warmUp())
    .catch(() => {});
}

async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  const bmp = await createImageBitmap(blob);
  const size = { width: bmp.width, height: bmp.height };
  bmp.close();
  return size;
}

/** The library lists confidences a1, b1, ... h8. Lay them out like the placement grid. */
function confidenceGrid(conf: number[], flipped: boolean): number[][] {
  const grid: number[][] = [];
  for (let r = 0; r < 8; r++) {
    const row: number[] = [];
    for (let c = 0; c < 8; c++) {
      const rank = flipped ? r : 7 - r; // index of the rank in a1..h8 order (0 = rank 1)
      const file = flipped ? 7 - c : c;
      row.push(conf[rank * 8 + file] ?? 1);
    }
    grid.push(row);
  }
  return grid;
}

/**
 * Returns null when no chessboard was found in the picture.
 * Throws when the recognizer could not be loaded (offline, blocked download).
 */
export async function scanBoardImage(blob: Blob): Promise<ScanResult | null> {
  const { lib, rec } = await loadRecognizer();
  const [result, size] = await Promise.all([rec.recognize(blob), imageSize(blob)]);
  if (!result) return null;

  // The library may downscale big pictures before it looks for the board; map the box back.
  const detectScale = Math.min(1, 1600 / Math.max(size.width, size.height));
  const c = result.corners;
  const box = {
    x0: c.x0 / detectScale,
    y0: c.y0 / detectScale,
    x1: c.x1 / detectScale,
    y1: c.y1 / detectScale,
  };

  const oriented = lib.resolveOrientation(result.placement);
  const flipped = oriented.orientation === 'black';
  return {
    placement: oriented.placement,
    confidence: confidenceGrid(Array.from(result.confidences ?? []), flipped),
    minConfidence: result.minConfidence,
    reliable: result.reliable,
    flipped,
    box,
    imageWidth: size.width,
    imageHeight: size.height,
  };
}
