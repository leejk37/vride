// vride 주행 HUD: 왼쪽 위 파워 패널, 가운데 위 주행 정보, 오른쪽 위 미니맵·고도 그래프, 아래 진행 막대

const HUD = (() => {
  const $ = (id) => document.getElementById(id);
  const NS = 'http://www.w3.org/2000/svg';
  const MAP_W = 300, MAP_H = 170, PRO_W = 300, PRO_H = 56;
  let T = null, L = 1, project = null;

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
    T = track; L = length || 1;
    $('hName').textContent = name;
    $('hTotal').textContent = `${fmtDist(L)} ${distUnit(L)}`;

    // 미니맵
    const map = $('hMap');
    map.innerHTML = '';
    map.hidden = !(T && T.hasMap);
    if (T && T.hasMap) {
      const { lat, lon } = T.samples;
      const lat0 = lat.reduce((a, b) => a + b, 0) / lat.length;
      const k = Math.cos(lat0 * Math.PI / 180);
      const xs = lon.map((v) => v * k), ys = lat.map((v) => -v);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const pad = 14, sc = Math.min((MAP_W - pad * 2) / ((maxX - minX) || 1e-9), (MAP_H - pad * 2) / ((maxY - minY) || 1e-9));
      const ox = (MAP_W - (maxX - minX) * sc) / 2, oy = (MAP_H - (maxY - minY) * sc) / 2;
      project = (la, lo) => [ox + (lo * k - minX) * sc, oy + (-la - minY) * sc];
      const pts = lat.map((la, i) => project(la, lon[i]).map((v) => v.toFixed(1)).join(',')).join(' ');
      map.append(
        svgEl('polyline', { points: pts, class: 'route-casing' }),
        svgEl('polyline', { points: pts, class: 'route' }),
        svgEl('polyline', { points: pts, class: 'route-done', id: 'hRouteDone', pathLength: 1000, 'stroke-dasharray': '1000 1000', 'stroke-dashoffset': 1000 }),
      );
      const [sx, sy] = project(lat[0], lon[0]);
      const [ex, ey] = project(lat[lat.length - 1], lon[lon.length - 1]);
      map.append(svgEl('circle', { cx: ex, cy: ey, r: 5, class: 'finish' }), svgEl('circle', { cx: sx, cy: sy, r: 4, class: 'start' }));
      map.append(svgEl('circle', { cx: sx, cy: sy, r: 7, class: 'me', id: 'hMe' }));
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

  // 0.25초마다
  function update(v) {
    $('hPower').textContent = Math.round(v.power);
    $('hWkg').textContent = v.wkg.toFixed(1);
    $('hCad').textContent = v.cad == null ? '--' : Math.round(v.cad);
    $('hHr').textContent = v.hr ? v.hr : '--';

    $('hSpeed').textContent = Math.round(v.speed);
    $('hDist').textContent = fmtDist(v.distance);
    $('hDistUnit').textContent = distUnit(v.distance);
    $('hGain').textContent = Math.round(v.gain);
    $('hTime').textContent = fmtTime(v.seconds);

    const left = Math.max(0, v.length - v.distance);
    $('hGrade').textContent = `${v.grade >= 0 ? '' : '−'}${Math.abs(v.grade).toFixed(1)}`;
    $('hGradeBox').dataset.level = v.grade >= 8 ? 'hard' : v.grade >= 4 ? 'mid' : v.grade <= -2 ? 'down' : 'flat';
    $('hLeft').textContent = `${fmtDist(left)} ${distUnit(left)}`;

    const frac = Math.min(1, v.distance / L);
    $('hBar').style.width = (frac * 100) + '%';
    $('hProDone').setAttribute('width', (frac * PRO_W).toFixed(1));
    $('hProMark').setAttribute('x1', (frac * PRO_W).toFixed(1));
    $('hProMark').setAttribute('x2', (frac * PRO_W).toFixed(1));
    if (T && T.hasMap && project) {
      const p = T.posAt(v.distance);
      const [x, y] = project(p.lat, p.lon);
      $('hMe').setAttribute('cx', x.toFixed(1));
      $('hMe').setAttribute('cy', y.toFixed(1));
      $('hRouteDone').setAttribute('stroke-dashoffset', (1000 * (1 - frac)).toFixed(1));
    }
  }

  return { setup, update };
})();
