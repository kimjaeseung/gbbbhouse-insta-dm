/**
 * 인스타 DM(messaging) 이벤트 1건 처리.
 *
 * 흐름
 *   댓글 → 1차 DM(팔로우 확인 버튼, payload = FOLLOW_CHECK:rule1)
 *   사용자가 버튼 클릭 → Meta 가 entry[].messaging[] 로 postback(또는 quick_reply) 전송
 *   → sender.id(IGSID) 로 is_user_follow_business 확인
 *      · true  → 본문 DM(recipient.id) 발송
 *      · false → 본문 DM 을 보내지 않고 \"아직 팔로우가 확인되지 않았어요\" 재안내 + 버튼 재발송
 *      · 확인 불가(400/403 등) → STRICT_FOLLOW_CHECK=true 가 아니면 본문 DM 발송(fail-open)
 *
 * api/webhook.js 는 수신/검증만 담당하고, 판단은 여기에 모읍니다.
 */
import {
  FOLLOW_CHECK_PREFIX,
  buildFollowGateMessage,
  isStrictFollowCheck,
  parseFollowCheckPayload,
} from '../config/messages.js';
import {
  sendDirectMessage,
  fetchFollowStatus,
  GraphApiError,
} from './instagram.js';
import { isDuplicate } from './dedupe.js';
import { log, maskId } from './logger.js';

/** postback.payload 또는 message.quick_reply.payload */
export function readPayload(event) {
  const fromPostback = event?.postback?.payload;
  if (typeof fromPostback === 'string' && fromPostback.trim()) return fromPostback.trim();
  const fromQuickReply = event?.message?.quick_reply?.payload;
  if (typeof fromQuickReply === 'string' && fromQuickReply.trim()) return fromQuickReply.trim();
  return '';
}

/** Meta 재전송으로 같은 클릭이 두 번 처리되지 않도록 쓰는 키 (mid 우선) */
function eventDedupeKey(event) {
  const mid = event?.message?.mid ?? event?.postback?.mid ?? null;
  return mid ? `msg:${mid}` : null;
}

function apiErrorOf(error) {
  return error instanceof GraphApiError ? error.toJSON() : { message: String(error?.message ?? error) };
}

/** 본문(링크·프롬프트) DM — recipient.id 로 보냅니다. */
async function sendBodyDm(rule, senderId, { env, fetchImpl }) {
  const result = await sendDirectMessage({
    recipientId: senderId,
    message: { text: rule.message },
    env,
    fetchImpl,
  });
  return result?.message_id ?? null;
}

