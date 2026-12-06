// vride 3D 아바타 (시험용): three.js 기본 도형만으로 만든 로우폴리 라이더. 외부 3D 모델 없음
// 2D(avatar.js)와 같은 쓰임새: mount(그릴 곳) · setJersey(학년) · update({ cadence, wkg, moving, lean, grade })
//   lean: 커브 기울기(-1 왼쪽 ~ 1 오른쪽), grade: 경사(%)

import * as THREE from './lib/three/three.module.min.js';

const JERSEY_BY_GRADE = {
  1: [0xE8404F, 0x9E1F2C], 2: [0xF28C28, 0xA85710], 3: [0xF2C230, 0xA9820F],
  4: [0x3CC46B, 0x1E7A40], 5: [0x2F7DE1, 0x1A4C8E], 6: [0x8A5CF0, 0x53309F],
};
const THIGH = 0.43, SHIN = 0.43, CRANK = 0.17;
const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, -1);

let renderer, scene, camera, root, rider, bike, mats = {}, limbs = {}, crankArms = [], wheels = [];
let theta = 0, last = 0, swayT = 0;
let state = { cadence: 0, wkg: 0, moving: false, lean: 0, grade: 0 };
let leanNow = 0;

const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.75, metalness: 0.05, ...extra });

// 두 점 사이를 잇는 막대(원기둥) — 팔다리·자전거 뼈대에 씀
function stick(radius, material, sides = 7) {
  const g = new THREE.CylinderGeometry(radius, radius, 1, sides);
  const m = new THREE.Mesh(g, material);
  m.castShadow = false;
  return m;
}
function place(mesh, a, b) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
}
// 무릎(팔꿈치) 위치: 두 마디 길이로 굽힘. bend 방향 쪽으로 꺾임
function joint(a, c, l1, l2, bend) {
  const ac = new THREE.Vector3().subVectors(c, a);
  const d = Math.min(ac.length(), l1 + l2 - 1e-3);
  ac.normalize();
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const n = bend.clone().addScaledVector(ac, -bend.dot(ac)).normalize();
  return a.clone().addScaledVector(ac, x).addScaledVector(n, h);
}

function buildBike() {
  bike = new THREE.Group();
  const frame = mat(0x2A2F3A), accent = mat(0xD8DDE6), tire = mat(0x111214), rim = mat(0x5B6170);
  const P = {
    rear: new THREE.Vector3(0, 0.34, 0.5), front: new THREE.Vector3(0, 0.34, -0.52),
    bb: new THREE.Vector3(0, 0.29, 0.05), seat: new THREE.Vector3(0, 0.82, 0.2),
    head: new THREE.Vector3(0, 0.84, -0.42), headLow: new THREE.Vector3(0, 0.7, -0.45),
  };
  for (const z of [P.rear, P.front]) {
    const w = new THREE.Group();
    w.add(new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.022, 6, 28), tire));
    w.add(new THREE.Mesh(new THREE.TorusGeometry(0.30, 0.008, 4, 24), rim));
    w.add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.1, 8).rotateZ(Math.PI / 2), rim));   // 바퀴 축
    w.rotation.y = Math.PI / 2;
    w.position.copy(z);
    bike.add(w);
    wheels.push(w);
  }
  const tubes = [[P.rear, P.bb], [P.rear, P.seat], [P.bb, P.seat], [P.bb, P.headLow], [P.seat, P.head], [P.headLow, P.front]];
  for (const [a, b] of tubes) { const t = stick(0.022, frame); place(t, a, b); bike.add(t); }
  for (const x of [-0.05, 0.05]) {   // 뒷바퀴 양쪽 받침
    const t = stick(0.012, frame); place(t, new THREE.Vector3(x, 0.34, 0.5), P.seat.clone().setX(x * 0.3)); bike.add(t);
  }
  const bar = stick(0.016, accent); place(bar, new THREE.Vector3(-0.22, 0.92, -0.46), new THREE.Vector3(0.22, 0.92, -0.46)); bike.add(bar);
  const stem = stick(0.018, frame); place(stem, P.head, new THREE.Vector3(0, 0.92, -0.46)); bike.add(stem);
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.035, 0.24), mat(0x0E0F12)); saddle.position.set(0, 0.86, 0.2); bike.add(saddle);
  const light = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.02), mat(0xFF3B4E, { emissive: 0xFF2030, emissiveIntensity: 1 }));
  light.position.set(0, 0.72, 0.33); light.name = 'light'; bike.add(light);
  // 크랭크와 페달
  for (const side of [-1, 1]) {
    const arm = new THREE.Group(); arm.position.set(side * 0.08, P.bb.y, P.bb.z);
    const a = stick(0.012, accent); place(a, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -CRANK, 0)); arm.add(a);
    const pedal = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.015, 0.06), mat(0x222428)); pedal.position.set(side * 0.04, -CRANK, 0); arm.add(pedal);
    bike.add(arm);
    crankArms.push({ arm, side });
  }
  return P;
}

