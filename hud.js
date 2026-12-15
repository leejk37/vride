// vride 주행 HUD: 왼쪽 위 파워 패널, 가운데 위 주행 정보, 오른쪽 위 미니맵·고도 그래프, 아래 진행 막대

const HUD = (() => {
  const $ = (id) => document.getElementById(id);
  const NS = 'http://www.w3.org/2000/svg';
  const PRO_W = 300, PRO_H = 56;
  const MAP_ZOOM = 16;             // 지도 확대 정도 (내 주변 약 1 km, 앞쪽 퀴즈 지점이 보이게)
  let place = '', bannerTimer = null, quizPins = {}, quizTicks = {};
  let T = null, L = 1, map = null, layers = [], doneLine = null, me = null, latlngs = [], gradeShown = 0;

  const svgEl = (tag, attrs) => {
    const el = document.createElementNS(NS, tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  };
  const fmtDist = (m) => (m >= 1000 ? (m / 1000).toFixed(2) : Math.round(m).toString());
  const distUnit = (m) => (m >= 1000 ? 'km' : 'm');
  const fmtTime = (s) => {
    s = Math.floor(s);
    const h = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
  };

  // 출발 전에 한 번: 지도와 고도 그래프를 그림
  function setup(track, length, name) {
    T = track; L = length || 1; gradeShown = 0; place = '';
    $('hPlace').hidden = true; $('placeBanner').classList.remove('on');
    $('hName').textContent = name;
    $('hTotal').textContent = `${fmtDist(L)} ${distUnit(L)}`;

    // 미니맵: 실제 지도 위에 코스를 그리고 내 위치를 따라감 (Leaflet + OpenStreetMap)
    const box = $('hMapBox');
    box.hidden = !(T && T.hasMap);
    if (T && T.hasMap && window.L) {
      const { lat, lon } = T.samples;
      latlngs = lat.map((la, i) => [la, lon[i]]);
      if (!map) {
        map = window.L.map('hMap', {
          zoomControl: false, attributionControl: true, dragging: false, scrollWheelZoom: false,
          doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, fadeAnimation: false,
        });
        map.attributionControl.setPrefix(false);
        setBase(currentBase());
      }
      layers.forEach((l) => l.remove());
      const casing = window.L.polyline(latlngs, { color: '#05070D', weight: 10, opacity: 0.55, interactive: false });
      const route = window.L.polyline(latlngs, { color: '#00B8D9', weight: 6, opacity: 0.9, interactive: false });
      doneLine = window.L.polyline([latlngs[0]], { color: '#7ED321', weight: 7, opacity: 1, interactive: false });
      const start = window.L.circleMarker(latlngs[0], { radius: 5, color: '#05070D', weight: 2, fillColor: '#B8FF3C', fillOpacity: 1, interactive: false });
      const finish = window.L.circleMarker(latlngs[latlngs.length - 1], { radius: 6, color: '#FF4D5E', weight: 3, fillColor: '#fff', fillOpacity: 1, interactive: false });
      me = window.L.circleMarker(latlngs[0], { radius: 10, color: '#fff', weight: 3, fillColor: '#00E5FF', fillOpacity: 1, interactive: false, className: 'me-dot' });
      layers = [casing, route, doneLine, start, finish, me];
      layers.forEach((l) => l.addTo(map));
      map.setView(latlngs[0], MAP_ZOOM, { animate: false });
      setTimeout(() => { map.invalidateSize(); map.setView(latlngs[0], MAP_ZOOM, { animate: false }); }, 50);
    }

    // 고도 그래프 (경로 자료가 없으면 평평한 선)
    const pro = $('hProfile');
    pro.innerHTML = '';
    const d = T ? T.samples.d : [0, L], e = T ? T.samples.ele : [0, 0];
    const eMin = Math.min(...e), eMax = Math.max(...e), span = Math.max(eMax - eMin, 15);
    const px = (x) => (x / L) * PRO_W, py = (y) => PRO_H - 6 - ((y - eMin) / span) * (PRO_H - 14);
    const line = d.map((x, i) => `${px(x).toFixed(1)},${py(e[i]).toFixed(1)}`).join(' ');
    pro.append(
      svgEl('polygon', { points: `0,${PRO_H} ${line} ${PRO_W},${PRO_H}`, class: 'ele-fill' }),
      svgEl('polyline', { points: line, class: 'ele-line' }),
      svgEl('rect', { x: 0, y: 0, width: 0, height: PRO_H, class: 'ele-done', id: 'hProDone' }),
      svgEl('line', { x1: 0, x2: 0, y1: 0, y2: PRO_H, class: 'ele-marker', id: 'hProMark' }),
    );
    $('hEleRange').textContent = T && T.hasEle ? `${Math.round(eMin)}–${Math.round(eMax)} m` : '';
  }

  // ── 지도 종류 ──
  // 키가 필요 없는 지도 2개 + config.js에 키를 넣으면 쓸 수 있는 지도
  const OSM_ATTR = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
  function mapTypes() {
    const C = window.CONFIG || {}, list = [];
    list.push({ id: 'osm', name: '일반 지도', layers: [['https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: OSM_ATTR }]] });
    list.push({ id: 'sat', name: '위성 사진', layers: [['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, attribution: 'Tiles © Esri — Esri, Maxar, Earthstar Geographics' }]] });
    if (C.VWORLD_KEY) {
      const k = encodeURIComponent(C.VWORLD_KEY), at = '© <a href="https://www.vworld.kr">VWorld</a> 국토교통부';
      list.push({ id: 'vsat', name: '브이월드 위성(지명)', layers: [
        [`https://api.vworld.kr/req/wmts/1.0.0/${k}/Satellite/{z}/{y}/{x}.jpeg`, { maxZoom: 19, attribution: at }],
        [`https://api.vworld.kr/req/wmts/1.0.0/${k}/Hybrid/{z}/{y}/{x}.png`, { maxZoom: 19 }]] });
      list.push({ id: 'vbase', name: '브이월드 일반', layers: [[`https://api.vworld.kr/req/wmts/1.0.0/${k}/Base/{z}/{y}/{x}.png`, { maxZoom: 19, attribution: at }]] });
    }
    if (C.CARTO_KEY) {
      list.push({ id: 'carto', name: 'CARTO 지도', layers: [[`https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(C.CARTO_KEY)}`,
        { maxZoom: 19, attribution: OSM_ATTR + ' © <a href="https://carto.com/attributions">CARTO</a>' }]] });
    }
    return list;
  }
  function currentBase() {
    let id = 'osm';
    try { id = localStorage.getItem('vride.map') || 'osm'; } catch (e) {}
    return mapTypes().some((m) => m.id === id) ? id : 'osm';
  }
  let baseLayers = [];
  function setBase(id) {
    const t = mapTypes().find((m) => m.id === id) || mapTypes()[0];
    try { localStorage.setItem('vride.map', t.id); } catch (e) {}
    if (!map) return t.id;
    baseLayers.forEach((l) => l.remove());
    baseLayers = t.layers.map(([url, opt]) => window.L.tileLayer(url, opt).addTo(map));
    baseLayers.forEach((l) => l.bringToBack());
    const btn = document.getElementById('hMapType');
    if (btn) btn.textContent = `🗺 ${t.name}`;
    return t.id;
  }
  // 주행 중 지도 왼쪽 위 버튼(또는 키보드 M)으로 다음 지도로
  function nextBase() {
    const list = mapTypes(), i = list.findIndex((m) => m.id === currentBase());
    return setBase(list[(i + 1) % list.length].id);
  }
  document.addEventListener('keydown', (e) => { if ((e.key === 'm' || e.key === 'M') && map && document.querySelector('#scrRide.on')) nextBase(); });

  // 퀴즈 지점: 지도에는 노란 「?」 핀, 고도 그래프에는 노란 표시. 풀고 나면 맞으면 초록 ✓, 틀리면 회색 ✕
  function setQuizSpots(spots) {
    Object.values(quizPins).forEach((m) => m.remove());   // 핀과 반경 원
    quizPins = {}; quizTicks = {};
    $('hProfile').querySelectorAll('.quiz-tick').forEach((e) => e.remove());
    for (const q of spots) {
      if (map && window.L) {
        const ring = window.L.circle([q.lat, q.lng], { radius: q.radius, color: '#FFC93C', weight: 2, opacity: q.onCourse ? 0.9 : 0.5,
          fillOpacity: q.onCourse ? 0.12 : 0.04, dashArray: q.onCourse ? null : '6 6', interactive: false }).addTo(map);
        const pin = window.L.marker([q.lat, q.lng], {
          interactive: false, keyboard: false, zIndexOffset: 500,
          icon: window.L.divIcon({ className: `quiz-pin${q.onCourse ? '' : ' off'}`, html: '<b>?</b>', iconSize: [30, 30], iconAnchor: [15, 15] }),
        }).addTo(map);
        quizPins[q.id] = pin;
        quizPins[q.id + ':ring'] = ring;
      }
      if (!q.onCourse) continue;
      const x = (q.d / L) * PRO_W;
      const tick = svgEl('g', { class: 'quiz-tick' });
      tick.append(svgEl('line', { x1: x, x2: x, y1: 0, y2: PRO_H, class: 'quiz-tick-line' }),
        svgEl('circle', { cx: x, cy: 7, r: 6, class: 'quiz-tick-dot' }));
      $('hProfile').append(tick);
      quizTicks[q.id] = tick;
    }
  }
  function quizDone(id, ok) {
    const pin = quizPins[id];
    if (pin && pin.setIcon) pin.setIcon(window.L.divIcon({ className: `quiz-pin ${ok ? 'ok' : 'no'}`, html: `<b>${ok ? '✓' : '✕'}</b>`, iconSize: [30, 30], iconAnchor: [15, 15] }));
    if (quizTicks[id]) quizTicks[id].classList.add(ok ? 'ok' : 'no');
  }

  // 0.25초마다
  function update(v) {
    fitHud();
    setGauge(v.power);
    $('hPower').textContent = Math.round(v.power);
    $('hWkg').textContent = v.wkg.toFixed(1);
    $('hCad').textContent = v.cad == null ? '--' : Math.round(v.cad);
    $('hHr').textContent = v.hr ? v.hr : '--';

    $('hSpeed').textContent = Math.round(v.speed);
    $('hDist').textContent = (v.distance / 1000).toFixed(1);   // 화면 가운데 거리는 늘 km (m는 너무 자주 바뀜)
    $('hGain').textContent = Math.round(v.gain);
    $('hTime').textContent = fmtTime(v.seconds);

    const left = Math.max(0, v.length - v.distance);
    // 다음 퀴즈까지 남은 거리
    const nq = v.nextQuiz;
    $('hNextQuiz').hidden = !nq;
    if (nq) $('hNextQuizText').textContent = `${nq.place}까지 ${Math.max(0, (nq.d - v.distance) / 1000).toFixed(1)} km`;
    gradeShown += (v.grade - gradeShown) * 0.25;           // 숫자가 깜빡이지 않게 천천히 따라감
    const g = Math.abs(gradeShown) < 0.05 ? 0 : gradeShown;
    $('hGrade').textContent = `${g < 0 ? '−' : ''}${Math.abs(g).toFixed(1)}`;
    $('hGradeBox').dataset.level = g >= 7 ? 'hard' : g >= 3 ? 'mid' : g <= -2 ? 'down' : 'flat';
    $('hLeft').textContent = `${(left / 1000).toFixed(1)} km`;

    // 지나는 마을 이름: 바뀌면 화면 가운데에 잠깐 크게 알려 줌
    if (v.place && v.place !== place) {
      const first = !place;
      place = v.place;
      $('hPlaceName').textContent = place;
      $('hPlace').hidden = false;
      if (!first) {
        $('placeBannerName').textContent = place;
        $('placeBanner').classList.add('on');
        clearTimeout(bannerTimer);
        bannerTimer = setTimeout(() => $('placeBanner').classList.remove('on'), 3500);
      }
    }

    const frac = Math.min(1, v.distance / L);
    $('hBar').style.width = (frac * 100) + '%';
    $('hProDone').setAttribute('width', (frac * PRO_W).toFixed(1));
    $('hProMark').setAttribute('x1', (frac * PRO_W).toFixed(1));
    $('hProMark').setAttribute('x2', (frac * PRO_W).toFixed(1));
    if (T && T.hasMap && map) {
      const p = T.posAt(v.distance);
      const here = [p.lat, p.lon];
      me.setLatLng(here);
      const idx = Math.min(latlngs.length, Math.floor(v.distance / L * (latlngs.length - 1)) + 1);
      doneLine.setLatLngs(latlngs.slice(0, idx).concat([here]));
      map.setView(here, MAP_ZOOM, { animate: false });
    }
  }

  // ── 지도 보이기·숨기기: 지도+고도 → 고도만 → 모두 숨김(작은 버튼만) → 다시 처음. 버튼이나 키보드 H, PC에 기억 ──
  const VIEWS = ['full', 'elev', 'min'];
  const VIEW_LABEL = { full: '지도 숨기기', elev: '모두 숨기기', min: '🗺 지도 보기' };
  function setView(v) {
    if (!VIEWS.includes(v)) v = 'full';
    try { localStorage.setItem('vride.mapView', v); } catch (e) {}
    const box = document.getElementById('hudMap'), btn = document.getElementById('hMapView');
    if (box) box.dataset.view = v;
    if (btn) btn.textContent = VIEW_LABEL[v];
    if (v === 'full' && map) setTimeout(() => map.invalidateSize(), 50);   // 다시 보일 때 지도 크기 맞추기
    fitKey = ''; setTimeout(() => fitHud(true), 0);
    syncChips();
    return v;
  }
  function nextView() {
    const box = document.getElementById('hudMap');
    const cur = box ? box.dataset.view : 'full';
    return setView(VIEWS[(VIEWS.indexOf(cur) + 1) % VIEWS.length]);
  }
  {
    let v = 'full';
    try { v = localStorage.getItem('vride.mapView') || 'full'; } catch (e) {}
    setView(v);
    const btn = document.getElementById('hMapView');
    if (btn) btn.onclick = nextView;
    document.addEventListener('keydown', (e) => { if ((e.key === 'h' || e.key === 'H') && document.querySelector('#scrRide.on')) nextView(); });
  }

  // ── 아날로그 파워 계기판: 반원 0~400 W (넘으면 600 W까지 눈금이 늘어남), 색 띠 100 W마다, 바늘은 부드럽게 ──
  // 계기판(파워 패널)을 누르면 바늘 ↔ 숫자 계기판, PC에 기억 (vride.pwStyle)
  const G = { cx: 150, cy: 150, r: 118, max: 0 };
  const BANDS = [[0, 100, '#4DA3FF'], [100, 200, '#B6FF3B'], [200, 300, '#FFB020'], [300, Infinity, '#FF4D5E']];
  const gAng = (w) => Math.PI * (1 - Math.min(Math.max(w, 0), G.max) / G.max);   // 왼쪽 0 W → 오른쪽 최대
  const gPt = (w, r) => [G.cx + r * Math.cos(gAng(w)), G.cy - r * Math.sin(gAng(w))];
  function buildGauge(max) {
    G.max = max;
    const bands = $('gBands'), ticks = $('gTicks');
    if (!bands || !ticks) return;
    bands.innerHTML = ''; ticks.innerHTML = '';
    for (const [a, b0, col] of BANDS) {
      const b = Math.min(b0, max);
      if (a >= max) break;
      const [x1, y1] = gPt(a, G.r), [x2, y2] = gPt(b, G.r);
      bands.append(svgEl('path', { d: `M${x1.toFixed(1)},${y1.toFixed(1)} A${G.r},${G.r} 0 0 1 ${x2.toFixed(1)},${y2.toFixed(1)}`, stroke: col, class: 'g-band' }));
    }
    for (let w = 0; w <= max; w += 25) {
      const major = w % 100 === 0, [x1, y1] = gPt(w, G.r - 12), [x2, y2] = gPt(w, G.r - (major ? 26 : 19));
      ticks.append(svgEl('line', { x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1), class: major ? 'g-tick major' : 'g-tick' }));
      if (major) {
        const [tx, ty] = gPt(w, G.r - 40);
        const t = svgEl('text', { x: tx.toFixed(1), y: (ty + 5).toFixed(1), class: 'g-label' });
        t.textContent = w;
        ticks.append(t);
      }
    }
  }
  let gShown = -1;
  function setGauge(power) {
    if (!document.getElementById('hudPower') || !document.getElementById('hudPower').classList.contains('analog')) return;
    const p = Math.max(0, power || 0);
    if (!G.max || (p > G.max * 0.95 && G.max < 600)) buildGauge(p > 380 ? 600 : 400);
    const w = Math.round(p);
    if (w === gShown) return;
    gShown = w;
    $('gNeedle').style.transform = `rotate(${(-90 + 180 * Math.min(p, G.max) / G.max).toFixed(1)}deg)`;
    $('gPower').textContent = w;
    const band = BANDS.find(([a, b]) => p >= a && p < b) || BANDS[0];
    $('gPower').style.fill = band[2];
  }
  function setPwStyle(st) {
    const el = document.getElementById('hudPower');
    if (!el) return;
    el.classList.toggle('analog', st !== 'digital');
    try { localStorage.setItem('vride.pwStyle', st); } catch (e) {}
    gShown = -1;
    if (st !== 'digital') { buildGauge(400); setGauge(Number($('hPower').textContent) || 0); }
    fitKey = ''; setTimeout(() => fitHud(true), 0);
  }
  {
    let st = 'analog';
    try { st = localStorage.getItem('vride.pwStyle') || 'analog'; } catch (e) {}
    const el = document.getElementById('hudPower');
    if (el) el.onclick = () => setPwStyle(el.classList.contains('analog') ? 'digital' : 'analog');
    setPwStyle(st);
  }

  // ── 패널 하나씩 보이기·숨기기: 아래 「보기」 줄의 버튼 (파워·속도·거리·아바타·지도), PC에 기억 ──
  const PARTS = ['power', 'main', 'avatar'];
  function hidden() {
    try { return JSON.parse(localStorage.getItem('vride.hide') || '[]'); } catch (e) { return []; }
  }
  function applyParts() {
    const scr = document.getElementById('scrRide'), h = hidden();
    if (!scr) return;
    PARTS.forEach((p) => scr.classList.toggle('hide-' + p, h.includes(p)));
    syncChips();
    fitKey = ''; setTimeout(() => fitHud(true), 0);
  }
  function syncChips() {
    const h = hidden(), box = document.getElementById('hudMap');
    document.querySelectorAll('.view-chip').forEach((b) => {
      const p = b.dataset.part;
      const on = p === 'map' ? !(box && box.dataset.view === 'min') : !h.includes(p);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function togglePart(p) {
    if (p === 'map') {
      const box = document.getElementById('hudMap');
      setView(box && box.dataset.view === 'min' ? 'full' : 'min');
      return;
    }
    const h = hidden(), i = h.indexOf(p);
    if (i >= 0) h.splice(i, 1); else h.push(p);
    try { localStorage.setItem('vride.hide', JSON.stringify(h)); } catch (e) {}
    applyParts();
  }
  {
    const bar = document.getElementById('viewBar');
    if (bar) bar.onclick = (e) => { const b = e.target.closest('.view-chip'); if (b) togglePart(b.dataset.part); };
    applyParts();
  }

  // ── 화면 크기에 맞추기 ──
  // 세 패널의 원래 너비를 재서, 한 줄에 겹치지 않게 들어가는 비율(최대 1)로 함께 줄이고
  // 주행 정보는 파워와 지도 사이 가운데에 둔다. 높이가 낮은 화면(작은 태블릿)도 지도가 아래 막대를 덮지 않게.
  var fitKey = '';   // setView가 먼저 불릴 수 있어 var
  function fitHud(force) {
    const scr = document.getElementById('scrRide');
    if (!scr || !scr.classList.contains('on')) return;
    const pw = document.querySelector('.hud-power'), mn = document.querySelector('.hud-main'), mp = document.getElementById('hudMap');
    if (!pw || !mn || !mp) return;
    const W = window.innerWidth, H = window.innerHeight;
    const key = `${W}x${H}:${mp.dataset.view}`;
    if (!force && key === fitKey) return;
    fitKey = key;
    const M = 16, GAP = 14;
    const pW = pw.offsetWidth, mW = mn.offsetWidth, rW = mp.offsetWidth, rH = mp.offsetHeight;
    let sc = Math.min(1, (W - 2 * M - 2 * GAP) / (pW + mW + rW));
    sc = Math.min(sc, Math.max(0.3, (H - 150) / Math.max(rH, 1)));   // 지도 패널이 아래 막대(그만 타기)를 덮지 않게
    const left = M + pW * sc, right = W - M - rW * sc;
    scr.style.setProperty('--hud-s', sc.toFixed(3));
    scr.style.setProperty('--hud-main-x', `${Math.round((left + right) / 2)}px`);
    scr.style.setProperty('--hud-banner-y', `${Math.round(M + mn.offsetHeight * sc + 24)}px`);
    scr.style.setProperty('--hud-q', Math.max(0.6, Math.min(1, H / 900, W / 1500)).toFixed(3));
  }
  window.addEventListener('resize', () => fitHud(true));
  window.addEventListener('orientationchange', () => setTimeout(() => fitHud(true), 200));

  return { setup, update, setQuizSpots, quizDone, mapTypes, currentBase, setBase, nextBase, setView, nextView, fitHud, togglePart };
})();
