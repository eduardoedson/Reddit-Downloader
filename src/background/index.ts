import type { JobMessage, JobRequest } from '../modules/shared/download';
import { sanitizeFilename, sanitizeFolder } from '../modules/shared/filename';
import {
  MSG_COMMAND_DOWNLOAD,
  MSG_CONTEXT_DOWNLOAD,
  MSG_DOWNLOAD,
  OFFSCREEN_JOB,
  OFFSCREEN_PROGRESS,
  OFFSCREEN_REVOKE,
  PORT_JOB,
} from '../modules/shared/messages';
import { getRedgifsId, getStreamableId } from '../modules/reddit/urls';

const OFFSCREEN_PATH = 'src/offscreen/index.html';
const CONTEXT_MENU_ID = 'rdt-download-media';
const COMMAND_DOWNLOAD = 'download-post';
const REDDIT_PAGES = ['https://reddit.com/*', 'https://*.reddit.com/*'];

interface DownloadMessage {
  type: typeof MSG_DOWNLOAD;
  url: string;
  filename?: string;
  subfolder?: string;
  saveAs?: boolean;
}

interface ProgressMessage {
  type: typeof OFFSCREEN_PROGRESS;
  jobId: string;
  fraction: number;
}

// ---------------------------------------------------------------------------
// Single files
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener(
  (msg: DownloadMessage | ProgressMessage, _sender, sendResponse: (resp: { ok: boolean; id?: number; error?: string }) => void) => {
    if (msg?.type === OFFSCREEN_PROGRESS) {
      jobs.get(msg.jobId)?.({ kind: 'progress', fraction: msg.fraction });
      return;
    }
    if (msg?.type !== MSG_DOWNLOAD || !msg.url) return;

    resolveDownloadUrl(msg.url)
      .then((url) => startDownload(url, msg.filename ?? 'reddit-media', msg.subfolder, msg.saveAs))
      .then((id) => sendResponse({ ok: true, id }))
      .catch((error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  },
);

function withFolder(folder: string | undefined, filename: string): string {
  const safe = sanitizeFolder(folder ?? '');
  return safe ? `${safe}/${filename}` : filename;
}

function startDownload(url: string, filename: string, subfolder?: string, saveAs?: boolean): Promise<number> {
  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      { url, filename: withFolder(subfolder, sanitizeFilename(filename)), saveAs: !!saveAs, conflictAction: 'uniquify' },
      (id) => {
        if (chrome.runtime.lastError || !id) reject(new Error(chrome.runtime.lastError?.message ?? 'download failed'));
        else resolve(id);
      },
    );
  });
}

// ---------------------------------------------------------------------------
// External hosts resolved through their API
// ---------------------------------------------------------------------------

const REDGIFS_TOKEN_KEY = 'rdtRedgifsToken';
// RedGifs temporary tokens last about a day; refresh well before that.
const REDGIFS_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

async function redgifsToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    const stored = (await chrome.storage.session.get(REDGIFS_TOKEN_KEY))[REDGIFS_TOKEN_KEY] as
      | { token: string; at: number }
      | undefined;
    if (stored?.token && Date.now() - stored.at < REDGIFS_TOKEN_TTL_MS) return stored.token;
  }
  const response = await fetch('https://api.redgifs.com/v2/auth/temporary');
  if (!response.ok) throw new Error(`RedGifs authentication failed (HTTP ${response.status})`);
  const { token } = (await response.json()) as { token?: string };
  if (!token) throw new Error('RedGifs did not return an access token');
  await chrome.storage.session.set({ [REDGIFS_TOKEN_KEY]: { token, at: Date.now() } });
  return token;
}

async function resolveRedgifs(id: string): Promise<string> {
  const request = async (token: string) =>
    fetch(`https://api.redgifs.com/v2/gifs/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` } });
  let response = await request(await redgifsToken());
  // An expired or revoked token: get a new one once.
  if (response.status === 401 || response.status === 403) response = await request(await redgifsToken(true));
  if (response.status === 404 || response.status === 410) throw new Error('RedGifs video was removed');
  if (!response.ok) throw new Error(`RedGifs video could not be resolved (HTTP ${response.status})`);
  const payload = (await response.json()) as { gif?: { urls?: { hd?: string; sd?: string } } };
  const url = payload.gif?.urls?.hd || payload.gif?.urls?.sd;
  if (!url) throw new Error('RedGifs did not return a downloadable video');
  return url;
}

