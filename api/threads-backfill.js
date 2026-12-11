/**
 * Threads 게시물에 달린 댓글 중 아직 내 계정이 답글을 달지 않은 댓글에
 * 블로그 링크 2종이 담긴 공개 답글을 자동으로 달아 주는 엔드포인트.
 *
 *   POST /api/threads-backfill?token=<ADMIN_SECRET>
 *   GET  /api/threads-backfill?token=<ADMIN_SECRET>&dryRun=1
 *
 * 쿼리 파라미터
 *   dryRun=1       발송하지 않고 대상 목록만 확인
 *   maxSend=20     이번 실행에서 최대 발송 건수 (기본: 제한 없음, 시간 예산 45초 내)
 *   budget=45000   시간 예산(ms), 최대 55000
 *   media=...      대상 Threads 게시물 ID (기본: THREADS_MEDIA_ID 또는 18112412135362348)
 */
import crypto from 'node:crypto';
import {
  fetchThreadReplies,
  hasSelfReply,
  publishThreadReply,
  ThreadsApiError,
} from '../lib/threads.js';
import { log, maskId } from '../lib/logger.js';

const DEFAULT_THREADS_MEDIA_ID = '17954937498056366,18112412135362348';
const DEFAULT_SELF_USERNAMES = ['gbbbhouse'];
const DEFAULT_BUDGET_MS = 45_000;
const MAX_BUDGET_MS = 55_000;
const MAX_PAGES = 10;

export const DEFAULT_THREADS_REPLY_TEXT = [
  'AI 비서에게 용돈 벌어오는 일을 맡긴다면? 2탄 출석체크로 월 4만원 벌기(복붙 프롬프트 공유) 👇🏻',
  '',
  'https://m.blog.naver.com/princesday/224506408374',
  '',
  'AI 비서에게 용돈 벌어오는 일을 맡긴다면? 피클·키링·부이 활용법 (복붙 프롬프트 2종 공유) 👇🏻',
  '',
  'https://m.blog.naver.com/princesday/224505787879',
  '',
  '요렇게 두개 본문에있는 프롬프트 진행해주시면 됩니다 ㅎㅎ',
  '',
  '한번만 설정해두시면 정말 신세계를 맛보실꺼에요!!',
].join('\n');

export const V2_THREADS_REPLY_TEXT = [
  '새로 정리한 v2 버전 공유드려요! 아래 블로그 글에서 바로 확인하실 수 있습니다 👇🏻',
  '',
  'https://m.blog.naver.com/princesday/224512287770',
  '',
  '궁금한 점 있으시면 편하게 댓글 남겨주세요 ㅎㅎ',
].join('\n');

export const DEFAULT_THREADS_REPLY_BY_MEDIA = {
  '18112412135362348': DEFAULT_THREADS_REPLY_TEXT,
  '17954937498056366': V2_THREADS_REPLY_TEXT,
};

export async function GET(request, context = {}) {
  return run(request, context);
}

export async function POST(request, context = {}) {
  return run(request, context);
}

