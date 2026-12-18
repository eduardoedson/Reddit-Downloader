// Reads Reddit's DASH manifest (DASHPlaylist.mpd): the video renditions and
// the audio track of a v.redd.it video. Pure, so it is tested without network.
import type { VideoQuality } from '../shared/settings';

export interface DashRendition {
  url: string;
  height: number;
  bandwidth: number;
}

export interface DashManifest {
  videos: DashRendition[];
  audios: DashRendition[];
}

function resolve(value: string, manifestUrl: string): string {
  const resolved = new URL(value, manifestUrl);
  // Signed manifests carry the signature in the query; the files need it too.
  if (!resolved.search) resolved.search = new URL(manifestUrl).search;
  return resolved.toString();
}

export function parseDashManifest(xml: string, manifestUrl: string): DashManifest {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const manifest: DashManifest = { videos: [], audios: [] };

  for (const set of Array.from(document.getElementsByTagName('AdaptationSet'))) {
    const setType = set.getAttribute('contentType') || set.getAttribute('mimeType') || '';
    for (const representation of Array.from(set.getElementsByTagName('Representation'))) {
      const type = setType || representation.getAttribute('mimeType') || '';
      const baseUrl = representation.getElementsByTagName('BaseURL')[0]?.textContent?.trim();
      if (!baseUrl) continue;
      const rendition: DashRendition = {
        url: resolve(baseUrl, manifestUrl),
        height: Number(representation.getAttribute('height') || 0),
        bandwidth: Number(representation.getAttribute('bandwidth') || 0),
      };
      if (/audio/i.test(type)) manifest.audios.push(rendition);
      else if (/video/i.test(type)) manifest.videos.push(rendition);
    }
  }

  manifest.videos.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
  manifest.audios.sort((a, b) => b.bandwidth - a.bandwidth);
  return manifest;
}

export function pickRendition(videos: DashRendition[], quality: VideoQuality): DashRendition | null {
  if (videos.length === 0) return null;
  if (quality === 'smallest') return videos[videos.length - 1];
  if (quality === 'medium') return videos[Math.floor((videos.length - 1) / 2)];
  return videos[0];
}
