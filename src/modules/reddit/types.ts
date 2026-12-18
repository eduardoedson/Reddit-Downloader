export interface RedditMediaItem {
  url: string;
  type: 'video' | 'photo';
  /** Candidate audio tracks for v.redd.it videos (first that answers wins). */
  audioUrls?: string[];
  /** DASH manifest of a v.redd.it video: lists the renditions and audio. */
  dashUrl?: string;
  /** false when Reddit says the video has no sound. */
  hasAudio?: boolean;
  /** Part of a set (gallery, images inside a text post). */
  isGalleryItem?: boolean;
  /** Small image for the selection menu. */
  thumbnailUrl?: string;
  caption?: string;
}

export interface RedditPostMedia {
  /** Post ID (t3_ without prefix) or comment ID for comments. */
  postId: string;
  author: string;
  subreddit?: string;
  title?: string;
  /** Seconds since the epoch. */
  createdUtc?: number;
  permalink?: string;
  kind: 'post' | 'comment';
  media: RedditMediaItem[];
}

export interface RedditListingResponse {
  data?: {
    children?: Array<{
      data?: RedditPostJson;
    }>;
  };
}

export interface RedditVideoJson {
  fallback_url?: string;
  dash_url?: string;
  hls_url?: string;
  has_audio?: boolean;
  is_gif?: boolean;
  scrubber_media_url?: string;
}

export interface RedditPostJson {
  id?: string;
  author?: string;
  title?: string;
  subreddit?: string;
  created_utc?: number;
  url?: string;
  url_overridden_by_dest?: string;
  permalink?: string;
  domain?: string;
  is_video?: boolean;
  is_self?: boolean;
  post_hint?: string;
  selftext_html?: string | null;
  media?: RedditMediaJson | null;
  secure_media?: RedditMediaJson | null;
  preview?: RedditPreviewJson | null;
  gallery_data?: {
    items?: Array<{
      media_id?: string;
      id?: number;
      caption?: string;
    }>;
  } | null;
  media_metadata?: Record<string, RedditMediaMetadataJson> | null;
  crosspost_parent_list?: RedditPostJson[];
}

export interface RedditMediaJson {
  reddit_video?: RedditVideoJson;
  oembed?: {
    html?: string;
    provider_name?: string;
    thumbnail_url?: string;
  };
  type?: string;
}

export interface RedditPreviewImageJson {
  source?: { url?: string; width?: number; height?: number };
  resolutions?: Array<{ url?: string; width?: number; height?: number }>;
  variants?: {
    mp4?: { source?: { url?: string } };
    gif?: { source?: { url?: string } };
  };
}

export interface RedditPreviewJson {
  images?: RedditPreviewImageJson[];
  reddit_video_preview?: RedditVideoJson;
}

export interface RedditMediaMetadataJson {
  status?: string;
  e?: string;
  m?: string;
  id?: string;
  s?: {
    u?: string;
    gif?: string;
    mp4?: string;
    x?: number;
    y?: number;
  };
  p?: Array<{
    u?: string;
    x?: number;
    y?: number;
  }>;
}
