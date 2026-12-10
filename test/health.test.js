import test from 'node:test';
import assert from 'node:assert/strict';

import { GET } from '../api/health.js';
import * as webhookModule from '../api/webhook.js';
import * as mediaModule from '../api/media.js';
import * as healthModule from '../api/health.js';

test('GET /api/health: 설정 상태를 비밀값 없이 돌려준다', async () => {
  const env = {
    IG_ACCESS_TOKEN: 'super-secret-token',
    IG_USER_ID: '17841400000000000',
    META_VERIFY_TOKEN: 'verify-token',
    META_APP_SECRET: 'app-secret',
    ADMIN_SECRET: 'admin-secret',
    MEDIA_ID_1: '17900000000000001',
    MEDIA_ID_2: '17900000000000002',
  };

  const response = await GET(new Request('https://example.com/api/health'), { env });
  const body = await response.json();
  const serialized = JSON.stringify(body);

  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.config.hasAccessToken, true);
  assert.equal(body.checklist.allGreen, true);
  assert.deepEqual(body.checklist.missing, []);
  assert.equal(body.instagram.endpoint, 'https://graph.instagram.com/v21.0/me/messages');
  assert.deepEqual(body.webhook.subscriptions, ['comments', 'messages', 'messaging_postbacks']);
  assert.equal(body.webhook.followGate, true);
  assert.equal(body.config.followGate, true);
  assert.equal(body.config.strictFollowCheck, false);

  // 어떤 비밀값도 응답에 나오면 안 된다
  for (const secret of ['super-secret-token', 'app-secret', 'admin-secret', 'verify-token']) {
    assert.ok(!serialized.includes(secret), `비밀값 노출: ${secret}`);
  }
});

test('GET /api/health: 빠진 환경변수를 알려 준다', async () => {
  const response = await GET(new Request('https://example.com/api/health'), { env: {} });
  const body = await response.json();

  assert.equal(body.checklist.allGreen, false);
  assert.ok(body.checklist.missing.some((item) => item.startsWith('IG_ACCESS_TOKEN')));
  assert.ok(body.checklist.missing.some((item) => item.startsWith('MEDIA_ID_1')));
  assert.ok(body.checklist.missing.some((item) => item.startsWith('MEDIA_ID_2')));
});

test('GET /api/health: FOLLOW_GATE=false 면 꺼진 상태로 보여 준다', async () => {
  const response = await GET(new Request('https://example.com/api/health'), {
    env: { FOLLOW_GATE: 'false' },
  });
  const body = await response.json();

  assert.equal(body.config.followGate, false);
  assert.equal(body.webhook.followGate, false);
});

test('api/*.js 는 HTTP 메서드 핸들러만 export 한다 (Vercel 규칙)', () => {
  // Vercel 은 named export 이름을 HTTP 메서드로 해석합니다.
  // 여분의 export 가 있으면 예상치 못한 라우트가 생길 수 있어 여기서 막습니다.
  assert.deepEqual(Object.keys(webhookModule).sort(), ['GET', 'POST']);
  assert.deepEqual(Object.keys(mediaModule).sort(), ['GET']);
  assert.deepEqual(Object.keys(healthModule).sort(), ['GET']);
});
