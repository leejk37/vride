/**
 * 가상라이딩 서버 (구글 앱스스크립트)
 * - 「가상라이딩 데이터」 시트에서 [확장 프로그램] > [Apps Script]로 열어 이 파일 내용을 그대로 붙여 넣습니다.
 * - 화면은 GitHub Pages(leejk37/vride)에 두고, 이 스크립트와는 doPost로만 주고받습니다.
 * - 이 파일은 vride 저장소의 gas/Code.gs에서 관리합니다. 고치면 저장소에도 같이 반영하세요.
 */

// ▼ Google Cloud에서 만든 OAuth 클라이언트 ID (vride의 config.js CLIENT_ID와 같은 값)
const CLIENT_ID = '371854448038-fk0i4cgmh711dt5373c6d914d76dq6sb.apps.googleusercontent.com';

// ▼ 관리자(선생님) 계정: 관리 화면(admin.html)에서만 로그인됩니다. 기기 계정이 아니므로 라이딩 기록은 저장하지 않습니다.
const ADMIN_EMAILS = ['leejk37@cpe.es.kr'];

const SHEET = {
  STUDENT: '학생정보',
  DEVICE: '기기설정',
  COURSE: '코스',
  RIDE: '라이딩기록',
  QUIZ: '마을퀴즈',
  QUIZ_LOG: '퀴즈기록',
  CONFIG: '설정'
};

/* ───────── 요청 받기 ───────── */

