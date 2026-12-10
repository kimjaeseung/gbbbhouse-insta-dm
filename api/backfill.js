/**
 * 기존(이미 달린) 댓글에 DM(Private Reply)을 1회씩 보내는 백필 엔드포인트
 *
 *   POST /api/backfill?token=<ADMIN_SECRET>       (헤더 x-admin-secret: <ADMIN_SECRET> 도 가능)
 *   GET  /api/backfill?token=<ADMIN_SECRET>       (브라우저에서 확인만 할 때)
 *
 * 쿼리 파라미터
 *   dryRun=1        발송하지 않고 대상 댓글 목록만 반환 (먼저 이걸로 확인 권장)
 *   media=rule1     특정 게시물만 처리 (rule1 / rule2 또는 게시물 ID). 없으면 MEDIA_ID_1·2 전부
 *   maxSend=10      이번 실행에서 최대 몇 건까지 보낼지 (기본: 제한 없음)
 *   budget=45000    이번 실행의 발송 시간 예산(ms). 넘으면 남은 댓글은 pending 으로 보고
 *
 * 동작
 *  - MEDIA_ID_1 / MEDIA_ID_2 각각의 댓글 목록(fields=id,text,from,timestamp, limit=50)을 조회합니다.
 *  - 내 계정(IG_USER_ID)이 단 댓글은 건너뜁니다. (자동 대댓글 → 재발송 루프 방지)
 *  - 각 댓글은 Webhook 과 똑같이 lib/handle-comment.js 의 handleComment 를 재사용합니다.
 *    → FOLLOW_GATE=true 면 "팔로우 확인 버튼" DM 이, false 면 본문 DM 이 나갑니다.
 *  - 한 건이 실패해도 나머지는 계속 진행하고, 건별 결과를 sent / skipped / failed 로 돌려줍니다.
 *
 * 참고: Private Reply 는 같은 댓글에 1회만 허용되므로, 이미 보낸 댓글은 다시 실행해도
 * 중복 발송되지 않습니다(중복은 skipped 또는 실패 코드로 표시).
 */
import crypto from 'node:crypto';
import { fetchMediaComments, graphRequest, GraphApiError } from '../lib/instagram.js';
import { resolveRules, isFollowGateEnabled } from '../config/messages.js';
import { handleComment } from '../lib/handle-comment.js';
import { log, maskId } from '../lib/logger.js';

