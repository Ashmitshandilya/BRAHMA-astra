import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { Trouble } from '../connect/connector';
import { request } from '../connect/http';

/*
 * The voice runs on this PC and needs its own models, downloaded once from Hugging Face.
 * Every file is pinned to one version and checked before it is used.
 */

interface PackFile {
  /** Folder in the pack. */
  part: 'speaking' | 'hearing' | 'noticing';
  name: string;
  bytes: number;
  sha256: string;
}

const SOURCES: Record<PackFile['part'], string> = {
  speaking: 'csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11/resolve/cca5a0e6c96e1d2c720986bf7e75fcc81dee3ae4',
  hearing: 'csukuangfj2/sherpa-onnx-moonshine-base-en-quantized-2026-02-27/resolve/8f4d6c58c03d40bcea40043bb7120a878f2bbef6',
  noticing: 'R4kSo1997/sherpa-onnx-silero-vad-v5/resolve/4a6e5a75370a3ca741c950f8feda0dbed11c18ac',
};

const file = (part: PackFile['part'], name: string, bytes: number, sha256: string): PackFile => ({ part, name, bytes, sha256 });

const FILES: PackFile[] = [
  file('speaking', 'vector_estimator.int8.onnx', 78400833, '20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd'),
  file('speaking', 'text_encoder.int8.onnx', 36416150, 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff'),
  file('speaking', 'vocoder.int8.onnx', 25991073, 'e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152'),
  file('speaking', 'duration_predictor.int8.onnx', 3700147, 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db'),
  file('speaking', 'voice.bin', 517168, '67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8'),
  file('speaking', 'unicode_indexer.bin', 262144, '8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30'),
  file('speaking', 'tts.json', 8253, '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09'),
  file('speaking', 'LICENSE', 1070, '0dfe0d0ba84416fe3879d9a34f4909d8d0137c78d1e95834177b0414ac096fa2'),
  file('hearing', 'decoder_model_merged.ort', 109424400, 'd9d7b333af34bc552580576ddcf248a1c6c839e0d3b43b09afb9376ed009899d'),
  file('hearing', 'encoder_model.ort', 31326816, '7c66495948d0d08ec1af454cd4b5514862ae6511e94712a60e6d83eaec8dc8cf'),
  file('hearing', 'tokens.txt', 549350, '2870d843e14c1e187bf1913a521562a63b53933814bd7f2145120468f494a049'),
  file('hearing', 'LICENSE', 13344, '6148d7574a6554b7379b633cfd4c4fe5840c3f548d13bc83e00b52dc6fa00abd'),
  file('noticing', 'silero_vad.onnx', 643854, '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6'),
];

/** Waits between tries, in seconds. Connections drop, and the server is sometimes busy. */
const PATIENCE = [1, 3, 8, 20, 30];

const TOTAL = FILES.reduce((sum, { bytes }) => sum + bytes, 0);
export const MEGABYTES = Math.round(TOTAL / 1_000_000);

const sizeOf = (target: string) => stat(target).then(({ size }) => size, () => 0);

export async function isInstalled(folder: string): Promise<boolean> {
  const sizes = await Promise.all(FILES.map(({ part, name }) => sizeOf(path.join(folder, part, name))));
  return sizes.every((size, index) => size === FILES[index]!.bytes);
}

/** Downloads what is missing. A stopped download goes on where it left off. */
export async function install(folder: string, signal: AbortSignal, onProgress: (share: number) => void): Promise<void> {
  let done = 0;
  for (const wanted of FILES) {
    const target = path.join(folder, wanted.part, wanted.name);
    if ((await sizeOf(target)) !== wanted.bytes) {
      await keepTrying(() => fetchFile(wanted, target, signal, (bytes) => onProgress((done + bytes) / TOTAL)), signal);
    }
    done += wanted.bytes;
    onProgress(done / TOTAL);
  }
}

async function keepTrying(act: () => Promise<void>, signal: AbortSignal): Promise<void> {
  for (const seconds of PATIENCE) {
    try {
      return await act();
    } catch (error) {
      if (!(error instanceof Trouble) || error.problem.action !== 'retry') throw error;
      await wait(seconds * 1000, undefined, { signal });
    }
  }
  return act();
}

async function fetchFile(wanted: PackFile, target: string, signal: AbortSignal, onBytes: (bytes: number) => void): Promise<void> {
  const partial = `${target}.part`;
  await mkdir(path.dirname(target), { recursive: true });
  let have = await sizeOf(partial);
  if (have < wanted.bytes) {
    const headers = have ? { range: `bytes=${have}-` } : undefined;
    const response = await request(`https://huggingface.co/${SOURCES[wanted.part]}/${wanted.name}`, { headers, signal }, 'The voice download');
    if (response.status !== 206) have = 0; // The server sent the whole file again.
    const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
    body.on('data', (chunk: Buffer) => onBytes((have += chunk.length)));
    await pipeline(body, createWriteStream(partial, { flags: response.status === 206 ? 'a' : 'w' }), { signal }).catch((error: NodeJS.ErrnoException) => {
      if (signal.aborted || error.syscall) throw error; // Stopped, or the disk is the problem.
      throw new Trouble({ title: 'The voice download broke off', fix: 'Check that this PC is online, then go on. What is already here is kept.', action: 'retry' });
    });
  }
  const hash = createHash('sha256');
  await pipeline(createReadStream(partial), hash);
  if (hash.digest('hex') !== wanted.sha256) {
    await rm(partial, { force: true });
    throw new Trouble({ title: 'A voice file arrived damaged', fix: 'Start the download again. What is already here is kept.', action: 'retry' });
  }
  await rename(partial, target);
}
