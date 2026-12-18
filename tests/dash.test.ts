import { describe, expect, it } from 'vitest';
import { parseDashManifest, pickRendition } from '../src/modules/reddit/dash';

const MPD = `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">
  <Period>
    <AdaptationSet contentType="video">
      <Representation bandwidth="1200000" height="480"><BaseURL>DASH_480.mp4</BaseURL></Representation>
      <Representation bandwidth="4800000" height="1080"><BaseURL>DASH_1080.mp4</BaseURL></Representation>
      <Representation bandwidth="2400000" height="720"><BaseURL>DASH_720.mp4</BaseURL></Representation>
    </AdaptationSet>
    <AdaptationSet contentType="audio">
      <Representation bandwidth="64000"><BaseURL>DASH_AUDIO_64.mp4</BaseURL></Representation>
      <Representation bandwidth="128000"><BaseURL>DASH_AUDIO_128.mp4</BaseURL></Representation>
    </AdaptationSet>
  </Period>
</MPD>`;

describe('dash', () => {
  const manifest = parseDashManifest(MPD, 'https://v.redd.it/id/DASHPlaylist.mpd?a=1');

  it('lists renditions best first and keeps the signature', () => {
    expect(manifest.videos.map((video) => video.height)).toEqual([1080, 720, 480]);
    expect(manifest.videos[0].url).toBe('https://v.redd.it/id/DASH_1080.mp4?a=1');
    expect(manifest.audios[0].url).toBe('https://v.redd.it/id/DASH_AUDIO_128.mp4?a=1');
  });

  it('picks by quality', () => {
    expect(pickRendition(manifest.videos, 'best')?.height).toBe(1080);
    expect(pickRendition(manifest.videos, 'medium')?.height).toBe(720);
    expect(pickRendition(manifest.videos, 'smallest')?.height).toBe(480);
    expect(pickRendition([], 'best')).toBeNull();
  });
});
