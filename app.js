// vride 1단계: 스마트 트레이너 + 심박계 연결 테스트
// 트레이너: FTMS(0x1826) 우선, 없으면 Cycling Power(0x1818)
// 심박: 심박계(Heart Rate 0x180D) 따로 연결, 또는 트레이너가 FTMS로 보내 주는 심박

const FTMS_SERVICE = 0x1826;
const INDOOR_BIKE_DATA = 0x2ad2;
const CPS_SERVICE = 0x1818;
const CPS_MEASUREMENT = 0x2a63;
const HR_SERVICE = 0x180d;
const HR_MEASUREMENT = 0x2a37;

const SERVICE_NAMES = {
  0x1826: 'Fitness Machine (FTMS)',
  0x1818: 'Cycling Power',
  0x1816: 'Cycling Speed & Cadence',
  0x180d: 'Heart Rate',
  0x180a: 'Device Information',
  0x180f: 'Battery',
};

// 막대 그래프 최댓값
const BAR_MAX = { power: 500, speed: 50, cadence: 130, hr: 200 };

const $ = (id) => document.getElementById(id);
const ui = {
  status: $('status'), statusText: $('statusText'), support: $('support'),
  connectBtn: $('connectBtn'), hrBtn: $('hrBtn'), disconnectBtn: $('disconnectBtn'),
  deviceName: $('deviceName'), protocol: $('protocol'), hrSource: $('hrSource'),
  log: $('log'), clearLog: $('clearLog'),
};

let trainer = null;
let hrDevice = null;
let wakeLock = null;
let lastCrank = null;
let packetCount = 0;

function log(msg, isError = false) {
  const li = document.createElement('li');
  const t = new Date().toLocaleTimeString('ko-KR', { hour12: false });
  li.textContent = `[${t}] ${msg}`;
  if (isError) li.className = 'err';
  ui.log.prepend(li);
  while (ui.log.children.length > 200) ui.log.lastChild.remove();
}

function setStatus(state, text) {
  ui.status.dataset.state = state;
  ui.statusText.textContent = text;
}

function setMetric(key, value, digits = 0) {
  const el = $(key);
  const bar = $(key + 'Bar');
  if (value === null || value === undefined || Number.isNaN(value)) {
    el.textContent = '--';
    bar.style.width = '0%';
    return;
  }
  el.textContent = value.toFixed(digits);
  bar.style.width = Math.min(100, (value / BAR_MAX[key]) * 100) + '%';
}

// --- 체중 · W/kg ---
const weightInput = $('weight');
let lastPower = null;
function getWeight() {
  const w = parseFloat(weightInput.value);
  return w >= 15 && w <= 150 ? w : null;
}
function updateWkg() {
  const w = getWeight();
  $('wkg').textContent = (w && lastPower != null) ? (lastPower / w).toFixed(2) : '--';
}
try { const saved = localStorage.getItem('vride.weight'); if (saved) weightInput.value = saved; } catch (e) {}
weightInput.addEventListener('input', () => {
  try { localStorage.setItem('vride.weight', weightInput.value); } catch (e) {}
  updateWkg();
});

function showMetrics(d) {
  if ('power' in d) { setMetric('power', d.power); lastPower = d.power; updateWkg(); }
  if ('speed' in d) setMetric('speed', d.speed, 1);
  if ('cadence' in d) setMetric('cadence', d.cadence);
  if ('hr' in d) {
    setMetric('hr', d.hr);
    const card = document.querySelector('.metric[data-kind="hr"]');
    card.classList.remove('pulse'); void card.offsetWidth; card.classList.add('pulse');
  }
}

function hex(n) { return '0x' + n.toString(16).padStart(4, '0'); }
function shortUuid(uuid) { return parseInt(uuid.slice(4, 8), 16); }

function updateButtons() {
  const anyConnected = (trainer && trainer.gatt.connected) || (hrDevice && hrDevice.gatt.connected);
  ui.disconnectBtn.disabled = !anyConnected;
  ui.connectBtn.disabled = !!(trainer && trainer.gatt.connected);
  ui.hrBtn.classList.toggle('on', !!(hrDevice && hrDevice.gatt.connected));
}

