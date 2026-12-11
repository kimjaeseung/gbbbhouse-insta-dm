import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RULE_TEMPLATES,
  resolveRules,
  matchRuleForMedia,
  shouldSendForComment,
  parseList,
  envStatus,
  FOLLOW_GATE_MESSAGES,
  FOLLOW_CHECK_PREFIX,
} from '../config/messages.js';

const rule1 = RULE_TEMPLATES[0].message;
const rule2 = RULE_TEMPLATES[1].message;

test('1번 게시글 DM 문구가 정확하다', () => {
  const lines = rule1.split('\n');
  assert.equal(
    lines[0],
    'AI 비서에게 용돈 벌어오는 일을 맡긴다면? 2탄 출석체크로 월 4만원 벌기(복붙 프롬프트 공유) 👇🏻',
  );
  assert.equal(lines[1], '');
  assert.equal(lines[2], 'https://m.blog.naver.com/princesday/224506408374');
  assert.equal(lines[3], '');
  assert.equal(
    lines[4],
    'AI 비서에게 용돈 벌어오는 일을 맡긴다면? 피클·키링·부이 활용법 (복붙 프롬프트 2종 공유) 👇🏻',
  );
  assert.equal(lines[5], '');
  assert.equal(lines[6], 'https://m.blog.naver.com/princesday/224505787879');
  assert.equal(lines[7], '');
  assert.equal(lines[8], '요렇게 두개 본문에있는 프롬프트 진행해주시면 됩니다 ㅎㅎ');
  assert.equal(lines[9], '');
  assert.equal(lines[10], '한번만 설정해두시면 정말 신세계를 맛보실꺼에요!!');
  assert.equal(lines.length, 11);
});

test('2번 게시글 DM 문구가 정확하다', () => {
  const lines = rule2.split('\n');
  assert.equal(lines[0], '안녕하세요! 갈비바비하우스입니다 🥰');
  assert.equal(lines[2], '뮤즈 AI 10억 토큰 받는 방법과 이벤트 탐색 프롬프트 공유드립니다!');
  assert.equal(lines[4], '🎁 무료 10억 토큰 받는 방법');
  assert.equal(lines[6], '① 아래 초대 링크로 뮤즈 AI 가입하기');
  assert.equal(lines[7], '② 가입 후 48시간 이내에 추천인 코드 등록하기');
  assert.equal(lines[8], '③ 토큰 지급 여부 확인하기');
  assert.equal(lines[10], '개인 AI 에이전트인 Muse을(를) 확인해보세요.');
  assert.ok(
    rule2.includes(
      '가입 후 48시간 이내에 설정에서 내 코드를 사용하면 우리 모두 Muse 토큰 10억개를 받을 수 있습니다.',
    ),
  );
  // 코드와 링크는 붙여서(줄바꿈 없이) 나가야 한다
  assert.ok(rule2.includes('코드: MRSP5X\nhttps://muse.ai/join'));
  assert.ok(
    rule2.includes(
      '자세한 활용법은 https://blog.naver.com/princesday/224510794380 에서 확인하실 수 있습니다 ㅎㅎ',
    ),
  );
  assert.equal(lines[lines.length - 1], '궁금하신점은 DM주세요');
});

test('DM 문구는 앞뒤 공백·CRLF 없이 1000자 이내다', () => {
  for (const message of [rule1, rule2]) {
    assert.equal(message, message.trim());
    assert.ok(!message.includes('\r'), 'CRLF 가 섞이면 인스타에서 줄이 붙어 보일 수 있음');
    assert.ok([...message].length <= 1000, '인스타 텍스트 메시지 최대 1000자');
  }
});

test('parseList: 공백·빈 값을 정리한다', () => {
  assert.deepEqual(parseList(' a, b ,, c '), ['a', 'b', 'c']);
  assert.deepEqual(parseList(''), []);
  assert.deepEqual(parseList(undefined), []);
});