async function run(request, context = {}) {
  const env = context?.env ?? process.env;
  const fetchImpl = context?.fetchImpl ?? globalThis.fetch;
  const url = new URL(request.url);

  const adminSecret = String(env.ADMIN_SECRET ?? '').trim();
  if (!adminSecret) {
    return json({ ok: false, error: 'ADMIN_SECRET_NOT_SET' }, 500);
  }

  const provided = String(
    url.searchParams.get('token') ??
      url.searchParams.get('key') ??
      request.headers.get('x-admin-secret') ??
      '',
  ).trim();

  if (!safeEqual(provided, adminSecret)) {
    return json({ ok: false, error: 'UNAUTHORIZED' }, 401);
  }

  const threadsToken = String(env.THREADS_ACCESS_TOKEN ?? '').trim();
  if (!threadsToken) {
    return json(
      {
        ok: false,
        error: 'THREADS_ACCESS_TOKEN_NOT_SET',
        message: 'Vercel 환경변수에 THREADS_ACCESS_TOKEN 을 넣어 주세요.',
      },
      500,
    );
  }

  const dryRun = isTruthy(url.searchParams.get('dryRun'));
  const maxPages = Math.min(toPositiveInt(url.searchParams.get('maxPages'), MAX_PAGES), MAX_PAGES);
  const mediaParam = url.searchParams.get('media') ?? env.THREADS_MEDIA_ID ?? DEFAULT_THREADS_MEDIA_ID;
  const mediaIds = String(mediaParam)
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

  const selfUsernames = [
    ...DEFAULT_SELF_USERNAMES,
    ...String(env.THREADS_SELF_USERNAMES ?? env.IG_SELF_USERNAMES ?? '')
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean),
  ];
  const selfSet = new Set(selfUsernames);

  const defaultReplyText = String(env.THREADS_REPLY_TEXT || DEFAULT_THREADS_REPLY_TEXT).trim();
  const maxSend = toPositiveInt(url.searchParams.get('maxSend'), 0);
  const budgetMs = Math.min(
    Math.max(toPositiveInt(url.searchParams.get('budget'), DEFAULT_BUDGET_MS), 1000),
    MAX_BUDGET_MS,
  );
  const deadline = Date.now() + budgetMs;

  const totals = { media: 0, replies: 0, sent: 0, skipped: 0, failed: 0, pending: 0 };
  const results = [];

  for (const mediaId of mediaIds) {
    totals.media += 1;
    const replyText = DEFAULT_THREADS_REPLY_BY_MEDIA[mediaId] ?? defaultReplyText;
    let after = undefined;
    let page = 0;

    while (page < maxPages) {
      if (Date.now() >= deadline) {
        totals.pending += 1;
        break;
      }
      page += 1;
      let resp;
      try {
        resp = await fetchThreadReplies({
          threadId: mediaId,
          token: threadsToken,
          limit: 50,
          after,
          fetchImpl,
        });
      } catch (error) {
        const apiError =
          error instanceof ThreadsApiError ? error.toJSON() : { message: String(error?.message ?? error) };
        return json({ ok: false, error: 'FETCH_REPLIES_FAILED', mediaId, detail: apiError }, 502);
      }

      const items = Array.isArray(resp?.data) ? resp.data : [];
      const candidates = [];
      for (const item of items) {
        totals.replies += 1;
        const replyId = String(item?.id ?? '');
        const username = String(item?.username ?? '').trim().toLowerCase();

        if (!replyId) continue;

        if (username && selfSet.has(username)) {
          totals.skipped += 1;
          continue;
        }

        if (Date.now() >= deadline || (maxSend > 0 && totals.sent >= maxSend)) {
          totals.pending += 1;
          continue;
        }
        candidates.push({ item, replyId, username });
      }

      // Check hasSelfReply in parallel batches of 10 to avoid sequential latency timeouts
      const BATCH_SIZE = 10;
      const checked = [];
      for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
        if (Date.now() >= deadline) {
          totals.pending += candidates.length - i;
          break;
        }
        const batch = candidates.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map(async (c) => {
            let alreadyReplied = false;
            try {
              alreadyReplied = await hasSelfReply({
                replyId: c.replyId,
                selfUsernames,
                token: threadsToken,
                fetchImpl,
              });
            } catch (error) {
              log('warn', 'threads_has_self_reply_failed', { replyId: maskId(c.replyId), error: error?.message });
            }
            return { ...c, alreadyReplied };
          }),
        );
        checked.push(...batchResults);
      }

      for (const { item, replyId, username, alreadyReplied } of checked) {
        if (alreadyReplied) {
          totals.skipped += 1;
          results.push({ mediaId, replyId, username, status: 'skipped', reason: 'already_replied' });
          continue;
        }

        if (Date.now() >= deadline || (maxSend > 0 && totals.sent >= maxSend)) {
          totals.pending += 1;
          continue;
        }

        if (dryRun) {
          totals.sent += 1;
          results.push({
            mediaId,
            replyId,
            username,
            text: String(item?.text ?? '').slice(0, 40),
            status: 'would_send',
          });
          continue;
        }

        try {
          const published = await publishThreadReply({
            replyToId: replyId,
            text: replyText,
            token: threadsToken,
            fetchImpl,
          });
          totals.sent += 1;
          results.push({
            mediaId,
            replyId,
            username,
            status: 'sent',
            publishedId: published.id,
          });
        } catch (error) {
          totals.failed += 1;
          const apiError =
            error instanceof ThreadsApiError ? error.toJSON() : { message: String(error?.message ?? error) };
          results.push({ mediaId, replyId, username, status: 'error', error: apiError });
          log('error', 'threads_reply_failed', { replyId: maskId(replyId), error: apiError });
        }
      }

      after = resp?.paging?.cursors?.after;
      if (!after || !resp?.paging?.next) break;
    }
  }

  const prioritizedResults = [
    ...results.filter((r) => r.status !== 'skipped'),
    ...results.filter((r) => r.status === 'skipped'),
  ];

  return json({
    ok: true,
    dryRun,
    totals,
    results: prioritizedResults.slice(0, 100),
  });
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isTruthy(value) {
  return ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
}

function toPositiveInt(value, fallback) {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
