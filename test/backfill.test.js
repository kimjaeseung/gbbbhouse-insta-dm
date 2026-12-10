/**
 * api/backfill.js 단위 테스트
 *  - ADMIN_SECRET 인증 (헤더 / ?token=)
 *  - dryRun 은 발송하지 않고 대상만 반환
 *  - 내 계정 댓글은 건너뛰고, 건별 실패가 전체를 멈추지 않음
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { GET, POST } from '../api/backfill.js';
import { RULE_TEMPLATES } from '../config/messages.js';
import { resetDedupe } from '../lib/dedupe.js';

const BASE_URL = 'https://gbbbhouse-insta-dm.vercel.app/api/backfill';
const ADMIN_SECRET = 'test-admin-secret';
const MY_IG_ID = '17841400000000000';
const MEDIA_1 = '17900000000000001';
const MEDIA_2 = '17900000000000002';

function makeEnv(overrides = {}) {
  return {
    IG_ACCESS_TOKEN: 'test-access-token',
    IG_USER_ID: MY_IG_ID,
    MEDIA_ID_1: MEDIA_1,
    MEDIA_ID_2: MEDIA_2,
    FOLLOW_GATE: 'true',
    ADMIN_SECRET,
    ...overrides,
  };
}

function commentPayload() {
  return {
    [MEDIA_1]: {
      data: [
        { id: 'c1', text: '링크 주세요', from: { id: '9001', username: 'user_a' } },
        { id: 'c2', text: '저도요', from: { id: '9002', username: 'user_b' } },
        { id: 'c3', text: '감사합니다!', from: { id: MY_IG_ID, username: 'gbbbhouse' } },
      ],
    },
    [MEDIA_2]: {
      data: [
        { id: 'c4', text: '뮤즈 코드 궁금해요', from: { id: '9004', username: 'user_d' } },
      ],
    },
  };
}

test('POST: /me/messages 가 code 100 이면 IG_USER_ID 로 한 번 더 보낸다', async () => {
  const payload = commentPayload();
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const text = String(url);
    calls.push(text);
    const respond = (json, status = 200) => ({
      ok: status < 400,
      status,
      async text() {
        return JSON.stringify(json);
      },
    });
    if (text.includes('/comments')) {
      const mediaId = Object.keys(payload).find((id) => text.includes(id));
      return respond({ data: mediaId === MEDIA_2 ? [] : payload[mediaId].data.slice(0, 1) });
    }
    if (text.includes('/me/messages')) {
      return respond(
        {
          error: {
            message:
              "Unsupported post request. Object with ID 'me' does not exist, cannot be loaded due to missing permissions, or does not support this operation.",
            type: 'GraphMethodException',
            code: 100,
          },
        },
        400,
      );
    }
    if (text.includes(`/${MY_IG_ID}/messages`)) {
      return respond({ message_id: 'mid-fallback' });
    }
    return respond({});
  };

  const body = await (
    await POST(new Request(`${BASE_URL}?token=${ADMIN_SECRET}`, { method: 'POST' }), {
      env: makeEnv(),
      fetchImpl,
    })
  ).json();

  assert.equal(body.totals.sent, 1);
  assert.equal(body.totals.failed, 0);
  assert.ok(calls.some((url) => url.includes('/me/messages')));
  assert.ok(calls.some((url) => url.includes(`/${MY_IG_ID}/messages`)));
});

/**
 * Graph API 대역 — 댓글 조회(GET)와 DM 발송(POST /me/messages)을 구분합니다.
 * failedCommentIds 에 든 댓글의 발송만 실패시킵니다.
 */
function makeFetch({ payload = commentPayload(), failedCommentIds = [], commentError = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const text = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: text, method: init.method ?? 'GET', body });
    const respond = (json, status = 200) => ({
      ok: status < 400,
      status,
      async text() {
        return JSON.stringify(json);
      },
    });

    if (text.includes('/comments')) {
      if (commentError) return respond({ error: commentError }, commentError.status ?? 400);
      const mediaId = Object.keys(payload).find((id) => text.includes(id));
      return respond(payload[mediaId] ?? { data: [] });
    }

    if (text.includes('/me/messages')) {
      const commentId = body?.recipient?.comment_id;
      if (failedCommentIds.includes(commentId)) {
        return respond(
          {
            error: {
              message: 'The user is not available to receive messages',
              type: 'OAuthException',
              code: 10,
            },
          },
          400,
        );
      }
      return respond({ message_id: `mid-${commentId}` });
    }

    return respond({});
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test.beforeEach(() => {
  resetDedupe();
});

test('POST: 토큰이 없으면 401', async () => {
  const response = await POST(new Request(BASE_URL, { method: 'POST' }), {
    env: makeEnv(),
    fetchImpl: makeFetch(),
  });
  assert.equal(response.status, 401);
});

test('POST: x-admin-secret 헤더로 인증된다', async () => {
  const response = await POST(
    new Request(BASE_URL, { method: 'POST', headers: { 'x-admin-secret': ADMIN_SECRET } }),
    { env: makeEnv(), fetchImpl: makeFetch() },
  );
  assert.equal(response.status, 200);
});

test('POST: ADMIN_SECRET 이 없으면 500', async () => {
  const response = await POST(new Request(`${BASE_URL}?token=anything`, { method: 'POST' }), {
    env: makeEnv({ ADMIN_SECRET: '' }),
    fetchImpl: makeFetch(),
  });
  assert.equal(response.status, 500);
  assert.equal((await response.json()).error, 'ADMIN_SECRET_NOT_SET');
});