// --- 브라우저 지원 확인 ---
function checkSupport() {
  const problems = [];
  if (!window.isSecureContext) problems.push('이 주소는 HTTPS가 아닙니다. 블루투스는 https:// 주소에서만 동작합니다.');
  if (!navigator.bluetooth) problems.push('이 브라우저는 블루투스 연결을 지원하지 않습니다. 윈도우 PC나 안드로이드 태블릿의 <b>크롬</b> 또는 <b>엣지</b>로 열어 주세요. (아이패드·사파리·파이어폭스는 지원하지 않습니다.)');
  if (problems.length) {
    ui.support.innerHTML = problems.join('<br>');
    ui.support.hidden = false;
    ui.connectBtn.disabled = true;
    ui.hrBtn.disabled = true;
    log('지원 확인 실패: ' + problems.join(' / ').replace(/<[^>]+>/g, ''), true);
    return false;
  }
  log('브라우저 지원 확인 완료 (블루투스 사용 가능)');
  return true;
}

// --- FTMS Indoor Bike Data(0x2AD2) ---
function parseIndoorBikeData(dv) {
  let i = 0;
  const flags = dv.getUint16(i, true); i += 2;
  const out = {};
  if (!(flags & 0x0001)) { out.speed = dv.getUint16(i, true) / 100; i += 2; } // bit0=0 → 순간 속도
  if (flags & 0x0002) i += 2;                                                // 평균 속도
  if (flags & 0x0004) { out.cadence = dv.getUint16(i, true) / 2; i += 2; }  // 순간 케이던스
  if (flags & 0x0008) i += 2;                                                // 평균 케이던스
  if (flags & 0x0010) i += 3;                                                // 총 거리
  if (flags & 0x0020) i += 2;                                                // 저항 단계
  if (flags & 0x0040) { out.power = dv.getInt16(i, true); i += 2; }         // 순간 파워
  if (flags & 0x0080) i += 2;                                                // 평균 파워
  if (flags & 0x0100) i += 5;                                                // 소모 에너지
  if (flags & 0x0200) { out.hr = dv.getUint8(i); i += 1; }                   // 심박(트레이너가 중계할 때)
  return out;
}

// --- Cycling Power Measurement(0x2A63) ---
function parseCyclingPower(dv) {
  let i = 0;
  const flags = dv.getUint16(i, true); i += 2;
  const out = { power: dv.getInt16(i, true) };
  i += 2;
  if (flags & 0x0001) i += 1;
  if (flags & 0x0004) i += 2;
  if (flags & 0x0010) i += 6;
  if (flags & 0x0020) {
    const revs = dv.getUint16(i, true);
    const time = dv.getUint16(i + 2, true);
    if (lastCrank) {
      const dRevs = (revs - lastCrank.revs + 65536) % 65536;
      const dTime = ((time - lastCrank.time + 65536) % 65536) / 1024;
      if (dTime > 0) out.cadence = (dRevs / dTime) * 60;
      else if (Date.now() - lastCrank.at > 3000) out.cadence = 0;
    }
    if (!lastCrank || revs !== lastCrank.revs) lastCrank = { revs, time, at: Date.now() };
  }
  return out;
}

// --- Heart Rate Measurement(0x2A37) ---
function parseHeartRate(dv) {
  const flags = dv.getUint8(0);
  return { hr: (flags & 0x01) ? dv.getUint16(1, true) : dv.getUint8(1) };
}

function onTrainerData(kind, event) {
  try {
    const data = kind === 'ftms' ? parseIndoorBikeData(event.target.value) : parseCyclingPower(event.target.value);
    // 심박계를 따로 연결했으면 트레이너 쪽 심박은 무시
    if (hrDevice && hrDevice.gatt.connected) delete data.hr;
    else if ('hr' in data) ui.hrSource.textContent = '트레이너(FTMS) 중계';
    showMetrics(data);
    packetCount++;
    if (packetCount <= 3 || packetCount % 30 === 0) {
      const parts = [];
      if (data.power != null) parts.push(`파워 ${data.power}W`);
      if (data.speed != null) parts.push(`속도 ${data.speed.toFixed(1)}`);
      if (data.cadence != null) parts.push(`케이던스 ${Math.round(data.cadence)}`);
      if (data.hr != null) parts.push(`심박 ${data.hr}`);
      log(`데이터 #${packetCount}: ${parts.join(', ') || '(값 없음)'}`);
    }
  } catch (e) {
    log('데이터 해석 오류: ' + e.message, true);
  }
}

async function keepScreenOn() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      log('화면 꺼짐 방지 켬');
    }
  } catch (e) { log('화면 꺼짐 방지 실패(무시해도 됨): ' + e.message); }
}

function friendlyError(e) {
  return e.name === 'NotFoundError'
    ? '기기 선택을 취소했거나 기기를 찾지 못했습니다. 전원과 다른 앱(Zwift 등)의 연결을 확인하세요.'
    : e.message;
}

