export const REPO_OWNER = 'lolowong430-cell';
export const REPO_NAME = 'whyleader-app';
export const GITHUB_API_BASE = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}`;
export const GITHUB_UPLOAD_BASE = `https://uploads.github.com/repos/${REPO_OWNER}/${REPO_NAME}`;
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB Cloudflare proxy limit

export interface AppEnv {
  GITHUB_TOKEN?: string;
  ADMIN_PASSWORD?: string;
}

export interface ReleaseInfo {
  id: number;
  version: string;
  title: string;
  notes: string;
  publishedAt: string | null;
  publishedDateHK: string;
  htmlUrl: string;
  apkName: string | null;
  apkSizeBytes: number;
  apkSizeMB: string | null;
  apkUrl: string | null;
}

export function getAppEnv(locals: unknown): AppEnv {
  const runtimeEnv = (locals as { runtime?: { env?: Record<string, unknown> } } | undefined)
    ?.runtime?.env;

  const githubToken =
    (typeof runtimeEnv?.GITHUB_TOKEN === 'string' && runtimeEnv.GITHUB_TOKEN.trim()) ||
    (typeof import.meta.env.GITHUB_TOKEN === 'string' && import.meta.env.GITHUB_TOKEN.trim()) ||
    undefined;

  const adminPassword =
    (typeof runtimeEnv?.ADMIN_PASSWORD === 'string' && runtimeEnv.ADMIN_PASSWORD.trim()) ||
    (typeof import.meta.env.ADMIN_PASSWORD === 'string' && import.meta.env.ADMIN_PASSWORD.trim()) ||
    undefined;

  return {
    GITHUB_TOKEN: githubToken,
    ADMIN_PASSWORD: adminPassword,
  };
}

export function githubHeaders(
  token?: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'WhyLeader-App-Portal/2.0',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

export function verifyAdminRequest(
  request: Request,
  env: AppEnv
): { ok: true } | { ok: false; status: number; error: string } {
  if (!env.ADMIN_PASSWORD) {
    return {
      ok: false,
      status: 503,
      error: '伺服器尚未設定 ADMIN_PASSWORD，請先於 Cloudflare Workers Secrets 加入。',
    };
  }

  const headerPassword = request.headers.get('x-admin-password') || '';
  const authHeader = request.headers.get('authorization') || '';
  const bearerPassword = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const supplied = headerPassword || bearerPassword;

  if (!supplied || !timingSafeEqual(supplied, env.ADMIN_PASSWORD)) {
    return {
      ok: false,
      status: 401,
      error: '管理員密碼錯誤。',
    };
  }

  return { ok: true };
}

export function sanitizeApkFilename(raw: string): string | null {
  const base = raw.split(/[\\/]/).pop()?.trim() || '';
  if (!base.toLowerCase().endsWith('.apk')) return null;
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+/, '');
  if (!cleaned || !cleaned.toLowerCase().endsWith('.apk') || cleaned.length > 128) {
    return null;
  }
  return cleaned;
}

export function sanitizeTag(raw: string): string | null {
  const tag = raw.trim();
  if (!tag || tag.length > 64) return null;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(tag)) return null;
  return tag;
}

export function mapReleaseJson(json: any): ReleaseInfo {
  const apk = (json.assets || []).find((a: any) =>
    String(a.name || '').toLowerCase().endsWith('.apk')
  );
  return {
    id: Number(json.id),
    version: json.tag_name || 'v1.0.0',
    title: json.name || json.tag_name || 'WhyLeader Android',
    notes: json.body || '最新穩定版本',
    publishedAt: json.published_at || null,
    publishedDateHK: json.published_at
      ? new Date(json.published_at).toLocaleDateString('zh-HK')
      : '',
    htmlUrl: json.html_url || `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases`,
    apkName: apk ? String(apk.name) : null,
    apkSizeBytes: apk ? Number(apk.size || 0) : 0,
    apkSizeMB: apk ? (Number(apk.size || 0) / (1024 * 1024)).toFixed(1) : null,
    apkUrl: apk ? String(apk.browser_download_url) : null,
  };
}

export async function fetchLatestRelease(
  token?: string,
  options: { bypassCache?: boolean } = {}
): Promise<{ release: ReleaseInfo | null; error: string | null; status: number }> {
  try {
    const init: RequestInit & { cf?: Record<string, unknown> } = {
      headers: githubHeaders(token),
    };
    if (!options.bypassCache) {
      init.cf = { cacheTtl: token ? 30 : 120, cacheEverything: true };
    }

    const res = await fetch(`${GITHUB_API_BASE}/releases/latest`, init);

    if (res.status === 404) {
      return { release: null, error: null, status: 404 };
    }
    if (!res.ok) {
      const remaining = res.headers.get('x-ratelimit-remaining');
      const hint =
        res.status === 403 && remaining === '0'
          ? 'GitHub API 暫時達到頻率上限，請稍後重試。'
          : `GitHub API 回傳 HTTP ${res.status}`;
      return { release: null, error: hint, status: res.status };
    }

    const json = await res.json();
    return { release: mapReleaseJson(json), error: null, status: 200 };
  } catch (err: any) {
    return {
      release: null,
      error: err?.message || '無法連線至 GitHub Releases',
      status: 500,
    };
  }
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}
