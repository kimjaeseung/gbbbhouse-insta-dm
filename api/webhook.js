/**
 * Meta(Instagram) Webhook 수신 엔드포인트
 *
 * GET  : Meta 가 Webhook URL 을 등록할 때 보내는 검증 요청(hub.challenge)에 응답
 * POST : 새 댓글 이벤트를 받아 게시글별 규칙에 맞으면 DM(Private Reply) 발송
 *
 * Vercel 의 Node.js 런타임은 Web 표준 핸들러(GET/POST)를 지원하고,
 * 이때 request.text() 로 "가공되지 않은 원문 본문"을 읽을 수 있어
 * Meta 서명(x-hub-signature-256) 검증이 정확히 동작합니다.
 */
import { resolveRules } from '../config/messages.js';
import { verifySignature } from '../lib/signature.js';
import { handleComment } from '../lib/handle-comment.js';
import { log } from '../lib/logger.js';

/* ------------------------------------------------------------------ *
 * GET — Webhook URL 검증
 * ------------------------------------------------------------------ */
export async function GET(request, context = {}) {
  const env = context?.env ?? process.env;
  const url = new URL(request.url);
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');
  const expected = String(env.META_VERIFY_TOKEN ?? '').trim();

  if (mode !== 'subscribe') {
    return text('Bad Request: hub.mode must be "subscribe"', 400);
  }
  if (!expected) {
    log('error', 'verify_rejected', { reason: 'META_VERIFY_TOKEN_NOT_SET' });
    return text('Forbidden: META_VERIFY_TOKEN is not set on the server', 403);
  }
  if (token !== expected) {
    log('warn', 'verify_rejected', { reason: 'VERIFY_TOKEN_MISMATCH' });
    return text('Forbidden: verify token mismatch', 403);
  }

  log('info', 'verify_ok', {});
  // Meta 는 challenge 값을 "그대로" 돌려줄 것을 요구합니다.
  return text(challenge ?? '', 200);
}

/* ------------------------------------------------------------------ *
 * POST — 댓글 이벤트 처리
 * ------------------------------------------------------------------ */
export async function POST(request, context = {}) {
  const env = context?.env ?? process.env;
  const fetchImpl = context?.fetchImpl ?? globalThis.fetch;
  const startedAt = Date.now();

  const rawBody = await request.text();
  const signature =
    request.headers.get('x-hub-signature-256') ?? request.headers.get('x-hub-signature');

  const verification = verifySignature(rawBody, signature, env.META_APP_SECRET);
  if (!verification.ok) {
    log('warn', 'signature_rejected', { reason: verification.reason, bytes: rawBody.length });
    return json({ ok: false, error: 'invalid_signature', reason: verification.reason }, 401);
  }

  let payload;
  try {
    payload = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    log('warn', 'invalid_json', { bytes: rawBody.length });
    return json({ ok: false, error: 'invalid_json' }, 400);
  }

  const rules = resolveRules(env);
  const results = [];
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      // 이 Webhook 은 comments 필드만 구독합니다. 다른 필드는 조용히 건너뜁니다.
      if (String(change?.field ?? '') !== 'comments') continue;
      results.push(await handleComment(change?.value ?? {}, { rules, env, fetchImpl }));
    }
  }

  const sent = results.filter((r) => r.status === 'sent').length;
  const failed = results.filter((r) => r.status === 'error').length;

  log('info', 'webhook_processed', {
    comments: results.length,
    sent,
    failed,
    skipped: results.filter((r) => r.status === 'skipped').length,
    ms: Date.now() - startedAt,
  });

  // Meta 는 2xx 가 아니면 같은 이벤트를 다시 보냅니다.
  // 발송 실패는 로그와 응답 본문으로 남기고 200 을 돌려 재전송 폭주를 막습니다.
  return json({ ok: true, comments: results.length, sent, failed, results }, 200);
}

/* ------------------------------------------------------------------ *
 * 응답 헬퍼
 * ------------------------------------------------------------------ */
function json(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function text(body, status = 200) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
