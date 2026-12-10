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
 * POST /me/messages  { recipient: { comment_id }, message: { text } }
 * - 댓글 1건당 1회, 댓글 작성 후 7일 이내에만 가능합니다.
 */
export async function sendPrivateReply({ commentId, text, env = process.env, fetchImpl = globalThis.fetch }) {
  return graphRequest('/me/messages', {
    method: 'POST',
    token: env.IG_ACCESS_TOKEN,
    body: {
      recipient: { comment_id: commentId },
      message: { text },
    },
    env,
    fetchImpl,
  });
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
