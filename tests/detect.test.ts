import { beforeEach, describe, expect, it } from 'vitest';
import {
  POST_SELECTOR,
  closestTarget,
  findActionBar,
  getAuthor,
  getCommentId,
  getPostId,
  getPostInfo,
  postLooksLikeMedia,
} from '../src/modules/reddit/detect';
import { collectCommentMedia, collectPostMediaFromDom, commentHasMedia } from '../src/modules/reddit/dom-media';

beforeEach(() => {
  document.body.innerHTML = '';
});

function html(markup: string): HTMLElement {
  document.body.innerHTML = markup;
  return document.body.firstElementChild as HTMLElement;
}

describe('new Reddit (shreddit)', () => {
  it('reads IDs and metadata from attributes', () => {
    const post = html(`
      <shreddit-post id="t3_abc12" author="someone" subreddit-prefixed-name="r/pics"
        post-title="Nice" created-timestamp="2024-01-02T12:00:00.000+0000" post-type="image">
        <shreddit-post-action-row></shreddit-post-action-row>
      </shreddit-post>`);
    expect(post.matches(POST_SELECTOR)).toBe(true);
    expect(getPostId(post)).toBe('abc12');
    expect(getAuthor(post)).toBe('someone');
    expect(getPostInfo(post)).toEqual({ subreddit: 'pics', title: 'Nice', createdUtc: Date.UTC(2024, 0, 2, 12) / 1000 });
    expect(postLooksLikeMedia(post)).toBe(true);
    expect(findActionBar(post)?.tagName).toBe('SHREDDIT-POST-ACTION-ROW');
  });

  it('counts link posts to media hosts as media', () => {
    expect(
      postLooksLikeMedia(
        html('<shreddit-post id="t3_rg" post-type="link" domain="redgifs.com" content-href="https://www.redgifs.com/watch/abc"></shreddit-post>'),
      ),
    ).toBe(true);
    expect(postLooksLikeMedia(html('<shreddit-post id="t3_l" post-type="link" content-href="https://i.imgur.com/x.gifv"></shreddit-post>'))).toBe(true);
    expect(postLooksLikeMedia(html('<shreddit-post id="t3_n" post-type="link" content-href="https://news.example.com/a"></shreddit-post>'))).toBe(false);
  });

  it('treats text posts without images as no media', () => {
    expect(postLooksLikeMedia(html('<shreddit-post id="t3_x" post-type="text"></shreddit-post>'))).toBe(false);
  });

  it('collects the largest srcset image and gallery items from the DOM', () => {
    const post = html(`
      <shreddit-post id="t3_g1">
        <gallery-carousel>
          <img srcset="https://preview.redd.it/one.jpg?width=320 320w, https://preview.redd.it/one.jpg?width=1080 1080w">
          <img src="https://preview.redd.it/two.png?width=640">
          <img src="https://styles.redditmedia.com/avatar.png" width="24">
        </gallery-carousel>
      </shreddit-post>`);
    const media = collectPostMediaFromDom(post);
    expect(media?.media.map((item) => item.url)).toEqual([
      'https://preview.redd.it/one.jpg?width=1080',
      'https://preview.redd.it/two.png?width=640',
    ]);
    expect(media?.media.every((item) => item.isGalleryItem)).toBe(true);
  });

  it('prefers a RedGifs iframe in the DOM', () => {
    const post = html(`
      <shreddit-post id="t3_r1"><div slot="post-media-container">
        <iframe src="https://www.redgifs.com/ifr/coolclip"></iframe>
        <video src="https://v.redd.it/x/DASH_360.mp4"></video>
      </div></shreddit-post>`);
    expect(collectPostMediaFromDom(post)?.media).toEqual([{ url: 'https://www.redgifs.com/watch/coolclip', type: 'video' }]);
  });

  it('finds comment media without the replies', () => {
    const comment = html(`
      <shreddit-comment thingid="t1_c1" author="commenter">
        <div slot="comment"><img src="https://preview.redd.it/reply-pic.jpeg?width=500"></div>
        <shreddit-comment-action-row slot="actionRow"></shreddit-comment-action-row>
        <shreddit-comment thingid="t1_c2"><div slot="comment"><img src="https://preview.redd.it/nested.jpg"></div></shreddit-comment>
      </shreddit-comment>`);
    expect(getCommentId(comment)).toBe('c1');
    expect(commentHasMedia(comment)).toBe(true);
    expect(collectCommentMedia(comment)).toMatchObject({
      postId: 'c1',
      author: 'commenter',
      kind: 'comment',
      media: [{ url: 'https://preview.redd.it/reply-pic.jpeg?width=500', type: 'photo' }],
    });
    const nested = comment.querySelector<HTMLElement>('shreddit-comment shreddit-comment img')!;
    expect(closestTarget(nested)?.element.getAttribute('thingid')).toBe('t1_c2');
  });
});

describe('old.reddit.com', () => {
  it('reads IDs, metadata and the button list', () => {
    const post = html(`
      <div class="thing link" data-fullname="t3_old1" data-author="olduser" data-subreddit="aww"
        data-timestamp="1700000000000" data-domain="i.redd.it" data-url="https://i.redd.it/x.jpg">
        <div class="entry"><a class="title">Old title</a><ul class="flat-list buttons"><li>comments</li></ul></div>
      </div>`);
    expect(post.matches(POST_SELECTOR)).toBe(true);
    expect(getPostId(post)).toBe('old1');
    expect(getAuthor(post)).toBe('olduser');
    expect(getPostInfo(post)).toEqual({ subreddit: 'aww', title: 'Old title', createdUtc: 1700000000 });
    expect(postLooksLikeMedia(post)).toBe(true);
    expect(findActionBar(post)?.className).toBe('flat-list buttons');
  });
});
