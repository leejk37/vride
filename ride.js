// vride 라이딩: 기기 계정 로그인 → 학생 선택 → 트레이너 연결 → 영상 주행 → 구글 시트 저장
// 블루투스 연결은 ble.js, 서버는 gas/Code.gs (구글 앱스스크립트)

// 선생님 관리 화면: admin.html로 열면 이 탭에서만 관리 모드 (학생 화면에는 관리 기능이 안 보임)
const ADMIN = (() => {
  const q = new URLSearchParams(location.search);
  try {
    if (q.has('admin')) sessionStorage.setItem('vride.admin', '1');
    return sessionStorage.getItem('vride.admin') === '1';
  } catch (e) { return q.has('admin'); }
})();
document.body.classList.toggle('admin', ADMIN);
if (new URLSearchParams(location.search).has('admin')) {   // 주소창에서 ?admin은 지워 깔끔하게 (관리 모드는 이 탭에 기억됨)
  const u = new URL(location.href); u.searchParams.delete('admin');
  history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
}
const TEST_MODE = ADMIN && new URLSearchParams(location.search).has('test');   // 관리 화면 주소 끝에 ?test → 처음부터 시뮬레이션 모드
const $ = (id) => document.getElementById(id);

const S = {
  token: null, tokenExp: 0, tokenWaiters: [],
  device: null, students: [], courses: [], physics: null,
  student: null, body: null, course: null, videoUrl: null, localVideo: null,
  gpsTrack: null, csvTrack: null, csvSpan: 0, csvAuto: false, jsonTrack: null, extracting: false, loadingGps: false,
  dir: null, loadSeq: 0, opfs: false, putting: false, putFor: null,             // dir: 이 PC의 영상 폴더(크롬이 기억), loadSeq: 루트를 바꿔 누를 때 앞 작업 무시용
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
    client_id: CONFIG.CLIENT_ID, callback: onCredential, auto_select: !ADMIN, hd: CONFIG.DOMAIN,   // 관리 화면은 계정을 직접 고르게 함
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
    body: JSON.stringify({ action, idToken, admin: ADMIN, ...data }),   // admin: 관리 화면이면 관리자 계정도 받아 줌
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
    Object.assign(S, { device: res.device, students: res.students, courses: (res.courses || []).filter((c) => ADMIN || !c.testing), physics: res.physics, quizzes: res.quizzes === undefined ? null : res.quizzes });
    if (S.device.admin) {
      $('deviceInfo').textContent = `관리자 계정 · ${S.device.account} · 주행 기록은 저장하지 않음`;
      log(`관리자 계정 로그인: ${S.device.account}`);
    } else {
      $('deviceInfo').textContent =
        `${S.device.no}번 ${S.device.type}${S.device.model ? ' · ' + S.device.model : ''}` + (ADMIN ? ` · 파워 보정 ×${S.device.factor}` : '');
      log(`기기 계정 로그인: ${S.device.account} (${S.device.no}번)`);
    }
    await loadFolder();
    fillCourses(); fillGrades(); fillMaps();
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

$('btnExitAdmin').onclick = () => { try { sessionStorage.removeItem('vride.admin'); } catch (e) {} location.replace('./'); };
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

// ═════════ 미니맵 지도 종류 ═════════
function fillMaps() {
  opt($('selMap'), HUD.mapTypes().map((m) => [m.id, m.name]), '');
  $('selMap').querySelector('option[value=""]').remove();
  $('selMap').value = HUD.currentBase();
}
$('selMap').onchange = () => HUD.setBase($('selMap').value);
$('hMapType').onclick = () => { $('selMap').value = HUD.nextBase(); };

// ═════════ 코스와 영상 ═════════
// 코스 자료 우선순위: 영상 속 GPS > GPS 파일(코스 시트 「GPS파일」 또는 직접 고른 CSV) > 코스 시트의 경사자료URL > 시트의 거리만(평지)

// 맵(지역) → 루트 카드 → 누르면 영상(이 PC 영상 폴더)과 GPS(서버의 드라이브 파일)를 자동으로 불러옴
function fillCourses() {
  const worlds = [...new Set(S.courses.map((c) => c.world || '기타'))];
  opt($('selWorld'), worlds.map((w) => [w, w]), '맵 고르기');
  opt($('selCourse'), S.courses.map((c) => [c.id, c.name]), '코스 고르기');   // 고른 루트를 담아 두는 곳(화면에는 안 보임)
  let w = null;
  try { w = localStorage.getItem('vride.world'); } catch (e) {}
  if (!worlds.includes(w)) w = worlds.length === 1 ? worlds[0] : '';
  $('selWorld').value = w;
  renderRoutes();
}
$('selWorld').onchange = () => {
  try { localStorage.setItem('vride.world', $('selWorld').value); } catch (e) {}
  renderRoutes();
};
const esc = (x) => String(x).replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
async function renderRoutes() {
  const w = $('selWorld').value, box = $('routeList');
  if (!w) { box.innerHTML = '<p class="soft">맵을 먼저 골라 주세요.</p>'; return; }
  const list = S.courses.filter((c) => (c.world || '기타') === w);
  const idx = S.opfs ? await opfsIndex() : await folderIndex(false);   // 허용 창 없이 볼 수 있을 때만 영상 유무 표시
  box.innerHTML = list.map((c) => {
    let v, put = '';
    if (!c.videoFile) v = c.videoUrl ? '영상 주소 사용' : '<span class="bad">코스 시트에 영상파일 이름 없음</span>';
    else if (S.opfs) {
      const has = idx && idx.has(c.videoFile.toLowerCase());
      v = has ? '<span class="ok">영상 ✓</span>' : '<span class="bad">이 기기에 영상 없음</span>';
      put = `<span class="route-acts"><button class="mini" data-put="${esc(c.id)}">${has ? '영상 바꾸기' : '⬇ 이 기기에 영상 넣기'}</button>` +
        (has ? `<button class="mini" data-del="${esc(c.id)}">지우기</button>` : '') + '</span>';
    }
    else if (!S.dir) v = '<span class="bad">영상 폴더 지정 필요</span>';
    else if (!idx) v = '<span class="soft">누르면 폴더 허용 창이 떠요</span>';
    else v = idx.has(c.videoFile.toLowerCase()) ? '<span class="ok">영상 ✓</span>' : `<span class="bad">폴더에 ${esc(c.videoFile)} 없음</span>`;
    const g = c.hasGps ? '<span class="ok">GPS ✓</span>' : c.gradeUrl ? '경사자료' : '<span class="soft">GPS 없음</span>';
    const on = S.course && S.course.id === c.id ? ' on' : '';
    if (!ADMIN) {   // 학생 화면: 준비됐는지만 쉬운 말로
      const ready = c.videoFile ? (idx ? idx.has(c.videoFile.toLowerCase()) : null) : !!c.videoUrl;
      const st = ready === true ? '<span class="ok">준비 완료 ✓</span>'
        : ready === null && S.dir ? '<span class="soft">눌러서 준비하기</span>'
        : '<span class="bad">준비 중이에요 · 선생님께 알려 주세요</span>';
      return `<div class="route${on}" role="button" tabindex="0" data-id="${esc(c.id)}"><b>${esc(c.name)}</b>` +
        `<span class="soft">${c.distance ? fmtDist(c.distance) : ''}</span><span>${st}</span></div>`;
    }
    return `<div class="route${on}" role="button" tabindex="0" data-id="${esc(c.id)}"><b>${esc(c.name)}${c.testing ? ' <span class="bad">· 시험 중(학생에게 안 보임)</span>' : ''}</b>` +
      `<span class="soft">${c.distance ? fmtDist(c.distance) : ''}</span><span>${v} · ${g}</span>${put}</div>`;
  }).join('') || '<p class="soft">이 맵에는 루트가 없습니다.</p>';
}
$('routeList').onkeydown = (e) => { if (e.key === 'Enter' && e.target.classList.contains('route')) e.target.click(); };
$('routeList').onclick = async (e) => {
  const put = e.target.closest('[data-put]'), del = e.target.closest('[data-del]');
  if (put) { S.putFor = S.courses.find((c) => c.id === put.dataset.put); $('putFile').value = ''; $('putFile').click(); return; }
  if (del) { opfsDelete(S.courses.find((c) => c.id === del.dataset.del)); return; }
  const b = e.target.closest('.route');
  if (!b || S.putting) return;
  if (!S.opfs) await folderIndex(true);   // 버튼을 누른 순간이라 폴더 허용 창을 띄울 수 있음
  $('selCourse').value = b.dataset.id;
  loadCourse();
};

// ─── 이 PC의 영상 폴더: 처음 한 번 고르면 크롬이 기억 (IndexedDB에 보관) ───
function idb(mode, key, val) {
  return new Promise((res, rej) => {
    const o = indexedDB.open('vride', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('kv');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => {
      try {
        const st = o.result.transaction('kv', mode === 'get' ? 'readonly' : 'readwrite').objectStore('kv');
        const r = mode === 'get' ? st.get(key) : st.put(val, key);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      } catch (e) { rej(e); }
    };
  });
}
async function loadFolder() {
  if (!window.showDirectoryPicker) {
    $('btnFolder').hidden = true;
    if (navigator.storage && navigator.storage.getDirectory) {
      S.opfs = true;   // 태블릿: 영상을 크롬 안 저장 공간에 넣어 두고 씀
      $('folderName').textContent = '이 기기: 루트 카드의 「이 기기에 영상 넣기」로 처음 한 번 영상을 넣어 두면 다음부터 자동으로 열려요.';
    } else {
      $('folderName').textContent = '이 브라우저는 영상 기억을 지원하지 않아요. 아래 「직접 파일 고르기」를 쓰세요.';
    }
    return;
  }
  try { S.dir = (await idb('get', 'videoDir')) || null; } catch (e) { S.dir = null; }
  showFolder();
}
function showFolder() {
  $('folderName').innerHTML = S.dir ? `영상 폴더: <b>${esc(S.dir.name)}</b>` : '<span class="bad">영상 폴더가 아직 정해지지 않았어요 (PC마다 처음 한 번)</span>';
}
$('btnFolder').onclick = async () => {
  try {
    const h = await window.showDirectoryPicker({ id: 'vride-video', mode: 'read' });
    S.dir = h;
    await idb('put', 'videoDir', h);
    log(`영상 폴더를 정했습니다: ${h.name}`);
  } catch (e) {
    if (e.name !== 'AbortError') log('영상 폴더 지정 실패: ' + e.message, true);
  }
  showFolder();
  renderRoutes();
};
// 폴더 안 파일 목록(소문자 이름 → 파일). ask=true면 필요할 때 허용 창을 띄움
async function folderIndex(ask) {
  if (!S.dir) return null;
  try {
    let p = await S.dir.queryPermission({ mode: 'read' });
    if (p !== 'granted' && ask) p = await S.dir.requestPermission({ mode: 'read' });
    if (p !== 'granted') return null;
    const idx = new Map();
    for await (const [name, h] of S.dir.entries()) if (h.kind === 'file') idx.set(name.toLowerCase(), h);
    return idx;
  } catch (e) {
    log('영상 폴더를 읽지 못했습니다: ' + e.message, true);
    return null;
  }
}

$('selCourse').onchange = loadCourse;
async function loadCourse() {
  const seq = ++S.loadSeq;
  S.course = S.courses.find((c) => c.id === $('selCourse').value) || null;
  S.jsonTrack = null; S.loadingGps = false;
  // 앞 루트에서 자동으로 불러온 영상·GPS는 비움 (직접 고른 파일은 남김)
  if (S.localVideo && S.localVideo.auto) { URL.revokeObjectURL(S.localVideo.url); S.localVideo = null; S.gpsTrack = null; $('videoName').textContent = ''; }
  if (S.csvAuto) { S.csvTrack = null; S.csvSpan = 0; S.csvAuto = false; $('gpsName').textContent = ''; }
  pickVideo();
  renderRoutes();
  if (!S.course) { showCourseInfo(); checkReady(); return; }
  log(`루트 선택: ${S.course.name}`);
  const jobs = [];
  if (S.course.videoFile) jobs.push(autoVideo(seq));
  if (S.course.hasGps) jobs.push(autoGps(seq));
  if (S.course.gradeUrl) jobs.push((async () => {
    try {
      const t = Course.fromJson(await (await fetch(S.course.gradeUrl)).json(), S.course.distance);
      if (seq !== S.loadSeq) return;
      S.jsonTrack = t;
      if (t) log(`코스 자료를 불러왔습니다: ${fmtDist(t.length)}${t.hasMap ? ' · 지도 있음' : ''}`);
    } catch (e) {
      log('코스 자료(경사자료URL) 불러오기 실패: ' + e.message, true);
    }
  })());
  await Promise.all(jobs);
  if (seq !== S.loadSeq) return;
  showCourseInfo();
  checkReady();
}
async function autoVideo(seq) {
  if (S.opfs) {
    const idx = await opfsIndex();
    if (seq !== S.loadSeq) return;
    const h = idx && idx.get(S.course.videoFile.toLowerCase());
    if (!h) { log('이 기기에 영상이 없어요. 루트 카드의 「이 기기에 영상 넣기」를 눌러 주세요.', true); return; }
    await useVideoFile(await h.getFile(), seq);
    return;
  }
  const idx = await folderIndex(false);
  if (seq !== S.loadSeq) return;
  if (!idx) { log(S.dir ? '영상 폴더 허용이 필요해요. 루트 카드를 다시 눌러 「허용」을 골라 주세요.' : '「영상 폴더 지정」을 먼저 눌러 주세요.', true); return; }
  const h = idx.get(S.course.videoFile.toLowerCase());
  if (!h) { log(`영상 폴더(${S.dir.name})에 ${S.course.videoFile} 파일이 없습니다. USB로 복사해 주세요.`, true); return; }
  await useVideoFile(await h.getFile(), seq);
}
// ─── 태블릿: 크롬 안 저장 공간(기기 안, 이 사이트 전용)에 영상 넣어 두기 ───
async function opfsIndex() {
  try {
    const root = await navigator.storage.getDirectory(), idx = new Map();
    for await (const [name, h] of root.entries()) if (h.kind === 'file') idx.set(name.toLowerCase(), h);
    return idx;
  } catch (e) { log('기기 저장 공간을 읽지 못했습니다: ' + e.message, true); return null; }
}
$('putFile').onchange = async () => {
  const f = $('putFile').files[0], c = S.putFor;
  if (!f || !c) return;
  S.putting = true; checkReady();
  const name = c.videoFile;
  try {
    const url = URL.createObjectURL(f);
    const play = await checkPlayable(url);
    URL.revokeObjectURL(url);
    if (!play.ok) throw new Error('이 기기에서 재생할 수 없는 영상이에요. H.264(MP4)로 변환한 영상을 골라 주세요.');
    const est = navigator.storage.estimate ? await navigator.storage.estimate() : null;
    const root = await navigator.storage.getDirectory();
    let old = 0;
    try { old = (await (await root.getFileHandle(name)).getFile()).size; } catch (e) {}
    if (est && est.quota - est.usage + old < f.size * 1.02)
      throw new Error(`기기 공간이 모자라요 (필요 ${(f.size / 1e9).toFixed(1)} GB, 남은 공간 ${((est.quota - est.usage) / 1e9).toFixed(1)} GB).`);
    if (navigator.storage.persist) navigator.storage.persist().catch(() => {});   // 크롬이 공간 정리할 때 지우지 않게 요청
    const w = await (await root.getFileHandle(name, { create: true })).createWritable();
    let done = 0, last = 0;
    const counter = new TransformStream({
      transform(chunk, ctl) {
        done += chunk.byteLength;
        const pct = Math.floor(done / f.size * 100);
        if (pct !== last) { last = pct; $('courseMsg').textContent = `「${c.name}」 영상을 이 기기에 넣는 중… ${pct}%`; }
        ctl.enqueue(chunk);
      }
    });
    await f.stream().pipeThrough(counter).pipeTo(w);
    log(`이 기기에 영상을 넣었습니다: ${c.name} (${(f.size / 1e9).toFixed(2)} GB)`);
    $('courseMsg').textContent = `영상을 넣었어요. 「${c.name}」 카드를 눌러 시작하세요.`;
  } catch (e) {
    try { const root = await navigator.storage.getDirectory(); const fh = await root.getFileHandle(name); if ((await fh.getFile()).size < f.size) await root.removeEntry(name); } catch (_) {}
    log('영상 넣기 실패: ' + e.message, true);
    $('courseMsg').innerHTML = `<span class="bad">${esc(e.message)}</span>`;
  }
  S.putting = false;
  renderRoutes(); checkReady();
};
async function opfsDelete(c) {
  if (!c || !confirm(`「${c.name}」 영상을 이 기기에서 지울까요? (다시 넣을 수 있어요)`)) return;
  try {
    if (S.localVideo && S.localVideo.auto && S.course && S.course.id === c.id) { URL.revokeObjectURL(S.localVideo.url); S.localVideo = null; pickVideo(); }
    await (await navigator.storage.getDirectory()).removeEntry(c.videoFile);
    log(`이 기기에서 영상을 지웠습니다: ${c.name}`);
  } catch (e) { log('지우기 실패: ' + e.message, true); }
  renderRoutes(); showCourseInfo(); checkReady();
}

// ─── 앱으로 설치 (홈 화면 아이콘) ───
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => console.warn('서비스 워커', e));
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('btnInstall').hidden = false; });
window.addEventListener('appinstalled', () => { $('btnInstall').hidden = true; log('앱으로 설치했습니다. 홈 화면의 「가상라이딩」 아이콘으로 여세요.'); });
$('btnInstall').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('btnInstall').hidden = true; };

