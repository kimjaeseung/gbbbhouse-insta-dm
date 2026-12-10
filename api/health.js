/**
 * 헬스체크 — 배포가 살아 있는지, 환경변수가 다 들어갔는지 확인합니다.
 * GET /api/health  (비밀값은 절대 내보내지 않고, 설정 여부만 true/false 로 알려 줍니다)
 */
import { envStatus } from '../config/messages.js';
import { resolveEndpoint } from '../lib/instagram.js';

const APP_VERSION = '1.0.0';

export async function GET(request, context = {}) {
  const env = context?.env ?? process.env;
  const config = envStatus(env);

  return new Response(
    JSON.stringify(
      {
        ok: true,
        service: 'gbbbhouse-insta-dm',
        version: APP_VERSION,
        now: new Date().toISOString(),
        endpoints: {
          webhook: '/api/webhook (Meta Webhook URL 로 등록)',
          media: '/api/media?token=<ADMIN_SECRET>',
          health: '/api/health',
        },
        instagram: {
          endpoint: resolveEndpoint('/me/messages', env),
          graphApiReachable: config.hasAccessToken,
        },
        config,
        checklist: buildChecklist(config),
      },
      null,
      2,
    ),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}

function buildChecklist(config) {
  const checks = [
    { item: 'IG_ACCESS_TOKEN', done: config.hasAccessToken },
    { item: 'IG_USER_ID', done: config.hasUserId },
    { item: 'META_VERIFY_TOKEN', done: config.hasVerifyToken },
    { item: 'META_APP_SECRET (서명 검증, 권장)', done: config.hasAppSecret },
    { item: 'ADMIN_SECRET (/api/media 보호)', done: config.hasAdminSecret },
    { item: 'MEDIA_ID_1 (1번 캐러셀)', done: config.rules.some((r) => r.key === 'rule1' && r.mediaIdSet) },
    { item: 'MEDIA_ID_2 (2번 캐러셀)', done: config.rules.some((r) => r.key === 'rule2' && r.mediaIdSet) },
  ];
  const missing = checks.filter((c) => !c.done).map((c) => c.item);
  return {
    allGreen: missing.length === 0,
    missing,
    next: missing.length === 0 ? '모두 설정되었습니다. 게시물에 테스트 댓글을 달아 보세요.' : `${missing.join(', ')} 를 설정하고 Redeploy 하세요.`,
  };
}
