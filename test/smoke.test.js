/**
 * HTTP 스모크 테스트 — 실제 HTTP 서버를 띄우고 진짜 요청을 보내
 * "서명 검증 → 댓글 버튼 DM → 버튼 클릭 → 팔로우 확인 → 본문 DM" 흐름이
 * 한 줄로 이어지는지 확인합니다. (Graph API 만 fetch 대역으로 대체)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

import { GET as webhookGET, POST as webhookPOST } from '../api/webhook.js';
import { GET as healthGET } from '../api/health.js';
import { RULE_TEMPLATES } from '../config/messages.js';
import { resetDedupe } from '../lib/dedupe.js';

const APP_SECRET = 'smoke-app-secret';
const MEDIA_1 = '17900000000000001';
const MY_IG_ID = '17841400000000000';
const SENDER = '90000000000000001';
const RULE1_MESSAGE = RULE_TEMPLATES[0].message;

const ENV = {
  IG_ACCESS_TOKEN: 'smoke-access-token',
  IG_USER_ID: MY_IG_ID,
  META_VERIFY_TOKEN: 'smoke-verify-token',
  META_APP_SECRET: APP_SECRET,
  MEDIA_ID_1: MEDIA_1,
  MEDIA_ID_2: '17900000000000002',
  ADMIN_SECRET: 'smoke-admin-secret',
};

function makeGraphStub({ following = true, followError = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const record = { url: String(url), method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null };
    calls.push(record);
    let result = { json: { message_id: 'mid-smoke-1' } };
    if (record.url.includes('is_user_follow_business')) {
      result = followError
        ? {
            ok: false,
            status: followError,
            json: { error: { message: 'Unsupported get request', code: 100 } },
          }
        : { json: { is_user_follow_business: following } };
    }
    const status = result.status ?? 200;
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

async function startServer(fetchImpl) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value !== 'string') continue;
      if (['content-length', 'host', 'connection', 'transfer-encoding'].includes(key)) continue;
      headers.set(key, value);
    }

    const { port } = server.address();
    const request = new Request(`http://127.0.0.1:${port}${req.url}`, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : raw,
    });
    const path = new URL(request.url).pathname;

    let response;
    if (path === '/api/webhook' && req.method === 'GET') response = await webhookGET(request, { env: ENV });
    else if (path === '/api/webhook' && req.method === 'POST')
      response = await webhookPOST(request, { env: ENV, fetchImpl });
    else if (path === '/api/health') response = await healthGET(request, { env: ENV });
    else response = new Response('not found', { status: 404 });

    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.end(await response.text());
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

async function withServer(fetchImpl, run) {
  const { server, base } = await startServer(fetchImpl);
  try {
    return await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function sign(body) {
  return `sha256=${crypto.createHmac('sha256', APP_SECRET).update(body, 'utf8').digest('hex')}`;
}

async function post(base, body) {
  const response = await fetch(`${base}/api/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sign(body) },
    body,
  });
  return { status: response.status, json: await response.json() };
}

const commentPayloadBody = JSON.stringify({
  object: 'instagram',
  entry: [
    {
      id: MY_IG_ID,
      time: 1765000000,
      changes: [
        {
          field: 'comments',
          value: {
            id: '17900000000000777',
            text: '링크 주세요!',
            from: { id: SENDER, username: 'good_neighbor' },
            media: { id: MEDIA_1 },
          },
        },
      ],
    },
  ],
});

function postbackBody({ payload = 'FOLLOW_CHECK:rule1', mid = 'mid-smoke-click-1' } = {}) {
  return JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: MY_IG_ID,
        time: 1765000001,
        messaging: [
          {
            sender: { id: SENDER },
            recipient: { id: MY_IG_ID },
            postback: { mid, title: '✅ 팔로우 했어요!', payload },
          },
        ],
      },
    ],
  });
}

test.beforeEach(() => resetDedupe());

test('HTTP 스모크: Webhook 검증 GET 이 challenge 를 그대로 돌려준다', async () => {
  await withServer(makeGraphStub(), async (base) => {
    const response = await fetch(
      `${base}/api/webhook?hub.mode=subscribe&hub.verify_token=smoke-verify-token&hub.challenge=987654321`,
    );
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '987654321');
  });
});

test('HTTP 스모크: 서명 없는 요청은 401 로 막는다', async () => {
  await withServer(makeGraphStub(), async (base) => {
    const response = await fetch(`${base}/api/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: commentPayloadBody,
    });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, 'invalid_signature');
  });
});

test('HTTP 스모크: 댓글 → 버튼 DM, 버튼 클릭(팔로우 O) → 본문 DM 까지 한 흐름', async () => {
  const graph = makeGraphStub({ following: true });
  await withServer(graph, async (base) => {
    // ① 댓글
    const comment = await post(base, commentPayloadBody);
    assert.equal(comment.status, 200);
    assert.equal(comment.json.sent, 1);
    assert.equal(graph.calls.length, 1);
    assert.equal(graph.calls[0].body.recipient.comment_id, '17900000000000777');
    assert.equal(
      graph.calls[0].body.message.attachment.payload.elements[0].buttons[0].payload,
      'FOLLOW_CHECK:rule1',
    );

    // ② 버튼 클릭
    const click = await post(base, postbackBody());
    assert.equal(click.status, 200);
    assert.equal(click.json.messagingSent, 1);
    assert.equal(click.json.messagingResults[0].followStatus, 'followed');

    assert.equal(graph.calls.length, 3);
    assert.match(graph.calls[1].url, /is_user_follow_business/);
    assert.deepEqual(graph.calls[2].body, {
      recipient: { id: SENDER },
      message: { text: RULE1_MESSAGE },
    });
  });
});

test('HTTP 스모크: 버튼 클릭(팔로우 X) → 재안내 버튼, 본문 DM 없음', async () => {
  const graph = makeGraphStub({ following: false });
  await withServer(graph, async (base) => {
    const click = await post(base, postbackBody({ mid: 'mid-smoke-click-no' }));
    assert.equal(click.status, 200);
    assert.equal(click.json.followGateRetry, 1);
    assert.equal(click.json.messagingSent, 0);
    assert.equal(graph.calls[1].body.message.text, undefined);
    assert.equal(
      graph.calls[1].body.message.attachment.payload.elements[0].title,
      '아직 팔로우가 확인되지 않았어요 ㅠ',
    );
  });
});

test('HTTP 스모크: 팔로우 확인 API 400 → 본문 DM fallback', async () => {
  const graph = makeGraphStub({ followError: 400 });
  await withServer(graph, async (base) => {
    const click = await post(base, postbackBody({ mid: 'mid-smoke-click-fb' }));
    assert.equal(click.status, 200);
    assert.equal(click.json.messagingSent, 1);
    assert.equal(click.json.messagingResults[0].fallback, true);
    assert.equal(graph.calls[1].body.message.text, RULE1_MESSAGE);
  });
});

test('HTTP 스모크: /api/health 가 messages·messaging_postbacks 구독을 안내한다', async () => {
  await withServer(makeGraphStub(), async (base) => {
    const response = await fetch(`${base}/api/health`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(body.webhook.subscriptions, ['comments', 'messages', 'messaging_postbacks']);
    assert.equal(body.webhook.followGate, true);
    assert.equal(body.webhook.strictFollowCheck, false);
    assert.equal(body.config.followGate, true);
    assert.equal(JSON.stringify(body).includes('smoke-access-token'), false);
  });
});
