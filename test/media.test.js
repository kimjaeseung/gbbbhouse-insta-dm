import test from 'node:test';
import assert from 'node:assert/strict';

import { GET } from '../api/media.js';

const MEDIA_URL = 'https://gbbbhouse-insta-dm.vercel.app/api/media';
const MEDIA_1 = '17900000000000001';
const MEDIA_2 = '17900000000000002';
const ADMIN_SECRET = 'test-admin-secret';

const LONG_CAPTION =
  'AI 비서에게 용돈벌이를 맡겨봤습니다. 출석체크만 해도 한 달에 4만원, 복붙 프롬프트 두 개로 시작하는 방법을 정리했습니다. ' +
  '이 글은 실제로 제가 써 본 내용을 바탕으로 합니다. 댓글 남겨 주시면 프롬프트 링크를 DM으로 보내드립니다. 더 자세한 활용법은 블로그에서 확인하실 수 있습니다.';

function makeEnv(overrides = {}) {
  return {
    IG_ACCESS_TOKEN: 'test-access-token',
    IG_USER_ID: '17841400000000000',
    META_VERIFY_TOKEN: 'verify',
    MEDIA_ID_1: MEDIA_1,
    MEDIA_ID_2: '',
    ADMIN_SECRET,
    ...overrides,
  };
}

function makeFetch(result = null) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers ?? {} });
    const payload =
      result ?? {
        data: [
          {
            id: MEDIA_1,
            caption: LONG_CAPTION,
            media_type: 'CAROUSEL_ALBUM',
            permalink: 'https://www.instagram.com/p/AAA/',
            timestamp: '2026-12-09T10:00:00+0000',
          },
          {
            id: '17999999999999999',
            caption: '다른 게시물',
            media_type: 'IMAGE',
            permalink: 'https://www.instagram.com/p/BBB/',
            timestamp: '2026-12-08T09:00:00+0000',
          },
        ],
        paging: { next: 'https://graph.instagram.com/next', cursors: { after: 'CURSOR_1' } },
      };
    const status = payload.__status ?? 200;
    const body = { ...payload };
    delete body.__status;
    return {
      ok: status < 400,
      status,
      async text() {
        return JSON.stringify(body);
      },
    };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test('GET: 토큰이 없으면 401', async () => {
  const response = await GET(new Request(MEDIA_URL), {
    env: makeEnv(),
    fetchImpl: makeFetch(),
  });

  assert.equal(response.status, 401);
  const body = await response.json();
  assert.equal(body.error, 'UNAUTHORIZED');
});

test('GET: 토큰이 틀리면 401', async () => {
  const response = await GET(new Request(`${MEDIA_URL}?token=wrong`), {
    env: makeEnv(),
    fetchImpl: makeFetch(),
  });

  assert.equal(response.status, 401);
});

test('GET: ADMIN_SECRET 이 설정되지 않았으면 500', async () => {
  const response = await GET(new Request(`${MEDIA_URL}?token=anything`), {
    env: makeEnv({ ADMIN_SECRET: '' }),
    fetchImpl: makeFetch(),
  });

  assert.equal(response.status, 500);
  assert.equal((await response.json()).error, 'ADMIN_SECRET_NOT_SET');
});

