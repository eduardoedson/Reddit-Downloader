import { MSG_DOWNLOAD, PORT_JOB } from './messages';
import type { VideoQuality } from './settings';

export interface DownloadResult {
  ok: boolean;
  error?: string;
  filename: string;
}

export interface DownloadRequest {
  url: string;
  filename: string;
  subfolder?: string;
  saveAs?: boolean;
}

export interface SaveOptions {
  filename: string;
  subfolder?: string;
  saveAs?: boolean;
}

/** Long jobs done in the offscreen document, then saved by the background. */
export type JobRequest = SaveOptions &
  (
    | {
        kind: 'video';
        videoUrl: string;
        audioUrls: string[];
        dashUrl?: string;
        /** false when Reddit says the clip has no sound: skips the audio track. */
        hasAudio?: boolean;
        quality: VideoQuality;
      }
    | {
        kind: 'zip';
        files: Array<{ url: string; name: string }>;
      }
  );

export type JobMessage =
  | { kind: 'progress'; fraction: number }
  | { kind: 'done'; ok: true }
  | { kind: 'done'; ok: false; error: string };

// A plain download only waits for the browser to accept it, never for the
// file itself, so this only fires when the service worker is stuck.
const DOWNLOAD_TIMEOUT_MS = 60_000;

export function requestDownload(request: DownloadRequest): Promise<DownloadResult> {
  return new Promise((resolve) => {
    const timeout = window.setTimeout(() => {
      resolve({ ok: false, error: 'Download timed out', filename: request.filename });
    }, DOWNLOAD_TIMEOUT_MS);

    try {
      chrome.runtime.sendMessage({ type: MSG_DOWNLOAD, ...request }, (resp: { ok?: boolean; error?: string } | undefined) => {
        window.clearTimeout(timeout);
        if (!resp) {
          resolve({
            ok: false,
            error: chrome.runtime.lastError?.message ?? 'no response from background',
            filename: request.filename,
          });
          return;
        }
        resolve({ ok: !!resp.ok, error: resp.error, filename: request.filename });
      });
    } catch (error) {
      window.clearTimeout(timeout);
      resolve({ ok: false, error: error instanceof Error ? error.message : String(error), filename: request.filename });
    }
  });
}

/**
 * Runs a job in the extension (video + audio mux, gallery zip) and reports
 * progress. There is no fixed timeout: long videos take as long as they
 * take, and a stopped extension disconnects the port.
 */
export function runJob(request: JobRequest, onProgress?: (fraction: number) => void): Promise<DownloadResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: Omit<DownloadResult, 'filename'>) => {
      if (settled) return;
      settled = true;
      resolve({ ...result, filename: request.filename });
    };
    let port: chrome.runtime.Port;
    try {
      port = chrome.runtime.connect({ name: PORT_JOB });
    } catch (error) {
      finish({ ok: false, error: error instanceof Error ? error.message : String(error) });
      return;
    }
    port.onMessage.addListener((message: JobMessage) => {
      if (message.kind === 'progress') {
        onProgress?.(message.fraction);
        return;
      }
      port.disconnect();
      finish(message.ok ? { ok: true } : { ok: false, error: message.error });
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      finish({ ok: false, error: 'The extension stopped while saving the file.' });
    });
    port.postMessage(request);
  });
}