async function autoGps(seq) {
  S.loadingGps = true; checkReady();
  try {
    const res = await api('courseGps', { courseId: S.course.id });
    if (seq !== S.loadSeq) return;
    useGpsPoints(parseGpsCsv(res.text), '서버의 GPS파일', true);
  } catch (e) {
    if (seq === S.loadSeq) log('GPS파일 불러오기 실패: ' + e.message, true);
  } finally {
    if (seq === S.loadSeq) { S.loadingGps = false; checkReady(); }
  }
}
$('videoFile').onchange = () => { const f = $('videoFile').files[0]; if (f) useVideoFile(f, 0); };
// seq가 0이면 직접 고른 파일, 아니면 루트를 눌러 자동으로 불러온 파일
async function useVideoFile(f, seq) {
  const stale = () => seq && seq !== S.loadSeq;
  if (S.localVideo) URL.revokeObjectURL(S.localVideo.url);
  S.localVideo = null; S.gpsTrack = null;
  pickVideo();
  // 먼저 이 컴퓨터에서 영상 그림이 실제로 나오는지 확인 (고프로 원본 HEVC는 PC에 따라 안 나옴)
  S.extracting = true; checkReady();
  $('courseMsg').textContent = '이 컴퓨터에서 영상이 재생되는지 확인하는 중…';
  const url = URL.createObjectURL(f);
  const play = await checkPlayable(url);
  if (stale()) { URL.revokeObjectURL(url); return; }
  if (!play.ok) {
    URL.revokeObjectURL(url);
    $('videoFile').value = '';
    S.extracting = false;
    pickVideo(); checkReady();
    log(`영상 재생 불가(${play.why}): ${f.name}`, true);
    $('courseMsg').innerHTML = ADMIN
      ? `<span class="bad">이 컴퓨터에서는 「${f.name.replace(/[<>&"]/g, '')}」 영상을 재생할 수 없어요.</span><br>고프로 원본(HEVC)이라면 <b>H.264(MP4)로 변환한 뒤</b> 다시 골라 주세요.`
      : '<span class="bad">이 컴퓨터에서 영상을 열 수 없어요. 선생님께 알려 주세요.</span>';
    return;
  }
  if (play.why === 'timeout') log('영상 확인이 오래 걸려 그냥 진행합니다. 주행 화면에 영상이 안 나오면 H.264로 변환해 주세요.');
  S.localVideo = { url, name: f.name, duration: play.duration, auto: !!seq };
  checkCsvSync();
  pickVideo();
  // 고프로 영상이면 GPS를 읽어 코스(지도·고도·경사·영상 시간)를 만듦
  S.extracting = true; checkReady();
  $('courseMsg').textContent = '영상의 GPS를 읽는 중… 0%';
  try {
    const r = await GPMF.extract(f, (p) => { $('courseMsg').textContent = `영상의 GPS를 읽는 중… ${Math.round(p * 100)}%`; });
    S.gpsTrack = r.points.length >= 10 ? Course.fromGps(r.points) : null;
    if (S.gpsTrack) log(`영상 GPS(${r.format}) ${r.points.length}개 점 → ${fmtDist(S.gpsTrack.length)}, 오르막 ${Math.round(S.gpsTrack.gain)} m`);
    else log(r.format ? '영상에 GPS는 있지만 위치가 잡힌 구간이 거의 없습니다.' : '이 영상에는 GPS 정보가 없습니다' + (S.csvTrack ? ' → 고른 GPS 파일을 씁니다.' : '. 변환한 영상이면 코스 시트 「GPS파일」 칸에 원본의 GPS 파일을 등록해 주세요.'), !r.format && !S.csvTrack && !(S.course && S.course.hasGps));
  } catch (e) {
    log('영상 GPS 읽기 실패: ' + e.message, true);
  }
  S.extracting = false;
  showCourseInfo();
  checkReady();
}
// 이 브라우저가 영상 그림을 실제로 풀어 보여 줄 수 있는지 확인
// HEVC를 못 푸는 PC는 오류를 내거나, 소리만 읽고 그림 크기가 0으로 나옴
function checkPlayable(url, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    let done = false;
    const finish = (ok, why) => {
      if (done) return;
      done = true; clearTimeout(timer);
      v.onerror = v.onloadedmetadata = v.onloadeddata = null;
      const dur = v.duration;
      v.removeAttribute('src'); v.load();
      resolve({ ok, why, duration: isFinite(dur) ? dur : 0 });
    };
    const timer = setTimeout(() => finish(true, 'timeout'), timeoutMs);   // 판단 못 하면 막지 않음
    v.onerror = () => finish(false, '지원하지 않는 형식');
    v.onloadedmetadata = () => { if (!v.videoWidth) finish(false, '그림 없음(소리만)'); };
    v.onloadeddata = () => finish(v.videoWidth > 0, v.videoWidth > 0 ? '' : '그림 없음(소리만)');
    v.src = url;
  });
}
// ─── GPS 파일(CSV): 영상을 H.264로 변환하면 GPS가 빠지므로, 원본에서 뽑아 둔 GPS를 따로 읽음 ───
// 한 줄 = 시각, 위도, 경도, 속도(km/h), 고도  (mp4_gps_checker에서 뽑은 형식, UTF-16/UTF-8 모두 읽음)
// 첫 점의 시각을 영상 0초로 봄 → 원본 앞뒤를 자르지 않고 변환한 영상과 시간이 맞음
$('gpsFile').onchange = async () => {
  const f = $('gpsFile').files[0];
  if (!f) return;
  if (!useGpsPoints(parseGpsCsv(await f.arrayBuffer()), f.name, false)) $('gpsFile').value = '';
};
function useGpsPoints(pts, name, auto) {
  try {
    if (pts.length < 10) throw new Error('읽을 수 있는 GPS 점이 거의 없습니다');
    const t = Course.fromGps(pts);
    if (!t) throw new Error('움직인 거리가 너무 짧습니다');
    S.csvTrack = t; S.csvAuto = auto;
    S.csvSpan = pts[pts.length - 1].t + 0.5;
    $('gpsName').textContent = name;
    log(`GPS 파일 ${pts.length}초 분량 → ${fmtDist(t.length)}, 오르막 ${Math.round(t.gain)} m`);
    checkCsvSync();
    return true;
  } catch (e) {
    S.csvTrack = null; S.csvSpan = 0; S.csvAuto = false;
    $('gpsName').textContent = '';
    log('GPS 파일 읽기 실패: ' + e.message, true);
    return false;
  } finally {
    showCourseInfo();
    checkReady();
  }
}
function parseGpsCsv(src) {   // src: 파일 내용(ArrayBuffer) 또는 서버가 보낸 글자
  let text = src;
  if (typeof src !== 'string') {
    const b = new Uint8Array(src);
    const enc = b[0] === 0xFF && b[1] === 0xFE ? 'utf-16le' : b[0] === 0xFE && b[1] === 0xFF ? 'utf-16be' : 'utf-8';
    text = new TextDecoder(enc).decode(src);
  }
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const toSec = (x) => {   // "2026:11:24 23:01:06.499" · "2026-11-24T23:01:06Z" · 그냥 초
    if (/^-?\d+(\.\d+)?$/.test(x)) return Number(x);
    const m = x.match(/^(\d{4})[:\-/](\d{1,2})[:\-/](\d{1,2})[ T](\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
    return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) / 1000 + Number(m[6]) : NaN;
  };
  const raw = [];
  for (const line of lines) {
    const c = line.split(/[,\t;]/).map((x) => x.trim());
    if (c.length < 4) continue;
    const t = toSec(c[0]), lat = Number(c[1]), lon = Number(c[2]);
    if (!isFinite(t) || !isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0)) continue;   // 제목 줄·빈 위치는 건너뜀
    const spd = c.length >= 5 ? Number(c[3]) / 3.6 : NaN;          // km/h → m/s
    const alt = Number(c.length >= 5 ? c[4] : c[3]);
    raw.push({ t, lat, lon, alt, spd });
  }
  if (!raw.length) return [];
  // 1초씩 묶어 평균 (영상 속 GPS를 읽을 때와 같은 방식)
  const t0 = raw[0].t, out = [];
  let bin = null;
  for (const p of raw) {
    const k = Math.floor(p.t - t0);
    if (!bin || bin.k !== k) { bin = { k, list: [] }; out.push(bin); }
    bin.list.push(p);
  }
  return out.map(({ k, list }) => {
    const avg = (key) => list.reduce((a, g) => a + g[key], 0) / list.length;
    const spd = avg('spd');
    return { t: k + 0.5, lat: avg('lat'), lon: avg('lon'), alt: avg('alt'), spd: isFinite(spd) ? spd : 99 };
  });
}
// 영상 길이와 GPS 길이를 비교 (변환할 때 앞뒤가 잘렸으면 장면이 어긋남)
function checkCsvSync() {
  if (!S.csvTrack || !S.localVideo || !S.localVideo.duration) return;
  const diff = S.localVideo.duration - S.csvSpan;
  if (Math.abs(diff) <= 2) log(`영상 길이와 GPS 길이가 맞습니다 (차이 ${diff.toFixed(1)}초)`);
  else log(`영상(${Math.round(S.localVideo.duration)}초)과 GPS(${Math.round(S.csvSpan)}초) 길이가 ${Math.abs(diff).toFixed(0)}초 다릅니다. ` +
    '변환할 때 앞뒤가 잘렸거나 다른 영상일 수 있어요. 주행 중 지도와 장면이 맞는지 확인해 주세요.', true);
}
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
function track() { return (S.localVideo && S.gpsTrack) || S.csvTrack || S.jsonTrack || null; }
function courseLen() { const t = track(); return t ? t.length : (S.course && S.course.distance) || 0; }
function gradeAt(d) { const t = track(); return t ? t.gradeAt(d) : 0; }
function showCourseInfo() {
  const t = track(), msg = $('courseMsg');
  if (t !== S.placesFor) { S.placesFor = t; Places.prepare(t, log); }   // 코스를 따라 마을 이름을 미리 찾아 둠
  if (!S.course) { msg.textContent = ''; return; }
  if (t && !ADMIN) {
    const n = Quiz.count(S.quizzes, t);
    msg.innerHTML = `<span class="ok">코스 길이 ${fmtDist(t.length)} · 오르막 ${Math.round(t.gain)} m</span>` + (n ? ` · 마을 퀴즈 ${n}문제` : '');
  } else if (t) {
    const src = t === S.gpsTrack ? '영상 GPS' : t === S.csvTrack ? 'GPS 파일' : '코스 자료';
    msg.innerHTML = `<span class="ok">${src}: ${fmtDist(t.length)} · 오르막 ${Math.round(t.gain)} m · 가장 가파른 곳 ${t.maxGrade.toFixed(1)}%</span>` +
      (t.hasTime ? ' · 영상을 GPS 시간에 맞춰 재생' : '') +
      `<br>${Quiz.describe(S.quizzes, t)}`;
  } else if (S.course.distance) {
    msg.textContent = `경로 정보가 없어 평지 ${fmtDist(S.course.distance)}로 달립니다.`;
  } else if (!ADMIN) {
    msg.innerHTML = '<span class="bad">이 코스는 아직 준비 중이에요. 선생님께 알려 주세요.</span>';
  } else {
    msg.innerHTML = '<span class="bad">고프로 영상(GPS 포함)이나 GPS 파일을 고르거나, 코스 시트에 거리(m)를 입력해 주세요.</span>';
  }
}