const COMMENT_LIMIT = 50;
const MAX_PAGES = 10; // 게시물당 최대 500개 댓글까지
const DEFAULT_BUDGET_MS = 45_000;
const MAX_BUDGET_MS = 55_000;
const TEXT_PREVIEW_LENGTH = 60;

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
    return json(
      {
        ok: false,
        error: 'ADMIN_SECRET_NOT_SET',
        message:
          'Vercel 환경변수에 ADMIN_SECRET 을 추가한 뒤 다시 배포해 주세요. (이 주소는 아무나 열 수 없도록 잠가 둡니다)',
      },
      500,
    );
  }

  const provided = String(
    url.searchParams.get('token') ??
      url.searchParams.get('key') ??
      request.headers.get('x-admin-secret') ??
      '',
  ).trim();

  if (!safeEqual(provided, adminSecret)) {
    log('warn', 'backfill_auth_rejected', { hasToken: Boolean(provided) });
    return json(
      { ok: false, error: 'UNAUTHORIZED', message: '?token=<ADMIN_SECRET> 또는 x-admin-secret 헤더가 필요합니다.' },
      401,
    );
  }

  if (!String(env.IG_ACCESS_TOKEN ?? '').trim()) {
    return json(
      { ok: false, error: 'IG_ACCESS_TOKEN_NOT_SET', message: 'Vercel 환경변수에 IG_ACCESS_TOKEN 을 넣어 주세요.' },
      500,
    );
  }

  const dryRun = isTruthy(url.searchParams.get('dryRun'));

  // ?probe=1 — 발송 전에 토큰·권한 상태만 확인 (GET 호출, 비밀값 미포함)
  if (isTruthy(url.searchParams.get('probe'))) {
    return json(await probe(env, fetchImpl), 200);
  }

  const rules = resolveRules(env);
  const targets = selectTargets(rules, url.searchParams.get('media'));

  if (targets.length === 0) {
    return json(
      {
        ok: false,
        error: 'NO_TARGET_MEDIA',
        message:
          'MEDIA_ID_1 / MEDIA_ID_2 환경변수가 비어 있거나, media 파라미터와 일치하는 게시물이 없습니다.',
        rules: rules.map((rule) => ({ key: rule.key, mediaIdEnv: rule.mediaIdEnv, mediaIds: rule.mediaIds })),
      },
      400,
    );
  }

  const maxSend = toPositiveInt(url.searchParams.get('maxSend'), 0);
  const budgetMs = Math.min(
    Math.max(toPositiveInt(url.searchParams.get('budget'), DEFAULT_BUDGET_MS), 1000),
    MAX_BUDGET_MS,
  );
  const startedAt = Date.now();
  const deadline = startedAt + budgetMs;

  const totals = { media: 0, comments: 0, sent: 0, skipped: 0, failed: 0, pending: 0 };
  const mediaReports = [];
  const results = [];

  for (const rule of targets) {
    for (const mediaId of rule.mediaIds) {
      totals.media += 1;
      const report = {
        rule: rule.key,
        mediaId,
        comments: 0,
        sent: 0,
        skipped: 0,
        failed: 0,
        pending: 0,
        error: null,
      };

      const comments = [];
      let after = null;
      try {
        for (let page = 0; page < MAX_PAGES; page += 1) {
          const result = await fetchMediaComments({
            mediaId,
            limit: COMMENT_LIMIT,
            after,
            env,
            fetchImpl,
          });
          comments.push(...result.items);
          after = result.nextAfter;
          if (!after) break;
        }
      } catch (error) {
        report.error = toErrorJSON(error);
        mediaReports.push(report);
        log('error', 'backfill_comments_failed', {
          rule: rule.key,
          mediaId: maskId(mediaId),
          error: report.error,
        });
        continue;
      }

      totals.comments += comments.length;
      report.comments = comments.length;

      for (const comment of comments) {
        const commentId = String(comment.id ?? '');
        const fromId = String(comment.from?.id ?? '');
        const username = comment.from?.username ?? null;

        const record = {
          mediaId,
          rule: rule.key,
          commentId: commentId || null,
          username,
        };

        // 내 계정 댓글은 건너뛴다 (Webhook 의 자동 대댓글 → 재발송 루프 방지와 같은 규칙)
        if (fromId && fromId === String(env.IG_USER_ID ?? '').trim()) {
          report.skipped += 1;
          totals.skipped += 1;
          results.push({ ...record, status: 'skipped', reason: 'self_comment' });
          continue;
        }

        if (dryRun) {
          report.skipped += 1;
          totals.skipped += 1;
          results.push({
            ...record,
            status: 'dryRun',
            text: preview(comment.text),
            timestamp: comment.timestamp ?? null,
          });
          continue;
        }

        if (maxSend > 0 && totals.sent >= maxSend) {
          report.pending += 1;
          totals.pending += 1;
          results.push({ ...record, status: 'pending', reason: 'maxSend_reached' });
          continue;
        }

        if (Date.now() > deadline) {
          report.pending += 1;
          totals.pending += 1;
          results.push({ ...record, status: 'pending', reason: 'budget_exhausted' });
          continue;
        }

        try {
          const outcome = await handleComment(
            {
              id: commentId,
              text: comment.text,
              media: { id: mediaId },
              from: comment.from ?? undefined,
              verb: 'add',
            },
            { rules, env, fetchImpl },
          );

          if (outcome?.status === 'sent') {
            report.sent += 1;
            totals.sent += 1;
            results.push({ ...record, status: 'sent', dmId: outcome.dmId ?? null });
          } else if (outcome?.status === 'skipped') {
            report.skipped += 1;
            totals.skipped += 1;
            results.push({ ...record, status: 'skipped', reason: outcome.reason ?? 'skipped' });
          } else {
            report.failed += 1;
            totals.failed += 1;
            results.push({
              ...record,
              status: 'failed',
              reason: outcome?.reason ?? 'handleComment_error',
              error: outcome?.error ?? null,
            });
          }
        } catch (error) {
          // 한 건이 실패해도 전체 백필이 멈추지 않게 건별로 잡습니다.
          report.failed += 1;
          totals.failed += 1;
          results.push({ ...record, status: 'failed', reason: 'exception', error: toErrorJSON(error) });
        }
      }

      mediaReports.push(report);
      log('info', 'backfill_media_done', {
        rule: rule.key,
        mediaId: maskId(mediaId),
        comments: report.comments,
        sent: report.sent,
        skipped: report.skipped,
        failed: report.failed,
        pending: report.pending,
      });
    }
  }

  const elapsedMs = Date.now() - startedAt;
  log('info', 'backfill_done', { dryRun, ...totals, elapsedMs });

  return json(
    {
      ok: totals.failed === 0,
      dryRun,
      followGate: isFollowGateEnabled(env),
      elapsedMs,
      totals,
      media: mediaReports,
      results,
      hint: dryRun
        ? 'dryRun=1 입니다. 실제로 보내려면 같은 주소에서 dryRun 을 빼고 POST 로 다시 실행하세요.'
        : '이미 보낸 댓글은 Private Reply 1회 제한 때문에 다시 실행해도 중복 발송되지 않습니다.',
    },
    200,
  );
}

