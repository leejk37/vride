// vride 1단계: 스마트 트레이너 연결 테스트
// FTMS(0x1826)를 우선 쓰고, 없으면 Cycling Power(0x1818)로 파워·케이던스만 읽는다.

const FTMS_SERVICE = 0x1826;
const INDOOR_BIKE_DATA = 0x2ad2;
const CPS_SERVICE = 0x1818;
const CPS_MEASUREMENT = 0x2a63;

const SERVICE_NAMES = {
  0x1826: 'Fitness Machine (FTMS)',
  0x1818: 'Cycling Power',
  0x1816: 'Cycling Speed & Cadence',
  0x180a: 'Device Information',
  0x180f: 'Battery',
};

const $ = (id) => document.getElementById(id);
const ui = {
  status: $('status'), statusText: $('statusText'), support: $('support'),
  connectBtn: $('connectBtn'), disconnectBtn: $('disconnectBtn'),
  deviceBox: $('deviceBox'), deviceName: $('deviceName'), protocol: $('protocol'), services: $('services'),
  speed: $('speed'), power: $('power'), cadence: $('cadence'),
  log: $('log'), clearLog: $('clearLog'),
};

let device = null;
let wakeLock = null;
let lastCrank = null; // Cycling Power 케이던스 계산용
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

function showMetrics({ speed, power, cadence }) {
  if (speed !== undefined) ui.speed.textContent = speed === null ? '--' : speed.toFixed(1);
  if (power !== undefined) ui.power.textContent = power === null ? '--' : Math.round(power);
  if (cadence !== undefined) ui.cadence.textContent = cadence === null ? '--' : Math.round(cadence);
}

function hex(n) { return '0x' + n.toString(16).padStart(4, '0'); }

// --- 브라우저 지원 확인 ---
function checkSupport() {
  const problems = [];
  if (!window.isSecureContext) problems.push('이 주소는 HTTPS가 아닙니다. 블루투스는 https:// 주소에서만 동작합니다.');
  if (!navigator.bluetooth) problems.push('이 브라우저는 블루투스 연결을 지원하지 않습니다. 윈도우 PC나 안드로이드 태블릿의 <b>크롬</b> 또는 <b>엣지</b>로 열어 주세요. (아이패드·사파리·파이어폭스는 지원하지 않습니다.)');
  if (problems.length) {
    ui.support.innerHTML = problems.join('<br>');
    ui.support.hidden = false;
    ui.connectBtn.disabled = true;
    log('지원 확인 실패: ' + problems.join(' / ').replace(/<[^>]+>/g, ''), true);
    return false;
  }
  log('브라우저 지원 확인 완료 (블루투스 사용 가능)');
  return true;
}

// --- FTMS Indoor Bike Data(0x2AD2) 해석 ---
function parseIndoorBikeData(dv) {
  let i = 0;
  const flags = dv.getUint16(i, true); i += 2;
  const out = {};
  if (!(flags & 0x0001)) { out.speed = dv.getUint16(i, true) / 100; i += 2; } // bit0=0 이면 순간 속도 있음
  if (flags & 0x0002) { i += 2; }                                            // 평균 속도
  if (flags & 0x0004) { out.cadence = dv.getUint16(i, true) / 2; i += 2; }  // 순간 케이던스 (0.5rpm 단위)
  if (flags & 0x0008) { i += 2; }                                            // 평균 케이던스
  if (flags & 0x0010) { i += 3; }                                            // 총 거리
  if (flags & 0x0020) { i += 2; }                                            // 저항 단계
  if (flags & 0x0040) { out.power = dv.getInt16(i, true); i += 2; }         // 순간 파워
  return out;
}

