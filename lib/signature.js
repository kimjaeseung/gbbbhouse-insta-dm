/**
 * Meta Webhook 서명(x-hub-signature-256) 검증.
 *
 * Meta 는 요청 본문 "원문 바이트"에 META_APP_SECRET 으로 HMAC-SHA256 을 걸어
 * `sha256=<hex>` 형태의 헤더를 붙입니다. 그래서 JSON 을 파싱한 뒤 다시 문자열로
 * 만들면 서명이 맞지 않습니다. 이 프로젝트는 Web 표준 핸들러에서
 * `await request.text()` 로 원문을 그대로 받아 검증합니다.
 */
import crypto from 'node:crypto';

const ALGORITHMS = ['sha256', 'sha1'];

export function computeSignature(rawBody, secret, algorithm = 'sha256') {
  const hmac = crypto.createHmac(algorithm, secret);
  hmac.update(
    typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : Buffer.from(rawBody ?? ''),
  );
  return `${algorithm}=${hmac.digest('hex')}`;
}

/**
 * @returns {{ ok: boolean, skipped: boolean, reason: string }}
 *  - secret 이 없으면 검증을 건너뜁니다(skipped: true).
 *  - secret 이 있는데 헤더가 없거나 값이 다르면 ok: false.
 */
export function verifySignature(rawBody, headerValue, secret) {
  const appSecret = String(secret ?? '').trim();
  if (!appSecret) {
    return { ok: true, skipped: true, reason: 'no_secret' };
  }

  const header = typeof headerValue === 'string' ? headerValue.trim() : '';
  if (!header) {
    return { ok: false, skipped: false, reason: 'missing_header' };
  }

  const separatorIndex = header.indexOf('=');
  if (separatorIndex < 1) {
    return { ok: false, skipped: false, reason: 'malformed_header' };
  }

  const algorithm = header.slice(0, separatorIndex).toLowerCase();
  if (!ALGORITHMS.includes(algorithm)) {
    return { ok: false, skipped: false, reason: 'unsupported_algorithm' };
  }

  const provided = header.slice(separatorIndex + 1).toLowerCase();
  const expected = computeSignature(rawBody, appSecret, algorithm).split('=')[1];

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) {
    return { ok: false, skipped: false, reason: 'signature_mismatch' };
  }
  const equal = crypto.timingSafeEqual(a, b);
  return { ok: equal, skipped: false, reason: equal ? 'ok' : 'signature_mismatch' };
}
