import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GET as backfillGet, POST as backfillPost } from '../api/threads-backfill.js';
import { publishThreadReply, hasSelfReply } from '../lib/threads.js';

function makeEnv(extra = {}) {
  return {
    ADMIN_SECRET: 'adm_test',
    THREADS_ACCESS_TOKEN: 'th_tok_test',
    THREADS_MEDIA_ID: '18112412135362348',
    ...extra,
  };
}

test('threads: publishThreadReply 는 /me/threads 후 /me/threads_publish 를 호출한다', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init?.method });
    if (url.includes('/me/threads_publish')) {
      return new Response(JSON.stringify({ id: 'pub_999' }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: 'cre_111' }), { status: 200 });
  };

  const res = await publishThreadReply({
    replyToId: 'rep_1',
    text: '테스트 답글',
    token: 'tok',
    fetchImpl,
  });

  assert.equal(res.creationId, 'cre_111');
  assert.equal(res.id, 'pub_999');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, 'POST');
  assert.ok(calls[0].url.includes('reply_to_id=rep_1'));
  assert.ok(calls[1].url.includes('creation_id=cre_111'));
});

test('threads: hasSelfReply 는 gbbbhouse 답글이 있으면 true 를 반환한다', async () => {
  const fetchImpl = async () =>
    new Response(
      JSON.stringify({
        data: [
          { id: 'c1', username: 'other_user', text: 'hi' },
          { id: 'c2', username: 'gbbbhouse', text: 'already sent' },
        ],
      }),
      { status: 200 },
    );

  const ok = await hasSelfReply({ replyId: 'rep_1', token: 'tok', fetchImpl });
  assert.equal(ok, true);
});

test('threads-backfill: 미답글 댓글에만 답글을 달고 본인/기답글 댓글은 건너뛴다', async () => {
  const publishedCalls = [];
  const fetchImpl = async (url, init) => {
    if (url.includes('/18112412135362348/replies')) {
      return new Response(
        JSON.stringify({
          data: [
            { id: 'r_self', username: 'gbbbhouse', text: '내 댓글' },
            { id: 'r_done', username: 'user_a', text: '궁금해요' },
            { id: 'r_new', username: 'user_b', text: '❤️' },
          ],
          paging: {},
        }),
        { status: 200 },
      );
    }
    if (url.includes('/r_done/replies')) {
      return new Response(
        JSON.stringify({ data: [{ id: 'sub_1', username: 'gbbbhouse', text: '보냈어요' }] }),
        { status: 200 },
      );
    }
    if (url.includes('/r_new/replies')) {
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    if (url.includes('/me/threads_publish')) {
      publishedCalls.push(url);
      return new Response(JSON.stringify({ id: 'pub_new' }), { status: 200 });
    }
    if (url.includes('/me/threads')) {
      return new Response(JSON.stringify({ id: 'cre_new' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const req = new Request('https://example.com/api/threads-backfill?token=adm_test', {
    method: 'POST',
  });
  const res = await backfillPost(req, { env: makeEnv(), fetchImpl });
  const body = await res.json();

  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.totals.replies, 3);
  assert.equal(body.totals.sent, 1);
  assert.equal(body.totals.skipped, 2);
  assert.equal(publishedCalls.length, 1);
});

test('threads-backfill: 잘못된 토큰이면 401 반환', async () => {
  const req = new Request('https://example.com/api/threads-backfill?token=wrong');
  const res = await backfillGet(req, { env: makeEnv() });
  assert.equal(res.status, 401);
});

test('threads-backfill: v2 게시물(17954937498056366)은 v2 블로그 링크 답글을 보낸다', async () => {
  const sentTexts = [];
  const fetchImpl = async (url, init) => {
    if (url.includes('/17954937498056366/replies')) {
      return new Response(
        JSON.stringify({
          data: [{ id: 'r_v2', username: 'reader_1', text: 'v2 주세요' }],
          paging: {},
        }),
        { status: 200 },
      );
    }
    if (url.includes('/r_v2/replies')) {
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    if (url.includes('/me/threads_publish')) {
      return new Response(JSON.stringify({ id: 'pub_v2' }), { status: 200 });
    }
    if (url.includes('/me/threads')) {
      const u = new URL(url);
      sentTexts.push(u.searchParams.get('text') || '');
      return new Response(JSON.stringify({ id: 'cre_v2' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const req = new Request('https://example.com/api/threads-backfill?token=adm_test&media=17954937498056366', {
    method: 'POST',
  });
  const res = await backfillPost(req, { env: makeEnv({ THREADS_MEDIA_ID: undefined }), fetchImpl });
  const body = await res.json();

  assert.equal(res.status, 200);
  assert.equal(body.totals.sent, 1);
  assert.equal(sentTexts.length, 1);
  assert.ok(sentTexts[0].includes('https://m.blog.naver.com/princesday/224512287770'));
  assert.ok(sentTexts[0].includes('v2'));
});
