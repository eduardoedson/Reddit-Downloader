import { applyTemplate, extensionFromUrl, formatDate, type TemplateValues } from '../shared/filename';
import type { RedditMediaItem, RedditPostMedia } from './types';

export const DEFAULT_TEMPLATE = '{author}-{postId}';

function templateValues(post: RedditPostMedia, now: Date): TemplateValues {
  const published = post.createdUtc ? new Date(post.createdUtc * 1000) : null;
  return {
    author: post.author || 'reddit',
    postId: post.postId,
    subreddit: post.subreddit || 'reddit',
    title: (post.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80).trim(),
    date: formatDate(now),
    postDate: published && !Number.isNaN(published.getTime()) ? formatDate(published) : formatDate(now),
  };
}

export function extensionFor(item: RedditMediaItem): string {
  if (item.type === 'video') {
    const ext = extensionFromUrl(item.url, 'mp4');
    return ext === 'webm' ? 'webm' : 'mp4';
  }
  const ext = extensionFromUrl(item.url, 'jpg');
  if (ext === 'pjpg' || ext === 'jpeg') return 'jpg';
  return ['jpg', 'png', 'webp', 'gif', 'avif'].includes(ext) ? ext : 'jpg';
}

/** File name without extension; posts with several files get a distinct {n} each. */
export function baseNameFor(
  post: RedditPostMedia,
  item: RedditMediaItem | null,
  index: number,
  total: number,
  template = DEFAULT_TEMPLATE,
  now = new Date(),
): string {
  const pattern = total > 1 && !template.includes('{n}') ? `${template}-{n}` : template;
  const values = {
    ...templateValues(post, now),
    n: total > 1 ? String(index + 1) : '1',
    type: item?.type ?? 'post',
  };
  const fallback = `${post.author || 'reddit'}-${post.postId}`;
  // Separators typed in the template itself are not folders here: the
  // subfolder setting is the place for those.
  return (
    applyTemplate(pattern || DEFAULT_TEMPLATE, values)
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
      .slice(0, 180)
      .replace(/[. ]+$/, '')
      .trim() || fallback
  );
}

export function filenameFor(
  post: RedditPostMedia,
  item: RedditMediaItem,
  index: number,
  total: number,
  template = DEFAULT_TEMPLATE,
  now = new Date(),
): string {
  return `${baseNameFor(post, item, index, total, template, now)}.${extensionFor(item)}`;
}

/** Name for a whole post (zip, metadata): the template without {n}. */
export function postBaseName(post: RedditPostMedia, template = DEFAULT_TEMPLATE, now = new Date()): string {
  const withoutIndex = template.replace(/[-_ ]?\{n\}/g, '') || DEFAULT_TEMPLATE;
  return baseNameFor(post, null, 0, 1, withoutIndex, now);
}

/** Folder template: accepts {subreddit} and {author}. */
export function folderFor(post: RedditPostMedia, folderTemplate: string, now = new Date()): string {
  if (!folderTemplate.trim()) return '';
  return folderTemplate
    .split(/[\\/]+/)
    .map((segment) => applyTemplate(segment, templateValues(post, now)))
    .join('/');
}

export function metadataFor(post: RedditPostMedia, files: string[]): string {
  return JSON.stringify(
    {
      id: post.postId,
      kind: post.kind,
      title: post.title ?? null,
      author: post.author,
      subreddit: post.subreddit ?? null,
      created: post.createdUtc ? new Date(post.createdUtc * 1000).toISOString() : null,
      permalink: post.permalink ?? null,
      media: post.media.map((item) => ({ type: item.type, url: item.url, caption: item.caption ?? null })),
      files,
      savedAt: new Date().toISOString(),
    },
    null,
    2,
  );
}
