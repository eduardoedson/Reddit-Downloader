import type { FFmpeg } from '@ffmpeg/ffmpeg';

let ffmpegPromise: Promise<FFmpeg> | null = null;
// One FFmpeg instance with a shared virtual file system: run one job at a time.
let queue: Promise<unknown> = Promise.resolve();

async function getFfmpeg(): Promise<FFmpeg> {
  ffmpegPromise ??= (async () => {
    const { FFmpeg } = await import('@ffmpeg/ffmpeg');
    const ffmpeg = new FFmpeg();
    await ffmpeg.load({
      coreURL: chrome.runtime.getURL('ffmpeg/ffmpeg-core.js'),
      wasmURL: chrome.runtime.getURL('ffmpeg/ffmpeg-core.wasm'),
    });
    return ffmpeg;
  })().catch((error) => {
    ffmpegPromise = null;
    throw error;
  });
  return ffmpegPromise;
}

/** Downloads a file, reporting the fraction received when the size is known. */
export async function fetchBytes(url: string, onProgress?: (fraction: number) => void): Promise<Uint8Array> {
  const response = await fetch(url, { credentials: 'include' });
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  const total = Number(response.headers.get('content-length') || 0);
  if (!response.body || !total || !onProgress) return new Uint8Array(await response.arrayBuffer());

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress(Math.min(1, received / total));
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** First audio candidate that exists. Null when the video has no sound. */
async function fetchFirstAudio(urls: string[], onProgress: (fraction: number) => void): Promise<Uint8Array | null> {
  for (const url of Array.from(new Set(urls))) {
    try {
      return await fetchBytes(url, onProgress);
    } catch {
      // Reddit answers 403/404 for missing tracks: try the next name.
    }
  }
  return null;
}

export interface MuxInput {
  videoUrl: string;
  audioUrls: string[];
  /** false skips the audio lookup entirely. */
  hasAudio?: boolean;
}

/**
 * Saves a v.redd.it video with its sound. Reddit stores them as separate
 * files; FFmpeg copies both streams into one MP4 without re-encoding.
 * Videos without sound are returned as they are.
 */
export async function muxRedditVideo(input: MuxInput, onProgress: (fraction: number) => void): Promise<Blob> {
  let videoFraction = 0;
  let audioFraction = 0;
  const report = () => onProgress(0.85 * (0.8 * videoFraction + 0.2 * audioFraction));

  const [video, audio] = await Promise.all([
    fetchBytes(input.videoUrl, (fraction) => {
      videoFraction = fraction;
      report();
    }).catch((error: Error & { status?: number }) => {
      throw new Error(`Reddit video is not available (${error.status ?? error.message})`);
    }),
    input.hasAudio === false
      ? Promise.resolve(null)
      : fetchFirstAudio(input.audioUrls, (fraction) => {
          audioFraction = fraction;
          report();
        }),
  ]);

  if (!audio) {
    onProgress(1);
    return new Blob([video as BlobPart], { type: 'video/mp4' });
  }

  const job = queue.then(() => combine(video, audio, onProgress));
  queue = job.catch(() => undefined);
  return job;
}

async function combine(video: Uint8Array, audio: Uint8Array, onProgress: (fraction: number) => void): Promise<Blob> {
  const ffmpeg = await getFfmpeg();
  const progress = ({ progress }: { progress: number }) => onProgress(0.85 + 0.15 * Math.min(1, Math.max(0, progress)));
  ffmpeg.on('progress', progress);
  try {
    await ffmpeg.writeFile('in-video.mp4', video);
    await ffmpeg.writeFile('in-audio.mp4', audio);
    const code = await ffmpeg.exec([
      '-i', 'in-video.mp4',
      '-i', 'in-audio.mp4',
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-c', 'copy',
      '-movflags', '+faststart',
      'out.mp4',
    ]);
    if (code !== 0) throw new Error('Could not combine Reddit video and audio');
    const output = await ffmpeg.readFile('out.mp4');
    if (typeof output === 'string') throw new Error('FFmpeg returned an invalid video');
    return new Blob([new Uint8Array(output)], { type: 'video/mp4' });
  } finally {
    ffmpeg.off('progress', progress);
    await Promise.all(
      ['in-video.mp4', 'in-audio.mp4', 'out.mp4'].map((name) => ffmpeg.deleteFile(name).catch(() => undefined)),
    );
  }
}
