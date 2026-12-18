import { describe, expect, it } from 'vitest';
import { collectMediaFromPostJson, postFromPayload, postMediaFromJson } from '../src/modules/reddit/parser';
import type { RedditPostJson } from '../src/modules/reddit/types';

const preview = {
  images: [
    {
      source: { url: 'https://external-preview.redd.it/big.jpg?width=1920&amp;s=abc' },
      resolutions: [
        { url: 'https://external-preview.redd.it/small.jpg?width=108&amp;s=1' },
        { url: 'https://external-preview.redd.it/mid.jpg?width=216&amp;s=2' },
      ],
    },
  ],
};

describe('collectMediaFromPostJson', () => {
  it('reads a v.redd.it video with audio candidates and DASH manifest', () => {
    const items = collectMediaFromPostJson({
      is_video: true,
      secure_media: {
        reddit_video: {
          fallback_url: 'https://v.redd.it/abc123/DASH_1080.mp4?source=fallback',
          dash_url: 'https://v.redd.it/abc123/DASHPlaylist.mpd?a=1&amp;v=1&amp;f=sd',
          has_audio: true,
        },
      },
      preview,
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      url: 'https://v.redd.it/abc123/DASH_1080.mp4?source=fallback',
      type: 'video',
      dashUrl: 'https://v.redd.it/abc123/DASHPlaylist.mpd?a=1&v=1&f=sd',
      thumbnailUrl: 'https://external-preview.redd.it/mid.jpg?width=216&s=2',
    });
    expect(items[0].hasAudio).toBeUndefined();
    expect(items[0].audioUrls?.[0]).toBe('https://v.redd.it/abc123/DASH_AUDIO_128.mp4?source=fallback');
  });

  it('marks silent videos so no audio is fetched', () => {
    const [item] = collectMediaFromPostJson({
      media: { reddit_video: { fallback_url: 'https://v.redd.it/x/DASH_480.mp4', has_audio: false } },
    });
    expect(item.hasAudio).toBe(false);
  });

  it('prefers the RedGifs original over the Reddit preview', () => {
    const items = collectMediaFromPostJson({
      url: 'https://www.redgifs.com/watch/SomeClipName',
      preview: { ...preview, reddit_video_preview: { fallback_url: 'https://v.redd.it/p/DASH_360.mp4' } },
    });
    expect(items).toEqual([expect.objectContaining({ url: 'https://www.redgifs.com/watch/someclipname', type: 'video' })]);
  });

  it('finds RedGifs and Streamable inside oEmbed HTML', () => {
    expect(
      collectMediaFromPostJson({
        url: 'https://example.com',
        secure_media: { oembed: { html: '&lt;iframe src="https://www.redgifs.com/ifr/abcdef"&gt;' } },
      })[0].url,
    ).toBe('https://www.redgifs.com/watch/abcdef');
    expect(collectMediaFromPostJson({ url: 'https://streamable.com/xyz12' })[0].url).toBe('https://streamable.com/xyz12');
  });

  it('reads galleries in order, with captions and animated items', () => {
    const items = collectMediaFromPostJson({
      gallery_data: { items: [{ media_id: 'b' }, { media_id: 'a', caption: 'second' }, { media_id: 'gone' }] },
      media_metadata: {
        a: {
          status: 'valid',
          e: 'Image',
          s: { u: 'https://preview.redd.it/a.jpg?width=1000&amp;format=pjpg&amp;s=1' },
          p: [{ u: 'https://preview.redd.it/a.jpg?width=108&amp;s=t' }],
        },
        b: { status: 'valid', e: 'AnimatedImage', s: { gif: 'https://i.redd.it/b.gif', mp4: 'https://preview.redd.it/b.gif?format=mp4&amp;s=2' } },
        gone: { status: 'failed' },
      },
    });
    expect(items.map((item) => [item.url, item.type])).toEqual([
      ['https://preview.redd.it/b.gif?format=mp4&s=2', 'video'],
      ['https://preview.redd.it/a.jpg?width=1000&format=pjpg&s=1', 'photo'],
    ]);
    expect(items[1]).toMatchObject({ caption: 'second', isGalleryItem: true, thumbnailUrl: 'https://preview.redd.it/a.jpg?width=108&s=t' });
  });

  it('reads images pasted inside a text post in reading order', () => {
    const items = collectMediaFromPostJson({
      is_self: true,
      selftext_html: '&lt;a href="https://preview.redd.it/second.png"&gt; … &lt;a href="https://preview.redd.it/first.png"&gt;',
      media_metadata: {
        first: { status: 'valid', e: 'Image', s: { u: 'https://preview.redd.it/first.png?s=1' } },
        second: { status: 'valid', e: 'Image', s: { u: 'https://preview.redd.it/second.png?s=2' } },
      },
    });
    expect(items.map((item) => item.url)).toEqual([
      'https://preview.redd.it/second.png?s=2',
      'https://preview.redd.it/first.png?s=1',
    ]);
  });

  it('follows crossposts', () => {
    const items = collectMediaFromPostJson({
      url: 'https://www.reddit.com/r/x/comments/abc/',
      crosspost_parent_list: [{ url: 'https://i.redd.it/cross.png' }],
    });
    expect(items).toEqual([{ url: 'https://i.redd.it/cross.png', type: 'photo' }]);
  });

  it('turns Imgur gifv and Giphy links into MP4', () => {
    expect(collectMediaFromPostJson({ url: 'https://i.imgur.com/AbC12.gifv' })[0]).toMatchObject({
      url: 'https://i.imgur.com/AbC12.mp4',
      type: 'video',
    });
    expect(collectMediaFromPostJson({ url: 'https://giphy.com/gifs/funny-cat-3o7TKSjRrfIPjeiVyM' })[0]).toMatchObject({
      url: 'https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.mp4',
      type: 'video',
    });
  });

  it('uses the animated preview for external GIF hosts and the image preview for links', () => {
    expect(
      collectMediaFromPostJson({
        url: 'https://imgur.com/somepage',
        preview: { ...preview, reddit_video_preview: { fallback_url: 'https://v.redd.it/p/DASH_360.mp4', is_gif: true } },
      })[0],
    ).toMatchObject({ url: 'https://v.redd.it/p/DASH_360.mp4', hasAudio: false });
    expect(collectMediaFromPostJson({ url: 'https://example.com/article', preview })).toEqual([
      { url: 'https://external-preview.redd.it/big.jpg?width=1920&s=abc', type: 'photo' },
    ]);
  });

  it('returns nothing for plain text posts', () => {
    expect(collectMediaFromPostJson({ is_self: true, url: 'https://www.reddit.com/r/x/comments/1/' })).toEqual([]);
  });
});

describe('postFromPayload / postMediaFromJson', () => {
  const post: RedditPostJson = {
    id: 'abc',
    author: 'someone',
    title: 'A title',
    subreddit: 'pics',
    created_utc: 1700000000,
    permalink: '/r/pics/comments/abc/a_title/',
    url: 'https://i.redd.it/x.jpg',
  };

  it('accepts the comments page array and plain listings', () => {
    expect(postFromPayload([{ data: { children: [{ data: post }] } }, {}])).toEqual(post);
    expect(postFromPayload({ data: { children: [{ data: post }] } })).toEqual(post);
    expect(postFromPayload({ error: 403, reason: 'quarantined' })).toBeNull();
    expect(postFromPayload(null)).toBeNull();
  });

  it('keeps the post metadata', () => {
    expect(postMediaFromJson(post)).toMatchObject({
      postId: 'abc',
      author: 'someone',
      subreddit: 'pics',
      title: 'A title',
      createdUtc: 1700000000,
      permalink: 'https://www.reddit.com/r/pics/comments/abc/a_title/',
      kind: 'post',
      media: [{ url: 'https://i.redd.it/x.jpg', type: 'photo' }],
    });
  });
});
