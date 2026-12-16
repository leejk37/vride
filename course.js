// vride 코스 모델: GPS 점이나 경로 자료로 거리·고도·경사·지도 위치·영상 시간을 계산
// 만드는 방법 세 가지
//   Course.fromGps(points)      고프로 영상에서 뽑은 GPS (gpmf.js) → 지도, 고도, 경사, 영상 시간 대응 모두
//   Course.fromCoords(coords)   [[위도, 경도, 고도], ...] (gpride 형식) → 지도, 고도, 경사
//   Course.fromGrades(list, m)  [[거리m, 경사%], ...] → 고도, 경사 (지도 없음)

const Course = (() => {
  const STEP = 5;                  // 5 m마다 다시 표본을 만듦
  const MAX_GRADE = 12;            // 경사는 ±12%까지만 (GPS 고도 튐 방지)
  const SIGMA = 30;                // 고도 다듬기 폭(m): 클수록 매끈하지만 짧은 언덕이 묻힘
  const MIN_ELE_SPEED = 6;         // 이 속도(m/s, 약 22 km/h) 이상으로 달린 GPS 점의 고도만 씀 (자전거로 찍은 느린 영상이면 아래에서 낮춤)
  const SLOPE_WIN = 30;            // 경사는 앞뒤 30 m(합 60 m) 고도의 기울기로 계산

  function haversine(a, b) {
    const R = 6371000, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  // 튀는 값 없애기: 앞뒤 몇 개의 가운데값
  function median(arr, win) {
    const half = Math.floor(win / 2);
    return arr.map((_, i) => {
      const w = arr.slice(Math.max(0, i - half), i + half + 1).sort((a, b) => a - b);
      return w[w.length >> 1];
    });
  }
  // 부드럽게: 가우스 가중 평균 (sigma는 표본 개수 단위)
  function gauss(arr, sigma) {
    const half = Math.ceil(sigma * 3), wts = [];
    for (let k = -half; k <= half; k++) wts.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
    return arr.map((_, i) => {
      let s = 0, n = 0;
      for (let k = -half; k <= half; k++) {
        const j = i + k;
        if (j < 0 || j >= arr.length) continue;
        s += arr[j] * wts[k + half]; n += wts[k + half];
      }
      return s / n;
    });
  }
  // 앞뒤 구간 고도의 최소제곱 기울기(%) — 두 점 차이보다 덜 흔들림
  function slopes(d, e, halfN) {
    return d.map((_, i) => {
      const a = Math.max(0, i - halfN), b = Math.min(d.length - 1, i + halfN);
      let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let j = a; j <= b; j++) { n++; sx += d[j]; sy += e[j]; sxx += d[j] * d[j]; sxy += d[j] * e[j]; }
      const den = n * sxx - sx * sx;
      const g = den > 0 ? (n * sxy - sx * sy) / den * 100 : 0;
      return Math.max(-MAX_GRADE, Math.min(MAX_GRADE, g));
    });
  }
  // 정렬된 xs에서 x 위치의 ys 값을 선형 보간
  function interp(xs, ys, x) {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
    let lo = 0, hi = xs.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
    const f = (x - xs[lo]) / ((xs[hi] - xs[lo]) || 1);
    return ys[lo] + (ys[hi] - ys[lo]) * f;
  }

  // 거리 표가 붙은 점들로 코스 만들기 (공통)
  function build(pts, opts = {}) {
    const length = pts[pts.length - 1].d;
    const ds = pts.map((p) => p.d);
    const hasMap = pts.every((p) => p.lat != null);
    const hasEle = pts.every((p) => p.ele != null && !Number.isNaN(p.ele));

    // 10 m 간격 표본
    const sd = [];
    for (let d = 0; d < length; d += STEP) sd.push(d);
    sd.push(length);
    let se = hasEle ? sd.map((d) => interp(ds, pts.map((p) => p.ele), d)) : sd.map(() => 0);
    // GPS 고도는 몇 m씩 흔들리므로: 튀는 값 제거(약 45 m) → 가우스로 부드럽게(폭 SIGMA)
    if (hasEle && opts.smooth !== false) se = gauss(median(se, 9), SIGMA / STEP);
    const sg = opts.grades || slopes(sd, se, Math.round(SLOPE_WIN / STEP));

    let gain = 0;
    for (let i = 1; i < se.length; i++) gain += Math.max(0, se[i] - se[i - 1]);

    const slat = hasMap ? sd.map((d) => interp(ds, pts.map((p) => p.lat), d)) : null;
    const slon = hasMap ? sd.map((d) => interp(ds, pts.map((p) => p.lon), d)) : null;

    // 영상 시간: 거리가 늘어난 점만 써서 (멈춰 있던 구간은 건너뜀)
    let td = null, tt = null;
    if (opts.withTime) {
      td = []; tt = [];
      for (const p of pts) if (!td.length || p.d > td[td.length - 1]) { td.push(p.d); tt.push(p.t); }
    }

    return {
      length, hasMap, hasEle, hasTime: !!td, gain,
      samples: { d: sd, ele: se, lat: slat, lon: slon },
      eleMin: Math.min(...se), eleMax: Math.max(...se),
      maxGrade: Math.max(...sg), minGrade: Math.min(...sg),
      gradeAt: (d) => sg[Math.max(0, Math.min(sg.length - 1, Math.round(d / STEP)))],
      eleAt: (d) => interp(sd, se, d),
      posAt: (d) => (hasMap ? { lat: interp(sd, slat, d), lon: interp(sd, slon, d) } : null),
      timeAt: (d) => (td ? interp(td, tt, d) : null),
    };
  }

  function fromGps(points) {
    const pts = [];
    let d = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (i > 0) {
        const step = haversine(points[i - 1], p);
        // 차가 멈춰 있을 때 생기는 GPS 흔들림은 거리로 치지 않음
        if (p.spd >= 1 || step > 5) d += step;
      }
      pts.push({ d, t: p.t, lat: p.lat, lon: p.lon, ele: p.alt, spd: p.spd });
    }
    if (d < 50) return null;
    // 고도는 GPS에서 가장 많이 흔들리는 값: 천천히 가거나 멈춰 있을 때(출발·정지·회전) 몇 초 사이에 수십 m씩 튀어
    // 짧은 거리에 큰 고도 차가 생기고 → 경사 ±12%(저항 벽)가 됨. 그래서 일정 속도 이상으로 달린 점의 고도만 믿고, 나머지는 그 사이를 이음
    const okEle = (q) => q.ele != null && !Number.isNaN(q.ele);
    const moving = pts.filter((q) => q.spd >= 1 && okEle(q));
    let good = moving.filter((q) => q.spd >= MIN_ELE_SPEED);
    if (good.length < moving.length * 0.5) good = moving.filter((q) => q.spd >= 3);   // 느리게 찍은 영상
    if (good.length >= 10) {
      const gd = [], ge = [];
      for (const q of good) { if (gd.length && q.d <= gd[gd.length - 1]) continue; gd.push(q.d); ge.push(q.ele); }
      for (const q of pts) q.ele = interp(gd, ge, q.d);
    }
    return build(pts, { withTime: true });
  }

  function fromCoords(coords) {
    const pts = [];
    let d = 0;
    coords.forEach((c, i) => {
      const p = { lat: c[0], lon: c[1], ele: c[2] };
      if (i > 0) d += haversine(pts[i - 1], p);
      pts.push({ ...p, d });
    });
    if (d < 50) return null;
    return build(pts);
  }

  function fromGrades(list, length) {
    if (!length) return null;
    // 경사를 쌓아 올려 고도를 만듦
    const sd = [];
    for (let d = 0; d < length; d += STEP) sd.push(d);
    sd.push(length);
    let ele = 0;
    const gradeAtRaw = (d) => { let g = 0; for (const [dist, gr] of list) { if (dist <= d) g = gr; else break; } return g; };
    const pts = sd.map((d, i) => {
      if (i > 0) ele += gradeAtRaw(sd[i - 1]) / 100 * (d - sd[i - 1]);
      return { d, ele };
    });
    return build(pts, { smooth: false, grades: sd.map(gradeAtRaw) });
  }

  // 코스 자료(JSON)의 모양을 보고 알맞게 읽음
  function fromJson(data, length) {
    const arr = Array.isArray(data) ? data : (data && (data.coords || data.points));
    if (!Array.isArray(arr) || !arr.length) return null;
    if (arr[0].length >= 3 && Math.abs(arr[0][0]) <= 90 && Math.abs(arr[0][1]) <= 180 && arr.length > 2 && arr[1].length >= 3) {
      return fromCoords(arr);
    }
    return fromGrades(arr, length);
  }

  return { fromGps, fromCoords, fromGrades, fromJson, haversine };
})();

if (typeof module !== 'undefined') module.exports = Course;
