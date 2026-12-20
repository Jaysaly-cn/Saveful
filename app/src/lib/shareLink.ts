// Keep these rules in sync with pipeline/fetch.py. Never send surrounding share text.
const platforms: Record<string, string[]> = {
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  tiktok: ['tiktok.com'],
  instagram: ['instagram.com', 'instagr.am'],
  bilibili: ['bilibili.com', 'b23.tv', 'bili2233.cn'],
};

export function shareLink(text: string) {
  const links = /(?:^|[^a-z0-9_+./-])(https?:\/\/[^\s<>"“”‘’「」『』【】（）《》、，。！？；：…\u200b-\u200f\ufeff]+)/gi;
  let match;
  while ((match = links.exec(text))) {
    const raw = match[1];
    let end = raw.length;
    let extra = raw.split(')').length - raw.split('(').length;
    while (end > 0) {
      const char = raw[end - 1];
      if (char === ')' && extra > 0) extra--;
      else if (!"]}.,!?;'`".includes(char)) break;
      end--;
    }
    const url = raw.slice(0, end);
    const parts = /^https?:\/\/([a-z0-9.-]+)(?::([0-9]{1,5}))?(?:[/?#]|$)/i.exec(url);
    if (!parts || /[\\\x00-\x1f\x7f]|%(?![a-f0-9]{2})/i.test(url)) continue;
    const host = parts[1].toLowerCase();
    const port = Number(parts[2] ?? 443);
    if (port < 1 || port > 65535 || host.length > 253 || !/\.[a-z]{2,63}$/.test(host)
      || /\.(localhost|local|internal)$/.test(host)
      || !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) continue;
    const platform = Object.keys(platforms).find(key =>
      platforms[key].some(domain => host === domain || host.endsWith('.' + domain))) ?? 'web';
    return { url: url.replace(/^https?/i, scheme => scheme.toLowerCase()), platform };
  }
  return null;
}
