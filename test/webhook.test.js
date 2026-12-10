import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { GET, POST } from '../api/webhook.js';
import { RULE_TEMPLATES } from '../config/messages.js';
import { resetDedupe } from '../lib/dedupe.js';

const VERIFY_TOKEN = 'test-verify-token';
const WEBHOOK_URL = 'https://gbbbhouse-insta-dm.vercel.app/api/webhook';
const MEDIA_1 = '17900000000000001';
const MEDIA_2 = '17900000000000002';
const MY_IG_ID = '17841400000000000';

const RULE1_MESSAGE = RULE_TEMPLATES[0].message;
const RULE2_MESSAGE = RULE_TEMPLATES[1].message;

function makeEnv(overrides = {}) {
  return {
    IG_ACCESS_TOKEN: 'test-access-token',
    IG_USER_ID: MY_IG_ID,
    META_VERIFY_TOKEN: VERIFY_TOKEN,
    META_APP_SECRET: '',
    MEDIA_ID_1: MEDIA_1,
    MEDIA_ID_2: MEDIA_2,
    ADMIN_SECRET: 'test-admin-secret',
    // 아래 테스트들은 "댓글 → 본문 DM 즉시 발송"(기존 동작)을 검증하므로
    // 팔로우 게이트를 명시적으로 끕니다. (기본값은 true — follow-gate.test.js 참고)
    FOLLOW_GATE: 'false',
    ...overrides,
  };
}

/** fetch 대역. calls 배열에 실제로 나간 요청이 쌓입니다. */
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

function commentBody({
  mediaId = MEDIA_1,
  text = '링크 주세요!',
  username = 'good_neighbor',
  fromId = '90000000000000001',
  commentId = '17900000000000099',
  verb = null,
} = {}) {
  const value = {
    id: commentId,
    text,
    from: { id: fromId, username },
    media: { id: mediaId, media_product_type: 'FEED' },
  };
  if (verb) value.verb = verb;

  return JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: MY_IG_ID,
        time: 1765000000,
        changes: [{ field: 'comments', value }],
      },
    ],
  });
}

function postRequest(body, headers = {}) {
  return new Request(WEBHOOK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
  });
}

function sign(body, secret) {
  return `sha256=${crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex')}`;
}

test.beforeEach(() => resetDedupe());

/* ───────────── GET : Webhook URL 검증 ───────────── */

test('GET: hub.mode=subscribe + 토큰 일치 → challenge 를 그대로 200 으로 돌려준다', async () => {
  const request = new Request(
    `${WEBHOOK_URL}?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=1158201444`,
  );
  const response = await GET(request, { env: makeEnv() });

  assert.equal(response.status, 200);
  assert.equal(await response.text(), '1158201444');
});

test('GET: 확인 토큰이 다르면 403', async () => {
  const request = new Request(
    `${WEBHOOK_URL}?hub.mode=subscribe&hub.verify_token=wrong-token&hub.challenge=123`,
  );
  const response = await GET(request, { env: makeEnv() });

  assert.equal(response.status, 403);
});

test('GET: 서버에 META_VERIFY_TOKEN 이 없으면 403', async () => {
  const request = new Request(
    `${WEBHOOK_URL}?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=123`,
  );
  const response = await GET(request, { env: makeEnv({ META_VERIFY_TOKEN: '' }) });

  assert.equal(response.status, 403);
});

test('GET: hub.mode 가 subscribe 가 아니면 400', async () => {
  const request = new Request(`${WEBHOOK_URL}?hub.mode=unsubscribe&hub.challenge=123`);
  const response = await GET(request, { env: makeEnv() });

  assert.equal(response.status, 400);
});

/* ───────────── POST : DM 발송 ───────────── */

test('POST: 1번 게시글 댓글 → 정확한 문구로 Private Reply 를 보낸다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(commentBody({ mediaId: MEDIA_1 })), {
    env: makeEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.sent, 1);
  assert.equal(body.results[0].status, 'sent');
  assert.equal(body.results[0].rule, 'rule1');

  assert.equal(fetchImpl.calls.length, 1);
  const call = fetchImpl.calls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.url, 'https://graph.instagram.com/v21.0/me/messages');
  assert.equal(call.headers.Authorization, 'Bearer test-access-token');
  assert.equal(call.headers['Content-Type'], 'application/json');
  assert.deepEqual(call.body, {
    recipient: { comment_id: '17900000000000099' },
    message: { text: RULE1_MESSAGE },
  });
});

test('POST: 2번 게시글 댓글 → 2번 문구(뮤즈 AI)로 보낸다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(
    postRequest(commentBody({ mediaId: MEDIA_2, text: '토큰 받고 싶어요' })),
    { env: makeEnv(), fetchImpl },
  );
  const body = await response.json();

  assert.equal(body.sent, 1);
  assert.equal(body.results[0].rule, 'rule2');
  assert.equal(fetchImpl.calls[0].body.message.text, RULE2_MESSAGE);
  assert.match(RULE2_MESSAGE, /코드: MRSP5X/);
});

