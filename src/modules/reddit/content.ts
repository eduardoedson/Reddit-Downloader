import { BoundedMap } from '../shared/bounded-map';
import { requestDownload, runJob, type DownloadResult } from '../shared/download';
import { sanitizeFilename } from '../shared/filename';
import { isDownloaded, markDownloaded, watchHistory } from '../shared/history';
import { t } from '../shared/i18n';
import { MSG_BULK_COUNT, MSG_BULK_DOWNLOAD, MSG_COMMAND_DOWNLOAD, MSG_CONTEXT_DOWNLOAD } from '../shared/messages';
import { getSettings, watchSettings, type Settings } from '../shared/settings';
import {
  createDownloadButton,
  setButtonProgress,
  setButtonState,
  showMenu,
  showToast,
  type MenuEntry,
  type ToastKind,
} from '../shared/ui';
import {
  COMMENT_SELECTOR,
  POST_SELECTOR,
  closestTarget,
  findActionBar,
  findCommentActionBar,
  getAuthor,
  getCommentId,
  getDepth,
  getPermalink,
  getPostId,
  getPostInfo,
  postLooksLikeMedia,
} from './detect';
import { collectCommentMedia, collectEmbedMedia, collectPostMediaFromDom, commentHasMedia } from './dom-media';
import { filenameFor, folderFor, metadataFor, postBaseName } from './naming';
import { postFromPayload, postMediaFromJson } from './parser';
import type { RedditMediaItem, RedditPostMedia } from './types';
import { needsResolution, originalImageUrl } from './urls';
import contentCss from '../../content/content.css?raw';

type TargetKind = 'post' | 'comment';

interface Pick {
  item: RedditMediaItem;
  /** Position within the post, used for {n} in the file name. */
  index: number;
}

let started = false;
let lastContextTarget: Element | null = null;
let lastHovered: Element | null = null;
let bulkRunning = false;

// Each post is resolved once per tab. Failed JSON requests are not retried
// for a while, so a click never turns into a burst of requests to Reddit.
const mediaCache = new BoundedMap<string, RedditPostMedia>(400);
const jsonFailures = new BoundedMap<string, number>(400);
const inflight = new Map<string, Promise<RedditPostMedia | null>>();
const JSON_RETRY_MS = 30_000;
const DOM_WAIT_MS = 3000;
const BULK_CONCURRENCY = 2;

// ---------------------------------------------------------------------------
// Logging and messages
// ---------------------------------------------------------------------------

function debugLog(...args: unknown[]): void {
  if (getSettings().debugLogging) console.info('[RDT]', ...args);
}

function notify(message: string, kind: ToastKind = 'error'): void {
  if (kind === 'error' && !getSettings().showErrorAlerts) return;
  showToast(message, kind);
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /context invalidated/i.test(message) ? t('errorReload') : t('errorFailed', message);
}

// ---------------------------------------------------------------------------
// Resolving media
// ---------------------------------------------------------------------------

