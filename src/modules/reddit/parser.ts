// Reads the media of a post from Reddit's JSON (<permalink>.json). Pure: no
// network and no page DOM, so every case is covered by tests.
import type {
  RedditListingResponse,
  RedditMediaItem,
  RedditMediaMetadataJson,
  RedditPostJson,
  RedditPostMedia,
  RedditPreviewJson,
  RedditVideoJson,
} from './types';
import {
  decodeHtmlUrl,
  isLikelyPhotoUrl,
  isRedditMediaHost,
  normalizeExternalDirectUrl,
  normalizeMediaUrl,
  normalizeRedgifsUrl,
  normalizeStreamableUrl,
  redditAudioCandidates,
} from './urls';

/** The post object out of a /comments/<id>.json response (array or listing). */
export function postFromPayload(payload: unknown): RedditPostJson | null {
  if (!payload || typeof payload !== 'object') return null;
  if (!Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    if (record.error || record.reason) return null;
  }
  const listing = (Array.isArray(payload) ? payload[0] : payload) as RedditListingResponse | undefined;
  return listing?.data?.children?.[0]?.data ?? null;
}

function previewThumbnail(preview: RedditPreviewJson | null | undefined): string | undefined {
  const image = preview?.images?.[0];
  const raw = image?.resolutions?.[1]?.url ?? image?.resolutions?.[0]?.url ?? image?.source?.url;
  return normalizeMediaUrl(raw) ?? undefined;
}

function bestPreviewImage(preview: RedditPreviewJson | null | undefined): string | null {
  const image = preview?.images?.[0];
  if (!image) return null;
  return image.source?.url ?? image.resolutions?.[image.resolutions.length - 1]?.url ?? null;
}

function redditVideoItem(video: RedditVideoJson | undefined, thumbnailUrl?: string): RedditMediaItem | null {
  const url = normalizeMediaUrl(video?.fallback_url);
  if (!url || !isRedditMediaHost(url)) return null;
  const item: RedditMediaItem = { url, type: 'video', thumbnailUrl };
  if (new URL(url).hostname.toLowerCase() === 'v.redd.it') {
    item.audioUrls = redditAudioCandidates(url);
    const dashUrl = normalizeMediaUrl(video?.dash_url);
    if (dashUrl && isRedditMediaHost(dashUrl)) item.dashUrl = dashUrl;
    if (video?.is_gif || video?.has_audio === false) item.hasAudio = false;
  }
  return item;
}

function extractEmbedUrl(html: string | undefined, pattern: RegExp): string | null {
  if (!html) return null;
  return decodeHtmlUrl(html).match(pattern)?.[0] ?? null;
}

/** RedGifs and Streamable: the background asks their API for the MP4. */
function resolvableExternal(json: RedditPostJson): RedditMediaItem[] {
  const oembeds = [json.secure_media?.oembed?.html, json.media?.oembed?.html];
  const candidates = [
    json.url_overridden_by_dest,
    json.url,
    ...oembeds.map((html) => extractEmbedUrl(html, /https?:\/\/(?:www\.|v3\.)?redgifs\.com\/(?:ifr|watch)\/[a-z0-9_-]+/i)),
    ...oembeds.map((html) => extractEmbedUrl(html, /https?:\/\/(?:www\.)?streamable\.com\/(?:e\/|o\/)?[a-z0-9]+/i)),
  ];
  const thumbnailUrl = previewThumbnail(json.preview);
  const found = new Map<string, RedditMediaItem>();
  for (const candidate of candidates) {
    const url = normalizeRedgifsUrl(candidate) ?? normalizeStreamableUrl(candidate);
    if (url && !found.has(url)) found.set(url, { url, type: 'video', thumbnailUrl });
  }
  // Several fields point at the same clip; one post is one video.
  return Array.from(found.values()).slice(0, 1);
}

