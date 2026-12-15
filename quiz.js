// vride 마을 퀴즈: 코스가 퀴즈 장소(반경 안)를 지나면 질문 카드를 띄우고, 클릭(또는 키보드 1~4)으로 답하면 점수를 쌓음
// 퀴즈 문제는 시트 「마을퀴즈」 탭에서 서버가 보내 줌 (위도·경도·반경·질문·보기·정답·설명·점수)

const Quiz = (() => {
  const $ = (id) => document.getElementById(id);
  const SHOW_SEC = 20;               // 답하지 않으면 20초 뒤 닫힘
  let all = [], triggers = [], next = 0, open = null, timer = null, result = null, onLog = () => {}, onAnswer = () => {};

  // 퀴즈마다 코스에서 가장 가까운 거리와, 반경 안에 처음 들어가는 지점을 계산
  function analyze(quizzes, track) {
    if (!quizzes || !track || !track.hasMap) return [];
    const { d, lat, lon } = track.samples;
    return quizzes.map((q) => {
      let nearest = Infinity, nearestD = 0, enterD = null;
      for (let i = 0; i < d.length; i++) {
        const dist = Course.haversine({ lat: lat[i], lon: lon[i] }, { lat: q.lat, lon: q.lng });
        if (dist < nearest) { nearest = dist; nearestD = d[i]; }
        if (enterD === null && dist <= q.radius) enterD = d[i];
      }
      return { q, nearest, nearestD, enterD, onCourse: enterD !== null };
    });
  }
  // 준비 화면·로그에 쓸 한 줄 요약
  function describe(quizzes, track) {
    if (quizzes == null) return '서버가 마을 퀴즈를 보내지 않았어요. 앱스스크립트를 새 버전으로 배포했는지 확인해 주세요.';
    if (!quizzes.length) return '시트에 사용(Y)인 마을 퀴즈가 없어요.';
    if (!track || !track.hasMap) return '경로(GPS) 정보가 없는 코스라 마을 퀴즈를 낼 수 없어요.';
    const a = analyze(quizzes, track);
    const on = a.filter((x) => x.onCourse);
    const off = a.filter((x) => !x.onCourse).sort((x, y) => x.nearest - y.nearest);
    let msg = `마을 퀴즈 ${on.length}문제가 이 코스에 있어요` + (on.length ? ` (${on.map((x) => `${x.q.place} ${(x.enterD / 1000).toFixed(1)} km`).join(', ')})` : '');
    if (off.length) msg += ` · 코스 밖: ${off.slice(0, 3).map((x) => `${x.q.place}(가장 가까운 곳 ${Math.round(x.nearest)} m, 반경 ${x.q.radius} m)`).join(', ')}`;
    return msg;
  }

  // 출발할 때: 반경 안에 들어가는 퀴즈만 차례로 냄
  function prepare(quizzes, track, log) {
    onLog = log || onLog;
    triggers = []; next = 0; close(true);
    result = { score: 0, correct: 0, answers: [] };
    all = analyze(quizzes, track);
    onLog(describe(quizzes, track), quizzes == null);
    triggers = all.filter((x) => x.onCourse).map((x) => ({ d: x.enterD, q: x.q })).sort((a, b) => a.d - b.d);
    return triggers.length;
  }

  // 0.25초마다: 퀴즈 지점에 닿았으면 카드 열기
  function check(distance) {
    if (open || next >= triggers.length) return;
    if (distance >= triggers[next].d) show(triggers[next++].q);
  }

  function show(q) {
    open = { ...q, answered: false };
    q = open;
    $('quizPlace').textContent = `📍 ${q.place} 근처예요!`;
    $('quizQ').textContent = q.question;
    $('quizChoices').innerHTML = q.choices.map((c, i) => `<button data-i="${i + 1}"><span>${i + 1}</span>${c}</button>`).join('');
    $('quizChoices').querySelectorAll('button').forEach((b) => { b.onclick = () => answer(Number(b.dataset.i)); });
    $('quizResult').textContent = '';
    $('quizResult').className = '';
    $('quizTime').style.transition = 'none';
    $('quizTime').style.width = '100%';
    $('quizCard').classList.add('on');
    requestAnimationFrame(() => {
      $('quizTime').style.transition = `width ${SHOW_SEC}s linear`;
      $('quizTime').style.width = '0%';
    });
    clearTimeout(timer);
    timer = setTimeout(() => answer(0), SHOW_SEC * 1000);
  }

  function answer(choice) {
    if (!open || open.answered) return;
    const q = open;
    q.answered = true;
    clearTimeout(timer);
    const ok = choice === q.answer;
    const pts = ok ? q.points : 0;
    result.answers.push({ id: q.id, choice, ok, points: pts });
    if (ok) { result.score += pts; result.correct++; }
    $('quizChoices').querySelectorAll('button').forEach((b) => {
      const i = Number(b.dataset.i);
      b.disabled = true;
      if (i === q.answer) b.classList.add('right');
      else if (i === choice) b.classList.add('wrong');
    });
    $('quizTime').style.transition = 'none';
    $('quizResult').className = ok ? 'ok' : 'bad';
    $('quizResult').innerHTML = (ok ? `+${pts}점! 정답이에요.` : choice ? '아쉬워요!' : '시간이 지났어요.') +
      (q.explain ? `<small>${q.explain}</small>` : '');
    onLog(`퀴즈 ${q.id}: ${choice || '시간 초과'} → ${ok ? '정답' : '오답'}`);
    onAnswer(q.id, ok);
    timer = setTimeout(() => close(), 5000);
  }

  function close(silent) {
    clearTimeout(timer);
    open = null;
    const card = $('quizCard');
    if (card) card.classList.remove('on');
  }

  // 키보드 1~4로도 답하기
  document.addEventListener('keydown', (e) => {
    if (open && /^[1-4]$/.test(e.key)) { answer(Number(e.key)); e.preventDefault(); }
  });

  // 지도·고도 그래프에 표시할 퀴즈 지점, 다음 퀴즈까지 남은 거리
  // 코스 위 퀴즈는 노란 핀, 코스 밖(반경에 안 닿음) 퀴즈도 위치 확인용으로 흐린 핀
  const spots = () => all.map((x) => ({ id: x.q.id, place: x.q.place, lat: x.q.lat, lng: x.q.lng, radius: x.q.radius, d: x.onCourse ? x.enterD : null, onCourse: x.onCourse }));
  const nextSpot = () => (next < triggers.length ? { place: triggers[next].q.place, d: triggers[next].d } : null);

  // 미리보기: 주행 없이 카드 하나를 띄워 풀어 보기 (quiz-preview.html)
  function preview(q, log) {
    if (log) onLog = log;
    if (!result) result = { score: 0, correct: 0, answers: [] };
    close();
    show(q);
  }

  function count(quizzes, track) {
    if (!quizzes || !quizzes.length || !track || !track.hasMap) return 0;
    return analyze(quizzes, track).filter((x) => x.onCourse).length;
  }
  return { prepare, describe, count, check, close, spots, nextSpot, preview, onAnswer: (fn) => { onAnswer = fn; },
    result: () => result, count: () => triggers.length };
})();
