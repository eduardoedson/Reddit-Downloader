import { clearHistory, historySize } from '../modules/shared/history';
import { t, translateDocument } from '../modules/shared/i18n';
import { MSG_BULK_COUNT, MSG_BULK_DOWNLOAD } from '../modules/shared/messages';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from '../modules/shared/settings';
import { filenameFor, folderFor } from '../modules/reddit/naming';
import type { RedditPostMedia } from '../modules/reddit/types';

const form = document.getElementById('settings') as HTMLFormElement;
const status = document.getElementById('status') as HTMLSpanElement;
const preview = document.getElementById('filename-preview') as HTMLElement;
const historyCount = document.getElementById('history-count') as HTMLElement;
const shortcut = document.getElementById('shortcut') as HTMLElement;
const bulk = document.getElementById('bulk') as HTMLElement;
const bulkCount = document.getElementById('bulk-count') as HTMLElement;
const bulkStart = document.getElementById('bulk-start') as HTMLButtonElement;
let statusTimer = 0;
let activeTabId: number | undefined;

document.documentElement.lang = chrome.i18n.getUILanguage();
translateDocument();
(document.getElementById('version') as HTMLElement).textContent = `v${chrome.runtime.getManifest().version}`;

// The bulk checkbox sits outside the form element but belongs to it (form="settings").
function fields(): Array<HTMLInputElement | HTMLSelectElement> {
  return Array.from(form.elements).filter(
    (field): field is HTMLInputElement | HTMLSelectElement =>
      (field instanceof HTMLInputElement || field instanceof HTMLSelectElement) && !!field.name,
  );
}

function fill(settings: Settings): void {
  for (const field of fields()) {
    const value = settings[field.name as keyof Settings];
    if (field instanceof HTMLInputElement && field.type === 'checkbox') field.checked = !!value;
    else field.value = String(value);
  }
  updatePreview();
}

function read(field: HTMLInputElement | HTMLSelectElement): Partial<Settings> {
  const value = field instanceof HTMLInputElement && field.type === 'checkbox' ? field.checked : field.value;
  return { [field.name]: value } as Partial<Settings>;
}

function showSaved(): void {
  status.textContent = t('saved');
  window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => (status.textContent = ''), 1500);
}

// Example name for a two-image gallery, so the template's effect is visible.
const EXAMPLE: RedditPostMedia = {
  postId: '1abc23',
  author: 'spez',
  subreddit: 'pics',
  title: 'My cat looking at the sunset',
  createdUtc: Date.UTC(2024, 4, 17) / 1000,
  kind: 'post',
  media: [
    { url: 'https://i.redd.it/example.jpg', type: 'photo', isGalleryItem: true },
    { url: 'https://i.redd.it/example2.jpg', type: 'photo', isGalleryItem: true },
  ],
};

function updatePreview(): void {
  const template = (form.elements.namedItem('filenameTemplate') as HTMLInputElement).value || DEFAULT_SETTINGS.filenameTemplate;
  const folder = folderFor(EXAMPLE, (form.elements.namedItem('subfolder') as HTMLInputElement).value.trim());
  const example = filenameFor(EXAMPLE, EXAMPLE.media[0], 0, 2, template);
  preview.textContent = `→ ${folder ? `${folder.replace(/[\\/]+$/, '')}/` : ''}${example}`;
}

async function updateHistoryCount(): Promise<void> {
  historyCount.textContent = t('historyCount', String(await historySize()));
}

function updateShortcut(): void {
  chrome.commands.getAll((commands) => {
    const command = commands.find((entry) => entry.name === 'download-post');
    shortcut.textContent = command?.shortcut || t('shortcutNone');
  });
}

// Bulk download is only offered on a Reddit tab with the content script running.
async function updateBulk(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return;
  activeTabId = tab.id;
  try {
    const response = (await chrome.tabs.sendMessage(tab.id, { type: MSG_BULK_COUNT })) as
      | { count: number; pending: number; running: boolean }
      | undefined;
    if (!response) return;
    bulk.hidden = false;
    bulkCount.textContent = t('bulkCount', [String(response.count), String(response.pending)]);
    bulkStart.disabled = response.running || response.count === 0;
    if (response.running) bulkStart.textContent = t('bulkRunning');
  } catch {
    // Not a Reddit tab, or the page was open before the extension loaded.
  }
}

bulkStart.addEventListener('click', () => {
  if (activeTabId === undefined) return;
  bulkStart.disabled = true;
  void chrome.tabs
    .sendMessage(activeTabId, { type: MSG_BULK_DOWNLOAD })
    .then(() => window.close())
    .catch(() => (bulkStart.disabled = false));
});

form.addEventListener('input', (event) => {
  if (event.target instanceof HTMLInputElement && event.target.type === 'text') updatePreview();
});

// Listen on the document: the bulk checkbox is outside the form element.
document.addEventListener('change', (event) => {
  const field = event.target;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement) || !field.name || field.form !== form) return;
  void saveSettings(read(field)).then(showSaved);
});

document.getElementById('reset')!.addEventListener('click', () => {
  fill(DEFAULT_SETTINGS);
  void saveSettings(DEFAULT_SETTINGS).then(showSaved);
});

document.getElementById('clear-history')!.addEventListener('click', () => {
  void clearHistory().then(() => Promise.all([updateHistoryCount(), updateBulk()]));
});

// Shortcuts can only be changed on the browser's own page.
document.getElementById('change-shortcut')!.addEventListener('click', () => {
  void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});

void loadSettings().then(fill);
void updateHistoryCount();
void updateBulk();
updateShortcut();
