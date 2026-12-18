// Media read from the page itself: the fallback when the post JSON cannot be
// fetched, and the only source for comments.
import { commentBody, getAuthor, getCommentId, getPostId, getPostInfo } from './detect';
import type { RedditMediaItem, RedditPostMedia } from './types';
import {
  isLikelyPhotoUrl,
  isLikelyVideoUrl,
  isRedditMediaHost,
  normalizeExternalDirectUrl,
  normalizeMediaUrl,
  normalizeRedgifsUrl,
  normalizeStreamableUrl,
  redditAudioCandidates,
} from './urls';

function pageUrl(raw: string | null | undefined): string | null {
  return normalizeMediaUrl(raw, window.location.origin);
}

function srcsetUrls(srcset: string | null | undefined): string[] {
  if (!srcset) return [];
  return srcset
    .split(',')
    .map((part) => part.trim().split(/\s+/)[0])
    .map((url) => pageUrl(url))
    .filter((url): url is string => !!url);
}

function mediaRoot(post: HTMLElement): HTMLElement {
  const selectors = [
    '[slot="post-media-container"]',
    '[data-testid="post-image"]',
    '[data-testid="post-video"]',
    'shreddit-player-2',
    'shreddit-player',
    'gallery-carousel',
    ':scope > .expando',
    ':scope > .entry .expando',
  ];
  for (const selector of selectors) {
    const root = post.querySelector<HTMLElement>(selector);
    if (root) return root;
  }
  return post;
}

class MediaSet {
  private readonly items = new Map<string, RedditMediaItem>();

  add(raw: string | null | undefined, type: 'video' | 'photo', extra: Partial<RedditMediaItem> = {}): void {
    const url = pageUrl(raw);
    if (!url) return;
    const external = normalizeExternalDirectUrl(url);
    const finalUrl = external?.url ?? url;
    if (!external && !isRedditMediaHost(url)) return;
    if (this.items.has(finalUrl)) return;
    const item: RedditMediaItem = { url: finalUrl, type: external?.type ?? type, ...extra };
    if (item.type === 'video' && new URL(finalUrl).hostname === 'v.redd.it') item.audioUrls = redditAudioCandidates(finalUrl);
    this.items.set(finalUrl, item);
  }

  addResolvable(raw: string | null | undefined): void {
    const url = normalizeRedgifsUrl(raw) ?? normalizeStreamableUrl(raw);
    if (url && !this.items.has(url)) this.items.set(url, { url, type: 'video' });
  }

  values(): RedditMediaItem[] {
    return Array.from(this.items.values());
  }
}

function isSavableImage(url: string): boolean {
  return (isRedditMediaHost(url) && isLikelyPhotoUrl(url)) || !!normalizeExternalDirectUrl(url);
}

function bestImageUrl(image: HTMLImageElement): string | null {
  // srcset lists the widths in ascending order: the last one is the largest.
  const fromSrcset = srcsetUrls(image.getAttribute('srcset')).filter(isSavableImage);
  if (fromSrcset.length > 0) return fromSrcset[fromSrcset.length - 1];
  return (
    [image.getAttribute('src'), image.getAttribute('data-src'), image.getAttribute('data-lazy-src')]
      .map((raw) => pageUrl(raw))
      .find((url): url is string => !!url && isSavableImage(url)) ?? null
  );
}

function collectVideos(root: HTMLElement, set: MediaSet): void {
  for (const video of Array.from(root.querySelectorAll<HTMLVideoElement>('video'))) {
    const candidates = [
      video.getAttribute('src'),
      video.getAttribute('data-src'),
      ...Array.from(video.querySelectorAll('source')).map((source) => source.getAttribute('src')),
    ];
    for (const candidate of candidates) {
      const url = pageUrl(candidate);
      if (url && isLikelyVideoUrl(url) && !url.endsWith('.m3u8') && !url.endsWith('.mpd')) {
        set.add(url, 'video');
        break;
      }
    }
  }
  for (const element of Array.from(root.querySelectorAll<HTMLElement>('shreddit-player, shreddit-player-2'))) {
    for (const attribute of ['src', 'fallback-url', 'data-src', 'url']) {
      const url = pageUrl(element.getAttribute(attribute));
      if (!url || !isLikelyVideoUrl(url)) continue;
      // The player usually points at the HLS playlist; the MP4 rendition
      // next to it is what can be saved.
      if (/\.m3u8$|\.mpd$/i.test(new URL(url).pathname) && new URL(url).hostname === 'v.redd.it') {
        const dashUrl = new URL('DASHPlaylist.mpd', url).toString();
        set.add(new URL('DASH_720.mp4', url).toString(), 'video', { dashUrl });
      } else {
        set.add(url, 'video');
      }
    }
  }
}

