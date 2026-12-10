import test from 'node:test';
import assert from 'node:assert/strict';

import { POST } from '../api/webhook.js';
import {
  RULE_TEMPLATES,
  FOLLOW_GATE_MESSAGES,
  buildFollowGateMessage,
  isFollowGateEnabled,
  isStrictFollowCheck,
  parseFollowCheckPayload,
} from '../config/messages.js';
import { resetDedupe } from '../lib/dedupe.js';

const WEBHOOK_URL = 'https://gbbbhouse-insta-dm.vercel.app/api/webhook';
const MEDIA_1 = '17900000000000001';
const MEDIA_2 = '17900000000000002';
const MY_IG_ID = '17841400000000000';
const SENDER = '90000000000000001';

const RULE1_MESSAGE = RULE_TEMPLATES[0].message;
const RULE2_MESSAGE = RULE_TEMPLATES[1].message;

/** FOLLOW_GATE 는 건드리지 않습니다 → 기본값(true) 확인용 */
function gateEnv(overrides = {}) {
  return {
    IG_ACCESS_TOKEN: 'test-access-token',
    IG_USER_ID: MY_IG_ID,
    MEDIA_ID_1: MEDIA_1,
    MEDIA_ID_2: MEDIA_2,
    ...overrides,
  };
}

function makeFetch(responseFactory) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const record = {
      url: String(url),
      method: init.method ?? 'GET',
      headers: init.headers ?? {},
      body: init.body ? JSON.parse(init.body) : null,
    };
    calls.push(record);
    const result =
      (responseFactory ? responseFactory(record, calls.length - 1) : null) ?? {
        json: { message_id: 'mid-1' },
      };
    const status = result.status ?? (result.ok === false ? 400 : 200);
    return {
      ok: result.ok ?? status < 400,
      status,
      async text() {
        return JSON.stringify(result.json ?? {});
      },
    };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

/** 팔로우 확인 GET 은 follow 값, 그 밖(/me/messages)은 DM 응답을 돌려주는 대역 */
function makeFollowFetch({ following = true, followStatus = null, followJson = null } = {}) {
  return makeFetch((call) => {
    if (call.url.includes('is_user_follow_business')) {
      const json =
        followJson ??
        (followStatus
          ? { error: { message: 'Unsupported get request', code: 100, type: 'GraphMethodException' } }
          : { is_user_follow_business: following });
      if (followStatus) return { ok: false, status: followStatus, json };
      return { json };
    }
    return { json: { message_id: 'mid-dm-1' } };
  });
}

function commentBody({ mediaId = MEDIA_1, commentId = '17900000000000099' } = {}) {
  return JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: MY_IG_ID,
        time: 1765000000,
        changes: [
          {
            field: 'comments',
            value: {
              id: commentId,
              text: '링크 주세요!',
              from: { id: SENDER, username: 'good_neighbor' },
              media: { id: mediaId, media_product_type: 'FEED' },
            },
          },
        ],
      },
    ],
  });
}

/** 버튼 클릭(또는 빠른 답장) 이벤트 */
function messagingBody({
  senderId = SENDER,
  payload = 'FOLLOW_CHECK:rule1',
  mid = 'mid-postback-1',
  quickReply = false,
} = {}) {
  const event = { sender: { id: senderId }, recipient: { id: MY_IG_ID }, timestamp: 1765000001000 };
  if (quickReply) {
    event.message = { mid, text: '✅ 팔로우 했어요!', quick_reply: { payload } };
  } else {
    event.postback = { mid, title: '✅ 팔로우 했어요!', payload };
  }
  return JSON.stringify({
    object: 'instagram',
    entry: [{ id: MY_IG_ID, time: 1765000001, messaging: [event] }],
  });
}