async function fetchPostJson(post: HTMLElement, postId: string): Promise<RedditPostMedia | null> {
  const failedAt = jsonFailures.get(postId);
  if (failedAt && Date.now() - failedAt < JSON_RETRY_MS) return null;

  const permalink = getPermalink(post);
  if (!permalink) return null;
  // Same origin as the page (old.reddit.com included), so cookies and CORS work.
  const url = new URL(new URL(permalink).pathname, window.location.origin);
  url.pathname = url.pathname.replace(/\/?$/, '.json');
  url.searchParams.set('raw_json', '1');

  try {
    const response = await fetch(url.toString(), {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const json = postFromPayload(await response.json());
    const media = json ? postMediaFromJson(json, postId) : null;
    debugLog('post json', postId, media);
    return media;
  } catch (error) {
    debugLog('post json failed', postId, error);
    jsonFailures.set(postId, Date.now());
    return null;
  }
}

async function waitForDom<T>(read: () => T | null, timeoutMs = DOM_WAIT_MS): Promise<T | null> {
  const start = performance.now();
  for (;;) {
    const found = read();
    if (found || performance.now() - start >= timeoutMs) return found;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

async function resolveUncached(post: HTMLElement, postId: string): Promise<RedditPostMedia | null> {
  const fromJson = await fetchPostJson(post, postId);
  if (fromJson) return fromJson;

  // JSON unavailable (quarantined subreddit, rate limit, …): read the page.
  const embeds = collectEmbedMedia(post);
  if (embeds.length > 0) {
    return { postId, author: getAuthor(post), ...getPostInfo(post), kind: 'post', media: embeds };
  }
  return waitForDom(() => collectPostMediaFromDom(post));
}

async function resolveTarget(element: HTMLElement, kind: TargetKind): Promise<RedditPostMedia | null> {
  if (kind === 'comment') return waitForDom(() => collectCommentMedia(element), 1500);

  const postId = getPostId(element);
  if (!postId) return null;
  const cached = mediaCache.get(postId);
  if (cached) return cached;

  let pending = inflight.get(postId);
  if (!pending) {
    pending = resolveUncached(element, postId).finally(() => inflight.delete(postId));
    inflight.set(postId, pending);
  }
  const media = await pending;
  if (media) mediaCache.set(postId, media);
  return media;
}

function historyKey(data: RedditPostMedia): string {
  return data.kind === 'comment' ? `t1_${data.postId}` : data.postId;
}

// ---------------------------------------------------------------------------
// Downloading
// ---------------------------------------------------------------------------

function withQuality(item: RedditMediaItem, settings: Settings): RedditMediaItem {
  if (item.type !== 'photo' || settings.photoQuality !== 'original') return item;
  return { ...item, url: originalImageUrl(item.url) };
}

function isRedditVideo(item: RedditMediaItem): boolean {
  return item.type === 'video' && (!!item.dashUrl || !!item.audioUrls);
}

interface DownloadOutcome {
  results: DownloadResult[];
}

/** Downloads the picked items. Errors are reported unless `quiet`. */
async function downloadPicks(
  data: RedditPostMedia,
  picks: Pick[],
  onProgress?: (fraction: number) => void,
  quiet = false,
): Promise<DownloadOutcome> {
  const settings = getSettings();
  const total = data.media.length;
  const subfolder = folderFor(data, settings.subfolder);
  const saveAs = settings.saveAs;
  const prepared = picks.map(({ item, index }) => {
    const ready = withQuality(item, settings);
    return { item: ready, filename: filenameFor(data, ready, index, total, settings.filenameTemplate) };
  });

  const results: DownloadResult[] = [];
  const zippable = prepared.every(({ item }) => !isRedditVideo(item) && !needsResolution(item.url));

  if (settings.galleryAsZip && prepared.length > 1 && zippable) {
    const filename = `${postBaseName(data, settings.filenameTemplate)}.zip`;
    debugLog('zip', filename, prepared);
    results.push(
      await runJob(
        { kind: 'zip', files: prepared.map(({ item, filename: name }) => ({ url: item.url, name })), filename, subfolder, saveAs },
        onProgress,
      ),
    );
  } else {
    let done = 0;
    for (const { item, filename } of prepared) {
      const step = (fraction: number) => onProgress?.((done + fraction) / prepared.length);
      debugLog('download', filename, item);
      const result = isRedditVideo(item)
        ? await runJob(
            {
              kind: 'video',
              videoUrl: item.url,
              audioUrls: item.audioUrls ?? [],
              dashUrl: item.dashUrl,
              hasAudio: item.hasAudio,
              quality: settings.videoQuality,
              filename,
              subfolder,
              saveAs,
            },
            step,
          )
        : await requestDownload({ url: item.url, filename, subfolder, saveAs });
      results.push(result);
      done += 1;
      onProgress?.(done / prepared.length);
    }
  }

  const saved = results.filter((result) => result.ok);
  if (saved.length > 0 && settings.saveMetadata) {
    const json = metadataFor(data, saved.map((result) => result.filename));
    await requestDownload({
      url: `data:application/json;charset=utf-8,${encodeURIComponent(json)}`,
      filename: sanitizeFilename(`${postBaseName(data, settings.filenameTemplate)}.json`),
      subfolder,
      saveAs: false,
    });
  }
  if (saved.length > 0 && settings.rememberDownloads) {
    void markDownloaded([historyKey(data)]).catch((error) => debugLog('history not saved', error));
  }

  const failures = results.filter((result) => !result.ok);
  if (failures.length > 0 && !quiet) {
    const lines = failures.map((failure) => `• ${failure.filename}: ${failure.error ?? '?'}`);
    notify(`${t('errorSomeFailed', [String(failures.length), String(results.length)])}\n${lines.join('\n')}`);
  }
  return { results };
}

function allPicks(data: RedditPostMedia): Pick[] {
  return data.media.map((item, index) => ({ item, index }));
}

function menuEntries(data: RedditPostMedia, run: (picks: Pick[]) => void): MenuEntry[] {
  const entries: MenuEntry[] = [];
  if (data.media.length > 1) {
    entries.push({ label: t('menuAll', String(data.media.length)), onSelect: () => run(allPicks(data)) });
  }
  data.media.forEach((item, index) => {
    const label = t(item.type === 'video' ? 'menuVideo' : 'menuPhoto', String(index + 1));
    entries.push({
      label: item.caption ? `${label} – ${item.caption.slice(0, 40)}` : label,
      thumbnailUrl: item.thumbnailUrl ?? (item.type === 'photo' ? item.url : undefined),
      onSelect: () => run([{ item, index }]),
    });
  });
  return entries;
}

function succeeded(outcome: DownloadOutcome): boolean {
  return outcome.results.length > 0 && outcome.results.every((result) => result.ok);
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

function buttonLabels() {
  return {
    idle: t('buttonText'),
    loading: t('buttonLoading'),
    ok: t('buttonDone'),
    error: t('buttonError'),
  };
}

function markButtonDownloaded(btn: HTMLButtonElement): void {
  setButtonState(btn, 'ok');
  btn.title = t('buttonAlreadyDownloaded');
}

function restoreIdleState(btn: HTMLButtonElement): void {
  const key = btn.closest<HTMLElement>('.rdt-btn-wrap')?.dataset.rdtKey;
  if (key && getSettings().rememberDownloads && isDownloaded(key)) markButtonDownloaded(btn);
  else setButtonState(btn, 'idle');
}

function runWithButton(btn: HTMLButtonElement, task: () => Promise<boolean | 'idle'>): void {
  setButtonState(btn, 'loading');
  btn.disabled = true;
  task()
    .then((outcome) => {
      btn.disabled = false;
      if (outcome === 'idle') restoreIdleState(btn);
      else setButtonState(btn, outcome ? 'ok' : 'error');
      if (outcome === false) window.setTimeout(() => restoreIdleState(btn), 4000);
    })
    .catch((error: unknown) => {
      console.error('[RDT] download failed', error);
      btn.disabled = false;
      setButtonState(btn, 'error');
      notify(errorMessage(error));
    });
}

/** Runs a download that has no button of its own (shortcut, context menu). */
function runWithToast(task: () => Promise<boolean | 'idle'>): void {
  const toast = showToast(t('toastStarted'), 'info', 0);
  task()
    .then((outcome) => {
      if (outcome === true) toast.update(t('toastDone'), 'success');
      else toast.dismiss();
    })
    .catch((error: unknown) => {
      toast.dismiss();
      console.error('[RDT] download failed', error);
      notify(errorMessage(error));
    });
}

/**
 * Click downloads everything; Shift+click and right-click open a menu to
 * choose single files of galleries.
 */
function bindButton(btn: HTMLButtonElement, element: HTMLElement, kind: TargetKind): void {
  const progress = (fraction: number) => setButtonProgress(btn, fraction);
  const resolve = async () => {
    const data = await resolveTarget(element, kind);
    if (!data) notify(t('errorNoMedia'));
    return data;
  };

  const openMenu = () =>
    runWithButton(btn, async () => {
      const data = await resolve();
      if (!data) return false;
      showMenu(
        btn,
        menuEntries(data, (picks) => runWithButton(btn, async () => succeeded(await downloadPicks(data, picks, progress)))),
      );
      return 'idle';
    });

  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (btn.disabled) return;
    if (event.shiftKey) {
      openMenu();
      return;
    }
    runWithButton(btn, async () => {
      const data = await resolve();
      if (!data) return false;
      return succeeded(await downloadPicks(data, allPicks(data), progress));
    });
  });
  btn.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!btn.disabled) openMenu();
  });
}