test('POST: MEDIA_ID 가 하나도 없으면 400', async () => {
  const response = await POST(new Request(`${BASE_URL}?token=${ADMIN_SECRET}`, { method: 'POST' }), {
    env: makeEnv({ MEDIA_ID_1: '', MEDIA_ID_2: '' }),
    fetchImpl: makeFetch(),
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, 'NO_TARGET_MEDIA');
});

test('GET: dryRun 은 댓글만 조회하고 DM 을 보내지 않는다', async () => {
  const fetchImpl = makeFetch();
  const response = await GET(new Request(`${BASE_URL}?token=${ADMIN_SECRET}&dryRun=1`), {
    env: makeEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.dryRun, true);
  assert.equal(body.totals.comments, 4);
  assert.equal(body.totals.sent, 0);
  assert.equal(fetchImpl.calls.filter((c) => c.url.includes('/me/messages')).length, 0);

  // 댓글 조회는 게시물별로 fields/limit 을 지켜 호출한다
  const commentCalls = fetchImpl.calls.filter((c) => c.url.includes('/comments'));
  assert.equal(commentCalls.length, 2);
  assert.match(commentCalls[0].url, /fields=id%2Ctext%2Cfrom%2Ctimestamp/);
  assert.match(commentCalls[0].url, /limit=50/);

  // 내 계정 댓글은 대상에서 제외
  const selfRow = body.results.find((r) => r.commentId === 'c3');
  assert.equal(selfRow.status, 'skipped');
  assert.equal(selfRow.reason, 'self_comment');
});

test('POST: 댓글마다 1회씩 팔로우 확인 버튼 DM 을 보내고 건별 결과를 돌려준다', async () => {
  const fetchImpl = makeFetch();
  const response = await POST(new Request(`${BASE_URL}?token=${ADMIN_SECRET}`, { method: 'POST' }), {
    env: makeEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.totals.comments, 4);
  assert.equal(body.totals.sent, 3);
  assert.equal(body.totals.skipped, 1); // 내 댓글
  assert.equal(body.totals.failed, 0);

  const sends = fetchImpl.calls.filter((c) => c.url.includes('/me/messages'));
  assert.equal(sends.length, 3);
  assert.deepEqual(
    sends.map((c) => c.body.recipient.comment_id),
    ['c1', 'c2', 'c4'],
  );
  // FOLLOW_GATE=true → 본문 대신 버튼 템플릿
  assert.equal(sends[0].body.message.attachment.payload.template_type, 'generic');
  assert.match(
    sends[0].body.message.attachment.payload.elements[0].buttons[0].payload,
    /^FOLLOW_CHECK:rule1$/,
  );

  // 게시물별 집계
  const rule1 = body.media.find((m) => m.rule === 'rule1');
  assert.equal(rule1.comments, 3);
  assert.equal(rule1.sent, 2);
  assert.equal(rule1.skipped, 1);
});

test('POST: 한 건이 실패해도 나머지는 계속 보낸다', async () => {
  const fetchImpl = makeFetch({ failedCommentIds: ['c2'] });
  const response = await POST(new Request(`${BASE_URL}?token=${ADMIN_SECRET}`, { method: 'POST' }), {
    env: makeEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(body.ok, false);
  assert.equal(body.totals.sent, 2);
  assert.equal(body.totals.failed, 1);

  const failed = body.results.find((r) => r.commentId === 'c2');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error.code, 10);
  assert.match(failed.error.message, /not available to receive messages/);
});

test('POST: FOLLOW_GATE=false 면 본문 DM 을 보낸다', async () => {
  const fetchImpl = makeFetch();
  await POST(new Request(`${BASE_URL}?token=${ADMIN_SECRET}`, { method: 'POST' }), {
    env: makeEnv({ FOLLOW_GATE: 'false' }),
    fetchImpl,
  });

  const first = fetchImpl.calls.find((c) => c.url.includes('/me/messages'));
  assert.equal(first.body.message.text, RULE_TEMPLATES[0].message);
});

test('POST: media 파라미터로 한 게시물만 처리할 수 있다', async () => {
  const fetchImpl = makeFetch();
  const body = await (
    await POST(new Request(`${BASE_URL}?token=${ADMIN_SECRET}&media=rule2`, { method: 'POST' }), {
      env: makeEnv(),
      fetchImpl,
    })
  ).json();

  assert.equal(body.media.length, 1);
  assert.equal(body.media[0].rule, 'rule2');
  assert.equal(body.totals.comments, 1);
  assert.equal(body.totals.sent, 1);
});

test('POST: maxSend 를 넘는 댓글은 pending 으로 남긴다', async () => {
  const body = await (
    await POST(new Request(`${BASE_URL}?token=${ADMIN_SECRET}&maxSend=1`, { method: 'POST' }), {
      env: makeEnv(),
      fetchImpl: makeFetch(),
    })
  ).json();

  assert.equal(body.totals.sent, 1);
  assert.equal(body.totals.pending, 2);
});

test('POST: 댓글 조회가 실패한 게시물은 error 로 표시하고 다음 게시물은 계속한다', async () => {
  const fetchImpl = makeFetch();
  const inner = fetchImpl;
  const wrapped = async (url, init = {}) => {
    if (String(url).includes(`${MEDIA_1}/comments`)) {
      return {
        ok: false,
        status: 400,
        async text() {
          return JSON.stringify({
            error: { message: '(#10) permission denied', type: 'OAuthException', code: 10 },
          });
        },
      };
    }
    return inner(url, init);
  };

  const body = await (
    await POST(new Request(`${BASE_URL}?token=${ADMIN_SECRET}`, { method: 'POST' }), {
      env: makeEnv(),
      fetchImpl: wrapped,
    })
  ).json();

  const rule1 = body.media.find((m) => m.rule === 'rule1');
  assert.equal(rule1.error.code, 10);
  assert.equal(rule1.sent, 0);
  assert.equal(body.totals.sent, 1); // rule2 는 정상 발송
});
