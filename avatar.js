// vride 2D 아바타: 영상 아래 가운데에 뒷모습 라이더를 그림
// 다리는 케이던스에 맞춰 페달을 돌리고, 힘을 많이 쓸수록(W/kg) 몸이 좌우로 더 흔들림
// 저지 색은 학년별로 정함 (JERSEY_BY_GRADE)

const Avatar = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const JERSEY_BY_GRADE = {
    1: ['#E8404F', '#9E1F2C'], 2: ['#F28C28', '#A85710'], 3: ['#F2C230', '#A9820F'],
    4: ['#3CC46B', '#1E7A40'], 5: ['#2F7DE1', '#1A4C8E'], 6: ['#8A5CF0', '#53309F'],
  };
  const SKIN = '#E9B58F', SHORTS = '#14161C', SOCK = '#FFFFFF', SHOE = '#F4F6FA';
  const HIP_Y = 150, CRANK_Y = 244, CRANK_R = 22, LEG = 55;

  let svg, parts = {}, theta = 0, last = 0, state = { cadence: 0, wkg: 0, moving: false }, raf = null;

  const el = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const line = (parent, color, width, extra = {}) =>
    el('line', { stroke: color, 'stroke-width': width, 'stroke-linecap': 'round', ...extra }, parent);

  function mount(container) {
    svg = el('svg', { viewBox: '0 0 200 300', class: 'avatar-svg', 'aria-hidden': 'true' });
    container.innerHTML = '';
    container.appendChild(svg);

    el('ellipse', { cx: 100, cy: 292, rx: 62, ry: 8, fill: 'rgba(0,0,0,.45)' }, svg);   // 그림자
    const bike = parts.bike = el('g', {}, svg);
    el('rect', { x: 93, y: 168, width: 14, height: 124, rx: 7, fill: '#0E0F12' }, bike);          // 뒷바퀴
    el('rect', { x: 97, y: 176, width: 6, height: 108, rx: 3, fill: '#2B2E36' }, bike);
    line(bike, '#9AA1AE', 4, { x1: 90, y1: 232, x2: 100, y2: 164 });                              // 시트스테이 (양쪽)
    line(bike, '#9AA1AE', 4, { x1: 110, y1: 232, x2: 100, y2: 164 });
    el('rect', { x: 95, y: 214, width: 10, height: 6, rx: 2, fill: '#FF3B4E', class: 'avatar-light' }, bike);  // 뒤 깜빡이

    // 다리 (왼쪽, 오른쪽) — 허벅지, 반바지, 종아리, 양말, 신발
    parts.legs = ['L', 'R'].map(() => {
      const g = el('g', {}, svg);
      return {
        thigh: line(g, SKIN, 21), shorts: line(g, SHORTS, 25), calf: line(g, SKIN, 16),
        sock: line(g, SOCK, 15), shoe: el('ellipse', { rx: 9, ry: 7, fill: SHOE }, g),
      };
    });

    // 몸통 (엉덩이를 중심으로 흔들림)
    const body = parts.body = el('g', {}, svg);
    el('ellipse', { cx: 100, cy: 160, rx: 13, ry: 5, fill: '#0E0F12' }, body);                     // 안장
    el('path', { d: 'M76 128 Q100 122 124 128 L127 158 Q100 170 73 158 Z', fill: SHORTS }, body);   // 반바지 엉덩이
    line(body, '#23262E', 4, { x1: 64, y1: 150, x2: 136, y2: 150 });                               // 핸들바
    // 팔: 어깨에서 앞쪽 핸들로 (뒤에서 보면 바깥 아래로)
    parts.arms = [
      { up: line(body, '#000', 15, { x1: 76, y1: 96, x2: 60, y2: 124 }), fore: line(body, SKIN, 11, { x1: 60, y1: 124, x2: 68, y2: 146 }) },
      { up: line(body, '#000', 15, { x1: 124, y1: 96, x2: 140, y2: 124 }), fore: line(body, SKIN, 11, { x1: 140, y1: 124, x2: 132, y2: 146 }) },
    ];
    // 등: 어깨가 넓고 허리가 좁은 모양
    parts.jersey = el('path', { d: 'M79 138 Q74 116 71 99 Q72 88 86 85 L114 85 Q128 88 129 99 Q126 116 121 138 Q100 145 79 138 Z' }, body);
    parts.sideL = el('path', { d: 'M79 138 Q74 116 71 99 Q72 92 78 89 Q82 114 86 140 Z' }, body);
    parts.sideR = el('path', { d: 'M121 138 Q126 116 129 99 Q128 92 122 89 Q118 114 114 140 Z' }, body);
    el('rect', { x: 96.5, y: 86, width: 7, height: 56, rx: 2, fill: '#FFFFFF', opacity: 0.92 }, body);   // 가운데 줄
    line(body, 'rgba(0,0,0,.3)', 1.5, { x1: 82, y1: 126, x2: 118, y2: 126 });                          // 등 주머니 선
    el('rect', { x: 93, y: 74, width: 14, height: 13, rx: 5, fill: SKIN }, body);                      // 목
    parts.head = el('g', {}, body);
    el('path', { d: 'M100 80 C 86 80 82 74 82 70 C 80 62 86 52 100 51 C 114 52 120 62 118 70 C 118 74 114 80 100 80 Z', fill: '#3A2A22' }, parts.head);   // 머리카락(뒤통수)
    el('path', { d: 'M78 64 C 78 48 90 40 100 40 C 110 40 122 48 122 64 C 122 70 116 73 100 73 C 84 73 78 70 78 64 Z', fill: '#F7F8FB' }, parts.head); // 헬멧
    el('path', { d: 'M86 52 L92 64 M100 46 L100 64 M114 52 L108 64', stroke: '#2A2F3A', 'stroke-width': 3.2, 'stroke-linecap': 'round' }, parts.head);   // 바람구멍
    el('path', { d: 'M86 71 Q100 76 114 71', stroke: '#2A2F3A', 'stroke-width': 2.5, fill: 'none' }, parts.head);       // 헬멧 끈 받침
    el('rect', { x: 96, y: 66, width: 8, height: 3, rx: 1.5, fill: '#FF3B4E', class: 'avatar-light' }, parts.head);    // 헬멧 뒤 불빛

    setJersey(4);
    last = performance.now();
    if (!raf) raf = requestAnimationFrame(frame);
  }

  function setJersey(grade) {
    const [main, dark] = JERSEY_BY_GRADE[grade] || JERSEY_BY_GRADE[4];
    parts.jersey.setAttribute('fill', main);
    parts.sideL.setAttribute('fill', dark);
    parts.sideR.setAttribute('fill', dark);
    parts.arms.forEach((a) => a.up.setAttribute('stroke', main));
  }

  // 무릎 위치: 엉덩이와 발 사이에서 다리 길이에 맞게 바깥쪽으로 굽힘
  function knee(hx, hy, fx, fy, out) {
    const dx = fx - hx, dy = fy - hy, d = Math.min(Math.hypot(dx, dy), LEG * 2 - 0.1);
    const h = Math.sqrt(LEG * LEG - (d / 2) * (d / 2));
    const mx = (hx + fx) / 2, my = (hy + fy) / 2;
    return [mx + out * h * 0.14, my - h * 0.45];   // 뒤에서 보면 무릎은 거의 위로 올라가고 아주 조금 바깥으로
  }
  const setLine = (l, x1, y1, x2, y2) => { l.setAttribute('x1', x1); l.setAttribute('y1', y1); l.setAttribute('x2', x2); l.setAttribute('y2', y2); };

  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const cad = state.moving ? Math.max(state.cadence || 0, 0) : 0;
    theta += (cad / 60) * 2 * Math.PI * dt;

    // 흔들림: 힘을 많이 쓸수록 크게
    const amp = state.moving ? Math.min(6, 0.8 + Math.max(0, state.wkg - 2.5) * 1.6) : 0;
    const sway = Math.sin(theta) * amp;
    const bob = state.moving ? Math.abs(Math.sin(theta)) * 1.5 : 0;
    parts.body.setAttribute('transform', `translate(0 ${bob.toFixed(2)}) rotate(${sway.toFixed(2)} 100 ${HIP_Y})`);
    parts.bike.setAttribute('transform', `rotate(${(-sway * 0.5).toFixed(2)} 100 290)`);
    parts.head.setAttribute('transform', `rotate(${(-sway * 0.6).toFixed(2)} 100 80)`);

    // 두 다리는 반 바퀴 차이로 돌아감
    [[-1, 0], [1, Math.PI]].forEach(([side, phase], i) => {
      const a = theta + phase;
      const sw = Math.sin(sway * Math.PI / 180) * (HIP_Y - 100);
      const hx = 100 + side * 14 + sw * 0.2, hy = HIP_Y + bob;
      const fx = 100 + side * 19 + Math.sin(a) * 2, fy = CRANK_Y + Math.cos(a) * CRANK_R;
      const [kx, ky] = knee(hx, hy, fx, fy, side);
      const L = parts.legs[i];
      setLine(L.thigh, hx, hy, kx, ky);
      setLine(L.shorts, hx, hy - 4, hx + (kx - hx) * 0.7, hy + (ky - hy) * 0.7);
      setLine(L.calf, kx, ky, fx, fy - 6);
      setLine(L.sock, fx + (kx - fx) * 0.28, fy - 6 + (ky - fy) * 0.28, fx, fy - 6);
      L.shoe.setAttribute('cx', fx); L.shoe.setAttribute('cy', fy);
    });
    raf = requestAnimationFrame(frame);
  }

  // 0.25초마다 주행 값 전달
  function update(v) { state = { cadence: v.cadence, wkg: v.wkg, moving: v.moving }; }

  return { mount, setJersey, update };
})();
