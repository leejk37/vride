# 가상라이딩 조사 자료

조사일: 2026-11-29 ~ 11-30. 가격·환율·제품 정보는 바뀔 수 있음.

## 1. 모델로 삼을 플랫폼

| 플랫폼 | 특징 |
|---|---|
| **ROUVY** | Route Creator로 직접 찍은 영상을 코스로 제작. 고프로 Hero 13·11 권장(GPS 필요). FulGaz 인수 |
| **Kinomap** | 영상 + GPS 기록(GPX·FIT, 시간 정보 필수)을 올려 지형지물 기준으로 맞춤 |
| **QZ (qdomyos-zwift)** | 무료·GPL 오픈소스, 안드로이드·윈도우. 표준이 아닌 헬스자전거 데이터를 가상 FTMS로 바꿔 줌. GPX 경사에 맞춰 저항 조절 |
| **Auuki** | 오픈소스 웹앱. 브라우저에서 FTMS·FE-C 트레이너 연결. 크롬·엣지·안드로이드 크롬만 (iOS 불가). 코드 참고용 |

- [ROUVY 촬영 가이드](https://rouvy.com/blog/how-to-record-a-rouvy-route) · [Kinomap 영상 등록](https://support.kinomap.com/hc/en-us/articles/360015042012-How-to-record-a-geolocated-video) · [QZ 소개](https://the5krunner.com/2026/05/07/qz-qdomyos-zwift-app/) · [Auuki](https://github.com/dvmarinoff/Flux)

### ROUVY Route Creator로 시험하기
- 만든 코스는 **기본 비공개**(본인만 보임). "Make public"을 누르면 즉시 전체 공개
- 제출 전 "Try in ride"로 미리 주행 가능. 썸네일은 제출 후 변경 불가
- 구독(활성·일시정지·체험) 계정만 사용 가능
- 확인 못 한 것: 비공개 코스를 그룹 구성원과 공유 가능 여부, 학교(기관) 사용 허용 여부, 처리 시간, PC 사양
- [발행 설정](https://support.rouvy.com/hc/en-us/articles/46464621632913-Summary-screen-and-publishing-your-route) · [설치](https://support.rouvy.com/hc/en-us/articles/45996884766609-Set-up-ROUVY-Route-Creator-RRC)

## 2. ROUVY 요금 vs 직접 제작

| 요금제 | 인원 | 월 | 연 | 원화(연, 1달러≈1,322원) |
|---|---|---|---|---|
| Single | 1 | $19.99 | $179.99 | 약 24만 원 |
| Duo | 2 | $29.99 | $249.99 | 약 33만 원 |
| Group | 최대 5 | $59.99 | $499.99 | 약 66만 원 (€499.99면 약 74만 원) |

- 7일 무료 체험, 최대 180일 일시정지, 체험 후 무료 버전은 월 20km
- Group은 초대 링크로 구성원 추가, 가족·친구·동호회·팀 대상 상품
- 학교 6대 → Group + Single 약 90만 원/년
- **결론: 기본 기능 직접 제작** (GitHub Pages·Firebase 무료 구간으로 추가 비용 거의 0원). ROUVY는 필요하면 7일 체험으로 촬영 방식 검증용
- [ROUVY 요금](https://rouvy.com:443/pricing) · [구독 FAQ](https://support.rouvy.com/hc/en-us/articles/12967187882385-Subscription-FAQ) · [환율(Wise)](https://wise.com/kr/currency-converter/usd-to-krw-rate)

## 3. FTMS와 블루투스

- **FTMS**(Fitness Machine Service): 블루투스 표준 단체가 정한 운동기구 공통 규약. 서비스 번호 0x1826
  - 기기 → 앱: 속도, 케이던스, 파워, 저항 (Indoor Bike Data 0x2AD2)
  - 앱 → 기기: 저항 설정, 목표 파워(ERG), 경사 시뮬레이션 (Control Point 0x2AD9, 먼저 "제어권 요청" 명령 0)
  - [FTMS 규격](https://files.bluetooth.com/download/ftms_v1-0-1)
- **블루투스 ≠ FTMS**: 블루투스는 통로, FTMS는 그 위의 언어

| 경우 | 우리 앱에서 |
|---|---|
| 블루투스 + FTMS | 데이터 읽기 + 저항 제어 |
| 블루투스 + 다른 표준(Cycling Power 0x1818, CSC 0x1816) | 데이터만, 저항 제어 불가할 수 있음 |
| 블루투스 + 회사 고유 방식 | 직접 불가 → QZ 같은 중계 필요 |

### nRF Connect로 확인하기
노르딕 세미컨덕터의 무료 블루투스 진단 앱(안드로이드·아이폰). [소개](https://www.nordicsemi.com/Software-and-Tools/Development-Tools/nRF-Connect-for-mobile)
1. Zwift 등 다른 앱 연결 끊기 → 트레이너 전원 켜고 페달 돌리기
2. SCAN → 트레이너 CONNECT
3. 서비스 목록: **Fitness Machine (0x1826)** 있으면 FTMS, Cycling Power(0x1818)만 있으면 파워만

(vride 1단계 앱의 "PROTOCOL" 칸과 SYSTEM LOG로도 같은 확인 가능)

## 4. 학교 트레이너

### 엘리트 수이토-T (4대)
- 수이토에서 카세트만 뺀 모델. 연결 기능 동일
- Bluetooth FTMS, Bluetooth 파워, ANT+ FE-C 지원. **블루투스 동시 연결 1개**
- 최대 1,900W, 최대 경사 15%, 정확도 약 ±2.5%
- 펌웨어: **Upgrado** 앱 / 캘리브레이션: **My E-Training** 앱 (펌웨어 → 캘리브레이션 순)
- 엘리트 앱에서 한 캘리브레이션은 트레이너에 저장됨 (Zwift 포럼 사용자 의견)
- [DC Rainmaker 리뷰](https://dcrainmaker.com/2019/12/elite-suito-trainer-review.html) · [Suito-T 리뷰](https://thetriathlete.co.uk/?p=3110) · [앱 목록](https://zwiftinsider.com/apps-for-calibrating-and-updating-firmware/) · [포럼](https://forums.zwift.com/t/spin-down-calibration-doesnt-work-with-elite-suito/173359)

### 싱크라이더 = Thinkrider (2대)
- 펌웨어·캘리브레이션 모두 **ThinkRider Tools** 앱
- 펌웨어: 휴대폰을 1m 이내에, 끝날 때까지 화면 유지·전원 유지
- 캘리브레이션(소선): 30시간 또는 30일마다 권장, 2~3분 예열 후. 매뉴얼상 공장 보정 출고, 5,000km 이상 또는 벨트 미끄러짐 시
- X7 매뉴얼은 블루투스·ANT+ FE-C만 밝히고 **FTMS 언급 없음** → 최신 펌웨어 후 실기 확인 필요. 정확한 모델명 미확인
- [X7 매뉴얼](https://manuals.online/thinkrider/fitness-equipment/x7/user-manual/soqi) · [X5 매뉴얼](https://manuals.plus/m/8a71fdc3730fc08565097e02e42add6dc9beed988e0a9c4f0c2a63c55c29ab77) · [ThinkRider Tools](https://apps.apple.com/vu/app/thinkrider-tools/id1483429669)

## 5. 개발 방식 비교

| 방법 | 내용 |
|---|---|
| A. 기존 플랫폼 업로드 | 코딩 없음. 6명 동시·학교 맞춤 불가, 공개 문제 |
| **B. 웹앱(PWA)** ← 선택 | HTML·JS + Web Bluetooth, GitHub Pages. 크롬·엣지 |
| C. 앱 포장 | B를 Capacitor(안드로이드)·Electron(윈도우)으로 감쌈 |
| D. 헬스자전거 | QZ가 FTMS로 중계, 미지원 기종은 케이던스 센서로 추정 |

## 6. 참고 도서·자료

- 『게임 프로그래밍 패턴』(로버트 나이스트롬, 한빛미디어) — 게임 루프 (서지 정보 구매 전 확인)
- 『멀티플레이어 게임 프로그래밍』(길벗, 2017) — 동시 주행 구조 [리디](https://ridibooks.com/books/754024462)
- 『Node.js 교과서』 개정3판(조현영, 길벗) — 웹소켓·Socket.IO
- *Getting Started with Bluetooth Low Energy* (O'Reilly) — BLE 기초 [O'Reilly](https://www.oreilly.com/library/view/getting-started-with/9781491900550)
- *Bicycling Science* 4판 (MIT Press) — 파워와 속도의 물리
- 블루투스·고프로 연동은 책보다 FTMS 규격, Auuki 코드, gpmf-parser가 실용적
