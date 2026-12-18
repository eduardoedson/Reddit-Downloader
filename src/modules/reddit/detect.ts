// Finds posts, comments and their action bars in the three Reddit layouts:
// the current one (shreddit web components), the 2018 React one, and
// old.reddit.com.

export const POST_SELECTOR = [
  'shreddit-post',
  'article[data-testid="post-container"]',
  'div[data-testid="post-container"]',
  'div.thing.link[data-fullname^="t3_"]',
].join(', ');

export const COMMENT_SELECTOR = ['shreddit-comment', 'div.thing.comment[data-fullname^="t1_"]'].join(', ');

const ID_PATTERN = /^[a-z0-9]+$/i;

export function isOldReddit(element: Element): boolean {
  return element.matches('div.thing');
}

function idFromFullname(value: string | null | undefined, prefix: 't1' | 't3'): string | null {
  if (!value) return null;
  const match = value.match(new RegExp(`${prefix}_([a-z0-9]+)`, 'i'));
  return match?.[1] ?? null;
}

function idFromPermalink(value: string | null | undefined): string | null {
  return value?.match(/\/comments\/([a-z0-9]+)(?:\/|$)/i)?.[1] ?? null;
}

export function getPostId(post: HTMLElement): string | null {
  const fullname =
    post.getAttribute('data-fullname') ||
    post.getAttribute('thingid') ||
    post.getAttribute('thing-id') ||
    post.getAttribute('id');
  const fromFullname = idFromFullname(fullname, 't3');
  if (fromFullname) return fromFullname;

  const thingId = post.getAttribute('thingid');
  if (thingId && ID_PATTERN.test(thingId)) return thingId;

  const fromPermalink = idFromPermalink(
    post.getAttribute('permalink') || post.getAttribute('data-permalink') || post.getAttribute('content-href'),
  );
  if (fromPermalink) return fromPermalink;

  for (const link of Array.from(post.querySelectorAll<HTMLAnchorElement>('a[href*="/comments/"]'))) {
    const id = idFromPermalink(link.getAttribute('href'));
    if (id) return id;
  }
  return null;
}

export function getCommentId(comment: HTMLElement): string | null {
  return idFromFullname(comment.getAttribute('thingid') || comment.getAttribute('data-fullname'), 't1');
}

export function getPermalink(post: HTMLElement): string | null {
  const direct = post.getAttribute('permalink') || post.getAttribute('data-permalink') || post.getAttribute('content-href');
  if (direct?.includes('/comments/')) return new URL(direct, window.location.origin).toString();

  for (const link of Array.from(post.querySelectorAll<HTMLAnchorElement>('a[href*="/comments/"]'))) {
    const href = link.getAttribute('href');
    if (href) return new URL(href, window.location.origin).toString();
  }

  const postId = getPostId(post);
  return postId ? `${window.location.origin}/comments/${postId}/` : null;
}