function findMoreButton(actionBar: HTMLElement): HTMLElement | null {
  return (
    Array.from(actionBar.querySelectorAll<HTMLElement>('button, a')).find((element) => {
      const label = [element.getAttribute('aria-label'), element.getAttribute('title'), element.getAttribute('id')]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return /overflow|more|mais|options|opções|opcoes/.test(label);
    }) ?? null
  );
}

function insertIntoBar(actionBar: HTMLElement, wrap: HTMLElement, besideSlot = false): void {
  // shreddit-comment renders only slotted children: join the action row's slot.
  const slot = actionBar.getAttribute('slot');
  if (besideSlot && slot && actionBar.parentElement) {
    wrap.slot = slot;
    actionBar.after(wrap);
    return;
  }
  const more = findMoreButton(actionBar);
  if (more) {
    let child: HTMLElement = more;
    while (child.parentElement && child.parentElement !== actionBar) child = child.parentElement;
    actionBar.insertBefore(wrap, child);
    return;
  }
  actionBar.appendChild(wrap);
}

function createWrap(element: HTMLElement, kind: TargetKind, key: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = `rdt-btn-wrap rdt-btn-wrap--${kind}`;
  wrap.dataset.rdtKey = key;
  wrap.dataset.rdtKind = kind;
  const btn = createDownloadButton(t(kind === 'post' ? 'buttonLabel' : 'commentButtonLabel'), buttonLabels(), kind === 'comment');
  if (getSettings().rememberDownloads && isDownloaded(key)) markButtonDownloaded(btn);
  bindButton(btn, element, kind);
  wrap.appendChild(btn);
  // The card is covered by a link to the post: keep clicks on the button.
  for (const type of ['pointerdown', 'mousedown', 'mouseup', 'auxclick'] as const) {
    wrap.addEventListener(type, (event) => event.stopPropagation());
  }
  liveWraps.add(wrap);
  return wrap;
}