function buildRider() {
  rider = new THREE.Group();
  mats.jersey = mat(0x3CC46B); mats.jerseyDark = mat(0x1E7A40);
  const skin = mat(0xE9B58F), shorts = mat(0x14161C), shoe = mat(0xF4F6FA), sock = mat(0xFFFFFF), helmet = mat(0xF7F8FB);
  // 몸통: 앞으로 숙인 상자 (등이 카메라 쪽)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.38, 1, 0.2, 1, 2, 1), mats.jersey);
  torso.name = 'torso'; rider.add(torso);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1, 0.205), mat(0xFFFFFF)); torso.add(stripe);
  const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.98, 0.205), mats.jerseyDark); sideL.position.x = -0.17; torso.add(sideL);
  const sideR = sideL.clone(); sideR.position.x = 0.17; torso.add(sideR);
  const hips = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.2), shorts); hips.name = 'hips'; rider.add(hips);
  const head = new THREE.Group(); head.name = 'head';
  const neck = stick(0.045, skin); place(neck, new THREE.Vector3(0, -0.12, 0.03), new THREE.Vector3(0, 0, 0)); head.add(neck);
  const skull = new THREE.Mesh(new THREE.IcosahedronGeometry(0.1, 1), mat(0x3A2A22)); head.add(skull);
  const hel = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), helmet);
  hel.scale.set(1, 0.85, 1.3); hel.position.y = 0.02; head.add(hel);
  for (const x of [-0.05, 0, 0.05]) { const v = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.2), mat(0x2A2F3A)); v.position.set(x, 0.115, 0); head.add(v); }
  const hl = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.02, 0.01), mat(0xFF3B4E, { emissive: 0xFF2030, emissiveIntensity: 1 }));
  hl.position.set(0, 0.03, 0.16); hl.name = 'hlight'; head.add(hl);
  rider.add(head);
  for (const side of ['L', 'R']) {
    limbs[side] = {
      thigh: stick(0.065, shorts), thighSkin: stick(0.055, skin), shin: stick(0.045, skin), sock: stick(0.047, sock),
      shoe: new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.16), shoe),
      upper: stick(0.045, mats.jersey), fore: stick(0.035, skin),
    };
    Object.values(limbs[side]).forEach((m) => rider.add(m));
  }
}

