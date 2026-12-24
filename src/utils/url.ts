import { SearchEngineId } from '../types';

export const SEARCH_ENGINES: Record<
  SearchEngineId,
  { id: SearchEngineId; label: string; urlTemplate: string }
> = {
  google: { id: 'google', label: 'Google', urlTemplate: 'https://www.google.com/search?q=%s' },
  duckduckgo: { id: 'duckduckgo', label: 'DuckDuckGo', urlTemplate: 'https://duckduckgo.com/?q=%s' },
  brave: { id: 'brave', label: 'Brave Search', urlTemplate: 'https://search.brave.com/search?q=%s' },
  bing: { id: 'bing', label: 'Bing', urlTemplate: 'https://www.bing.com/search?q=%s' },
  kagi: { id: 'kagi', label: 'Kagi', urlTemplate: 'https://kagi.com/search?q=%s' },
  ecosia: { id: 'ecosia', label: 'Ecosia', urlTemplate: 'https://www.ecosia.org/search?q=%s' },
  custom: { id: 'custom', label: 'Custom', urlTemplate: 'https://www.google.com/search?q=%s' },
};

export function normalizeUserInputToUrl(
  raw: string,
  engine: SearchEngineId = 'google',
  customTemplate?: string
): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'https://accounts.google.com';
  if (/^(https?|moz-extension|chrome-extension|extension):\/\//i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/.*)?$/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (!/\s/.test(trimmed) && /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(\/.*)?$/.test(trimmed)) {
    return `https://${trimmed}`;
  }
  const encoded = encodeURIComponent(trimmed);
  if (engine === 'custom' && customTemplate?.trim()) {
    return customTemplate.includes('%s')
      ? customTemplate.replace('%s', encoded)
      : `${customTemplate}${encoded}`;
  }
  return (SEARCH_ENGINES[engine] || SEARCH_ENGINES.google).urlTemplate.replace('%s', encoded);
}

export function getDisplayHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function getFallbackFavicon(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(parsed.hostname)}&sz=64`;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