function postRequest(body) {
  return new Request(WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
}

test.beforeEach(() => resetDedupe());

/* ───────────── 설정 헬퍼 ───────────── */

test('FOLLOW_GATE: 값이 없으면 기본 활성, false/0/off 만 비활성', () => {
  assert.equal(isFollowGateEnabled({}), true);
  assert.equal(isFollowGateEnabled({ FOLLOW_GATE: '' }), true);
  assert.equal(isFollowGateEnabled({ FOLLOW_GATE: 'true' }), true);
  assert.equal(isFollowGateEnabled({ FOLLOW_GATE: 'TRUE' }), true);
  assert.equal(isFollowGateEnabled({ FOLLOW_GATE: '1' }), true);
  assert.equal(isFollowGateEnabled({ FOLLOW_GATE: 'false' }), false);
  assert.equal(isFollowGateEnabled({ FOLLOW_GATE: 'FALSE' }), false);
  assert.equal(isFollowGateEnabled({ FOLLOW_GATE: '0' }), false);
  assert.equal(isFollowGateEnabled({ FOLLOW_GATE: 'off' }), false);
  assert.equal(isFollowGateEnabled({ FOLLOW_GATE: 'no' }), false);
});

test('STRICT_FOLLOW_CHECK: 기본 false, true/1/on 일 때만 참', () => {
  assert.equal(isStrictFollowCheck({}), false);
  assert.equal(isStrictFollowCheck({ STRICT_FOLLOW_CHECK: 'false' }), false);
  assert.equal(isStrictFollowCheck({ STRICT_FOLLOW_CHECK: 'true' }), true);
  assert.equal(isStrictFollowCheck({ STRICT_FOLLOW_CHECK: '1' }), true);
});

test('parseFollowCheckPayload: FOLLOW_CHECK:rule1 → rule1, 그 밖은 null', () => {
  assert.equal(parseFollowCheckPayload('FOLLOW_CHECK:rule1'), 'rule1');
  assert.equal(parseFollowCheckPayload(' FOLLOW_CHECK:rule2 '), 'rule2');
  assert.equal(parseFollowCheckPayload('FOLLOW_CHECK:'), null);
  assert.equal(parseFollowCheckPayload('HELLO'), null);
  assert.equal(parseFollowCheckPayload(undefined), null);
});

test('buildFollowGateMessage: generic 템플릿 + postback 버튼, 문구 길이 제한 준수', () => {
  const rules = [{ key: 'rule1' }];
  const message = buildFollowGateMessage(rules[0]);

  assert.equal(message.attachment.type, 'template');
  assert.equal(message.attachment.payload.template_type, 'generic');
  const element = message.attachment.payload.elements[0];
  assert.equal(element.title, FOLLOW_GATE_MESSAGES.title);
  assert.equal(element.subtitle, FOLLOW_GATE_MESSAGES.subtitle);
  assert.deepEqual(element.buttons[0], {
    type: 'postback',
    title: FOLLOW_GATE_MESSAGES.buttonTitle,
    payload: 'FOLLOW_CHECK:rule1',
  });

  // 인스타 템플릿 제한(제목·부제 80자, 버튼 20자)
  for (const value of [element.title, element.subtitle]) {
    assert.ok([...value].length <= 80, `80자 초과: ${value}`);
  }
  assert.ok([...element.buttons[0].title].length <= 20, '버튼 제목 20자 제한');

  const retry = buildFollowGateMessage(rules[0], { retry: true });
  const retryElement = retry.attachment.payload.elements[0];
  assert.equal(retryElement.title, FOLLOW_GATE_MESSAGES.retryTitle);
  assert.equal(retryElement.subtitle, FOLLOW_GATE_MESSAGES.retrySubtitle);
  assert.equal(retryElement.buttons[0].payload, 'FOLLOW_CHECK:rule1');
});

/* ───────────── 1차 DM : 팔로우 확인 버튼 ───────────── */

test('FOLLOW_GATE 기본값: 댓글 → 본문이 아니라 팔로우 확인 버튼 DM 을 보낸다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(commentBody({ mediaId: MEDIA_1 })), {
    env: gateEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.comments, 1);
  assert.equal(body.sent, 1);
  assert.equal(body.results[0].followGate, true);

  assert.equal(fetchImpl.calls.length, 1);
  const call = fetchImpl.calls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.url, 'https://graph.instagram.com/v21.0/me/messages');
  assert.deepEqual(call.body.recipient, { comment_id: '17900000000000099' });
  assert.equal(call.body.message.text, undefined, '본문 텍스트를 함께 보내면 안 된다');
  assert.equal(call.body.message.attachment.type, 'template');
  assert.equal(call.body.message.attachment.payload.template_type, 'generic');
  assert.equal(
    call.body.message.attachment.payload.elements[0].buttons[0].payload,
    'FOLLOW_CHECK:rule1',
  );
  assert.equal(body.results[0].dmId, 'mid-1');
});