function checkReady() {
  const trainerOk = S.sim || BLE.trainerOn();
  $('btnStart').disabled = !(trainerOk && S.course && courseLen() > 0 && S.videoUrl && !S.extracting && !S.loadingGps && !S.putting && S.student && S.body);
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
  if (ok && !video.videoWidth) {
    log('영상에 그림이 없습니다(소리만 읽힘). 이 컴퓨터가 영상 형식(HEVC 등)을 풀지 못합니다: ' + S.videoUrl, true);
    alert('이 컴퓨터에서는 이 영상의 그림이 나오지 않아요. 고프로 원본(HEVC)이라면 H.264(MP4)로 변환한 영상을 골라 주세요.');
    return;
  }
  if (!ok) {
    log('영상을 열지 못했습니다: ' + S.videoUrl, true);
    alert('영상을 열지 못했습니다. 영상 주소를 확인하거나, 이 컴퓨터의 영상 파일을 골라 주세요.');
    return;
  }

  const t = track();
  S.ride = {
    rideId: `${S.device.no}-${Date.now()}`, startedAt: Date.now(), track: t, length: courseLen(),
    seconds: 0, distance: 0, v: 0, gain: 0, sumPower: 0, sumCad: 0, cadN: 0, sumHr: 0, hrN: 0,
    grade: 0, gradeSentAt: 0, done: false,
  };
  HUD.setup(t, S.ride.length, `${S.student.grade}-${S.student.cls} ${S.student.name}`);
  Quiz.prepare(S.quizzes, t, log);
  HUD.setQuizSpots(Quiz.spots());
  Quiz.onAnswer((id, ok) => HUD.quizDone(id, ok));
  if (!S.avatarOn) { Avatar.mount($('avatar')); S.avatarOn = true; }
  Avatar.setJersey(Number(S.student.grade));
  Avatar.update({ cadence: 0, wkg: 0, moving: false });
  $('simRide').hidden = !S.sim;
  setSimPower(S.simPower);
  show('scrRide');
  document.documentElement.requestFullscreen().catch(() => {});
  try { S.wake = await navigator.wakeLock.request('screen'); } catch (e) {}
  video.currentTime = t && t.hasTime ? t.timeAt(0) : 0;
  video.pause();
  log(`출발: ${S.student.grade}-${S.student.cls} ${S.student.num}번, 코스 ${S.course.id} (${fmtDist(S.ride.length)})`);
  countdown(3);
}
function countdown(n) {
  $('rideMsg').className = '';
  $('rideMsg').textContent = n > 0 ? n : 'GO!';
  if (n > 0) return setTimeout(() => countdown(n - 1), 1000);
  setTimeout(() => { $('rideMsg').textContent = ''; }, 800);
  S.timer = setInterval(tick, 250);
}