test('resolveRules: MEDIA_ID 가 비면 매칭 대상에서 빠지고, 키워드가 비면 전체 발송', () => {
  const rules = resolveRules({ MEDIA_ID_1: '111', MEDIA_ID_2: '' });
  assert.equal(rules.length, 3);
  assert.deepEqual(rules[0].mediaIds, ['111']);
  assert.equal(rules[0].matchAllComments, true);
  assert.deepEqual(rules[1].mediaIds, []);
  assert.deepEqual(rules[2].mediaIds, []);
});

test('resolveRules: 대소문자 섞인 키워드도 소문자로 정규화한다', () => {
  const rules = resolveRules({ MEDIA_ID_1: '111', TRIGGER_KEYWORDS_1: 'LINK, 링크' });
  assert.deepEqual(rules[0].keywords, ['link', '링크']);
  assert.equal(rules[0].matchAllComments, false);
});

test('matchRuleForMedia / shouldSendForComment', () => {
  const rules = resolveRules({ MEDIA_ID_1: '111,222', MEDIA_ID_2: '333', TRIGGER_KEYWORDS_2: '신청' });

  assert.equal(matchRuleForMedia('222', rules)?.key, 'rule1');
  assert.equal(matchRuleForMedia('333', rules)?.key, 'rule2');
  assert.equal(matchRuleForMedia('999', rules), null);
  assert.equal(matchRuleForMedia('', rules), null);

  assert.equal(shouldSendForComment(rules[0], '아무 댓글이나'), true);
  assert.equal(shouldSendForComment(rules[1], '신청하고 싶어요'), true);
  assert.equal(shouldSendForComment(rules[1], '좋아요'), false);
  assert.equal(shouldSendForComment(null, '텍스트'), false);
});

test('envStatus: 비밀값 없이 설정 여부만 노출한다', () => {
  const status = envStatus({
    IG_ACCESS_TOKEN: 'secret-token',
    IG_USER_ID: '123',
    MEDIA_ID_1: '111',
    META_APP_SECRET: '',
    AUTO_COMMENT_REPLY: 'TRUE',
  });

  assert.equal(status.hasAccessToken, true);
  assert.equal(status.hasAppSecret, false);
  assert.equal(status.autoCommentReply, true);
  assert.equal(status.rules[0].mediaIdSet, true);
  assert.equal(status.rules[1].mediaIdSet, false);
  assert.ok(!JSON.stringify(status).includes('secret-token'), '토큰 값은 출력하지 않는다');
});

test('envStatus: FOLLOW_GATE(기본 true)·STRICT_FOLLOW_CHECK(기본 false) 를 알려 준다', () => {
  const defaults = envStatus({});
  assert.equal(defaults.followGate, true);
  assert.equal(defaults.strictFollowCheck, false);

  const off = envStatus({ FOLLOW_GATE: 'false', STRICT_FOLLOW_CHECK: 'true' });
  assert.equal(off.followGate, false);
  assert.equal(off.strictFollowCheck, true);
});

test('팔로우 확인 문구는 인스타 템플릿 제한 안에 있다', () => {
  for (const value of [
    FOLLOW_GATE_MESSAGES.title,
    FOLLOW_GATE_MESSAGES.subtitle,
    FOLLOW_GATE_MESSAGES.retryTitle,
    FOLLOW_GATE_MESSAGES.retrySubtitle,
  ]) {
    assert.ok(value.trim().length > 0);
    assert.ok([...value].length <= 80, `80자 초과: ${value}`);
  }
  for (const value of [FOLLOW_GATE_MESSAGES.buttonTitle, FOLLOW_GATE_MESSAGES.retryButtonTitle]) {
    assert.ok([...value].length <= 20, `버튼 제목 20자 제한: ${value}`);
  }
  assert.equal(FOLLOW_CHECK_PREFIX, 'FOLLOW_CHECK:');
});
