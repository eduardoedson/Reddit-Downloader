import { describe, expect, it } from 'vitest';
import { extensionFor, filenameFor, folderFor, metadataFor, postBaseName } from '../src/modules/reddit/naming';
import type { RedditPostMedia } from '../src/modules/reddit/types';
import { applyTemplate, sanitizeFolder } from '../src/modules/shared/filename';

const post: RedditPostMedia = {
  postId: 'abc',
  author: 'someone',
  subreddit: 'pics',
  title: 'Hello / world: "quoted"?',
  createdUtc: Date.UTC(2024, 0, 2, 12) / 1000,
  kind: 'post',
  media: [
    { url: 'https://i.redd.it/a.png', type: 'photo' },
    { url: 'https://preview.redd.it/b.jpg?format=pjpg', type: 'photo' },
  ],
};
const now = new Date(2025, 5, 7, 12);

describe('naming', () => {
  it('uses the default template and numbers multi-file posts', () => {
    expect(filenameFor(post, post.media[0], 0, 2)).toBe('someone-abc-1.png');
    expect(filenameFor(post, post.media[0], 0, 1)).toBe('someone-abc.png');
  });

  it('fills every token and strips characters Windows refuses', () => {
    expect(filenameFor(post, post.media[1], 1, 2, '{subreddit}/{title} {n} {type} {date} {postDate}', now)).toBe(
      'pics_Hello _ world_ _quoted__ 2 photo 2025-06-07 2024-01-02.jpg',
    );
  });

  it('keeps unknown tokens visible and falls back when the result is empty', () => {
    expect(applyTemplate('{nope}-{author}', { author: 'a' })).toBe('{nope}-a');
    expect(filenameFor(post, post.media[0], 0, 1, '   ')).toBe('someone-abc.png');
  });

  it('names zip and metadata files without {n}', () => {
    expect(postBaseName(post, '{author}-{n}-{postId}')).toBe('someone-abc');
  });

  it('expands folder tokens and sanitizes the folder', () => {
    expect(folderFor(post, 'Reddit/{subreddit}')).toBe('Reddit/pics');
    expect(sanitizeFolder('  ../a\\b:c/ . /d. ')).toBe('a/b_c/d');
  });

  it('picks extensions from the URL and the media type', () => {
    expect(extensionFor({ url: 'https://preview.redd.it/x.jpg?format=pjpg', type: 'photo' })).toBe('jpg');
    expect(extensionFor({ url: 'https://v.redd.it/x/DASHPlaylist.mpd', type: 'video' })).toBe('mp4');
    expect(extensionFor({ url: 'https://www.redgifs.com/watch/abc', type: 'video' })).toBe('mp4');
  });

  it('writes metadata as JSON', () => {
    const json = JSON.parse(metadataFor(post, ['a.png']));
    expect(json).toMatchObject({ id: 'abc', subreddit: 'pics', files: ['a.png'], created: '2024-01-02T12:00:00.000Z' });
  });
});