// 0.25초마다: 파워 → 속도 → 거리 → 영상 위치 → HUD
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
  // 반응 빠르게: 가속·감속에 쓰는 무게를 줄여(관성 줄이기) 파워를 바꾸면 속도가 금방 따라옴.
  // 같은 파워에서 유지되는 속도(체중당 파워 반영)는 그대로. 페달을 멈추면 평지·오르막에서는 몇 초 안에 섬
  const inertia = P.inertia > 0 ? P.inertia : 0.35;        // 1 = 실제 관성, 작을수록 빨리 반응 (설정 탭 inertia로 바꿀 수 있음)
  const coastBrake = P.coastBrake >= 0 ? P.coastBrake : 1.0; // 페달을 멈췄을 때 더하는 감속(m/s²)
  let acc = (power / Math.max(R.v, 1) - resist) / (m * inertia);
  if (power < 5 && gr > -2) acc -= coastBrake;              // 내리막(-2%보다 가파름)은 그냥 굴러 내려가게
  R.v = Math.max(0, R.v + acc * dt);
  if (power < 5 && R.v < 0.3 && gr >= 0) R.v = 0;

  const before = R.distance;
  R.distance = Math.min(R.length, R.distance + R.v * dt);
  if (R.track) R.gain += Math.max(0, R.track.eleAt(R.distance) - R.track.eleAt(before));
  R.seconds += dt;
  R.sumPower += raw * dt;
  if (cad > 0) { R.sumCad += cad; R.cadN++; }
  if (st.hr > 0) { R.sumHr += st.hr; R.hrN++; }

  // 경사가 바뀌거나 2초가 지나면 트레이너로 보냄
  if (Math.abs(gr - R.grade) > 0.05 || Date.now() - R.gradeSentAt > 2000) {
    R.grade = gr; R.gradeSentAt = Date.now();
    if (!S.sim) BLE.sendGrade(gr * CONFIG.GRADE_SCALE);
  }

  syncVideo(video, R);
  Quiz.check(R.distance);
  // 아바타: 케이던스가 없는 기기는 달리는 동안 85 rpm으로 보이게
  Avatar.update({ cadence: cad == null ? 85 : cad, wkg: power / S.body.weight, moving: R.v > 0.3 });

  HUD.update({
    power, wkg: power / S.body.weight, cad, hr: st.hr, speed: R.v * 3.6, grade: gr,
    distance: R.distance, length: R.length, gain: R.gain, seconds: R.seconds, place: Places.at(R.distance), nextQuiz: Quiz.nextSpot(),
  });
  if (!fresh && R.seconds > 3) { $('rideMsg').className = 'small'; $('rideMsg').textContent = '페달을 돌려 주세요'; }
  else if ($('rideMsg').className === 'small') $('rideMsg').textContent = '';

  if (R.distance >= R.length) finishRide(true);
}

