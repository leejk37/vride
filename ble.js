// vride 블루투스 모듈 — 1단계 연결 테스트(test.js)의 연결·해석 코드를 그대로 가져와 라이딩 화면에서 쓰게 만든 것
// 트레이너: FTMS(0x1826) 우선, 없으면 Cycling Power(0x1818)
// 심박: 심박계(0x180D) 따로 연결, 또는 트레이너가 FTMS로 중계하는 심박
// 경사: FTMS 기기가 실내 자전거 시뮬레이션을 지원하면 Control Point(0x2AD9)로 경사를 보냄

const BLE = (() => {
  const FTMS_SERVICE = 0x1826, INDOOR_BIKE_DATA = 0x2ad2, FTMS_FEATURE = 0x2acc, FTMS_CONTROL = 0x2ad9;
  const CPS_SERVICE = 0x1818, CPS_MEASUREMENT = 0x2a63;
  const HR_SERVICE = 0x180d, HR_MEASUREMENT = 0x2a37;
  const SERVICE_NAMES = {
    0x1826: 'Fitness Machine (FTMS)', 0x1818: 'Cycling Power', 0x1816: 'Cycling Speed & Cadence',
    0x180d: 'Heart Rate', 0x180a: 'Device Information', 0x180f: 'Battery',
  };

  // 최신 값 (lastAt: 마지막으로 파워를 받은 시각)
  const state = {
    trainer: null, hrDevice: null, protocol: null, control: null, canSimulate: false,
    power: 0, cadence: null, hr: null, lastAt: 0,
  };
  let lastCrank = null;
  let onLog = () => {}, onChange = () => {};

  // --- FTMS 제어 명령: 한 번에 하나씩 보내고 트레이너의 대답(0x80)을 기다림 ---
  // 명령이 겹치면 크롬이 「이미 진행 중」 오류로 버려서, 경사 명령이 빠지고 트레이너가 앞 모드(ERG 등)에 머무는 일이 있었음
  const CP_RESULT = { 1: '성공', 2: '지원하지 않는 명령', 3: '잘못된 값', 4: '실패', 5: '제어 권한 없음' };
  let cpWaiter = null, cpBusy = false, pendingGrade = null, gradeFails = 0;
  function onControlResponse(e) {
    const dv = e.target.value;
    if (dv.getUint8(0) !== 0x80 || !cpWaiter) return;
    const w = cpWaiter; cpWaiter = null;
    w({ op: dv.getUint8(1), result: dv.getUint8(2) });
  }
  async function cpSend(bytes) {
    const ch = state.control;
    if (!ch) throw new Error('제어 연결 없음');
    const answer = new Promise((res) => {
      cpWaiter = res;
      setTimeout(() => { if (cpWaiter === res) { cpWaiter = null; res({ op: bytes[0], result: 0 }); } }, 2000);   // 0 = 대답 없음
    });
    await ch.writeValue(bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes));
    return answer;
  }
  function gradeBytes(gradePct) {
    const dv = new DataView(new ArrayBuffer(7));
    dv.setUint8(0, 0x11);
    dv.setInt16(1, 0, true);                              // 바람 0
    dv.setInt16(3, Math.round(gradePct * 100), true);     // 경사, 0.01% 단위
    dv.setUint8(5, 40);                                   // 구름저항 0.004
    dv.setUint8(6, 51);                                   // 공기저항 0.51 kg/m
    return dv.buffer;
  }
  // 연결할 때: 제어 요청 → 초기화(앞 앱이 남긴 ERG 목표 파워를 지움) → 다시 제어 요청 → 시작 → 경사 0%(시뮬레이션 모드로 전환)
  async function takeControl() {
    let r = await cpSend([0x00]);
    if (r.result === 5) throw new Error('다른 앱(Zwift·MyWhoosh·제조사 앱 등)이 트레이너를 잡고 있습니다. 그 앱을 완전히 끄고 다시 연결하세요.');
    r = await cpSend([0x01]);
    onLog(`트레이너 초기화(앞 모드 지우기): ${CP_RESULT[r.result] || '대답 없음'}`);
    await cpSend([0x00]);                                 // 초기화하면 제어 권한이 풀리는 기기가 있어 다시 요청
    await cpSend([0x07]);
    r = await cpSend(gradeBytes(0));
    if (r.result !== 1 && r.result !== 0) throw new Error('경사(시뮬레이션) 명령을 받지 않습니다: ' + (CP_RESULT[r.result] || r.result));
  }

  const hex = (n) => '0x' + n.toString(16).padStart(4, '0');
  const shortUuid = (uuid) => parseInt(uuid.slice(4, 8), 16);
  const hrDeviceOn = () => state.hrDevice && state.hrDevice.gatt.connected;

  // --- FTMS Indoor Bike Data(0x2AD2) ---
  function parseIndoorBikeData(dv) {
    let i = 0;
    const flags = dv.getUint16(i, true); i += 2;
    const out = {};
    if (!(flags & 0x0001)) { out.speed = dv.getUint16(i, true) / 100; i += 2; }
    if (flags & 0x0002) i += 2;
    if (flags & 0x0004) { out.cadence = dv.getUint16(i, true) / 2; i += 2; }
    if (flags & 0x0008) i += 2;
    if (flags & 0x0010) i += 3;
    if (flags & 0x0020) i += 2;
    if (flags & 0x0040) { out.power = dv.getInt16(i, true); i += 2; }
    if (flags & 0x0080) i += 2;
    if (flags & 0x0100) i += 5;
    if (flags & 0x0200) { out.hr = dv.getUint8(i); i += 1; }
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

  function parseHeartRate(dv) {
    const flags = dv.getUint8(0);
    return { hr: (flags & 0x01) ? dv.getUint16(1, true) : dv.getUint8(1) };
  }

  function onTrainerData(kind, event) {
    try {
      const d = kind === 'ftms' ? parseIndoorBikeData(event.target.value) : parseCyclingPower(event.target.value);
      if (d.power != null) { state.power = Math.max(0, d.power); state.lastAt = Date.now(); }
      if (d.cadence != null) state.cadence = d.cadence;
      if (d.hr != null && !hrDeviceOn()) state.hr = d.hr;
    } catch (e) { onLog('데이터 해석 오류: ' + e.message, true); }
  }

  function friendlyError(e) {
    return e.name === 'NotFoundError'
      ? '기기 선택을 취소했거나 기기를 찾지 못했습니다. 전원과 다른 앱(Zwift 등)의 연결을 확인하세요.'
      : e.message;
  }

  // 연결된 트레이너에서 서비스를 찾아 알림을 켬 (처음 연결과 다시 연결에 같이 씀)
  async function setupTrainer(wantSimulation) {
    const server = await state.trainer.gatt.connect();
    onLog('GATT 연결 성공');
    const services = await server.getPrimaryServices();
    onLog('찾은 서비스: ' + services.map((s) => {
      const id = shortUuid(s.uuid);
      return SERVICE_NAMES[id] ? `${SERVICE_NAMES[id]} (${hex(id)})` : s.uuid;
    }).join(', '));
    const has = (id) => services.some((s) => shortUuid(s.uuid) === id);

    state.control = null; state.canSimulate = false; lastCrank = null;
    if (has(FTMS_SERVICE)) {
      const svc = await server.getPrimaryService(FTMS_SERVICE);
      const ch = await svc.getCharacteristic(INDOOR_BIKE_DATA);
      ch.addEventListener('characteristicvaluechanged', (e) => onTrainerData('ftms', e));
      await ch.startNotifications();
      state.protocol = 'FTMS';
      try {   // 목표 설정 기능의 13번째 비트 = 실내 자전거 시뮬레이션(경사) 지원
        const feat = await (await svc.getCharacteristic(FTMS_FEATURE)).readValue();
        state.canSimulate = ((feat.getUint32(4, true) >> 13) & 1) === 1;
      } catch (e) { onLog('기능 정보를 읽지 못했습니다(무시해도 됨): ' + e.message); }
      // 기능 정보에 경사 지원이 안 적혀 있어도 한 번 시도 (적어 두지 않는 기기가 있고, 초기화만 돼도 남은 ERG가 풀림)
      if (wantSimulation) {
        if (!state.canSimulate) onLog('기능 정보에 경사 지원이 없지만 한 번 시도해 봅니다.');
        try {
          state.control = await svc.getCharacteristic(FTMS_CONTROL);
          state.control.removeEventListener('characteristicvaluechanged', onControlResponse);
          state.control.addEventListener('characteristicvaluechanged', onControlResponse);
          await state.control.startNotifications();
          cpBusy = false; pendingGrade = null; gradeFails = 0;
          await takeControl();
          onLog('경사 저항 조절 준비 완료 (시뮬레이션 모드)');
        } catch (e) { state.control = null; onLog('경사 저항 조절을 쓸 수 없습니다: ' + e.message, true); }
      }
    } else if (has(CPS_SERVICE)) {
      const ch = await (await server.getPrimaryService(CPS_SERVICE)).getCharacteristic(CPS_MEASUREMENT);
      ch.addEventListener('characteristicvaluechanged', (e) => onTrainerData('cps', e));
      await ch.startNotifications();
      state.protocol = 'Cycling Power';
    } else {
      throw new Error('FTMS도 Cycling Power도 없는 기기입니다.');
    }
    onLog(`트레이너 알림 수신 시작: ${state.protocol}${state.control ? ' · 경사 조절' : ''}`);
    onChange();
  }

  async function connectTrainer(wantSimulation) {
    try {
      state.trainer = await navigator.bluetooth.requestDevice({
        filters: [{ services: [FTMS_SERVICE] }, { services: [CPS_SERVICE] }],
        optionalServices: [FTMS_SERVICE, CPS_SERVICE, 0x1816, HR_SERVICE, 0x180a, 0x180f],
      });
      onLog(`선택한 트레이너: ${state.trainer.name || '(이름 없음)'}`);
      state.trainer.addEventListener('gattserverdisconnected', () => onTrainerDisconnected(wantSimulation));
      await setupTrainer(wantSimulation);
      return true;
    } catch (e) {
      onLog('트레이너 연결 실패: ' + friendlyError(e), true);
      if (state.trainer && state.trainer.gatt.connected) state.trainer.gatt.disconnect();
      onChange();
      return false;
    }
  }

  // 끊기면 5번까지 자동으로 다시 연결
  async function onTrainerDisconnected(wantSimulation) {
    onLog('트레이너 연결이 끊어졌습니다. 다시 연결하는 중…', true);
    state.power = 0; state.cadence = null; state.control = null;
    onChange();
    for (let n = 1; n <= 5; n++) {
      await new Promise((r) => setTimeout(r, 2000));
      try { await setupTrainer(wantSimulation); onLog(`다시 연결됨 (${n}번째 시도)`); return; }
      catch (e) { onLog(`다시 연결 실패 ${n}/5: ${e.message}`, true); }
    }
    onChange();
  }

  async function connectHr() {
    if (hrDeviceOn()) { state.hrDevice.gatt.disconnect(); return; }
    try {
      state.hrDevice = await navigator.bluetooth.requestDevice({ filters: [{ services: [HR_SERVICE] }] });
      onLog(`선택한 심박계: ${state.hrDevice.name || '(이름 없음)'}`);
      state.hrDevice.addEventListener('gattserverdisconnected', () => {
        onLog('심박계 연결이 끊어졌습니다.', true); state.hr = null; onChange();
      });
      const server = await state.hrDevice.gatt.connect();
      const ch = await (await server.getPrimaryService(HR_SERVICE)).getCharacteristic(HR_MEASUREMENT);
      ch.addEventListener('characteristicvaluechanged', (e) => { state.hr = parseHeartRate(e.target.value).hr; });
      await ch.startNotifications();
      onLog('심박 수신 시작');
    } catch (e) { onLog('심박계 연결 실패: ' + friendlyError(e), true); }
    onChange();
  }

  // 경사(%)를 트레이너로 보냄 (FTMS 실내 자전거 시뮬레이션 0x11)
  // 앞 명령이 끝나기 전에 새 경사가 오면 가장 최근 값 하나만 남겨 두었다가 이어서 보냄
  async function sendGrade(gradePct) {
    if (!state.control) return;
    pendingGrade = gradePct;
    if (cpBusy) return;
    cpBusy = true;
    try {
      while (pendingGrade != null && state.control) {
        const g = pendingGrade; pendingGrade = null;
        let r;
        try { r = await cpSend(gradeBytes(g)); } catch (e) { r = { result: -1, msg: e.message }; }
        if (r.result === 1 || r.result === 0) { gradeFails = 0; continue; }
        gradeFails++;
        if (r.result === 5) {   // 제어 권한을 잃음(다른 앱이 가져갔거나 트레이너가 풀어 버림) → 다시 잡기
          onLog('트레이너 제어 권한을 잃어 다시 요청합니다.', true);
          try { await takeControl(); onLog('제어 권한을 다시 잡았습니다.'); } catch (e) { onLog(e.message, true); }
        } else if (gradeFails === 3) {
          onLog('경사 명령이 계속 실패합니다: ' + (r.msg || CP_RESULT[r.result] || r.result), true);
        }
      }
    } finally { cpBusy = false; }
  }

  return {
    state, connectTrainer, connectHr, sendGrade,
    trainerOn: () => !!(state.trainer && state.trainer.gatt.connected),
    hrDeviceOn,
    onLog: (fn) => { onLog = fn; },
    onChange: (fn) => { onChange = fn; },
  };
})();