test('FOLLOW_GATE 기본값: 2번 게시글 댓글 → FOLLOW_CHECK:rule2 버튼', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(commentBody({ mediaId: MEDIA_2 })), {
    env: gateEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(body.results[0].rule, 'rule2');
  assert.equal(
    fetchImpl.calls[0].body.message.attachment.payload.elements[0].buttons[0].payload,
    'FOLLOW_CHECK:rule2',
  );
});

test('FOLLOW_GATE=false: 기존처럼 댓글 즉시 본문 텍스트 DM 을 보낸다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(commentBody()), {
    env: gateEnv({ FOLLOW_GATE: 'false' }),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(body.sent, 1);
  assert.equal(body.results[0].followGate, false);
  assert.deepEqual(fetchImpl.calls[0].body, {
    recipient: { comment_id: '17900000000000099' },
    message: { text: RULE1_MESSAGE },
  });
});

/* ───────────── 버튼 클릭 → 팔로우 확인 ───────────── */

test('버튼 클릭 + 팔로우 O → is_user_follow_business 확인 후 본문 DM(recipient.id) 발송', async () => {
  const fetchImpl = makeFollowFetch({ following: true });
  const response = await POST(postRequest(messagingBody()), { env: gateEnv(), fetchImpl });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.messaging, 1);
  assert.equal(body.messagingSent, 1);
  assert.equal(body.messagingResults[0].status, 'sent');
  assert.equal(body.messagingResults[0].followStatus, 'followed');
  assert.equal(body.messagingResults[0].rule, 'rule1');

  assert.equal(fetchImpl.calls.length, 2);

  const check = fetchImpl.calls[0];
  assert.equal(check.method, 'GET');
  assert.equal(
    check.url,
    `https://graph.instagram.com/v21.0/${SENDER}?fields=is_user_follow_business&access_token=test-access-token`,
  );
  assert.equal(check.headers.Authorization, 'Bearer test-access-token');

  const dm = fetchImpl.calls[1];
  assert.equal(dm.method, 'POST');
  assert.equal(dm.url, 'https://graph.instagram.com/v21.0/me/messages');
  assert.deepEqual(dm.body, {
    recipient: { id: SENDER },
    message: { text: RULE1_MESSAGE },
  });
});

test('빠른 답장(quick_reply) payload 로도 팔로우 O → 본문 DM', async () => {
  const fetchImpl = makeFollowFetch({ following: true });
  const response = await POST(
    postRequest(messagingBody({ payload: 'FOLLOW_CHECK:rule2', quickReply: true })),
    { env: gateEnv(), fetchImpl },
  );
  const body = await response.json();

  assert.equal(body.messagingResults[0].status, 'sent');
  assert.equal(body.messagingResults[0].rule, 'rule2');
  assert.equal(fetchImpl.calls[1].body.message.text, RULE2_MESSAGE);
});

