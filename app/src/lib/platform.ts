// How each source site is shown: its name on a tag in the site's own color.
export interface PlatformStyle { label: string; bg: string; fg: string; gradient?: [string, string, ...string[]] }

const P: Record<string, PlatformStyle> = {
  tiktok: { label: 'TikTok', bg: '#000000', fg: '#FFFFFF' },
  youtube: { label: 'YouTube', bg: '#FF0033', fg: '#FFFFFF' },
  instagram: { label: 'Instagram', bg: '#DD2A7B', fg: '#FFFFFF', gradient: ['#FEDA75', '#F58529', '#DD2A7B', '#8134AF'] },
  bilibili: { label: 'bilibili', bg: '#FB7299', fg: '#FFFFFF' },
  upload: { label: 'Upload', bg: '#8E8E93', fg: '#FFFFFF' },
  web: { label: 'Web', bg: '#8E8E93', fg: '#FFFFFF' },
};

export function platformStyle(p: string | null | undefined): PlatformStyle {
  if (p && P[p]) return P[p];
  return { label: p ? p[0].toUpperCase() + p.slice(1) : 'Video', bg: '#8E8E93', fg: '#FFFFFF' };
}

export const SEEKABLE = ['youtube', 'bilibili'];

/** Guess the site from a pasted link, for the Save screen. */
export function platformOfUrl(url: string): string | null {
  const u = url.toLowerCase();
  if (/youtube\.com|youtu\.be/.test(u)) return 'youtube';
  if (/tiktok\.com/.test(u)) return 'tiktok';
  if (/instagram\.com/.test(u)) return 'instagram';
  if (/bilibili\.com|b23\.tv/.test(u)) return 'bilibili';
  if (/^https?:\/\//.test(u.trim())) return 'web';
  return null;
}

export function fmtDuration(s: number | null | undefined): string | null {
  if (!s || s <= 0) return null;
  const m = Math.floor(s / 60), sec = Math.round(s % 60);
  if (m >= 60) return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

/** First http(s) link in a piece of shared text ("Check this out! https://vm.tiktok.com/..."). */
export function extractUrl(text: string | null | undefined): string | null {
  const m = (text || '').match(/https?:\/\/[^\s"'<>]+/i);
  return m ? m[0].replace(/[),.!?，。]+$/, '') : null;
}

/** A link from one of the video sites we can read (not just any web page). */
export function videoPlatformOf(text: string | null | undefined): { url: string; platform: string } | null {
  const url = extractUrl(text);
  const p = url ? platformOfUrl(url) : null;
  return url && p && p !== 'web' ? { url, platform: p } : null;
}
