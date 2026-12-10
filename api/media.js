/**
 * 게시물 ID 확인용 헬퍼 엔드포인트
 *
 * GET /api/media?token=<ADMIN_SECRET>          (또는 헤더 x-admin-secret: <ADMIN_SECRET>)
 *   → 내 인스타그램 최근 게시물 목록(id, 캡션 미리보기, 종류, 링크, 작성시각)을 JSON 으로 반환
 *
 * 배포 직후 이 주소를 휴대폰 브라우저로 열면, 두 캐러셀 게시물의 MEDIA_ID 를
 * 바로 복사해 Vercel 환경변수 MEDIA_ID_1 / MEDIA_ID_2 에 넣을 수 있습니다.
 */
import crypto from 'node:crypto';
import { fetchRecentMedia, GraphApiError, resolveEndpoint } from '../lib/instagram.js';
import { resolveRules } from '../config/messages.js';
import { log } from '../lib/logger.js';

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 50;
const CAPTION_PREVIEW_LENGTH = 120;

export async function GET(request, context = {}) {
  const env = context?.env ?? process.env;
  const fetchImpl = context?.fetchImpl ?? globalThis.fetch;
  const url = new URL(request.url);

  const adminSecret = String(env.ADMIN_SECRET ?? '').trim();
  if (!adminSecret) {
    return json(
      {
        ok: false,
        error: 'ADMIN_SECRET_NOT_SET',
        message:
          'Vercel 환경변수에 ADMIN_SECRET 을 추가한 뒤 다시 배포해 주세요. (이 주소는 아무나 열 수 없도록 잠가 둡니다)',
      },
      500,
    );
  }

  const provided = String(
    url.searchParams.get('token') ??
      url.searchParams.get('key') ??
      request.headers.get('x-admin-secret') ??
      '',
  ).trim();

  if (!safeEqual(provided, adminSecret)) {
    log('warn', 'media_auth_rejected', { hasToken: Boolean(provided) });
    return json(
      { ok: false, error: 'UNAUTHORIZED', message: '?token=<ADMIN_SECRET> 또는 x-admin-secret 헤더가 필요합니다.' },
      401,
    );
  }

  if (!String(env.IG_ACCESS_TOKEN ?? '').trim()) {
    return json(
      { ok: false, error: 'IG_ACCESS_TOKEN_NOT_SET', message: 'Vercel 환경변수에 IG_ACCESS_TOKEN 을 넣어 주세요.' },
      500,
    );
  }

  const limitParam = Number.parseInt(url.searchParams.get('limit') ?? '', 10);
  const limit = Number.isFinite(limitParam)
    ? Math.min(Math.max(limitParam, 1), MAX_LIMIT)
    : DEFAULT_LIMIT;
  const after = url.searchParams.get('after');

  try {
    const { items, paging, account } = await fetchRecentMedia({ limit, after, env, fetchImpl });
    const rules = resolveRules(env);

    const decorated = items.map((item) => {
      const rule = rules.find((r) => r.mediaIds.includes(item.id)) ?? null;
      return {
        id: item.id,
        matchedRule: rule ? rule.key : null,
        media_type: item.media_type,
        timestamp: item.timestamp,
        permalink: item.permalink,
        caption_preview: preview(item.caption),
      };
    });

    log('info', 'media_listed', { count: decorated.length, limit });

    return json(
      {
        ok: true,
        count: decorated.length,
        account_used: account,
        api_endpoint: resolveEndpoint('/me/media', env),
        rules: rules.map((rule) => ({
          key: rule.key,
          name: rule.name,
          envKey: rule.mediaIdEnv,
          mediaIds: rule.mediaIds,
          configured: rule.mediaIds.length > 0,
          matchAllComments: rule.matchAllComments,
          keywords: rule.keywords,
        })),
        items: decorated,
        next_after: paging?.next ? (paging.cursors?.after ?? null) : null,
        hint:
          '자동 DM 을 보낼 게시물의 id 를 복사해 Vercel → Settings → Environment Variables 의 MEDIA_ID_1 / MEDIA_ID_2 에 넣고 Redeploy 하세요. matchedRule 이 rule1/rule2 로 표시되면 설정이 끝난 것입니다.',
      },
      200,
    );
  } catch (error) {
    const apiError =
      error instanceof GraphApiError ? error.toJSON() : { message: String(error?.message ?? error) };
    log('error', 'media_failed', { error: apiError });
    return json(
      {
        ok: false,
        error: 'GRAPH_API_ERROR',
        detail: apiError,
        message:
          '토큰이 만료되었거나(60일) 권한이 부족할 수 있습니다. IG_ACCESS_TOKEN 을 새로 발급해 다시 넣어 보세요.',
      },
      502,
    );
  }
}

function preview(caption) {
  const value = String(caption ?? '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  return value.length > CAPTION_PREVIEW_LENGTH
    ? `${value.slice(0, CAPTION_PREVIEW_LENGTH)}…`
    : value;
}

function safeEqual(a, b) {
  const bufferA = Buffer.from(String(a ?? ''), 'utf8');
  const bufferB = Buffer.from(String(b ?? ''), 'utf8');
  if (bufferA.length !== bufferB.length || bufferA.length === 0) return false;
  return crypto.timingSafeEqual(bufferA, bufferB);
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