test('POST: 내 계정(gbbbhouse)이 단 댓글은 무시한다 (무한 루프 방지)', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(
    postRequest(commentBody({ username: 'gbbbhouse', text: '자동 안내 댓글' })),
    { env: makeEnv(), fetchImpl },
  );
  const body = await response.json();

  assert.equal(body.sent, 0);
  assert.equal(body.results[0].reason, 'self_comment');
  assert.equal(fetchImpl.calls.length, 0);
});

test('POST: from.id 가 IG_USER_ID 와 같아도 무시한다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(
    postRequest(commentBody({ fromId: MY_IG_ID, username: 'renamed_account' })),
    { env: makeEnv(), fetchImpl },
  );
  const body = await response.json();

  assert.equal(body.sent, 0);
  assert.equal(body.results[0].reason, 'self_comment');
  assert.equal(fetchImpl.calls.length, 0);
});

test('POST: 등록하지 않은 게시글이면 아무것도 보내지 않는다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(commentBody({ mediaId: '17999999999999999' })), {
    env: makeEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(body.sent, 0);
  assert.equal(body.results[0].reason, 'no_matching_rule');
  assert.equal(fetchImpl.calls.length, 0);
});

test('POST: MEDIA_ID_1 에 쉼표로 여러 ID 를 넣어도 매칭된다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(commentBody({ mediaId: '17900000000000077' })), {
    env: makeEnv({ MEDIA_ID_1: `${MEDIA_1}, 17900000000000077` }),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(body.results[0].status, 'sent');
  assert.equal(fetchImpl.calls[0].body.message.text, RULE1_MESSAGE);
});

test('POST: TRIGGER_KEYWORDS_1 이 있으면 키워드가 포함된 댓글에만 보낸다', async () => {
  const env = makeEnv({ TRIGGER_KEYWORDS_1: '링크, 정보' });

  const skippedFetch = makeFetch();
  const skipped = await POST(
    postRequest(commentBody({ text: '와 대박이네요' })),
    { env, fetchImpl: skippedFetch },
  );
  const skippedBody = await skipped.json();
  assert.equal(skippedBody.sent, 0);
  assert.equal(skippedBody.results[0].reason, 'keyword_mismatch');
  assert.equal(skippedFetch.calls.length, 0);

  resetDedupe();
  const sentFetch = makeFetch();
  const sent = await POST(postRequest(commentBody({ text: '정보 좀 주세요' })), {
    env,
    fetchImpl: sentFetch,
  });
  const sentBody = await sent.json();
  assert.equal(sentBody.sent, 1);
  assert.equal(sentFetch.calls.length, 1);
});

test('POST: 같은 댓글이 두 번 오면 두 번째는 중복으로 건너뛴다', async () => {
  const env = makeEnv();
  const firstFetch = makeFetch();
  const first = await POST(postRequest(commentBody()), { env, fetchImpl: firstFetch });
  assert.equal((await first.json()).sent, 1);

  const secondFetch = makeFetch();
  const second = await POST(postRequest(commentBody()), { env, fetchImpl: secondFetch });
  const secondBody = await second.json();

  assert.equal(secondBody.sent, 0);
  assert.equal(secondBody.results[0].reason, 'duplicate');
  assert.equal(secondFetch.calls.length, 0);
});

test('POST: 댓글 삭제(verb=remove) 이벤트는 발송하지 않는다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(commentBody({ verb: 'remove' })), {
    env: makeEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(body.sent, 0);
  assert.equal(body.results[0].reason, 'not_add');
  assert.equal(fetchImpl.calls.length, 0);
});

test('POST: IG_ACCESS_TOKEN 이 없으면 발송하지 않고 오류로 남긴다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(commentBody()), {
    env: makeEnv({ IG_ACCESS_TOKEN: '' }),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.failed, 1);
  assert.equal(body.results[0].reason, 'missing_access_token');
  assert.equal(fetchImpl.calls.length, 0);
});

test('POST: Graph API 가 거절해도 Webhook 은 200 으로 응답하고 오류를 남긴다', async () => {
  const fetchImpl = makeFetch(() => ({
    ok: false,
    status: 400,
    json: { error: { message: 'Invalid comment_id', type: 'OAuthException', code: 100, error_subcode: 33 } },
  }));
  const response = await POST(postRequest(commentBody()), { env: makeEnv(), fetchImpl });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.failed, 1);
  assert.equal(body.results[0].status, 'error');
  assert.equal(body.results[0].error.code, 100);
});

/* ───────────── POST : 서명 검증 ───────────── */