export function getAuthor(element: HTMLElement): string {
  const direct = element.getAttribute('author') || element.getAttribute('data-author') || element.getAttribute('author-name');
  if (direct) return direct.replace(/^u\//i, '');

  for (const link of Array.from(element.querySelectorAll<HTMLAnchorElement>('a[href*="/user/"], a[href*="/u/"]'))) {
    const match = (link.getAttribute('href') || '').match(/\/(?:user|u)\/([^/?#]+)/i);
    if (match) return decodeURIComponent(match[1]);
  }
  return 'reddit';
}

export interface DomPostInfo {
  subreddit?: string;
  title?: string;
  createdUtc?: number;
}

/** Metadata the page already shows, used when the JSON is unavailable. */
export function getPostInfo(post: HTMLElement): DomPostInfo {
  const subreddit =
    post.getAttribute('subreddit-name') ||
    post.getAttribute('data-subreddit') ||
    post.getAttribute('subreddit-prefixed-name')?.replace(/^r\//i, '') ||
    undefined;
  const title =
    post.getAttribute('post-title') ||
    post.querySelector('a.title, [slot="title"], h1, h3')?.textContent?.trim() ||
    undefined;

  let createdUtc: number | undefined;
  const timestamp = post.getAttribute('created-timestamp');
  const oldTimestamp = post.getAttribute('data-timestamp');
  if (timestamp && !Number.isNaN(Date.parse(timestamp))) createdUtc = Date.parse(timestamp) / 1000;
  else if (oldTimestamp && /^\d+$/.test(oldTimestamp)) createdUtc = Number(oldTimestamp) / 1000;

  return { subreddit, title, createdUtc };
}

const MEDIA_DOMAIN = /(^|\.)(redd\.it|redditmedia\.com|imgur\.com|redgifs\.com|giphy\.com|streamable\.com)$/i;

function hasMediaDomain(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    return MEDIA_DOMAIN.test(new URL(value, 'https://www.reddit.com').hostname);
  } catch {
    return MEDIA_DOMAIN.test(value);
  }
}

/**
 * Whether the post shows media, without fetching anything. Used by the
 * "only posts with media" mode. Embeds (RedGifs, Streamable, Imgur) are
 * "link" posts whose player is drawn late or inside shadow DOM, so the link
 * target and domain count as much as the markup.
 */
export function postLooksLikeMedia(post: HTMLElement): boolean {
  if (isOldReddit(post)) {
    if (hasMediaDomain(post.getAttribute('data-domain')) || hasMediaDomain(post.getAttribute('data-url'))) return true;
    if (post.getAttribute('data-is-gallery') === 'true') return true;
    return !!post.querySelector('.expando video, .expando img, .media-gallery, .expando iframe');
  }

  const type = (post.getAttribute('post-type') || '').toLowerCase();
  if (/image|gallery|video|gif|multi_media|embed/.test(type)) return true;
  if (
    hasMediaDomain(post.getAttribute('domain')) ||
    hasMediaDomain(post.getAttribute('content-href')) ||
    hasMediaDomain(post.getAttribute('url'))
  ) {
    return true;
  }
  return !!post.querySelector(
    [
      'shreddit-player',
      'shreddit-player-2',
      'shreddit-embed',
      'gallery-carousel',
      'video',
      'iframe[src*="redgifs"]',
      'iframe[src*="streamable"]',
      'iframe[src*="imgur"]',
      'iframe[src*="giphy"]',
      '[slot="post-media-container"] img',
      'img[src*="i.redd.it"]',
      'img[src*="preview.redd.it"]',
    ].join(', '),
  );
}

function labelOf(element: Element): string {
  return [element.textContent, element.getAttribute('aria-label'), element.getAttribute('title'), element.getAttribute('data-post-click-location')]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export function findActionBar(post: HTMLElement): HTMLElement | null {
  const selectors = isOldReddit(post)
    ? [':scope > .entry .flat-list.buttons']
    : [
        'shreddit-post-action-row',
        '[slot="actionRow"]',
        '[slot="action-row"]',
        '[data-testid="post-action-bar"]',
        '[data-testid="post-footer"]',
        '[slot="footer"]',
      ];
  for (const selector of selectors) {
    const found = post.querySelector<HTMLElement>(selector);
    if (found) return found;
  }

  // Layout-independent fallback: the parent of the comments/share control.
  // data-post-click-location does not depend on the page language.
  const control = Array.from(post.querySelectorAll<HTMLElement>('button, a')).find((element) =>
    /comments-button|share|comment/.test(labelOf(element)),
  );
  return control?.parentElement ?? null;
}

export function findCommentActionBar(comment: HTMLElement): HTMLElement | null {
  if (isOldReddit(comment)) return comment.querySelector<HTMLElement>(':scope > .entry .flat-list.buttons');
  return (
    comment.querySelector<HTMLElement>(':scope > shreddit-comment-action-row') ??
    comment.querySelector<HTMLElement>(':scope > [slot="actionRow"]')
  );
}

/** The comment's own body, without its replies. */
export function commentBody(comment: HTMLElement): HTMLElement | null {
  if (isOldReddit(comment)) return comment.querySelector<HTMLElement>(':scope > .entry .usertext-body');
  return (
    comment.querySelector<HTMLElement>(':scope > [slot="comment"]') ??
    comment.querySelector<HTMLElement>(':scope > div[id$="-comment-rtjson-content"]')
  );
}

/** The element a context-menu click or the pointer is over, as a post or comment. */
export function closestTarget(element: Element | null): { element: HTMLElement; kind: 'post' | 'comment' } | null {
  if (!element) return null;
  const comment = element.closest<HTMLElement>(COMMENT_SELECTOR);
  const post = element.closest<HTMLElement>(POST_SELECTOR);
  // A comment inside a post page is nested in neither; prefer the innermost.
  if (comment && (!post || post.contains(comment))) return { element: comment, kind: 'comment' };
  if (post) return { element: post, kind: 'post' };
  return null;
}

export function getDepth(element: HTMLElement): number {
  let depth = 0;
  for (let current: HTMLElement | null = element; current; current = current.parentElement) depth += 1;
  return depth;
}
