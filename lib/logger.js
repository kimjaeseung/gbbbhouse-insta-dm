/**
 * Vercel 함수 로그(대시보드 → Logs)에 한 줄 JSON 으로 남깁니다.
 * 댓글·게시글 ID는 끝 4자리만 보이게 가립니다.
 */
export function log(level, event, data = {}) {
  const line = JSON.stringify({
    level,
    event,
    at: new Date().toISOString(),
    ...data,
  });
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

/** '17841400000000000' → '***0000' */
export function maskId(id) {
  const value = String(id ?? '');
  if (value.length <= 4) return value ? '***' : '';
  return `***${value.slice(-4)}`;
}
