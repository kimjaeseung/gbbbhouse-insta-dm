#!/usr/bin/env node
/**
 * 설정된 두 게시물의 DM 문구를 눈으로 확인하는 스크립트.
 *
 *   node scripts/messages.mjs
 *
 * 결과가 그대로 인스타 DM 으로 나갑니다. 줄바꿈·이모지·URL 을 고칠 때
 * 이 출력을 보고 config/messages.js 를 수정하세요.
 */
import { RULE_TEMPLATES } from '../config/messages.js';

const LIMIT = 1000; // 인스타그램 텍스트 메시지 최대 길이

for (const template of RULE_TEMPLATES) {
  const length = [...template.message].length;
  console.log('='.repeat(64));
  console.log(`${template.key} · ${template.name}`);
  console.log(`환경변수: ${template.mediaIdEnv} / ${template.keywordsEnv}`);
  console.log(`길이: ${length}자 ${length > LIMIT ? '⚠️ 1000자 초과!' : '(OK)'}`);
  console.log('-'.repeat(64));
  console.log(template.message);
  console.log('');
}
