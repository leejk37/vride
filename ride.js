// vride 라이딩: 기기 계정 로그인 → 학생 선택 → 트레이너 연결 → 영상 주행 → 구글 시트 저장
// 블루투스 연결은 ble.js, 서버는 gas/Code.gs (구글 앱스스크립트)

const TEST_MODE = new URLSearchParams(location.search).has('test');   // 주소 끝에 ?test → 처음부터 시뮬레이션 모드
const $ = (id) => document.getElementById(id);

const S = {
  token: null, tokenExp: 0, tokenWaiters: [],
  device: null, students: [], courses: [], physics: null,
  student: null, body: null, course: null, profile: [], videoUrl: null, localVideo: null,
  ride: null, timer: null, wake: null,
  sim: false, simPower: 120,          // 시뮬레이션 모드: 트레이너 대신 화면에서 파워를 정함
};

function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('on'));
  $(id).classList.add('on');
}

// --- SYSTEM LOG (1단계 화면과 같은 방식) ---
function log(msg, isError = false) {
  const li = document.createElement('li');
  li.textContent = `[${new Date().toLocaleTimeString('ko-KR', { hour12: false })}] ${msg}`;
  if (isError) li.className = 'err';
  $('log').prepend(li);
  while ($('log').children.length > 200) $('log').lastChild.remove();
}
$('clearLog').onclick = () => { $('log').innerHTML = ''; };
BLE.onLog(log);

// ═════════ 로그인 (Google Identity Services) ═════════

window.addEventListener('load', () => {
  const problems = [];
  if (!window.isSecureContext) problems.push('이 주소는 HTTPS가 아닙니다. 블루투스는 https:// 주소에서만 동작합니다.');
  if (!navigator.bluetooth) problems.push('이 브라우저는 블루투스 연결을 지원하지 않습니다. 윈도우 PC나 안드로이드의 <b>크롬</b> 또는 <b>엣지</b>로 열어 주세요. 트레이너 없이 해 보려면 로그인한 뒤 <b>시뮬레이션</b>을 누르세요.');
  if (problems.length) { $('support').innerHTML = problems.join('<br>'); $('support').hidden = false; }
  if (TEST_MODE) setSim(true);

  google.accounts.id.initialize({
    client_id: CONFIG.CLIENT_ID, callback: onCredential, auto_select: true, hd: CONFIG.DOMAIN,
  });
  google.accounts.id.renderButton($('gsiButton'), { size: 'large', theme: 'filled_black', text: 'signin_with', locale: 'ko' });
  google.accounts.id.prompt();
});

