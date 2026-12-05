// vride 코스 모델: GPS 점이나 경로 자료로 거리·고도·경사·지도 위치·영상 시간을 계산
// 만드는 방법 세 가지
//   Course.fromGps(points)      고프로 영상에서 뽑은 GPS (gpmf.js) → 지도, 고도, 경사, 영상 시간 대응 모두
//   Course.fromCoords(coords)   [[위도, 경도, 고도], ...] (gpride 형식) → 지도, 고도, 경사
//   Course.fromGrades(list, m)  [[거리m, 경사%], ...] → 고도, 경사 (지도 없음)

const Course = (() => {
  const STEP = 10;                 // 10 m마다 다시 표본을 만듦
  const MAX_GRADE = 15;            // 경사는 ±15%까지만 (GPS 고도 튐 방지)

  function haversine(a, b) {
    const R = 6371000, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function smooth(arr, win) {
    const half = Math.floor(win / 2), out = [];
    for (let i = 0; i < arr.length; i++) {
      let s = 0, n = 0;
      for (let k = Math.max(0, i - half); k <= Math.min(arr.length - 1, i + half); k++) { s += arr[k]; n++; }
      out.push(s / n);
    }
    return out;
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
    if (hasEle && opts.smooth !== false) se = smooth(smooth(se, 7), 7);   // 약 70 m 창으로 두 번 다듬기

    // 경사: 앞뒤 20 m 고도 차이
    const sg = opts.grades || sd.map((_, i) => {
      const a = Math.max(0, i - 2), b = Math.min(sd.length - 1, i + 2);
      const g = sd[b] > sd[a] ? (se[b] - se[a]) / (sd[b] - sd[a]) * 100 : 0;
      return Math.max(-MAX_GRADE, Math.min(MAX_GRADE, g));
    });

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
      pts.push({ d, t: p.t, lat: p.lat, lon: p.lon, ele: p.alt });
    }
    if (d < 50) return null;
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
