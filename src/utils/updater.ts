declare const __APP_VERSION__: string | undefined;

export const GITHUB_REPO = 'drewdus42/Flownet';
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases`;
export const LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
export const APP_VERSION = (
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim()
    ? __APP_VERSION__
    : '1.0.3'
).replace(/^v/i, '');

export type AppPlatform = 'windows' | 'linux' | 'macos';

export function detectPlatform(): AppPlatform {
  const p = (navigator.platform || navigator.userAgent || '').toLowerCase();
  if (p.includes('win')) return 'windows';
  if (p.includes('mac') || p.includes('darwin')) return 'macos';
  return 'linux';
}

export function normalizeVersion(raw: string): string {
  return (raw || '').trim().replace(/^v/i, '');
}

/**
 * Returns > 0 if `a` is newer than `b`, < 0 if older, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => {
    const clean = normalizeVersion(v);
    const [core, pre = ''] = clean.split('-', 2);
    const nums = core.split('.').map((part) => {
      const n = parseInt(part, 10);
      return Number.isFinite(n) ? n : 0;
    });
    while (nums.length < 3) nums.push(0);
    return { nums, pre };
  };

  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i];
  }
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  return pa.pre.localeCompare(pb.pre);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let u = 0;
  while (val >= 1024 && u < units.length - 1) {
    val /= 1024;
    u++;
  }
  return `${val.toFixed(u >= 2 ? 1 : 0)} ${units[u]}`;
}

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAsset[];
}

export interface UpdateCheckResult {
  status: 'update-available' | 'up-to-date' | 'error';
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  changelog: string;
  publishedAt: string;
  releaseUrl: string;
  downloadUrl: string | null;
  downloadFileName: string | null;
  downloadSizeBytes: number;
  platform: AppPlatform;
  checkedAt: number;
  error?: string;
}

function pickPlatformAsset(
  assets: GitHubReleaseAsset[],
  platform: AppPlatform
): GitHubReleaseAsset | null {
  if (!Array.isArray(assets) || assets.length === 0) return null;
  if (platform === 'windows') {
    return (
      assets.find((a) => /setup.*\.exe$/i.test(a.name || '')) ||
      assets.find((a) => /\.exe$/i.test(a.name || '')) ||
      null
    );
  }
  if (platform === 'macos') {
    return (
      assets.find((a) => /\.dmg$/i.test(a.name || '')) ||
      assets.find((a) => /\.pkg$/i.test(a.name || '')) ||
      null
    );
  }
  return (
    assets.find((a) => /\.pkg\.tar\.(gz|zst|xz)$/i.test(a.name || '')) ||
    assets.find((a) => /\.AppImage$/i.test(a.name || '')) ||
    null
  );
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const platform = detectPlatform();
  const checkedAt = Date.now();
  try {
    const resp = await fetch(LATEST_RELEASE_API_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
      },
      cache: 'no-store',
    });

    if (!resp.ok) {
      let msg = `GitHub API returned HTTP ${resp.status}.`;
      if (resp.status === 404) {
        msg = 'No public GitHub release found yet (or repository is private).';
      } else if (resp.status === 403) {
        msg = 'GitHub API rate limit reached. Try again later or check GitHub Releases.';
      }
      return {
        status: 'error',
        currentVersion: APP_VERSION,
        latestVersion: APP_VERSION,
        releaseName: '',
        changelog: '',
        publishedAt: '',
        releaseUrl: RELEASES_PAGE_URL,
        downloadUrl: null,
        downloadFileName: null,
        downloadSizeBytes: 0,
        platform,
        checkedAt,
        error: msg,
      };
    }

    const data = (await resp.json()) as GitHubReleaseResponse;
    const latestVersion = normalizeVersion(data.tag_name || data.name || APP_VERSION);
    const asset = pickPlatformAsset(data.assets || [], platform);
    const hasUpdate = compareSemver(latestVersion, APP_VERSION) > 0;

    return {
      status: hasUpdate ? 'update-available' : 'up-to-date',
      currentVersion: APP_VERSION,
      latestVersion,
      releaseName: (data.name || `Flownet v${latestVersion}`).trim(),
      changelog: (data.body || '').trim(),
      publishedAt: data.published_at || '',
      releaseUrl: data.html_url || RELEASES_PAGE_URL,
      downloadUrl: asset?.browser_download_url || null,
      downloadFileName: asset?.name || null,
      downloadSizeBytes: asset?.size || 0,
      platform,
      checkedAt,
    };
  } catch (err) {
    return {
      status: 'error',
      currentVersion: APP_VERSION,
      latestVersion: APP_VERSION,
      releaseName: '',
      changelog: '',
      publishedAt: '',
      releaseUrl: RELEASES_PAGE_URL,
      downloadUrl: null,
      downloadFileName: null,
      downloadSizeBytes: 0,
      platform,
      checkedAt,
      error:
        err instanceof Error
          ? `Could not reach GitHub: ${err.message}`
          : 'Could not reach GitHub to check for updates.',
    };
  }
}
