import type { APIRoute } from 'astro';
import {
  GITHUB_API_BASE,
  GITHUB_UPLOAD_BASE,
  MAX_UPLOAD_BYTES,
  getAppEnv,
  githubHeaders,
  jsonResponse,
  sanitizeApkFilename,
  verifyAdminRequest,
} from '../../../lib/github';

export const prerender = false;

export const POST: APIRoute = async ({ request, url, locals }) => {
  const env = getAppEnv(locals);
  const auth = verifyAdminRequest(request, env);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, {
      'Cache-Control': 'no-store',
    });
  }

  if (!env.GITHUB_TOKEN) {
    return jsonResponse(
      {
        ok: false,
        error: '伺服器尚未設定 GITHUB_TOKEN，無法上傳 APK 至 GitHub Releases。',
      },
      503,
      { 'Cache-Control': 'no-store' }
    );
  }

  const releaseId = url.searchParams.get('releaseId')?.trim() || '';
  if (!/^\d+$/.test(releaseId)) {
    return jsonResponse({ ok: false, error: '無效的 releaseId 參數。' }, 400, {
      'Cache-Control': 'no-store',
    });
  }

  const rawFilename = url.searchParams.get('filename') || '';
  const filename = sanitizeApkFilename(rawFilename);
  if (!filename) {
    return jsonResponse(
      { ok: false, error: '只支援上傳 .apk 檔案，且檔名不可包含非法字元。' },
      400,
      { 'Cache-Control': 'no-store' }
    );
  }

  const publish = url.searchParams.get('publish') !== '0';

  if (!request.body) {
    return jsonResponse({ ok: false, error: '未收到任何檔案內容。' }, 400, {
      'Cache-Control': 'no-store',
    });
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (!Number.isFinite(contentLength) || contentLength <= 0) {
      return jsonResponse({ ok: false, error: 'APK 檔案大小無效或為空。' }, 400, {
        'Cache-Control': 'no-store',
      });
    }
    if (contentLength > MAX_UPLOAD_BYTES) {
      return jsonResponse(
        {
          ok: false,
          error:
            '檔案超過 Cloudflare 單次上傳 100 MB 上限。請改為直接到 GitHub Releases 頁面上傳大於 100 MB 的 APK。',
        },
        413,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  try {
    // 1. If an asset with the same filename already exists on this release, remove it first
    const assetsRes = await fetch(`${GITHUB_API_BASE}/releases/${releaseId}/assets`, {
      headers: githubHeaders(env.GITHUB_TOKEN),
    });

    if (assetsRes.ok) {
      const assets = (await assetsRes.json()) as any[];
      const existingAsset = assets.find(
        (a) => String(a.name || '').toLowerCase() === filename.toLowerCase()
      );
      if (existingAsset?.id) {
        await fetch(`${GITHUB_API_BASE}/releases/assets/${existingAsset.id}`, {
          method: 'DELETE',
          headers: githubHeaders(env.GITHUB_TOKEN),
        });
      }
    }

    // 2. Stream the raw APK body directly to GitHub Uploads API without buffering in Worker RAM
    const uploadHeaders = githubHeaders(env.GITHUB_TOKEN, {
      'Content-Type': 'application/vnd.android.package-archive',
    });
    if (contentLengthHeader) {
      uploadHeaders['Content-Length'] = contentLengthHeader;
    }

    const uploadRes = await fetch(
      `${GITHUB_UPLOAD_BASE}/releases/${releaseId}/assets?name=${encodeURIComponent(filename)}`,
      {
        method: 'POST',
        headers: uploadHeaders,
        body: request.body,
      }
    );

    if (!uploadRes.ok) {
      const errJson = await uploadRes.json().catch(() => null);
      const errMsg = errJson?.message || `HTTP ${uploadRes.status}`;
      return jsonResponse(
        { ok: false, error: `上傳 APK 至 GitHub 失敗：${errMsg}` },
        uploadRes.status >= 400 && uploadRes.status < 500 ? uploadRes.status : 502,
        { 'Cache-Control': 'no-store' }
      );
    }

    const uploadedAsset = await uploadRes.json();

    // 3. Publish the release atomically once the APK asset is safely uploaded
    let releaseHtmlUrl = `https://github.com/lolowong430-cell/whyleader-app/releases`;
    let releaseTag = '';

    if (publish) {
      const publishRes = await fetch(`${GITHUB_API_BASE}/releases/${releaseId}`, {
        method: 'PATCH',
        headers: githubHeaders(env.GITHUB_TOKEN, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          draft: false,
          make_latest: 'true',
        }),
      });

      if (!publishRes.ok) {
        const errText = await publishRes.text();
        return jsonResponse(
          {
            ok: false,
            error: `APK 已上傳，但發佈 Release 失敗（HTTP ${publishRes.status}）：${errText}`,
          },
          502,
          { 'Cache-Control': 'no-store' }
        );
      }

      const published = await publishRes.json();
      releaseHtmlUrl = published.html_url || releaseHtmlUrl;
      releaseTag = published.tag_name || '';
    } else {
      const releaseRes = await fetch(`${GITHUB_API_BASE}/releases/${releaseId}`, {
        headers: githubHeaders(env.GITHUB_TOKEN),
      });
      if (releaseRes.ok) {
        const releaseJson = await releaseRes.json();
        releaseHtmlUrl = releaseJson.html_url || releaseHtmlUrl;
        releaseTag = releaseJson.tag_name || '';
      }
    }

    return jsonResponse(
      {
        ok: true,
        releaseId: Number(releaseId),
        tag: releaseTag,
        apkName: uploadedAsset.name,
        apkSizeBytes: uploadedAsset.size,
        apkUrl: uploadedAsset.browser_download_url,
        htmlUrl: releaseHtmlUrl,
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  } catch (err: any) {
    return jsonResponse(
      { ok: false, error: err?.message || '串流上傳 APK 時發生錯誤。' },
      500,
      { 'Cache-Control': 'no-store' }
    );
  }
};