// 영상 위치를 달린 거리에 맞춤
// GPS 시간이 있으면: 그 지점을 찍은 시각으로 (차가 멈춰 있던 장면은 건너뜀)
// 없으면: 영상 전체를 거리에 고르게 나눔
function syncVideo(video, R) {
  const dur = video.duration || 1, t = R.track;
  let target, filmSpeed;
  if (t && t.hasTime) {
    target = t.timeAt(R.distance);
    const ahead = Math.min(R.length, R.distance + 20);
    filmSpeed = ahead > R.distance ? (ahead - R.distance) / Math.max(0.05, t.timeAt(ahead) - target) : 10;
  } else {
    target = R.distance / R.length * dur;
    filmSpeed = R.length / dur;
  }
  target = Math.min(dur, target);
  if (R.v < 0.2) { video.pause(); return; }
  if (Math.abs(target - video.currentTime) > 3) video.currentTime = target;   // 많이 어긋나면 바로 이동
  const rate = R.v / filmSpeed + (target - video.currentTime) * 0.5;
  video.playbackRate = Math.min(4, Math.max(0.1, rate));
  if (video.paused) video.play().catch(() => {});
}
// 퀴즈 위치 정하기: 주행 중 원하는 장면에서 키보드 P → 지금 위치(위도·경도)를 복사
// 시트 「마을퀴즈」의 위도 칸에 붙여 넣으면 위도·경도 두 칸이 한 번에 채워짐 (탭으로 나눠 복사)
document.addEventListener('keydown', async (e) => {
  if (!(e.key === 'p' || e.key === 'P') || !S.ride || !S.ride.track || !S.ride.track.hasMap) return;
  const p = S.ride.track.posAt(S.ride.distance);
  const text = `${p.lat.toFixed(6)}\t${p.lon.toFixed(6)}`;
  let copied = false;
  try { await navigator.clipboard.writeText(text); copied = true; } catch (err) {}
  const where = Places.at(S.ride.distance);
  log(`퀴즈 위치: ${p.lat.toFixed(6)}, ${p.lon.toFixed(6)} (${(S.ride.distance / 1000).toFixed(2)} km${where ? ', ' + where : ''})${copied ? ' — 복사됨' : ''}`);
  $('rideMsg').className = 'small';
  $('rideMsg').textContent = copied ? '📍 지금 위치를 복사했어요 (시트 위도 칸에 붙여 넣기)' : `📍 ${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`;
  setTimeout(() => { if ($('rideMsg').className === 'small') $('rideMsg').textContent = ''; }, 3000);
});