// --- Cycling Power Measurement(0x2A63) 해석 ---
function parseCyclingPower(dv) {
  let i = 0;
  const flags = dv.getUint16(i, true); i += 2;
  const out = { power: dv.getInt16(i, true), speed: null };
  i += 2;
  if (flags & 0x0001) i += 1;      // 페달 파워 밸런스
  if (flags & 0x0004) i += 2;      // 누적 토크
  if (flags & 0x0010) i += 6;      // 바퀴 회전 데이터
  if (flags & 0x0020) {            // 크랭크 회전 데이터 → 케이던스
    const revs = dv.getUint16(i, true);
    const time = dv.getUint16(i + 2, true); // 1/1024초 단위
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

function onData(kind, event) {
  const dv = event.target.value;
  try {
    const data = kind === 'ftms' ? parseIndoorBikeData(dv) : parseCyclingPower(dv);
    showMetrics(data);
    packetCount++;
    if (packetCount <= 3 || packetCount % 30 === 0) {
      const parts = [];
      if (data.speed != null) parts.push(`속도 ${data.speed.toFixed(1)}`);
      if (data.power != null) parts.push(`파워 ${data.power}W`);
      if (data.cadence != null) parts.push(`케이던스 ${Math.round(data.cadence)}`);
      log(`데이터 #${packetCount}: ${parts.join(', ') || '(값 없음)'}`);
    }
  } catch (e) {
    log('데이터 해석 오류: ' + e.message, true);
  }
}

async function keepScreenOn() {
  try {
    if ('wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      log('화면 꺼짐 방지 켬');
    }
  } catch (e) { log('화면 꺼짐 방지 실패(무시해도 됨): ' + e.message); }
}

async function connect() {
  setStatus('busy', '기기 선택 중…');
  ui.connectBtn.disabled = true;
  try {
    device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [FTMS_SERVICE] }, { services: [CPS_SERVICE] }],
      optionalServices: [FTMS_SERVICE, CPS_SERVICE, 0x1816, 0x180a, 0x180f],
    });
    log(`선택한 기기: ${device.name || '(이름 없음)'}`);
    device.addEventListener('gattserverdisconnected', onDisconnected);

    setStatus('busy', '연결 중…');
    const server = await device.gatt.connect();
    log('GATT 연결 성공');

    const services = await server.getPrimaryServices();
    const found = services.map((s) => {
      const short = parseInt(s.uuid.slice(4, 8), 16);
      return SERVICE_NAMES[short] ? `${SERVICE_NAMES[short]} (${hex(short)})` : s.uuid;
    });
    log('찾은 서비스: ' + found.join(', '));

    const has = (uuid) => services.some((s) => parseInt(s.uuid.slice(4, 8), 16) === uuid);
    let protocol;
    if (has(FTMS_SERVICE)) {
      const svc = await server.getPrimaryService(FTMS_SERVICE);
      const ch = await svc.getCharacteristic(INDOOR_BIKE_DATA);
      ch.addEventListener('characteristicvaluechanged', (e) => onData('ftms', e));
      await ch.startNotifications();
      protocol = 'FTMS (속도·파워·케이던스, 저항 제어 가능)';
    } else if (has(CPS_SERVICE)) {
      const svc = await server.getPrimaryService(CPS_SERVICE);
      const ch = await svc.getCharacteristic(CPS_MEASUREMENT);
      ch.addEventListener('characteristicvaluechanged', (e) => onData('cps', e));
      await ch.startNotifications();
      protocol = 'Cycling Power (파워·케이던스만, 저항 제어 불가)';
      showMetrics({ speed: null });
    } else {
      throw new Error('FTMS도 Cycling Power도 없는 기기입니다.');
    }

    ui.deviceName.textContent = device.name || '(이름 없음)';
    ui.protocol.textContent = protocol;
    ui.services.textContent = found.length + '개';
    ui.deviceBox.hidden = false;
    ui.disconnectBtn.disabled = false;
    setStatus('ok', '연결됨 · 페달을 돌려 보세요');
    log('알림 수신 시작: ' + protocol);
    keepScreenOn();
  } catch (e) {
    const msg = e.name === 'NotFoundError'
      ? '기기 선택을 취소했거나 트레이너를 찾지 못했습니다. 트레이너 전원과 다른 앱(Zwift 등)의 연결을 확인하세요.'
      : e.message;
    log('연결 실패: ' + msg, true);
    setStatus('error', '연결 실패');
    ui.connectBtn.disabled = false;
    if (device && device.gatt.connected) device.gatt.disconnect();
  }
}

function onDisconnected() {
  log('트레이너 연결이 끊어졌습니다.', true);
  setStatus('idle', '연결 안 됨');
  ui.connectBtn.disabled = false;
  ui.disconnectBtn.disabled = true;
  showMetrics({ speed: null, power: null, cadence: null });
  lastCrank = null;
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}

function disconnect() {
  if (device && device.gatt.connected) device.gatt.disconnect();
}

ui.connectBtn.addEventListener('click', connect);
ui.disconnectBtn.addEventListener('click', disconnect);
ui.clearLog.addEventListener('click', () => { ui.log.innerHTML = ''; });

checkSupport();
