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
 * 3) "AI 비서 앱테크 V2" 캐러셀
 * ------------------------------------------------------------------ */
const RULE3_MESSAGE = [
  '새로 정리한 v2 버전 공유드려요! 아래 블로그 글에서 바로 확인하실 수 있습니다 👇🏻',
  '',
  'https://m.blog.naver.com/princesday/224512287770',
  '',
  '궁금한 점 있으시면 편하게 댓글 남겨주세요 ㅎㅎ',
].join('\n');

/* ------------------------------------------------------------------ *
 * 팔로우 확인(FOLLOW_GATE) 문구 — 버튼 DM
 *
 * - 댓글 → 1차 DM: "팔로우 후 버튼을 눌러 주세요" + [✅ 팔로우 했어요!] 버튼
 * - 버튼 클릭 → 실제 팔로우 여부 확인 → 본문 DM(위 RULE_MESSAGE) 발송
 * - 팔로우가 확인되지 않으면 RULE_MESSAGE 를 보내지 않고 재안내 버튼을 다시 보냅니다.
 * ------------------------------------------------------------------ */
export const FOLLOW_GATE_MESSAGES = {
  title: '팔로우 후 버튼을 눌러 주세요! 🥰',
  subtitle: '팔로우 확인 후 요청하신 링크·프롬프트를 바로 보내드려요.',
  buttonTitle: '✅ 팔로우 했어요!',
  retryTitle: '아직 팔로우가 확인되지 않았어요 ㅠ',
  retrySubtitle: '팔로우하신 뒤 아래 버튼을 다시 눌러 주세요!',
  retryButtonTitle: '✅ 팔로우 했어요!',
};

/** 버튼 payload 접두어. 예: FOLLOW_CHECK:rule1 */
export const FOLLOW_CHECK_PREFIX = 'FOLLOW_CHECK:';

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
  {
    key: 'rule3',
    name: 'AI 비서 앱테크 V2 업데이트 (블로그 링크)',
    mediaIdEnv: 'MEDIA_ID_3',
    keywordsEnv: 'TRIGGER_KEYWORDS_3',
    defaultKeywords: '',
    message: RULE3_MESSAGE,
    autoCommentReply: '댓글 남겨주셔서 감사합니다! DM으로 보내드렸으니 팔로우 후 버튼을 눌러 주세요 😊',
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
    if (tpl.key === 'rule1' && mediaIds.includes('18069423965796548') && !mediaIds.includes('18211902757326314')) {
      mediaIds.push('18211902757326314');
    }
    if (tpl.key === 'rule3' && parseList(env.MEDIA_ID_1).includes('18069423965796548') && !mediaIds.includes('18008900868040256')) {
      mediaIds.push('18008900868040256');
    }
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

/**
 * 버튼 템플릿(generic) 메시지 객체를 만듭니다.
 * Private Reply(recipient.comment_id)와 일반 DM(recipient.id) 모두 같은 모양을 씁니다.
 */
export function buildFollowGateMessage(rule, { retry = false } = {}) {
  const title = retry ? FOLLOW_GATE_MESSAGES.retryTitle : FOLLOW_GATE_MESSAGES.title;
  const subtitle = retry ? FOLLOW_GATE_MESSAGES.retrySubtitle : FOLLOW_GATE_MESSAGES.subtitle;
  const buttonTitle = retry
    ? FOLLOW_GATE_MESSAGES.retryButtonTitle
    : FOLLOW_GATE_MESSAGES.buttonTitle;

  return {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'generic',
        elements: [
          {
            title,
            subtitle,
            buttons: [
              {
                type: 'postback',
                title: buttonTitle,
                payload: `${FOLLOW_CHECK_PREFIX}${rule.key}`,
              },
            ],
          },
        ],
      },
    },
  };
}

/** true/'1'/'on'/'yes' 일 때만 참 (기본 false) */
function isEnabledFlag(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return false;
  return ['true', '1', 'on', 'yes', 'y'].includes(raw);
}

/**
 * FOLLOW_GATE — 기본 true(켜짐).
 * 'false'/'0'/'off'/'no' 처럼 명시적으로 끌 때만 꺼집니다.
 */
export function isFollowGateEnabled(env = process.env) {
  const raw = env.FOLLOW_GATE;
  if (raw === undefined || raw === null) return true;
  const value = String(raw).trim().toLowerCase();
  if (!value) return true;
  return !['false', '0', 'off', 'no', 'n'].includes(value);
}

/**
 * STRICT_FOLLOW_CHECK — 기본 false.
 * true 면 팔로우 여부를 API 로 확인할 수 없을 때도 본문 DM 을 보내지 않습니다.
 * (기본값 false 에서는 확인 불가 시 본문 DM 으로 안전하게 대체 = fail-open)
 */
export function isStrictFollowCheck(env = process.env) {
  return isEnabledFlag(env.STRICT_FOLLOW_CHECK);
}

/** 버튼 payload 에서 규칙 키 추출. 'FOLLOW_CHECK:rule1' → 'rule1', 아니면 null */
export function parseFollowCheckPayload(payload) {
  const value = String(payload ?? '').trim();
  if (!value.startsWith(FOLLOW_CHECK_PREFIX)) return null;
  const key = value.slice(FOLLOW_CHECK_PREFIX.length).trim();
  return key || null;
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
    followGate: isFollowGateEnabled(env),
    strictFollowCheck: isStrictFollowCheck(env),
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