function metadataItem(metadata: RedditMediaMetadataJson | undefined, caption?: string): RedditMediaItem | null {
  if (!metadata || (metadata.status && metadata.status !== 'valid')) return null;
  const thumbnailUrl = normalizeMediaUrl(metadata.p?.[0]?.u) ?? undefined;

  if (metadata.e === 'RedditVideo') {
    const dash = normalizeMediaUrl((metadata as { dashUrl?: string }).dashUrl);
    if (!dash) return null;
    return { url: dash, type: 'video', dashUrl: dash, audioUrls: [], isGalleryItem: true, thumbnailUrl, caption };
  }

  const animated = metadata.e === 'AnimatedImage';
  const raw = animated
    ? (metadata.s?.mp4 ?? metadata.s?.gif)
    : (metadata.s?.u ?? metadata.p?.[metadata.p.length - 1]?.u);
  const url = normalizeMediaUrl(raw);
  if (!url) return null;
  const external = normalizeExternalDirectUrl(url);
  return {
    url: external?.url ?? url,
    type: external?.type ?? (animated && metadata.s?.mp4 ? 'video' : 'photo'),
    isGalleryItem: true,
    thumbnailUrl,
    caption: caption || undefined,
  };
}

function galleryItems(json: RedditPostJson): RedditMediaItem[] {
  const metadata = json.media_metadata;
  if (!metadata || !json.gallery_data?.items?.length) return [];
  return json.gallery_data.items
    .map((entry) => (entry.media_id ? metadataItem(metadata[entry.media_id], entry.caption) : null))
    .filter((item): item is RedditMediaItem => !!item);
}

/** Images and GIFs pasted inside a text post, in the order they appear. */
function inlineItems(json: RedditPostJson): RedditMediaItem[] {
  const metadata = json.media_metadata;
  if (!metadata || json.gallery_data?.items?.length) return [];
  const html = decodeHtmlUrl(json.selftext_html ?? '');
  const ids = Object.keys(metadata).sort((a, b) => {
    const ia = html.indexOf(a);
    const ib = html.indexOf(b);
    return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib);
  });
  return ids
    .map((id) => metadataItem(metadata[id]))
    .filter((item): item is RedditMediaItem => !!item);
}

function directItem(json: RedditPostJson): RedditMediaItem | null {
  const url = normalizeMediaUrl(json.url_overridden_by_dest ?? json.url);
  if (!url) return null;
  const external = normalizeExternalDirectUrl(url);
  if (external) return { ...external, thumbnailUrl: previewThumbnail(json.preview) };
  if (isRedditMediaHost(url) && isLikelyPhotoUrl(url)) return { url, type: 'photo' };
  return null;
}

function animatedPreview(json: RedditPostJson): RedditMediaItem | null {
  const fromVideo = redditVideoItem(json.preview?.reddit_video_preview, previewThumbnail(json.preview));
  if (fromVideo) return { ...fromVideo, hasAudio: false, audioUrls: [] };
  const mp4 = normalizeMediaUrl(json.preview?.images?.[0]?.variants?.mp4?.source?.url);
  return mp4 ? { url: mp4, type: 'video', thumbnailUrl: previewThumbnail(json.preview) } : null;
}

export function collectMediaFromPostJson(json: RedditPostJson, depth = 0): RedditMediaItem[] {
  // The original RedGifs/Streamable file already has its sound, while
  // Reddit's own preview of it is a silent, re-encoded copy.
  const external = resolvableExternal(json);
  if (external.length > 0) return external;

  const video = redditVideoItem(
    json.secure_media?.reddit_video ?? json.media?.reddit_video,
    previewThumbnail(json.preview),
  );
  if (video) return [video];

  if (depth < 2) {
    for (const crosspost of json.crosspost_parent_list ?? []) {
      const items = collectMediaFromPostJson(crosspost, depth + 1);
      if (items.length > 0) return items;
    }
  }

  const gallery = galleryItems(json);
  if (gallery.length > 0) return gallery;

  const inline = inlineItems(json);
  if (inline.length > 0) return inline;

  const direct = directItem(json);
  if (direct) return [direct];

  const animated = animatedPreview(json);
  if (animated) return [animated];

  // Text posts have no preview; link posts fall back to the link's image.
  if (json.is_self) return [];
  const preview = normalizeMediaUrl(bestPreviewImage(json.preview));
  return preview ? [{ url: preview, type: 'photo' }] : [];
}

export function postMediaFromJson(json: RedditPostJson, fallbackId?: string): RedditPostMedia | null {
  const postId = json.id ?? fallbackId;
  if (!postId) return null;
  const media = collectMediaFromPostJson(json);
  if (media.length === 0) return null;
  return {
    postId,
    author: json.author ?? 'reddit',
    subreddit: json.subreddit,
    title: json.title,
    createdUtc: json.created_utc,
    permalink: json.permalink ? new URL(json.permalink, 'https://www.reddit.com').toString() : undefined,
    kind: 'post',
    media,
  };
}