// Every button we created, including those inside Reddit's shadow roots,
// which document.querySelectorAll cannot see.
const liveWraps = new Set<HTMLElement>();

function allWraps(): HTMLElement[] {
  for (const wrap of liveWraps) if (!wrap.isConnected) liveWraps.delete(wrap);
  return Array.from(liveWraps);
}

function ownWrap(element: HTMLElement, kind: TargetKind): HTMLElement | null {
  const selector = `.rdt-btn-wrap[data-rdt-kind="${kind}"]`;
  const wraps = [
    ...Array.from(element.querySelectorAll<HTMLElement>(selector)),
    ...Array.from(element.shadowRoot?.querySelectorAll<HTMLElement>(selector) ?? []),
  ];
  if (kind === 'post') return wraps[0] ?? null;
  // Comments contain their replies: only a button outside them counts.
  return wraps.find((wrap) => wrap.closest(COMMENT_SELECTOR) === element) ?? null;
}

function hasOwnButton(element: HTMLElement, kind: TargetKind): boolean {
  return !!ownWrap(element, kind);
}

function ownButton(element: HTMLElement, kind: TargetKind): HTMLButtonElement | null {
  return ownWrap(element, kind)?.querySelector<HTMLButtonElement>('.rdt-btn') ?? null;
}

