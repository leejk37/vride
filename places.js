// vride 마을 이름: 코스를 따라 약 150 m마다 OpenStreetMap 주소 찾기(Nominatim, 키 필요 없음)로 동네 이름을 미리 찾아 둠
// Nominatim 이용 규칙: 1초에 1번 이하, 결과는 저장해서 다시 쓰기 → 이 PC 브라우저에 저장(localStorage)해 두고 다음부터는 묻지 않음

const Places = (() => {
  const EVERY = 150;                 // m마다 한 번 찾기
  const GAP_MS = 1100;               // 요청 간격 (1초에 1번 이하)
  let list = [], runId = 0;

  const cacheKey = (lat, lon) => `vride.place.${lat.toFixed(3)},${lon.toFixed(3)}`;   // 약 100 m 칸
  function cached(lat, lon) { try { return localStorage.getItem(cacheKey(lat, lon)); } catch (e) { return null; } }
  function save(lat, lon, name) { try { localStorage.setItem(cacheKey(lat, lon), name); } catch (e) {} }

  // 주소에서 「면·읍·동 + 리·마을」 이름만 골라 짧게
  function shortName(addr) {
    if (!addr) return '';
    const big = addr.town || addr.city_district || addr.borough || addr.suburb || '';
    const small = addr.village || addr.hamlet || addr.neighbourhood || addr.quarter || '';
    return [...new Set([big, small].filter(Boolean))].join(' ');
  }

  async function lookup(lat, lon) {
    const hit = cached(lat, lon);
    if (hit !== null) return { name: hit, fromCache: true };
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&accept-language=ko&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const name = shortName((await r.json()).address);
    save(lat, lon, name);
    return { name, fromCache: false };
  }

  // 코스가 정해지면 한 번 부름. 찾는 대로 list에 채워지므로 주행 중에도 계속 늘어남
  async function prepare(track, onLog = () => {}) {
    const my = ++runId;
    list = [];
    if (!track || !track.hasMap) return;
    let asked = 0;
    for (let d = 0; d <= track.length; d += EVERY) {
      if (my !== runId) return;                         // 다른 코스로 바뀌면 그만
      const p = track.posAt(d);
      try {
        const { name, fromCache } = await lookup(p.lat, p.lon);
        if (name) list.push({ d, name });
        if (!fromCache) { asked++; await new Promise((r) => setTimeout(r, GAP_MS)); }
      } catch (e) {
        onLog('마을 이름을 찾지 못했습니다: ' + e.message, true);
        return;
      }
    }
    onLog(`마을 이름 ${new Set(list.map((x) => x.name)).size}곳 준비 (새로 찾은 곳 ${asked}번)`);
  }

  // 달린 거리 d에서의 마을 이름
  function at(d) {
    let name = '';
    for (const p of list) { if (p.d <= d + EVERY / 2) name = p.name; else break; }
    return name;
  }

  return { prepare, at };
})();