export async function handleMessaging(
  event,
  { rules = [], env = process.env, fetchImpl = globalThis.fetch } = {},
) {
  const senderId = String(event?.sender?.id ?? '').trim();
  const payload = readPayload(event);
  const base = { senderId: maskId(senderId) };

  if (!senderId) {
    return { status: 'skipped', reason: 'missing_sender' };
  }

  // 버튼(payload) 이 아닌 일반 채팅 메시지 등은 이 Webhook 이 할 일이 없습니다.
  if (!payload) {
    return { status: 'skipped', ...base, reason: 'no_postback_payload' };
  }
  if (!payload.startsWith(FOLLOW_CHECK_PREFIX)) {
    return { status: 'skipped', ...base, reason: 'ignored_payload', payload };
  }

  const ruleKey = parseFollowCheckPayload(payload);
  const rule = (rules ?? []).find((r) => r.key === ruleKey) ?? null;
  if (!rule) {
    return { status: 'skipped', ...base, reason: 'unknown_rule', payload };
  }

  // 내 계정(IG_USER_ID)이 누른 것이면 무시 — 자기 자신에게 DM 을 보내는 루프 방지
  const selfId = String(env.IG_USER_ID ?? '').trim();
  if (selfId && senderId === selfId) {
    return { status: 'skipped', ...base, rule: rule.key, reason: 'self_message' };
  }

  const dedupeKey = eventDedupeKey(event);
  if (dedupeKey && isDuplicate(dedupeKey)) {
    return { status: 'skipped', ...base, rule: rule.key, reason: 'duplicate' };
  }

  if (!String(env.IG_ACCESS_TOKEN ?? '').trim()) {
    log('error', 'follow_check_failed', {
      rule: rule.key,
      senderId: maskId(senderId),
      reason: 'IG_ACCESS_TOKEN_MISSING',
    });
    return { status: 'error', ...base, rule: rule.key, reason: 'missing_access_token' };
  }

  // 1) 실제 팔로우 여부 확인
  const follow = await fetchFollowStatus({ userId: senderId, env, fetchImpl });
  const strict = isStrictFollowCheck(env);

  // 2) 팔로우 O → 본문 DM
  if (follow.ok && follow.following === true) {
    try {
      const dmId = await sendBodyDm(rule, senderId, { env, fetchImpl });
      log('info', 'follow_check_passed', {
        rule: rule.key,
        senderId: maskId(senderId),
        messageId: maskId(dmId),
      });
      return { status: 'sent', ...base, rule: rule.key, followStatus: 'followed', dmId };
    } catch (error) {
      const apiError = apiErrorOf(error);
      log('error', 'follow_dm_failed', { rule: rule.key, senderId: maskId(senderId), error: apiError });
      return { status: 'error', ...base, rule: rule.key, followStatus: 'followed', error: apiError };
    }
  }

  // 3) 팔로우 X → 본문 DM 없이 재안내 버튼
  if (follow.ok && follow.following === false) {
    return sendRetry(rule, { senderId, base, reason: 'not_following', env, fetchImpl });
  }

  // 4) 확인 불가 — API 미지원/권한 오류(400·403) 또는 네트워크 오류
  const unavailableReason = follow.reason ?? 'error';
  log('warn', 'follow_check_unavailable', {
    rule: rule.key,
    senderId: maskId(senderId),
    reason: unavailableReason,
    strict,
    error: follow.error ?? null,
  });

  if (strict) {
    // 엄격 모드: 확인할 수 없으면 본문 DM 을 보내지 않습니다.
    return sendRetry(rule, {
      senderId,
      base,
      reason: `unavailable:${unavailableReason}`,
      env,
      fetchImpl,
      extra: { followCheckUnavailable: true },
    });
  }

  // 기본(안전 대체): 버튼을 눌렀다는 사실만으로 본문 DM 을 보냅니다.
  try {
    const dmId = await sendBodyDm(rule, senderId, { env, fetchImpl });
    log('info', 'follow_check_fallback_sent', {
      rule: rule.key,
      senderId: maskId(senderId),
      reason: unavailableReason,
      messageId: maskId(dmId),
    });
    return {
      status: 'sent',
      ...base,
      rule: rule.key,
      followStatus: 'unavailable',
      fallback: true,
      dmId,
    };
  } catch (error) {
    const apiError = apiErrorOf(error);
    log('error', 'follow_dm_failed', { rule: rule.key, senderId: maskId(senderId), error: apiError });
    return { status: 'error', ...base, rule: rule.key, followStatus: 'unavailable', fallback: true, error: apiError };
  }
}

/** \"아직 팔로우가 확인되지 않았어요\" + [✅ 팔로우 했어요!] 버튼을 다시 보냅니다. */
async function sendRetry(rule, { senderId, base, reason, env, fetchImpl, extra = {} }) {
  try {
    const result = await sendDirectMessage({
      recipientId: senderId,
      message: buildFollowGateMessage(rule, { retry: true }),
      env,
      fetchImpl,
    });
    const dmId = result?.message_id ?? null;
    log('info', 'follow_check_retry_sent', {
      rule: rule.key,
      senderId: maskId(senderId),
      reason,
      messageId: maskId(dmId),
    });
    return {
      status: 'retry_sent',
      ...base,
      rule: rule.key,
      followStatus: reason.startsWith('unavailable') ? 'unavailable' : 'not_following',
      reason,
      dmId,
      ...extra,
    };
  } catch (error) {
    const apiError = apiErrorOf(error);
    log('error', 'follow_retry_failed', { rule: rule.key, senderId: maskId(senderId), reason, error: apiError });
    return { status: 'error', ...base, rule: rule.key, reason, error: apiError };
  }
}
