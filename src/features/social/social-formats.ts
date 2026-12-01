// Social export presets. Pure data + selectors so the Social panel and its
// tests share one source of truth and adding a platform never touches the UI.

export interface SocialFormat {
  id: string;
  label: string;
  width: number;
  height: number;
}

export interface SocialPlatform {
  id: string;
  label: string;
  formats: readonly SocialFormat[];
}

export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = [
  {
    id: 'instagram',
    label: 'Instagram',
    formats: [
      { id: 'square', label: 'Square post', width: 1080, height: 1080 },
      { id: 'portrait', label: 'Portrait post', width: 1080, height: 1350 },
      { id: 'story', label: 'Story / Reel', width: 1080, height: 1920 },
    ],
  },
  {
    id: 'facebook',
    label: 'Facebook',
    formats: [
      { id: 'feed', label: 'Feed post', width: 1200, height: 630 },
      { id: 'square', label: 'Square post', width: 1080, height: 1080 },
      { id: 'story', label: 'Story', width: 1080, height: 1920 },
    ],
  },
  {
    id: 'x',
    label: 'X (Twitter)',
    formats: [
      { id: 'post', label: 'Post image', width: 1600, height: 900 },
      { id: 'header', label: 'Profile header', width: 1500, height: 500 },
    ],
  },
  {
    id: 'linkedin',
    label: 'LinkedIn',
    formats: [
      { id: 'post', label: 'Post image', width: 1200, height: 627 },
      { id: 'square', label: 'Square post', width: 1080, height: 1080 },
    ],
  },
  {
    id: 'pinterest',
    label: 'Pinterest',
    formats: [{ id: 'pin', label: 'Standard pin', width: 1000, height: 1500 }],
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    formats: [{ id: 'video', label: 'Video cover', width: 1080, height: 1920 }],
  },
  {
    id: 'youtube',
    label: 'YouTube',
    formats: [
      { id: 'thumbnail', label: 'Thumbnail', width: 1280, height: 720 },
      { id: 'short', label: 'Short cover', width: 1080, height: 1920 },
    ],
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    formats: [{ id: 'status', label: 'Status', width: 1080, height: 1920 }],
  },
];

export function socialPlatformById(id: string): SocialPlatform | undefined {
  return SOCIAL_PLATFORMS.find((platform) => platform.id === id);
}

export function defaultSocialPlatform(): SocialPlatform {
  return SOCIAL_PLATFORMS[0];
}

export function socialFormatById(
  platform: SocialPlatform,
  id: string,
): SocialFormat | undefined {
  return platform.formats.find((format) => format.id === id);
}

/** Width divided by height, for the aspect-ratio preview boxes. */
export function socialAspectRatio(format: SocialFormat): number {
  return format.width / format.height;
}

/** Longest side, in pixels, of the size-preview thumbnails. */
export const SOCIAL_THUMB_MAX = 180;

/** Scale a preset down to a thumbnail box; never upscale. */
export function socialPreviewSize(format: SocialFormat): { width: number; height: number } {
  const scale = Math.min(SOCIAL_THUMB_MAX / format.width, SOCIAL_THUMB_MAX / format.height, 1);
  return {
    width: Math.max(1, Math.round(format.width * scale)),
    height: Math.max(1, Math.round(format.height * scale)),
  };
}

/** Strip characters a file system rejects and keep the name readable. */
export function sanitizeDownloadName(name: string, fallback = 'social-export'): string {
  const cleaned = name
    .replace(/\.[a-z0-9]{1,8}$/i, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.-]+|[.-]+$/g, '');
  return cleaned || fallback;
}

export function socialExportFileName(
  base: string,
  platformId: string,
  format: SocialFormat,
  extension = 'png',
): string {
  const safeBase = sanitizeDownloadName(base);
  return `${safeBase}-${platformId}-${format.width}x${format.height}.${extension}`;
}

/** ZIP archive name for a set of chosen formats. */
export function socialZipFileName(base: string): string {
  return `${sanitizeDownloadName(base)}.zip`;
}
