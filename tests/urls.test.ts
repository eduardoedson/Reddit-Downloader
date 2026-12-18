import { describe, expect, it } from 'vitest';
import {
  decodeHtmlUrl,
  getRedgifsId,
  getStreamableId,
  isRedditMediaHost,
  isSupportedMediaUrl,
  normalizeExternalDirectUrl,
  originalImageUrl,
  redditAudioCandidates,
} from '../src/modules/reddit/urls';

describe('urls', () => {
  it('decodes escaped URLs, also when escaped twice', () => {
    expect(decodeHtmlUrl('a?x=1&amp;y=2')).toBe('a?x=1&y=2');
    expect(decodeHtmlUrl('a?x=1&amp;amp;y=2')).toBe('a?x=1&y=2');
  });

  it('only accepts real Reddit media domains', () => {
    expect(isRedditMediaHost('https://i.redd.it/a.jpg')).toBe(true);
    expect(isRedditMediaHost('https://redd.it/abc')).toBe(true);
    expect(isRedditMediaHost('https://evilredd.it/a.jpg')).toBe(false);
    expect(isRedditMediaHost('https://notredditmedia.com/a.jpg')).toBe(false);
    expect(isSupportedMediaUrl('https://example.com/a.jpg')).toBe(false);
  });

  it('maps previews to originals', () => {
    expect(originalImageUrl('https://preview.redd.it/abc.jpg?width=640&format=pjpg&s=1')).toBe('https://i.redd.it/abc.jpg');
    expect(originalImageUrl('https://preview.redd.it/abc.gif?format=mp4&s=1')).toBe('https://preview.redd.it/abc.gif?format=mp4&s=1');
    expect(originalImageUrl('https://external-preview.redd.it/abc.jpg?s=1')).toBe('https://external-preview.redd.it/abc.jpg?s=1');
  });

  it('lists audio candidates next to the video', () => {
    expect(redditAudioCandidates('https://v.redd.it/id/CMAF_720.mp4?source=fallback')).toEqual([
      'https://v.redd.it/id/CMAF_AUDIO_128.mp4?source=fallback',
      'https://v.redd.it/id/CMAF_AUDIO_64.mp4?source=fallback',
      'https://v.redd.it/id/DASH_AUDIO_128.mp4?source=fallback',
      'https://v.redd.it/id/DASH_AUDIO_64.mp4?source=fallback',
      'https://v.redd.it/id/DASH_audio.mp4?source=fallback',
      'https://v.redd.it/id/audio?source=fallback',
    ]);
    expect(redditAudioCandidates('https://i.redd.it/a.jpg')).toEqual([]);
  });

  it('extracts external IDs', () => {
    expect(getRedgifsId('https://v3.redgifs.com/watch/HappyCat')).toBe('happycat');
    expect(getRedgifsId('https://example.com/watch/x')).toBeNull();
    expect(getStreamableId('https://streamable.com/e/ab12')).toBe('ab12');
  });

  it('normalizes Imgur images', () => {
    expect(normalizeExternalDirectUrl('https://i.imgur.com/abc.png')).toEqual({ url: 'https://i.imgur.com/abc.png', type: 'photo' });
    expect(normalizeExternalDirectUrl('https://imgur.com/a/album')).toBeNull();
  });
});
