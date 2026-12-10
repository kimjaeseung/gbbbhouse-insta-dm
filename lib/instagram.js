/**
 * Instagram Graph API 호출 모음 (외부 패키지 없이 표준 fetch 만 사용).
 *
 * 기본 주소: https://graph.instagram.com/v21.0
 *  - IG_API_BASE 로 호스트를, IG_API_VERSION 으로 버전을 바꿀 수 있습니다.
 *    (IG_API_BASE 에 이미 /v21.0 같은 버전이 들어 있으면 중복으로 붙이지 않습니다)
 */

const DEFAULT_BASE = 'https://graph.instagram.com';
const DEFAULT_VERSION = 'v21.0';
const DEFAULT_TIMEOUT_MS = 10_000;

export class GraphApiError extends Error {
  constructor(message, { status = 0, code = null, subcode = null, type = null, body = null } = {}) {
    super(message);
    this.name = 'GraphApiError';
    this.status = status;
    this.code = code;
    this.subcode = subcode;
    this.type = type;
    this.body = body;
  }

  toJSON() {
    return {
      name: this.name,
      message: this.message,
      status: this.status,
      code: this.code,
      subcode: this.subcode,
      type: this.type,
    };
  }
}

/** https://graph.instagram.com/v21.0 + /me/messages 형태의 완성된 URL 을 만듭니다. */
export function resolveEndpoint(pathname, env = process.env) {
  const rawBase = String(env.IG_API_BASE || DEFAULT_BASE)
    .trim()
    .replace(/\/+$/, '');
  const version = String(env.IG_API_VERSION || DEFAULT_VERSION)
    .trim()
    .replace(/^\/+|\/+$/g, '');
  const baseHasVersion = /\/v\d+(?:\.\d+)?$/.test(rawBase);
  const base = baseHasVersion ? rawBase : `${rawBase}/${version}`;
  const suffix = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return `${base}${suffix}`;
}

/**
 * Graph API 공통 호출.
 * 응답이 2xx 가 아니면 GraphApiError 를 던집니다.
 */