function pose() {
  const standing = state.moving && state.wkg > 5;           // 힘을 많이 쓰면 일어서서 탐
  const sway = state.moving ? Math.sin(theta) * Math.min(0.12, 0.02 + Math.max(0, state.wkg - 2.5) * 0.03) : 0;
  const climb = Math.max(0, Math.min(1, state.grade / 8)); // 오르막일수록 앞으로 숙임
  const hip = new THREE.Vector3(0, standing ? 1.0 : 0.93, standing ? 0.08 : 0.19);
  const shoulder = new THREE.Vector3(sway * 0.4, 1.32 - climb * 0.04, -0.2 - climb * 0.06);
  // 몸통·엉덩이·머리
  const torso = rider.getObjectByName('torso');
  place(torso, hip.clone().add(new THREE.Vector3(0, 0.02, 0)), shoulder); torso.scale.set(1, hip.distanceTo(shoulder) * 1.08, 1);
  rider.getObjectByName('hips').position.copy(hip).add(new THREE.Vector3(0, -0.02, 0.02));
  const head = rider.getObjectByName('head');
  head.position.copy(shoulder).add(new THREE.Vector3(0, 0.15, -0.08));
  rider.rotation.z = -sway;                                 // 좌우 흔들림
  bike.rotation.z = sway * 0.6;

  // 다리: 발은 페달 위
  for (const { arm, side } of crankArms) {
    const a = theta + (side > 0 ? 0 : Math.PI);
    arm.rotation.x = a;
    const s = side > 0 ? 'R' : 'L';
    const L = limbs[s];
    const foot = new THREE.Vector3(side * 0.13, 0.29 - Math.cos(a) * CRANK, 0.05 - Math.sin(a) * CRANK);
    const h = hip.clone().add(new THREE.Vector3(side * 0.1, 0, 0));
    const knee = joint(h, foot, THIGH, SHIN, new THREE.Vector3(side * 0.12, 0.3, -1));
    place(L.thigh, h, h.clone().lerp(knee, 0.6));
    place(L.thighSkin, h.clone().lerp(knee, 0.55), knee);
    place(L.shin, knee, foot);
    place(L.sock, foot.clone().lerp(knee, 0.3), foot);
    L.shoe.position.copy(foot).add(new THREE.Vector3(0, 0.03, -0.02));
    // 팔: 어깨 → 핸들
    const sh = shoulder.clone().add(new THREE.Vector3(side * 0.17, -0.03, 0));
    const hand = new THREE.Vector3(side * 0.2, 0.93, -0.46);
    const elbow = joint(sh, hand, 0.3, 0.3, new THREE.Vector3(side * 0.6, 0.2, 0.5));
    place(L.upper, sh, elbow);
    place(L.fore, elbow, hand);
  }
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  const cad = state.moving ? Math.max(0, state.cadence || 0) : 0;
  theta += (cad / 60) * Math.PI * 2 * dt;
  swayT += dt;
  leanNow += ((state.lean || 0) * 0.25 - leanNow) * Math.min(1, dt * 3);   // 커브에서 최대 약 14도
  root.rotation.z = -leanNow;
  for (const w of wheels) w.rotation.x -= (state.moving ? 6 : 0) * dt;
  const blink = Math.floor(now / 500) % 2 ? 1 : 0.1;
  root.getObjectByName('light').material.emissiveIntensity = blink;
  root.getObjectByName('hlight').material.emissiveIntensity = blink;
  pose();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function resize(container) {
  const w = container.clientWidth, h = container.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}

export function mount(container) {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
  container.innerHTML = ''; container.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  camera.position.set(0, 1.5, 3.6); camera.lookAt(0, 0.75, -0.5);
  scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x3a3328, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8); sun.position.set(2, 4, 3); scene.add(sun);
  root = new THREE.Group(); scene.add(root);
  buildBike(); buildRider(); root.add(bike); root.add(rider);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.6, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 }));
  shadow.rotation.x = -Math.PI / 2; shadow.scale.set(0.6, 1.6, 1); shadow.position.y = 0.005; scene.add(shadow);
  setJersey(4);
  resize(container);
  new ResizeObserver(() => resize(container)).observe(container);
  last = performance.now();
  requestAnimationFrame(frame);
}

export function setJersey(grade) {
  const [main, dark] = JERSEY_BY_GRADE[grade] || JERSEY_BY_GRADE[4];
  mats.jersey.color.setHex(main); mats.jerseyDark.color.setHex(dark);
}

export function update(v) { state = { ...state, ...v }; }
