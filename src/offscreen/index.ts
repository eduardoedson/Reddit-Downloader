// Offscreen document: combines video and audio tracks and builds gallery
// archives away from the Reddit tab. The blob URL it returns belongs to the
// extension, so the service worker can save it with chrome.downloads.
import type { JobRequest } from '../modules/shared/download';
import { OFFSCREEN_JOB, OFFSCREEN_PROGRESS, OFFSCREEN_REVOKE } from '../modules/shared/messages';
import { createZip } from '../modules/shared/zip';
import { parseDashManifest, pickRendition } from '../modules/reddit/dash';
import { fetchBytes, muxRedditVideo } from '../modules/reddit/mux';

// Safety net in case the service worker never asks for the revoke.
const BLOB_LIFETIME_MS = 30 * 60_000;

type Job = Omit<Extract<JobRequest, { kind: 'video' }>, 'filename' | 'subfolder' | 'saveAs'> | Omit<Extract<JobRequest, { kind: 'zip' }>, 'filename' | 'subfolder' | 'saveAs'>;

interface JobMessage {
  type: typeof OFFSCREEN_JOB;
  jobId: string;
  job: Job;
}

interface RevokeMessage {
  type: typeof OFFSCREEN_REVOKE;
  blobUrl: string;
}

async function buildVideo(job: Extract<Job, { kind: 'video' }>, onProgress: (fraction: number) => void): Promise<Blob> {
  let videoUrl = job.videoUrl;
  let audioUrls = job.audioUrls;

  if (job.dashUrl) {
    try {
      const response = await fetch(job.dashUrl, { credentials: 'include' });
      if (response.ok) {
        const manifest = parseDashManifest(await response.text(), job.dashUrl);
        videoUrl = pickRendition(manifest.videos, job.quality)?.url ?? videoUrl;
        audioUrls = [...manifest.audios.map((audio) => audio.url), ...audioUrls];
      }
    } catch {
      // The manifest is optional: the fallback URL and audio guesses remain.
    }
  }
  if (/\.mpd$/i.test(new URL(videoUrl).pathname)) throw new Error('Reddit video manifest could not be read');

  return muxRedditVideo({ videoUrl, audioUrls, hasAudio: job.hasAudio }, onProgress);
}

async function buildZip(job: Extract<Job, { kind: 'zip' }>, onProgress: (fraction: number) => void): Promise<Blob> {
  const entries = [];
  for (const [index, file] of job.files.entries()) {
    const data = await fetchBytes(file.url, (fraction) => onProgress((index + fraction) / job.files.length)).catch(
      (error: Error) => {
        throw new Error(`${file.name}: ${error.message}`);
      },
    );
    entries.push({ name: file.name, data });
  }
  return createZip(entries);
}

chrome.runtime.onMessage.addListener((message: JobMessage | RevokeMessage, _sender, sendResponse) => {
  if (message?.type === OFFSCREEN_REVOKE) {
    URL.revokeObjectURL(message.blobUrl);
    return;
  }
  if (message?.type !== OFFSCREEN_JOB) return;

  let lastPercent = -1;
  const onProgress = (fraction: number) => {
    const percent = Math.floor(fraction * 100);
    if (percent === lastPercent) return;
    lastPercent = percent;
    chrome.runtime.sendMessage({ type: OFFSCREEN_PROGRESS, jobId: message.jobId, fraction }).catch(() => undefined);
  };

  const build = message.job.kind === 'zip' ? buildZip(message.job, onProgress) : buildVideo(message.job, onProgress);
  build
    .then((blob) => {
      const blobUrl = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(blobUrl), BLOB_LIFETIME_MS);
      sendResponse({ ok: true, blobUrl });
    })
    .catch((error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  return true;
});