/** Page styles do not reach into shadow roots: give each root its own copy. */
function ensureShadowStyles(root: ShadowRoot): void {
  if (root.querySelector('style[data-rdt-style]')) return;
  const style = document.createElement('style');
  style.dataset.rdtStyle = '1';
  style.textContent = contentCss;
  root.appendChild(style);
}

function isRendered(element: HTMLElement): boolean {
  return element.getClientRects().length > 0;
}

/**
 * The current layout draws the vote/comment/share row inside shreddit-post's
 * shadow DOM. Try, in order: the slot of a light-DOM control shown in that
 * row (share first), then the open shadow root next to share or comments.
 * A slot only shows its content when the post's template renders it (the
 * award slot is missing on some posts), so each place is checked before it
 * is kept: an element in an unrendered slot has no layout boxes.
 */
function placeInShredditRow(post: HTMLElement, wrap: HTMLElement): string | null {
  // A post that is not laid out (hidden route, collapsed) cannot be checked.
  const verify = isRendered(post);
  const keep = (place: string): string | null => {
    if (!verify || isRendered(wrap)) return place;
    wrap.remove();
    wrap.removeAttribute('slot');
    return null;
  };

  const slotted = Array.from(post.children).filter(
    (child) => child !== wrap && /share|award|comment/i.test(child.getAttribute('slot') ?? ''),
  );
  slotted.sort((a, b) => Number(/share/i.test(b.getAttribute('slot')!)) - Number(/share/i.test(a.getAttribute('slot')!)));
  debugLog('row slots', getPostId(post), slotted.map((child) => `${child.tagName.toLowerCase()}[slot=${child.getAttribute('slot')}]`));
  for (const anchor of slotted) {
    wrap.slot = anchor.getAttribute('slot')!;
    anchor.after(wrap);
    const placed = keep(`slot:${wrap.slot}`);
    if (placed) return placed;
  }

  const root = post.shadowRoot;
  if (!root) return null;
  const controls = [
    root.querySelector<HTMLElement>('slot[name*="share" i]'),
    root.querySelector<HTMLElement>('[data-post-click-location="share"], shreddit-post-share-button'),
    root.querySelector<HTMLElement>('[name="comments-action-button"], [data-post-click-location="comments-button"]'),
  ].filter((control): control is HTMLElement => !!control);
  for (const control of controls) {
    // Controls are often wrapped in a tracker element: step out to the row's child.
    let item: HTMLElement = control;
    while (item.parentElement && item.parentElement.children.length === 1) item = item.parentElement;
    ensureShadowStyles(root);
    item.after(wrap);
    const placed = keep('shadow');
    if (placed) return placed;
  }
  return null;
}

function injectPostButton(post: HTMLElement): void {
  // Crossposts render a post inside another: the outer one gets the button.
  if (post.parentElement?.closest(POST_SELECTOR)) return;
  if (hasOwnButton(post, 'post')) return;
  const postId = getPostId(post);
  if (!postId) return;
  if (getSettings().buttonMode === 'media' && !postLooksLikeMedia(post)) return;

  const wrap = createWrap(post, 'post', postId);
  const placed = post.matches('shreddit-post') ? placeInShredditRow(post, wrap) : null;
  if (placed) {
    debugLog('button placed', postId, placed);
    return;
  }
  const actionBar = findActionBar(post);
  if (actionBar) {
    insertIntoBar(actionBar, wrap);
    debugLog('button placed', postId, 'action bar', actionBar);
    return;
  }
  debugLog('button placed', postId, 'bottom bar (no action row found)', post);
  let bottom = post.querySelector<HTMLElement>(':scope > .rdt-bottom-bar');
  if (!bottom) {
    bottom = document.createElement('div');
    bottom.className = 'rdt-bottom-bar';
    post.appendChild(bottom);
  }
  bottom.appendChild(wrap);
}