/** 발송 전 진단: 토큰의 계정·권한을 GET 으로만 확인합니다. */
async function probe(env, fetchImpl) {
  const igUserId = String(env.IG_USER_ID ?? '').trim();
  const checks = [];

  const list = [
    ['me', '/me?fields=id,username'],
    ['me_permissions', '/me/permissions'],
  ];
  if (igUserId) list.push(['ig_user', `/${encodeURIComponent(igUserId)}?fields=id,username`]);

  for (const [name, path] of list) {
    try {
      const result = await graphRequest(path, {
        method: 'GET',
        token: env.IG_ACCESS_TOKEN,
        env,
        fetchImpl,
      });
      checks.push({ check: name, ok: true, result });
    } catch (error) {
      checks.push({ check: name, ok: false, error: toErrorJSON(error) });
    }
  }

  return { ok: true, probe: checks };
}

/** media 파라미터(rule 키 또는 게시물 ID)에 맞는 대상만 고릅니다. */
function selectTargets(rules, mediaParam) {
  const available = rules.filter((rule) => rule.mediaIds.length > 0);
  const filter = String(mediaParam ?? '').trim();
  if (!filter) return available;

  return available
    .map((rule) => {
      if (rule.key === filter || rule.mediaIdEnv === filter) return rule;
      const ids = rule.mediaIds.filter((id) => id === filter);
      return ids.length ? { ...rule, mediaIds: ids } : null;
    })
    .filter(Boolean);
}

function toErrorJSON(error) {
  if (error instanceof GraphApiError) return error.toJSON();
  return { message: String(error?.message ?? error) };
}

function preview(text) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!value) return '';
  return value.length > TEXT_PREVIEW_LENGTH ? `${value.slice(0, TEXT_PREVIEW_LENGTH)}…` : value;
}

function toPositiveInt(value, fallback) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function isTruthy(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  return ['1', 'true', 'on', 'yes', 'y'].includes(raw);
}

function safeEqual(a, b) {
  const bufferA = Buffer.from(String(a ?? ''), 'utf8');
  const bufferB = Buffer.from(String(b ?? ''), 'utf8');
  if (bufferA.length !== bufferB.length || bufferA.length === 0) return false;
  return crypto.timingSafeEqual(bufferA, bufferB);
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
