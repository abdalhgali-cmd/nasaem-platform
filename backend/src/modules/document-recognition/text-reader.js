// Reads the printed words of a photo with the local OCR engine (Arabic and
// English data vendored in ocr-data/): nothing leaves the server and no text
// is stored. Shares the one OCR slot and the size limits of passport-ocr.
import os from "os";
import path from "path";
import { createWorker } from "tesseract.js";
import { acquireOcrSlot, assertOcrImageWithinLimits, releaseOcrSlot } from "../passport-ocr/passport-ocr.service.js";

const JOB_TIMEOUT_MS = 30_000;
// All turns of one picture together: a slow picture never holds the reader for long.
const TURN_BUDGET_MS = 20_000;
const SOLID_CONFIDENCE = 75;
// A page photographed sideways or upside down is read again turned.
const TURNS = [0, Math.PI / 2, -Math.PI / 2, Math.PI];
// Fewer clearly read words than this is not a page of text.
export const FEW_WORDS = 2;

let workerPromise;
function getWorker() {
  workerPromise ??= createWorker("eng+ara", 1, {
    langPath: path.resolve("ocr-data"), cachePath: os.tmpdir(), gzip: true,
    errorHandler: () => {}, // see passport-ocr.service.js: without it a bad image ends the process
  }).then((worker) => {
    worker.worker?.unref?.(); // never keeps the process alive
    return worker;
  }).catch((error) => { workerPromise = undefined; throw error; });
  return workerPromise;
}

async function recognize(worker, image, rotateRadians) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("OCR timeout")), JOB_TIMEOUT_MS); });
  try {
    const { data } = await Promise.race([worker.recognize(image, { rotateRadians }, { text: true, blocks: true }), timeout]);
    const words = (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)));
    const solidWords = words.filter((w) => w.confidence >= SOLID_CONFIDENCE && w.text.replace(/[^\p{L}\p{N}]/gu, "").length >= 3).length;
    return { text: data.text || "", solidWords };
  } catch (error) {
    // The engine may still be busy with this image: start a fresh one next time.
    if (error.message === "OCR timeout") { workerPromise = undefined; worker.terminate().catch(() => {}); }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** { text, solidWords } of the best orientation. Throws when it cannot be read now (busy, too large, damaged). */
export async function readImageText(image) {
  assertOcrImageWithinLimits(image);
  await acquireOcrSlot();
  try {
    const worker = await getWorker();
    const started = Date.now();
    let best = { text: "", solidWords: -1 };
    for (const turn of TURNS) {
      const read = await recognize(worker, image, turn);
      if (read.solidWords > best.solidWords) best = read;
      if (best.solidWords > FEW_WORDS * 2) break;
      if (Date.now() - started > TURN_BUDGET_MS) throw new Error("OCR budget spent"); // not judged: staff look at it
    }
    return best;
  } finally {
    releaseOcrSlot();
  }
}