function collectEmbeds(root: HTMLElement, set: MediaSet): void {
  for (const iframe of Array.from(root.querySelectorAll<HTMLIFrameElement>('iframe'))) set.addResolvable(iframe.getAttribute('src'));
  for (const link of Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'))) set.addResolvable(link.getAttribute('href'));
  for (const embed of Array.from(root.querySelectorAll<HTMLElement>('shreddit-embed'))) {
    const html = embed.getAttribute('html') ?? '';
    const match = html.match(/https?:\/\/(?:www\.)?(?:redgifs\.com\/(?:ifr|watch)|streamable\.com\/(?:e\/|o\/)?)[a-z0-9_-]+/i);
    set.addResolvable(match?.[0]);
  }
}

/** RedGifs/Streamable embeds win over Reddit's silent preview of the same clip. */
export function collectEmbedMedia(post: HTMLElement): RedditMediaItem[] {
  const set = new MediaSet();
  collectEmbeds(post, set);
  return set.values().slice(0, 1);
}

function collectImages(root: HTMLElement, set: MediaSet, gallery: boolean): void {
  for (const image of Array.from(root.querySelectorAll<HTMLImageElement>('img'))) {
    // Avatars, award icons and subreddit icons are small: skip them.
    const width = Number(image.getAttribute('width') || 0);
    if (width > 0 && width < 64) continue;
    if (image.closest('[slot="credit-bar"], faceplate-hovercard, .tagline, shreddit-comment-author-avatar')) continue;
    const url = bestImageUrl(image);
    if (url) set.add(url, 'photo', gallery ? { isGalleryItem: true } : {});
  }
  for (const link of Array.from(root.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    const url = pageUrl(link.getAttribute('href'));
    if (url && isSavableImage(url)) set.add(url, 'photo', gallery ? { isGalleryItem: true } : {});
  }
}

function pickKind(items: RedditMediaItem[]): RedditMediaItem[] {
  const videos = items.filter((item) => item.type === 'video');
  // A video post exposes the same clip under several URLs: keep one.
  if (videos.length > 0 && !items.some((item) => item.isGalleryItem)) return [videos[0]];
  return items;
}

export function collectPostMediaFromDom(post: HTMLElement): RedditPostMedia | null {
  const postId = getPostId(post);
  if (!postId) return null;

  const set = new MediaSet();
  const root = mediaRoot(post);
  collectEmbeds(root, set);
  collectVideos(root, set);
  if (set.values().length === 0) collectImages(root, set, !!post.querySelector('gallery-carousel, .media-gallery'));

  const media = pickKind(set.values());
  if (media.length === 0) return null;
  return { postId, author: getAuthor(post), ...getPostInfo(post), kind: 'post', media };
}

export function collectCommentMedia(comment: HTMLElement): RedditPostMedia | null {
  const commentId = getCommentId(comment);
  const body = commentBody(comment);
  if (!commentId || !body) return null;

  const set = new MediaSet();
  collectEmbeds(body, set);
  collectVideos(body, set);
  collectImages(body, set, true);

  const media = set.values();
  if (media.length === 0) return null;
  const post = comment.closest<HTMLElement>('shreddit-post, div.thing.link') ?? document.querySelector<HTMLElement>('shreddit-post');
  return {
    postId: commentId,
    author: getAuthor(comment),
    subreddit: post ? getPostInfo(post).subreddit : undefined,
    kind: 'comment',
    media: media.length === 1 ? [{ ...media[0], isGalleryItem: false }] : media,
  };
}

export function commentHasMedia(comment: HTMLElement): boolean {
  const body = commentBody(comment);
  if (!body) return false;
  return !!body.querySelector(
    'img[src*="redd.it"], img[src*="giphy.com"], img[src*="imgur.com"], video, iframe[src*="redgifs"], a[href*="i.redd.it"], a[href*="preview.redd.it"], a[href*="i.imgur.com"]',
  );
}
