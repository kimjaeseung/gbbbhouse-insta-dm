/**
 * Meta Threads Graph API 호출 모음 (외부 패키지 없이 표준 fetch 만 사용).
 *
 * 기본 주소: https://graph.threads.net/v1.0
 */

const THREADS_BASE = 'https://graph.threads.net/v1.0';
const DEFAULT_TIMEOUT_MS = 10_000;

export class ThreadsApiError extends Error {
  constructor(message, { status = 0, code = null, type = null, body = null } = {}) {
    super(message);
    this.name = 'ThreadsApiError';
    this.status = status;
    this.code = code;
    this.type = type;
    this.body = body;
  }

  toJSON() {
    return {
      name: this.name,
      message: this.message,
      status: this.status,
      code: this.code,
      type: this.type,
    };
  }
}

export async function threadsRequest(
  pathname,
  { method = 'GET', token, params, body, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {},
) {
  const accessToken = String(token ?? '').trim();
  if (!accessToken) {
    throw new ThreadsApiError('THREADS_ACCESS_TOKEN 이 설정되지 않았습니다.', { code: 'missing_token' });
  }
  if (typeof fetchImpl !== 'function') {
    throw new ThreadsApiError('fetch 를 사용할 수 없습니다.', { code: 'no_fetch' });
  }

  const suffix = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const url = new URL(`${THREADS_BASE}${suffix}`);
  if (params && typeof params === 'object') {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    }
  }
  url.searchParams.set('access_token', accessToken);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  let rawText = '';
  try {
    response = await fetchImpl(url.toString(), {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    rawText = await response.text();
  } catch (error) {
    clearTimeout(timer);
    const aborted = error?.name === 'AbortError';
    throw new ThreadsApiError(
      aborted ? `Threads API 응답 시간 초과 (${timeoutMs}ms)` : `Threads API 요청 실패: ${error?.message ?? error}`,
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
    throw new ThreadsApiError(apiError.message || `Threads API ${response.status} 오류`, {
      status: response.status,
      code: apiError.code ?? null,
      type: apiError.type ?? null,
      body: json,
    });
  }

  return json;
}

/**
 * 게시물 또는 답글의 하위 답글 목록을 조회합니다.
 */
export async function fetchThreadReplies({ threadId, token, limit = 50, after, fetchImpl } = {}) {
  return threadsRequest(`/${encodeURIComponent(String(threadId))}/replies`, {
    method: 'GET',
    token,
    params: {
      fields: 'id,text,username,timestamp',
      limit,
      after,
    },
    fetchImpl,
  });
}

/**
 * 특정 댓글에 이미 내 계정(selfUsernames)이 단 답글이 있는지 확인합니다.
 */
export async function hasSelfReply({ replyId, selfUsernames = ['gbbbhouse'], token, fetchImpl } = {}) {
  const selfSet = new Set(selfUsernames.map((u) => String(u).trim().toLowerCase()).filter(Boolean));
  const data = await fetchThreadReplies({ threadId: replyId, token, limit: 25, fetchImpl });
  const list = Array.isArray(data?.data) ? data.data : [];
  return list.some((item) => selfSet.has(String(item?.username ?? '').trim().toLowerCase()));
}

/**
 * 특정 댓글(replyToId)에 공개 답글을 작성하고 게시합니다.
 * 1) POST /me/threads (컨테이너 생성)
 * 2) POST /me/threads_publish (게시)
 */
export async function publishThreadReply({ replyToId, text, token, fetchImpl } = {}) {
  const created = await threadsRequest('/me/threads', {
    method: 'POST',
    token,
    params: {
      media_type: 'TEXT',
      text,
      reply_to_id: String(replyToId),
    },
    fetchImpl,
  });

  const creationId = created?.id;
  if (!creationId) {
    throw new ThreadsApiError('Threads 답글 컨테이너 생성 ID를 받지 못했습니다.', {
      code: 'missing_creation_id',
      body: created,
    });
  }

  const published = await threadsRequest('/me/threads_publish', {
    method: 'POST',
    token,
    params: {
      creation_id: String(creationId),
    },
    fetchImpl,
  });

  return {
    creationId: String(creationId),
    id: published?.id ? String(published.id) : null,
  };
}
