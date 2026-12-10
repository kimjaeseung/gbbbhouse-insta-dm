# gbbbhouse 인스타 댓글 → DM 자동화

인스타그램 **@gbbbhouse** 게시물에 댓글이 달리면, 댓글을 단 사람에게 정해진 안내 링크를 **DM(1:1 메시지)으로 자동 발송**하는 서버입니다.

- **GitHub + Vercel 무료(Hobby)** 만으로 동작합니다. 서버·DB·유료 구독 없음.
- 게시물마다 **다른 DM 문구**를 보냅니다. (현재 2개 게시물, 규칙 1·2)
- **팔로우 확인 후 발송(기본 켜짐, `FOLLOW_GATE`)**: 댓글에는 바로 본문을 보내지 않고
  **[✅ 팔로우 했어요!]** 버튼이 담긴 1차 DM 을 먼저 보냅니다. 버튼을 누르면
  실제 팔로우 여부(`is_user_follow_business`)를 확인하고 본문(링크·프롬프트)을 보냅니다.
  끄려면 Vercel 환경변수 `FOLLOW_GATE=false` 만 넣으면 기존 동작(즉시 발송)으로 돌아갑니다.
- DM 문구는 `config/messages.js` 한 파일에서 관리합니다.
- 외부 패키지 0개 — Node.js 내장 `crypto` 와 표준 `fetch` 만 씁니다. 빌드 실패 요인이 거의 없습니다.

---

## 1. 동작 흐름

```
[팔로워] 게시물에 댓글 "링크 주세요!"
    │  (보통 몇 초 이내)
    ▼
[Meta Webhook]  ──POST──▶  https://<도메인>/api/webhook   (entry[].changes[] field=comments)
    │  ① 서명 검증(x-hub-signature-256)
    │  ② 내 계정이 단 댓글이면 무시 (무한 루프 방지)
    │  ③ 댓글이 달린 게시물 ID로 규칙(rule1 / rule2) 찾기
    │  ④ (선택) TRIGGER_KEYWORDS_x 키워드 조건 확인
    │  ⑤ 같은 댓글로 이미 보냈으면 건너뛰기
    ▼
[Instagram Graph API]  ──POST /me/messages (recipient.comment_id)──▶  1차 DM
    ▼
[팔로워]  "팔로우 후 버튼을 눌러 주세요! 🥰"  +  [✅ 팔로우 했어요!]
    │  버튼 클릭 → Meta 가 entry[].messaging[] postback 으로 전달
    ▼
[Meta Webhook]  ──POST──▶  https://<도메인>/api/webhook   (entry[].messaging[])
    │  ⑥ payload FOLLOW_CHECK:rule1 / rule2 확인
    ▼
[Instagram Graph API]  ──GET /<IGSID>?fields=is_user_follow_business
    ├─ true   →  ──POST /me/messages (recipient.id)──▶  본문 DM (링크·프롬프트) 도착 ✅
    └─ false  →  본문 없이 "아직 팔로우가 확인되지 않았어요 ㅠ" + 버튼 재발송
                 (API 가 필드를 지원하지 않거나(400·403) 오류면 본문 DM 으로 대체 = fail-open)
```

> `FOLLOW_GATE=false` 로 끄면 ①~⑤ 뒤에 바로 본문 DM 이 나갑니다(기존 동작).
> 댓글·버튼 클릭 모두 같은 `/api/webhook` 하나로 들어옵니다.

| 규칙 | 대상 게시물 | 문구 |
| --- | --- | --- |
| `rule1` | "AI 비서에게 용돈벌이를 맡겨봤습니다" 캐러셀 | 2탄 출석체크 + 피클·키링·부이 프롬프트 (블로그 2건) |
| `rule2` | "메타 뮤즈 AI 무료 10억 토큰?" 캐러셀 | 뮤즈 AI 10억 토큰 받는 방법 + 초대 코드 `MRSP5X` |

---

## 2. 준비물

| 항목 | 설명 |
| --- | --- |
| 인스타그램 **프로페셔널 계정** | @gbbbhouse 가 비즈니스/크리에이터 계정이어야 합니다 (개인 계정은 API 불가) |
| Meta for Developers 계정 | 무료. developers.facebook.com |
| Vercel 계정 | 무료. GitHub 로 로그인하면 배포가 쉬움 |
| 이 GitHub 저장소 | `kimjaeseung/gbbbhouse-insta-dm` (private) |