test('버튼 클릭 + 팔로우 X → 본문 DM 없이 재안내 버튼을 다시 보낸다', async () => {
  const fetchImpl = makeFollowFetch({ following: false });
  const response = await POST(postRequest(messagingBody()), { env: gateEnv(), fetchImpl });
  const body = await response.json();

  assert.equal(body.messagingSent, 0);
  assert.equal(body.followGateRetry, 1);
  assert.equal(body.messagingResults[0].status, 'retry_sent');
  assert.equal(body.messagingResults[0].followStatus, 'not_following');

  assert.equal(fetchImpl.calls.length, 2);
  const dm = fetchImpl.calls[1];
  assert.equal(dm.body.message.text, undefined, '팔로우 전에는 본문을 보내면 안 된다');
  const element = dm.body.message.attachment.payload.elements[0];
  assert.equal(element.title, '아직 팔로우가 확인되지 않았어요 ㅠ');
  assert.equal(element.subtitle, '팔로우하신 뒤 아래 버튼을 다시 눌러 주세요!');
  assert.deepEqual(element.buttons[0], {
    type: 'postback',
    title: '✅ 팔로우 했어요!',
    payload: 'FOLLOW_CHECK:rule1',
  });
});

/* ───────────── API 미지원/권한 오류 → fallback ───────────── */

test('API 400(필드 미지원) → STRICT 기본값에서는 본문 DM 으로 안전하게 대체한다', async () => {
  const fetchImpl = makeFollowFetch({ followStatus: 400 });
  const response = await POST(postRequest(messagingBody()), { env: gateEnv(), fetchImpl });
  const body = await response.json();

  const result = body.messagingResults[0];
  assert.equal(result.status, 'sent');
  assert.equal(result.followStatus, 'unavailable');
  assert.equal(result.fallback, true);
  assert.equal(fetchImpl.calls[1].body.message.text, RULE1_MESSAGE);
  assert.deepEqual(fetchImpl.calls[1].body.recipient, { id: SENDER });
});

test('API 403(권한 오류) → fallback 으로 본문 DM 발송', async () => {
  const fetchImpl = makeFollowFetch({
    followStatus: 403,
    followJson: { error: { message: 'Insufficient permission', code: 10, type: 'OAuthException' } },
  });
  const response = await POST(postRequest(messagingBody()), { env: gateEnv(), fetchImpl });
  const body = await response.json();

  assert.equal(body.messagingResults[0].status, 'sent');
  assert.equal(body.messagingResults[0].followStatus, 'unavailable');
});

test('200 인데 is_user_follow_business 필드가 없으면 fallback', async () => {
  const fetchImpl = makeFollowFetch({ followJson: { id: SENDER } });
  const response = await POST(postRequest(messagingBody()), { env: gateEnv(), fetchImpl });
  const body = await response.json();

  assert.equal(body.messagingResults[0].status, 'sent');
  assert.equal(body.messagingResults[0].followStatus, 'unavailable');
  assert.equal(fetchImpl.calls[1].body.message.text, RULE1_MESSAGE);
});

test('STRICT_FOLLOW_CHECK=true 면 확인 불가일 때 본문 DM 을 보내지 않고 재안내만 한다', async () => {
  const fetchImpl = makeFollowFetch({ followStatus: 400 });
  const response = await POST(postRequest(messagingBody()), {
    env: gateEnv({ STRICT_FOLLOW_CHECK: 'true' }),
    fetchImpl,
  });
  const body = await response.json();

  const result = body.messagingResults[0];
  assert.equal(result.status, 'retry_sent');
  assert.equal(result.followStatus, 'unavailable');
  assert.equal(result.followCheckUnavailable, true);
  assert.equal(fetchImpl.calls[1].body.message.text, undefined);
  assert.equal(
    fetchImpl.calls[1].body.message.attachment.payload.elements[0].title,
    '아직 팔로우가 확인되지 않았어요 ㅠ',
  );
});

/* ───────────── 예외·중복·기타 ───────────── */

