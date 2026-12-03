import type { APIRoute } from 'astro';
import {
  GITHUB_API_BASE,
  getAppEnv,
  githubHeaders,
  jsonResponse,
  sanitizeTag,
  verifyAdminRequest,
} from '../../lib/github';

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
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
        error:
          '伺服器尚未設定 GITHUB_TOKEN，請先於 Cloudflare Workers Secrets 加入具備 Contents (Read & write) 權限的 Token。',
      },
      503,
      { 'Cache-Control': 'no-store' }
    );
  }

  let body: { tag?: string; title?: string; notes?: string; overwrite?: boolean };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: '無效的 JSON 請求內容。' }, 400, {
      'Cache-Control': 'no-store',
    });
  }

  const tag = sanitizeTag(String(body.tag || ''));
  if (!tag) {
    return jsonResponse(
      {
        ok: false,
        error: '版本標籤（Tag）格式不正確，只可使用英文字母、數字、點（.）、底線（_）或連字號（-），例如 v1.0.1。',
      },
      400,
      { 'Cache-Control': 'no-store' }
    );
  }

  const title = String(body.title || '').trim() || tag;
  const notes = String(body.notes || '').trim();
  const overwrite = Boolean(body.overwrite);
  const headers = githubHeaders(env.GITHUB_TOKEN, { 'Content-Type': 'application/json' });

  try {
    // 1. Check if a published release with this tag already exists
    const existingRes = await fetch(
      `${GITHUB_API_BASE}/releases/tags/${encodeURIComponent(tag)}`,
      { headers: githubHeaders(env.GITHUB_TOKEN) }
    );

    if (existingRes.ok) {
      const existing = await existingRes.json();
      if (!overwrite) {
        return jsonResponse(
          {
            ok: false,
            error: `版本標籤「${tag}」已存在。請使用新版本號（例如 v1.0.1），或勾選「覆蓋同名版本」。`,
          },
          409,
          { 'Cache-Control': 'no-store' }
        );
      }

      const patchRes = await fetch(`${GITHUB_API_BASE}/releases/${existing.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          name: title,
          body: notes || existing.body || '',
        }),
      });

      if (!patchRes.ok) {
        const errText = await patchRes.text();
        return jsonResponse(
          { ok: false, error: `更新現有 GitHub Release 失敗（HTTP ${patchRes.status}）：${errText}` },
          502,
          { 'Cache-Control': 'no-store' }
        );
      }

      const updated = await patchRes.json();
      return jsonResponse(
        {
          ok: true,
          releaseId: updated.id,
          tag: updated.tag_name,
          existing: true,
          publishAfterUpload: Boolean(updated.draft),
          htmlUrl: updated.html_url,
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    // 2. Reuse an orphaned draft with the same tag if a previous upload dropped halfway
    const listRes = await fetch(`${GITHUB_API_BASE}/releases?per_page=15`, {
      headers: githubHeaders(env.GITHUB_TOKEN),
    });
    if (listRes.ok) {
      const releases = (await listRes.json()) as any[];
      const matchingDraft = releases.find((r) => r.draft && r.tag_name === tag);
      if (matchingDraft) {
        const patchDraftRes = await fetch(`${GITHUB_API_BASE}/releases/${matchingDraft.id}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            tag_name: tag,
            name: title,
            body: notes,
            draft: true,
          }),
        });
        if (patchDraftRes.ok) {
          const updatedDraft = await patchDraftRes.json();
          return jsonResponse(
            {
              ok: true,
              releaseId: updatedDraft.id,
              tag: updatedDraft.tag_name,
              existing: true,
              publishAfterUpload: true,
              htmlUrl: updatedDraft.html_url,
            },
            200,
            { 'Cache-Control': 'no-store' }
          );
        }
      }
    }

    // 3. Create a new draft release so live downloads stay unaffected until APK upload finishes
    const createRes = await fetch(`${GITHUB_API_BASE}/releases`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        tag_name: tag,
        target_commitish: 'main',
        name: title,
        body: notes,
        draft: true,
        prerelease: false,
      }),
    });

    if (!createRes.ok) {
      const errJson = await createRes.json().catch(() => null);
      const msg = errJson?.message || `HTTP ${createRes.status}`;
      return jsonResponse(
        { ok: false, error: `建立 GitHub Release 失敗：${msg}` },
        createRes.status === 401 || createRes.status === 403 ? 502 : createRes.status,
        { 'Cache-Control': 'no-store' }
      );
    }

    const created = await createRes.json();
    return jsonResponse(
      {
        ok: true,
        releaseId: created.id,
        tag: created.tag_name,
        existing: false,
        publishAfterUpload: true,
        htmlUrl: created.html_url,
      },
      201,
      { 'Cache-Control': 'no-store' }
    );
  } catch (err: any) {
    return jsonResponse(
      { ok: false, error: err?.message || '建立 Release 時發生未知錯誤。' },
      500,
      { 'Cache-Control': 'no-store' }
    );
  }
};