function onCredential(resp) {
  const payload = JSON.parse(atob(resp.credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  S.token = resp.credential;
  S.tokenExp = payload.exp * 1000;
  S.tokenWaiters.splice(0).forEach((fn) => fn(S.token));
  if (!S.device) init();
}

// 로그인 토큰은 1시간이면 끝나므로, 10분 미만 남으면 조용히 새로 받음
function freshToken() {
  if (S.token && S.tokenExp - Date.now() > 10 * 60 * 1000) return Promise.resolve(S.token);
  return new Promise((resolve, reject) => {
    S.tokenWaiters.push(resolve);
    google.accounts.id.prompt();
    setTimeout(() => reject(new Error('다시 로그인해 주세요.')), 20000);
  });
}

async function api(action, data = {}, retried = false) {
  const idToken = await freshToken();
  const r = await fetch(CONFIG.GAS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // CORS 사전 요청 없이 보냄
    body: JSON.stringify({ action, idToken, ...data }),
  });
  const res = await r.json();
  if (!res.ok) {
    if (res.error === 'TOKEN_EXPIRED' && !retried) { S.tokenExp = 0; return api(action, data, true); }
    throw new Error(res.error);
  }
  return res;
}

async function init() {
  $('loginMsg').textContent = '기기 정보를 불러오는 중…';
  try {
    const res = await api('init');
    Object.assign(S, { device: res.device, students: res.students, courses: res.courses, physics: res.physics });
    $('deviceInfo').textContent =
      `${S.device.no}번 ${S.device.type}${S.device.model ? ' · ' + S.device.model : ''} · 파워 보정 ×${S.device.factor}`;
    log(`기기 계정 로그인: ${S.device.account} (${S.device.no}번)`);
    fillCourses(); fillGrades();
    show('scrSetup');
    retryPending();
  } catch (e) {
    $('loginMsg').innerHTML = `<span class="bad">${e.message}</span>`;
  }
}

// ═════════ 트레이너 ═════════

$('btnTrainer').onclick = async () => {
  setStatus('busy', '트레이너 선택 중…');
  await BLE.connectTrainer(S.device && S.device.gradeControl);
  checkReady();
};
$('btnHr').onclick = () => BLE.connectHr();

BLE.onChange(() => {
  const st = BLE.state;
  if (BLE.trainerOn()) {
    setStatus('ok', '트레이너 연결됨');
    $('trainerInfo').textContent = `${st.trainer.name || '트레이너'} · ${st.protocol}${st.control ? ' · 경사 조절' : ''}`;
  } else {
    setStatus(st.trainer ? 'error' : 'idle', st.trainer ? '연결 끊김' : '트레이너 연결 안 됨');
    $('trainerInfo').textContent = '';
  }
  $('btnHr').classList.toggle('on', BLE.hrDeviceOn());
  $('btnHr').textContent = BLE.hrDeviceOn() ? '심박계 끊기' : '심박계 연결';
  checkReady();
});

function setStatus(state, text) { $('status').dataset.state = state; $('statusText').textContent = text; }

// ═════════ 시뮬레이션 모드 (트레이너 없이) ═════════

$('btnSim').onclick = () => setSim(!S.sim);
function setSim(on) {
  S.sim = on;
  $('simPanel').hidden = !on;
  $('btnSim').classList.toggle('on', on);
  $('btnSim').textContent = on ? '시뮬레이션 끄기' : '트레이너 없이 시뮬레이션';
  log(on ? '시뮬레이션 모드 켬: 트레이너 대신 화면의 파워로 달립니다.' : '시뮬레이션 모드 끔');
  checkReady();
}
function setSimPower(w) {
  S.simPower = Math.max(0, Math.min(400, Math.round(w / 5) * 5));
  for (const id of ['simPower', 'simPowerRide']) $(id).value = S.simPower;
  for (const id of ['simPowerVal', 'simPowerRideVal']) $(id).textContent = S.simPower + ' W';
}
$('simPower').oninput = () => setSimPower(Number($('simPower').value));
$('simPowerRide').oninput = () => setSimPower(Number($('simPowerRide').value));
$('simDown').onclick = () => setSimPower(S.simPower - 20);
$('simUp').onclick = () => setSimPower(S.simPower + 20);
document.addEventListener('keydown', (e) => {
  if (!S.sim || !$('scrRide').classList.contains('on')) return;
  if (e.key === 'ArrowUp') { setSimPower(S.simPower + 10); e.preventDefault(); }
  if (e.key === 'ArrowDown') { setSimPower(S.simPower - 10); e.preventDefault(); }
});

// ═════════ 학생 선택 ═════════

function opt(sel, items, placeholder) {
  sel.innerHTML = `<option value="">${placeholder}</option>` +
    items.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
}
function fillGrades() {
  opt($('selGrade'), [...new Set(S.students.map((s) => s.grade))].map((g) => [g, g + '학년']), '학년');
  opt($('selClass'), [], '반');
  opt($('selStudent'), [], '번호 · 이름');
}
$('selGrade').onchange = () => {
  const g = $('selGrade').value;
  opt($('selClass'), [...new Set(S.students.filter((s) => s.grade == g).map((s) => s.cls))].map((c) => [c, c + '반']), '반');
  opt($('selStudent'), [], '번호 · 이름');
  clearStudent();
};
$('selClass').onchange = () => {
  const g = $('selGrade').value, c = $('selClass').value;
  opt($('selStudent'), S.students.filter((s) => s.grade == g && s.cls == c).map((s) => [s.email, `${s.num}번 ${s.name}`]), '번호 · 이름');
  clearStudent();
};
$('selStudent').onchange = async () => {
  clearStudent();
  const email = $('selStudent').value;
  if (!email) return;
  $('studentMsg').textContent = '확인 중…';
  try {
    S.body = await api('selectStudent', { email });   // 키·몸무게는 화면에 보여 주지 않고 계산에만 씀
    S.student = S.students.find((s) => s.email === email);
    $('studentMsg').innerHTML = `<span class="ok">${S.student.name}, 준비됐어요!</span>`;
  } catch (e) {
    S.body = null;
    $('studentMsg').innerHTML = `<span class="bad">${e.message}</span>`;
  }
  checkReady();
};
function clearStudent() { S.student = null; S.body = null; $('studentMsg').textContent = ''; checkReady(); }

// ═════════ 코스와 영상 ═════════

function fillCourses() {
  opt($('selCourse'), S.courses.map((c) => [c.id, `${c.name} (${c.distance} m)`]), '코스 고르기');
  if (S.courses.length === 1) { $('selCourse').value = S.courses[0].id; loadCourse(); }
}
$('selCourse').onchange = loadCourse;
async function loadCourse() {
  S.course = S.courses.find((c) => c.id === $('selCourse').value) || null;
  S.profile = [];
  $('courseMsg').textContent = '';
  if (!S.course) return checkReady();
  if (!S.course.distance) $('courseMsg').innerHTML = '<span class="bad">코스 시트에 거리(m)를 입력해 주세요.</span>';
  pickVideo();
  if (S.course.gradeUrl) {
    try {
      S.profile = await (await fetch(S.course.gradeUrl)).json();   // [[거리m, 경사%], ...]
      log(`경사 자료 ${S.profile.length}개 구간을 불러왔습니다.`);
    } catch (e) {
      $('courseMsg').textContent = '경사 자료를 불러오지 못해 평지로 달립니다.';
      log('경사 자료 불러오기 실패: ' + e.message, true);
    }
  }
  checkReady();
}
$('videoFile').onchange = () => {
  const f = $('videoFile').files[0];
  if (!f) return;
  if (S.localVideo) URL.revokeObjectURL(S.localVideo.url);
  S.localVideo = { url: URL.createObjectURL(f), name: f.name };
  pickVideo();
  checkReady();
};
// 이 PC에서 고른 영상 파일이 있으면 그것을, 없으면 코스 시트의 영상URL을 씀
function pickVideo() {
  if (S.localVideo) {
    S.videoUrl = S.localVideo.url;
    $('videoName').textContent = S.localVideo.name;
  } else if (S.course && S.course.videoUrl) {
    S.videoUrl = S.course.videoUrl;
    $('videoName').textContent = '코스에 등록된 영상';
  } else {
    S.videoUrl = null;
    $('videoName').textContent = '';
  }
}
function gradeAt(d) {
  let g = 0;
  for (const [dist, grade] of S.profile) { if (dist <= d) g = grade; else break; }
  return g;
}

function checkReady() {
  const trainerOk = S.sim || BLE.trainerOn();
  $('btnStart').disabled = !(trainerOk && S.course && S.course.distance && S.videoUrl && S.student && S.body);
}

// ═════════ 라이딩 ═════════

$('btnStart').onclick = startRide;
async function startRide() {
  const video = $('video');
  video.src = S.videoUrl;
  const ok = await new Promise((r) => {
    if (video.readyState >= 1) return r(true);
    video.onloadedmetadata = () => r(true);
    video.onerror = () => r(false);
  });
  if (!ok) {
    log('영상을 열지 못했습니다: ' + S.videoUrl, true);
    alert('영상을 열지 못했습니다. 영상 주소를 확인하거나, 이 컴퓨터의 영상 파일을 골라 주세요.');
    return;
  }

  S.ride = {
    rideId: `${S.device.no}-${Date.now()}`, startedAt: Date.now(),
    seconds: 0, distance: 0, v: 0, sumPower: 0, sumCad: 0, cadN: 0, sumHr: 0, hrN: 0,
    grade: 0, gradeSentAt: 0, done: false,
  };
  $('hName').textContent = `${S.student.grade}-${S.student.cls} ${S.student.name}`;
  $('simRide').hidden = !S.sim;
  setSimPower(S.simPower);
  show('scrRide');
  document.documentElement.requestFullscreen().catch(() => {});
  try { S.wake = await navigator.wakeLock.request('screen'); } catch (e) {}
  video.currentTime = 0; video.pause();
  log(`출발: ${S.student.grade}-${S.student.cls} ${S.student.num}번, 코스 ${S.course.id}`);
  countdown(3);
}
function countdown(n) {
  $('rideMsg').className = '';
  $('rideMsg').textContent = n > 0 ? n : 'GO!';
  if (n > 0) return setTimeout(() => countdown(n - 1), 1000);
  setTimeout(() => { $('rideMsg').textContent = ''; }, 800);
  S.timer = setInterval(tick, 250);
}

// 0.25초마다: 파워 → 속도 → 거리 → 영상 위치
function tick() {
  const R = S.ride, P = S.physics, st = BLE.state, dt = 0.25, video = $('video');
  const fresh = S.sim || Date.now() - st.lastAt < 3000;
  const raw = S.sim ? S.simPower : (fresh ? st.power : 0);
  const power = S.sim ? raw : raw * S.device.factor;      // 기기별 파워 보정 (시뮬레이션은 보정 없음)
  const cad = S.sim ? (raw > 0 ? Math.round(70 + raw / 20) : 0) : (fresh ? st.cadence : null);

  // 물리 계산: 체중당 파워 그대로 반영 (몸무게+자전거, 구름저항, 경사, 공기저항)
  const m = S.body.weight + P.bikeKg;
  const cda = P.baseCdA * Math.pow(S.body.height / P.baseHeight, 2);
  const gr = gradeAt(R.distance);
  const th = Math.atan(gr / 100);
  const resist = m * 9.81 * (P.crr * Math.cos(th) + Math.sin(th)) + 0.5 * P.rho * cda * R.v * R.v;
  R.v = Math.max(0, R.v + (power / Math.max(R.v, 1) - resist) / m * dt);
  if (power === 0 && R.v < 0.3 && gr >= 0) R.v = 0;

  R.distance = Math.min(S.course.distance, R.distance + R.v * dt);
  R.seconds += dt;
  R.sumPower += raw * dt;
  if (cad > 0) { R.sumCad += cad; R.cadN++; }
  if (st.hr > 0) { R.sumHr += st.hr; R.hrN++; }

  // 경사가 바뀌거나 2초가 지나면 트레이너로 보냄
  if (Math.abs(gr - R.grade) > 0.05 || Date.now() - R.gradeSentAt > 2000) {
    R.grade = gr; R.gradeSentAt = Date.now();
    if (!S.sim) BLE.sendGrade(gr * CONFIG.GRADE_SCALE);
  }

  // 영상은 달린 거리에 맞춰 재생 (밀리면 조금 빠르게, 앞서면 조금 느리게)
  const dur = video.duration || 1;
  const refSpeed = S.course.distance / dur;               // 촬영할 때의 평균 속도
  if (R.v < 0.2) video.pause();
  else {
    const rate = R.v / refSpeed + (R.distance / S.course.distance * dur - video.currentTime) * 0.5;
    video.playbackRate = Math.min(4, Math.max(0.1, rate));
    if (video.paused) video.play().catch(() => {});
  }

  $('hSpeed').textContent = (R.v * 3.6).toFixed(1);
  $('hPower').textContent = Math.round(power);
  $('hWkg').textContent = (power / S.body.weight).toFixed(1);
  $('hCad').textContent = cad == null ? '--' : Math.round(cad);
  $('hHr').textContent = st.hr ? st.hr : '--';
  $('hGrade').textContent = gr.toFixed(1);
  $('hTime').textContent = fmtTime(R.seconds);
  $('hLeft').textContent = Math.round(S.course.distance - R.distance);
  $('hBar').style.width = (R.distance / S.course.distance * 100) + '%';
  if (!fresh && R.seconds > 3) { $('rideMsg').className = 'small'; $('rideMsg').textContent = '페달을 돌려 주세요'; }
  else if ($('rideMsg').className === 'small') $('rideMsg').textContent = '';

  if (R.distance >= S.course.distance) finishRide(true);
}
$('btnStop').onclick = () => { if (confirm('그만 탈까요? 지금까지 탄 기록이 저장됩니다.')) finishRide(false); };

async function finishRide(finished) {
  const R = S.ride;
  if (R.done) return;
  R.done = true;
  clearInterval(S.timer);
  $('video').pause();
  if (S.wake) { S.wake.release().catch(() => {}); S.wake = null; }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (!S.sim) BLE.sendGrade(0);

  const avgRaw = R.seconds ? R.sumPower / R.seconds : 0;
  const ride = {
    rideId: R.rideId, startedAt: R.startedAt, email: S.student.email, courseId: S.course.id,
    finished, seconds: R.seconds, distance: R.distance, avgRawPower: avgRaw,
    wkg: avgRaw * (S.sim ? 1 : S.device.factor) / S.body.weight,
    avgCadence: R.cadN ? R.sumCad / R.cadN : 0,
    avgHr: R.hrN ? R.sumHr / R.hrN : 0,
  };
  log(`도착: ${finished ? '완주' : '중간에 그만'} · ${fmtTime(R.seconds)} · ${Math.round(R.distance)}m`);

  $('resTitle').textContent = finished ? '완주했어요!' : '수고했어요!';
  $('resTable').innerHTML = [
    ['이름', `${S.student.grade}학년 ${S.student.cls}반 ${S.student.name}`],
    ['코스', S.course.name],
    ['시간', fmtTime(R.seconds)],
    ['거리', `${Math.round(R.distance)} m`],
    ['평균 속도', `${(R.seconds ? R.distance / R.seconds * 3.6 : 0).toFixed(1)} km/h`],
    ['평균 파워', `${Math.round(avgRaw * (S.sim ? 1 : S.device.factor))} W (${ride.wkg.toFixed(1)} W/kg)`],
  ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
  show('scrResult');

  if (S.sim) {
    $('resTitle').textContent += ' (시뮬레이션)';
    $('saveMsg').textContent = '시뮬레이션 주행이라 기록을 저장하지 않았어요.';
    log('시뮬레이션 주행이라 저장하지 않음');
    return;
  }
  $('saveMsg').textContent = '기록 저장 중…';
  try {
    await api('saveRide', { ride });
    $('saveMsg').innerHTML = '<span class="ok">기록이 저장되었습니다.</span>';
    log('기록 저장 완료: ' + ride.rideId);
  } catch (e) {
    queuePending(ride);
    $('saveMsg').innerHTML = `<span class="bad">저장하지 못했습니다(${e.message}). 이 컴퓨터에 보관했다가 다시 보냅니다.</span>`;
    log('기록 저장 실패, 보관함에 넣음: ' + e.message, true);
  }
}

$('btnNext').onclick = () => {
  // 다음 학생을 위해 학생 선택과 몸 정보를 지움 (트레이너·코스·영상은 그대로)
  $('selGrade').value = '';
  opt($('selClass'), [], '반');
  opt($('selStudent'), [], '번호 · 이름');
  clearStudent();
  S.ride = null;
  show('scrSetup');
  retryPending();
};

// ═════════ 저장 못 한 기록 다시 보내기 ═════════

function getPending() { try { return JSON.parse(localStorage.getItem('vride.pending') || '[]'); } catch (e) { return []; } }
function setPending(list) {
  try { localStorage.setItem('vride.pending', JSON.stringify(list)); } catch (e) {}
  $('pendingMsg').textContent = list.length ? `보내지 못한 기록 ${list.length}건이 있습니다. 자동으로 다시 보냅니다.` : '';
}
function queuePending(ride) { const l = getPending(); l.push(ride); setPending(l); }
async function retryPending() {
  const list = getPending(), left = [];
  for (const ride of list) {
    try { await api('saveRide', { ride }); log('보관했던 기록 저장: ' + ride.rideId); }
    catch (e) { left.push(ride); }
  }
  setPending(left);
}

function fmtTime(s) { s = Math.floor(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