function injectCommentButton(comment: HTMLElement): void {
  if (hasOwnButton(comment, 'comment') || !commentHasMedia(comment)) return;
  const commentId = getCommentId(comment);
  if (!commentId) return;
  const actionBar = findCommentActionBar(comment);
  if (!actionBar) return;
  insertIntoBar(actionBar, createWrap(comment, 'comment', `t1_${commentId}`), true);
}

// ---------------------------------------------------------------------------
// Context menu, keyboard shortcut and bulk download
// ---------------------------------------------------------------------------

function sameFile(a: string, b: string): boolean {
  try {
    const name = (url: string) => new URL(url).pathname.split('/').pop()?.replace(/\.[a-z0-9]+$/i, '') ?? url;
    return name(a) === name(b);
  } catch {
    return a === b;
  }
}

function downloadTarget(target: { element: HTMLElement; kind: TargetKind } | null, srcUrl?: string): void {
  if (!target) {
    notify(t('errorNoTarget'));
    return;
  }
  const btn = ownButton(target.element, target.kind);
  const task = async () => {
    const data = await resolveTarget(target.element, target.kind);
    if (!data) {
      notify(t('errorNoMedia'));
      return false;
    }
    const match = srcUrl ? data.media.findIndex((item) => sameFile(item.url, srcUrl) || (item.thumbnailUrl && sameFile(item.thumbnailUrl, srcUrl))) : -1;
    const picks = match >= 0 ? [{ item: data.media[match], index: match }] : allPicks(data);
    return succeeded(await downloadPicks(data, picks, btn ? (fraction) => setButtonProgress(btn, fraction) : undefined));
  };
  if (btn && !btn.disabled) runWithButton(btn, task);
  else runWithToast(task);
}

/** The post under the pointer, or the one taking most of the viewport. */
function shortcutTarget(): { element: HTMLElement; kind: TargetKind } | null {
  const hovered = closestTarget(lastHovered);
  if (hovered) return hovered;
  let best: HTMLElement | null = null;
  let bestArea = 0;
  for (const post of Array.from(document.querySelectorAll<HTMLElement>(POST_SELECTOR))) {
    const rect = post.getBoundingClientRect();
    const visible = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
    const area = visible * Math.max(0, rect.width);
    if (area > bestArea) {
      bestArea = area;
      best = post;
    }
  }
  return best ? { element: best, kind: 'post' } : null;
}

function topLevelPosts(): HTMLElement[] {
  const seen = new Set<string>();
  return Array.from(document.querySelectorAll<HTMLElement>(POST_SELECTOR))
    .filter((post) => !post.parentElement?.closest(POST_SELECTOR))
    .filter((post) => {
      const id = getPostId(post);
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}

async function bulkDownload(): Promise<void> {
  const settings = getSettings();
  const posts = topLevelPosts().filter((post) => !(settings.bulkSkipDownloaded && isDownloaded(getPostId(post)!)));
  if (posts.length === 0) {
    notify(t('bulkNothing'), 'info');
    return;
  }
  bulkRunning = true;
  const toast = showToast(t('bulkProgress', ['0', String(posts.length)]), 'info', 0);
  let done = 0;
  let files = 0;
  let failed = 0;
  let empty = 0;
  const queue = posts.slice();

  const worker = async () => {
    for (let post = queue.shift(); post; post = queue.shift()) {
      const btn = ownButton(post, 'post');
      if (btn) setButtonState(btn, 'loading');
      try {
        const data = await resolveTarget(post, 'post');
        if (!data) {
          empty += 1;
          if (btn) restoreIdleState(btn);
        } else {
          const outcome = await downloadPicks(data, allPicks(data), undefined, true);
          files += outcome.results.filter((result) => result.ok).length;
          failed += outcome.results.filter((result) => !result.ok).length;
          if (btn) setButtonState(btn, succeeded(outcome) ? 'ok' : 'error');
        }
      } catch (error) {
        failed += 1;
        debugLog('bulk item failed', error);
        if (btn) setButtonState(btn, 'error');
      }
      done += 1;
      toast.update(t('bulkProgress', [String(done), String(posts.length)]));
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(BULK_CONCURRENCY, posts.length) }, worker));
  } finally {
    bulkRunning = false;
  }
  toast.update(
    t('bulkDone', [String(files), String(posts.length - empty), String(failed)]),
    failed > 0 ? 'error' : 'success',
  );
}

