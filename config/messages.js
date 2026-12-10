/**
 * 게시글별 자동 DM 규칙 모음.
 *
 * - DM 문구는 이 파일에서만 관리합니다. (Vercel 환경변수는 "어느 게시글에 보낼지"만 정합니다)
 * - 세 번째, 네 번째 게시글을 추가하려면 아래 RULE_TEMPLATES 에 항목을 하나 더 넣고,
 *   Vercel 환경변수에 MEDIA_ID_3 / TRIGGER_KEYWORDS_3 를 추가하면 끝입니다.
 *   (코드 수정 → git push → Vercel 자동 재배포)
 */

/* ------------------------------------------------------------------ *
 * 1) "AI 비서에게 용돈벌이를 맡겨봤습니다" 캐러셀
 * ------------------------------------------------------------------ */
const RULE1_MESSAGE = [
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

/* ------------------------------------------------------------------ *
 * 2) "메타 뮤즈 AI 무료 10억 토큰?" 캐러셀
 * ------------------------------------------------------------------ */
const RULE2_MESSAGE = [
  '안녕하세요! 갈비바비하우스입니다 🥰',
  '',
  '뮤즈 AI 10억 토큰 받는 방법과 이벤트 탐색 프롬프트 공유드립니다!',
  '',
  '🎁 무료 10억 토큰 받는 방법',
  '',
  '① 아래 초대 링크로 뮤즈 AI 가입하기',
  '② 가입 후 48시간 이내에 추천인 코드 등록하기',
  '③ 토큰 지급 여부 확인하기',
  '',
  '개인 AI 에이전트인 Muse을(를) 확인해보세요.',
  '',
  '가입 후 48시간 이내에 설정에서 내 코드를 사용하면 우리 모두 Muse 토큰 10억개를 받을 수 있습니다.',
  '',
  '코드: MRSP5X',
  'https://muse.ai/join',
  '',
  '자세한 활용법은 https://blog.naver.com/princesday/224510794380 에서 확인하실 수 있습니다 ㅎㅎ',
  '',
  '궁금하신점은 DM주세요',
].join('\n');

/* ------------------------------------------------------------------ *
 * 규칙 정의
 * ------------------------------------------------------------------ */
export const RULE_TEMPLATES = [
  {
    key: 'rule1',
    name: 'AI 비서에게 용돈벌이를 맡겨봤습니다 (2탄 출석체크 · 피클·키링·부이)',
    mediaIdEnv: 'MEDIA_ID_1',
    keywordsEnv: 'TRIGGER_KEYWORDS_1',
    defaultKeywords: '',
    message: RULE1_MESSAGE,
    autoCommentReply: '댓글 남겨주셔서 감사합니다! 안내 링크는 DM으로 보내드렸어요 😊',
  },
  {
    key: 'rule2',
    name: '메타 뮤즈 AI 무료 10억 토큰? (뮤즈 AI 초대 코드)',
    mediaIdEnv: 'MEDIA_ID_2',
    keywordsEnv: 'TRIGGER_KEYWORDS_2',
    defaultKeywords: '',
    message: RULE2_MESSAGE,
    autoCommentReply: '댓글 남겨주셔서 감사합니다! 안내 링크는 DM으로 보내드렸어요 😊',
  },
];

/* ------------------------------------------------------------------ *
 * 유틸
 * ------------------------------------------------------------------ */

/** "a, b ,c" → ['a','b','c'] */
export function parseList(value) {
  return String(value ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

/**
 * 환경변수를 읽어 실제 규칙 배열로 만듭니다.
 * MEDIA_ID_x 가 비어 있는 규칙은 mediaIds: [] 로 남겨 두고 매칭에서 제외합니다.
 */
export function resolveRules(env = process.env) {
  return RULE_TEMPLATES.map((tpl, i) => {
    const mediaIds = parseList(env[tpl.mediaIdEnv]);
    const keywords = parseList(env[tpl.keywordsEnv] ?? tpl.defaultKeywords).map((k) =>
      k.toLowerCase(),
    );
    return {
      index: i + 1,
      key: tpl.key,
      name: tpl.name,
      mediaIds,
      mediaIdEnv: tpl.mediaIdEnv,
      keywords,
      keywordsEnv: tpl.keywordsEnv,
      // 키워드가 비어 있으면 모든 댓글에 발송
      matchAllComments: keywords.length === 0,
      message: tpl.message,
      autoCommentReply: tpl.autoCommentReply,
    };
  });
}

/** 게시글 ID 로 규칙 찾기. 없으면 null */
export function matchRuleForMedia(mediaId, rules) {
  const id = String(mediaId ?? '').trim();
  if (!id) return null;
  return rules.find((rule) => rule.mediaIds.includes(id)) ?? null;
}

/** 댓글 내용이 이 규칙의 발송 조건을 만족하는지 */
export function shouldSendForComment(rule, commentText) {
  if (!rule) return false;
  if (rule.matchAllComments) return true;
  const text = String(commentText ?? '').toLowerCase();
  return rule.keywords.some((keyword) => text.includes(keyword));
}

/** /api/health 용 설정 진단 (비밀값은 절대 포함하지 않음) */
export function envStatus(env = process.env) {
  const rules = resolveRules(env);
  const has = (key) => Boolean(String(env[key] ?? '').trim());
  return {
    hasAccessToken: has('IG_ACCESS_TOKEN'),
    hasUserId: has('IG_USER_ID'),
    hasVerifyToken: has('META_VERIFY_TOKEN'),
    hasAppSecret: has('META_APP_SECRET'),
    hasAdminSecret: has('ADMIN_SECRET'),
    autoCommentReply: String(env.AUTO_COMMENT_REPLY ?? '').toLowerCase() === 'true',
    apiBase: String(env.IG_API_BASE ?? 'https://graph.instagram.com').trim(),
    apiVersion: String(env.IG_API_VERSION ?? 'v21.0').trim(),
    rules: rules.map((rule) => ({
      key: rule.key,
      name: rule.name,
      mediaIdEnv: rule.mediaIdEnv,
      mediaIdSet: rule.mediaIds.length > 0,
      mediaIdCount: rule.mediaIds.length,
      keywords: rule.keywords,
      matchAllComments: rule.matchAllComments,
    })),
  };
}
