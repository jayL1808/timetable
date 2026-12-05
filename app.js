/* 비행시간표 웹앱 — 아이폰 앱(앱/ios)과 같은 자료·같은 화면.
   자료(data.enc)는 비밀번호로 잠겨 있고, 한 번 맞게 넣으면 이 기기에서는 다시 묻지 않는다. */
'use strict';
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const DAYS = ['월', '화', '수', '목', '금', '토', '일'];
  const KEY_STORE = 'tt.key.v1';
  // 틀린 횟수 잠금: 3번 연속 틀리면 잠긴다. 처음엔 10분, 다음엔 1시간, 그다음부터 24시간(앱과 같음)
  const LOCK_STORE = 'tt.lock.v1', LOCK_LIMIT = 3, LOCK_DURS = [10 * 60e3, 60 * 60e3, 24 * 60 * 60e3];
  const ICONS = {
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M20 20l-4.6-4.6"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.4v.2"/>',
    i: '<path d="M12 10.5V18M12 6v.3"/>',
    down: '<path d="M12 4v15M6 13l6 6 6-6"/>',
    chevdown: '<path d="M5 9l7 7 7-7"/>',
    right: '<path d="M9 5l7 7-7 7"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    updown: '<path d="M7 9l5-5 5 5M7 15l5 5 5-5"/>',
    del: '<path d="M9 5h10a2 2 0 012 2v10a2 2 0 01-2 2H9l-6-7 6-7zM12 9.5l5 5M17 9.5l-5 5"/>',
  };
  const icon = (name, cls) => { const s = el('span', 'ico' + (cls ? ' ' + cls : '')); s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`; return s; };
  document.querySelectorAll('[data-ico]').forEach(s => { s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[s.dataset.ico]}</svg>`; });

  let DATA = null, LOGOS = {}, edKey = null;
  let view = 'lock', regionName = null, mainScroll = 0, lastWidth = 0;
  let foldOpen = false, foldTab = 'changes';

  const store = {
    get() { try { return localStorage.getItem(KEY_STORE); } catch (e) { return null; } },
    set(v) { try { localStorage.setItem(KEY_STORE, v); } catch (e) {} },
    clear() { try { localStorage.removeItem(KEY_STORE); } catch (e) {} },
  };
  const lockState = {
    get() { try { return JSON.parse(localStorage.getItem(LOCK_STORE)) || {}; } catch (e) { return {}; } },
    set(v) { try { localStorage.setItem(LOCK_STORE, JSON.stringify(v)); } catch (e) {} },
    clear() { try { localStorage.removeItem(LOCK_STORE); } catch (e) {} },
  };
  const leftText = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)}시간 ${Math.floor(s % 3600 / 60)}분` : s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`; };

  // ───────── 자료 풀기 ─────────
  const b64e = u8 => { let s = ''; u8.forEach(b => { s += String.fromCharCode(b); }); return btoa(s); };
  const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  async function loadBlob() {
    const r = await fetch('data.enc');
    if (!r.ok) throw new Error('data ' + r.status);
    const b = new Uint8Array(await r.arrayBuffer());
    if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'TTW1') throw new Error('format');
    const iter = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(5);
    return { digits: b[4], iter, salt: b.slice(9, 25), iv: b.slice(25, 37), ct: b.slice(37) };
  }
  async function deriveKey(pass, blob) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: blob.salt, iterations: blob.iter }, base, 256));
  }
  async function decrypt(raw, blob) {
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.iv }, key, blob.ct);
    return JSON.parse(new TextDecoder().decode(pt));
  }

  async function boot() {
    if (!(window.crypto && crypto.subtle)) { fatal('이 브라우저에서는 열 수 없어요. 주소가 https로 시작하는지 확인해 주세요.'); return; }
    let blob;
    try { blob = await loadBlob(); }
    catch (e) { fatal('자료를 불러오지 못했어요. 인터넷에 연결한 뒤 다시 열어 주세요.'); return; }
    const saved = store.get();
    if (saved) {
      try { start(await decrypt(b64d(saved), blob)); return; }
      catch (e) { store.clear(); }      // 비밀번호가 바뀌었으면 다시 묻는다
    }
    showLock(blob);
  }
  function fatal(msg) { const f = $('#fatal'); f.textContent = msg; f.hidden = false; }

  // ───────── 잠금 화면 ─────────
  function showLock(blob) {
    const lock = $('#lock'), dots = $('#dots'), msg = $('#lockMsg'), pad = $('#pad');
    const n = blob.digits;
    let entry = '', busy = false, timer = null;
    const HINT = '비밀번호 · 처음 한 번만 입력하면 돼요';
    // 잠겨 있는 동안: 숫자판을 막고 남은 시간을 1초마다 고쳐 쓴다
    const holdIfLocked = () => {
      const left = (lockState.get().until || 0) - Date.now();
      if (left <= 0) {
        if (timer) { clearInterval(timer); timer = null; lock.classList.remove('locked'); msg.textContent = HINT; msg.classList.remove('bad'); busy = false; }
        return false;
      }
      busy = true; lock.classList.add('locked'); msg.classList.add('bad');
      msg.textContent = `${LOCK_LIMIT}번 틀려서 잠겼어요 · ${leftText(left)} 뒤에 다시 넣을 수 있어요`;
      if (!timer) timer = setInterval(holdIfLocked, 1000);
      return true;
    };
    dots.replaceChildren(...Array.from({ length: n }, () => el('i')));
    const paint = () => [...dots.children].forEach((d, i) => d.classList.toggle('on', i < entry.length));
    const press = async d => {
      if (busy || entry.length >= n) return;
      entry += d; paint();
      if (entry.length < n) return;
      busy = true; dots.classList.add('busy');
      try {
        const raw = await deriveKey(entry, blob);
        const payload = await decrypt(raw, blob);
        store.set(b64e(raw));
        lockState.clear();
        document.removeEventListener('keydown', onKey);
        start(payload);
        lock.classList.add('out');
        setTimeout(() => { lock.hidden = true; }, 380);
      } catch (e) {
        dots.classList.remove('busy'); dots.classList.add('shake');
        const st = lockState.get(), n = (st.fails || 0) + 1, level = st.level || 0;
        if (n >= LOCK_LIMIT) lockState.set({ fails: 0, level: level + 1, until: Date.now() + LOCK_DURS[Math.min(level, LOCK_DURS.length - 1)] });
        else lockState.set({ fails: n, level, until: 0 });
        msg.textContent = `비밀번호가 맞지 않아요 · 남은 기회 ${Math.max(0, LOCK_LIMIT - n)}번`; msg.classList.add('bad');
        if (navigator.vibrate) navigator.vibrate(60);
        setTimeout(() => { dots.classList.remove('shake'); entry = ''; paint(); busy = false; holdIfLocked(); }, 400);
      }
    };
    const back = () => { if (!busy && entry) { entry = entry.slice(0, -1); paint(); } };
    const onKey = e => { if (/^[0-9]$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') back(); };
    pad.replaceChildren();
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].forEach(k => {
      const b = el('button', k === 'del' ? 'del' : k === '' ? 'gap' : '', k === 'del' ? null : k);
      if (k === 'del') { b.append(icon('del')); b.setAttribute('aria-label', '지우기'); b.onclick = back; }
      else if (k !== '') b.onclick = () => press(k);
      else b.tabIndex = -1;
      pad.append(b);
    });
    document.addEventListener('keydown', onKey);
    holdIfLocked();
    lock.hidden = false;
  }

  // ───────── 시작 ─────────
  const pad2 = n => String(n).padStart(2, '0');
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  const weekday = (now.getDay() + 6) % 7;                 // 월=0
  const inRange = e => (!e.start || e.start <= todayStr) && (!e.end || todayStr <= e.end);
  const edition = () => DATA.editions.find(e => e.key === edKey) || DATA.editions[0];
  const todayIndex = () => (inRange(edition()) ? weekday : null);   // 오늘이 이 판의 기간 안일 때만 표시

  function start(payload) {
    DATA = payload.data; LOGOS = payload.logos || {};
    edKey = (DATA.editions.find(inRange) || DATA.editions[0]).key;   // 오늘 날짜에 맞는 판 먼저
    const sel = $('#edSel');
    sel.replaceChildren(...DATA.editions.map(e => { const o = el('option', '', e.key); o.value = e.key; return o; }));
    sel.onchange = () => setEdition(sel.value);
    $('#back').onclick = () => { if (history.state && history.state.v === 'region') history.back(); else showMain(); };
    $('#jump').onclick = () => openFold();
    $('#foldHead').onclick = () => { foldOpen = !foldOpen; renderFold(); if (foldOpen) scrollToFold(); };
    const q = $('#q');
    q.oninput = renderSearch;
    $('#qClear').onclick = () => { q.value = ''; renderSearch(); q.focus(); };
    $('#searchForm').onsubmit = e => { e.preventDefault(); q.blur(); };
    window.addEventListener('popstate', e => { const s = e.state; if (s && s.v === 'region') showRegion(s.name, null); else showMain(); });
    window.addEventListener('resize', debounce(() => {
      if (window.innerWidth === lastWidth) return;        // 주소창이 접히는 높이 변화는 무시
      lastWidth = window.innerWidth;
      if (view === 'main') layoutRegions(); else if (view === 'region') renderRegion();
    }, 120));
    lastWidth = window.innerWidth;
    const s = history.state;
    if (s && s.v === 'region' && edition().regions.some(r => r.name === s.name)) { renderMain(false); showRegion(s.name, null); }
    else { history.replaceState({ v: 'main' }, ''); showMain(); }
  }
  function debounce(fn, ms) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; }

  function setEdition(key) {
    if (key === edKey) return;
    edKey = key;
    if (navigator.vibrate) navigator.vibrate(8);
    renderMain(view === 'main');
    if (view === 'region') {
      if (edition().regions.some(r => r.name === regionName)) renderRegion();
      else history.back();
    }
  }

  // ───────── 두 칸 전환 ─────────
  function seg(box, options, current, onPick) {
    box.style.setProperty('--n', options.length);
    box.style.setProperty('--i', Math.max(0, options.findIndex(o => o.key === current)));
    box.replaceChildren(...options.map(o => {
      const b = el('button', o.key === current ? 'on' : '', o.label);
      b.type = 'button';
      b.onclick = () => { if (o.key !== current) onPick(o.key); };
      return b;
    }));
  }

  // ───────── 첫 화면 ─────────
  function renderMain(layout = true) {
    const e = edition();
    const tc = $('#titleCard');
    const logos = el('div', 'tc-logos');
    const logo = svg => { const s = el('span', 'logo'); s.innerHTML = svg || ''; return s; };
    logos.append(logo(LOGOS.ke));
    if (e.key === '통합후' && LOGOS.asiana) logos.append(el('span', 'tc-plus', '+'), logo(LOGOS.asiana));
    const title = el('div', 'tc-title'); title.append(el('b', '', DATA.title), el('span', '', DATA.ko));
    tc.replaceChildren(el('div', 'tc-for', 'Timetable for'), logos, title);
    if (e.banner) tc.append(el('div', 'tc-banner', e.banner));
    tc.append(el('div', 'tc-stamp', DATA.stamp));
    seg($('#edSeg'), DATA.editions.map(x => ({ key: x.key, label: x.key })), e.key, setEdition);
    $('#edSel').value = e.key; $('#edLabel').textContent = e.key;
    renderFold();
    if (layout) { layoutRegions(); renderSearch(); }
  }

  function regionCard(r) {
    const card = el('section', 'card rcard');
    const head = el('button', 'rhead');
    // 지역 이름 앞에는 아이콘을 두지 않는다(사용자 지시 2026-12-06)
    head.append(el('span', 'rname', r.name), el('span', 'rcount', String(r.cities.length)), el('span', 'spacer'), icon('right'));
    head.onclick = () => openRegion(r.name, null);
    const chips = el('div', 'chips');
    r.cities.forEach(c => {
      const b = el('button', 'chip' + (c.new ? ' new' : ''));
      if (c.new) b.append(el('i', 'dot'));
      b.append(c.name);
      b.onclick = () => openRegion(r.name, c.code);
      chips.append(b);
    });
    card.append(head, chips);
    return card;
  }

  /** 높이가 다른 카드를 가장 짧은 칸에 차례로 넣는다(앱의 masonry와 같음) */
  function masonry(box, items, cols) {
    const columns = Array.from({ length: cols }, () => el('div', 'col'));
    box.replaceChildren(...columns);
    if (cols === 1) { columns[0].append(...items); return; }
    items.forEach(it => {
      let best = columns[0];
      columns.forEach(c => { if (c.offsetHeight < best.offsetHeight) best = c; });
      best.append(it);
    });
  }
  function layoutRegions() {
    const box = $('#regions');
    masonry(box, edition().regions.map(regionCard), box.clientWidth >= 1000 ? 2 : 1);
  }

  // ───────── 변동내역 · 사용설명 ─────────
  function renderFold() {
    const e = edition();
    $('#foldHead').setAttribute('aria-expanded', String(foldOpen));
    $('#foldNote').textContent = foldOpen ? '줄이기' : '펼치기';
    $('#foldBody').hidden = !foldOpen;
    if (!foldOpen) return;
    seg($('#foldSeg'), [{ key: 'changes', label: '변동내역' }, { key: 'help', label: '사용설명' }], foldTab, k => { foldTab = k; renderFold(); });
    const box = $('#foldContent');
    if (foldTab === 'changes') {
      box.replaceChildren(...e.changes.map(item => {
        const d = el('div', 'chg');
        if (item.tag) {
          const t = el('span', 'tag', item.tag);
          const c = item.tag.startsWith('새 취항지') ? 'new' : (item.tag.startsWith('증편') || item.tag.startsWith('매일')) ? 'up' : item.tag.startsWith('없어진') ? 'gone' : 'etc';
          t.style.setProperty('--tc', `var(--t-${c})`);
          d.append(t);
        }
        item.lines.forEach(l => d.append(el('p', '', l)));
        return d;
      }));
    } else {
      const line = (text, ...keys) => { const row = el('div', 'help-line'); const k = el('div', 'help-key'); k.append(...keys); row.append(k, el('div', '', text)); return row; };
      const t = el('span', 'eg-time', '14:30–08:30'); t.append(el('sup', 'plus', '+1'));
      const no2 = el('span', 'eg-no arr', 'KE018');
      box.replaceChildren(
        line('출발–도착, 모두 현지 시각 · 빨간 +1은 다음 날 도착', t),
        line('비행시간', el('span', 'eg-sec', '11h00')),
        line('매일 운항', el('span', 'eg-sec', '매일')),
        line('적힌 요일만 운항 (예: 월·수·금·토)', dayStrip('O-O-OO-', false)),
        line('요일 아래 밑줄 = 오늘 운항 (오늘 쉬는 편에는 밑줄이 없어요)', el('span', 'eg-today', '수')),
        line('다른 주에 달라지는 편 · 변동내역 참고', el('span', 'eg-note', '※')),
        line('남색은 한국 출발편, 갈색은 한국 도착편', el('span', 'eg-no', 'KE017'), no2),
        line('새 취항지(목록에서는 주황 점) · 편명 옆 N은 새로 생긴 편', el('span', 'newbadge', 'NEW'), el('i', 'nb', 'N')),
        el('p', 'help-foot', `대한항공 직접 운항편만 실었습니다(공동운항 제외). 기준 주 ${e.base_week} · 조사 주 ${DATA.weeks.join(' · ')}`)
      );
    }
  }
  function scrollToFold() { requestAnimationFrame(() => $('#fold').scrollIntoView({ behavior: 'smooth', block: 'start' })); }
  function openFold() { if (!foldOpen) { foldOpen = true; renderFold(); } scrollToFold(); }

  // ───────── 편 한 줄 ─────────
  const dur = m => (m == null ? '' : `${Math.floor(m / 60)}h${pad2(m % 60)}`);
  function dayStrip(days, mark) {
    const s = el('span', 'days');
    if (days === 'OOOOOOO') { s.classList.add('daily'); s.textContent = '매일'; return s; }
    const ti = mark ? todayIndex() : null;
    const inner = el('span', 'dcells');
    [...days].forEach((ch, i) => {
      const on = ch === 'O';
      const c = el('i', on ? 'on' : 'off', on ? DAYS[i] : '·');
      if (ti === i && on) c.classList.add('today');     // 밑줄은 오늘 운항하는 편에만
      inner.append(c);
    });
    s.append(inner);
    return s;
  }
  function flightRow(g, f, showPair) {
    const row = el('div', 'frow' + (g.departure ? '' : ' arr'));
    const no = el('span', 'fno', f.no);
    if (f.new) no.append(el('i', 'nb', 'N'));
    const t = el('span', 'ftime', `${f.dep}–${f.arr}`);
    if (f.plus > 0) t.append(el('sup', 'plus', '+' + f.plus));
    row.append(el('span', 'pair', showPair ? `${g.o} › ${g.d}` : ''), no, t, el('span', 'fdur', dur(f.minutes)), dayStrip(f.days, true), el('span', 'later', f.changes_later ? '※' : ''));
    return row;
  }
  /** GMP › HND처럼 폭이 넓은 구간 글자는 칸에 맞게 조금 줄인다 */
  function fitPairs(root) {
    root.querySelectorAll('.pair').forEach(p => {
      if (p.scrollWidth > p.clientWidth + 0.5) p.style.fontSize = (parseFloat(getComputedStyle(p).fontSize) * Math.max(0.78, p.clientWidth / p.scrollWidth)).toFixed(2) + 'px';
    });
  }

  // ───────── 지역 화면 ─────────
  function cityCard(c) {
    const card = el('article', 'ccard' + (c.new ? ' new' : ''));
    card.id = 'city-' + c.code;
    const h = el('header', 'chead');
    h.append(el('span', 'cname', c.name), el('span', 'ccode', c.code));
    if (c.new) h.append(el('span', 'newbadge', 'NEW'));
    card.append(h);
    c.groups.forEach(g => {
      const box = el('div', 'grp' + (g.departure ? '' : ' arr'));
      g.flights.forEach((f, i) => box.append(flightRow(g, f, i === 0)));
      card.append(box);
    });
    return card;
  }
  function renderRegion() {
    const r = edition().regions.find(x => x.name === regionName);
    if (!r) return;
    $('#regionTitle').textContent = r.name;
    const grid = $('#grid');
    const W = grid.clientWidth, gap = 12;
    const cols = Math.max(1, Math.floor(W / 370));
    const colW = (W - gap * (cols - 1)) / cols;
    grid.style.setProperty('--k', Math.min(1.25, Math.max(0.8, (colW - 16) / 376)).toFixed(4));
    grid.style.setProperty('--rc', r.color);
    masonry(grid, r.cities.map(cityCard), cols);
    fitPairs(grid);
    const bar = $('#index');
    if (r.cities.length >= 4) {
      bar.replaceChildren(...r.cities.map(c => {
        const b = el('button');
        if (c.new) b.append(el('i', 'dot'));
        b.append(c.name);
        b.onclick = () => { if (navigator.vibrate) navigator.vibrate(6); jumpCity(c.code, true); };
        return b;
      }));
      bar.hidden = false;
    } else bar.hidden = true;
  }
  function jumpCity(code, smooth) {
    const t = document.getElementById('city-' + code);
    if (t) t.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  }
  function openRegion(name, city) {
    mainScroll = window.scrollY;
    history.pushState({ v: 'region', name }, '');
    showRegion(name, city);
  }
  function showRegion(name, city) {
    view = 'region'; regionName = name;
    $('#main').hidden = true; $('#region').hidden = false;
    $('#index').scrollLeft = 0;
    renderRegion();
    window.scrollTo(0, 0);
    if (city) jumpCity(city, false);
  }
  function showMain() {
    view = 'main';
    $('#region').hidden = true; $('#main').hidden = false;
    if (!$('#titleCard').firstChild) renderMain(); else layoutRegions();
    window.scrollTo(0, mainScroll);
  }

  // ───────── 검색 ─────────
  function search(q) {
    const s = q.trim().toUpperCase();
    if (!s) return [];
    const digits = s.split('KE').join('');
    const byNumber = digits !== '' && /^[0-9]+$/.test(digits);
    const hits = [];
    edition().regions.forEach(r => r.cities.forEach(c => {
      if (c.name.toUpperCase().includes(s) || c.code.includes(s)) hits.push({ region: r, city: c });
      if (!byNumber) return;
      c.groups.forEach(g => g.flights.forEach(f => {
        const n = f.no.slice(2), trimmed = n.replace(/^0+/, '');
        if (n.startsWith(digits) || trimmed.startsWith(digits)) hits.push({ region: r, city: c, group: g, flight: f });
      }));
    }));
    return hits;
  }
  function renderSearch() {
    const q = $('#q').value, has = q.trim() !== '';
    $('#qClear').hidden = !has;
    $('#browse').hidden = has;
    const box = $('#results');
    box.hidden = !has;
    if (!has) { box.replaceChildren(); return; }
    const hits = search(q);
    if (!hits.length) {
      const e = el('div', 'empty');
      e.append(icon('search'), el('b', '', `‘${q.trim()}’에 대한 결과 없음`), el('span', '', '철자를 확인하거나 다른 검색어로 찾아보세요.'));
      box.replaceChildren(e);
      return;
    }
    box.style.setProperty('--k', Math.min(1.25, Math.max(0.8, (box.clientWidth - 20) / 376)).toFixed(4));
    box.replaceChildren(...hits.map(h => {
      const b = el('button', 'hit');
      b.style.setProperty('--rc', h.region.color);
      const top = el('div', 'hit-top');
      top.append(el('span', 'hit-name', h.city.name), el('span', 'hit-code', h.city.code), el('span', 'spacer'), el('span', 'hit-region', h.region.name), icon('right'));
      b.append(top);
      if (h.flight) b.append(flightRow(h.group, h.flight, true));
      b.onclick = () => openRegion(h.region.name, h.city.code);
      return b;
    }));
    fitPairs(box);
  }

  // ───────── 오프라인 저장 · 새 자료 알림 ─────────
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
    navigator.serviceWorker.addEventListener('message', e => {
      if (e.data && e.data.type === 'updated') { const t = $('#toast'); t.hidden = false; t.onclick = () => location.reload(); }
    });
  }

  boot();
})();