test('FOLLOW_CHECK 가 아닌 payload(일반 채팅)는 무시한다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(messagingBody({ payload: '안녕하세요' })), {
    env: gateEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(body.messagingResults[0].status, 'skipped');
  assert.equal(body.messagingResults[0].reason, 'ignored_payload');
  assert.equal(fetchImpl.calls.length, 0);
});

test('payload 없는 일반 메시지는 무시한다', async () => {
  const fetchImpl = makeFetch();
  const body = JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: MY_IG_ID,
        messaging: [{ sender: { id: SENDER }, recipient: { id: MY_IG_ID }, message: { mid: 'm1', text: 'hi' } }],
      },
    ],
  });
  const response = await POST(postRequest(body), { env: gateEnv(), fetchImpl });
  const parsed = await response.json();

  assert.equal(parsed.messagingResults[0].reason, 'no_postback_payload');
  assert.equal(fetchImpl.calls.length, 0);
});

test('등록되지 않은 규칙(FOLLOW_CHECK:rule9)은 무시한다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(messagingBody({ payload: 'FOLLOW_CHECK:rule9' })), {
    env: gateEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(body.messagingResults[0].reason, 'unknown_rule');
  assert.equal(fetchImpl.calls.length, 0);
});

test('내 계정(IG_USER_ID)이 보낸 버튼 이벤트는 무시한다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(messagingBody({ senderId: MY_IG_ID })), {
    env: gateEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(body.messagingResults[0].reason, 'self_message');
  assert.equal(fetchImpl.calls.length, 0);
});

test('같은 클릭(mid)이 두 번 오면 두 번째는 중복으로 건너뛴다', async () => {
  const env = gateEnv();

  const firstFetch = makeFollowFetch({ following: true });
  const first = await POST(postRequest(messagingBody({ mid: 'mid-dup-1' })), { env, fetchImpl: firstFetch });
  assert.equal((await first.json()).messagingSent, 1);

  const secondFetch = makeFollowFetch({ following: true });
  const second = await POST(postRequest(messagingBody({ mid: 'mid-dup-1' })), { env, fetchImpl: secondFetch });
  const secondBody = await second.json();

  assert.equal(secondBody.messagingSent, 0);
  assert.equal(secondBody.messagingResults[0].reason, 'duplicate');
  assert.equal(secondFetch.calls.length, 0);
});

test('팔로우 확인 도중 IG_ACCESS_TOKEN 이 없으면 오류로 남긴다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(messagingBody()), {
    env: gateEnv({ IG_ACCESS_TOKEN: '' }),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.failed, 1);
  assert.equal(body.messagingResults[0].reason, 'missing_access_token');
  assert.equal(fetchImpl.calls.length, 0);
});

test('한 요청에 댓글과 버튼 클릭이 함께 와도 각각 처리한다', async () => {
  const fetchImpl = makeFollowFetch({ following: true });
  const body = JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: MY_IG_ID,
        changes: [
          {
            field: 'comments',
            value: {
              id: '17900000000000555',
              text: '링크 주세요!',
              from: { id: SENDER, username: 'good_neighbor' },
              media: { id: MEDIA_1 },
            },
          },
        ],
        messaging: [
          {
            sender: { id: SENDER },
            recipient: { id: MY_IG_ID },
            postback: { mid: 'mid-mix-1', payload: 'FOLLOW_CHECK:rule1' },
          },
        ],
      },
    ],
  });
  const response = await POST(postRequest(body), { env: gateEnv(), fetchImpl });
  const parsed = await response.json();

  assert.equal(parsed.comments, 1);
  assert.equal(parsed.messaging, 1);
  assert.equal(parsed.messagingSent, 1);
  // ① 댓글 → 버튼 DM  ② 팔로우 확인 GET  ③ 본문 DM
  assert.equal(fetchImpl.calls.length, 3);
  assert.equal(fetchImpl.calls[0].body.message.attachment.type, 'template');
  assert.equal(fetchImpl.calls[2].body.message.text, RULE1_MESSAGE);
});