test('GET: ?token= 으로 인증하면 게시물 목록과 규칙 매칭 결과를 돌려준다', async () => {
  const fetchImpl = makeFetch();
  const response = await GET(new Request(`${MEDIA_URL}?token=${ADMIN_SECRET}`), {
    env: makeEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.count, 2);

  // API 호출 주소와 헤더
  assert.equal(fetchImpl.calls.length, 1);
  assert.match(fetchImpl.calls[0].url, /^https:\/\/graph\.instagram\.com\/v21\.0\/17841400000000000\/media\?/);
  assert.match(fetchImpl.calls[0].url, /fields=id%2Ccaption%2Cmedia_type%2Cmedia_url%2Cpermalink%2Ctimestamp/);
  assert.match(fetchImpl.calls[0].url, /limit=25/);
  assert.equal(fetchImpl.calls[0].headers.Authorization, 'Bearer test-access-token');

  // 게시물 정보
  const [first, second] = body.items;
  assert.equal(first.id, MEDIA_1);
  assert.equal(first.matchedRule, 'rule1');
  assert.equal(first.media_type, 'CAROUSEL_ALBUM');
  assert.equal(first.permalink, 'https://www.instagram.com/p/AAA/');
  assert.equal(second.matchedRule, null);
  assert.ok(first.caption_preview.endsWith('…'), '긴 캡션은 잘라서 보여 준다');
  assert.ok(first.caption_preview.length <= 121);

  // 규칙 현황
  const rule1 = body.rules.find((r) => r.key === 'rule1');
  const rule2 = body.rules.find((r) => r.key === 'rule2');
  assert.deepEqual(rule1.mediaIds, [MEDIA_1]);
  assert.equal(rule1.configured, true);
  assert.equal(rule2.configured, false);
  assert.equal(body.next_after, 'CURSOR_1');
});

test('GET: x-admin-secret 헤더로도 인증된다', async () => {
  const response = await GET(
    new Request(MEDIA_URL, { headers: { 'x-admin-secret': ADMIN_SECRET } }),
    { env: makeEnv(), fetchImpl: makeFetch() },
  );

  assert.equal(response.status, 200);
});

test('GET: limit 파라미터가 상한(50)을 넘지 않는다', async () => {
  const fetchImpl = makeFetch();
  await GET(new Request(`${MEDIA_URL}?token=${ADMIN_SECRET}&limit=999`), {
    env: makeEnv(),
    fetchImpl,
  });
  assert.match(fetchImpl.calls[0].url, /limit=50/);
});

test('GET: Graph API 오류는 502 로 안내한다', async () => {
  const fetchImpl = makeFetch({
    __status: 401,
    error: { message: 'Invalid OAuth access token', type: 'OAuthException', code: 190 },
  });
  const response = await GET(new Request(`${MEDIA_URL}?token=${ADMIN_SECRET}`), {
    env: makeEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(response.status, 502);
  assert.equal(body.error, 'GRAPH_API_ERROR');
  assert.equal(body.detail.code, 190);
});

test('GET: IG_ACCESS_TOKEN 이 없으면 500', async () => {
  const response = await GET(new Request(`${MEDIA_URL}?token=${ADMIN_SECRET}`), {
    env: makeEnv({ IG_ACCESS_TOKEN: '' }),
    fetchImpl: makeFetch(),
  });

  assert.equal(response.status, 500);
  assert.equal((await response.json()).error, 'IG_ACCESS_TOKEN_NOT_SET');
});

test('GET: IG_USER_ID 가 토큰과 맞지 않으면 /me 로 재시도한다', async () => {
  const urls = [];
  let call = 0;
  const fetchImpl = async (url) => {
    urls.push(String(url));
    call += 1;
    if (call === 1) {
      return {
        ok: false,
        status: 400,
        async text() {
          return JSON.stringify({
            error: { message: 'Invalid user id', type: 'OAuthException', code: 100 },
          });
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          data: [
            {
              id: MEDIA_1,
              caption: 'AI 비서에게 용돈벌이를 맡겨봤습니다',
              media_type: 'IMAGE',
              permalink: 'https://www.instagram.com/p/AAA/',
              timestamp: '2026-12-09T10:00:00+0000',
            },
          ],
        });
      },
    };
  };

  const response = await GET(new Request(`${MEDIA_URL}?token=${ADMIN_SECRET}`), {
    env: makeEnv(),
    fetchImpl,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.account_used, 'me');
  assert.equal(body.items[0].matchedRule, 'rule1');
  assert.match(urls[0], /\/17841400000000000\/media/);
  assert.match(urls[1], /\/me\/media/);
});