전체 소요 시간은 **30~40분** 정도입니다. (Meta 앱 심사는 별도)

---

## 3. Vercel 배포 (약 3분)

1. [vercel.com](https://vercel.com) 로그인 → **Add New… → Project**
2. **Import Git Repository** 에서 `gbbbhouse-insta-dm` 선택
   (목록에 없으면 *Adjust GitHub App Permissions* 에서 저장소 접근을 허용)
3. 설정은 그대로 둡니다.
   - Framework Preset: **Other**
   - Root Directory: `./`
   - Build Command / Output Directory: **비워 둠** (정적 빌드 없이 `/api` 함수만 배포됩니다)
4. **Deploy** → 30초 내 배포 완료. 도메인을 확인합니다.
   예) `https://gbbbhouse-insta-dm.vercel.app`
5. `https://<도메인>/api/health` 를 열어 봅니다.
   → 지금은 환경변수가 비어 있어 `missing` 목록이 보입니다. 5단계에서 다 채우면 `allGreen: true` 가 됩니다.

> 환경변수는 배포 후에 넣어도 됩니다. 넣은 뒤에는 **Redeploy** 해야 반영됩니다.

---

## 4. Meta for Developers — 앱 만들고 토큰 받기 (약 15분)

### 4-1. 앱 생성
1. [developers.facebook.com](https://developers.facebook.com) → **My Apps → Create App**
2. 앱 이름: `gbbbhouse-insta-dm`
3. 사용 사례(Use case): **Instagram** 선택 → 앱 유형 **Business**

### 4-2. Instagram 제품 추가 — "Instagram 로그인" 방식
1. 앱 대시보드 → **Add Product** → **Instagram** → **Set up**
2. **Instagram 로그인(Instagram Login)** 방식 화면을 사용합니다.
   대시보드 버전에 따라 **API setup with Instagram login** 또는 **API setup with Instagram business login** 으로 표시됩니다.
   - 이 프로젝트는 `graph.instagram.com` (Instagram 로그인 토큰) 기준입니다.
   - *Instagram API with Facebook Login* 방식이 아닙니다.

### 4-3. @gbbbhouse 계정 연결
1. 앱 대시보드 → **App roles → Roles** 에서 본인 인스타 계정을 **Tester**(또는 Admin) 로 추가
2. **Instagram → API setup with Instagram business login** 화면에서
   **Generate token** → @gbbbhouse 로 로그인 → 권한 승인
3. 필요한 권한
   | 권한 | 용도 |
   | --- | --- |
   | `instagram_business_basic` | 계정 기본 정보 |
   | `instagram_business_manage_comments` | 댓글 읽기·대댓글 쓰기 |
   | `instagram_business_manage_messages` | 댓글 단 사람에게 DM 보내기 |

### 4-4. 값 3개 복사
| 값 | 어디서 | Vercel 변수 이름 |
| --- | --- | --- |
| Instagram 사용자 액세스 토큰 (60일) | Generate token 결과 | `IG_ACCESS_TOKEN` |
| Instagram account ID (숫자 17자리) | 같은 화면 / 토큰 옆 계정 정보 | `IG_USER_ID` |
| App secret | **App settings → Basic → App secret → Show** | `META_APP_SECRET` |

`IG_USER_ID` 를 직접 확인하려면 브라우저에서:

```
https://graph.instagram.com/v21.0/me?fields=id,username&access_token=<IG_ACCESS_TOKEN>
```

> `IG_USER_ID` 를 비워 두면 `/api/media` 가 `/me` 로 조회합니다.
> 값이 토큰의 계정과 맞지 않아도 `/api/media` 는 자동으로 `/me` 로 한 번 더 시도합니다.
> (응답의 `account_used` 가 `me` 면 이 경로로 조회된 것입니다)

---

## 5. Vercel 환경변수 (약 5분)

**Project → Settings → Environment Variables** 에서 아래를 추가합니다.
(Production / Preview / Development 모두 체크 → Save)

| 변수 | 필수 | 설명 |
| --- | --- | --- |
| `IG_ACCESS_TOKEN` | ✅ | 4-4의 Instagram 액세스 토큰 (60일) |
| `IG_USER_ID` | ✅ | @gbbbhouse 의 Instagram account ID |
| `META_VERIFY_TOKEN` | ✅ | 아무 임의 문자열. **Meta Webhook 등록 화면에 똑같이 입력**합니다. 예: `gbbbhouse-verify-2026` |
| `MEDIA_ID_1` | ✅ | 1번 캐러셀 게시물 ID (6단계에서 확인) |
| `MEDIA_ID_2` | ✅ | 2번 캐러셀 게시물 ID (6단계에서 확인) |
| `META_APP_SECRET` | ⭐권장 | 넣으면 요청 서명을 검증합니다. **넣는 것을 권장** |
| `ADMIN_SECRET` | ⭐권장 | `/api/media` 주소를 잠그는 비밀번호. 길게(20자 이상) 만드세요 |
| `TRIGGER_KEYWORDS_1` | 선택 | 비우면 1번 게시글의 **모든 댓글**에 발송. `링크,신청` 처럼 쉼표로 제한 가능 |
| `TRIGGER_KEYWORDS_2` | 선택 | 2번 게시글용 키워드 조건 |
| `AUTO_COMMENT_REPLY` | 선택 | `true` 면 DM 과 함께 **공개 대댓글**도 남김 (기본 `false`) |
| `AUTO_COMMENT_REPLY_TEXT` | 선택 | 공개 대댓글 문구 (비우면 기본 문구) |
| `FOLLOW_GATE` | 선택 | **기본 `true`(켜짐)**. 댓글에 본문 대신 [✅ 팔로우 했어요!] 버튼 DM 을 먼저 보내고, 버튼을 누르면 팔로우 확인 후 본문을 보냅니다. `false` 면 기존처럼 즉시 본문 발송 |
| `STRICT_FOLLOW_CHECK` | 선택 | **기본 `false`**. `true` 면 팔로우 확인 API 가 미지원(400·403)·오류일 때도 본문을 보내지 않고 재안내만 합니다 |
| `IG_SELF_USERNAMES` | 선택 | 무한 루프 방지용 내 계정 목록. 기본 `gbbbhouse` |
| `IG_API_BASE` | 선택 | 기본 `https://graph.instagram.com` |
| `IG_API_VERSION` | 선택 | 기본 `v21.0` |

> ⚠️ 값을 추가/수정한 뒤에는 **Deployments → 최신 배포 → ⋯ → Redeploy** 를 눌러야 적용됩니다.

값을 넣고 Redeploy 한 뒤 `https://<도메인>/api/health` 에서 `config` 와 `checklist` 를 보면
무엇이 빠졌는지 한눈에 확인할 수 있습니다. (값 자체는 절대 노출되지 않고 true/false 만 나옵니다)

---

## 6. 게시물 MEDIA_ID 찾기 (약 1분)

1. 휴대폰/PC 브라우저에서 아래 주소를 엽니다.

   ```
   https://<도메인>/api/media?token=<ADMIN_SECRET>
   ```

2. 최근 게시물이 최신순으로 나옵니다. `matchedRule` 이 `null` 인 항목 중에서
   `caption_preview` 를 보고 두 캐러셀 게시물을 찾아 `id` 를 복사합니다.

```json
{
  "ok": true,
  "count": 12,
  "account_used": "17841400000000000",
  "items": [
    {
      "id": "17912345678901234",
      "matchedRule": null,
      "media_type": "CAROUSEL_ALBUM",
      "timestamp": "2026-12-09T10:00:00+0000",
      "permalink": "https://www.instagram.com/p/XXXXXXX/",
      "caption_preview": "AI 비서에게 용돈벌이를 맡겨봤습니다. 출석체크만 해도…"
    }
  ],
  "hint": "…"
}
```

3. `MEDIA_ID_1` / `MEDIA_ID_2` 에 넣고 **Redeploy** → 주소를 다시 열어
   `matchedRule` 이 `rule1` / `rule2` 로 바뀌면 설정 완료입니다.

- 게시물이 많으면 `&limit=50` (최대 50), 다음 페이지는 `&after=<next_after>` 로 볼 수 있습니다.
- 인증은 `?token=` 대신 `x-admin-secret` 헤더로도 됩니다.

---

## 7. Meta Webhook 등록 (약 5분)

1. 앱 대시보드 → **Instagram → Webhooks** (또는 좌측 **Webhooks** 제품)
2. **Callback URL**: `https://<도메인>/api/webhook`
3. **Verify token**: Vercel 의 `META_VERIFY_TOKEN` 과 **완전히 같은 값**
4. **Verify and save** → 성공하면 목록에 URL 이 추가됩니다.
5. 구독 필드에서 아래 **세 개를 모두 체크**합니다. (Instagram 오브젝트)

   | 필드 | 용도 |
   | --- | --- |
   | `comments` | 댓글 → 1차 DM(팔로우 확인 버튼) |
   | `messages` | 버튼 클릭·빠른 답장 이벤트 수신 (`entry[].messaging[]`) |
   | `messaging_postbacks` | postback 버튼 클릭 (Meta 화면에 보이면 함께 체크) |

> `messages` 를 빠뜨리면 버튼을 눌러도 아무 일도 일어나지 않습니다(로그도 남지 않음).
> `/api/health` 의 `webhook.subscriptions` 에서 구독해야 할 필드 목록을 확인할 수 있습니다.

이때 Meta 는 `GET /api/webhook?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…` 를 호출하고,
서버는 받은 `hub.challenge` 를 **그대로** 200 으로 돌려줍니다. 검증에 실패하면 403 이 나옵니다.

| 실패 증상 | 확인 |
| --- | --- |
| 403 / "verify token mismatch" | Meta 에 입력한 값과 `META_VERIFY_TOKEN` 이 같은지, Redeploy 했는지 |
| 403 / "META_VERIFY_TOKEN is not set" | Vercel 환경변수가 비어 있음 |
| 404 | 주소 오타. `/api/webhook` 까지 포함해야 함 |

---

## 8. 동작 확인

1. 다른 계정(지인 계정 또는 테스트 계정)으로 해당 게시물에 댓글을 답니다 — 예: `링크 주세요`
2. 몇 초 안에 **"팔로우 후 버튼을 눌러 주세요!"** DM 과 **[✅ 팔로우 했어요!]** 버튼이 도착합니다.
3. 그 계정으로 @gbbbhouse 를 **팔로우한 뒤** 버튼을 누릅니다 → 본문(링크·프롬프트) DM 이 도착합니다.
   - 팔로우하지 않은 상태에서 누르면 본문 대신 **"아직 팔로우가 확인되지 않았어요 ㅠ"** + 버튼이 다시 옵니다(정상 동작).
4. Vercel → 프로젝트 → **Logs** 에서 아래 로그를 확인합니다.

```
{"level":"info","event":"follow_gate_sent","rule":"rule1","commentId":"***0099",...}
{"level":"info","event":"follow_check_passed","rule":"rule1","senderId":"***0001",...}
{"level":"info","event":"follow_check_retry_sent","rule":"rule1","reason":"not_following",...}
{"level":"warn","event":"follow_check_unavailable","rule":"rule1","reason":"unsupported",...}
{"level":"info","event":"webhook_processed","comments":1,"sent":1,"messaging":1,"messagingSent":1,...}
```

5. DM 이 오지 않으면 로그의 `event` 값을 보고 아래 표에서 원인을 찾습니다.

> **API 가 팔로우 여부를 지원하지 않는 경우**: `follow_check_unavailable` 경고가 남고
> 버튼을 누른 사람에게는 본문 DM 이 그대로 발송됩니다(fail-open, 기본값).
> 본문도 팔로우한 사람에게만 보내려면 `STRICT_FOLLOW_CHECK=true` 로 바꾸세요.

> **개발 모드 제한**: 앱이 개발 모드일 때는 앱 역할(Admin/Developer/**Tester**)로 등록된 계정의
> 댓글에만 Webhook 이 옵니다. 실제 팔로워에게 동작하려면 10단계(App Review)가 필요합니다.

---

## 8-1. 기존에 달린 댓글에 한 번에 보내기 (`/api/backfill`)

설정 전에 달렸던 댓글에도 똑같은 DM 을 보내고 싶을 때 쓰는 백필 엔드포인트입니다.
Webhook 과 **같은 `handleComment` 로직**을 재사용하므로, `FOLLOW_GATE=true` 면 버튼 DM 이 나갑니다.

```bash
# 1) 먼저 dryRun 으로 대상만 확인 (발송 없음)
curl -H "x-admin-secret: $ADMIN_SECRET" "https://gbbbhouse-insta-dm.vercel.app/api/backfill?dryRun=1"

# 2) 실제 발송
curl -X POST -H "x-admin-secret: $ADMIN_SECRET" "https://gbbbhouse-insta-dm.vercel.app/api/backfill"
```

| 파라미터 | 설명 |
| --- | --- |
| `dryRun=1` | 발송하지 않고 대상 댓글 목록만 반환 |
| `media=rule1` | 한 게시물만 처리 (`rule2` 또는 게시물 ID 도 가능) |
| `maxSend=10` | 이번 실행에서 최대 몇 건까지 보낼지 |
| `budget=45000` | 발송 시간 예산(ms). 넘으면 남은 댓글은 `pending` 으로 보고 |
| `probe=1` | 토큰 계정·권한(`/me/permissions`)만 GET 으로 점검 |

응답에는 게시물별 집계(`media[]`)와 건별 결과(`results[]`)가 담기고,
각 댓글은 `sent` / `skipped`(내 댓글·중복 등) / `failed` / `pending` 중 하나가 됩니다.
한 건이 실패해도 전체가 멈추지 않습니다.

> Private Reply 는 **댓글 1건당 1회**만 가능하므로, 이미 보낸 댓글은 다시 실행해도 중복 발송되지 않습니다.
> 댓글 작성 후 **7일**이 지난 건은 Meta 가 거절합니다(`outside of allowed window`).

---

## 9. 문구·규칙 바꾸기

### DM 문구 바꾸기
`config/messages.js` 의 `RULE1_MESSAGE`, `RULE2_MESSAGE` 를 고치고 `git push` 하면 Vercel 이 자동 재배포합니다.
줄바꿈·이모지·URL 은 그대로 DM 에 나갑니다.

팔로우 확인 버튼 DM 문구는 같은 파일의 `FOLLOW_GATE_MESSAGES` 에서 바꿉니다.
(인스타 템플릿 제한: 제목·부제 80자, 버튼 제목 20자 — 테스트가 검사합니다)

```bash
npm run messages   # 두 게시물의 DM 문구를 눈으로 확인 (길이도 함께 표시)
```

인스타 텍스트 메시지 최대 길이는 **1000자**입니다. (현재: rule1 277자, rule2 361자)

### 키워드가 있을 때만 보내기
Vercel 환경변수 `TRIGGER_KEYWORDS_1=링크,정보` 처럼 쉼표로 넣으면,
댓글에 그 단어가 **포함될 때만** 발송합니다. 비우면 모든 댓글에 발송합니다.

### 세 번째 게시물 추가 (2분)
`config/messages.js` 의 `RULE_TEMPLATES` 에 항목을 하나 더 넣습니다.

```js
{
  key: 'rule3',
  name: '3번째 게시물 (설명)',
  mediaIdEnv: 'MEDIA_ID_3',
  keywordsEnv: 'TRIGGER_KEYWORDS_3',
  defaultKeywords: '',
  message: '여기에 DM 문구',
  autoCommentReply: '댓글 감사합니다! DM으로 안내드렸어요 😊',
}
```

그리고 Vercel 에 `MEDIA_ID_3` 만 추가하면 끝입니다. (코드는 개수에 제한이 없습니다)

---

## 10. 실사용 전환 — App Review

| 모드 | 누구의 댓글에 동작하나 |
| --- | --- |
| 개발 모드(Development) | 앱 역할(Admin/Developer/Tester)로 등록한 계정만 |
| 실사용(Live) + Advanced Access | 모든 공개 계정 |

1. **App Review → Permissions and features** 에서 아래 두 권한의 **Advanced Access** 를 신청합니다.
   - `instagram_business_manage_messages`
   - `instagram_business_manage_comments`
2. 준비물
   - 실제 동작 **스크린캐스트**: 게시물에 댓글 → DM 도착까지 한 번에 보여 주기
   - 앱 설명, 개인정보처리방침 URL, 앱 아이콘
   - "이 앱은 @gbbbhouse 계정의 게시물 댓글에 안내 링크를 DM 으로 보내는 용도"라는 설명
3. 심사는 보통 수일이 걸립니다. 그동안은 Tester 계정으로 검증하세요.
4. 승인 후 **App Mode 를 Live 로 전환**하면 모든 팔로워의 댓글에 동작합니다.

---

## 11. 운영 팁

- **토큰은 60일**입니다. 만료되면 `/api/media` 조회와 DM 발송이 모두 실패합니다(`code 190`).
  갱신 방법 (만료 전, 보통 만료 24시간 이후부터 가능 — 갱신하면 다시 60일):

  ```
  https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=<IG_ACCESS_TOKEN>
  ```

  돌려받은 `access_token` 을 Vercel 의 `IG_ACCESS_TOKEN` 에 교체하고 Redeploy 합니다.
- **무료로 충분합니다**: 댓글 1건당 함수 호출 1회 + Graph API 1회 정도라 Vercel Hobby 한도에 여유가 큽니다.
- **로그**: Vercel → Logs 에서 `dm_sent`, `dm_failed`, `webhook_processed`, `signature_rejected` 로 검색하세요.
- **개인정보**: 댓글 단 사람에게 안내 DM 을 1회 보낼 뿐, 별도 DB 에 저장하지 않습니다.
  중복 방지를 위해 `comment_id` 를 서버 메모리에 **10분간**만 보관합니다(서버리스 인스턴스가 사라지면 함께 사라짐).
- **보안**: 이 저장소는 private 으로 두고, 토큰·시크릿은 절대 코드에 적지 마세요(모두 Vercel 환경변수).
  `ADMIN_SECRET` 은 20자 이상으로 만드세요.

---

## 12. 문제 해결

| 증상 (로그/응답) | 원인 | 해결 |
| --- | --- | --- |
| Webhook 검증 403 `VERIFY_TOKEN_MISMATCH` | Meta 에 넣은 값과 `META_VERIFY_TOKEN` 불일치 | 값을 맞추고 Redeploy |
| 401 `invalid_signature` / `missing_header` | `META_APP_SECRET` 불일치 | App settings → Basic 의 App secret 재확인 |
| `no_matching_rule` | `MEDIA_ID_1/2` 가 실제 게시물 ID 와 다름 | `/api/media?token=…` 로 다시 확인 |
| `keyword_mismatch` | `TRIGGER_KEYWORDS_x` 에 없는 단어만 달림 | 키워드 수정 또는 비우기 |
| `duplicate` | Meta 가 같은 이벤트를 재전송 | 정상 동작 (무시) |
| `dm_failed` `code 100` / `subcode 33` | comment_id 무효, 또는 그 댓글에 이미 답장함 | 댓글 1건당 DM 은 **1회**만 가능. 새 댓글로 테스트 |
| `dm_failed` `code 10` / `200` | 권한 부족 | `instagram_business_manage_messages` 포함해 토큰 재발급 |
| `dm_failed` `code 100` "Object with ID 'me' does not exist … does not support this operation" | `graph.facebook.com` 에서 `POST /me/messages` 가 풀리지 않음 (권한 문제 아님) | 코드가 자동으로 `POST /{IG_USER_ID}/messages` 로 재시도합니다. 계속 실패하면 `IG_USER_ID` 값 확인 |
| `dm_failed` `code 190` | 토큰 만료 | 11장 갱신 절차 |
| `dm_failed` "outside of allowed window" | 댓글 작성 후 **7일** 경과 | 최근 댓글로 테스트 |
| `code 4` / `613` (rate limit) | 짧은 시간에 호출 과다 | 잠시 후 재시도. 대량 이벤트는 자동 재전송을 기다리면 됨 |
| 버튼을 눌러도 반응이 없고 `messaging` 로그도 없음 | Webhook 에서 `messages` 미구독 | 7단계에서 `messages`(및 `messaging_postbacks`) 체크 |
| `follow_check_retry_sent` (`reason: not_following`) | 그 계정이 아직 @gbbbhouse 를 팔로우하지 않음 | 정상 동작. 팔로우 후 버튼을 다시 누르면 됨 |
| `follow_check_unavailable` | `is_user_follow_business` 미지원(400) 또는 권한 부족(403) | 기본은 본문 DM 으로 대체(fail-open). 팔로우한 사람에게만 보내려면 `STRICT_FOLLOW_CHECK=true` |
| `follow_dm_failed` `code 551` / "user unavailable" | 24시간 메시지 창 밖이거나 상대가 DM 을 받지 않음 | 버튼을 누른 직후에는 가능. 상대 DM 설정 확인 |
| `/api/media` 401 | `token` 값 오타 | `ADMIN_SECRET` 값 그대로 넣기 |
| `/api/media` 502 `GRAPH_API_ERROR` | 토큰/권한 문제 | 응답의 `detail.code` 확인 |
| DM 이 안 오고 로그도 없음 | Webhook 미등록 / `comments` 미구독 / 개발 모드 | 7단계 재확인, Tester 계정 사용 |

---

## 13. 파일 구조

```
api/
  webhook.js     Meta Webhook 수신 (GET 검증 · POST 댓글/messaging 처리 · 서명 검증)
  media.js       GET /api/media — 내 게시물 목록으로 MEDIA_ID 확인 (ADMIN_SECRET 보호)
  backfill.js    GET·POST /api/backfill — 기존 댓글에 1회씩 DM 백필 (dryRun·media·maxSend·probe)
  health.js      GET /api/health — 배포·환경변수 점검표 + 구독 필드 안내
config/
  messages.js    게시글별 DM 문구·규칙·팔로우 버튼 문구 (여기만 고치면 문구가 바뀝니다)
lib/
  handle-comment.js   댓글 1건 처리 (자기 댓글 무시 → 규칙 매칭 → 키워드 → 중복 → 버튼/본문 DM)
  handle-messaging.js 버튼 클릭 1건 처리 (FOLLOW_CHECK → 팔로우 여부 → 본문 DM / 재안내 / fallback)
  instagram.js   Instagram Graph API 호출 (Private Reply · DM · 팔로우 확인 · 대댓글 · 게시물 목록)
  signature.js   x-hub-signature-256 HMAC-SHA256 검증
  dedupe.js      같은 댓글·같은 클릭 중복 처리 방지 (10분)
  logger.js      Vercel 로그용 JSON 로거 (ID 마스킹)
scripts/
  messages.mjs   DM 문구 미리보기 (npm run messages)
test/
  webhook.test.js     서명·검증·규칙 매칭·키워드·중복·오류 처리
  follow-gate.test.js FOLLOW_GATE 1차 버튼 · 팔로우 O/X · API 미지원 fallback
  smoke.test.js       실제 HTTP 서버로 댓글→버튼→본문 DM 전체 흐름
  media.test.js    /api/media 인증과 응답
  backfill.test.js /api/backfill 인증·dryRun·건별 실패 격리·media/maxSend·endpoint 재시도
  config.test.js   DM 문구 정확성·길이 검사
  health.test.js   점검표·비밀값 비노출·Vercel export 규칙
vercel.json      루트(/)를 /api/health 로 연결
.env.example     환경변수 예시 (실제 값은 Vercel 에)
```

## 14. 로컬 테스트

Node.js 18 이상이면 바로 돌아갑니다. (외부 패키지 설치 불필요)

```bash
npm run check      # 모든 .js 문법 검사
npm test           # 86개 테스트 (단위 + HTTP 스모크)
npm run messages   # DM 문구 미리보기
```

## 15. 공식 문서

- Instagram Platform — Webhooks: <https://developers.facebook.com/docs/instagram-platform/webhooks>
- Private Replies (댓글에 DM 보내기): <https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging#private-replies>
- Instagram Messaging — 버튼 템플릿·postback: <https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging>
- Instagram API with Instagram Login: <https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login>
- Vercel Functions (Node.js): <https://vercel.com/docs/functions/runtimes/node-js>
