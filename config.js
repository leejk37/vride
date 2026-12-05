// vride 설정 — 학교 값으로 바꾸는 곳은 이 파일뿐입니다.
const CONFIG = {
  // 구글 앱스스크립트 웹앱 주소 (배포하면 받는 .../exec 주소)
  GAS_URL: 'https://script.google.com/macros/s/AKfycbzm1xzxnosu5B3BnzFk6v1woo82B81jRlZBBM67aSD2UbBCiggj3BQEOMh_gWPDcw3_/exec',
  // Google Cloud에서 만든 OAuth 클라이언트 ID (gas/Code.gs의 CLIENT_ID와 같은 값)
  CLIENT_ID: '371854448038-fk0i4cgmh711dt5373c6d914d76dq6sb.apps.googleusercontent.com',
  // 로그인을 허용할 학교 도메인
  DOMAIN: 'cpe.es.kr',
  // 트레이너에 보내는 경사 비율 (1 = 영상 경사 그대로, 학생에게 무거우면 0.5 등으로 줄임)
  GRADE_SCALE: 1.0,
};