function doPost(e) {
  let res;
  try {
    const req = JSON.parse(e.postData.contents);
    const config = readConfig_();
    const user = verifyToken_(req.idToken, config);   // 로그인 확인 (실패하면 오류)
    user.admin = req.admin === true;                     // 관리 화면에서 보낸 요청인지

    switch (req.action) {
      case 'init':          res = actionInit_(user, config); break;
      case 'selectStudent': res = actionSelectStudent_(user, req.email); break;
      case 'saveRide':      res = actionSaveRide_(user, req.ride); break;
      case 'courseGps':     res = actionCourseGps_(user, req.courseId); break;
      default: throw new Error('알 수 없는 요청입니다: ' + req.action);
    }
    res.ok = true;
  } catch (err) {
    res = { ok: false, error: String(err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(res))
    .setMimeType(ContentService.MimeType.JSON);
}

// 주소를 브라우저에서 열었을 때 작동 여부만 알려 줍니다.
function doGet() {
  return ContentService.createTextOutput('가상라이딩 서버가 작동 중입니다.');
}

/* ───────── 로그인 확인 ───────── */

function verifyToken_(idToken, config) {
  if (!idToken) throw new Error('로그인이 필요합니다.');
  const r = UrlFetchApp.fetch(
    'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
    { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('TOKEN_EXPIRED');
  const t = JSON.parse(r.getContentText());
  if (t.aud !== CLIENT_ID) throw new Error('허용되지 않은 앱입니다.');
  if (t.email_verified !== 'true' && t.email_verified !== true) throw new Error('확인되지 않은 계정입니다.');
  if (t.hd !== config['허용도메인']) throw new Error(config['허용도메인'] + ' 계정으로 로그인해 주세요.');
  return { email: String(t.email).toLowerCase() };
}

/* ───────── 동작 ───────── */

// 루트를 고르면: 코스 시트 「GPS파일」 칸에 적힌 탭(예: GPS_C01)의 GPS 점을 「초,위도,경도,속도km/h,고도」 줄 글자로 보냅니다.
// (드라이브 권한을 새로 받지 않도록 GPS는 이 시트 안의 탭에 둡니다)
function actionCourseGps_(user, courseId) {
  if (!accountOf_(user)) throw new Error(notRegistered_(user));
  const c = readTable_(SHEET.COURSE).find(r => String(r['코스ID']) === String(courseId));
  if (!c) throw new Error('코스를 찾지 못했습니다: ' + courseId);
  const name = String(c['GPS파일'] || '').trim();
  const sh = name && SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('GPS 탭을 찾지 못했습니다: ' + (name || '(GPS파일 칸 비어 있음)'));
  const text = sh.getDataRange().getValues()
    .filter(r => typeof r[0] === 'number' && typeof r[1] === 'number')
    .map(r => r.slice(0, 5).join(','))
    .join('\n');
  return { text: text };
}

// 기기 계정 로그인 직후: 기기 정보, 학생 명단(키·몸무게 제외), 코스, 계산 설정을 보냅니다.
function actionInit_(user, config) {
  const device = accountOf_(user);
  if (!device) throw new Error(notRegistered_(user));

  const students = readTable_(SHEET.STUDENT)
    .filter(s => s['사용(Y/N)'] === 'Y' && s['이메일'])
    .map(s => ({
      email: String(s['이메일']).toLowerCase(),
      grade: s['학년'], cls: s['반'], num: s['번호'], name: s['이름']
    }))
    .sort((a, b) => a.grade - b.grade || a.cls - b.cls || a.num - b.num);

  const courses = readTable_(SHEET.COURSE)
    .filter(c => (c['사용(Y/N)'] === 'Y' || c['사용(Y/N)'] === 'T') && c['코스ID'])   // T = 시험 중: 선생님 관리 화면에만 보임
    .map(c => ({
      id: c['코스ID'], name: c['코스명'], distance: Number(c['거리(m)']) || 0,
      videoUrl: c['영상URL'] || '', gradeUrl: c['경사자료URL'] || '',
      world: String(c['맵'] || '').trim() || '기타',           // 맵(지역) 이름 — 같은 맵의 루트끼리 묶어 보여 줌
      videoFile: String(c['영상파일'] || '').trim(),           // 각 PC 영상 폴더 안의 파일 이름
      hasGps: !!String(c['GPS파일'] || '').trim(),              // GPS 탭 이름 (자료는 루트를 고를 때 따로 보냄)
      testing: c['사용(Y/N)'] === 'T'
    }));

  return {
    device: device,
    students: students,
    courses: courses,
    quizzes: readQuizzes_(),
    physics: {
      bikeKg: Number(config['자전거무게(kg)']) || 10,
      crr: Number(config['구름저항계수']) || 0.005,
      rho: Number(config['공기밀도(kg/m³)']) || 1.2,
      baseHeight: Number(config['기준키(cm)']) || 150,
      baseCdA: Number(config['기준공기저항면적(m²)']) || 0.3,
      inertia: Number(config['반응관성(0~1)']) || 0,                 // 비어 있으면 앱 기본값 0.35 (작을수록 파워를 바꾸면 속도가 빨리 따라옴)
      coastBrake: config['멈춤감속(m/s²)'] === undefined || config['멈춤감속(m/s²)'] === '' ? -1 : Number(config['멈춤감속(m/s²)'])   // 비어 있으면 앱 기본값 1.0
    }
  };
}

// 학생을 고른 순간, 그 학생 한 명의 키·몸무게만 보냅니다.
function actionSelectStudent_(user, email) {
  if (!accountOf_(user)) throw new Error(notRegistered_(user));
  const s = readTable_(SHEET.STUDENT)
    .find(r => String(r['이메일']).toLowerCase() === String(email).toLowerCase() && r['사용(Y/N)'] === 'Y');
  if (!s) throw new Error('학생 정보를 찾을 수 없습니다.');
  const h = Number(s['키(cm)']), w = Number(s['몸무게(kg)']);
  if (!h || !w) throw new Error('학생정보 시트에 키나 몸무게가 비어 있습니다. 선생님께 알려 주세요.');
  return { height: h, weight: w };
}

// 라이딩 기록 저장 (보정 파워와 평균속도는 시트의 수식이 계산합니다)
function actionSaveRide_(user, ride) {
  const device = findDevice_(user.email);
  if (!device) {
    if (accountOf_(user)) return { skipped: true };   // 관리자 계정의 시험 주행은 저장하지 않음
    throw new Error('등록되지 않은 기기 계정입니다.');
  }
  const s = readTable_(SHEET.STUDENT)
    .find(r => String(r['이메일']).toLowerCase() === String(ride.email).toLowerCase());
  if (!s) throw new Error('학생 정보를 찾을 수 없습니다.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);   // 10대가 동시에 저장해도 행이 겹치지 않게 합니다.
  try {
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET.RIDE);
    // 같은 기록이 두 번 저장되지 않게 기록ID를 확인합니다 (재전송 대비).
    const last = sh.getLastRow();
    if (last > 1) {
      const ids = sh.getRange(2, 1, last - 1, 1).getValues().flat();
      if (ids.indexOf(ride.rideId) !== -1) return { duplicated: true };
    }
    const row = last + 1;
    // A~O열
    sh.getRange(row, 1, 1, 15).setValues([[
      ride.rideId, new Date(ride.startedAt), user.email, device.no, s['이메일'],
      s['학년'], s['반'], s['번호'], s['이름'], ride.courseId,
      ride.finished ? 'Y' : 'N', Math.round(ride.seconds), Math.round(ride.distance),
      round1_(ride.avgRawPower), device.factor
    ]]);
    // Q~R열, T열 (P열과 S열은 머리글의 수식이 자동으로 채웁니다)
    sh.getRange(row, 17, 1, 2).setValues([[round2_(ride.wkg), Math.round(ride.avgCadence || 0)]]);
    sh.getRange(row, 20).setValue(Math.round(ride.avgHr || 0) || '');
    // U~V열: 마을 퀴즈 점수와 정답 수
    const quiz = ride.quiz || { score: 0, correct: 0, answers: [] };
    sh.getRange(row, 21, 1, 2).setValues([[quiz.score || 0, quiz.correct || 0]]);
    // 퀴즈기록 탭: 문제마다 한 줄 (정답률 분석용)
    if (quiz.answers && quiz.answers.length) {
      const qs = SpreadsheetApp.getActive().getSheetByName(SHEET.QUIZ_LOG);
      const now = new Date();
      const rows = quiz.answers.map(a => [now, ride.rideId, device.no, s['이메일'], s['이름'],
        a.id, a.choice || '', a.ok ? 'Y' : 'N', a.points || 0]);
      qs.getRange(qs.getLastRow() + 1, 1, rows.length, 9).setValues(rows);
    }
  } finally {
    lock.releaseLock();
  }
  return { saved: true };
}

/* ───────── 마을 퀴즈 ───────── */

// 사용(Y)인 퀴즈를 읽음. 위도·경도가 비어 있으면 주소로 찾아서(구글 지도 지오코더) 시트에 채워 둠
function readQuizzes_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET.QUIZ);
  if (!sh) return [];
  const values = sh.getDataRange().getValues();
  const head = values[0];
  const col = (name) => head.indexOf(name);
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (r[col('사용(Y/N)')] !== 'Y' || !r[col('퀴즈ID')]) continue;
    let lat = Number(r[col('위도')]), lng = Number(r[col('경도')]);
    if ((!lat || !lng) && r[col('주소')]) {
      const found = geocode_(String(r[col('주소')]));
      if (found) {
        lat = found.lat; lng = found.lng;
        sh.getRange(i + 1, col('위도') + 1, 1, 2).setValues([[lat, lng]]);
      }
    }
    if (!lat || !lng) continue;
    out.push({
      id: String(r[col('퀴즈ID')]), place: r[col('장소이름')], lat: lat, lng: lng,
      radius: Number(r[col('반경(m)')]) || 150,
      question: r[col('질문')],
      choices: [r[col('보기1')], r[col('보기2')], r[col('보기3')], r[col('보기4')]].map(String).filter(c => c),
      answer: Number(r[col('정답(1~4)')]) || 1,
      explain: r[col('설명')] || '',
      points: Number(r[col('점수')]) || 10
    });
  }
  return out;
}

function geocode_(address) {
  try {
    const res = Maps.newGeocoder().setRegion('kr').setLanguage('ko').geocode(address);
    if (res.status !== 'OK' || !res.results.length) return null;
    const loc = res.results[0].geometry.location;
    return { lat: loc.lat, lng: loc.lng };
  } catch (e) {
    return null;
  }
}

/* ───────── 시트 읽기 ───────── */

function readTable_(name) {
  const values = SpreadsheetApp.getActive().getSheetByName(name).getDataRange().getValues();
  const head = values.shift();
  return values.map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

function readConfig_() {
  const values = SpreadsheetApp.getActive().getSheetByName(SHEET.CONFIG).getDataRange().getValues();
  const conf = {};
  values.slice(1).forEach(r => { if (r[0]) conf[r[0]] = r[1]; });
  return conf;
}

function findDevice_(email) {
  const d = readTable_(SHEET.DEVICE)
    .find(r => String(r['기기계정']).toLowerCase() === email);
  if (!d) return null;
  return {
    account: email,
    no: d['기기번호'],
    type: d['구분'],
    model: d['모델'],
    factor: Number(d['파워보정계수']) || 1,
    gradeControl: d['경사저항조절(Y/N)'] === 'Y'
  };
}

// 기기 계정이면 그 기기 정보, 관리 화면에서 관리자 계정으로 들어왔으면 관리자용 정보, 둘 다 아니면 null
function accountOf_(user) {
  const d = findDevice_(user.email);
  if (d) return d;
  if (user.admin && ADMIN_EMAILS.indexOf(user.email) !== -1) {
    return { account: user.email, no: '관리', type: '관리자', model: '', factor: 1, gradeControl: true, admin: true };
  }
  return null;
}
function notRegistered_(user) {
  return user.admin
    ? '기기 계정이나 관리자 계정이 아닙니다: ' + user.email
    : '기기설정 시트에 등록되지 않은 계정입니다: ' + user.email;
}

function round1_(n) { return Math.round((Number(n) || 0) * 10) / 10; }
function round2_(n) { return Math.round((Number(n) || 0) * 100) / 100; }

/* ───────── 배포 전 시험 ───────── */
// 편집기에서 이 함수를 선택해 [실행]하면 시트 읽기가 잘 되는지 로그로 확인할 수 있습니다.
function 시험_시트읽기() {
  const config = readConfig_();
  Logger.log('설정: ' + JSON.stringify(config));
  Logger.log('기기 수: ' + readTable_(SHEET.DEVICE).length);
  Logger.log('학생 수: ' + readTable_(SHEET.STUDENT).length);
  Logger.log('코스: ' + JSON.stringify(readTable_(SHEET.COURSE)));
  Logger.log('마을 퀴즈(위도·경도가 비어 있으면 주소로 채움): ' + JSON.stringify(readQuizzes_()));
}
