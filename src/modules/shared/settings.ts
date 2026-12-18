export type ButtonMode = 'all' | 'media';
export type PhotoQuality = 'original' | 'preview';
export type VideoQuality = 'best' | 'medium' | 'smallest';

export interface Settings {
  /** Which posts get a download button. */
  buttonMode: ButtonMode;
  /** Also add buttons to comments that contain images or GIFs. */
  commentButtons: boolean;
  /** Original file from i.redd.it, or Reddit's resized preview. */
  photoQuality: PhotoQuality;
  /** Which rendition of a Reddit video to download. */
  videoQuality: VideoQuality;
  /** Keep the IDs of downloaded posts and mark their buttons. */
  rememberDownloads: boolean;
  /** Tokens: {author} {postId} {subreddit} {title} {n} {type} {date} {postDate}. */
  filenameTemplate: string;
  /** Folder inside the download folder; accepts {subreddit} and {author}. */
  subfolder: string;
  /** Ask where to save each file. */
  saveAs: boolean;
  /** Save galleries as one .zip file instead of one file per image. */
  galleryAsZip: boolean;
  /** Save a .json file with the post's title, author and links next to the media. */
  saveMetadata: boolean;
  /** Bulk download skips posts that are already in the history. */
  bulkSkipDownloaded: boolean;
  /** Show a message when a download fails. */
  showErrorAlerts: boolean;
  /** Log detection and download details to the page console. */
  debugLogging: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  buttonMode: 'all',
  commentButtons: true,
  photoQuality: 'original',
  videoQuality: 'best',
  rememberDownloads: true,
  filenameTemplate: '{author}-{postId}',
  subfolder: '',
  saveAs: false,
  galleryAsZip: false,
  saveMetadata: false,
  bulkSkipDownloaded: true,
  showErrorAlerts: true,
  debugLogging: false,
};

let current: Settings = { ...DEFAULT_SETTINGS };
const listeners = new Set<(settings: Settings, previous: Settings) => void>();
let started = false;

function normalize(raw: Partial<Settings> | undefined): Settings {
  return { ...DEFAULT_SETTINGS, ...(raw ?? {}) };
}

export function loadSettings(): Promise<Settings> {
  return new Promise((resolve) => {
    try {
      chrome.storage.sync.get(DEFAULT_SETTINGS, (items) => {
        void chrome.runtime.lastError;
        current = normalize(items as Partial<Settings>);
        resolve(current);
      });
    } catch {
      resolve(current);
    }
  });
}

export function saveSettings(patch: Partial<Settings>): Promise<void> {
  current = { ...current, ...patch };
  return chrome.storage.sync.set(patch);
}

export function getSettings(): Settings {
  return current;
}

/** Loads settings once and keeps them in sync with changes from the popup. */
export function watchSettings(listener?: (settings: Settings, previous: Settings) => void): Promise<Settings> {
  if (listener) listeners.add(listener);
  if (!started) {
    started = true;
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'sync') return;
        const previous = current;
        const patch: Partial<Settings> = {};
        for (const [key, change] of Object.entries(changes)) {
          (patch as Record<string, unknown>)[key] = change.newValue;
        }
        current = normalize({ ...current, ...patch });
        for (const fn of Array.from(listeners)) fn(current, previous);
      });
    } catch {
      // Extension context invalidated: keep the last known settings.
    }
  }
  return loadSettings();
}
