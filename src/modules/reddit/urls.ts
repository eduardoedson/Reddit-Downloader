// URL helpers shared by the JSON parser and the DOM reader. No DOM access
// beyond HTML entity decoding, so they run in tests and the offscreen page.

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" };

/** Reddit escapes URLs in its JSON (&amp;). Decode them without touching the DOM. */
export function decodeHtmlUrl(raw: string): string {
  let value = raw;
  // Some fields are escaped twice (&amp;amp;).
  for (let i = 0; i < 3 && /&(amp|lt|gt|quot|#39|#x27);/.test(value); i++) {
    value = value.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (_, name: string) => ENTITIES[name]);
  }
  return value;
}

export function normalizeMediaUrl(raw: string | null | undefined, base = 'https://www.reddit.com'): string | null {
  if (!raw) return null;
  const decoded = decodeHtmlUrl(raw.trim());
  if (!decoded || decoded.startsWith('blob:') || decoded.startsWith('data:')) return null;
  try {
    const url = new URL(decoded, base);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.toString();
  } catch {
    return null;
  }
}

function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Files hosted by Reddit itself. */
export function isRedditMediaHost(raw: string): boolean {
  const host = hostOf(raw);
  return isDomain(host, 'redd.it') || isDomain(host, 'redditmedia.com') || isDomain(host, 'reddituploads.com');
}

export function isRedgifsUrl(raw: string): boolean {
  return isDomain(hostOf(raw), 'redgifs.com');
}

export function isStreamableUrl(raw: string): boolean {
  return isDomain(hostOf(raw), 'streamable.com');
}

/** Files the background resolves through an API before saving. */
export function needsResolution(raw: string): boolean {
  return isRedgifsUrl(raw) || isStreamableUrl(raw);
}

/** Any URL the extension knows how to save directly or after resolution. */
export function isSupportedMediaUrl(raw: string): boolean {
  const host = hostOf(raw);
  return (
    isRedditMediaHost(raw) ||
    needsResolution(raw) ||
    host === 'i.imgur.com' ||
    isDomain(host, 'giphy.com')
  );
}

export function normalizeRedgifsUrl(raw: string | null | undefined): string | null {
  const url = normalizeMediaUrl(raw);
  if (!url || !isRedgifsUrl(url)) return null;
  const match = new URL(url).pathname.match(/^\/(?:watch|ifr)\/([a-z0-9_-]+)/i);
  return match ? `https://www.redgifs.com/watch/${match[1].toLowerCase()}` : null;
}

export function normalizeStreamableUrl(raw: string | null | undefined): string | null {
  const url = normalizeMediaUrl(raw);
  if (!url || !isStreamableUrl(url)) return null;
  const match = new URL(url).pathname.match(/^\/(?:e\/|o\/|s\/)?([a-z0-9]+)\/?$/i);
  return match ? `https://streamable.com/${match[1]}` : null;
}

/**
 * Direct Imgur and Giphy files. `.gifv` pages and `.gif` animations become
 * the MP4 the host serves for them, which is far smaller.
 */
export function normalizeExternalDirectUrl(
  raw: string | null | undefined,
): { url: string; type: 'video' | 'photo' } | null {
  const url = normalizeMediaUrl(raw);
  if (!url) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();

  if (host === 'i.imgur.com') {
    const match = parsed.pathname.match(/^\/([a-z0-9]+)\.(jpe?g|png|webp|gifv?|mp4)$/i);
    if (!match) return null;
    const ext = match[2].toLowerCase();
    if (ext === 'gifv' || ext === 'gif' || ext === 'mp4') {
      return { url: `https://i.imgur.com/${match[1]}.mp4`, type: 'video' };
    }
    return { url: `https://i.imgur.com/${match[1]}.${ext}`, type: 'photo' };
  }

  if (isDomain(host, 'giphy.com')) {
    const media = parsed.pathname.match(/\/media\/(?:v1\.[^/]+\/)?([a-z0-9]+)\//i);
    const page = parsed.pathname.match(/^\/(?:gifs|embed)\/(?:[\w-]*-)?([a-z0-9]+)\/?$/i);
    const id = media?.[1] ?? page?.[1];
    return id ? { url: `https://media.giphy.com/media/${id}/giphy.mp4`, type: 'video' } : null;
  }

  return null;
}

export function isLikelyPhotoUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return /\.(jpe?g|png|webp|gif|avif)$/i.test(url.pathname) || url.searchParams.get('format') === 'pjpg';
  } catch {
    return false;
  }
}

export function isLikelyVideoUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return /\.(mp4|webm|m3u8|mpd)$/i.test(url.pathname) || url.hostname.toLowerCase() === 'v.redd.it';
  } catch {
    return false;
  }
}

/**
 * Full-size original of a Reddit preview image: preview.redd.it/<name>?width=…
 * becomes i.redd.it/<name>. external-preview images have no original there.
 */
export function originalImageUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.hostname.toLowerCase() !== 'preview.redd.it') return raw;
    const name = url.pathname.split('/').pop() ?? '';
    // Animated previews keep their query: the original is a .gif, not this .mp4.
    if (!/\.(jpe?g|png|webp|gif)$/i.test(name) || url.searchParams.get('format') === 'mp4') return raw;
    return `https://i.redd.it/${name}`;
  } catch {
    return raw;
  }
}

/** Audio tracks Reddit has used for v.redd.it videos, newest naming first. */
export function redditAudioCandidates(videoUrl: string): string[] {
  try {
    const url = new URL(videoUrl);
    if (url.hostname.toLowerCase() !== 'v.redd.it') return [];
    const directory = new URL('.', url);
    const query = url.search || '?source=fallback';
    const prefix = /\/CMAF_/i.test(url.pathname) ? ['CMAF_AUDIO_128.mp4', 'CMAF_AUDIO_64.mp4'] : [];
    return [...prefix, 'DASH_AUDIO_128.mp4', 'DASH_AUDIO_64.mp4', 'DASH_audio.mp4', 'audio'].map((name) => {
      const candidate = new URL(name, directory);
      candidate.search = query;
      return candidate.toString();
    });
  } catch {
    return [];
  }
}

export function getRedgifsId(raw: string): string | null {
  if (!isRedgifsUrl(raw)) return null;
  try {
    return new URL(raw).pathname.match(/^\/(?:watch|ifr)\/([a-z0-9_-]+)/i)?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

export function getStreamableId(raw: string): string | null {
  const url = normalizeStreamableUrl(raw);
  return url ? (url.split('/').pop() ?? null) : null;
}
