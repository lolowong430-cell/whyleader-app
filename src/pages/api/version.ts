import type { APIRoute } from 'astro';
import { fetchLatestRelease, getAppEnv, jsonResponse } from '../../lib/github';

export const prerender = false;

export const GET: APIRoute = async ({ locals, url }) => {
  const env = getAppEnv(locals);
  const bypassCache = url.searchParams.get('refresh') === '1';

  const { release, error, status } = await fetchLatestRelease(env.GITHUB_TOKEN, {
    bypassCache,
  });

  if (status === 404 || (!release && !error)) {
    return jsonResponse(
      { status: 'no_release', version: '0.0.0', apkUrl: null },
      200,
      {
        'Cache-Control': bypassCache ? 'no-store' : 'public, s-maxage=60, stale-while-revalidate=60',
      }
    );
  }

  if (error || !release) {
    return jsonResponse(
      { status: 'error', message: error || 'Failed to fetch release' },
      502,
      { 'Cache-Control': 'no-store' }
    );
  }

  return jsonResponse(
    {
      status: 'ok',
      version: release.version,
      name: release.title,
      notes: release.notes,
      publishedAt: release.publishedAt,
      apkName: release.apkName,
      apkSizeBytes: release.apkSizeBytes,
      apkUrl: release.apkUrl,
    },
    200,
    {
      'Cache-Control': bypassCache
        ? 'no-store'
        : 'public, s-maxage=60, stale-while-revalidate=60',
    }
  );
};