function bindExtensionMessages(): void {
  document.addEventListener('contextmenu', (event) => (lastContextTarget = event.target as Element), true);
  document.addEventListener('mouseover', (event) => (lastHovered = event.target as Element), { passive: true, capture: true });
  try {
    chrome.runtime.onMessage.addListener(
      (message: { type?: string; srcUrl?: string }, _sender, sendResponse: (response: unknown) => void) => {
        if (message?.type === MSG_CONTEXT_DOWNLOAD) downloadTarget(closestTarget(lastContextTarget), message.srcUrl);
        else if (message?.type === MSG_COMMAND_DOWNLOAD) downloadTarget(shortcutTarget());
        else if (message?.type === MSG_BULK_COUNT) {
          const posts = topLevelPosts();
          sendResponse({
            count: posts.length,
            pending: posts.filter((post) => !isDownloaded(getPostId(post)!)).length,
            running: bulkRunning,
          });
        } else if (message?.type === MSG_BULK_DOWNLOAD) {
          if (bulkRunning) {
            sendResponse({ ok: false, running: true });
            return;
          }
          void bulkDownload().catch((error) => notify(errorMessage(error)));
          sendResponse({ ok: true });
        }
      },
    );
  } catch {
    // Extension context invalidated.
  }
}

// ---------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------

function scan(): void {
  const posts = Array.from(document.querySelectorAll<HTMLElement>(POST_SELECTOR));
  posts.sort((a, b) => getDepth(a) - getDepth(b)).forEach(injectPostButton);
  if (getSettings().commentButtons) {
    document.querySelectorAll<HTMLElement>(COMMENT_SELECTOR).forEach(injectCommentButton);
  }
}

let scanTimer: number | undefined;
function scheduleScan(delayMs = 300): void {
  if (scanTimer !== undefined) return;
  scanTimer = window.setTimeout(() => {
    scanTimer = undefined;
    scan();
  }, delayMs);
}

function startObserver(): void {
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of Array.from(mutation.addedNodes)) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        // Our own buttons, toasts and menus must not trigger scans of their own.
        if ((node as Element).matches('.rdt-btn-wrap, .rdt-toasts, .rdt-toast, .rdt-menu, .rdt-bottom-bar')) continue;
        scheduleScan();
        return;
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  scan();
}

function onSettingsChanged(settings: Settings, previous: Settings): void {
  if (
    settings.buttonMode === previous.buttonMode &&
    settings.commentButtons === previous.commentButtons &&
    settings.rememberDownloads === previous.rememberDownloads
  ) {
    return;
  }
  allWraps().forEach((wrap) => wrap.remove());
  document.querySelectorAll('.rdt-bottom-bar').forEach((element) => element.remove());
  scheduleScan(0);
}

// History changes in another tab (or "clear history" in the popup) update
// the buttons that are idle or marked here.
function onHistoryChanged(): void {
  const remember = getSettings().rememberDownloads;
  allWraps().forEach((wrap) => {
    const btn = wrap.querySelector<HTMLButtonElement>('.rdt-btn');
    if (!btn || btn.disabled || btn.classList.contains('rdt-btn--loading') || btn.classList.contains('rdt-btn--error')) return;
    if (remember && isDownloaded(wrap.dataset.rdtKey!)) markButtonDownloaded(btn);
    else setButtonState(btn, 'idle');
  });
}

export function initRedditModule(): void {
  if (started) return;
  if (!document.body) {
    window.setTimeout(initRedditModule, 100);
    return;
  }
  started = true;
  bindExtensionMessages();
  void Promise.all([watchSettings(onSettingsChanged), watchHistory(onHistoryChanged)]).finally(startObserver);
}