async function resolveStreamable(id: string): Promise<string> {
  const response = await fetch(`https://api.streamable.com/videos/${encodeURIComponent(id)}`);
  if (response.status === 404) throw new Error('Streamable video was removed');
  if (!response.ok) throw new Error(`Streamable video could not be resolved (HTTP ${response.status})`);
  const payload = (await response.json()) as { files?: Record<string, { url?: string } | undefined> };
  const url = payload.files?.mp4?.url ?? payload.files?.['mp4-mobile']?.url;
  if (!url) throw new Error('Streamable is still processing this video');
  return new URL(url, 'https://streamable.com').toString();
}

async function resolveDownloadUrl(rawUrl: string): Promise<string> {
  const redgifsId = getRedgifsId(rawUrl);
  if (redgifsId) return resolveRedgifs(redgifsId);
  const streamableId = getStreamableId(rawUrl);
  if (streamableId) return resolveStreamable(streamableId);
  return rawUrl;
}

// ---------------------------------------------------------------------------
// Long jobs (video + audio, gallery zip) in the offscreen document
// ---------------------------------------------------------------------------

const jobs = new Map<string, (message: JobMessage) => void>();
let creatingOffscreen: Promise<void> | null = null;

async function ensureOffscreenDocument(): Promise<void> {
  if (!chrome.offscreen?.createDocument) throw new Error('This browser does not support offscreen documents');
  const existing = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  if (existing.length > 0) return;
  creatingOffscreen ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: [chrome.offscreen.Reason.BLOBS],
      justification: 'Combine Reddit video and audio tracks and build gallery archives before downloading.',
    })
    .finally(() => (creatingOffscreen = null));
  await creatingOffscreen;
}

/** The blob URL must live until the browser has read the whole file. */
function revokeWhenFinished(downloadId: number, blobUrl: string): void {
  const revoke = () => {
    chrome.downloads.onChanged.removeListener(listener);
    chrome.runtime.sendMessage({ type: OFFSCREEN_REVOKE, blobUrl }).catch(() => undefined);
  };
  const listener = (delta: chrome.downloads.DownloadDelta) => {
    if (delta.id !== downloadId) return;
    if (delta.state?.current === 'complete' || delta.state?.current === 'interrupted') revoke();
  };
  chrome.downloads.onChanged.addListener(listener);
}

async function runJob(request: JobRequest, send: (message: JobMessage) => void): Promise<void> {
  const jobId = crypto.randomUUID();
  jobs.set(jobId, send);
  try {
    await ensureOffscreenDocument();
    const { filename, subfolder, saveAs, ...job } = request;
    const response = (await chrome.runtime.sendMessage({ type: OFFSCREEN_JOB, jobId, job })) as
      | { ok?: boolean; blobUrl?: string; error?: string }
      | undefined;
    if (!response?.ok || !response.blobUrl) throw new Error(response?.error ?? 'the file could not be built');
    const downloadId = await startDownload(response.blobUrl, filename, subfolder, saveAs);
    revokeWhenFinished(downloadId, response.blobUrl);
    send({ kind: 'done', ok: true });
  } catch (error) {
    send({ kind: 'done', ok: false, error: error instanceof Error ? error.message : String(error) });
  } finally {
    jobs.delete(jobId);
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT_JOB) return;
  let connected = true;
  port.onDisconnect.addListener(() => (connected = false));
  // The tab may be closed while the file is built: the download still
  // finishes, only the progress has nowhere to go.
  const send = (message: JobMessage) => {
    if (!connected) return;
    try {
      port.postMessage(message);
    } catch {
      connected = false;
    }
  };
  port.onMessage.addListener((request: JobRequest) => void runJob(request, send));
});

// ---------------------------------------------------------------------------
// Context menu and keyboard shortcut
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create(
      {
        id: CONTEXT_MENU_ID,
        title: chrome.i18n.getMessage('contextMenuTitle') || 'Download media from this post',
        contexts: ['image', 'video', 'link', 'page'],
        documentUrlPatterns: REDDIT_PAGES,
      },
      () => void chrome.runtime.lastError,
    );
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || tab?.id === undefined) return;
  chrome.tabs
    .sendMessage(tab.id, { type: MSG_CONTEXT_DOWNLOAD, srcUrl: info.srcUrl }, { frameId: info.frameId ?? 0 })
    .catch(() => undefined);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== COMMAND_DOWNLOAD) return;
  const send = (tabId: number) =>
    chrome.tabs.sendMessage(tabId, { type: MSG_COMMAND_DOWNLOAD }, { frameId: 0 }).catch(() => undefined);
  if (tab?.id !== undefined) {
    void send(tab.id);
    return;
  }
  chrome.tabs.query({ active: true, currentWindow: true }, ([active]) => {
    if (active?.id !== undefined) void send(active.id);
  });
});