export async function graphRequest(
  pathname,
  { method = 'GET', token, body, env = process.env, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  const accessToken = String(token ?? '').trim();
  if (!accessToken) {
    throw new GraphApiError('IG_ACCESS_TOKEN 이 설정되지 않았습니다.', { code: 'missing_token' });
  }
  if (typeof fetchImpl !== 'function') {
    throw new GraphApiError('fetch 를 사용할 수 없습니다. (Node.js 18 이상 필요)', { code: 'no_fetch' });
  }

  const url = resolveEndpoint(pathname, env);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  let rawText = '';
  try {
    response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    rawText = await response.text();
  } catch (error) {
    clearTimeout(timer);
    const aborted = error?.name === 'AbortError';
    throw new GraphApiError(
      aborted ? `Graph API 응답 시간 초과 (${timeoutMs}ms)` : `Graph API 요청 실패: ${error?.message ?? error}`,
      { code: aborted ? 'timeout' : 'network_error' },
    );
  } finally {
    clearTimeout(timer);
  }

  let json = {};
  if (rawText) {
    try {
      json = JSON.parse(rawText);
    } catch {
      json = { raw: rawText };
    }
  }

  if (!response.ok) {
    const apiError = json?.error ?? {};
    throw new GraphApiError(apiError.message || `Graph API ${response.status} 오류`, {
      status: response.status,
      code: apiError.code ?? null,
      subcode: apiError.error_subcode ?? null,
      type: apiError.type ?? null,
      body: json,
    });
  }

  return json;
}

/**
 * 댓글 단 사람에게 1:1 DM 보내기 (Private Reply).
 * POST /me/messages  { recipient: { comment_id }, message: {...} }
 * - 댓글 1건당 1회, 댓글 작성 후 7일 이내에만 가능합니다.
 * - message 는 텍스트({text}) 뿐 아니라 버튼/템플릿(attachment)도 그대로 넣을 수 있습니다.
 */
export async function sendPrivateReplyMessage({
  commentId,
  message,
  env = process.env,
  fetchImpl = globalThis.fetch,
}) {
  return postMessage(
    {
      recipient: { comment_id: commentId },
      message,
    },
    { env, fetchImpl },
  );
}

/** 텍스트 Private Reply (기존 호환용) */
export async function sendPrivateReply({ commentId, text, env = process.env, fetchImpl = globalThis.fetch }) {
  return sendPrivateReplyMessage({ commentId, message: { text }, env, fetchImpl });
}

/**
 * 팔로우 확인 버튼을 누른 사람에게 일반 DM 보내기(팔로우 확인 후 본문).
 * POST /me/messages  { recipient: { id: <IGSID> }, message: {...} }
 * - 사용자가 먼저 버튼을 눌렀으므로 24시간 메시지 창 안에서 보낼 수 있습니다.
 */
export async function sendDirectMessage({
  recipientId,
  message,
  env = process.env,
  fetchImpl = globalThis.fetch,
}) {
  return postMessage(
    {
      recipient: { id: String(recipientId) },
      message,
    },
    { env, fetchImpl },
  );
}

/**
 * DM 발송 공통 처리.
 *
 * 기본은 POST /me/messages 입니다. 그런데 토큰 종류에 따라 '/me' 가 풀리지 않아
 * 400 code 100 ("Object with ID 'me' does not exist ... does not support this operation")
 * 이 나는 경우가 있어, 그때만 IG_USER_ID 로 한 번 더 시도합니다.
 * (발송 자체가 거절된 응답이므로 중복 발송 위험은 없습니다)
 */
async function postMessage(body, { env, fetchImpl }) {
  try {
    return await graphRequest('/me/messages', {
      method: 'POST',
      token: env.IG_ACCESS_TOKEN,
      body,
      env,
      fetchImpl,
    });
  } catch (error) {
    const igUserId = String(env.IG_USER_ID ?? '').trim();
    const retryable =
      Boolean(igUserId) &&
      error instanceof GraphApiError &&
      Number(error.code) === 100 &&
      /object with id ['"]?me['"]?|unsupported (post )?request|does not support this operation/i.test(
        String(error.message ?? ''),
      );
    if (!retryable) throw error;

    return graphRequest(`/${encodeURIComponent(igUserId)}/messages`, {
      method: 'POST',
      token: env.IG_ACCESS_TOKEN,
      body,
      env,
      fetchImpl,
    });
  }
}

/**
 * 이 사람이 내 계정을 팔로우하는지 확인합니다.
 * GET /{igsid}?fields=is_user_follow_business&access_token=...
 *
 * 반환값
 *  - { ok: true,  following: true|false }        : 확인 성공
 *  - { ok: false, reason: 'unsupported' }        : 필드 미지원/권한 오류 (400·403 등)
 *  - { ok: false, reason: 'error' }              : 네트워크·토큰 등 그 밖의 오류
 *  - { ok: false, reason: 'field_missing' }      : 200 인데 필드가 없음
 * 호출한 쪽이 STRICT_FOLLOW_CHECK 여부에 따라 대체(fail-open) 동작을 정합니다.
 */
export async function fetchFollowStatus({
  userId,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const igsid = String(userId ?? '').trim();
  if (!igsid) return { ok: false, reason: 'error', error: { message: 'sender id 가 없습니다.' } };

  const token = String(env.IG_ACCESS_TOKEN ?? '').trim();
  if (!token) return { ok: false, reason: 'error', error: { code: 'missing_token' } };

  const params = new URLSearchParams({
    fields: 'is_user_follow_business',
    access_token: token,
  });

  let json;
  try {
    json = await graphRequest(`/${encodeURIComponent(igsid)}?${params.toString()}`, {
      method: 'GET',
      token,
      env,
      fetchImpl,
    });
  } catch (error) {
    const apiError =
      error instanceof GraphApiError ? error.toJSON() : { message: String(error?.message ?? error) };
    const status = Number(error?.status ?? 0);
    const rawCode = error?.code ?? null;
    const code = Number(rawCode ?? 0);
    // 400(잘못된 필드) / 403(권한 없음) 은 "이 API 로는 확인할 수 없음"으로 봅니다.
    const unsupported =
      [400, 403].includes(status) || [100, 200, 10, 3].includes(code) || rawCode === 'missing_token';
    return {
      ok: false,
      reason: unsupported ? 'unsupported' : 'error',
      error: apiError,
    };
  }

  const value = json?.is_user_follow_business;
  if (typeof value === 'boolean') {
    return { ok: true, following: value };
  }
  if (value === 'true' || value === 'false') {
    return { ok: true, following: value === 'true' };
  }
  return { ok: false, reason: 'field_missing', error: { message: 'is_user_follow_business 없음' } };
}

/** 댓글에 공개 대댓글 남기기. POST /{comment_id}/replies  { message } */
export async function replyToComment({ commentId, text, env = process.env, fetchImpl = globalThis.fetch }) {
  return graphRequest(`/${encodeURIComponent(commentId)}/replies`, {
    method: 'POST',
    token: env.IG_ACCESS_TOKEN,
    body: { message: text },
    env,
    fetchImpl,
  });
}

/** 내 최근 게시물 목록. GET /me/media?fields=... */
export async function fetchRecentMedia({
  limit = 25,
  after = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const configured = String(env.IG_USER_ID || '').trim();
  const params = new URLSearchParams({
    fields: 'id,caption,media_type,media_url,permalink,timestamp',
    limit: String(limit),
  });
  if (after) params.set('after', String(after));

  const request = (account) =>
    graphRequest(`/${encodeURIComponent(account)}/media?${params.toString()}`, {
      method: 'GET',
      token: env.IG_ACCESS_TOKEN,
      env,
      fetchImpl,
    });

  let json;
  let account = configured || 'me';
  try {
    json = await request(account);
  } catch (error) {
    // IG_USER_ID 가 이 토큰의 계정 ID 형식과 맞지 않으면(앱스코프 ID 혼동 등)
    // /me 로 한 번 더 시도합니다. /me 는 토큰 주인 계정을 가리킵니다.
    const canRetry =
      account !== 'me' &&
      error instanceof GraphApiError &&
      [10, 100, 110].includes(Number(error.code));
    if (!canRetry) throw error;
    json = await request('me');
    account = 'me';
  }

  const data = Array.isArray(json?.data) ? json.data : [];
  return {
    account,
    items: data.map((item) => ({
      id: String(item.id),
      caption: typeof item.caption === 'string' ? item.caption : '',
      media_type: item.media_type ?? null,
      media_url: item.media_url ?? null,
      permalink: item.permalink ?? null,
      timestamp: item.timestamp ?? null,
    })),
    paging: json?.paging ?? null,
  };
}

/**
 * 게시물에 달린 댓글 목록. GET /{media_id}/comments?fields=id,text,from,timestamp&limit=50
 * 이미 달린 기존 댓글에 DM 을 보내는 백필(api/backfill.js)에서 사용합니다.
 */
export async function fetchMediaComments({
  mediaId,
  limit = 50,
  after = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const id = String(mediaId ?? '').trim();
  if (!id) throw new GraphApiError('mediaId 가 없습니다.', { code: 'missing_media_id' });

  const params = new URLSearchParams({
    fields: 'id,text,from,timestamp',
    limit: String(limit),
  });
  if (after) params.set('after', String(after));

  const json = await graphRequest(`/${encodeURIComponent(id)}/comments?${params.toString()}`, {
    method: 'GET',
    token: env.IG_ACCESS_TOKEN,
    env,
    fetchImpl,
  });

  const data = Array.isArray(json?.data) ? json.data : [];
  return {
    account: id,
    items: data.map((item) => ({
      id: String(item.id),
      text: typeof item.text === 'string' ? item.text : '',
      from: item.from
        ? {
            id: item.from.id ? String(item.from.id) : '',
            username: item.from.username ?? null,
          }
        : null,
      timestamp: item.timestamp ?? null,
    })),
    paging: json?.paging ?? null,
    nextAfter: json?.paging?.next ? (json.paging.cursors?.after ?? null) : null,
  };
}