$('btnStop').onclick = () => { if (confirm('그만 탈까요? 지금까지 탄 기록이 저장됩니다.')) finishRide(false); };

async function finishRide(finished) {
  const R = S.ride;
  if (R.done) return;
  R.done = true;
  clearInterval(S.timer);
  $('video').pause();
  Avatar.update({ cadence: 0, wkg: 0, moving: false });
  Quiz.close();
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
    quiz: Quiz.result(),
  };
  log(`도착: ${finished ? '완주' : '중간에 그만'} · ${fmtTime(R.seconds)} · ${Math.round(R.distance)}m`);

  $('resTitle').textContent = finished ? '완주했어요!' : '수고했어요!';
  $('resTable').innerHTML = [
    ['이름', `${S.student.grade}학년 ${S.student.cls}반 ${S.student.name}`],
    ['코스', S.course.name],
    ['시간', fmtTime(R.seconds)],
    ['거리', fmtDist(R.distance)],
    ...(R.track ? [['오르막', `${Math.round(R.gain)} m`]] : []),
    ...(ride.quiz.answers.length ? [['마을 퀴즈', `${ride.quiz.answers.length}문제 중 ${ride.quiz.correct}문제 정답 · ${ride.quiz.score}점`]] : []),
    ['평균 속도', `${(R.seconds ? R.distance / R.seconds * 3.6 : 0).toFixed(1)} km/h`],
    ['평균 파워', `${Math.round(avgRaw * (S.sim ? 1 : S.device.factor))} W (${ride.wkg.toFixed(1)} W/kg)`],
  ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
  show('scrResult');

  if (S.device.admin && !S.sim) {
    $('saveMsg').textContent = '관리자 계정으로 탄 시험 주행이라 기록을 저장하지 않았어요.';
    log('관리자 계정 주행이라 저장하지 않음');
    return;
  }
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
  if (S.device && S.device.admin) return;   // 보관된 기록은 그 PC의 기기 계정으로만 다시 보냄
  const list = getPending(), left = [];
  for (const ride of list) {
    try { await api('saveRide', { ride }); log('보관했던 기록 저장: ' + ride.rideId); }
    catch (e) { left.push(ride); }
  }
  setPending(left);
}

function fmtDist(m) { return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`; }
function fmtTime(s) { s = Math.floor(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