test('POST: META_APP_SECRET 이 있으면 서명이 맞는 요청만 처리한다', async () => {
  const body = commentBody();
  const env = makeEnv({ META_APP_SECRET: 'app-secret' });

  const okFetch = makeFetch();
  const okResponse = await POST(postRequest(body, { 'x-hub-signature-256': sign(body, 'app-secret') }), {
    env,
    fetchImpl: okFetch,
  });
  const okBody = await okResponse.json();

  assert.equal(okResponse.status, 200);
  assert.equal(okBody.sent, 1);
  assert.equal(okFetch.calls.length, 1);

  resetDedupe();
  const badFetch = makeFetch();
  const badResponse = await POST(
    postRequest(commentBody({ commentId: '17900000000000111' }), {
      'x-hub-signature-256': sign('tampered-body', 'app-secret'),
    }),
    { env, fetchImpl: badFetch },
  );
  const badBody = await badResponse.json();

  assert.equal(badResponse.status, 401);
  assert.equal(badBody.error, 'invalid_signature');
  assert.equal(badFetch.calls.length, 0);
});

test('POST: META_APP_SECRET 이 있는데 서명 헤더가 없으면 401', async () => {
  const response = await POST(postRequest(commentBody()), {
    env: makeEnv({ META_APP_SECRET: 'app-secret' }),
    fetchImpl: makeFetch(),
  });

  assert.equal(response.status, 401);
  assert.equal((await response.json()).reason, 'missing_header');
});

test('POST: META_APP_SECRET 이 없으면 서명 검증 없이 처리한다(개발 편의)', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(postRequest(commentBody()), {
    env: makeEnv({ META_APP_SECRET: '' }),
    fetchImpl,
  });

  assert.equal(response.status, 200);
  assert.equal((await response.json()).sent, 1);
});

/* ───────────── POST : 공개 대댓글(선택) ───────────── */

test('POST: AUTO_COMMENT_REPLY=true 면 DM 후 공개 대댓글도 남긴다', async () => {
  const fetchImpl = makeFetch((call) =>
    call.url.includes('/replies')
      ? { json: { id: 'reply-1' } }
      : { json: { message_id: 'mid-1' } },
  );
  const response = await POST(postRequest(commentBody()), {
    env: makeEnv({ AUTO_COMMENT_REPLY: 'true' }),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(body.sent, 1);
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(
    fetchImpl.calls[1].url,
    'https://graph.instagram.com/v21.0/17900000000000099/replies',
  );
  assert.equal(body.results[0].autoComment.ok, true);

  // 공개 대댓글은 기본 비활성
  resetDedupe();
  const offFetch = makeFetch();
  await POST(postRequest(commentBody({ commentId: '17900000000000222' })), {
    env: makeEnv(),
    fetchImpl: offFetch,
  });
  assert.equal(offFetch.calls.length, 1);
});

/* ───────────── 기타 ───────────── */

test('POST: comments 가 아닌 필드(messages 등)는 건너뛴다', async () => {
  const fetchImpl = makeFetch();
  const body = JSON.stringify({
    object: 'instagram',
    entry: [{ id: MY_IG_ID, changes: [{ field: 'messages', value: { id: 'x' } }] }],
  });
  const response = await POST(postRequest(body), { env: makeEnv(), fetchImpl });
  const parsed = await response.json();

  assert.equal(parsed.comments, 0);
  assert.equal(fetchImpl.calls.length, 0);
});

test('POST: JSON 이 깨졌으면 400', async () => {
  const response = await POST(postRequest('{not-json'), { env: makeEnv(), fetchImpl: makeFetch() });
  assert.equal(response.status, 400);
});

test('POST: 본문이 비어 있어도 죽지 않는다', async () => {
  const response = await POST(postRequest(''), { env: makeEnv(), fetchImpl: makeFetch() });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).comments, 0);
});

test('POST: 한 요청에 댓글 여러 건이 오면 각각 처리한다', async () => {
  const fetchImpl = makeFetch();
  const body = JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: MY_IG_ID,
        changes: [
          { field: 'comments', value: { id: 'c-1', text: 'a', from: { id: 'u1', username: 'u1' }, media: { id: MEDIA_1 } } },
          { field: 'comments', value: { id: 'c-2', text: 'b', from: { id: 'u2', username: 'u2' }, media: { id: MEDIA_2 } } },
        ],
      },
    ],
  });
  const response = await POST(postRequest(body), { env: makeEnv(), fetchImpl });
  const parsed = await response.json();

  assert.equal(parsed.comments, 2);
  assert.equal(parsed.sent, 2);
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(fetchImpl.calls[0].body.message.text, RULE1_MESSAGE);
  assert.equal(fetchImpl.calls[1].body.message.text, RULE2_MESSAGE);
});

test('POST: IG_API_BASE 로 API 주소를 바꿀 수 있다', async () => {
  const fetchImpl = makeFetch();
  await POST(postRequest(commentBody()), {
    env: makeEnv({ IG_API_BASE: 'https://graph.instagram.com/v22.0/' }),
    fetchImpl,
  });
  assert.equal(fetchImpl.calls[0].url, 'https://graph.instagram.com/v22.0/me/messages');
});
