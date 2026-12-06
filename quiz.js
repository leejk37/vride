// vride 마을 퀴즈: 코스가 퀴즈 장소(반경 안)를 지나면 질문 카드를 띄우고, 클릭(또는 키보드 1~4)으로 답하면 점수를 쌓음
// 퀴즈 문제는 시트 「마을퀴즈」 탭에서 서버가 보내 줌 (위도·경도·반경·질문·보기·정답·설명·점수)

const Quiz = (() => {
  const $ = (id) => document.getElementById(id);
  const SHOW_SEC = 20;               // 답하지 않으면 20초 뒤 닫힘
  let triggers = [], next = 0, open = null, timer = null, result = null, onLog = () => {}, onAnswer = () => {};

  // 코스 위에서 각 퀴즈 장소에 처음 들어가는 지점(거리)을 미리 찾음
  function prepare(quizzes, track, log) {
    onLog = log || onLog;
    triggers = []; next = 0; close(true);
    result = { score: 0, correct: 0, answers: [] };
    if (!quizzes || !quizzes.length) return 0;
    if (!track || !track.hasMap) { onLog('경로(GPS) 정보가 없는 코스라 마을 퀴즈를 낼 수 없습니다.'); return 0; }
    const { d, lat, lon } = track.samples;
    for (const q of quizzes) {
      for (let i = 0; i < d.length; i++) {
        if (Course.haversine({ lat: lat[i], lon: lon[i] }, { lat: q.lat, lon: q.lng }) <= q.radius) {
          triggers.push({ d: d[i], q });
          break;
        }
      }
    }
    triggers.sort((a, b) => a.d - b.d);
    onLog(`마을 퀴즈 ${triggers.length}문제가 이 코스에 있습니다` +
      (triggers.length ? ` (${triggers.map((t) => `${t.q.place} ${(t.d / 1000).toFixed(1)} km`).join(', ')})` : ''));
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
  const spots = () => triggers.map((t) => ({ id: t.q.id, place: t.q.place, lat: t.q.lat, lng: t.q.lng, d: t.d }));
  const nextSpot = () => (next < triggers.length ? { place: triggers[next].q.place, d: triggers[next].d } : null);

  // 미리보기: 주행 없이 카드 하나를 띄워 풀어 보기 (quiz-preview.html)
  function preview(q, log) {
    if (log) onLog = log;
    if (!result) result = { score: 0, correct: 0, answers: [] };
    close();
    show(q);
  }

  return { prepare, check, close, spots, nextSpot, preview, onAnswer: (fn) => { onAnswer = fn; },
    result: () => result, count: () => triggers.length };
})();
