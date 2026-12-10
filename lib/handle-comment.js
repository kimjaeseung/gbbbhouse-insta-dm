/**
 * 댓글 1건을 받아 규칙에 맞으면 DM 을 보내는 핵심 로직.
 * api/webhook.js 는 수신/검증만 담당하고, 실제 처리 규칙은 여기에 모아 둡니다.
 */
import {
  matchRuleForMedia,
  shouldSendForComment,
  buildFollowGateMessage,
  isFollowGateEnabled,
} from '../config/messages.js';
import { sendPrivateReply, sendPrivateReplyMessage, replyToComment, GraphApiError } from './instagram.js';
import { isDuplicate } from './dedupe.js';
import { log, maskId } from './logger.js';

const DEFAULT_SELF_USERNAMES = ['gbbbhouse'];
const DEFAULT_AUTO_COMMENT_TEXT = '댓글 남겨주셔서 감사합니다! 안내 링크는 DM으로 보내드렸어요 😊';
const DEFAULT_AUTO_COMMENT_TEXT_GATE =
  '댓글 남겨주셔서 감사합니다! DM으로 보내드렸으니 팔로우 후 버튼을 눌러 주세요 😊';

export async function handleComment(
  value,
  { rules, env = process.env, fetchImpl = globalThis.fetch } = {},
) {
  const commentId = value?.id ? String(value.id) : '';
  const text = typeof value?.text === 'string' ? value.text : '';
  const mediaId = value?.media?.id ? String(value.media.id) : '';
  const fromId = value?.from?.id ? String(value.from.id) : '';
  const fromUsername = String(value?.from?.username ?? '').toLowerCase();
  const verb = String(value?.verb ?? 'add').toLowerCase();

  if (!commentId) {
    return { status: 'skipped', reason: 'missing_comment_id' };
  }

  const base = {
    commentId,
    mediaId: maskId(mediaId),
    username: fromUsername || null,
  };

  // 삭제/수정 이벤트는 발송하지 않습니다.
  if (verb !== 'add') {
    return { status: 'skipped', ...base, reason: 'not_add', verb };
  }

  // 1) 내 계정이 단 댓글은 무시한다 (자동 대댓글 → 다시 Webhook → 무한 루프 방지)
  const selfIds = new Set(
    [env.IG_USER_ID, value?.media?.owner_id].filter(Boolean).map((id) => String(id)),
  );
  const selfUsernames = new Set([
    ...DEFAULT_SELF_USERNAMES,
    ...String(env.IG_SELF_USERNAMES ?? '')
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
  ]);
  if (fromId && selfIds.has(fromId)) {
    return { status: 'skipped', ...base, reason: 'self_comment' };
  }
  if (fromUsername && selfUsernames.has(fromUsername)) {
    return { status: 'skipped', ...base, reason: 'self_comment' };
  }

  // 2) 게시글 → 규칙 매칭
  const rule = matchRuleForMedia(mediaId, rules);
  if (!rule) {
    return { status: 'skipped', ...base, reason: 'no_matching_rule' };
  }

  // 3) 키워드 조건 (TRIGGER_KEYWORDS_x 가 비어 있으면 모든 댓글 발송)
  if (!shouldSendForComment(rule, text)) {
    return { status: 'skipped', ...base, rule: rule.key, reason: 'keyword_mismatch' };
  }

  // 4) 같은 댓글로 두 번 보내지 않기
  if (isDuplicate(commentId)) {
    return { status: 'skipped', ...base, rule: rule.key, reason: 'duplicate' };
  }

  if (!String(env.IG_ACCESS_TOKEN ?? '').trim()) {
    log('error', 'send_failed', {
      rule: rule.key,
      commentId: maskId(commentId),
      reason: 'IG_ACCESS_TOKEN_MISSING',
    });
    return { status: 'error', ...base, rule: rule.key, reason: 'missing_access_token' };
  }

  // 5) DM 발송
  //    FOLLOW_GATE 가 켜져 있으면(기본) 본문 대신 "팔로우 확인 버튼"을 담은 1차 DM을 보냅니다.
  //    사용자가 버튼을 누르면 Webhook 의 messaging 이벤트가 lib/handle-messaging.js 로 이어집니다.
  const followGate = isFollowGateEnabled(env);
  let dmId = null;
  try {
    const result = followGate
      ? await sendPrivateReplyMessage({ commentId, message: buildFollowGateMessage(rule), env, fetchImpl })
      : await sendPrivateReply({ commentId, text: rule.message, env, fetchImpl });
    dmId = result?.message_id ?? null;
    log('info', followGate ? 'follow_gate_sent' : 'dm_sent', {
      rule: rule.key,
      commentId: maskId(commentId),
      username: fromUsername || null,
      messageId: maskId(dmId),
    });
  } catch (error) {
    const apiError =
      error instanceof GraphApiError ? error.toJSON() : { message: String(error?.message ?? error) };
    log('error', 'dm_failed', {
      rule: rule.key,
      commentId: maskId(commentId),
      username: fromUsername || null,
      error: apiError,
    });
    return { status: 'error', ...base, rule: rule.key, error: apiError };
  }

  // 6) (선택) 공개 대댓글 — AUTO_COMMENT_REPLY=true 일 때만
  let autoComment = null;
  if (String(env.AUTO_COMMENT_REPLY ?? '').toLowerCase() === 'true') {
    const replyText = String(
      env.AUTO_COMMENT_REPLY_TEXT ||
        (followGate ? DEFAULT_AUTO_COMMENT_TEXT_GATE : rule.autoCommentReply) ||
        DEFAULT_AUTO_COMMENT_TEXT,
    ).trim();
    try {
      const resolved = await replyToComment({ commentId, text: replyText, env, fetchImpl });
      autoComment = { ok: true, id: resolved?.id ?? null };
      log('info', 'auto_comment_sent', { commentId: maskId(commentId) });
    } catch (error) {
      const apiError =
        error instanceof GraphApiError
          ? error.toJSON()
          : { message: String(error?.message ?? error) };
      autoComment = { ok: false, error: apiError };
      log('warn', 'auto_comment_failed', { commentId: maskId(commentId), error: apiError });
    }
  }

  return { status: 'sent', ...base, rule: rule.key, followGate, dmId, autoComment };
}
