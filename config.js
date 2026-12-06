// vride 설정 — 학교 값으로 바꾸는 곳은 이 파일뿐입니다.
const CONFIG = {
  // 구글 앱스스크립트 웹앱 주소 (배포하면 받는 .../exec 주소)
  GAS_URL: 'https://script.google.com/macros/s/AKfycbzm1xzxnosu5B3BnzFk6v1woo82B81jRlZBBM67aSD2UbBCiggj3BQEOMh_gWPDcw3_/exec',
  // Google Cloud에서 만든 OAuth 클라이언트 ID (gas/Code.gs의 CLIENT_ID와 같은 값)
  CLIENT_ID: '371854448038-fk0i4cgmh711dt5373c6d914d76dq6sb.apps.googleusercontent.com',
  // 로그인을 허용할 학교 도메인
  DOMAIN: 'cpe.es.kr',
  // 미니맵 지도 바탕: 비워 두면 OpenStreetMap(키 필요 없음)을 어둡게 바꿔 씀.
  // CARTO 어두운 지도를 쓰려면 carto.com/basemaps/apikey 에서 무료 키를 받아 넣음
  CARTO_KEY: '',
  // 브이월드(국토교통부) 위성·일반 지도: vworld.kr에서 무료 인증키를 받아 넣으면 미니맵 선택에 나타남
  // (인증키 받을 때 서비스 URL에 https://leejk37.github.io 를 등록)
  VWORLD_KEY: '4BAEE7E3-7C9F-448D-81A6-80F36E8E0BE2',
  // 트레이너에 보내는 경사 비율 (1 = 영상 경사 그대로, 학생에게 무거우면 0.5 등으로 줄임)
  GRADE_SCALE: 1.0,
};