// --- 트레이너 연결 ---
async function connectTrainer() {
  setStatus('busy', '트레이너 선택 중…');
  ui.connectBtn.disabled = true;
  try {
    trainer = await navigator.bluetooth.requestDevice({
      filters: [{ services: [FTMS_SERVICE] }, { services: [CPS_SERVICE] }],
      optionalServices: [FTMS_SERVICE, CPS_SERVICE, 0x1816, HR_SERVICE, 0x180a, 0x180f],
    });
    log(`선택한 트레이너: ${trainer.name || '(이름 없음)'}`);
    trainer.addEventListener('gattserverdisconnected', onTrainerDisconnected);

    setStatus('busy', '연결 중…');
    const server = await trainer.gatt.connect();
    log('GATT 연결 성공');

    const services = await server.getPrimaryServices();
    const found = services.map((s) => {
      const id = shortUuid(s.uuid);
      return SERVICE_NAMES[id] ? `${SERVICE_NAMES[id]} (${hex(id)})` : s.uuid;
    });
    log('찾은 서비스: ' + found.join(', '));
    const has = (id) => services.some((s) => shortUuid(s.uuid) === id);

    let protocol;
    if (has(FTMS_SERVICE)) {
      const ch = await (await server.getPrimaryService(FTMS_SERVICE)).getCharacteristic(INDOOR_BIKE_DATA);
      ch.addEventListener('characteristicvaluechanged', (e) => onTrainerData('ftms', e));
      await ch.startNotifications();
      protocol = 'FTMS · 저항 제어 가능';
    } else if (has(CPS_SERVICE)) {
      const ch = await (await server.getPrimaryService(CPS_SERVICE)).getCharacteristic(CPS_MEASUREMENT);
      ch.addEventListener('characteristicvaluechanged', (e) => onTrainerData('cps', e));
      await ch.startNotifications();
      protocol = 'Cycling Power · 파워/케이던스만';
      showMetrics({ speed: null });
    } else {
      throw new Error('FTMS도 Cycling Power도 없는 기기입니다.');
    }

    ui.deviceName.textContent = trainer.name || '(이름 없음)';
    ui.protocol.textContent = protocol;
    setStatus('ok', '연결됨 · 페달을 돌려 보세요');
    log('트레이너 알림 수신 시작: ' + protocol);
    keepScreenOn();
  } catch (e) {
    log('트레이너 연결 실패: ' + friendlyError(e), true);
    setStatus('error', '연결 실패');
    if (trainer && trainer.gatt.connected) trainer.gatt.disconnect();
  }
  updateButtons();
}

function onTrainerDisconnected() {
  log('트레이너 연결이 끊어졌습니다.', true);
  setStatus('idle', '연결 안 됨');
  showMetrics({ power: null, speed: null, cadence: null });
  if (!(hrDevice && hrDevice.gatt.connected)) showMetrics({ hr: null });
  ui.deviceName.textContent = '-';
  ui.protocol.textContent = '-';
  lastCrank = null;
  updateButtons();
}

// --- 심박계 연결 ---
async function connectHr() {
  if (hrDevice && hrDevice.gatt.connected) { hrDevice.gatt.disconnect(); return; }
  try {
    hrDevice = await navigator.bluetooth.requestDevice({ filters: [{ services: [HR_SERVICE] }] });
    log(`선택한 심박계: ${hrDevice.name || '(이름 없음)'}`);
    hrDevice.addEventListener('gattserverdisconnected', onHrDisconnected);
    const server = await hrDevice.gatt.connect();
    const ch = await (await server.getPrimaryService(HR_SERVICE)).getCharacteristic(HR_MEASUREMENT);
    ch.addEventListener('characteristicvaluechanged', (e) => showMetrics(parseHeartRate(e.target.value)));
    await ch.startNotifications();
    ui.hrSource.textContent = hrDevice.name || '심박계';
    ui.hrBtn.textContent = '심박계 끊기';
    log('심박 수신 시작');
    keepScreenOn();
  } catch (e) {
    log('심박계 연결 실패: ' + friendlyError(e), true);
  }
  updateButtons();
}

function onHrDisconnected() {
  log('심박계 연결이 끊어졌습니다.', true);
  showMetrics({ hr: null });
  ui.hrSource.textContent = '-';
  ui.hrBtn.textContent = '심박계 연결';
  updateButtons();
}

function disconnectAll() {
  if (trainer && trainer.gatt.connected) trainer.gatt.disconnect();
  if (hrDevice && hrDevice.gatt.connected) hrDevice.gatt.disconnect();
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}

ui.connectBtn.addEventListener('click', connectTrainer);
ui.hrBtn.addEventListener('click', connectHr);
ui.disconnectBtn.addEventListener('click', disconnectAll);
ui.clearLog.addEventListener('click', () => { ui.log.innerHTML = ''; });

checkSupport();
