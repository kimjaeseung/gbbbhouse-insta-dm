/**
 * Meta 는 응답이 느리거나 실패하면 같은 이벤트를 다시 보냅니다.
 * 같은 댓글에 DM 이 두 번 가지 않도록 최근 처리한 comment_id 를 기억합니다.
 *
 * 서버리스 인스턴스 메모리에만 남는 best-effort 방식입니다.
 * (인스턴스가 새로 뜨면 비어 있지만, Meta 의 Private Reply 는 같은 댓글에
 *  1회만 허용되므로 두 번째 시도는 API 단계에서도 거절됩니다)
 */
const TTL_MS = 10 * 60 * 1000; // 10분
const MAX_ENTRIES = 500;

const seen = new Map();

/** 이미 처리한 키면 true */
export function isDuplicate(key, now = Date.now()) {
  if (!key) return false;
  const prev = seen.get(key);
  if (prev !== undefined && now - prev < TTL_MS) {
    return true;
  }
  seen.set(key, now);

  if (seen.size > MAX_ENTRIES) {
    for (const [k, v] of seen) {
      if (now - v >= TTL_MS) seen.delete(k);
    }
  }
  while (seen.size > MAX_ENTRIES) {
    const oldest = seen.keys().next().value;
    if (oldest === undefined) break;
    seen.delete(oldest);
  }
  return false;
}

/** 테스트용 */
export function resetDedupe() {
  seen.clear();
}
