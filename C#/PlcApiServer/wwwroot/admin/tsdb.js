// ============================================================================
// 시계열 DB 탭 — 화면 구성만 (2026-12-07)
//  - 좌: 모니터링 태그 폴더(folders) + 온도 태그 설비(tb_temp_tag.equip_id)
//  - 가운데: 고른 폴더/설비의 태그 — 체크박스(처음엔 모두 해제 · '추천 선택' = 사용 중인 WORD · 온도 태그)
//            검색 · 타입/상태 필터 · 정렬 · 주소 범위 선택 · Shift 범위 선택
//  - 우: 선택 요약 + [설정 | SQL 미리보기 | 운영 · 관리]
//  서버는 조회 API만 쓴다. 선택 · 설정은 이 브라우저(localStorage)에만 임시 저장 — 시계열 DB는 아직 미구현.
//  tags.js의 api · escapeHtml · showToast · badge · wirePager · updatePagerUI · bindLiveSearch를 그대로 쓴다.
// ============================================================================
(function () {
  const DEF_FOLDER_MS = 2000;   // 알람·폴더 기본 읽기 주기
  const DEF_TREND_MS = 30000;   // 트렌드(온도) 기본 읽기 주기
  // 저장량 추정(행 1개) — TimescaleDB 좁은 테이블(time, tag_id, value) + 인덱스 기준 대략값
  const BYTES_RAW = 60;
  const BYTES_COMPRESSED = 6;
  const DRAFT_KEY = 'tsdbDraft.v2';   // v2: 기본 해제 — v1(기본 선택 기준 차이값)과 의미가 달라 키를 바꿨다
  const CFG_IDS = ['tsdbEngine', 'tsdbTimeType', 'tsdbPrecision', 'tsdbTimeBase', 'tsdbTz', 'tsdbStamp',
    'tsdbMode', 'tsdbPeriod', 'tsdbDeadband', 'tsdbDeadbandType', 'tsdbHeartbeat', 'tsdbBitMode',
    'tsdbChunk', 'tsdbCompress', 'tsdbRetainRaw', 'tsdbArchive', 'tsdbAggBucket', 'tsdbRetainAgg',
    'tsdbBatchMs', 'tsdbBatchRows', 'tsdbOutage', 'tsdbBufferHours', 'tsdbRetrySec', 'tsdbAlertAfter',
    'tsdbArchiveRun', 'tsdbJobWindow', 'tsdbBackup', 'tsdbBackupKeep'];
  const RECOMMENDED = {
    tsdbEngine: 'timescale', tsdbTimeType: 'tstz', tsdbPrecision: 'ms', tsdbTimeBase: 'poll',
    tsdbTz: 'Asia/Seoul', tsdbStamp: 'batch',
    tsdbMode: 'mixed', tsdbPeriod: 'plc', tsdbDeadband: '0.5', tsdbDeadbandType: 'abs', tsdbHeartbeat: '10', tsdbBitMode: 'change',
    tsdbChunk: '1 day', tsdbCompress: '7', tsdbRetainRaw: '12', tsdbArchive: '12', tsdbAggBucket: '1 minute', tsdbRetainAgg: '60',
    tsdbBatchMs: '1000', tsdbBatchRows: '5000', tsdbOutage: 'file', tsdbBufferHours: '24', tsdbRetrySec: '10', tsdbAlertAfter: '3',
    tsdbArchiveRun: 'monthly', tsdbJobWindow: 'night', tsdbBackup: 'weekly', tsdbBackupKeep: '4',
  };
  // 집계 단위별: 화면 글자 · 뷰 이름 꼬리 · 연속 집계가 다시 계산할 범위 · 실행 간격
  const AGG = {
    '10 seconds': { t: '10초', sfx: '10s', start: '10 minutes', every: '1 minute', qdb: '10s' },
    '1 minute': { t: '1분', sfx: '1m', start: '1 hour', every: '1 minute', qdb: '1m' },
    '5 minutes': { t: '5분', sfx: '5m', start: '3 hours', every: '5 minutes', qdb: '5m' },
    '15 minutes': { t: '15분', sfx: '15m', start: '6 hours', every: '15 minutes', qdb: '15m' },
    '1 hour': { t: '1시간', sfx: '1h', start: '1 day', every: '1 hour', qdb: '1h' },
  };
  const UNIT_MS = { second: 1e3, seconds: 1e3, minute: 6e4, minutes: 6e4, hour: 36e5, hours: 36e5, day: 864e5, days: 864e5, month: 2592e6, months: 2592e6 };
  function intervalMs(s) { const [n, u] = String(s).split(' '); return Number(n) * UNIT_MS[u]; }
  function selText(id) { const el = $(id); return (el.options[el.selectedIndex]?.text || '').replace(/ — 추천$/, ''); }

  const st = {
    loaded: false,
    loading: false,
    on: false,
    folders: [],
    folderTags: [],
    tempTags: [],
    plcById: new Map(),
    src: null,              // { kind: 'folder' | 'equip', id }
    picked: new Map(),      // key → true (선택한 것만 — 처음엔 비어 있음)
    search: '',
    typeFilter: '',
    stateFilter: '',
    sort: { key: null, dir: 'asc' },
    page: 1,
    pageSize: 100,
    lastClickKey: null,     // Shift 범위 선택 기준
    draftAt: null,
  };

  const $ = (id) => document.getElementById(id);

  // ── 태그 공통 ────────────────────────────────────────────────────
  function keyOf(t) { return (t.kind === 'folder' ? 'f:' : 't:') + t.id; }
  // 처음엔 모두 해제. '추천 선택'은 사용 중인 WORD · 온도 태그만 고른다(BIT는 값이 자주 안 바뀌어 제외)
  function isRecommended(t) { return t.enabled && t.type !== 'BIT'; }
  function isChecked(t) { return st.picked.get(keyOf(t)) === true; }
  function setChecked(t, v) {
    const k = keyOf(t);
    if (v) st.picked.set(k, true); else st.picked.delete(k);
  }
  function allTags() { return st.folderTags.concat(st.tempTags); }

  function periodMs(t) {
    const sel = $('tsdbPeriod').value;
    if (sel !== 'plc') return Number(sel) * 1000;
    const p = st.plcById.get(t.plcId);
    if (t.kind === 'folder') return (p && p.foldersPollMs) || DEF_FOLDER_MS;
    return (p && p.trendPollMs) || DEF_TREND_MS;
  }
  function secText(ms) {
    if (ms >= 3600000 && ms % 3600000 === 0) return `${ms / 3600000}시간`;
    if (ms >= 60000 && ms % 60000 === 0) return `${ms / 60000}분`;
    return `${+(ms / 1000).toFixed(2)}초`;
  }

  function tagsOf(src) {
    if (!src) return [];
    if (src.kind === 'folder') return st.folderTags.filter((t) => t.folderId === src.id);
    return st.tempTags.filter((t) => t.equipId === src.id);
  }
  function groupName(t) {
    if (t.kind === 'equip') return t.equipId;
    const f = st.folders.find((x) => x.id === t.folderId);
    return f ? f.name : String(t.folderId);
  }

  function fmtCount(n) {
    if (n >= 1e8) return `${(n / 1e8).toFixed(1)}억`;
    if (n >= 1e4) return `${Math.round(n / 1e4).toLocaleString()}만`;
    return Math.round(n).toLocaleString();
  }
  function fmtBytes(b) {
    if (b >= 1e12) return `${(b / 1e12).toFixed(1)}TB`;
    if (b >= 1e9) return `${(b / 1e9).toFixed(1)}GB`;
    if (b >= 1e6) return `${(b / 1e6).toFixed(0)}MB`;
    return `${Math.max(1, Math.round(b / 1e3))}KB`;
  }
  function hhmm(d) { return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }

  // ── 불러오기(조회만) ─────────────────────────────────────────────
  async function load() {
    if (st.loading) return;
    st.loading = true;
    if (!st.loaded) $('tsdbFolderList').innerHTML = '<li class="tsdb-src-empty">불러오는 중...</li>';
    try {
      const [f, ft, tt, pl] = await Promise.all([
        api('GET', '/api/admin/folders'),
        api('GET', '/api/admin/foldertags'),
        api('GET', '/api/admin/temptags'),
        api('GET', '/api/admin/plcs'),
      ]);
      st.folders = f.folders || [];
      st.folderTags = (ft.tags || []).map((t) => ({
        kind: 'folder', id: t.id, name: t.name, address: t.address, plcId: t.plcId,
        type: t.type, enabled: !!t.enabled, folderId: t.folderId,
      }));
      st.tempTags = (tt.tags || []).map((t) => ({
        kind: 'equip', id: t.tempId, name: t.tagName, address: t.address, plcId: t.plcId,
        type: '온도', enabled: !!t.enabled, equipId: t.equipId || '(설비 없음)',
      }));
      st.plcById = new Map((pl.plcs || []).map((p) => [p.plcId, p]));
      const firstLoad = !st.loaded;
      st.loaded = true;
      if (firstLoad) restoreDraft();
      if (!st.src || !tagsOf(st.src).length) {
        const first = st.folders.find((x) => tagsOf({ kind: 'folder', id: x.id }).length);
        st.src = first ? { kind: 'folder', id: first.id } : null;
      }
      renderAll();
      if (!firstLoad) showToast('목록을 다시 불러왔습니다(선택은 그대로)', 'success');
    } catch (e) {
      if (!st.loaded) $('tsdbFolderList').innerHTML = '<li class="tsdb-src-empty">불러오지 못했습니다</li>';
      showToast('시계열 DB 화면 조회 실패: ' + e.message, 'error');
    } finally {
      st.loading = false;
    }
  }

  // ── 좌측 폴더 · 설비 ─────────────────────────────────────────────
  function countHtml(list) {
    const on = list.reduce((a, t) => a + (isChecked(t) ? 1 : 0), 0);
    return `<span class="tsdb-src-count${on ? '' : ' is-zero'}" title="선택 ${on.toLocaleString()} / 전체 ${list.length.toLocaleString()}">${on.toLocaleString()}<i>/${list.length.toLocaleString()}</i></span>`;
  }
  function isSel(src) { return st.src && st.src.kind === src.kind && st.src.id === src.id; }
  function srcName(src) {
    if (src.kind === 'equip') return src.id;
    const f = st.folders.find((x) => x.id === src.id);
    return f ? f.name : String(src.id);
  }
  function equipIds() { return [...new Set(st.tempTags.map((t) => t.equipId))].sort(); }

  function renderSources() {
    const byParent = new Map();
    st.folders.forEach((f) => {
      const pid = f.parentId ?? null;
      if (!byParent.has(pid)) byParent.set(pid, []);
      byParent.get(pid).push(f);
    });
    const rows = [];
    const seen = new Set();
    (function walk(pid, depth) {
      (byParent.get(pid) || []).forEach((f) => {
        if (seen.has(f.id)) return;
        seen.add(f.id);
        rows.push({ f, depth });
        walk(f.id, depth + 1);
      });
    })(null, 0);

    const fl = $('tsdbFolderList');
    fl.innerHTML = rows.length ? '' : '<li class="tsdb-src-empty">폴더가 없습니다</li>';
    rows.forEach(({ f, depth }) => fl.appendChild(srcRow({ kind: 'folder', id: f.id }, f.name, depth)));

    const el = $('tsdbEquipList');
    const eqs = equipIds();
    el.innerHTML = eqs.length ? '' : '<li class="tsdb-src-empty">온도 태그가 없습니다</li>';
    eqs.forEach((eq) => el.appendChild(srcRow({ kind: 'equip', id: eq }, eq, 0)));
  }
  function srcRow(src, name, depth) {
    const li = document.createElement('li');
    li.className = `folder-row depth-${Math.min(depth, 2)}${isSel(src) ? ' is-selected' : ''}`;
    li.tabIndex = 0;
    li.setAttribute('role', 'button');
    li.innerHTML = `<span class="fr-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>${countHtml(tagsOf(src))}`;
    li.addEventListener('click', () => pickSource(src));
    li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickSource(src); } });
    return li;
  }

  function pickSource(src) {
    st.src = src;
    st.page = 1;
    st.lastClickKey = null;
    renderSources();
    renderTags();
    renderSummary();
  }

  // ── 가운데 태그 표 ───────────────────────────────────────────────
  const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
  function viewList() {
    const q = st.search.trim().toLowerCase();
    let list = tagsOf(st.src);
    if (q) list = list.filter((t) => [t.name, t.address, t.plcId].some((v) => String(v ?? '').toLowerCase().includes(q)));
    if (st.typeFilter) list = list.filter((t) => t.type === st.typeFilter);
    if (st.stateFilter === 'on') list = list.filter(isChecked);
    else if (st.stateFilter === 'off') list = list.filter((t) => !isChecked(t));
    else if (st.stateFilter === 'disabled') list = list.filter((t) => !t.enabled);
    if (st.sort.key) {
      const k = st.sort.key;
      const dir = st.sort.dir === 'asc' ? 1 : -1;
      list = [...list].sort((a, b) => dir * collator.compare(String(a[k] ?? ''), String(b[k] ?? '')));
    }
    return list;
  }
  function pageRows(view) { return view.slice((st.page - 1) * st.pageSize, st.page * st.pageSize); }

  function renderCount() {
    const all = tagsOf(st.src);
    const view = viewList();
    const on = all.reduce((a, t) => a + (isChecked(t) ? 1 : 0), 0);
    const filtered = view.length !== all.length;
    $('tsdbTagCount').textContent = `선택 ${on.toLocaleString()} / ${all.length.toLocaleString()}` + (filtered ? ` · 표시 ${view.length.toLocaleString()}` : '');
    return view;
  }

  function renderTags() {
    const body = $('tsdbTagBody');
    const empty = $('tsdbTagEmpty');
    const pageChk = $('tsdbPageCheck');
    if (!st.src) {
      $('tsdbTagsTitle').textContent = '폴더를 선택하세요';
      $('tsdbTagCount').textContent = '';
      body.innerHTML = '';
      empty.hidden = false;
      empty.textContent = st.loaded ? '왼쪽에서 폴더나 설비를 선택하세요.' : '불러오는 중...';
      updatePagerUI('tsdb-pager', 1, 1);
      pageChk.checked = false; pageChk.indeterminate = false;
      return;
    }
    const all = tagsOf(st.src);
    $('tsdbTagsTitle').innerHTML = `<span class="tsdb-title-kind">${st.src.kind === 'folder' ? '폴더' : '설비'}</span>${escapeHtml(srcName(st.src))}`;
    const view = renderCount();

    const totalPages = Math.max(1, Math.ceil(view.length / st.pageSize));
    st.page = Math.min(Math.max(1, st.page), totalPages);
    const rows = pageRows(view);
    updatePagerUI('tsdb-pager', st.page, totalPages);

    if (!rows.length) {
      body.innerHTML = '';
      empty.hidden = false;
      empty.textContent = all.length ? '조건에 맞는 태그가 없습니다.' : '이 폴더에는 태그가 없습니다.';
      pageChk.checked = false; pageChk.indeterminate = false;
      return;
    }
    empty.hidden = true;
    body.innerHTML = rows.map((t, i) => {
      const on = isChecked(t);
      return `
      <tr class="${on ? 'is-picked' : ''}" data-i="${i}">
        <td class="tsdb-chk-col"><input type="checkbox" ${on ? 'checked' : ''} aria-label="${escapeHtml(t.name)} 저장 선택"></td>
        <td class="name-col tsdb-name" title="${escapeHtml(t.name)} · ${escapeHtml(t.plcId)} ${escapeHtml(t.address)}">${escapeHtml(t.name)}</td>
        <td><span class="addr">${escapeHtml(t.address)}</span></td>
        <td class="truncate-col tsdb-col-plc" title="${escapeHtml(t.plcId)}">${escapeHtml(t.plcId)}</td>
        <td>${escapeHtml(t.type)}</td>
        <td class="mono">${secText(periodMs(t))}</td>
        <td>${badge(t.enabled)}</td>
      </tr>`;
    }).join('');
    [...body.children].forEach((tr) => {
      const idx = Number(tr.dataset.i);
      const t = rows[idx];
      const cb = tr.querySelector('input');
      tr.addEventListener('click', (e) => {
        const v = e.target === cb ? cb.checked : !isChecked(t);
        // Shift: 마지막으로 누른 행부터 지금 행까지 같은 값으로
        const lastIdx = rows.findIndex((r) => keyOf(r) === st.lastClickKey);
        if (e.shiftKey && lastIdx >= 0) {
          const [a, b] = lastIdx < idx ? [lastIdx, idx] : [idx, lastIdx];
          rows.slice(a, b + 1).forEach((r) => setChecked(r, v));
          window.getSelection()?.removeAllRanges();
          st.lastClickKey = keyOf(t);
          renderTags();
          afterPick(false);
          return;
        }
        setChecked(t, v);
        st.lastClickKey = keyOf(t);
        cb.checked = v;
        tr.classList.toggle('is-picked', v);
        afterPick(true);
      });
    });
    syncPageCheck(rows);
  }
  function syncPageCheck(rows) {
    const pageChk = $('tsdbPageCheck');
    const onPage = rows.filter(isChecked).length;
    pageChk.checked = rows.length > 0 && onPage === rows.length;
    pageChk.indeterminate = onPage > 0 && onPage < rows.length;
  }

  // 체크가 바뀐 뒤 — 좌측 개수 · 표 위 개수 · 요약 · 임시 저장
  function afterPick(keepTable) {
    renderSources();
    const view = renderCount();
    if (keepTable) syncPageCheck(pageRows(view));
    renderSummary();
    saveDraft();
  }

  function bulk(list, fn) {
    if (!st.src) return;
    list.forEach(fn);
    renderTags();
    afterPick(false);
  }

  // 주소 범위: "D100-D199", "D100~D199", "M7000-M7015" — 같은 디바이스 문자끼리. X/Y처럼 16진 주소도 허용
  function parseAddr(s) {
    const m = /^([A-Za-z]+)([0-9A-Fa-f]+)(?:\.([0-9A-Fa-f]+))?$/.exec(String(s).trim());
    if (!m) return null;
    const dev = m[1].toUpperCase();
    const hex = /[A-Fa-f]/.test(m[2]) || ['X', 'Y', 'B', 'W', 'SB', 'SW'].includes(dev);
    const n = parseInt(m[2], hex ? 16 : 10);
    return Number.isFinite(n) ? { dev, n, hex } : null;
  }
  function rangeApply(v) {
    const raw = $('tsdbRangeInput').value.trim();
    const parts = raw.split(/\s*[-~]\s*/);
    const a = parseAddr(parts[0]);
    const b = parseAddr(parts[1] ?? parts[0]);
    if (!st.src) { showToast('먼저 왼쪽에서 폴더나 설비를 고르세요', 'error'); return; }
    if (!a || !b || a.dev !== b.dev) { showToast('주소 범위를 "D100-D199"처럼 같은 디바이스로 입력하세요', 'error'); $('tsdbRangeInput').focus(); return; }
    const lo = Math.min(a.n, b.n);
    const hi = Math.max(a.n, b.n);
    const hits = tagsOf(st.src).filter((t) => {
      const p = parseAddr(t.address);
      return p && p.dev === a.dev && p.n >= lo && p.n <= hi;
    });
    if (!hits.length) { showToast(`이 폴더에 ${raw} 범위의 태그가 없습니다`, 'error'); return; }
    bulk(hits, (t) => setChecked(t, v));
    showToast(`${raw} 범위 ${hits.length.toLocaleString()}개를 ${v ? '선택' : '해제'}했습니다`, 'success');
  }

  // ── 우측 요약 ───────────────────────────────────────────────────
  function groups() {
    const g = st.folders.map((f) => ({ src: { kind: 'folder', id: f.id }, name: f.name }));
    equipIds().forEach((eq) => g.push({ src: { kind: 'equip', id: eq }, name: eq }));
    return g;
  }
  function renderSummary() {
    let totalTags = 0;
    let totalRows = 0;
    const lines = [];
    groups().forEach((g) => {
      const picked = tagsOf(g.src).filter(isChecked);
      if (!picked.length) return;
      const periods = picked.map(periodMs);
      const rowsPerDay = periods.reduce((a, ms) => a + 86400000 / ms, 0);
      const mn = Math.min(...periods);
      const mx = Math.max(...periods);
      totalTags += picked.length;
      totalRows += rowsPerDay;
      lines.push(`<tr class="${isSel(g.src) ? 'is-current' : ''}" data-kind="${g.src.kind}" data-id="${escapeHtml(String(g.src.id))}" title="눌러서 이 묶음 보기">
        <td><span class="tsdb-sum-kind">${g.src.kind === 'folder' ? '폴더' : '설비'}</span>${escapeHtml(g.name)}</td>
        <td class="num">${picked.length.toLocaleString()}</td>
        <td class="num">${mn === mx ? secText(mn) : `${secText(mn)}~`}</td>
        <td class="num">${fmtCount(rowsPerDay)}</td>
      </tr>`);
    });
    const sb = $('tsdbSumBody');
    sb.innerHTML = lines.join('') || '<tr><td colspan="4" class="tsdb-sum-empty">선택한 태그가 없습니다</td></tr>';
    sb.querySelectorAll('tr[data-kind]').forEach((tr) => tr.addEventListener('click', () => {
      pickSource({ kind: tr.dataset.kind, id: tr.dataset.kind === 'folder' ? Number(tr.dataset.id) : tr.dataset.id });
    }));
    // 지금 보고 있는 묶음 줄이 요약 표 스크롤 밖이면 보이게
    const cur = sb.querySelector('tr.is-current');
    const wrap = sb.closest('.tsdb-sum-wrap');
    if (cur && wrap) {
      const top = cur.offsetTop - 28;
      if (top < wrap.scrollTop || cur.offsetTop + cur.offsetHeight > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = Math.max(0, top);
    }
    $('tsdbSumTotal').innerHTML = `<b>${totalTags.toLocaleString()}</b>개 태그 · <b>${lines.length}</b>개 묶음 · 하루 약 <b>${fmtCount(totalRows)}</b>행`;

    const month = totalRows * 30;
    const mode = $('tsdbMode').value;
    const comp = Number($('tsdbCompress').value);
    $('tsdbSizeHint').textContent = totalRows
      ? `읽을 때마다 저장하면 한 달 원본 약 ${fmtBytes(month * BYTES_RAW)}`
        + (comp ? `, 압축 후 약 ${fmtBytes(month * BYTES_COMPRESSED)}(추정).` : '(압축 안 함, 추정).')
        + (mode === 'every' ? '' : mode === 'agg' ? ' 주기마다 평균 · 최소 · 최대만 남기면 행 수는 같고 값 칸만 늘어납니다.' : ' 바뀔 때만 저장하면 보통 5~20배 적습니다.')
      : '';
    renderTiers();
    renderChanges();
    renderSql();
  }

  function monthsText(m) { return m >= 12 && m % 12 === 0 ? `${m / 12}년` : `${m}개월`; }
  function renderTiers() {
    const comp = Number($('tsdbCompress').value);
    const raw = Number($('tsdbRetainRaw').value);
    const agg = Number($('tsdbRetainAgg').value);
    const arc = Number($('tsdbArchive').value);
    const arcOn = arc > 0 && (!raw || arc < raw);          // 원본 삭제보다 먼저 이관
    const rawEnd = raw ? monthsText(raw) : '계속';
    const hotEnd = comp ? `${comp}일` : (arcOn ? monthsText(arc) : rawEnd);
    const items = [[`0 ~ ${hotEnd}`, comp ? '운영 DB · 원본 그대로(쓰기 빠름)' : '운영 DB · 원본 그대로(압축 안 함)']];
    if (comp) items.push([`${comp}일 ~ ${arcOn ? monthsText(arc) : rawEnd}`, '운영 DB · 원본 압축']);
    if (arcOn) items.push([`${monthsText(arc)} ~ ${rawEnd}`, '보관용 DB로 이관, 운영 DB에서는 삭제']);
    if (raw) items.push([`${monthsText(raw)} 이후`, arcOn ? '보관용 DB에서도 삭제' : arc ? '보관용 DB로 이관, 운영 DB에서는 삭제' : '원본 삭제']);
    else items.push(['삭제 안 함', arcOn ? '보관용 DB에 계속 보관 — 보관용 DB 디스크가 계속 늘어납니다' : '원본을 계속 보관 — 디스크가 계속 늘어납니다']);
    items.push([`${AGG[$('tsdbAggBucket').value].t} 집계`, `평균 · 최소 · 최대 ${agg ? monthsText(agg) : '계속'} 보관`]);
    $('tsdbTiers').innerHTML = items.map(([a, b]) => `<li><b>${a}</b><span>${b}</span></li>`).join('');
  }

  // ── 운영 · 관리: 선택 목록(묶음별 개수) ─────────────────────────
  function renderChanges() {
    const byGroup = new Map();
    let total = 0;
    allTags().forEach((t) => {
      if (!isChecked(t)) return;
      total++;
      const g = groupName(t);
      byGroup.set(g, (byGroup.get(g) || 0) + 1);
    });
    $('tsdbChangeTotal').innerHTML = total
      ? `<b>${total.toLocaleString()}</b>개 선택 · 묶음 ${byGroup.size.toLocaleString()}개`
      : '선택한 태그가 없습니다';
    $('tsdbChangeList').innerHTML = [...byGroup.entries()].map(([g, c]) =>
      `<li><span>${escapeHtml(g)}</span><span class="num">${c.toLocaleString()}</span></li>`).join('');
    $('tsdbChangeReset').disabled = !total;
  }

  // ── SQL 미리보기 ────────────────────────────────────────────────
  function sqlTimeType() {
    const tt = $('tsdbTimeType').value;
    if (tt.startsWith('epoch')) return 'BIGINT';
    return tt === 'ts' ? 'TIMESTAMP' : 'TIMESTAMPTZ';
  }
  // 수집 · 쓰기 설정 — DB가 아니라 C# 서버가 지킬 값이라 SQL 맨 위에 주석으로 남긴다
  function sqlHeader() {
    const mode = $('tsdbMode').value;
    const db = $('tsdbDeadband').value;
    const lines = [
      `-- 수집: ${selText('tsdbMode')} · 주기 ${selText('tsdbPeriod')}`
        + (mode === 'mixed' || mode === 'change' ? ` · 데드밴드 ${db}${$('tsdbDeadbandType').value === 'pct' ? '%' : ''}` : '')
        + (mode === 'mixed' ? ` · 변화 없어도 ${selText('tsdbHeartbeat')}` : '')
        + ` · BIT ${selText('tsdbBitMode')}`,
      `-- 시각: ${selText('tsdbTimeBase')} · ${selText('tsdbPrecision')} · ${selText('tsdbStamp')} · 화면 ${selText('tsdbTz')}`,
      `-- 쓰기: ${selText('tsdbBatchMs')}마다 최대 ${selText('tsdbBatchRows')} · DB 끊기면 ${selText('tsdbOutage')}`
        + ($('tsdbOutage').value === 'drop' ? '' : `(최대 ${selText('tsdbBufferHours')})`)
        + ` · 재연결 ${selText('tsdbRetrySec')} · 알림 ${selText('tsdbAlertAfter')}`,
      `-- 작업: 이관 ${selText('tsdbArchiveRun')} · 압축/삭제 ${selText('tsdbJobWindow')} · 백업 ${selText('tsdbBackup')}`
        + ($('tsdbBackup').value === 'none' ? '' : `(${selText('tsdbBackupKeep')} 보관)`),
    ];
    return lines.join('\n') + '\n\n';
  }
  function sqlStr(s) { return `'${String(s).replace(/'/g, "''")}'`; }
  function renderSql() {
    const engine = $('tsdbEngine').value;
    const comp = $('tsdbCompress').value;
    const raw = $('tsdbRetainRaw').value;
    const agg = Number($('tsdbRetainAgg').value);
    const arc = Number($('tsdbArchive').value);
    const chunk = $('tsdbChunk').value;
    const tt = $('tsdbTimeType').value;
    const prec = $('tsdbPrecision').value;
    const aggB = $('tsdbAggBucket').value;
    const ag = AGG[aggB];
    const picked = allTags().filter(isChecked);
    const sample = picked.slice(0, 5).map((t, i) =>
      `  (${i + 1}, ${sqlStr(t.kind)}, ${t.id}, ${sqlStr(groupName(t))}, ${sqlStr(t.name)}, ${sqlStr(t.plcId)}, ${sqlStr(t.address)}, ${sqlStr(t.type)})`);
    const more = picked.length > 5 ? `\n  -- … 외 ${(picked.length - 5).toLocaleString()}개` : '';
    const tagSeed = picked.length
      ? `INSERT INTO ts_tag (tag_id, src_kind, src_id, group_name, tag_name, plc_id, address, data_type) VALUES\n${sample.join(',\n')};${more}`
      : '-- 선택한 태그가 없습니다';
    let sql;
    if (engine === 'questdb') {
      $('tsdbSqlEngine').textContent = 'QuestDB';
      const ms = intervalMs(chunk);
      const part = ms < 864e5 ? 'HOUR' : ms < 6048e5 ? 'DAY' : ms < 2592e6 ? 'WEEK' : 'MONTH';
      const ttl = Number(raw) ? ` TTL ${raw} MONTHS` : '';
      sql = sqlHeader() + `-- 값 테이블 (${part} 단위 파티션, 원본 ${Number(raw) ? `${raw}개월` : '계속'} 보관)
CREATE TABLE ts_value (
  time   TIMESTAMP,
  tag_id INT,
  value  DOUBLE
) TIMESTAMP(time) PARTITION BY ${part}${ttl} WAL
  DEDUP UPSERT KEYS(time, tag_id);

-- 태그 정의
CREATE TABLE ts_tag (
  tag_id INT, src_kind SYMBOL, src_id INT, group_name SYMBOL,
  tag_name VARCHAR, plc_id SYMBOL, address VARCHAR, data_type SYMBOL
);

${tagSeed}

-- ${ag.t} 집계는 조회할 때 SAMPLE BY로
SELECT time, tag_id, avg(value), min(value), max(value)
FROM ts_value WHERE time > dateadd('d', -1, now())
SAMPLE BY ${ag.qdb};${arc ? `\n\n-- ${monthsText(arc)} 지난 파티션: 보관용 DB로 내보낸 뒤 ALTER TABLE ts_value DROP PARTITION` : ''}`;
    } else {
      $('tsdbSqlEngine').textContent = 'TimescaleDB · PostgreSQL';
      const epoch = tt.startsWith('epoch');
      const perMs = tt === 'epoch_s' ? 1000 : 1;
      const epochNote = epoch
        ? `\n-- epoch(BIGINT) 시간은 integer_now 함수가 있어야 압축 · 보관 정책이 동작합니다\nCREATE FUNCTION ts_now() RETURNS BIGINT LANGUAGE SQL STABLE AS $$ SELECT (extract(epoch FROM now())${perMs === 1 ? ' * 1000' : ''})::BIGINT $$;\nSELECT set_integer_now_func('ts_value', 'ts_now');\n`
        : '';
      // epoch면 기간을 정수(밀리초/초)로 바꿔 넣는다
      const iv = (s) => (epoch ? `${intervalMs(s) / perMs} /* ${s} */` : `INTERVAL '${s}'`);
      const precNote = { us: '', ms: "  -- 밀리초까지 (date_trunc('milliseconds', ...))", cs: '  -- 0.1초 단위로 잘라서 저장', s: '  -- 초 단위로 잘라서 저장' }[prec];
      const win = $('tsdbJobWindow').value;
      const winNote = win === 'any' ? '' : `\n-- 압축 · 삭제 작업은 ${win === 'night' ? '매일 01:00' : '토요일 01:00'}에 시작하도록 옮긴다\n-- SELECT alter_job(job_id, next_start => '${win === 'night' ? '오늘 또는 내일' : '이번 토요일'} 01:00', schedule_interval => INTERVAL '${win === 'night' ? '1 day' : '7 days'}')\n--   FROM timescaledb_information.jobs WHERE hypertable_name = 'ts_value';`;
      sql = sqlHeader() + `CREATE EXTENSION IF NOT EXISTS timescaledb;

-- 태그 정의 (묶음 = 폴더 · 설비)
CREATE TABLE ts_tag (
  tag_id     INT PRIMARY KEY,
  src_kind   TEXT NOT NULL,          -- folder | equip
  src_id     INT  NOT NULL,          -- folders_tags.id | tb_temp_tag.temp_id
  group_name TEXT NOT NULL,
  tag_name   TEXT NOT NULL,
  plc_id     TEXT NOT NULL,
  address    TEXT NOT NULL,
  data_type  TEXT NOT NULL,
  UNIQUE (src_kind, src_id)
);

-- 값 (좁은 테이블: 시각 · 태그 · 값)
CREATE TABLE ts_value (
  time   ${sqlTimeType()} NOT NULL,${epoch ? `  -- epoch ${perMs === 1 ? '밀리초' : '초'}` : precNote}
  tag_id INT NOT NULL REFERENCES ts_tag (tag_id),
  value  DOUBLE PRECISION
);
SELECT create_hypertable('ts_value', by_range('time', ${iv(chunk)}));
CREATE INDEX ON ts_value (tag_id, time DESC);
${epochNote}
${Number(comp) ? `-- 압축: ${comp}일 지난 청크
ALTER TABLE ts_value SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'tag_id',
  timescaledb.compress_orderby   = 'time DESC'
);
SELECT add_compression_policy('ts_value', ${iv(`${comp} days`)});` : '-- 압축 안 함'}

${Number(raw) ? `-- 원본 보관: ${monthsText(Number(raw))}
SELECT add_retention_policy('ts_value', ${iv(`${raw} months`)});` : '-- 원본 삭제 안 함 (보관 정책 없음)'}${winNote}

-- ${ag.t} 집계 (그래프용)
CREATE MATERIALIZED VIEW ts_value_${ag.sfx} WITH (timescaledb.continuous) AS
SELECT time_bucket(${epoch ? iv(aggB) : `'${aggB}'`}, time) AS bucket, tag_id,
       avg(value) AS avg_v, min(value) AS min_v, max(value) AS max_v, count(*) AS n
FROM ts_value
GROUP BY bucket, tag_id
WITH NO DATA;
SELECT add_continuous_aggregate_policy('ts_value_${ag.sfx}',
  start_offset => ${iv(ag.start)}, end_offset => ${iv(aggB)},
  schedule_interval => INTERVAL '${ag.every}');${agg ? `\nSELECT add_retention_policy('ts_value_${ag.sfx}', ${iv(`${agg} months`)});` : ''}

${tagSeed}${arc ? `\n\n-- ${monthsText(arc)} 지난 청크: ${selText('tsdbArchiveRun')} 작업에서 보관용 DB로 복사한 뒤\n-- SELECT drop_chunks('ts_value', older_than => ${iv(`${arc} months`)});` : ''}`;
    }
    $('tsdbSql').textContent = sql;
  }

  // ── 설정 · 임시 저장 ─────────────────────────────────────────────
  function cfgValues() { return Object.fromEntries(CFG_IDS.map((id) => [id, $(id).value])); }
  function applyCfg(cfg) {
    CFG_IDS.forEach((id) => {
      if (cfg[id] == null) return;
      const el = $(id);
      if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === String(cfg[id]))) return;
      el.value = cfg[id];
    });
    syncCfg();
  }
  function syncCfg() {
    const mode = $('tsdbMode').value;
    $('tsdbDeadband').disabled = mode === 'every' || mode === 'agg';
    $('tsdbDeadbandType').disabled = $('tsdbDeadband').disabled;
    $('tsdbHeartbeat').disabled = mode !== 'mixed';
    $('tsdbBufferHours').disabled = $('tsdbOutage').value === 'drop';
    $('tsdbBackupKeep').disabled = $('tsdbBackup').value === 'none';
    // 추천값과 다른 설정은 표시
    CFG_IDS.forEach((id) => {
      const field = $(id).closest('.tsdb-field');
      if (field) field.classList.toggle('is-custom', String($(id).value) !== String(RECOMMENDED[id]));
    });
  }

  function saveDraft() {
    if (!st.loaded) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 2, at: Date.now(), picked: [...st.picked.keys()], cfg: cfgValues() }));
      st.draftAt = new Date();
      $('tsdbDraftNote').textContent = `이 브라우저에 임시 저장됨 ${hhmm(st.draftAt)} · 서버 저장 아님`;
    } catch (e) { /* 저장소를 못 쓰는 브라우저면 조용히 넘어간다 */ }
  }
  function restoreDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (!d || d.v !== 2) return;
      st.picked = new Map((d.picked || []).map((k) => [k, true]));
      applyCfg(d.cfg || {});
      st.draftAt = new Date(d.at);
      $('tsdbDraftNote').textContent = `임시 저장한 선택을 불러왔습니다(${hhmm(st.draftAt)}) · 서버 저장 아님`;
    } catch (e) { /* 깨진 값이면 무시 */ }
  }

  // ── 내보내기 · 가져오기 ─────────────────────────────────────────
  function download(name, text, type) {
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }
  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  }
  function exportJson() {
    const picked = allTags().filter(isChecked).map((t) => ({
      kind: t.kind, id: t.id, group: groupName(t), name: t.name, plcId: t.plcId, address: t.address, type: t.type,
    }));
    const data = { format: 'plc-tsdb-config', version: 1, exportedAt: new Date().toISOString(), settings: cfgValues(), selected: picked };
    download(`tsdb_config_${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json');
    showToast(`선택 ${picked.length.toLocaleString()}개와 설정을 내보냈습니다`, 'success');
  }
  function exportCsv() {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = allTags().filter(isChecked).map((t) =>
      [t.kind === 'folder' ? '폴더' : '설비', groupName(t), t.name, t.address, t.plcId, t.type, periodMs(t) / 1000].map(esc).join(','));
    const csv = '﻿' + ['구분,묶음,태그 이름,주소,PLC,타입,주기(초)', ...rows].join('\r\n');
    download(`tsdb_selected_${stamp()}.csv`, csv, 'text/csv;charset=utf-8');
    showToast(`선택 ${rows.length.toLocaleString()}개를 CSV로 내려받았습니다`, 'success');
  }
  async function importJson(file) {
    try {
      const d = JSON.parse(await file.text());
      if (d.format !== 'plc-tsdb-config' || !Array.isArray(d.selected)) throw new Error('이 화면에서 내보낸 JSON이 아닙니다');
      const byKey = new Map(allTags().map((t) => [keyOf(t), t]));
      const byAddr = new Map(allTags().map((t) => [`${t.kind}|${t.plcId}|${t.address}`, t]));
      const want = new Set();
      let miss = 0;
      d.selected.forEach((s) => {
        const t = byKey.get(`${s.kind === 'folder' ? 'f:' : 't:'}${s.id}`) || byAddr.get(`${s.kind}|${s.plcId}|${s.address}`);
        if (t) want.add(keyOf(t)); else miss++;
      });
      st.picked = new Map();
      allTags().forEach((t) => setChecked(t, want.has(keyOf(t))));
      applyCfg(d.settings || {});
      renderAll();
      saveDraft();
      showToast(`${want.size.toLocaleString()}개를 선택했습니다` + (miss ? ` · 지금 목록에 없는 ${miss}개는 건너뜀` : ''), miss ? 'error' : 'success');
    } catch (e) {
      showToast('가져오기 실패: ' + e.message, 'error');
    }
  }

  // ── ON / OFF(화면만) ─────────────────────────────────────────────
  function renderSwitch() {
    const sw = $('tsdbSwitch');
    sw.setAttribute('aria-checked', String(st.on));
    sw.classList.toggle('is-on', st.on);
    $('tsdbRunText').textContent = st.on ? '저장 중' : '꺼짐';
    $('tsdbRunText').classList.toggle('is-on', st.on);
    $('tsdbStatRun').textContent = st.on ? '켜짐(화면만)' : '꺼짐';
  }

  function renderAll() {
    renderSources();
    renderTags();
    renderSummary();
  }

  // ── 이벤트 ───────────────────────────────────────────────────────
  document.querySelector('.tab-btn[data-tab="tsdb"]').addEventListener('click', () => { if (!st.loaded) load(); });
  $('tsdbReload').addEventListener('click', load);

  $('tsdbSwitch').addEventListener('click', () => {
    st.on = !st.on;
    renderSwitch();
    showToast(st.on ? 'ON — 화면 확인용입니다. 시계열 DB 연동 전이라 실제 저장은 하지 않습니다.' : 'OFF — 저장을 멈춥니다(화면 확인용).', 'success');
  });

  bindLiveSearch('tsdbTagSearch', () => { st.search = $('tsdbTagSearch').value; st.page = 1; renderTags(); });
  $('tsdbTypeFilter').addEventListener('change', (e) => { st.typeFilter = e.target.value; st.page = 1; renderTags(); });
  $('tsdbStateFilter').addEventListener('change', (e) => { st.stateFilter = e.target.value; st.page = 1; renderTags(); });
  $('tsdbPageSize').addEventListener('change', (e) => { st.pageSize = Number(e.target.value); st.page = 1; renderTags(); });
  wirePager('tsdb-pager', () => st.page, (p) => { st.page = p; }, renderTags);
  setupSortableHeaders('tsdbTagTable', st.sort, () => { st.page = 1; renderTags(); });

  $('tsdbCheckAll').addEventListener('click', () => bulk(viewList(), (t) => setChecked(t, true)));
  $('tsdbCheckNone').addEventListener('click', () => bulk(viewList(), (t) => setChecked(t, false)));
  $('tsdbCheckDefault').addEventListener('click', () => bulk(viewList().filter(isRecommended), (t) => setChecked(t, true)));
  $('tsdbPageCheck').addEventListener('change', (e) => bulk(pageRows(viewList()), (t) => setChecked(t, e.target.checked)));
  $('tsdbRangeOn').addEventListener('click', () => rangeApply(true));
  $('tsdbRangeOff').addEventListener('click', () => rangeApply(false));
  $('tsdbRangeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); rangeApply(!e.shiftKey); } });

  // "/" 로 검색, Esc로 검색어 지우기 — 시계열 DB 탭이 보일 때만
  document.addEventListener('keydown', (e) => {
    if (!$('tab-tsdb').classList.contains('is-active')) return;
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '');
    if (e.key === '/' && !typing) { e.preventDefault(); $('tsdbTagSearch').focus(); }
    if (e.key === 'Escape' && document.activeElement === $('tsdbTagSearch') && st.search) {
      $('tsdbTagSearch').value = ''; st.search = ''; st.page = 1; renderTags();
    }
  });

  document.querySelectorAll('.tsdb-subtab').forEach((btn) => btn.addEventListener('click', () => {
    document.querySelectorAll('.tsdb-subtab').forEach((b) => { b.classList.toggle('is-active', b === btn); b.setAttribute('aria-selected', String(b === btn)); });
    document.querySelectorAll('.tsdb-pane').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === btn.dataset.pane));
  }));

  CFG_IDS.forEach((id) => {
    $(id).addEventListener('change', () => { syncCfg(); if (id === 'tsdbPeriod') renderTags(); renderSummary(); saveDraft(); });
  });
  $('tsdbResetCfg').addEventListener('click', () => {
    applyCfg(RECOMMENDED);
    renderTags();
    renderSummary();
    saveDraft();
    showToast('설정을 추천값으로 바꿨습니다', 'success');
  });
  $('tsdbChangeReset').addEventListener('click', () => {
    if (!confirm('모든 폴더 · 설비에서 선택한 태그를 전부 해제할까요?')) return;
    st.picked = new Map();
    renderAll();
    saveDraft();
  });

  $('tsdbSqlCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('tsdbSql').textContent); showToast('SQL을 복사했습니다', 'success'); }
    catch (e) {
      const r = document.createRange(); r.selectNodeContents($('tsdbSql'));
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
      showToast('복사가 막혀 있어 SQL을 선택해 두었습니다 — Ctrl+C로 복사하세요', 'error');
    }
  });
  $('tsdbExportJson').addEventListener('click', exportJson);
  $('tsdbExportCsv').addEventListener('click', exportCsv);
  $('tsdbImportJson').addEventListener('click', () => $('tsdbImportFile').click());
  $('tsdbImportFile').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) importJson(f); e.target.value = ''; });

  syncCfg();
  renderSwitch();
  renderTiers();
  renderTags();
})();
