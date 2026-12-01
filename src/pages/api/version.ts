import type { APIRoute } from 'astro';

export const prerender = false;

export const GET: APIRoute = async () => {
  try {
    const res = await fetch(
      'https://api.github.com/repos/lolowong430-cell/whyleader-app/releases/latest',
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'WhyLeader-App-Updater/1.0',
        },
      }
    );

    if (!res.ok) {
      return new Response(
        JSON.stringify({ status: 'no_release', version: '0.0.0', apkUrl: null }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'public, s-maxage=300',
          },
        }
      );
    }

    const release = await res.json();
    const apkAsset = (release.assets || []).find((a: any) =>
      String(a.name || '').toLowerCase().endsWith('.apk')
    );

    return new Response(
      JSON.stringify({
        status: 'ok',
        version: release.tag_name || 'v1.0.0',
        name: release.name || release.tag_name,
        notes: release.body || '',
        publishedAt: release.published_at,
        apkName: apkAsset ? apkAsset.name : null,
        apkSizeBytes: apkAsset ? apkAsset.size : 0,
        apkUrl: apkAsset ? apkAsset.browser_download_url : null,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=60',
        },
      }
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ status: 'error', message: err?.message || String(err) }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};