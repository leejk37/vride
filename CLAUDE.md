# vride 작업 지침

청평초 실내 가상라이딩 웹앱. 고프로11로 찍은 우리 지역(마을) 실사 영상을 스마트 트레이너와 연동해 학생이 달리게 하는 것이 최종 목표.

## 장비
- 스마트 트레이너: 엘리트 수이토-T 4대(FTMS 지원 확인), 싱크라이더(Thinkrider) 2대(FTMS 지원 미확인)
- 트레이너는 블루투스 연결을 한 번에 하나만 받음 → 시험 전 Zwift 연결 끊기
- 촬영: GPS 탑재 고프로11 + 차량용 거치대
- 동시 주행 목표 인원: 약 6명 (트레이너 1대 = 기기 1대)

## 기술 결정
- 순수 HTML·CSS·JS 웹앱, GitHub Pages(`main` / root)로 배포 → https://leejk37.github.io/vride/
- 트레이너: Web Bluetooth로 FTMS(0x1826) 우선, 없으면 Cycling Power(0x1818)
- 심박: Heart Rate(0x180D) 기기를 따로 연결, 트레이너가 FTMS로 중계하면 그 값도 사용
- 지원 환경: 윈도우 PC·안드로이드의 크롬/엣지. 아이패드·사파리는 Web Bluetooth 미지원
- 유료 플랫폼(ROUVY 등)은 구독하지 않고 기본 기능을 직접 구현하기로 함

## 작업 규칙
- 영상 파일은 저장소에 넣지 않는다 (GitHub 파일당 100MB, Pages 1GB 제한). 기기에 저장해 두고 앱에서 열기.
- CSS·JS를 고치면 `index.html`의 `?v=` 숫자를 올린다 (브라우저 캐시 때문).
- 블루투스는 HTTPS에서만 동작한다.
- Claude는 코드 push만 가능하고 저장소 설정(Pages 등)은 바꿀 수 없다 → 설정 변경은 사용자에게 요청.
- 실제 트레이너 시험은 사용자가 한다. 화면·SYSTEM LOG 캡처를 받아 고친다.
- 화면 문구는 한국어, 초등학생이 읽기 쉽게.

## 문서
- 진행 상황: `docs/roadmap.md`
- 조사 자료(플랫폼·요금·FTMS·장비): `docs/research.md`
- 촬영 가이드: `docs/filming.md`
