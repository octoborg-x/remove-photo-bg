import { describe, expect, it } from 'vitest';
import {
  SOCIAL_PLATFORMS,
  defaultSocialPlatform,
  sanitizeDownloadName,
  socialAspectRatio,
  socialExportFileName,
  socialFormatById,
  socialPlatformById,
  socialPreviewSize,
  socialZipFileName,
} from './social-formats';

describe('social export presets', () => {
  it('offers at least one size for every platform', () => {
    expect(SOCIAL_PLATFORMS.length).toBeGreaterThan(0);
    for (const platform of SOCIAL_PLATFORMS) {
      expect(platform.formats.length).toBeGreaterThan(0);
      for (const format of platform.formats) {
        expect(format.width).toBeGreaterThan(0);
        expect(format.height).toBeGreaterThan(0);
      }
    }
  });

  it('starts on Instagram with square, portrait and story sizes', () => {
    const platform = defaultSocialPlatform();
    expect(platform.id).toBe('instagram');
    expect(platform.formats.map((format) => format.id)).toEqual([
      'square',
      'portrait',
      'story',
    ]);
  });

  it('looks platforms and formats up by id', () => {
    expect(socialPlatformById('instagram')?.label).toBe('Instagram');
    expect(socialPlatformById('missing')).toBeUndefined();
    const instagram = socialPlatformById('instagram')!;
    expect(socialFormatById(instagram, 'story')?.height).toBe(1920);
    expect(socialFormatById(instagram, 'missing')).toBeUndefined();
  });

  it('computes the aspect ratio used by the preview boxes', () => {
    const instagram = defaultSocialPlatform();
    expect(socialAspectRatio(socialFormatById(instagram, 'square')!)).toBe(1);
    expect(socialAspectRatio(socialFormatById(instagram, 'story')!)).toBeCloseTo(1080 / 1920);
  });

  it('scales preview thumbnails to the max side without upscaling', () => {
    const instagram = defaultSocialPlatform();
    expect(socialPreviewSize(socialFormatById(instagram, 'story')!)).toEqual({
      width: 101,
      height: 180,
    });
    expect(socialPreviewSize({ id: 'tiny', label: 'Tiny', width: 96, height: 64 })).toEqual({
      width: 96,
      height: 64,
    });
  });
});

describe('download names', () => {
  it('strips path separators, reserved characters and a typed extension', () => {
    expect(sanitizeDownloadName('summer/sale:2026.png')).toBe('summer-sale-2026');
    expect(sanitizeDownloadName('  my  photo  ')).toBe('my photo');
    expect(sanitizeDownloadName('...')).toBe('social-export');
    expect(sanitizeDownloadName('', 'fallback')).toBe('fallback');
  });

  it('builds per-size entry names and the archive name', () => {
    const instagram = defaultSocialPlatform();
    const story = socialFormatById(instagram, 'story')!;
    expect(socialExportFileName('summer sale', 'instagram', story)).toBe(
      'summer sale-instagram-1080x1920.png',
    );
    expect(socialZipFileName('summer sale')).toBe('summer sale.zip');
  });
});
