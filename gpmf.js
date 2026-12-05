// vride 고프로 GPS 추출 모듈
// 고프로 MP4의 텔레메트리 트랙(gpmd)에서 GPS5/GPS9를 모두 읽어 [시간, 위도, 경도, 고도, 속도] 배열을 만든다.
// 수 GB 영상도 업로드 없이 브라우저에서 필요한 부분(헤더와 텔레메트리 조각)만 읽는다.
// 「MP4 GPS 메타데이터 검사기」(mp4_gps_checker.html)의 MP4·GPMF 해석 코드를 바탕으로 전체 구간을 읽도록 넓힌 것.

const GPMF = (() => {
  const ascii = (dv, o, n) => {
    let s = '';
    for (let i = 0; i < n && o + i < dv.byteLength; i++) s += String.fromCharCode(dv.getUint8(o + i));
    return s;
  };
  const u64 = (dv, o) => dv.getUint32(o, false) * 4294967296 + dv.getUint32(o + 4, false);
  async function slice(file, start, len) {
    return new DataView(await file.slice(start, Math.min(file.size, start + len)).arrayBuffer());
  }

  // --- MP4 상자(box) 읽기 ---
  async function topBoxes(file) {
    const boxes = [];
    let off = 0;
    while (off + 8 <= file.size) {
      const dv = await slice(file, off, 16);
      let size = dv.getUint32(0, false), head = 8;
      const type = ascii(dv, 4, 4);
      if (size === 1) { size = u64(dv, 8); head = 16; } else if (size === 0) size = file.size - off;
      if (size < head) break;
      boxes.push({ type, offset: off, size, head });
      off += size;
    }
    return boxes;
  }
  function children(dv, start, end) {
    const list = [];
    let p = start;
    while (p + 8 <= end) {
      let size = dv.getUint32(p, false), head = 8;
      const type = ascii(dv, p + 4, 4);
      if (size === 1) { size = u64(dv, p + 8); head = 16; } else if (size === 0) size = end - p;
      if (size < head || p + size > end) break;
      list.push({ type, start: p, data: p + head, end: p + size });
      p += size;
    }
    return list;
  }
  const child = (dv, box, type) => children(dv, box.data, box.end).find((b) => b.type === type) || null;

  // --- 텔레메트리 트랙의 표본(sample) 위치와 시간표 만들기 ---
  function sampleTable(dv, stbl, timescale) {
    const stsz = child(dv, stbl, 'stsz'), stsc = child(dv, stbl, 'stsc'), stts = child(dv, stbl, 'stts');
    const stco = child(dv, stbl, 'stco'), co64 = child(dv, stbl, 'co64');
    if (!stsz || !stsc || !stts || !(stco || co64)) return [];

    const uniform = dv.getUint32(stsz.data + 4, false), count = dv.getUint32(stsz.data + 8, false);
    const sizes = [];
    for (let i = 0; i < count; i++) sizes.push(uniform || dv.getUint32(stsz.data + 12 + i * 4, false));

    const chunks = [];
    if (stco) { const n = dv.getUint32(stco.data + 4, false); for (let i = 0; i < n; i++) chunks.push(dv.getUint32(stco.data + 8 + i * 4, false)); }
    else { const n = dv.getUint32(co64.data + 4, false); for (let i = 0; i < n; i++) chunks.push(u64(dv, co64.data + 8 + i * 8)); }

    const scEntries = [];
    const nsc = dv.getUint32(stsc.data + 4, false);
    for (let i = 0; i < nsc; i++) {
      const o = stsc.data + 8 + i * 12;
      scEntries.push({ first: dv.getUint32(o, false), per: dv.getUint32(o + 4, false) });
    }

    const deltas = [];
    const nts = dv.getUint32(stts.data + 4, false);
    for (let i = 0; i < nts; i++) {
      const o = stts.data + 8 + i * 8;
      const c = dv.getUint32(o, false), d = dv.getUint32(o + 4, false);
      for (let k = 0; k < c; k++) deltas.push(d);
    }

    const samples = [];
    let s = 0, t = 0;
    for (let c = 0; c < chunks.length && s < count; c++) {
      let per = 0;
      for (const e of scEntries) if (c + 1 >= e.first) per = e.per;
      let off = chunks[c];
      for (let k = 0; k < per && s < count; k++, s++) {
        const dur = (deltas[s] || deltas[deltas.length - 1] || timescale) / timescale;
        samples.push({ offset: off, size: sizes[s], t, dur });
        off += sizes[s];
        t += dur;
      }
    }
    return samples;
  }

  // --- GPMF(KLV) 해석: GPS5 / GPS9 ---
  function readNums(dv, o, type, size, rep) {
    const v = [];
    for (let i = 0; i < rep; i++) {
      const p = o + i * size;
      if (type === 'l') v.push(dv.getInt32(p, false));
      else if (type === 'L') v.push(dv.getUint32(p, false));
      else if (type === 's') v.push(dv.getInt16(p, false));
      else if (type === 'S') v.push(dv.getUint16(p, false));
      else if (type === 'f') v.push(dv.getFloat32(p, false));
    }
    return v;
  }
  function parseKlv(dv, start, end, out, ctx) {
    let p = start;
    while (p + 8 <= end) {
      const key = ascii(dv, p, 4), type = dv.getUint8(p + 4), tc = String.fromCharCode(type);
      const size = dv.getUint8(p + 5), rep = dv.getUint16(p + 6, false);
      const bytes = size * rep, next = p + 8 + Math.ceil(bytes / 4) * 4, d = p + 8;
      if (next > end) break;
      if (type === 0) {
        parseKlv(dv, d, d + bytes, out, { scal: null, fix: null, dop: null });   // 스트림마다 배율·상태를 새로 시작
      } else if (key === 'SCAL') {
        ctx.scal = readNums(dv, d, tc, size, rep);
      } else if (key === 'GPSF') {
        ctx.fix = dv.getUint32(d, false);
      } else if (key === 'GPSP') {
        ctx.dop = dv.getUint16(d, false) / 100;
      } else if (key === 'GPS9' && size === 32) {
        const sc = ctx.scal && ctx.scal.length >= 9 ? ctx.scal : [1e7, 1e7, 1e3, 1e3, 1e2, 1, 1e3, 1e2, 1];
        for (let i = 0; i < rep; i++) {
          const o = d + i * 32;
          out.gps9.push({
            lat: dv.getInt32(o, false) / sc[0], lon: dv.getInt32(o + 4, false) / sc[1],
            alt: dv.getInt32(o + 8, false) / sc[2], spd: dv.getInt32(o + 12, false) / sc[3],
            dop: dv.getUint16(o + 28, false) / sc[7], fix: dv.getUint16(o + 30, false),
          });
        }
      } else if (key === 'GPS5' && size === 20) {
        const sc = ctx.scal && ctx.scal.length >= 5 ? ctx.scal : [1e7, 1e7, 1e3, 1e3, 1e2];
        for (let i = 0; i < rep; i++) {
          const o = d + i * 20;
          out.gps5.push({
            lat: dv.getInt32(o, false) / sc[0], lon: dv.getInt32(o + 4, false) / sc[1],
            alt: dv.getInt32(o + 8, false) / sc[2], spd: dv.getInt32(o + 12, false) / sc[3],
            dop: ctx.dop, fix: ctx.fix,
          });
        }
      }
      p = next;
    }
  }

  // 위치가 잡힌(3D 또는 2D) 쓸 만한 점만 남김
  const good = (g) => (g.fix == null || g.fix >= 2) && (g.dop == null || g.dop < 10) &&
    Math.abs(g.lat) > 0.0001 && Math.abs(g.lat) <= 90 && Math.abs(g.lon) <= 180;

  /**
   * 영상 파일에서 GPS를 모두 읽는다.
   * 반환: { points: [{t, lat, lon, alt, spd}], duration, format } — 텔레메트리 표본(보통 1초)마다 평균 1점
   * GPS가 없으면 points가 빈 배열. onProgress(0~1)로 진행률을 알려 줌.
   */
  async function extract(file, onProgress = () => {}) {
    const top = await topBoxes(file);
    const moov = top.find((b) => b.type === 'moov');
    if (!moov) throw new Error('MP4 헤더(moov)를 찾지 못했습니다.');
    if (moov.size > 64 * 1024 * 1024) throw new Error('MP4 헤더가 너무 큽니다.');
    const dv = await slice(file, moov.offset, moov.size);
    const root = { data: moov.head, end: dv.byteLength };

    let duration = null;
    const mvhd = child(dv, root, 'mvhd');
    if (mvhd) {
      const v = dv.getUint8(mvhd.data);
      duration = v === 1 ? u64(dv, mvhd.data + 24) / dv.getUint32(mvhd.data + 20, false)
                         : dv.getUint32(mvhd.data + 16, false) / dv.getUint32(mvhd.data + 12, false);
    }

    let samples = null;
    for (const trak of children(dv, root.data, root.end).filter((b) => b.type === 'trak')) {
      const mdia = child(dv, trak, 'mdia'); if (!mdia) continue;
      const minf = child(dv, mdia, 'minf'); if (!minf) continue;
      const stbl = child(dv, minf, 'stbl'); if (!stbl) continue;
      const stsd = child(dv, stbl, 'stsd');
      if (!stsd || ascii(dv, stsd.data + 12, 4) !== 'gpmd') continue;
      const mdhd = child(dv, mdia, 'mdhd');
      const ts = mdhd ? (dv.getUint8(mdhd.data) === 1 ? dv.getUint32(mdhd.data + 20, false) : dv.getUint32(mdhd.data + 12, false)) : 1000;
      samples = sampleTable(dv, stbl, ts || 1000);
      break;
    }
    if (!samples || !samples.length) return { points: [], duration, format: null };

    const points = [];
    let format = null;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const sdv = await slice(file, s.offset, s.size);
      const out = { gps5: [], gps9: [] };
      parseKlv(sdv, 0, sdv.byteLength, out, { scal: null, fix: null, dop: null });
      const list = (out.gps9.length ? out.gps9 : out.gps5).filter(good);
      if (out.gps9.length) format = 'GPS9'; else if (out.gps5.length && !format) format = 'GPS5';
      if (list.length) {
        const avg = (k) => list.reduce((a, g) => a + g[k], 0) / list.length;
        points.push({ t: s.t + s.dur / 2, lat: avg('lat'), lon: avg('lon'), alt: avg('alt'), spd: avg('spd') });
      }
      if (i % 20 === 0) onProgress(i / samples.length);
    }
    onProgress(1);
    return { points, duration, format };
  }

  return { extract };
})();

if (typeof module !== 'undefined') module.exports = GPMF;   // node 시험용
