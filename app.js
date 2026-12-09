/* 리메이트 챌린지 현황판 — 화면 로직
 * 데이터·권한은 Supabase(Postgres RLS + 함수)에서 강제한다. 이 파일은 보여 주기만 한다. */
'use strict';

const CFG = window.REMATE_CONFIG || {};
const SITE_URL = CFG.siteUrl || (location.origin + location.pathname);
const LS = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* 저장 불가 브라우저 */ } },
};
/* 참여 링크(#/?k=방키)로 들어오면 방 키를 이 기기에 기억한다 */
function readRoomKey() {
  const h = new URLSearchParams((location.hash.split('?')[1]) || '');
  const k = h.get('k') || new URLSearchParams(location.search).get('k');
  if (k) { LS.set('remate-room', k); return k; }
  return LS.get('remate-room') || '';
}
const ROOM = readRoomKey();
const DEVICE = LS.get('remate-device') || (() => { const d = Math.random().toString(36).slice(2, 10); LS.set('remate-device', d); return d; })();
const sb = window.supabase.createClient(CFG.url, CFG.key, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'remate-auth', detectSessionInUrl: false },
  global: { headers: ROOM ? { 'x-room-key': ROOM } : {} },
});

const S = {
  me: { is_admin: false },
  roomOk: false,
  cohorts: [],
  cohort: null,          // 지금 보고 있는 기수
  data: null,            // 기수 데이터 {missions, letters, participants, checks, notices}
  admin: null,           // 관리자 전용 데이터
  viewWeek: null,
  boardTab: 'upload',
  boardSort: 'name',
  history: null,         // 같은 기기의 예전 기수 기록(MY RE:MATE 누적용)
  scrollTo: null,
};

/* ---------------- 작은 도구 ---------------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IMG = (n) => `img/${n}.png`;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const DOW = ['일', '월', '화', '수', '목', '금', '토'];

function kstToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
function md(ymd) { if (!ymd) return ''; const [, m, d] = ymd.split('-').map(Number); return `${m}/${d}`; }
function mdw(ymd) { if (!ymd) return ''; const [y, m, d] = ymd.split('-').map(Number); return `${m}/${d}(${DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`; }
function dotDate(ymd) { const [y, m, d] = ymd.split('-').map(Number); return `${y}.${m}.${d}`; }
function ymdLong(ymd) { if (!ymd) return ''; const [y, m, d] = ymd.split('-').map(Number); return `${y}년 ${m}월 ${d}일`; }
function dt(ts) {
  if (!ts) return '';
  const f = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  return f.format(new Date(ts));
}
function weekRange(c, w) { const s = addDays(c.start_date, (w - 1) * 7); return [s, addDays(s, 6)]; }
function cohortEnd(c) { return addDays(c.start_date, c.weeks * 7 - 1); }
/* 0 = 시작 전, weeks+1 = 끝남 */
function currentWeek(c, today = kstToday()) {
  if (today < c.start_date) return 0;
  const [y1, m1, d1] = c.start_date.split('-').map(Number);
  const [y2, m2, d2] = today.split('-').map(Number);
  const diff = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
  return Math.min(Math.floor(diff / 7) + 1, c.weeks + 1);
}
function clampWeek(c, w) { return Math.max(1, Math.min(c.weeks, w)); }
function rule(c) { const r = c.completion_rule || {}; return { uploads: Number(r.uploads_required ?? c.weeks * c.uploads_per_week), letters: Number(r.letter_missions_required ?? 0) }; }

const ERR = {
  invalid_code: '관리자 링크가 맞지 않아요. 최신 관리자 링크로 다시 열어 주세요.',
  too_many_attempts: '여러 번 틀려서 잠시 막혔어요. 15분 뒤에 다시 해 주세요.',
  nickname_taken: '이미 다른 리메이트가 쓰고 있는 닉네임이에요.',
  participants_nick_uniq: '이미 다른 리메이트가 쓰고 있는 닉네임이에요.',
  invalid_nickname: '닉네임은 1~15자로 정해 주세요.',
  self_join_off: '지금은 직접 추가가 꺼져 있어요. 운영자에게 등록을 요청해 주세요.',
  too_many_participants: '참가자 수가 너무 많아요. 운영자에게 문의해 주세요.',
  room_key_invalid: '참여 링크가 바뀌었어요. 단톡방 공지의 새 링크로 다시 열어 주세요.',
  cohort_readonly: '운영이 끝나 읽기 전용이에요.',
  invalid_date: '이 주차 기간 안, 오늘까지의 날짜만 고를 수 있어요.',
  invalid_link: '인스타 게시물 링크를 넣어 주세요. 게시물의 ⋯ → 링크 복사로 복사한 주소면 돼요.',
  link_taken: '이미 등록된 게시물 링크예요. 다른 게시물의 링크인지 확인해 주세요.',
  link_required: '이제 게시물 링크를 넣어야 체크돼요. 화면을 새로고침한 뒤 다시 해 주세요.',
  post_not_found: '게시물 기록을 찾지 못했어요. 새로고침해 주세요.',
  too_many_posts: '추가 업로드는 40개까지 기록할 수 있어요.',
  mission_hidden: '아직 공개되지 않은 미션이에요.',
  not_participant: '현황판에 등록된 참가자만 체크할 수 있어요.',
  forbidden: '권한이 없어요.',
  not_signed_in: '관리자 링크로 다시 열어 주세요.',
};
function errMsg(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e);
  for (const k of Object.keys(ERR)) if (m.includes(k)) return ERR[k];
  if (/rate limit|too many/i.test(m)) return '요청이 많아 잠시 막혔어요. 잠시 후 다시 해 주세요.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return '인터넷 연결을 확인해 주세요.';
  return '문제가 생겼어요: ' + m;
}
async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args || {});
  if (error) throw error;
  return data;
}
async function selectAll(table, build) {
  let out = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from(table).select('*');
    if (build) q = build(q);
    const { data, error } = await q.range(from, from + 999);
    if (error) throw error;
    out = out.concat(data);
    if (data.length < 1000) break;
  }
  return out;
}

/* ---------------- 알림·시트 ---------------- */
function toast(msg, opt = {}) {
  const el = document.createElement('div');
  el.className = 'toast' + (opt.err ? ' err' : '');
  el.innerHTML = (opt.img ? `<img src="${IMG(opt.img)}" alt="">` : '') + `<span>${esc(msg)}</span>`;
  $('#toastRoot').appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, opt.ms || 2600);
}
function sparkle(target) {
  if (!target || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = target.getBoundingClientRect();
  const marks = ['✦', '♥', '✧', '♥', '✦', '✧'];
  marks.forEach((m, i) => {
    const s = document.createElement('span');
    s.className = 'sparkle';
    s.textContent = m;
    s.style.color = i % 2 ? '#F69DA4' : '#F6B49A';
    s.style.left = r.left + r.width / 2 - 6 + 'px';
    s.style.top = r.top + r.height / 2 - 10 + 'px';
    const a = (Math.PI * 2 * i) / marks.length;
    s.style.setProperty('--dx', Math.cos(a) * 34 + 'px');
    s.style.setProperty('--dy', Math.sin(a) * 34 + 'px');
    document.body.appendChild(s);
    setTimeout(() => s.remove(), 850);
  });
}
function openSheet(html, opt = {}) {
  closeSheet();
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet ${opt.wide ? 'wide' : ''}" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  bg.addEventListener('click', (e) => { if (e.target === bg) closeSheet(); });
  $('#sheetRoot').appendChild(bg);
  document.body.style.overflow = 'hidden';
  return bg.firstElementChild;
}
function closeSheet() { $('#sheetRoot').innerHTML = ''; document.body.style.overflow = ''; }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
async function copyText(t, msg = '복사했어요') {
  try { await navigator.clipboard.writeText(t); toast(msg); }
  catch {
    const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(msg); } catch { prompt('아래 내용을 복사해 주세요', t); }
    ta.remove();
  }
}
function confirmSheet(title, body, okLabel = '확인', danger = false) {
  return new Promise((res) => {
    const el = openSheet(`<h3>${esc(title)}</h3><p class="muted">${body}</p>
      <div class="actions"><button class="btn ghost" data-a="no">취소</button><button class="btn ${danger ? 'danger' : ''}" data-a="ok">${esc(okLabel)}</button></div>`);
    el.querySelector('[data-a=no]').onclick = () => { closeSheet(); res(false); };
    el.querySelector('[data-a=ok]').onclick = () => { closeSheet(); res(true); };
  });
}

/* ---------------- 데이터 불러오기 ---------------- */
async function loadMe() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { S.me = { is_admin: false }; return; }
  try { S.me = { is_admin: !!(await rpc('is_admin')) }; }
  catch (e) { console.warn(e); S.me = { is_admin: false }; }
}
async function loadCohorts() {
  const { data, error } = await sb.from('cohorts').select('*').order('start_date', { ascending: false });
  if (error) throw error;
  S.cohorts = data || [];
  const keep = S.cohort && S.cohorts.find((c) => c.id === S.cohort.id);
  let byRoom = null;
  if (ROOM && !keep) { try { const id = await rpc('room_cohort'); byRoom = id && S.cohorts.find((c) => c.id === id); } catch (e) { console.warn(e); } }
  const adminPick = S.me.is_admin && !keep && S.cohorts.find((c) => c.id === LS.get('remate-admin-cohort'));
  S.cohort = keep || adminPick || byRoom || S.cohorts.find((c) => c.is_current) || S.cohorts[0] || null;
  S.roomOk = false;
  if (S.cohort && (ROOM || S.me.is_admin)) {
    try { S.roomOk = !!(await rpc('room_ok', { p_cohort: S.cohort.id })); } catch (e) { console.warn(e); }
  }
}
function canSee() { return !!S.cohort && (S.me.is_admin || S.roomOk); }
/* 이 기기에서 고른 "나"(참가자). 로그인 대신 기기에 기억한다. */
function myPid() { return S.cohort ? LS.get('remate-me-' + S.cohort.id) : null; }
function setMyPid(pid) { if (S.cohort) LS.set('remate-me-' + S.cohort.id, pid); }
function myParticipant() {
  const pid = myPid();
  if (!pid || !S.data) return null;
  return S.data.participants.find((p) => p.id === pid && p.status === 'approved') || null;
}

async function loadCohortData() {
  const c = S.cohort;
  if (!c || !canSee()) { S.data = null; return; }
  const cid = c.id;
  const [missions, letters, participants, notices, ach, posts] = await Promise.all([
    selectAll('missions', (q) => q.eq('cohort_id', cid).order('week').order('sort_order')),
    selectAll('letters', (q) => q.eq('cohort_id', cid).order('week').order('sort_order').order('published_on')),
    selectAll('participants', (q) => q.eq('cohort_id', cid)),
    selectAll('notices', (q) => q.eq('cohort_id', cid).order('pinned', { ascending: false }).order('created_at', { ascending: false })),
    selectAll('achievements', (q) => q.eq('cohort_id', cid)).catch((e) => { console.warn(e); return null; }),
    selectAll('posts', (q) => q.eq('cohort_id', cid).order('posted_on')).catch((e) => { console.warn(e); return []; }),
  ]);
  const pids = new Set(participants.map((p) => p.id));
  const mids = missions.map((m) => m.id);
  let checks = [];
  if (mids.length) checks = (await selectAll('checks', (q) => q.in('mission_id', mids))).filter((k) => pids.has(k.participant_id));
  S.data = { missions, letters, participants, checks, notices, achRows: ach, posts };
  index();
}
function index() {
  const D = S.data;
  D.letterById = Object.fromEntries(D.letters.map((l) => [l.id, l]));
  D.check = {};
  for (const k of D.checks) (D.check[k.participant_id] ||= {})[k.mission_id] = k;
  D.ach = null;  // 표를 못 읽으면 null → 팝업·기록 기능만 쉬고 나머지는 그대로
  if (D.achRows) { D.ach = {}; for (const a of D.achRows) (D.ach[a.participant_id] ||= {})[a.code] = a; }
  indexPosts();
}
/* 게시물 링크: 주차 칸(slot) 것과 추가 업로드(extra)를 나눠 둔다 */
function indexPosts() {
  const D = S.data;
  D.slotPost = {}; D.extras = {};
  for (const x of D.posts || []) {
    if (x.mission_id) (D.slotPost[x.participant_id] ||= {})[x.mission_id] = x;
    else (D.extras[x.participant_id] ||= []).push(x);
  }
  for (const k in D.extras) D.extras[k].sort((a, b) => a.posted_on.localeCompare(b.posted_on));
}
function slotPost(pid, mid) { return (S.data.slotPost[pid] || {})[mid] || null; }
function extrasOf(pid, week) { return (S.data.extras[pid] || []).filter((x) => !week || x.week === week); }
function postsOf(pid) { return (S.data.posts || []).filter((x) => x.participant_id === pid).sort((a, b) => a.week - b.week || (a.mission_id ? 0 : 1) - (b.mission_id ? 0 : 1) || a.posted_on.localeCompare(b.posted_on)); }
function linksBtn(pid) { const n = postsOf(pid).length; return n ? `<button class="lnkbtn" data-links="${pid}" title="올린 게시물 보기" aria-label="올린 게시물 ${n}개 보기">🔗<small>${n}</small></button>` : ''; }
function bindLinks(root) { $$('[data-links]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); openLinksSheet(b.dataset.links); })); }
function openLinksSheet(pid) {
  const p = S.data.participants.find((x) => x.id === pid);
  const mt = Object.fromEntries((S.data.missions || []).map((m) => [m.id, m.title]));
  const xs = postsOf(pid);
  const weeks = [...new Set(xs.map((x) => x.week))];
  openSheet(`<div class="row between"><h3>🔗 ${esc(p.nickname)}님이 올린 게시물</h3><span class="chip">${xs.length}개</span></div>
    ${weeks.map((w) => `<div class="mrow"><b>WEEK ${w}</b><ul class="linklist">${xs.filter((x) => x.week === w).map((x) => `
      <li><a href="${esc(x.url)}" target="_blank" rel="noopener"><span>${x.mission_id ? esc(mt[x.mission_id] || '업로드') : '추가 업로드'}</span><b>인스타에서 보기 ↗</b></a></li>`).join('')}</ul></div>`).join('')}
    <p class="tiny muted" style="margin:10px 0 0">본인이 체크하면서 함께 올린 링크예요. 들어가서 좋아요·댓글로 응원해 주세요!</p>
    <div class="actions"><button class="btn ghost" onclick="closeSheet()">닫기</button></div>`);
}
function linkChip(url) { return `<a class="plink" href="${esc(url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">🔗 게시물</a>`; }
/* 참가자가 볼 수 있는 미션(관리자는 비공개도 데이터에 있으니 여기서 거른다) */
function visibleMissions(kind, week) {
  const D = S.data;
  return D.missions.filter((m) => m.is_public && (!kind || m.kind === kind) && (!week || m.week === week)
    && (m.kind === 'upload' ? m.slot <= S.cohort.uploads_per_week && m.week <= S.cohort.weeks
      : D.letterById[m.letter_id] && D.letterById[m.letter_id].is_public))
    .sort((a, b) => a.week - b.week || letterOrder(a) - letterOrder(b) || a.sort_order - b.sort_order || (a.slot || 0) - (b.slot || 0));
}
function letterOrder(m) { const l = m.letter_id && S.data.letterById[m.letter_id]; return l ? l.sort_order * 1000 + (l.number || 0) : 0; }
function publicLetters(week) {
  return S.data.letters.filter((l) => l.is_public && (!week || l.week === week))
    .sort((a, b) => a.week - b.week || a.sort_order - b.sort_order || (a.published_on || '').localeCompare(b.published_on || ''));
}
function isDone(pid, mid) { const k = S.data.check[pid] && S.data.check[pid][mid]; return !!(k && k.done); }
function doneCount(pid, missions) { return missions.reduce((n, m) => n + (isDone(pid, m.id) ? 1 : 0), 0); }
function approvedParticipants() {
  return S.data.participants.filter((p) => p.status === 'approved');
}
function progressOf(pid) {
  const c = S.cohort;
  const ups = visibleMissions('upload');
  const lets = visibleMissions('letter');
  const weeks = [];
  for (let w = 1; w <= c.weeks; w++) {
    const wu = ups.filter((m) => m.week === w);
    const wl = lets.filter((m) => m.week === w);
    weeks.push({ w, up: doneCount(pid, wu), upTotal: wu.length, lt: doneCount(pid, wl), ltTotal: wl.length });
  }
  const up = doneCount(pid, ups);
  const lt = doneCount(pid, lets);
  const r = rule(c);
  const candidate = up >= r.uploads && lt >= r.letters;
  return { weeks, up, upTotal: ups.length, lt, ltTotal: lets.length, candidate };
}

/* ---------------- 내비게이션 ---------------- */
function navItems() {
  const items = [];
  if (canSee()) items.push(['home', '홈', '🏠'], ['board', '현황판', '📊'], ['letters', '레터', '💌'], ['me', 'MY', '🌱']);
  if (S.me.is_admin) items.push(['admin', '관리', '🛠️']);
  return items;
}
function renderNav(route) {
  const items = navItems();
  const html = (cls) => items.map(([r, label, ic]) => {
    const on = route === r || (r && route.startsWith(r + '/'));
    return `<a href="#/${r}" class="${on ? 'on' : ''}">${cls ? `<span class="ic">${ic}</span>` : ''}${label}</a>`;
  }).join('');
  $('#topnav').innerHTML = html(false);
  $('#bottomnav').innerHTML = html(true);
  $('#brandSub').textContent = S.cohort ? S.cohort.name.replace(/^리메이트\s*/, '') : '';
}

/* ---------------- 라우터 ---------------- */
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs] = h.split('?');
  return { path: path || '', params: new URLSearchParams(qs || '') };
}
let rendering = false, renderAgain = false;
async function render() {
  if (rendering) { renderAgain = true; return; }
  rendering = true;
  try {
    do {
      renderAgain = false;
      try { await renderInner(); }
      catch (e) { console.error(e); $('#app').innerHTML = `<div class="card center"><p>${esc(errMsg(e))}</p><button class="btn" onclick="location.reload()">새로고침</button></div>`; }
    } while (renderAgain);
  } finally { rendering = false; }
}
async function renderInner() {
  const { path, params } = parseHash();
  const app = $('#app');
  app.classList.toggle('wide', path === 'board' || path.startsWith('admin'));

  // 관리자 링크(#/admin?a=코드)로 열었을 때: 이 기기를 관리자로 등록
  if (path.startsWith('admin') && params.get('a') && !(await adminEnter(params.get('a')))) return;

  renderNav(path);
  if (path === 'guide') { if (canSee() && !S.data) await loadCohortData(); return renderGuide(); }
  if (!S.cohort || !canSee()) return renderIntro();
  if (!S.data) await loadCohortData();
  if (path === '' || path === 'home') {
    const me = myParticipant();
    if (!me) return S.me.is_admin && path === '' ? location.replace('#/admin') : renderWho();
    return renderHome(me);
  }
  if (path === 'who') return renderWho();
  if (path === 'board') return renderBoard();
  if (path === 'letters') return renderLetters();
  if (path === 'me') { const me = myParticipant(); return me ? renderMe(me) : renderWho(); }
  if (path.startsWith('admin')) {
    if (!S.me.is_admin) { location.replace('#/'); return; }
    return renderAdmin(path.split('/')[1] || 'stats');
  }
  location.replace('#/');
}
window.addEventListener('hashchange', () => {
  // 이미 열린 화면에서 새 참여 링크를 누른 경우: 방 키를 바꿔 다시 연다
  const k = new URLSearchParams(location.hash.split('?')[1] || '').get('k');
  if (k && k !== ROOM) { LS.set('remate-room', k); location.reload(); return; }
  window.scrollTo(0, 0); render();
});

async function adminEnter(code) {
  $('#app').innerHTML = '<div class="loading">관리자 확인 중…</div>';
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { const { error } = await sb.auth.signInAnonymously(); if (error) throw error; }
    await rpc('redeem_admin', { p_code: code });
    await loadMe(); await loadCohorts(); S.data = null;
    history.replaceState(null, '', location.pathname + location.search + '#/admin');
    toast('관리자로 열었어요. 이 기기에서는 다음부터 그냥 열려요');
    return true;
  } catch (e) {
    $('#app').innerHTML = `<div class="card center"><p>${esc(errMsg(e))}</p></div>`;
    return false;
  }
}

/* ---------------- 소개(참여 링크 없이 들어온 사람) ---------------- */
function introData(c) {
  const it = (c && c.intro) || {};
  return {
    title: it.title || (c ? c.name : '리메이트 챌린지'),
    tagline: it.tagline || '4주 동안 함께 꾸준히 올리는 인스타 챌린지',
    missions: it.missions || [],
    how: it.how || ['인스타그램에 게시물 업로드', '카카오톡 단톡방에 게시물 링크 인증', '이 홈페이지에서 완료 체크'],
    rewards: it.rewards || [],
    note: it.note || '',
  };
}
function renderIntro() {
  const c = S.cohort;
  const it = introData(c);
  const rewardIcons = ['💌', '🏆', '🌱', '🎁'];
  $('#app').innerHTML = `
  ${ROOM && !S.roomOk ? '<div class="notecard" style="margin-bottom:12px">🔗 예전 참여 링크예요. 단톡방 공지에 있는 새 링크로 다시 열어 주세요.</div>' : ''}
  <section class="hero">
    <span class="eyebrow">by. LIMING</span>
    <h1>${esc(it.title).replace(/(INSTAGRAM)/, '<em>$1</em>')}</h1>
    <p>${esc(it.tagline)}</p>
    ${c ? `<p class="period">${dotDate(c.start_date)} ~ ${dotDate(cohortEnd(c))} · ${c.weeks}주</p>` : ''}
    <img src="${IMG('liming_basic')}" alt="리밍 캐릭터">
  </section>
  <div style="margin-top:14px">${helpCardsHtml({ only: 'guide' })}</div>
  ${it.missions.length ? `<div class="sec-title"><h2>미션</h2></div>
  <div class="card"><ul class="steps">${it.missions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
  ${it.note ? `<p class="small muted" style="margin:8px 0 0">💡 ${esc(it.note)}</p>` : ''}</div>` : ''}
  <div class="sec-title"><h2>인증 방법</h2></div>
  <div class="card pink"><ul class="steps">${it.how.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
  ${it.rewards.length ? `<div class="sec-title"><h2>완주 혜택</h2></div>
  <div class="rewards">${it.rewards.map((r, i) => `<div class="reward"><span class="ic">${rewardIcons[i] || '🎁'}</span><div><b>${esc(r.title)}</b><span class="small">${esc(r.desc)}</span></div></div>`).join('')}</div>` : ''}
  <p class="small muted center" style="margin-top:28px">참가자 현황판은 단톡방에 공유된 <b>참여 링크</b>로 열 수 있어요.</p>`;
}

/* ---------------- 나는 누구? (로그인 대신) ---------------- */
function renderWho() {
  renderNav('who');
  const ps = approvedParticipants().sort((a, b) => a.nickname.localeCompare(b.nickname, 'ko'));
  const cur = myPid();
  const ro = S.cohort.status !== 'active';
  $('#app').innerHTML = `
  ${helpCardsHtml({ only: 'guide' })}
  <div class="card" style="margin-top:6px">
    <div class="center"><img class="peek" src="${IMG('liming_hands')}" alt=""></div>
    <h1 class="h-cute center" style="font-size:23px;margin-top:6px">내 닉네임을 골라 주세요 💗</h1>
    <p class="muted center small">한 번 고르면 이 휴대폰에서는 계속 기억해요.<br>다른 리메이트 이름을 고르지 않게 조심해 주세요!</p>
    ${ps.length > 8 ? '<input type="text" id="whoSearch" placeholder="닉네임 찾기" style="margin-top:6px">' : ''}
    <div class="row" id="whoList" style="margin-top:12px;gap:8px">${ps.map((p) => `<button class="btn ${p.id === cur ? '' : 'ghost'}" data-pick="${p.id}">${esc(p.nickname)}</button>`).join('') || '<div class="muted small">아직 등록된 닉네임이 없어요.</div>'}</div>
    ${ro ? '' : `<hr class="soft">
    <details ${ps.length ? '' : 'open'}><summary style="cursor:pointer;font-weight:700;color:var(--brown)">목록에 내 닉네임이 없어요</summary>
      <form id="joinForm" style="margin-top:8px">
        <label class="f"><span>현황판에서 쓸 닉네임 (1~15자)</span><input type="text" id="jNick" maxlength="15" required placeholder="예: 리메이트 봄"></label>
        <div class="err" id="jErr"></div>
        <button class="btn block" type="submit">이 닉네임으로 참여하기</button>
      </form></details>`}
  </div>`;
  $$('[data-pick]').forEach((b) => (b.onclick = () => {
    setMyPid(b.dataset.pick); S.viewWeek = null;
    const p = ps.find((x) => x.id === b.dataset.pick);
    toast(`${p.nickname}님, 반가워요! 💗`, { img: 'liming_basic' });
    location.hash = '#/home'; render();
  }));
  if ($('#whoSearch')) $('#whoSearch').oninput = (e) => { const q = e.target.value.trim().toLowerCase(); $$('[data-pick]').forEach((b) => b.classList.toggle('hidden', q && !b.textContent.toLowerCase().includes(q))); };
  if ($('#joinForm')) $('#joinForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await rpc('self_join', { p_cohort: S.cohort.id, p_nickname: $('#jNick').value });
      setMyPid(r.participant_id); S.data = null; S.viewWeek = null;
      toast('함께 달려 봐요! 💗', { img: 'liming_basic' });
      location.hash = '#/home'; render();
    } catch (err) { $('#jErr').textContent = errMsg(err); }
  };
}

/* ---------------- 참가자 홈 ---------------- */
function noticesHtml(limit = 3) {
  const ns = S.data.notices.filter((n) => n.is_public).slice(0, limit);
  if (!ns.length) return '';
  return `<div style="margin-bottom:14px">${ns.map((n, i) => `
    <button class="notice ${i === 0 && n.pinned ? 'open' : ''}" data-notice>
      <span class="chip ${n.pinned ? '' : 'brown'}">${esc(n.tag || '안내')}</span>
      <span class="grow"><span class="t">${esc(n.title)}</span>${n.body ? `<span class="b">${esc(n.body)}</span>` : ''}<span class="tiny muted" style="display:block">${dt(n.created_at)}</span></span>
    </button>`).join('')}</div>`;
}
function bindNotices(root = document) { $$('[data-notice]', root).forEach((b) => (b.onclick = () => b.classList.toggle('open'))); }

const CHECK_SVG = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';
function checkItemHtml(mission, pid, opt = {}) {
  const k = S.data.check[pid] && S.data.check[pid][mission.id];
  const done = !!(k && k.done);
  const c = S.cohort;
  const today = kstToday();
  const [ws] = weekRange(c, mission.week);
  const locked = mission.kind === 'upload' && ws > today && !done;
  const ro = opt.readonly || (c.status !== 'active' && !S.me.is_admin);
  const post = mission.kind === 'upload' ? slotPost(pid, mission.id) : null;
  const showLink = true;   // 게시물 링크는 같은 방 리메이트끼리 공개(지표 숫자는 관리자만)
  const sub = mission.kind === 'upload'
    ? (done ? (post ? (showLink ? linkChip(post.url) : '') : (ro || opt.readonly ? '' : '<span class="needlink">🔗 눌러서 게시물 링크를 추가해 주세요</span>'))
      : locked ? `${md(ws)}부터 체크할 수 있어요` : '올리고 링크와 함께 체크')
    : (mission.detail ? esc(mission.detail) : '');
  return `<li class="check ${done ? 'done' : ''} ${locked ? 'locked' : ''} ${ro ? 'readonly' : ''}" data-mission="${mission.id}" ${locked || ro ? '' : 'role="button" tabindex="0"'}>
    <span class="box">${CHECK_SVG}</span>
    <span class="txt"><b>${esc(mission.title)}</b>${sub ? `<small>${sub}</small>` : ''}</span>
    ${done && k.done_date ? `<span class="when">${mission.kind === 'upload' ? md(k.done_date) + ' 업로드' : md(k.done_date) + ' 완료'}</span>` : ''}
  </li>`;
}
function bindChecks(root, pid, after) {
  $$('.check[role=button]', root).forEach((el) => {
    const go = () => onCheckTap(el, pid, after);
    el.onclick = go;
    el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
  });
}
async function onCheckTap(el, pid, after) {
  const m = S.data.missions.find((x) => x.id === el.dataset.mission);
  const k = S.data.check[pid] && S.data.check[pid][m.id];
  const done = !!(k && k.done);
  const c = S.cohort;
  const today = kstToday();
  if (m.kind === 'upload') {
    const [ws, we] = weekRange(c, m.week);
    const max = S.me.is_admin ? we : (we < today ? we : today);
    const def = done ? k.done_date : (today >= ws && today <= we ? today : max);
    const sh = openSheet(`
      <h3>WEEK ${m.week} · ${esc(m.title)}</h3>
      <p class="small muted" style="margin:0">${md(ws)}~${md(we)} 사이에 올린 게시물이면 돼요. 요일은 상관없어요.</p>
      <label class="f"><span>인스타에 업로드한 날짜</span><input type="date" id="upDate" value="${def}" min="${ws}" max="${max}"></label>
      ${linkFieldHtml(slotPost(pid, m.id))}
      ${done ? '' : '<p class="notecard" style="margin-top:12px">💌 카카오톡 단톡방에 게시물 링크 인증도 잊지 마세요!</p>'}
      <div class="err" id="upErr"></div>
      <div class="actions">${done
        ? '<button class="btn danger" data-a="un">체크 해제</button><button class="btn" data-a="save">저장</button>'
        : '<button class="btn ghost" data-a="cancel">취소</button><button class="btn" data-a="save">완료 체크</button>'}</div>`);
    const bind = (a, fn) => { const b = sh.querySelector(`[data-a=${a}]`); if (b) b.onclick = fn; };
    bind('cancel', closeSheet);
    bind('save', async () => {
      const d = $('#upDate').value;
      if (!d) { $('#upErr').textContent = '날짜를 골라 주세요.'; return; }
      await doUpload({ m, pid, date: d, url: $('#upLink').value, after, errEl: $('#upErr') });
    });
    bind('un', async () => { await removeUpload({ m, pid, after, errEl: $('#upErr') }); });
  } else {
    if (!done) return doCheck(m, pid, true, null, el, after);
    const sh = openSheet(`<h3>${esc(m.title)}</h3><p class="muted small">${md(k.done_date)}에 완료 체크했어요. 체크를 해제할까요?</p>
      <div class="err" id="upErr"></div>
      <div class="actions"><button class="btn ghost" data-a="cancel">그대로 두기</button><button class="btn danger" data-a="un">체크 해제</button></div>`);
    sh.querySelector('[data-a=cancel]').onclick = closeSheet;
    sh.querySelector('[data-a=un]').onclick = () => doCheck(m, pid, false, null, el, after, $('#upErr'));
  }
}
async function doCheck(m, pid, done, date, el, after, errEl) {
  const before = progressOf(pid);
  S.checking = true;  // 체크 직후 다시 그리는 동안 '기존 활동 반영'이 축하 팝업 기록을 가로채지 않게
  try {
    const r = await rpc('set_check', { p_mission: m.id, p_participant: pid, p_done: done, p_date: date, p_device: DEVICE });
    const D = S.data;
    const cur = (D.check[pid] ||= {})[m.id] || { participant_id: pid, mission_id: m.id };
    cur.done = done; cur.done_date = done ? (r.done_date || date) : null; cur.updated_at = new Date().toISOString();
    D.check[pid][m.id] = cur;
    if (!D.checks.includes(cur)) D.checks.push(cur);
    closeSheet();
    if (after) after(m.id);
    if (done) {
      const newEl = $(`.check[data-mission="${m.id}"]`);
      if (newEl) { newEl.classList.add('pop'); sparkle(newEl.querySelector('.box')); }
      const added = pid === myPid() ? await syncGrowth(pid, 'action') : null;
      if (added) showAchievements(added); else celebrate(m, pid, before);
    } else toast('체크를 해제했어요');
  } catch (e) {
    if (errEl) errEl.textContent = errMsg(e); else toast(errMsg(e), { err: true });
  } finally { S.checking = false; }
}
function linkFieldHtml(post) {
  return `<label class="f"><span>게시물 링크${S.me.is_admin ? ' (관리자는 비워도 돼요)' : ''}</span>
    <input type="url" id="upLink" inputmode="url" autocomplete="off" placeholder="https://www.instagram.com/reel/..." value="${esc(post ? post.url : '')}">
    <small>인스타 게시물의 ⋯(또는 공유) → 링크 복사 후 붙여 넣어 주세요.</small></label>`;
}
/* 업로드 저장: m(주차 칸) 또는 post(추가 업로드 수정) 또는 둘 다 없음(새 추가 업로드) */
async function doUpload({ m, post, pid, date, url, after, errEl }) {
  const before = progressOf(pid);
  const wasDone = m ? isDone(pid, m.id) : !!post;
  url = (url || '').trim();
  if (!url && !(S.me.is_admin && m)) { if (errEl) errEl.textContent = '게시물 링크를 넣어 주세요.'; return; }
  S.checking = true;
  try {
    const D = S.data;
    let r;
    if (!url) r = await rpc('set_check', { p_mission: m.id, p_participant: pid, p_done: true, p_date: date, p_device: DEVICE });
    else r = await rpc('submit_upload', { p_participant: pid, p_url: url, p_date: date, p_mission: m ? m.id : null, p_post: post ? post.id : null, p_device: DEVICE });
    if (m) {
      const cur = (D.check[pid] ||= {})[m.id] || { participant_id: pid, mission_id: m.id };
      cur.done = true; cur.done_date = r.done_date || date; cur.updated_at = new Date().toISOString();
      D.check[pid][m.id] = cur;
      if (!D.checks.includes(cur)) D.checks.push(cur);
    }
    if (r.post_id) {
      let x = D.posts.find((y) => y.id === r.post_id);
      if (!x) { x = { id: r.post_id, participant_id: pid, mission_id: m ? m.id : null }; D.posts.push(x); }
      x.url = r.url; x.posted_on = m ? (r.done_date || date) : date; x.week = m ? m.week : weekOfDate(S.cohort, date);
      indexPosts();
    }
    closeSheet();
    if (after) after(m ? m.id : null);
    if (wasDone) { toast('저장했어요'); return; }
    const newEl = m ? $(`.check[data-mission="${m.id}"]`) : $(`.check[data-post="${r.post_id}"]`);
    if (newEl) { newEl.classList.add('pop'); sparkle(newEl.querySelector('.box')); }
    const added = pid === myPid() ? await syncGrowth(pid, 'action') : null;
    if (added) showAchievements(added);
    else if (m) celebrate(m, pid, before);
    else toast('추가 업로드도 기록했어요! 꾸준함 최고 💗', { img: 'liming_upload' });
  } catch (e) {
    if (errEl) errEl.textContent = errMsg(e); else toast(errMsg(e), { err: true });
  } finally { S.checking = false; }
}
async function removeUpload({ m, post, pid, after, errEl }) {
  try {
    await rpc('remove_upload', { p_participant: pid, p_mission: m ? m.id : null, p_post: post ? post.id : null, p_device: DEVICE });
    const D = S.data;
    if (m) { const k = D.check[pid] && D.check[pid][m.id]; if (k) { k.done = false; k.done_date = null; } D.posts = D.posts.filter((x) => !(x.participant_id === pid && x.mission_id === m.id)); }
    else D.posts = D.posts.filter((x) => x.id !== post.id);
    indexPosts();
    closeSheet(); if (after) after(); toast(m ? '체크를 해제했어요' : '추가 업로드 기록을 지웠어요');
  } catch (e) { if (errEl) errEl.textContent = errMsg(e); else toast(errMsg(e), { err: true }); }
}
/* 추가 업로드: 주 2개 말고 더 올린 게시물(MY 누적 콘텐츠에 더해짐, 완주 계산엔 안 들어감) */
function extrasHtml(pid, w, ro) {
  const c = S.cohort;
  const [ws, we] = weekRange(c, w);
  const xs = extrasOf(pid, w);
  const open = !ro && ws <= kstToday();
  return `${xs.length ? `<ul class="checklist" style="margin-top:6px">${xs.map((x) => `
      <li class="check done extra" data-post="${x.id}" ${ro ? '' : 'role="button" tabindex="0"'}><span class="box">${CHECK_SVG}</span>
        <span class="txt"><b>추가 업로드</b><small>${linkChip(x.url)}</small></span><span class="when">${md(x.posted_on)} 업로드</span></li>`).join('')}</ul>` : ''}
    ${open ? `<button class="btn soft sm block" id="addExtra" style="margin-top:10px">＋ 추가 업로드 기록하기</button>
      <p class="tiny muted center" style="margin:6px 0 0">이번 주 ${c.uploads_per_week}개보다 더 올렸다면 여기에! MY RE:MATE 누적 콘텐츠에 더해져요.</p>` : ''}`;
}
function openExtraSheet(pid, post, w, after) {
  const c = S.cohort;
  const today = kstToday();
  const [ws, we] = weekRange(c, w);
  const max = S.me.is_admin ? we : (we < today ? we : today);
  const def = post ? post.posted_on : (today >= ws && today <= we ? today : max);
  const sh = openSheet(`<h3>WEEK ${w} · 추가 업로드</h3>
    <p class="small muted" style="margin:0">주 ${c.uploads_per_week}개 미션과 별개로 더 올린 게시물이에요. 완주 기준(주 ${c.uploads_per_week}개)은 그대로예요.</p>
    <label class="f"><span>인스타에 업로드한 날짜</span><input type="date" id="upDate" value="${def}" min="${ws}" max="${max}"></label>
    ${linkFieldHtml(post).replace(' (관리자는 비워도 돼요)', '')}
    <div class="err" id="upErr"></div>
    <div class="actions">${post ? '<button class="btn danger" data-a="del">기록 지우기</button><button class="btn" data-a="save">저장</button>'
      : '<button class="btn ghost" data-a="cancel">취소</button><button class="btn" data-a="save">기록하기</button>'}</div>`);
  const bind = (a, fn) => { const b = sh.querySelector(`[data-a=${a}]`); if (b) b.onclick = fn; };
  bind('cancel', closeSheet);
  bind('save', () => { const d = $('#upDate').value; if (!d) return ($('#upErr').textContent = '날짜를 골라 주세요.'); doUpload({ post, pid, date: d, url: $('#upLink').value, after, errEl: $('#upErr') }); });
  bind('del', () => removeUpload({ post, pid, after, errEl: $('#upErr') }));
}
function bindExtras(root, pid, w, after) {
  const add = $('#addExtra', root);
  if (add) add.onclick = () => openExtraSheet(pid, null, w, after);
  $$('.check.extra[role=button]', root).forEach((el) => {
    const go = () => openExtraSheet(pid, S.data.posts.find((x) => x.id === el.dataset.post), w, after);
    el.onclick = go;
    el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
  });
}
function celebrate(m, pid, before) {
  const p = progressOf(pid);
  const r = rule(S.cohort);
  const wk = p.weeks[m.week - 1];
  if (m.kind === 'upload' && p.up >= r.uploads && before.up < r.uploads) {
    toast(`업로드 ${r.uploads}개 모두 완료! 완주 후보가 됐어요 🎉`, { img: 'liming_award', ms: 4200 });
  } else if (m.kind === 'upload' && wk.up === wk.upTotal && before.weeks[m.week - 1].up < wk.upTotal) {
    toast(`WEEK ${m.week} 업로드 미션 완료! 수고했어요 💗`, { img: 'liming_upload', ms: 3600 });
  } else if (m.kind === 'letter' && wk.lt === wk.ltTotal && wk.ltTotal > 0) {
    toast(`이번 주 레터 미션 모두 완료! ✨`, { img: 'liming_letter', ms: 3400 });
  } else {
    toast(m.kind === 'upload' ? '업로드 체크 완료! 💗' : '레터 미션 완료! ✨');
  }
}

function renderHome(me) {
  const c = S.cohort;
  const cw = currentWeek(c);
  if (S.viewWeek == null) S.viewWeek = clampWeek(c, cw || 1);
  const w = S.viewWeek;
  const pid = me.id;
  const p = progressOf(pid);
  const wk = p.weeks[w - 1];
  const [ws, we] = weekRange(c, w);
  const ups = visibleMissions('upload', w);
  const lets = visibleMissions('letter', w);
  const r = rule(c);
  const wLabel = cw === 0 ? `시작까지 D-${daysBetween(kstToday(), c.start_date)}` : w === cw ? '이번 주' : w < cw ? '지난 주차' : '다음 주차';
  const groups = groupByLetter(lets);
  let goal;
  if (me.completed_confirmed_at) goal = ['liming_award', '완주 확정! 정말 수고했어요 🎉', '피드백권 안내는 운영자가 따로 드릴게요.'];
  else if (p.candidate) goal = ['liming_award', '완주 후보 달성! 🎉', '단톡방 인증을 운영자가 확인하면 완주가 확정돼요.'];
  else goal = ['liming_upload', `완주까지 업로드 ${Math.max(0, r.uploads - p.up)}개 남았어요`, '요일 상관없이 한 주에 2개씩이면 충분해요.'];
  const ro = c.status !== 'active';

  $('#app').innerHTML = `
  ${ro ? '<div class="notecard" style="margin-bottom:12px">📌 운영이 끝나 읽기 전용이에요. 기록은 그대로 남아 있어요.</div>' : ''}
  <div class="hello"><img src="${IMG('liming_basic')}" alt=""><div><h1>안녕하세요, 리메이트 ${esc(me.nickname)}님! 💗</h1><p>${esc(c.name)} · ${md(c.start_date)}~${md(cohortEnd(c))} · <a href="#/who" class="small" style="color:var(--mute)">내가 아니에요</a></p></div></div>
  ${myGrowthCardHtml(pid)}
  ${helpCardsHtml()}
  ${noticesHtml()}

  <div class="card">
    <div class="weekbar">
      <button class="navbtn" id="wPrev" ${w <= 1 ? 'disabled' : ''} aria-label="이전 주">‹</button>
      <div class="wk"><b>WEEK ${w}</b><span>${mdw(ws)} ~ ${mdw(we)} · ${wLabel}</span></div>
      <button class="navbtn" id="wNext" ${w >= c.weeks ? 'disabled' : ''} aria-label="다음 주">›</button>
    </div>
    <div class="stat"><div class="lbl"><span>기본 업로드</span><span class="n">${wk.up}/${wk.upTotal}개</span></div><div class="bar"><i style="--w:${pct(wk.up, wk.upTotal)}%"></i></div></div>
    <div class="stat"><div class="lbl"><span>레터 미션</span><span class="n">${wk.ltTotal ? `${wk.lt}/${wk.ltTotal}개` : '아직 없음'}</span></div><div class="bar brown"><i style="--w:${pct(wk.lt, wk.ltTotal)}%"></i></div></div>
  </div>

  ${crewHtml(pid, w)}

  <div class="sec-title"><h2>📸 기본 업로드 미션</h2><span class="sub">이번 주 아무 요일에나 ${c.uploads_per_week}개</span></div>
  <div class="card">${(() => { const miss = visibleMissions('upload').filter((m) => isDone(pid, m.id) && !slotPost(pid, m.id)).length; return miss && !ro ? `<div class="notecard" style="margin-bottom:10px">🔗 링크가 빠진 업로드가 ${miss}개 있어요. 체크한 칸을 눌러 게시물 링크를 넣어 주세요.</div>` : ''; })()}
    <ul class="checklist" id="upList">${ups.map((m) => checkItemHtml(m, pid)).join('')}</ul>
    <div id="extraBox">${extrasHtml(pid, w, ro)}</div></div>

  <div class="sec-title"><h2>💌 리메이트 레터 미션</h2><span class="sub">WEEK ${w}</span></div>
  <div class="card" id="letList">${groups.length ? groups.map(({ letter, missions }) => `
      <div class="lettergroup"><div class="lh"><b>${letterLabel(letter)}</b>${letter.url ? `<a class="linkbtn" href="${esc(letter.url)}" target="_blank" rel="noopener">레터 읽기 ↗</a>` : ''}</div>
      ${letterThumbs(letter)}
      <ul class="checklist">${missions.map((m) => checkItemHtml(m, pid)).join('')}</ul></div>`).join('')
    : `<div class="empty"><img src="${IMG('liming_letter')}" alt="">${w > cw && cw > 0 ? '다음 주 레터가 발행되면 미션이 여기에 생겨요.' : '레터가 발행되면 미션이 여기에 생겨요.'}</div>`}
  </div>

  <div class="sec-title"><h2>🗓️ 전체 진행</h2><span class="sub">${c.weeks}주 누적</span></div>
  <div class="card">
    <div class="stat"><div class="lbl"><span>전체 업로드</span><span class="n">${p.up}/${r.uploads}개</span></div><div class="bar"><i style="--w:${pct(p.up, r.uploads)}%"></i></div></div>
    <div class="stat"><div class="lbl"><span>레터 미션 (발행된 것 기준)</span><span class="n">${p.lt}/${p.ltTotal}개 · ${pct(p.lt, p.ltTotal)}%</span></div><div class="bar brown"><i style="--w:${pct(p.lt, p.ltTotal)}%"></i></div></div>
    <hr class="soft">
    <div class="goal"><img src="${IMG(goal[0])}" alt=""><div><b>${goal[1]}</b><p class="small muted" style="margin:2px 0 0">${goal[2]}</p></div></div>
  </div>
  <p class="tiny muted center" style="margin-top:16px">체크는 스스로 하는 기록이에요. 인증은 단톡방에서 해 주세요.</p>`;
  requestAnimationFrame(() => $$('.bar > i').forEach((i) => (i.style.width = i.style.getPropertyValue('--w'))));
  bindNotices(); bindHelpCards();
  $('#wPrev').onclick = () => { S.viewWeek = Math.max(1, w - 1); renderHome(me); };
  $('#wNext').onclick = () => { S.viewWeek = Math.min(c.weeks, w + 1); renderHome(me); };
  if (!ro) { bindChecks($('#upList'), pid, () => renderHome(me)); bindChecks($('#letList'), pid, () => renderHome(me)); bindExtras($('#extraBox'), pid, w, () => renderHome(me)); }
  bindViewers($('#app'), pid, () => renderHome(me));
  const more = $('#crewMore');
  if (more) more.onclick = () => { S.crewOpen = !S.crewOpen; renderHome(me); };
  $$('#crew [data-p]').forEach((b) => (b.onclick = () => openPersonSheet(b.dataset.p)));
  bindLinks($('#crew'));
  if (S.scrollTo && $('#' + S.scrollTo)) { const el = $('#' + S.scrollTo); S.scrollTo = null; setTimeout(() => window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - 140, behavior: 'smooth' }), 60); }
  afterGrowthView(pid);
}
/* 홈: 다 같이 진행 현황(나 + 다른 리메이트) */
const CREW_FOLD = 6;
function crewHtml(pid, w) {
  const c = S.cohort;
  const r = rule(c);
  const people = approvedParticipants().filter((p) => p.nickname);
  if (!people.length) return '';
  // 순위: 업로드 미션 + 레터 미션 완료 개수 합(같으면 같은 순위). 추가 업로드는 미션이 아니라 안 셈.
  const rows = people.map((p) => { const g = progressOf(p.id); return { p, g, t: g.up + g.lt }; });
  rows.sort((a, b) => b.t - a.t || b.g.up - a.g.up || a.p.nickname.localeCompare(b.p.nickname, 'ko'));
  rows.forEach((x, i) => (x.rank = i && rows[i - 1].t === x.t ? rows[i - 1].rank : i + 1));
  const total = r.uploads + (rows[0] ? rows[0].g.ltTotal : 0);
  const avg = rows.reduce((n, x) => n + x.t, 0) / rows.length;
  const cands = rows.filter((x) => x.g.candidate || x.p.completed_confirmed_at).length;
  let shown = S.crewOpen ? rows : rows.slice(0, CREW_FOLD);
  const myRow = rows.find((x) => x.p.id === pid);
  const meBelow = !S.crewOpen && myRow && !shown.includes(myRow);
  const line = ({ p, g, t, rank }) => { const wk = g.weeks[w - 1]; const mine = p.id === pid; return `
    <li class="${mine ? 'me' : ''}"><div class="lbl"><span class="who"><span class="rank${rank <= 3 && t > 0 ? ' r' + rank : ''}">${rank}</span><button data-p="${p.id}">${mine ? '<span class="mebadge">나</span>' : ''}${esc(p.nickname)}${p.completed_confirmed_at ? ' 🏅' : ''}</button>${linksBtn(p.id)}</span>
      <span class="n">${t}/${total}</span></div>
      <div class="bar${mine ? '' : ' soft'}"><i style="--w:${pct(t, total)}%"></i></div>
      <div class="tiny muted">업로드 ${g.up}/${r.uploads}${g.ltTotal ? ` · 레터 미션 ${g.lt}/${g.ltTotal}` : ''} · WEEK ${w} 업로드 ${wk.up}/${wk.upTotal}</div></li>`; };
  return `
  <div class="sec-title"><h2>👭 다 같이 진행 중</h2><span class="sub">${rows.length}명 · 평균 미션 ${Math.round(avg * 10) / 10}개${cands ? ` · 완주 후보 ${cands}명` : ''}</span></div>
  <div class="card"><p class="tiny muted" style="margin:0 0 10px">업로드 미션 + 레터 미션을 완료한 개수 순이에요.</p>
    <ul class="crew" id="crew">${shown.map(line).join('')}${meBelow ? `<li class="gap">⋯</li>${line(myRow)}` : ''}</ul>
    ${rows.length > CREW_FOLD ? `<button class="linkbtn" id="crewMore" style="margin-top:8px">${S.crewOpen ? '접기 ▲' : `전체 ${rows.length}명 보기 ▼`}</button>` : ''}
    <div class="row between" style="margin-top:8px"><span class="tiny muted">스스로 체크한 기록이에요. 이름을 누르면 주차별로, 🔗를 누르면 올린 게시물을 볼 수 있어요.</span><a class="tiny" href="#/board" style="color:var(--pink-d);font-weight:700;white-space:nowrap">현황판 ›</a></div></div>`;
}
function daysBetween(a, b) {
  const p = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((p(b) - p(a)) / 86400000);
}
function letterLabel(l) { return `${l.number ? `레터 ${String(l.number).padStart(2, '0')} · ` : ''}${esc(l.title)}${l.published_on ? ` <span class="tiny muted">${md(l.published_on)}</span>` : ''}`; }
function groupByLetter(missions) {
  const out = [];
  for (const m of missions) {
    let g = out.find((x) => x.letter.id === m.letter_id);
    if (!g) { g = { letter: S.data.letterById[m.letter_id], missions: [] }; out.push(g); }
    g.missions.push(m);
  }
  return out;
}

/* ---------------- 전체 현황판 ---------------- */
function cellCls(a, b) { return b === 0 ? 'cx' : a === 0 ? 'c0' : a >= b ? 'cf' : 'cp'; }
function renderBoard() {
  const c = S.cohort;
  const me = myParticipant();
  let people = approvedParticipants().filter((p) => p.nickname);
  const prog = Object.fromEntries(people.map((p) => [p.id, progressOf(p.id)]));
  const letters = publicLetters();
  const lms = visibleMissions('letter');
  if (S.boardSort === 'name') people.sort((a, b) => a.nickname.localeCompare(b.nickname, 'ko'));
  else if (S.boardTab === 'upload') people.sort((a, b) => prog[b.id].up - prog[a.id].up || a.nickname.localeCompare(b.nickname, 'ko'));
  else people.sort((a, b) => prog[b.id].lt - prog[a.id].lt || a.nickname.localeCompare(b.nickname, 'ko'));
  const r = rule(c);
  const cw = currentWeek(c);
  let table;
  if (S.boardTab === 'upload') {
    table = `<table class="board"><thead><tr><th class="nick">닉네임</th><th>전체</th>${Array.from({ length: c.weeks }, (_, i) => `<th>${i + 1}주차${i + 1 === cw ? ' ✦' : ''}<br><span style="font-weight:600">${md(weekRange(c, i + 1)[0])}~</span></th>`).join('')}</tr></thead><tbody>
      ${people.map((p) => { const g = prog[p.id]; return `<tr class="${me && me.id === p.id ? 'me' : ''}"><td class="nick"><button data-p="${p.id}">${esc(p.nickname)}</button>${p.completed_confirmed_at ? ' 🏅' : ''}${S.boardTab === 'upload' ? linksBtn(p.id) : ''}</td>
        <td class="total">${g.up}/${r.uploads}</td>${g.weeks.map((x) => `<td><span class="cell ${cellCls(x.up, x.upTotal)}">${x.up}/${x.upTotal}</span></td>`).join('')}</tr>`; }).join('')}
      </tbody></table>`;
  } else {
    table = letters.length ? `<table class="board"><thead><tr><th class="nick">닉네임</th><th>전체</th>${letters.map((l, i) => `<th title="${esc(l.title)}">${l.number ? 'L' + String(l.number).padStart(2, '0') : 'L' + (i + 1)}<br><span style="font-weight:600">${l.week}주차</span></th>`).join('')}</tr></thead><tbody>
      ${people.map((p) => { const g = prog[p.id]; return `<tr class="${me && me.id === p.id ? 'me' : ''}"><td class="nick"><button data-p="${p.id}">${esc(p.nickname)}</button></td>
        <td class="total">${g.lt}/${g.ltTotal} <span class="tiny muted">${pct(g.lt, g.ltTotal)}%</span></td>${letters.map((l) => { const ms = lms.filter((m) => m.letter_id === l.id); const d = doneCount(p.id, ms); return `<td><span class="cell ${cellCls(d, ms.length)}">${ms.length ? `${d}/${ms.length}` : '–'}</span></td>`; }).join('')}</tr>`; }).join('')}
      </tbody></table>` : '';
  }
  $('#app').innerHTML = `
  <div class="sec-title" style="margin-top:6px"><h2>👀 전체 리메이트 현황</h2><span class="sub">${people.length}명 참여 중</span></div>
  <div class="tabs"><button data-tab="upload" class="${S.boardTab === 'upload' ? 'on' : ''}">기본 업로드</button><button data-tab="letter" class="${S.boardTab === 'letter' ? 'on' : ''}">레터 미션</button></div>
  <div class="row between" style="margin-bottom:8px"><span class="small muted">${S.boardTab === 'upload' ? '닉네임을 누르면 주차별 현황, 🔗를 누르면 올린 게시물을 볼 수 있어요.' : '닉네임을 누르면 주차별 현황을 볼 수 있어요.'}</span>
    <select id="sortSel" style="width:auto;min-height:36px;padding:4px 10px;font-size:14px"><option value="name" ${S.boardSort === 'name' ? 'selected' : ''}>가나다순</option><option value="done" ${S.boardSort === 'done' ? 'selected' : ''}>많이 한 순</option></select></div>
  ${people.length ? (table ? `<div class="tablewrap">${table}</div>` : `<div class="empty"><img src="${IMG('liming_letter')}" alt="">아직 발행된 레터가 없어요.</div>`)
    : '<div class="empty">아직 닉네임을 정한 참가자가 없어요.</div>'}
  <div class="legend"><span><span class="cell cf">2/2</span> 달성</span><span><span class="cell cp">1/2</span> 진행 중</span><span><span class="cell c0">0/2</span> 아직</span>${S.boardTab === 'upload' ? '<span>🏅 완주 확정</span>' : ''}</div>
  <p class="tiny muted" style="margin-top:12px">참가자가 직접 체크한 기록이에요. 다른 리메이트의 기록은 볼 수만 있어요.</p>`;
  $$('[data-tab]').forEach((b) => (b.onclick = () => { S.boardTab = b.dataset.tab; renderBoard(); }));
  $('#sortSel').onchange = (e) => { S.boardSort = e.target.value; renderBoard(); };
  $$('[data-p]').forEach((b) => (b.onclick = () => openPersonSheet(b.dataset.p)));
  bindLinks($('#app'));
}
function openPersonSheet(pid, opt = {}) {
  const c = S.cohort;
  const p = S.data.participants.find((x) => x.id === pid);
  const g = progressOf(pid);
  const editable = !!opt.adminEdit;
  const r = rule(c);
  let html = `<div class="row between"><h3>${esc(p.nickname || '(닉네임 설정 전)')}</h3><span class="chip">${g.up}/${r.uploads} 업로드</span></div>
    <p class="small muted" style="margin:0 0 6px">레터 미션 ${g.lt}/${g.ltTotal} · ${pct(g.lt, g.ltTotal)}%${editable ? ' · 관리자 수정 모드(수정 기록이 남아요)' : ''}</p>`;
  for (let w = 1; w <= c.weeks; w++) {
    const [ws, we] = weekRange(c, w);
    const ms = visibleMissions(null, w);
    html += `<div class="mrow"><div class="row between"><b>WEEK ${w}</b><span class="tiny muted">${md(ws)}~${md(we)}</span></div>
      <ul class="checklist">${ms.length ? ms.map((m) => checkItemHtml(m, pid, { readonly: !editable })).join('') : ''}</ul>${extrasHtml(pid, w, true)}</div>`;
  }
  html += `<div class="actions"><button class="btn ghost" onclick="closeSheet()">닫기</button></div>`;
  const sh = openSheet(html, { wide: true });
  if (!editable) {
    // 남의 기록: 날짜는 숨기고 상태만
    $$('.when', sh).forEach((x) => x.remove());
    $$('.check small', sh).forEach((x) => { if (/체크|인증/.test(x.textContent)) x.remove(); });
  } else {
    bindChecks(sh, pid, () => { closeSheet(); openPersonSheet(pid, opt); if (opt.after) opt.after(); });
  }
}

/* ---------------- 레터 보관함 ---------------- */
function renderLetters() {
  const c = S.cohort;
  const me = myParticipant();
  const pid = me ? me.id : null;
  const letters = publicLetters();
  let html = `<div class="hello"><img src="${IMG('liming_letter')}" alt=""><div><h1>리메이트 레터 보관함</h1><p>주차별로 모아 봤어요. 레터를 읽고 미션을 체크해 주세요.</p></div></div>`;
  if (!letters.length) html += `<div class="empty">아직 발행된 레터가 없어요.</div>`;
  for (let w = 1; w <= c.weeks; w++) {
    const ls = letters.filter((l) => l.week === w);
    if (!ls.length) continue;
    const [ws, we] = weekRange(c, w);
    html += `<div class="weekhead">WEEK ${w} <span class="small" style="font-family:Pretendard Variable,sans-serif;color:var(--brown)">${md(ws)}~${md(we)}</span></div>`;
    for (const l of ls) {
      const ms = visibleMissions('letter').filter((m) => m.letter_id === l.id);
      const d = pid ? doneCount(pid, ms) : 0;
      html += `<div class="card lettercard"><div class="top"><div class="grow">
          <span class="tiny muted">${l.number ? `RE:MATE LETTER #${String(l.number).padStart(2, '0')} · ` : ''}${l.published_on ? mdw(l.published_on) : ''}</span>
          <h3>${esc(l.title)}</h3></div>
          ${pid && ms.length ? `<span class="chip ${d === ms.length ? 'ok' : ''}">${d === ms.length ? '완료' : `${d}/${ms.length}`}</span>` : ''}</div>
        ${l.summary ? `<p class="sum">${esc(l.summary)}</p>` : ''}
        ${letterThumbs(l)}
        ${ms.length ? `<ul class="checklist" style="margin-top:8px">${ms.map((m) => pid ? checkItemHtml(m, pid) : `<li class="check readonly"><span class="txt"><b>· ${esc(m.title)}</b>${m.detail ? `<small>${esc(m.detail)}</small>` : ''}</span></li>`).join('')}</ul>` : ''}
        ${l.url ? `<a class="btn soft sm" style="margin-top:10px" href="${esc(l.url)}" target="_blank" rel="noopener">레터 읽기 ↗</a>` : ''}
      </div>`;
    }
  }
  $('#app').innerHTML = html;
  if (pid && c.status === 'active') bindChecks($('#app'), pid, () => renderLetters());
  bindViewers($('#app'), pid, () => renderLetters());
}

/* =====================================================================
 * 성장 기록(MY RE:MATE) — 등급·배지 조건은 모두 여기 한곳(GROWTH·LEVELS·MILESTONES)에서 정한다
 *  - 숫자는 기존 체크(업로드·레터 미션)에서 매번 계산한다(누적값을 따로 저장하지 않음)
 *  - achievements 표에는 "처음 달성한 순간"만 남긴다 → 축하 팝업 1번, 획득일 표시
 *  - 팔로워·조회수·좋아요처럼 참가자가 정할 수 없는 숫자는 조건에 쓰지 않는다
 * ===================================================================== */
const GROWTH = {
  contentGoal: 8,                 // 4주 콘텐츠 목표(누적)
  creatorContents: 4,
  actionMateLetters: 5,
  streakWeeks: 2,
  defaultSetupLetter: 1,          // 계정 셋팅 미션 = 이 번호 레터의 미션(관리 > 기수 설정에서 바꿀 수 있음)
  feedbackUrl: 'https://open.kakao.com/o/swJKZnDi',
};
/* 조건(req) 한 줄 문법
 *  setup: 계정 셋팅 미션 완료 · contents: 누적 콘텐츠 n개 · letters: 누적 레터 미션 n개
 *  streak: 레터 미션 ALL CLEAR n주 연속 · letterAll: 이번 챌린지 레터 미션 전부 */
const LEVELS = [
  { id: 'starter', icon: '🌱', name: 'STARTER', msg: '이제 시작할 준비 끝!', req: { setup: true } },
  { id: 'mate', icon: '🤍', name: 'MATE', msg: '생각만 하던 걸 진짜 세상에 꺼냈어요.', req: { contents: 1 } },
  { id: 'creator', icon: '🎨', name: 'CREATOR', msg: '콘텐츠 만드는 루틴이 생기고 있어요.', req: { contents: GROWTH.creatorContents } },
  { id: 'grower', icon: '🚀', name: 'GROWER', msg: '4주 콘텐츠 목표를 완주했어요.', req: { contents: GROWTH.contentGoal } },
  { id: 'pro', icon: '👑', name: 'PRO MATE', msg: '콘텐츠도, 실천 미션도 모두 해낸 완전 완주자!', req: { contents: GROWTH.contentGoal, letterAll: true } },
];
const LEVEL0 = { id: 'ready', icon: '🐣', name: '첫걸음 준비 중', msg: '미션 하나만 해도 첫 등급이 생겨요.', req: {} };
/* 처음 달성하면 팝업이 뜨는 순간들. badge가 있으면 배지 칸에, level이 있으면 등급 달성으로 함께 보여 준다 */
const MILESTONES = [
  { code: 'start', req: { setup: true }, level: 'starter', badge: { icon: '🌱', name: 'START', desc: '계정 셋팅 완료' },
    pop: { icon: '🌱', title: '시작이 반이에요!', body: '계정 셋팅을 완료했어요 🤍\n이제 리메이트로 첫발을 내디뎠어요.\n완벽하게 준비할 필요 없어요.\n다음 목표는 첫 콘텐츠 1개 발행하기!', cta: ['다음 목표 보기', 'me'] } },
  { code: 'first_post', req: { contents: 1 }, level: 'mate', badge: { icon: '🎬', name: 'FIRST POST', desc: '첫 콘텐츠 발행' },
    pop: { icon: '🎉', big: true, title: '첫 콘텐츠를 올렸어요!', body: '생각만 하던 걸\n진짜 세상에 하나 꺼내놓았네요.\n첫 번째가 제일 어려워요.\n이제부터는 하나씩 쌓아가면 됩니다 🤍', num: true, cta: ['내 기록 보기', 'me'] } },
  { code: 'contents_4', req: { contents: GROWTH.creatorContents }, level: 'creator',
    pop: { icon: '🎨', title: '벌써 콘텐츠 4개!', body: '챌린지의 절반까지 왔어요.\n처음에는 하나 만드는 것도 막막했는데\n벌써 내 계정에 4개의 콘텐츠가 쌓였어요.\n잘하고 있어요. 이제 딱 4개 남았습니다!', prog: true, cta: ['다음 콘텐츠 등록하기', 'upload'] } },
  { code: 'action_mate', req: { letters: GROWTH.actionMateLetters }, badge: { icon: '📚', name: 'ACTION MATE', desc: '레터 미션 5개 완료' },
    pop: { icon: '📚', title: '배우기만 하지 않고,\n직접 해봤어요!', body: 'RE:MATE LETTER 미션을\n벌써 5개 완료했어요.\n자료를 읽는 것보다 중요한 건\n직접 내 계정에 적용해보는 것!\n지금 제대로 하고 있어요 🤍', cta: ['내 기록 보기', 'me'] } },
  { code: 'streak_2', req: { streak: GROWTH.streakWeeks }, sticky: true, badge: { icon: '🔥', name: 'STREAK MATE', desc: '2 WEEK STREAK' },
    pop: { icon: '🔥', title: '2주 연속 ALL CLEAR!', body: '한 번 열심히 하는 것보다\n계속하는 게 훨씬 어렵다는 거 아시죠?\n2주 연속 모든 레터 미션을 완료했어요.\n지금 만들고 있는 건\n콘텐츠보다 먼저 꾸준히 하는 습관일지도 몰라요 🤍', cta: ['내 스트릭 보기', 'me'] } },
  { code: 'contents_8', req: { contents: GROWTH.contentGoal }, level: 'grower', badge: { icon: '🏁', name: '4W COMPLETE', desc: '콘텐츠 8개' },
    pop: { icon: '🚀', confetti: true, title: '8개 완주! 해냈어요!', body: '4주 전에는\n“내가 진짜 꾸준히 올릴 수 있을까?”\n싶었을 수도 있어요.\n그런데 지금 내 계정에는\n콘텐츠 8개가 남았습니다.\n\n조회수가 어떻든\n팔로워가 몇 명이든\n4주 동안 직접 만들어서 올렸다는 사실은 사라지지 않아요.\n정말 수고했어요 🤍', cta: ['내 기록 보기', 'me'] } },
  { code: 'perfect', req: { contents: GROWTH.contentGoal, letterAll: true }, level: 'pro', badge: { icon: '👑', name: 'PERFECT MATE', desc: '콘텐츠 8개 + 레터 미션 전체 완료' },
    pop: { icon: '👑', confetti: true, reward: true, title: 'RE:MATE 완전 완주!', body: '콘텐츠 8개도 모두 발행하고\nRE:MATE LETTER 미션까지 전부 완료했어요.\n그냥 참여한 게 아니라\n4주 동안 리메이트를 제대로 활용했어요.\n처음보다 콘텐츠를 보는 눈도,\n만드는 속도도 분명 달라졌을 거예요.', cta: ['내 기록 보기', 'me'] } },
];
const levelById = (id) => LEVELS.find((l) => l.id === id);

/* 제목이 [선택]으로 시작하는 미션은 '전체 완료' 계산에서 뺀다(누적 개수에는 들어감) */
function isOptionalMission(m) { return /^\s*[[(（]\s*선택\s*[\])）]/.test(m.title || ''); }
function setupLetterNo(c) { const n = Number((c.completion_rule || {}).setup_letter); return n > 0 ? n : GROWTH.defaultSetupLetter; }
function letterNoLabel(n) { return `레터 ${String(n).padStart(2, '0')}`; }
function tsYmd(ts) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts)); }
function dotDate2(ymd) { return ymd ? ymd.replace(/-/g, '.') : ''; }

/* 숫자 계산: 이번 기수 체크 + (같은 기기의) 예전 기수 기록 */
function growthStats(pid, hist) {
  const c = S.cohort;
  const today = kstToday();
  const cw = currentWeek(c, today);
  const ups = visibleMissions('upload');
  const lets = visibleMissions('letter');
  const req = lets.filter((m) => !isOptionalMission(m));
  const setupNo = setupLetterNo(c);
  const setupMs = req.filter((m) => (S.data.letterById[m.letter_id] || {}).number === setupNo);
  const setupDone = doneCount(pid, setupMs);
  const weeks = [];
  for (let w = 1; w <= c.weeks; w++) {
    const wl = req.filter((m) => m.week === w);
    const d = doneCount(pid, wl);
    weeks.push({ w, total: wl.length, done: d, clear: wl.length > 0 && d === wl.length });
  }
  // 연속 ALL CLEAR: 레터 미션이 있는 주를 이어서 모두 끝낸 최장 기록
  let best = 0, run = 0;
  for (const x of weeks) { run = x.clear ? run + 1 : 0; best = Math.max(best, run); }
  // 지금 이어지는 기록: 진행 중인 이번 주가 아직 덜 끝났으면 지난주부터 센다
  let now = 0, i = Math.min(Math.max(cw, 0), c.weeks) - 1;
  if (i >= 0 && !weeks[i].clear && cw <= c.weeks) i--;
  while (i >= 0 && weeks[i].clear) { now++; i--; }
  const prev = (hist || []).filter((h) => h.cohort_id !== c.id);
  const sum = (k) => prev.reduce((n, h) => n + Number(h[k] || 0), 0);
  const upNow = doneCount(pid, ups);
  const extraNow = S.data.extras ? extrasOf(pid).length : 0;
  const ltNow = doneCount(pid, lets);
  const reqDone = doneCount(pid, req);
  const wkUps = cw >= 1 && cw <= c.weeks ? ups.filter((m) => m.week === cw) : [];
  const active = c.status === 'active';
  return {
    contents: upNow + extraNow + sum('uploads'),
    letters: ltNow + sum('letters'),
    cohorts: 1 + prev.length,
    startDate: [c.start_date, ...prev.map((h) => h.start_date)].sort()[0],
    setupNo, setupTotal: setupMs.length, setupDone, setupLeft: setupMs.length - setupDone,
    setup: setupMs.length > 0 && setupDone === setupMs.length,
    letterAll: req.length > 0 && reqDone === req.length,
    letterLeft: req.length - reqDone,
    lettersOpen: active ? lets.filter((m) => !isDone(pid, m.id)).length : 0,
    streak: best, streakNow: now, weeks,
    openSlots: active ? ups.filter((m) => !isDone(pid, m.id) && weekRange(c, m.week)[0] <= today).length : 0,
    cur: { week: cw, up: upNow, extra: extraNow, upGoal: rule(c).uploads, lt: reqDone, ltTotal: req.length, optDone: ltNow - reqDone,
      weekUp: doneCount(pid, wkUps), weekGoal: c.uploads_per_week },
    prevCodes: new Set(prev.flatMap((h) => h.codes || [])),
  };
}
function reqMet(st, r) {
  return (!r.setup || st.setup) && (!r.contents || st.contents >= r.contents) && (!r.letters || st.letters >= r.letters)
    && (!r.streak || st.streak >= r.streak) && (!r.letterAll || st.letterAll);
}
/* 남은 양(실행 단위) */
function reqGap(st, r) {
  return {
    setup: r.setup && !st.setup ? Math.max(1, st.setupLeft) : 0,
    contents: r.contents ? Math.max(0, r.contents - st.contents) : 0,
    letters: r.letters ? Math.max(0, r.letters - st.letters) : 0,
    letterAll: r.letterAll && !st.letterAll ? Math.max(1, st.letterLeft) : 0,
    streak: r.streak && st.streak < r.streak ? 1 : 0,
  };
}
function reqHint(r, st) {
  if (r.setup) return `계정 셋팅 미션(${letterNoLabel(st.setupNo)}) 완료하면 획득`;
  if (r.letterAll) return `콘텐츠 ${r.contents}개 + 레터 미션 전체 완료하면 획득`;
  if (r.contents) return `콘텐츠 ${r.contents}개 발행하면 획득 · 지금 ${Math.min(st.contents, r.contents)}개`;
  if (r.letters) return `레터 미션 ${r.letters}개 완료하면 획득 · 지금 ${Math.min(st.letters, r.letters)}개`;
  if (r.streak) return `${r.streak}주 연속 레터 미션 ALL CLEAR 하면 획득`;
  return '';
}
/* 한 사람의 성장 상태 전부. 화면·팝업·관리자 모두 이것만 쓴다 */
function growthOf(pid, opt = {}) {
  const hist = opt.history || (pid === myPid() ? S.history || [] : []);
  const st = growthStats(pid, hist);
  const recs = (S.data.ach && S.data.ach[pid]) || {};
  let li = -1;
  LEVELS.forEach((l, i) => { if (reqMet(st, l.req)) li = i; });
  const computed = MILESTONES.filter((m) => reqMet(st, m.req)).map((m) => m.code);
  const earned = new Set(computed);
  for (const m of MILESTONES) if ((m.sticky && recs[m.code]) || st.prevCodes.has(m.code)) earned.add(m.code);
  return { st, li, level: li >= 0 ? LEVELS[li] : LEVEL0, next: LEVELS[li + 1] || null, computed, earned, recs };
}
/* 다음 등급까지 남은 것(문장 + 진행 막대) */
function levelProgress(g) {
  const { st, next } = g;
  if (!next) return { text: '가장 높은 등급이에요! 정말 멋져요 👑', a: 1, b: 1 };
  const gap = reqGap(st, next.req);
  const to = `${next.icon} ${next.name}까지`;
  if (gap.setup) return st.setupTotal
    ? { text: `${to} 계정 셋팅 미션 ${gap.setup}개 남았어요!`, a: st.setupDone, b: st.setupTotal }
    : { text: `${to} ${letterNoLabel(st.setupNo)}의 계정 셋팅 미션이 열리면 시작할 수 있어요`, a: 0, b: 1 };
  if (gap.contents && gap.letterAll) return { text: `${to} 콘텐츠 ${gap.contents}개 + 레터 미션 ${gap.letterAll}개 남았어요!`, a: st.contents, b: next.req.contents };
  if (gap.contents) return { text: `${to} 콘텐츠 ${gap.contents}개 남았어요!`, a: st.contents, b: next.req.contents };
  if (gap.letterAll) return { text: `${to} 레터 미션 ${gap.letterAll}개 남았어요!`, a: st.cur.lt, b: st.cur.ltTotal };
  return { text: '', a: 0, b: 1 };
}
/* NEXT GOAL: 지금 바로 할 수 있는 가장 가까운 행동 하나 */
function nextGoal(g) {
  const { st, next } = g;
  const c = S.cohort;
  const cw = st.cur.week;
  const cnt = (n) => (n === 1 ? '하나만' : `${n}개만`);
  const LET = ['오늘의 LETTER 보기 →', 'letters'];
  const UP = ['콘텐츠 등록하기 →', 'upload'];
  if (c.status !== 'active') return { title: '이번 챌린지 기록이 모두 저장됐어요', sub: '지금까지 해낸 걸 아래에서 천천히 봐 주세요 🤍' };
  const gap = next ? reqGap(st, next.req) : null;
  const lvLabel = next ? `${next.icon} ${next.name}` : '';
  const pureContent = gap && gap.contents && !gap.setup && !gap.letterAll ? gap.contents : 0;
  const setupGoal = () => ({ title: `계정 셋팅 미션 ${cnt(st.setupLeft)} 더 하면 🌱 STARTER!`, sub: `${letterNoLabel(st.setupNo)} 속 미션을 하고 체크해 보세요.`, cta: LET });
  // 0) 시작 전: 계정 셋팅 → 남은 레터 미션 → 첫 콘텐츠 예고
  if (cw === 0) {
    if (!st.setup && st.setupTotal) return setupGoal();
    if (!st.setup) return { title: '시작 전에 계정부터 준비해요', sub: `첫 셋팅 가이드를 따라 하면 돼요. 콘텐츠는 ${mdw(c.start_date)}부터 올릴 수 있어요.`, cta: ['첫 셋팅 가이드 보기 →', 'guide'] };
    if (st.lettersOpen) return { title: `레터 미션 ${cnt(st.lettersOpen)} 더 해 볼까요?`, sub: `콘텐츠는 ${mdw(c.start_date)}부터 올릴 수 있어요.`, cta: LET };
    return { title: `${mdw(c.start_date)}부터 첫 콘텐츠를 올려요`, sub: '첫 콘텐츠 1개면 🤍 MATE 등급이에요!', cta: ['첫 셋팅 가이드 다시 보기', 'guide'] };
  }
  // 1) 이번 주 콘텐츠 목표
  if (cw <= c.weeks && st.cur.weekUp < st.cur.weekGoal) {
    const k = st.cur.weekGoal - st.cur.weekUp;
    const title = pureContent && pureContent <= k
      ? `콘텐츠 ${cnt(pureContent)} 더 올리면 ${lvLabel} 달성!`
      : `이번 주 콘텐츠 ${cnt(k)} 더 올리면 이번 주 목표 끝!`;
    const sub = `이번 주 콘텐츠 ${st.cur.weekUp}/${st.cur.weekGoal}` + (pureContent > k ? ` · ${lvLabel}까지 ${pureContent}개 남았어요` : pureContent ? ' · 이번 주 목표도 함께 채워져요' : '');
    return { title, sub, cta: UP };
  }
  // 2) 가장 가까운 등급
  if (gap) {
    if (gap.setup && st.setupTotal) return setupGoal();
    if (gap.contents && st.openSlots) return { title: `콘텐츠 ${cnt(gap.contents)} 더 올리면 ${lvLabel} 달성!`, sub: `${lvLabel}까지 ${gap.contents}개 남았어요`, cta: UP };
    if (!gap.contents && gap.letterAll) return { title: `레터 미션 ${cnt(gap.letterAll)} 더 하면 ${lvLabel}!`, sub: '콘텐츠는 다 했어요. 이제 실천 미션만 남았어요!', cta: LET };
  }
  // 3) 가장 가까운 배지
  const cands = [];
  if (!g.earned.has('action_mate') && st.lettersOpen) {
    const n = Math.max(1, GROWTH.actionMateLetters - st.letters);
    if (n <= st.lettersOpen) cands.push({ n, title: `레터 미션 ${cnt(n)} 더 완료하면 📚 ACTION MATE 배지!`, sub: `지금 ${st.letters}/${GROWTH.actionMateLetters}개 완료`, cta: LET });
  }
  if (!g.earned.has('streak_2') && cw >= 2 && cw <= c.weeks) {
    const w = st.weeks[cw - 1], pw = st.weeks[cw - 2];
    if (pw.clear && w.total && !w.clear) cands.push({ n: w.total - w.done, title: `이번 주 레터 미션 ${cnt(w.total - w.done)} 더 하면 🔥 2주 연속 ALL CLEAR!`, sub: `WEEK ${cw - 1}은 이미 ALL CLEAR 했어요`, cta: LET });
  }
  cands.sort((a, b) => a.n - b.n);
  if (cands.length) return cands[0];
  // 4) 아직 안 한 레터 미션
  if (st.lettersOpen) return { title: `아직 안 한 레터 미션이 ${st.lettersOpen}개 있어요`, sub: '하나씩 해 보고 체크해 볼까요?', cta: LET };
  if (st.openSlots) return { title: `체크 안 한 콘텐츠가 있다면 지금 체크해요`, sub: '지난 주차도 그 주에 올린 날짜로 체크할 수 있어요.', cta: UP };
  return { title: '지금 할 수 있는 건 모두 했어요!', sub: cw <= c.weeks ? '다음 주차 미션이 열리면 여기서 알려 드릴게요 💗' : '4주 동안 정말 수고했어요 🤍' };
}
function goAction(a) {
  closeSheet();
  if (a === 'upload') {
    const c = S.cohort; const today = kstToday(); const pid = myPid();
    const open = visibleMissions('upload').filter((m) => !isDone(pid, m.id) && weekRange(c, m.week)[0] <= today);
    const cw = clampWeek(c, currentWeek(c) || 1);
    S.viewWeek = open.some((m) => m.week === cw) ? cw : open.length ? open[0].week : cw;
    S.scrollTo = 'upList';
    if (parseHash().path === 'home') render(); else location.hash = '#/home';
  } else if (a === 'letters') location.hash = '#/letters';
  else if (a === 'guide') location.hash = '#/guide';
  else if (a === 'me') { if (parseHash().path === 'me') render(); else location.hash = '#/me'; }
}
function bindGo(root = document) { $$('[data-go]', root).forEach((b) => (b.onclick = (e) => { e.preventDefault(); goAction(b.dataset.go); })); }

/* 같은 기기에서 예전 기수에 참여했던 기록(참가자 id는 기기에 기억돼 있음) */
async function loadHistory() {
  if (S.history) return S.history;
  const ids = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('remate-me-') && k !== 'remate-me-' + S.cohort.id) { const v = localStorage.getItem(k); if (v) ids.push(v); }
    }
  } catch { /* 저장소 못 씀 */ }
  if (!ids.length) return (S.history = []);
  try { S.history = (await rpc('remate_history', { p_ids: ids.slice(0, 20) })) || []; }
  catch (e) { console.warn(e); S.history = []; }
  return S.history;
}
/* 지금 조건을 만족하는데 아직 기록이 없는 항목을 기록한다. 이번에 새로 기록된 코드만 돌려준다 */
function syncGrowth(pid, mode) {
  const run = () => syncGrowthNow(pid, mode);
  S.growthQ = (S.growthQ || Promise.resolve()).then(run, run);
  return S.growthQ;
}
async function syncGrowthNow(pid, mode) {
  if (!pid || pid !== myPid() || !S.data || !S.data.ach) return null;
  const g = growthOf(pid);
  const missing = g.computed.filter((code) => !g.recs[code]);
  if (!missing.length) return null;
  let added = [];
  try { added = (await rpc('record_achievements', { p_participant: pid, p_codes: missing, p_source: mode === 'action' ? 'action' : 'backfill' })) || []; }
  catch (e) { console.warn(e); return null; }
  const mine = (S.data.ach[pid] ||= {});
  const now = new Date().toISOString();
  for (const code of added) mine[code] = { code, achieved_at: now, seen_at: now, source: mode === 'action' ? 'action' : 'backfill' };
  if (added.length < missing.length) {  // 다른 기기·탭에서 이미 기록됨 → 실제 기록을 읽어 온다
    const { data } = await sb.from('achievements').select('*').eq('participant_id', pid);
    for (const a of data || []) mine[a.code] = a;
    for (const code of missing) mine[code] ||= { code, achieved_at: null };
  }
  return added.length ? added : null;
}
/* 홈·MY 화면을 연 뒤: 예전 기수 기록을 불러오고, 기능 추가 전 활동은 팝업 없이 반영 */
async function afterGrowthView(pid) {
  const had = S.history;
  await loadHistory();
  if (S.checking) return;  // 체크 직후엔 doCheck가 직접 기록하고 팝업을 띄운다
  const added = await syncGrowth(pid, 'load');
  if (added) toast('기존 활동을 반영했어요 🎉 등급·배지를 확인해 보세요', { img: 'liming_award', ms: 3800 });
  if ((!had && S.history.length) || added) render();
}

/* ---- 축하 팝업: 한 번에 여러 개를 달성해도 모달 하나로 묶는다 ---- */
function showAchievements(codes) {
  const pid = myPid();
  const ms = MILESTONES.filter((m) => codes.includes(m.code));
  if (!ms.length) return;
  const g = growthOf(pid);
  const st = g.st;
  const main = ms[ms.length - 1];
  const P = main.pop;
  const tags = ms.flatMap((m) => [
    m.level && `<span class="atag lv">${levelById(m.level).icon} ${levelById(m.level).name} 달성</span>`,
    m.badge && `<span class="atag bd"><span>배지 획득</span><b>${m.badge.icon} ${m.badge.name}</b><small>${esc(m.badge.desc)}</small></span>`,
  ]).filter(Boolean);
  const html = `<div class="achv ${P.big ? 'big' : ''}">
    <div class="aic">${P.icon}</div>
    <h3 class="h-cute">${esc(P.title).replace(/\n/g, '<br>')}</h3>
    <p class="abody">${esc(P.body).replace(/\n/g, '<br>')}</p>
    ${P.num ? `<div class="anum">리메이트와 함께 만든 콘텐츠 <b>${st.contents}개</b></div>` : ''}
    ${P.prog ? `<div class="aprog"><div class="row between"><span>${Math.min(st.contents, GROWTH.contentGoal)} / ${GROWTH.contentGoal}</span><b>${pct(Math.min(st.contents, GROWTH.contentGoal), GROWTH.contentGoal)}%</b></div><div class="bar"><i style="width:${pct(Math.min(st.contents, GROWTH.contentGoal), GROWTH.contentGoal)}%"></i></div></div>` : ''}
    ${ms.length > 1 ? `<p class="tiny muted" style="margin:14px 0 6px">한 번에 ${ms.length}가지를 달성했어요!</p>` : ''}
    <div class="atags">${tags.join('')}</div>
    ${P.reward ? `<div class="areward"><b>🎁 완주 혜택이 열렸어요!</b><a class="btn block" href="${GROWTH.feedbackUrl}" target="_blank" rel="noopener">완주자 피드백 신청하기 ↗</a></div>` : ''}
    <div class="actions"><button class="btn ghost" data-a="x">닫기</button><button class="btn" data-go="${P.cta[1]}">${esc(P.cta[0])}</button></div>
  </div>`;
  const sh = openSheet(html);
  sh.classList.add('celebrate');
  sh.querySelector('[data-a=x]').onclick = () => { closeSheet(); if (parseHash().path === 'me') render(); };
  bindGo(sh);
  if (ms.some((m) => m.pop.confetti)) confetti();
  else if (P.big) setTimeout(() => sparkle(sh.querySelector('.aic')), 250);
}
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  const colors = ['#F69DA4', '#F6B49A', '#FCE7EC', '#D9B79C', '#5BAE8C', '#FFD58A'];
  for (let i = 0; i < 26; i++) {
    const s = document.createElement('i');
    s.style.left = Math.random() * 100 + '%';
    s.style.background = colors[i % colors.length];
    s.style.animationDelay = (Math.random() * 0.5).toFixed(2) + 's';
    s.style.setProperty('--x', (Math.random() * 80 - 40).toFixed(0) + 'px');
    s.style.setProperty('--r', (Math.random() * 540).toFixed(0) + 'deg');
    box.appendChild(s);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 2800);
}

/* ---- 홈: 작은 요약 카드 ---- */
function myGrowthCardHtml(pid) {
  const g = growthOf(pid);
  const lp = levelProgress(g);
  return `<a class="mycard" href="#/me">
    <div class="row between"><span class="eyebrow">🌱 MY RE:MATE</span><span class="go">내 성장 기록 보기 ›</span></div>
    <div class="mylv"><span class="ic">${g.level.icon}</span><div class="grow"><b>${g.level.name}</b>
      <small>콘텐츠 ${Math.min(g.st.cur.up, g.st.cur.upGoal)}/${g.st.cur.upGoal} · 레터 미션 ${g.st.letters}개 완료</small></div></div>
    ${g.next ? `<div class="bar thin"><i style="--w:${pct(lp.a, lp.b)}%"></i></div>` : ''}
    <small class="nx">${esc(lp.text)}</small>
  </a>`;
}

/* ---- MY RE:MATE(내 기록) ---- */
async function renderMe(me) {
  const c = S.cohort;
  const g = growthOf(me.id);
  const st = g.st;
  const lp = levelProgress(g);
  const ng = nextGoal(g);
  const cw = st.cur.week;
  const badges = MILESTONES.filter((m) => m.badge);
  const nBadge = badges.filter((m) => g.earned.has(m.code)).length;
  const weekTxt = cw === 0 ? `${mdw(c.start_date)} 시작` : cw > c.weeks ? '챌린지 끝' : `${st.cur.weekUp} / ${st.cur.weekGoal}`;
  $('#app').innerHTML = `
  <div class="hello"><img src="${IMG('liming_hands')}" alt=""><div><h1>${esc(me.nickname)}님의 RE:MATE</h1><p>${esc(c.name)} · 처음보다 얼마나 해냈는지 쌓이는 곳</p></div></div>

  <div class="card lvcard">
    <span class="eyebrow">현재 등급</span>
    <div class="lvbig"><span class="ic">${g.level.icon}</span><b>${g.level.name}</b></div>
    <p class="lvmsg">${esc(g.level.msg)}</p>
    <ol class="lvsteps">${LEVELS.map((l, i) => `<li class="${i <= g.li ? 'on' : ''} ${i === g.li ? 'cur' : ''}"><span>${l.icon}</span><small>${l.name}</small></li>`).join('')}</ol>
    <div class="lvnext"><div class="row between"><b>${esc(lp.text)}</b>${g.next ? `<span class="n">${lp.a} / ${lp.b}</span>` : ''}</div>
      ${g.next ? `<div class="bar"><i style="--w:${pct(lp.a, lp.b)}%"></i></div>` : ''}</div>
  </div>

  <div class="card nextgoal">
    <span class="eyebrow">🎯 NEXT GOAL</span>
    <b class="ngt">${esc(ng.title)}</b>
    ${ng.sub ? `<p class="small muted" style="margin:4px 0 0">${esc(ng.sub)}</p>` : ''}
    ${ng.cta ? `<button class="btn" data-go="${ng.cta[1]}" style="margin-top:12px">${esc(ng.cta[0])}</button>` : ''}
  </div>

  <div class="sec-title"><h2>📈 나의 누적 기록</h2><span class="sub">스스로 체크한 기록 기준</span></div>
  <div class="statgrid">
    <div class="scard"><span class="ic">🎬</span><b>${st.contents}<small>개</small></b><span>리메이트와 함께 만든 콘텐츠</span></div>
    <div class="scard"><span class="ic">💌</span><b>${st.letters}<small>개</small></b><span>완료한 레터 미션</span></div>
    <div class="scard"><span class="ic">🏃</span><b>${st.cohorts}<small>회</small></b><span>참여한 챌린지</span></div>
    <div class="scard"><span class="ic">🌱</span><b class="date">${dotDate2(st.startDate)}</b><span>RE:MATE 시작일</span></div>
  </div>

  <div class="sec-title"><h2>🏃 이번 챌린지</h2><span class="sub">${esc(c.name)}</span></div>
  <div class="card">
    <div class="stat"><div class="lbl"><span>콘텐츠</span><span class="n">${st.cur.up} / ${st.cur.upGoal}</span></div><div class="bar"><i style="--w:${pct(st.cur.up, st.cur.upGoal)}%"></i></div>
      ${st.cur.extra ? `<div class="tiny muted" style="margin-top:4px">+ 추가 업로드 ${st.cur.extra}개 (누적 콘텐츠에 포함)</div>` : ''}</div>
    <div class="stat"><div class="lbl"><span>LETTER 미션</span><span class="n">${st.cur.ltTotal ? `${st.cur.lt} / ${st.cur.ltTotal}` : '아직 없음'}</span></div><div class="bar brown"><i style="--w:${pct(st.cur.lt, st.cur.ltTotal)}%"></i></div>
      ${st.cur.optDone ? `<div class="tiny muted" style="margin-top:4px">+ 선택 미션 ${st.cur.optDone}개 완료</div>` : ''}</div>
    <div class="minirow">
      <div><span class="tiny muted">이번 주 콘텐츠</span><b>${weekTxt}</b></div>
      <div><span class="tiny muted">연속 실천</span><b>${st.streakNow ? `🔥 ${st.streakNow} WEEK STREAK` : '아직 0주'}</b></div>
    </div>
    <div class="wkdots">${st.weeks.map((x) => `<span class="${x.clear ? 'on' : ''} ${x.w === cw ? 'cur' : ''}" title="WEEK ${x.w} 레터 미션 ${x.done}/${x.total}">W${x.w}${x.clear ? ' ✓' : ''}</span>`).join('')}</div>
    <p class="tiny muted" style="margin:6px 0 0">한 주의 레터 미션을 모두 끝내면 ✓ — 이어서 끝낸 주가 연속 실천으로 쌓여요.</p>
  </div>

  <div class="sec-title"><h2>🏅 배지</h2><span class="sub">${nBadge} / ${badges.length}</span></div>
  <div class="badges">${badges.map((m) => {
    const on = g.earned.has(m.code); const rec = g.recs[m.code];
    return `<div class="badge ${on ? 'on' : ''}"><span class="bi">${m.badge.icon}</span><b>${m.badge.name}</b>
      <small>${on ? `${esc(m.badge.desc)}${rec && rec.achieved_at ? ` · ${md(tsYmd(rec.achieved_at))} 획득` : ''}` : esc(reqHint(m.req, st))}</small></div>`; }).join('')}</div>
  ${g.earned.has('perfect') ? `<div class="card pink" style="margin-top:14px"><b>🎁 완주 혜택이 열렸어요!</b><a class="btn block" style="margin-top:10px" href="${GROWTH.feedbackUrl}" target="_blank" rel="noopener">완주자 피드백 신청하기 ↗</a></div>` : ''}

  <div class="sec-title"><h2>🗂️ 체크 기록</h2><span class="sub">언제 무엇을 체크했는지</span></div>
  <div class="card" id="myLogs"><div class="muted small">불러오는 중…</div></div>
  <div class="center" style="margin-top:24px"><a class="btn ghost" href="#/who">다른 닉네임으로 바꾸기</a></div>
  <p class="tiny muted center">등급·배지는 팔로워나 조회수가 아니라, 직접 만들고 실천한 기록으로만 정해져요.<br>다른 기기에서는 참여 링크를 열고 닉네임만 고르면 기록이 그대로 보여요.</p>`;
  requestAnimationFrame(() => $$('.bar > i').forEach((i) => { if (i.style.getPropertyValue('--w')) i.style.width = i.style.getPropertyValue('--w'); }));
  bindGo();
  afterGrowthView(me.id);
  const logs = await selectAll('check_logs', (q) => q.eq('participant_id', me.id).order('created_at', { ascending: false }));
  if ($('#myLogs')) $('#myLogs').innerHTML = logs.length ? logs.map((l) => logLine(l)).join('') : '<div class="muted small">아직 체크한 기록이 없어요.</div>';
}
function logLine(l, showWho) {
  const act = { check: '완료 체크', uncheck: '체크 해제', date_change: '날짜 변경' }[l.action];
  const extra = l.action === 'date_change' ? ` (${md(l.prev_done_date)} → ${md(l.done_date)})` : l.action === 'check' && l.mission_kind === 'upload' ? ` (업로드 ${md(l.done_date)})` : '';
  return `<div class="logline"><span class="t">${dt(l.created_at)}</span><span class="grow">${showWho ? `<b>${esc(showWho)}</b> · ` : ''}WEEK ${l.week} · ${esc(l.mission_title)} — <b>${act}</b>${extra}${l.by_admin ? ' <span class="chip brown">운영자 수정</span>' : ''}${showWho && l.device && !l.by_admin ? ` <span class="tiny muted">기기 ${esc(l.device.slice(0, 4))}</span>` : ''}</span></div>`;
}

/* =====================================================================
 * 관리자
 * ===================================================================== */
async function loadAdmin() {
  const c = S.cohort;
  const pids = S.data.participants.map((p) => p.id);
  const [pa, notes, secret] = await Promise.all([
    pids.length ? selectAll('participant_admin', (q) => q.in('participant_id', pids)) : [],
    pids.length ? selectAll('admin_notes', (q) => q.in('participant_id', pids).order('created_at', { ascending: false })) : [],
    sb.from('cohort_secrets').select('*').eq('cohort_id', c.id).maybeSingle().then((r) => r.data),
  ]);
  S.admin = { pa: Object.fromEntries(pa.map((x) => [x.participant_id, x])), notes, secret, cohortId: c.id };
}
async function reloadAll() { S.data = null; S.admin = null; await loadCohorts(); await loadCohortData(); }
function pname(p) { return p.nickname; }
function roomLink() { return S.admin && S.admin.secret ? `${SITE_URL}#/?k=${S.admin.secret.room_key}` : ''; }
function roomMsg() {
  return `[${S.cohort.name}] 미션 현황판 💗\n${roomLink()}\n\n1) 링크를 열고 내 닉네임을 골라 주세요 (처음 한 번만)\n2) 인스타 업로드 → 단톡방 링크 인증 → 현황판에서 체크!\n※ 다른 분 이름으로 체크하지 않게 조심해 주세요.`;
}
const ADMIN_TABS = [['stats', '현황·통계'], ['people', '참가자'], ['insta', '인스타 지표'], ['letters', '레터·미션'], ['notices', '공지'], ['awards', '완주·시상'], ['logs', '체크 기록'], ['settings', '기수 설정']];

async function renderAdmin(tab) {
  if (!S.data) await loadCohortData();
  if (!S.admin || S.admin.cohortId !== S.cohort.id) await loadAdmin();
  const c = S.cohort;
  $('#app').innerHTML = `
    <div class="row between" style="margin:4px 0 6px"><h1 class="h-cute" style="font-size:22px">🛠️ 관리자</h1>
      <span class="row"><span class="chip ${c.status === 'active' ? 'ok' : 'gray'}">${{ active: '운영 중', readonly: '읽기 전용', draft: '준비(비공개)' }[c.status]}</span>
      ${S.cohorts.length > 1 ? `<select id="cohortSel" style="width:auto;min-height:36px;padding:4px 10px;font-size:14px">${S.cohorts.map((x) => `<option value="${x.id}" ${x.id === c.id ? 'selected' : ''}>${esc(x.name)}${x.is_current ? ' (현재)' : ''}</option>`).join('')}</select>` : `<span class="small muted">${esc(c.name)}</span>`}</span></div>
    <nav class="admintabs">${ADMIN_TABS.map(([k, l]) => `<a href="#/admin/${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</nav>
    <div id="adminBody"></div>`;
  if ($('#cohortSel')) $('#cohortSel').onchange = async (e) => { LS.set('remate-admin-cohort', e.target.value); S.cohort = S.cohorts.find((x) => x.id === e.target.value); S.data = null; S.admin = null; S.viewWeek = null; render(); };
  const body = $('#adminBody');
  const fn = { stats: adminStats, people: adminPeople, insta: adminInsta, letters: adminLetters, notices: adminNotices, awards: adminAwards, logs: adminLogs, settings: adminSettings }[tab] || adminStats;
  await fn(body);
}

/* ---- 현황·통계 ---- */
function adminStats(body) {
  const c = S.cohort;
  const ps = approvedParticipants();
  const cw = currentWeek(c);
  const w = clampWeek(c, cw || 1);
  const r = rule(c);
  const prog = Object.fromEntries(ps.map((p) => [p.id, progressOf(p.id)]));
  const wkUp = visibleMissions('upload', w);
  const wkLt = visibleMissions('letter', w);
  const achieved = ps.filter((p) => prog[p.id].weeks[w - 1].up >= wkUp.length && wkUp.length).length;
  const possible = ps.length * (wkUp.length + wkLt.length);
  const doneW = ps.reduce((n, p) => n + prog[p.id].weeks[w - 1].up + prog[p.id].weeks[w - 1].lt, 0);
  const totalUp = ps.reduce((n, p) => n + prog[p.id].up, 0);
  const cands = ps.filter((p) => prog[p.id].candidate);
  const confirmed = ps.filter((p) => p.completed_confirmed_at);
  const ended = cw === 0 ? 0 : Math.min(cw - 1, c.weeks); // 끝난 주차 수
  const missed = ps.map((p) => ({ p, weeks: prog[p.id].weeks.slice(0, ended).filter((x) => x.up < x.upTotal).map((x) => x.w) })).filter((x) => x.weeks.length);
  const letters = publicLetters();
  const lms = visibleMissions('letter');

  body.innerHTML = `
  <div class="kpis">
    <div class="kpi"><div class="k">참가자</div><div class="v">${ps.length}<small>명</small></div></div>
    <div class="kpi"><div class="k">WEEK ${w} 업로드 달성</div><div class="v">${achieved}<small>/${ps.length}명</small></div></div>
    <div class="kpi"><div class="k">WEEK ${w} 전체 미션 달성률</div><div class="v">${pct(doneW, possible)}<small>%</small></div></div>
    <div class="kpi"><div class="k">${c.weeks}주 누적 업로드</div><div class="v">${totalUp}<small>개</small></div></div>
    <div class="kpi"><div class="k">완주 후보</div><div class="v">${cands.length}<small>명</small></div></div>
    <div class="kpi"><div class="k">완주 확정</div><div class="v">${confirmed.length}<small>명</small></div></div>
    <div class="kpi"><div class="k">발행 레터 / 미션</div><div class="v">${letters.length}<small>통 · ${lms.length}개</small></div></div>
    <div class="kpi"><div class="k">한 주 이상 놓친 사람</div><div class="v">${missed.length}<small>명</small></div></div>
  </div>
  <p class="tiny muted" style="margin:8px 2px 0">모든 숫자는 참가자가 직접 체크한 기록 기준이에요. 실제 업로드 여부는 단톡방 인증으로 확인해 주세요. ${cw === 0 ? '(아직 시작 전이라 1주차 기준으로 보여요)' : cw > c.weeks ? '(운영 기간이 끝났어요)' : `(오늘은 WEEK ${cw})`}</p>

  <div class="sec-title"><h2>주차별 업로드 달성</h2><span class="sub">주 ${c.uploads_per_week}개를 다 한 사람 수</span></div>
  <div class="card">${Array.from({ length: c.weeks }, (_, i) => { const n = ps.filter((p) => prog[p.id].weeks[i].up >= c.uploads_per_week).length; return `<div class="ratebar" style="margin:6px 0"><span style="min-width:56px" class="small"><b>WEEK ${i + 1}</b></span><div class="bar thin"><i style="width:${pct(n, ps.length)}%"></i></div><b class="small">${n}명</b></div>`; }).join('')}</div>

  <div class="sec-title"><h2>레터별 미션 참여율</h2><span class="sub">레터 안 미션을 모두 한 사람 기준</span></div>
  <div class="card">${letters.length ? letters.map((l) => {
    const ms = lms.filter((m) => m.letter_id === l.id);
    const all = ps.filter((p) => ms.length && doneCount(p.id, ms) === ms.length).length;
    const any = ps.filter((p) => doneCount(p.id, ms) > 0).length;
    return `<div style="margin:10px 0"><div class="row between small"><span><b>${l.number ? 'L' + String(l.number).padStart(2, '0') + ' ' : ''}${esc(l.title)}</b> <span class="muted">W${l.week} · 미션 ${ms.length}개</span></span><span class="muted">1개 이상 ${any}명</span></div>
      <div class="ratebar"><div class="bar thin brown"><i style="width:${pct(all, ps.length)}%"></i></div><b class="small">${pct(all, ps.length)}%</b></div></div>`; }).join('') : '<div class="muted small">아직 발행한 레터가 없어요.</div>'}</div>

  <div class="sec-title"><h2>${c.weeks}주 완주자 명단</h2><span class="sub">업로드 ${r.uploads}개${r.letters ? ` + 레터 미션 ${r.letters}개` : ''} 이상</span></div>
  <div class="card">${cands.length ? cands.map((p) => `<span class="chip ${p.completed_confirmed_at ? 'ok' : ''}" style="margin:3px">${esc(pname(p))} ${p.completed_confirmed_at ? '확정' : '후보'}</span>`).join('') : '<div class="muted small">아직 없어요.</div>'}
    <p class="tiny muted" style="margin:8px 0 0">완주 확정·피드백권·시상은 <a href="#/admin/awards">완주·시상</a> 탭에서 관리해요.</p></div>

  <div class="sec-title"><h2>업로드를 놓친 주가 있는 참가자</h2><span class="sub">끝난 주차 기준</span></div>
  <div class="card">${ended === 0 ? '<div class="muted small">아직 끝난 주차가 없어요.</div>' : missed.length ? missed.map((x) => `<div class="logline"><b class="grow">${esc(pname(x.p))}</b><span class="small muted">놓친 주: ${x.weeks.map((w2) => 'W' + w2).join(', ')}</span></div>`).join('') : '<div class="muted small">모두 잘 하고 있어요 💗</div>'}</div>

  <div class="sec-title"><h2>내려받기</h2><span class="sub">엑셀에서 바로 열려요(CSV)</span></div>
  <div class="row"><button class="btn" id="csv1">참가 현황 CSV</button><button class="btn ghost" id="csv2">체크 기록 CSV</button></div>`;
  $('#csv1').onclick = exportStatusCsv;
  $('#csv2').onclick = exportLogsCsv;
}
function csvDownload(name, rows) {
  const s = rows.map((r) => r.map((v) => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + s], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function exportStatusCsv() {
  const c = S.cohort; const r = rule(c);
  const ups = visibleMissions('upload'); const lms = visibleMissions('letter');
  const head = ['닉네임', '관리용 이름', '상태'];
  for (let w = 1; w <= c.weeks; w++) head.push(`${w}주차 업로드`);
  head.push('업로드 합계', `완주 기준(${r.uploads})`, '레터 미션 완료', '레터 미션 전체', '레터 수행률(%)', '완주 후보', '완주 확정', '피드백권', '시상');
  ups.forEach((m) => head.push(`W${m.week}-${m.slot} 업로드 날짜`));
  lms.forEach((m) => head.push(`[레터] ${m.title}`));
  const rows = [head];
  const st = { approved: '참여 중', inactive: '비활성' };
  const fb = { none: '미제공', given: '제공 완료', used: '사용 완료' };
  const aw = { mvp: 'MVP', growth: '성장상' };
  for (const p of S.data.participants) {
    const g = progressOf(p.id); const a = S.admin.pa[p.id] || {};
    const row = [p.nickname, a.label || '', st[p.status]];
    g.weeks.forEach((x) => row.push(`${x.up}/${x.upTotal}`));
    row.push(g.up, g.up >= r.uploads ? '달성' : '', g.lt, g.ltTotal, pct(g.lt, g.ltTotal), g.candidate ? 'Y' : '', p.completed_confirmed_at ? 'Y' : '', fb[a.feedback_status || 'none'], aw[a.award] || '');
    ups.forEach((m) => { const k = S.data.check[p.id] && S.data.check[p.id][m.id]; row.push(k && k.done ? k.done_date : ''); });
    lms.forEach((m) => row.push(isDone(p.id, m.id) ? 'O' : ''));
    rows.push(row);
  }
  csvDownload(`${c.slug}_참가현황_${kstToday()}.csv`, rows);
}
async function exportLogsCsv() {
  const pids = S.data.participants.map((p) => p.id);
  const logs = pids.length ? await selectAll('check_logs', (q) => q.in('participant_id', pids).order('created_at')) : [];
  const nm = Object.fromEntries(S.data.participants.map((p) => [p.id, pname(p)]));
  const act = { check: '완료 체크', uncheck: '체크 해제', date_change: '날짜 변경' };
  const rows = [['시각(KST)', '닉네임', '주차', '종류', '미션', '동작', '날짜', '이전 날짜', '운영자 수정', '기기']];
  for (const l of logs) rows.push([new Date(l.created_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }), nm[l.participant_id], l.week, l.mission_kind === 'upload' ? '업로드' : '레터', l.mission_title, act[l.action], l.done_date, l.prev_done_date, l.by_admin ? 'Y' : '', l.device || '']);
  csvDownload(`${S.cohort.slug}_체크기록_${kstToday()}.csv`, rows);
}

/* ---- 참가자 관리 ---- */
function adminPeople(body) {
  const c = S.cohort;
  const ps = [...S.data.participants].sort((a, b) => (a.status === b.status ? 0 : a.status === 'approved' ? -1 : 1) || a.nickname.localeCompare(b.nickname, 'ko'));
  const sec = S.admin.secret || {};
  const r = rule(c);
  body.innerHTML = `
  <div class="card pink">
    <div class="row between"><h2 style="font-size:17px">🔗 참여 링크</h2><span class="chip ${sec.self_join ? 'ok' : 'gray'}">${sec.self_join ? '직접 추가 가능' : '직접 추가 꺼짐'}</span></div>
    <p class="small muted" style="margin:4px 0 8px">단톡방 공지에 이 링크 하나만 올리면 돼요. 링크를 연 사람은 닉네임을 골라(없으면 직접 추가해) 바로 체크할 수 있어요. 링크가 없는 사람은 소개 화면만 봐요.</p>
    <input type="text" readonly value="${esc(roomLink())}" onclick="this.select()">
    <div class="row" style="margin-top:10px">
      <button class="btn sm" id="cpRoom">공지 메시지 복사</button>
      <button class="btn ghost sm" id="joinToggle">${sec.self_join ? '직접 추가 끄기' : '직접 추가 켜기'}</button>
      <button class="btn ghost sm" id="roomRegen">링크 새로 만들기</button></div>
    <p class="tiny muted" style="margin:8px 0 0">직접 추가를 끄면 아래에서 등록한 닉네임만 고를 수 있어요. 링크가 단톡방 밖으로 퍼졌다면 “새로 만들기” — 예전 링크는 바로 막혀요.</p>
  </div>

  <div class="card">
    <h2 style="font-size:17px">참가자 미리 등록</h2>
    <p class="small muted" style="margin:4px 0 0">닉네임을 미리 넣어 두면 참가자는 고르기만 하면 돼요. 관리용 이름은 나만 보여요.</p>
    <form id="addForm" class="row" style="margin-top:10px;align-items:flex-end">
      <label class="f grow" style="margin:0"><span>닉네임 (모두에게 보여요)</span><input type="text" id="aNick" maxlength="15" required></label>
      <label class="f grow" style="margin:0"><span>관리용 이름 (선택)</span><input type="text" id="aLabel" maxlength="60" placeholder="예: 김OO / @insta_id"></label>
      <button class="btn" type="submit">등록</button>
    </form>
    <div class="err" id="addErr"></div>
    <details style="margin-top:6px"><summary class="small" style="cursor:pointer;color:var(--brown)">여러 명 한꺼번에 등록</summary>
      <textarea id="bulkIn" placeholder="한 줄에 한 명씩 닉네임 (관리용 이름을 같이 쓰려면  닉네임 | 관리용 이름)"></textarea>
      <button class="btn soft sm" id="bulkBtn" style="margin-top:8px">한꺼번에 등록</button></details>
  </div>

  <div class="sec-title"><h2>참가자 ${ps.filter((p) => p.status === 'approved').length}명</h2><span class="sub">비활성 ${ps.filter((p) => p.status === 'inactive').length}</span></div>
  <div class="plist">${ps.map((p) => {
    const a = S.admin.pa[p.id] || {}; const g = progressOf(p.id); const gr = growthOf(p.id, { history: [] });
    return `<div class="pcard ${p.status === 'inactive' ? 'inactive' : ''}" data-id="${p.id}">
      <div class="row between"><span class="name">${esc(p.nickname)}</span>
        <span class="row">${p.joined_by === 'self' ? '<span class="chip brown">직접 추가</span>' : ''}<span class="chip ${p.status === 'approved' ? 'ok' : 'gray'}">${p.status === 'approved' ? '참여 중' : '비활성'}</span></span></div>
      <div class="meta">${a.ig_handle ? `<a href="https://www.instagram.com/${esc(a.ig_handle)}/" target="_blank" rel="noopener">@${esc(a.ig_handle)}</a> · ` : '<span class="needlink">인스타 아이디 없음</span> · '}${a.label ? esc(a.label) + ' · ' : ''}등록 ${dt(p.created_at)}</div>
      <div class="meta">업로드 ${g.up}/${r.uploads} · 레터 ${g.lt}/${g.ltTotal}</div>
      <div class="meta">${gr.level.icon} ${esc(gr.level.name)} · 배지 ${MILESTONES.filter((m) => m.badge && gr.earned.has(m.code)).map((m) => `<span title="${esc(m.badge.name)}">${m.badge.icon}</span>`).join('') || '아직 없음'}</div>
      <div class="acts">
        <button class="btn soft sm" data-a="detail">체크 현황·대신 수정</button>
        <button class="btn ghost sm" data-a="edit">수정</button>
      </div></div>`; }).join('') || '<div class="empty">아직 참가자가 없어요.</div>'}</div>`;

  const addOne = async (nickname, label) => {
    const { data, error } = await sb.from('participants').insert({ cohort_id: c.id, nickname: nickname.trim(), joined_by: 'admin' }).select('id').single();
    if (error) throw error;
    if (label) await updPA(data.id, { label: label.trim() });
  };
  $('#addForm').onsubmit = async (e) => {
    e.preventDefault();
    try { await addOne($('#aNick').value, $('#aLabel').value); await reloadAll(); await loadAdmin(); adminPeople(body); toast('등록했어요'); }
    catch (err) { $('#addErr').textContent = errMsg(err); }
  };
  $('#bulkBtn').onclick = async (e) => {
    e.preventDefault();
    const lines = $('#bulkIn').value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!lines.length) return;
    let ok = 0;
    for (const ln of lines) { const [n, ...l] = ln.split('|'); try { await addOne(n, l.join('|')); ok++; } catch (err) { toast(`${n.trim()}: ${errMsg(err)}`, { err: true }); } }
    await reloadAll(); await loadAdmin(); adminPeople(body); toast(`${ok}명 등록했어요`);
  };
  $('#cpRoom').onclick = () => copyText(roomMsg(), '공지 메시지를 복사했어요. 단톡방에 붙여 넣어 주세요');
  $('#joinToggle').onclick = async () => {
    const { error } = await sb.from('cohort_secrets').update({ self_join: !sec.self_join }).eq('cohort_id', c.id);
    if (error) return toast(errMsg(error), { err: true });
    await loadAdmin(); adminPeople(body);
  };
  $('#roomRegen').onclick = async () => {
    if (!(await confirmSheet('참여 링크를 새로 만들까요?', '예전 링크로는 더 이상 현황판이 열리지 않아요. 단톡방에 새 링크를 다시 공지해 주세요. 기록은 그대로예요.', '새로 만들기', true))) return;
    await rpc('admin_rotate_room_key', { p_cohort: c.id }); await loadAdmin(); adminPeople(body); toast('새 링크를 만들었어요');
  };
  $$('.pcard').forEach((card) => {
    const p = S.data.participants.find((x) => x.id === card.dataset.id);
    card.querySelectorAll('[data-a]').forEach((b) => (b.onclick = () => {
      if (b.dataset.a === 'detail') openPersonSheet(p.id, { adminEdit: true });
      if (b.dataset.a === 'edit') editParticipant(p, () => adminPeople(body));
    }));
  });
}
/* ---- 인스타 지표(관리자만): 프로필 캡처 + 게시물별 공개 숫자(매일 이 맥에서 수집) ---- */
function fmtN(n) { return n == null ? '–' : Number(n).toLocaleString('ko-KR'); }
function fmtD(a, b) { if (a == null || b == null || a === b) return ''; const d = a - b; return `<span class="dlt ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d.toLocaleString('ko-KR')}</span>`; }
async function adminInsta(body) {
  const c = S.cohort;
  body.innerHTML = '<div class="loading">불러오는 중…</div>';
  const metrics = await selectAll('post_metrics', (q) => q.select('*, posts!inner(cohort_id)').eq('posts.cohort_id', c.id).order('fetched_on', { ascending: false }));
  const byPost = {};
  for (const x of metrics) (byPost[x.post_id] ||= []).push(x);   // 최신 날짜가 앞
  const pa = S.admin.pa;
  const profRows = await selectAll('profile_metrics', (q) => q.select('*').eq('ok', true).order('fetched_on', { ascending: false }));
  const profBy = {};
  for (const x of profRows) (profBy[x.participant_id] ||= []).push(x);   // 최신 날짜가 앞
  const shots = Object.values(pa).flatMap((a) => [a.ig_profile && a.ig_profile.shot, a.ig_profile_end && a.ig_profile_end.shot]).filter(Boolean);
  let signed = {};
  if (shots.length) {
    const { data } = await sb.storage.from('admin-private').createSignedUrls(shots, 3600);
    for (const x of data || []) if (x.signedUrl) signed[x.path] = x.signedUrl;
  }
  const ps = approvedParticipants().sort((a, b) => a.nickname.localeCompare(b.nickname, 'ko'));
  const last = metrics.length ? metrics.reduce((m, x) => (x.fetched_at > m ? x.fetched_at : m), metrics[0].fetched_at) : null;
  const allPosts = S.data.posts || [];
  const noHandle = ps.filter((p) => !(pa[p.id] && pa[p.id].ig_handle));
  const sumOf = (pid, k) => allPosts.filter((x) => x.participant_id === pid).reduce((n, x) => n + ((byPost[x.id] && byPost[x.id][0] && byPost[x.id][0][k]) || 0), 0);
  const growOf = (pid, k) => { const st = (pa[pid] || {}).ig_profile || {}; const now = (profBy[pid] || [])[0]; return now && st[k] != null && now[k] != null ? now[k] - st[k] : null; };
  const sortKey = S.instaSort || 'name';
  if (sortKey === 'fgrow') ps.sort((a, b) => (growOf(b.id, 'followers') ?? -1e9) - (growOf(a.id, 'followers') ?? -1e9));
  else if (sortKey !== 'name') ps.sort((a, b) => sumOf(b.id, sortKey) - sumOf(a.id, sortKey));
  body.innerHTML = `
  <div class="card pink">
    <div class="row between"><h2 style="font-size:17px">📈 인스타 지표 <span class="chip gray">관리자만 보여요</span></h2>
      <select id="instaSort" style="width:auto;min-height:36px;padding:4px 10px;font-size:14px">
        <option value="name" ${sortKey === 'name' ? 'selected' : ''}>가나다순</option><option value="fgrow" ${sortKey === 'fgrow' ? 'selected' : ''}>팔로워 증가</option><option value="views" ${sortKey === 'views' ? 'selected' : ''}>조회수 합</option>
        <option value="likes" ${sortKey === 'likes' ? 'selected' : ''}>좋아요 합</option><option value="comments" ${sortKey === 'comments' ? 'selected' : ''}>댓글 합</option></select></div>
    <p class="small muted" style="margin:6px 0 0">마지막 수집: <b>${last ? dt(last) : '아직 없음'}</b> · 게시물 링크 ${allPosts.length}개${noHandle.length ? ` · 인스타 아이디 없는 참가자 ${noHandle.length}명` : ''}</p>
    <p class="tiny muted" style="margin:6px 0 0">운영자 맥에서 하루 1번 공개된 숫자만 모아요(맥이 켜져 있을 때). 프로필 캡처는 시작 때 1번 찍고 그대로 두며, 챌린지가 끝난 다음 날 '끝' 캡처를 따로 1번 찍어요. 팔로워·게시물 수는 매일 기록해 시작과 비교해요. 릴스는 조회수·좋아요·댓글, 사진은 좋아요·댓글. 저장·공유 수는 인스타 정책상 계정 주인만 볼 수 있어 모으지 않아요. 비공개 계정·숨긴 좋아요는 '–'로 보여요.</p>
  </div>
  <div class="iglist">${ps.map((p) => {
    const a = pa[p.id] || {};
    const pr = a.ig_profile || {};
    const posts = allPosts.filter((x) => x.participant_id === p.id).sort((x, y) => x.posted_on.localeCompare(y.posted_on));
    const img = pr.shot && signed[pr.shot];
    const pe = a.ig_profile_end || {}; const imgEnd = pe.shot && signed[pe.shot];
    const hist = profBy[p.id] || []; const now = hist[0]; const prev = hist[1];
    const growLine = (k, label) => {
      if (pr[k] == null && !now) return '';
      const d = now && pr[k] != null && now[k] != null ? now[k] - pr[k] : null;
      return `<tr><th>${label}</th><td>${fmtN(pr[k])}</td><td>${now ? fmtN(now[k]) : '–'}${prev ? fmtD(now[k], prev[k]) : ''}</td><td class="${d > 0 ? 'gup' : d < 0 ? 'gdown' : ''}">${d == null ? '–' : (d > 0 ? '+' : '') + d.toLocaleString('ko-KR')}</td></tr>`;
    };
    return `<div class="igcard">
      <div class="ighead">
        <div class="igshots">
          ${img ? `<a href="${esc(img)}" target="_blank" rel="noopener" class="igshot"><img src="${esc(img)}" alt="${esc(p.nickname)} 시작 프로필 캡처" loading="lazy"><span>시작 ${pr.captured_at ? md(pr.captured_at.slice(0, 10)) : ''}</span></a>` : '<div class="igshot empty">캡처 없음</div>'}
          ${imgEnd ? `<a href="${esc(imgEnd)}" target="_blank" rel="noopener" class="igshot"><img src="${esc(imgEnd)}" alt="${esc(p.nickname)} 끝 프로필 캡처" loading="lazy"><span>끝 ${md(pe.captured_at.slice(0, 10))}</span></a>` : ''}
        </div>
        <div class="grow"><b>${esc(p.nickname)}</b>
          <div class="small">${a.ig_handle ? `<a href="https://www.instagram.com/${esc(a.ig_handle)}/" target="_blank" rel="noopener">@${esc(a.ig_handle)}</a>` : '<span class="needlink">인스타 아이디 없음 — 참가자 탭에서 수정</span>'}</div>
          ${pr.followers != null || now ? `<table class="igg"><thead><tr><th></th><th>시작</th><th>지금${now ? ` <small>${md(now.fetched_on)}</small>` : ''}</th><th>성장</th></tr></thead><tbody>${growLine('followers', '팔로워')}${growLine('posts', '게시물')}</tbody></table>` : (pr.ok === false ? '<div class="tiny needlink">프로필을 못 찾았어요(아이디 확인)</div>' : '')}
          <div class="tiny muted">합계 · 조회 ${fmtN(sumOf(p.id, 'views'))} · 좋아요 ${fmtN(sumOf(p.id, 'likes'))} · 댓글 ${fmtN(sumOf(p.id, 'comments'))}</div></div>
      </div>
      ${posts.length ? `<div class="tablewrap"><table class="igt"><thead><tr><th>올린 날</th><th>구분</th><th>조회</th><th>좋아요</th><th>댓글</th></tr></thead><tbody>${posts.map((x) => {
        const ms = byPost[x.id] || []; const m0 = ms[0] || {}; const m1 = ms[1] || {};
        return `<tr><td><a href="${esc(x.url)}" target="_blank" rel="noopener">${md(x.posted_on)} ↗</a></td><td>${x.mission_id ? `W${x.week}` : `W${x.week} 추가`}</td>
          <td>${fmtN(m0.views)}${fmtD(m0.views, m1.views)}</td><td>${fmtN(m0.likes)}${fmtD(m0.likes, m1.likes)}</td><td>${fmtN(m0.comments)}${fmtD(m0.comments, m1.comments)}</td></tr>`; }).join('')}</tbody></table></div>`
        : '<div class="tiny muted" style="margin-top:8px">아직 링크를 올린 게시물이 없어요.</div>'}
    </div>`; }).join('')}</div>
  <p class="tiny muted" style="margin-top:12px">'성장'은 시작 캡처 때와 비교한 차이, 숫자 아래 작은 숫자는 하루 전 수집과의 차이예요. 이 숫자는 참가자 화면 어디에도 나오지 않아요.</p>`;
  $('#instaSort').onchange = (e) => { S.instaSort = e.target.value; adminInsta(body); };
}
async function updParticipant(id, patch) {
  const { error } = await sb.from('participants').update(patch).eq('id', id);
  if (error) { toast(errMsg(error), { err: true }); throw error; }
  Object.assign(S.data.participants.find((x) => x.id === id), patch);
}
async function updPA(id, patch) {
  const { error } = await sb.from('participant_admin').upsert({ participant_id: id, ...patch });
  if (error) { toast(errMsg(error), { err: true }); throw error; }
  if (S.admin) S.admin.pa[id] = { ...(S.admin.pa[id] || { participant_id: id }), ...patch };
}
function editParticipant(p, after) {
  const a = S.admin.pa[p.id] || {};
  const n = S.data.checks.filter((k) => k.participant_id === p.id && k.done).length;
  const sh = openSheet(`<h3>참가자 수정</h3>
    <label class="f"><span>닉네임 (다른 참가자에게 보여요)</span><input type="text" id="eNick" maxlength="15" value="${esc(p.nickname)}"></label>
    <label class="f"><span>관리용 이름 (나만 보여요)</span><input type="text" id="eLabel" maxlength="60" value="${esc(a.label || '')}"></label>
    <label class="f"><span>인스타 아이디 (나만 보여요, @ 없이)</span><input type="text" id="eIg" maxlength="200" autocapitalize="off" value="${esc(a.ig_handle || '')}" placeholder="예: wedding_liming"><small>매일 공개 지표·프로필 캡처를 모을 때 써요.</small></label>
    <label class="f"><span>상태</span><select id="eStatus">
      <option value="approved" ${p.status === 'approved' ? 'selected' : ''}>참여 중</option>
      <option value="inactive" ${p.status === 'inactive' ? 'selected' : ''}>비활성 (현황판에서 숨김, 기록은 보존)</option></select></label>
    <div class="err" id="eErr"></div>
    <div class="actions"><button class="btn danger" data-a="del">삭제</button><button class="btn" data-a="save">저장</button></div>`);
  sh.querySelector('[data-a=save]').onclick = async () => {
    try {
      const nick = $('#eNick').value.trim();
      if (!nick) return ($('#eErr').textContent = ERR.invalid_nickname);
      await updParticipant(p.id, { status: $('#eStatus').value, nickname: nick });
      const ig = $('#eIg').value.trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/\/.*$/, '');
      if (ig && !/^[A-Za-z0-9_.]{1,30}$/.test(ig)) return ($('#eErr').textContent = '인스타 아이디는 영문·숫자·_·. 만 써 주세요.');
      await updPA(p.id, { label: $('#eLabel').value.trim() || null, ig_handle: ig || null });
      closeSheet(); toast('저장했어요'); after();
    } catch (err) { $('#eErr').textContent = errMsg(err); }
  };
  sh.querySelector('[data-a=del]').onclick = async () => {
    closeSheet();
    if (!(await confirmSheet(`${p.nickname}님을 삭제할까요?`, `체크 ${n}건과 기록이 함께 지워지고 되돌릴 수 없어요. 잘못 추가된 닉네임일 때만 쓰고, 그만둔 참가자는 “비활성”을 권해요.`, '삭제', true))) return;
    const { error } = await sb.from('participants').delete().eq('id', p.id);
    if (error) return toast(errMsg(error), { err: true });
    await reloadAll(); await loadAdmin(); toast('삭제했어요'); after();
  };
}

/* ---- 레터·미션 ---- */
function adminLetters(body) {
  const c = S.cohort;
  const D = S.data;
  const letters = [...D.letters].sort((a, b) => a.week - b.week || a.sort_order - b.sort_order);
  let html = `<div class="row between"><p class="small muted" style="margin:0">레터 카드뉴스를 올릴 때마다 체크 항목이 함께 생겨요. <b>공개</b>로 두면 참가자 화면에 바로 나타나요.</p><button class="btn" id="newLetter">＋ 새 레터 올리기</button></div>`;
  for (let w = 1; w <= c.weeks; w++) {
    const ls = letters.filter((l) => l.week === w);
    const [ws, we] = weekRange(c, w);
    html += `<div class="weekhead">WEEK ${w} <span class="small" style="font-family:Pretendard Variable,sans-serif;color:var(--brown)">${md(ws)}~${md(we)}</span></div>`;
    if (!ls.length) { html += '<div class="empty">아직 레터가 없어요.</div>'; continue; }
    ls.forEach((l, i) => {
      const ms = D.missions.filter((m) => m.letter_id === l.id).sort((a, b) => a.sort_order - b.sort_order);
      const ps = approvedParticipants();
      html += `<div class="card lettercard" data-l="${l.id}"><div class="top"><div class="grow">
        <span class="tiny muted">${l.number ? `#${String(l.number).padStart(2, '0')} · ` : ''}${l.published_on ? mdw(l.published_on) + ' 발행' : '날짜 없음'} · 순서 ${l.sort_order}</span>
        <h3>${esc(l.title)}</h3></div><span class="chip ${l.is_public ? 'ok' : 'gray'}">${l.is_public ? '공개' : '비공개'}</span></div>
        ${l.summary ? `<p class="sum">${esc(l.summary)}</p>` : ''}
        ${letterThumbs(l) || '<p class="tiny muted">카드 이미지 없음</p>'}
        <ul class="checklist" style="margin-top:6px">${ms.map((m) => `<li class="check readonly"><span class="txt"><b>${m.is_public ? '' : '🔒 '}${esc(m.title)}</b>${m.detail ? `<small>${esc(m.detail)}</small>` : ''}</span><span class="tiny muted">${ps.filter((p) => isDone(p.id, m.id)).length}/${ps.length}명</span></li>`).join('') || '<li class="small muted">미션 없음</li>'}</ul>
        <div class="acts row" style="margin-top:8px">
          <button class="btn soft sm" data-a="edit">수정</button>
          <button class="btn ghost sm" data-a="toggle">${l.is_public ? '비공개로' : '공개하기'}</button>
          <button class="btn ghost sm" data-a="up" ${i === 0 ? 'disabled' : ''}>▲</button>
          <button class="btn ghost sm" data-a="down" ${i === ls.length - 1 ? 'disabled' : ''}>▼</button>
          <button class="btn danger sm" data-a="del">삭제</button></div></div>`;
    });
  }
  body.innerHTML = html;
  bindViewers(body, null);
  $('#newLetter').onclick = () => letterForm(null, () => adminLetters(body));
  $$('[data-l]', body).forEach((card) => {
    const l = D.letters.find((x) => x.id === card.dataset.l);
    card.querySelectorAll('[data-a]').forEach((b) => (b.onclick = async () => {
      const a = b.dataset.a;
      if (a === 'edit') return letterForm(l, () => adminLetters(body));
      if (a === 'toggle') { await sbUpd('letters', l.id, { is_public: !l.is_public }); }
      if (a === 'up' || a === 'down') {
        const ls = letters.filter((x) => x.week === l.week);
        const i = ls.indexOf(l); const j = a === 'up' ? i - 1 : i + 1;
        const order = ls.map((x) => x.id); [order[i], order[j]] = [order[j], order[i]];
        await Promise.all(order.map((id, k) => sbUpd('letters', id, { sort_order: (k + 1) * 10 })));
      }
      if (a === 'del') {
        const ms = D.missions.filter((m) => m.letter_id === l.id);
        const n = D.checks.filter((k) => ms.some((m) => m.id === k.mission_id) && k.done).length;
        if (!(await confirmSheet('레터를 삭제할까요?', `미션 ${ms.length}개와 참가자 체크 ${n}건이 함께 지워져요. 숨기기만 하려면 “비공개로”를 쓰세요.`, '삭제', true))) return;
        const { error } = await sb.from('letters').delete().eq('id', l.id); if (error) return toast(errMsg(error), { err: true });
        if ((l.images || []).length) await sb.storage.from('letters').remove(l.images.map((x) => x.path));
      }
      await reloadAll(); adminLetters(body);
    }));
  });
}
async function sbUpd(table, id, patch) {
  const { error } = await sb.from(table).update(patch).eq('id', id);
  if (error) { toast(errMsg(error), { err: true }); throw error; }
}
function weekOfDate(c, d) { const w = currentWeek(c, d); return clampWeek(c, w || 1); }
const DEFAULT_LETTER_MISSION = '레터 속 미션 실천하기';
/* 카드 이미지를 1080px JPEG로 줄인다(휴대폰에서 빨리 열리게) */
async function toJpeg(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1080 / bmp.width);
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(bmp, 0, 0, w, h);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.88));
  return { blob, w, h };
}
function pickImageFiles(list) {
  return [...list].filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type) && !/미리보기|preview/i.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
}
/* 레터 편집기 폴더 이름: LETTER08_제목_2026-11-29 */
function parseLetterFolder(name) {
  const m = /^LETTER\s*0*(\d+)[_\s-]+(.+?)(?:[_\s-]+(\d{4}-\d{2}-\d{2}))?$/i.exec(name || '');
  return m ? { number: Number(m[1]), title: m[2].replace(/_/g, ' ').trim(), date: m[3] || null } : null;
}
function letterForm(l, after) {
  const c = S.cohort;
  const D = S.data;
  const today = kstToday();
  const existing = l ? D.missions.filter((m) => m.letter_id === l.id).sort((a, b) => a.sort_order - b.sort_order) : [];
  const nextNum = (Math.max(0, ...D.letters.map((x) => x.number || 0)) + 1);
  let rows = existing.map((m) => ({ id: m.id, title: m.title, detail: m.detail || '', is_public: m.is_public }));
  if (!rows.length) rows = [{ title: '', detail: '', is_public: true }];
  const removed = [];
  let imgs = l ? (l.images || []).map((x) => ({ ...x, url: imgUrl(x.path) })) : [];
  const removedImgs = [];
  const pubDate = l ? l.published_on || '' : today;
  const sh = openSheet(`<h3>${l ? '레터 수정' : '새 레터 올리기'}</h3>
    <div class="mrow" style="margin-top:6px">
      <div class="row between"><b>카드뉴스 이미지</b><span class="small muted" id="imgCount"></span></div>
      <p class="tiny muted" style="margin:4px 0 8px">레터 편집기에서 내보낸 폴더(LETTER08_제목_날짜)를 통째로 고르면 번호·제목·날짜가 자동으로 채워져요. 휴대폰에서는 사진첩에서 카드를 여러 장 골라도 돼요.</p>
      <div class="row">
        <label class="btn soft sm" style="cursor:pointer">📁 폴더 고르기<input type="file" id="lFolder" webkitdirectory multiple hidden></label>
        <label class="btn soft sm" style="cursor:pointer">🖼️ 이미지 고르기<input type="file" id="lFiles" accept="image/png,image/jpeg,image/webp" multiple hidden></label>
      </div>
      <div class="imgedit" id="imgEdit"></div>
    </div>
    <div class="row"><label class="f" style="flex:2"><span>레터 제목</span><input type="text" id="lTitle" maxlength="120" value="${esc(l ? l.title : '')}" placeholder="예: 대본 쓰기 전에 꼭 알아야 할 2가지"></label>
      <label class="f" style="flex:1;min-width:90px"><span>레터 번호</span><input type="number" id="lNum" min="1" value="${l ? l.number || '' : nextNum}"></label></div>
    <div class="row"><label class="f grow"><span>발행 날짜</span><input type="date" id="lDate" value="${pubDate}"></label>
      <label class="f grow"><span>주차 (날짜로 자동)</span><select id="lWeek">${Array.from({ length: c.weeks }, (_, i) => `<option value="${i + 1}">WEEK ${i + 1} (${md(weekRange(c, i + 1)[0])}~)</option>`).join('')}</select></label></div>
    <label class="cbline"><input type="checkbox" id="lPub" ${!l || l.is_public ? 'checked' : ''}> 바로 공개 (참가자 화면에 지금 보이기)</label>
    <hr class="soft"><div class="row between"><b>체크할 미션</b><button class="btn soft sm" id="addM">＋ 미션 추가</button></div>
    <p class="tiny muted" style="margin:4px 0 0">비워 두면 “${DEFAULT_LETTER_MISSION}” 체크 항목이 자동으로 하나 생겨요. 카드 속 TODAY'S MISSION 문구를 적어 두면 더 알아보기 쉬워요.</p>
    <div id="mRows"></div>
    <details style="margin-top:12px"><summary class="small" style="cursor:pointer;color:var(--brown)">추가 정보 (선택)</summary>
      <label class="f"><span>짧은 설명</span><textarea id="lSum" maxlength="600" placeholder="레터 한 줄 소개">${esc(l ? l.summary || '' : '')}</textarea></label>
      <label class="f"><span>외부 링크 (노션 등)</span><input type="url" id="lUrl" value="${esc(l ? l.url || '' : '')}" placeholder="https://..."></label>
      <label class="f"><span>같은 주 안 게시 순서 (작을수록 위)</span><input type="number" id="lOrder" value="${l ? l.sort_order : (D.letters.length + 1) * 10}"></label>
    </details>
    <div class="err" id="lErr"></div>
    <div class="actions"><button class="btn ghost" data-a="x">취소</button><button class="btn" data-a="save">저장</button></div>`, { wide: true });
  $('#lWeek').value = String(l ? l.week : weekOfDate(c, pubDate || today));
  $('#lDate').onchange = (e) => { if (e.target.value) $('#lWeek').value = String(weekOfDate(c, e.target.value)); };

  const drawImgs = () => {
    $('#imgCount').textContent = imgs.length ? `${imgs.length}장` : '아직 없음';
    $('#imgEdit').innerHTML = imgs.map((x, i) => `<div class="imgcell" data-i="${i}"><img src="${esc(x.url)}" alt=""><span class="no">${i + 1}</span>
      <span class="ctl"><button type="button" data-g="left" ${i === 0 ? 'disabled' : ''}>◀</button><button type="button" data-g="del">✕</button><button type="button" data-g="right" ${i === imgs.length - 1 ? 'disabled' : ''}>▶</button></span></div>`).join('');
    $$('#imgEdit [data-g]').forEach((b) => (b.onclick = () => {
      const i = Number(b.closest('.imgcell').dataset.i);
      if (b.dataset.g === 'del') { const [x] = imgs.splice(i, 1); if (x.path) removedImgs.push(x.path); }
      else { const j = b.dataset.g === 'left' ? i - 1 : i + 1; [imgs[i], imgs[j]] = [imgs[j], imgs[i]]; }
      drawImgs();
    }));
  };
  const addFiles = (files, replace) => {
    const fs = pickImageFiles(files);
    if (!fs.length) return toast('이미지(PNG·JPG)가 없어요', { err: true });
    if (replace) { imgs.forEach((x) => x.path && removedImgs.push(x.path)); imgs = []; }
    imgs = imgs.concat(fs.map((f) => ({ file: f, url: URL.createObjectURL(f) })));
    drawImgs();
  };
  $('#lFolder').onchange = (e) => {
    const files = [...e.target.files];
    const folder = files[0] && files[0].webkitRelativePath ? files[0].webkitRelativePath.split('/')[0] : '';
    const info = parseLetterFolder(folder);
    if (info) {
      if (!$('#lTitle').value.trim() || !l) $('#lTitle').value = info.title;
      if (!l) $('#lNum').value = info.number;
      if (info.date && !l) { $('#lDate').value = info.date; $('#lWeek').value = String(weekOfDate(c, info.date)); }
    }
    addFiles(files, true);
  };
  $('#lFiles').onchange = (e) => addFiles(e.target.files, false);
  drawImgs();

  const drawRows = () => {
    $('#mRows').innerHTML = rows.map((r, i) => `<div class="mrow" data-i="${i}">
      <div class="row between"><b class="small">미션 ${i + 1}</b><span class="row">
        <button class="btn ghost sm" data-m="up" ${i === 0 ? 'disabled' : ''}>▲</button><button class="btn ghost sm" data-m="down" ${i === rows.length - 1 ? 'disabled' : ''}>▼</button>
        <button class="btn danger sm" data-m="del">삭제</button></span></div>
      <label class="f"><span>미션 제목</span><input type="text" data-f="title" maxlength="120" value="${esc(r.title)}" placeholder="${i === 0 ? DEFAULT_LETTER_MISSION : '예: 레퍼런스 콘텐츠 5개 수집하기'}"></label>
      <label class="f"><span>미션 상세 내용 (선택)</span><textarea data-f="detail" maxlength="1000" style="min-height:56px">${esc(r.detail)}</textarea></label>
      <label class="cbline"><input type="checkbox" data-f="is_public" ${r.is_public ? 'checked' : ''}> 공개</label></div>`).join('');
    $$('#mRows .mrow').forEach((el) => {
      const i = Number(el.dataset.i);
      el.querySelectorAll('[data-f]').forEach((inp) => (inp.oninput = inp.onchange = () => { rows[i][inp.dataset.f] = inp.type === 'checkbox' ? inp.checked : inp.value; }));
      el.querySelectorAll('[data-m]').forEach((b) => (b.onclick = async () => {
        const a = b.dataset.m;
        if (a === 'del') {
          if (rows[i].id) {
            const n = D.checks.filter((k) => k.mission_id === rows[i].id && k.done).length;
            if (n && !confirm(`이 미션의 체크 ${n}건도 함께 지워져요. 삭제할까요?`)) return;
            removed.push(rows[i].id);
          }
          rows.splice(i, 1);
        } else { const j = a === 'up' ? i - 1 : i + 1; [rows[i], rows[j]] = [rows[j], rows[i]]; }
        drawRows();
      }));
    });
  };
  drawRows();
  $('#addM').onclick = () => { rows.push({ title: '', detail: '', is_public: true }); drawRows(); };
  sh.querySelector('[data-a=x]').onclick = closeSheet;
  sh.querySelector('[data-a=save]').onclick = async (ev) => {
    const btn = ev.currentTarget;
    const rec = {
      cohort_id: c.id, title: $('#lTitle').value.trim(), number: $('#lNum').value ? Number($('#lNum').value) : null,
      published_on: $('#lDate').value || null, week: Number($('#lWeek').value), summary: $('#lSum').value.trim() || null,
      url: $('#lUrl').value.trim() || null, sort_order: Number($('#lOrder').value || 0), is_public: $('#lPub').checked,
    };
    if (!rec.title) return ($('#lErr').textContent = '레터 제목을 적어 주세요.');
    if (rec.url && !/^https?:\/\//i.test(rec.url)) return ($('#lErr').textContent = '링크는 https:// 로 시작해야 해요.');
    let ms = rows.filter((r) => r.title.trim());
    // 레터마다 체크 항목이 꼭 하나는 생기게
    if (!ms.length) ms = [{ ...(rows[0] || {}), title: DEFAULT_LETTER_MISSION, detail: (rows[0] && rows[0].detail) || '', is_public: true }];
    btn.disabled = true;
    const say = (t) => { btn.textContent = t; };
    try {
      let lid = l && l.id;
      const recNoPub = { ...rec, is_public: lid ? rec.is_public : false }; // 새 레터는 이미지까지 다 올린 뒤 공개
      if (lid) { const { error } = await sb.from('letters').update(recNoPub).eq('id', lid); if (error) throw error; }
      else { const { data, error } = await sb.from('letters').insert(recNoPub).select('id').single(); if (error) throw error; lid = data.id; }
      const out = [];
      for (let i = 0; i < imgs.length; i++) {
        const x = imgs[i];
        if (x.path) { out.push({ path: x.path, w: x.w, h: x.h }); continue; }
        say(`이미지 올리는 중 ${i + 1}/${imgs.length}`);
        const { blob, w, h } = await toJpeg(x.file);
        const path = `${c.slug}/${lid}/${Date.now().toString(36)}-${i + 1}.jpg`;
        const { error } = await sb.storage.from('letters').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
        if (error) throw error;
        out.push({ path, w, h });
      }
      say('저장 중…');
      { const { error } = await sb.from('letters').update({ images: out, is_public: rec.is_public }).eq('id', lid); if (error) throw error; }
      if (removedImgs.length) await sb.storage.from('letters').remove(removedImgs);
      if (removed.length) { const { error } = await sb.from('missions').delete().in('id', removed); if (error) throw error; }
      for (let i = 0; i < ms.length; i++) {
        const m = { title: ms[i].title.trim(), detail: (ms[i].detail || '').trim() || null, is_public: !!ms[i].is_public, sort_order: (i + 1) * 10 };
        if (ms[i].id) { const { error } = await sb.from('missions').update(m).eq('id', ms[i].id); if (error) throw error; }
        else { const { error } = await sb.from('missions').insert({ ...m, cohort_id: c.id, kind: 'letter', week: rec.week, letter_id: lid }); if (error) throw error; }
      }
      closeSheet(); toast(l ? '레터를 수정했어요' : rec.is_public ? '레터를 올렸어요. 참가자 화면에 체크 항목이 생겼어요 💌' : '레터를 비공개로 저장했어요');
      await reloadAll(); after();
    } catch (err) { $('#lErr').textContent = errMsg(err); btn.disabled = false; say('저장'); }
  };
}

/* ---------------- 도움말 카드 + 첫 셋팅 가이드 ---------------- */
function topicsUrl() { const u = S.cohort && S.cohort.intro && S.cohort.intro.topics_url; return u && /^https?:\/\//i.test(u) ? u : ''; }
/* 홈 맨 위 도움말 카드 3개(현황판에는 안 씀). opt.only = 'guide' 이면 초보 가이드 카드만 */
function helpCardsHtml(opt = {}) {
  const main = `<a class="helpcard main" href="#/guide">
      <span class="t"><span class="chip">첫 셋팅 가이드</span>
        <b class="h-cute">🐣 인스타가 처음이라면?</b>
        <small>계정 만드는 것부터 막막하다면 여기부터 시작해보세요.<br><strong>팔로워 0명도 괜찮아요!</strong> 계정 생성부터 첫 콘텐츠 준비까지 하나씩 알려드릴게요.</small>
        <span class="btn sm">첫 셋팅 가이드 보기 →</span></span>
      <img src="${IMG('liming_hands')}" alt="">
    </a>`;
  if (opt.only === 'guide' || !canSee()) return `<div class="helpcards">${main}</div>`;
  const tu = topicsUrl();
  const topics = tu
    ? `<a class="helpcard" href="${esc(tu)}" target="_blank" rel="noopener"><span class="ic">💡</span><span class="t"><b>뭘 올려야 할지 모르겠다면?</b><small>웨딩·신혼 콘텐츠 아이디어가 필요할 때</small><span class="go">콘텐츠 주제 모음집 ↗</span></span></a>`
    : `<button type="button" class="helpcard" id="hcTopics"><span class="ic">💡</span><span class="t"><b>뭘 올려야 할지 모르겠다면?</b><small>웨딩·신혼 콘텐츠 아이디어가 필요할 때</small><span class="go mute">콘텐츠 주제 모음집 · 곧 공유돼요</span></span></button>`;
  return `<div class="helpcards">${main}<div class="sub2">${topics}
    <a class="helpcard" href="#/letters"><span class="ic">💌</span><span class="t"><b>어떻게 만들어야 할지 모르겠다면?</b><small>기획·AI·캡컷 실전 팁이 필요할 때</small><span class="go">RE:MATE LETTER →</span></span></a></div></div>`;
}
function bindHelpCards(root = document) {
  const t = $('#hcTopics', root);
  if (t) t.onclick = () => toast('콘텐츠 주제 모음집은 단톡방에서 곧 공유해 드릴게요 💡');
}

const GUIDE_STEPS = [['g1', '계정 만들기'], ['g2', '방향 잡기'], ['g3', '프로필 세팅'], ['g4', '계정 설정'], ['g5', '탐색 피드'], ['g6', '레퍼런스 저장'], ['g7', '첫 콘텐츠'], ['gc', '체크리스트']];
const GUIDE_PRACTICE = ['관심 있는 주제 검색하기', '정말 마음에 드는 게시물에 좋아요 누르기', '공감되는 콘텐츠에 댓글 남기기', '참고하고 싶은 릴스 저장하기', '친구에게 보여주고 싶은 콘텐츠 공유하기', '벤치마킹하고 싶은 계정 팔로우하기'];
const GUIDE_CHECKS = ['인스타그램 계정 만들기', '닉네임과 인스타 아이디 정하기', '메인 콘텐츠 주제 생각해보기', '내가 말하고 싶은 타깃 한 명 생각해보기', '프로필 사진 세팅하기', '프로필 소개글 작성하기', '공개 계정 및 크리에이터 계정 설정하기', '참고하고 싶은 계정 3~5개 찾아보기', '레퍼런스 콘텐츠 5개 이상 저장해보기', '사진첩에 ‘인스타 소스’ 폴더 만들기', '단톡방 닉네임을 ‘닉네임@인스타아이디’ 형식으로 변경하기', '리메이트 현황판에 동일한 닉네임으로 등록하기'];
/* 가이드 체크는 이 기기에만 저장(운영 데이터와 무관) */
function guideKey() { return 'remate-guide-' + (S.cohort ? S.cohort.slug : 'x'); }
function guideDone() { try { return new Set(JSON.parse(LS.get(guideKey()) || '[]')); } catch { return new Set(); } }
function guideCheckList(prefix, items) {
  const done = guideDone();
  return `<ul class="checklist gchecks">${items.map((t, i) => { const id = prefix + i; return `<li class="check ${done.has(id) ? 'done' : ''}" data-g="${id}" role="button" tabindex="0" aria-pressed="${done.has(id)}"><span class="box">${CHECK_SVG}</span><span class="txt"><b>${t}</b></span></li>`; }).join('')}</ul>`;
}

function renderGuide() {
  const c = S.cohort;
  const sd = c ? md(c.start_date) : '12/7';
  const back = canSee() ? (myParticipant() ? '#/home' : '#/who') : '#/';
  const ex = (t) => `<span class="ex">${t}</span>`;
  const tags = (arr) => `<div class="gtags">${arr.map((t) => `<span>${t}</span>`).join('')}</div>`;
  const step = (id, n, title, body) => `<section class="gstep" id="${id}"><span class="no">STEP ${n}</span><h2>${title}</h2>${body}</section>`;

  $('#app').innerHTML = `<div class="guide">
  <a class="linkbtn gback" href="${back}">‹ ${canSee() ? '현황판으로' : '처음으로'}</a>
  <section class="hero ghero">
    <span class="eyebrow">첫 셋팅 가이드</span>
    <h1>🌱 인스타가 처음이라면?</h1>
    <img src="${IMG('liming_hands')}" alt="리밍 캐릭터">
  </section>
  <div class="gintro">
    <p>인스타그램 계정을 어떻게 만들어야 할지,<br>뭘 올려야 할지 막막하신가요?</p>
    <p>괜찮아요! <strong>팔로워 0명부터 시작하셔도 됩니다.</strong></p>
    <p>리메이트를 시작하기 전, 아래 내용을 하나씩 따라 하면서<br>내 계정을 가볍게 준비해봐요 🤍</p>
    <p>처음부터 완벽하게 세팅할 필요는 없어요.<br>직접 운영하다 보면 내가 어떤 콘텐츠를 좋아하고, 어떤 방식이 잘 맞는지 조금씩 보이기 시작하거든요 :)</p>
    <div class="notecard">📅 <b>${sd} 챌린지 START 전까지 STEP 01~07을 가볍게 준비해보세요!</b></div>
  </div>

  <nav class="gnav" aria-label="가이드 목차">${GUIDE_STEPS.map(([id, t], i) => `<button type="button" data-jump="${id}">${id === 'gc' ? '✅' : String(i + 1).padStart(2, '0')} ${t}</button>`).join('')}</nav>

  ${step('g1', '01', '인스타 계정 만들기', `
    <p>기존에 사용하던 개인 계정보다는<br><strong>콘텐츠 운영을 위한 새로운 부계정</strong>을 만드는 것을 추천드려요!</p>
    <p>이미 웨딩이나 신혼 계정을 운영하고 계신 분들은<br>기존 계정을 그대로 사용하셔도 됩니다.</p>
    <p>새로운 계정을 만들면</p>
    <ul class="gdots"><li>개인적인 일상과 콘텐츠를 구분하기 좋고</li><li>지인들의 시선을 덜 의식할 수 있고</li><li>내가 관심 있는 주제의 콘텐츠를 모아보기에도 편해요.</li></ul>

    <div class="card pink gtip">
      <h3>💡 인스타 이름 짓는 TIP</h3>
      <p>어려운 영어 이름보다는 <strong>한글로 부르기 쉬운 2~3글자 닉네임</strong>을 추천드려요.<br>앞으로 댓글이나 DM에서 다른 사람들이 나를 부르게 될 이름이기도 하니까요!</p>
    </div>

    <h3>① 부르기 쉬운 이름으로 만들기</h3>
    ${tags(['리밍', '하니', '모모', '소이', '말랑', '보리', '나나'])}
    <p>누군가 댓글에서</p>
    <p class="gquote">“리밍님 이거 어디예요?”</p>
    <p>라고 불렀을 때 자연스러운 이름이면 좋아요.</p>

    <h3>② 발음이 통통 튀는 이름으로 만들기</h3>
    ${tags(['꾸니', '꿀떡', '뽀니', '쫑이', '뚜비', '꼬미', '또리', '콩떡', '뽀짝'])}
    <p>ㄲ, ㄸ, ㅃ, ㅉ처럼 된소리가 들어간 이름은<br>소리가 또렷해서 짧아도 기억에 남기 쉬운 편이에요.</p>
    <p>꼭 센 발음이어야 하는 것은 아니고, <strong>한 번 들었을 때 기억하기 쉽고, 실제로 부르기 편한가?</strong>를 기준으로 생각해보면 됩니다.</p>

    <h3>③ 나만의 이야기를 담아 만들기</h3>
    <ul class="gdots"><li>커플의 이름이나 성씨 조합하기</li><li>평소 불리는 애칭 활용하기</li><li>좋아하는 음식이나 사물에서 가져오기</li><li>우리 부부만의 에피소드에서 이름 만들기</li><li>내 성격이나 특징에서 가져오기</li></ul>
    <p>나중에 누군가</p>
    <p class="gquote">“닉네임은 왜 그렇게 지었어요?”</p>
    <p>라고 물었을 때 들려줄 이야기가 있다면 더 좋아요.</p>

    <h3>④ 오래 써도 어색하지 않은 이름 만들기</h3>
    <p>웨딩 계정으로 시작하더라도 결혼 이후에는</p>
    <p class="gflow">웨딩 → 신혼 → 리빙 → 여행 → 재테크 → 일상</p>
    <p>등으로 콘텐츠가 확장될 수 있어요.</p>
    <p>닉네임 자체를 너무 ${ex('예신')}에 한정하기보다는<br><strong>닉네임은 자유롭게 정하고, 계정 주제는 프로필 이름에 붙이는 방식</strong>을 추천해요.</p>
    <div class="gex">${ex('리밍 | 웨딩 · 신혼')}${ex('꾸니 | 신혼집 꾸미기')}${ex('콩떡부부 | 결혼준비 · 신혼일상')}</div>

    <h3>📌 사용자 이름과 프로필 이름은 달라요</h3>
    <div class="idcmp">
      <div class="idbox"><small>사용자 이름 (ID)</small><b>@wedding_liming</b><span>짧고 기억하기 쉽게</span></div>
      <div class="idbox"><small>프로필 이름</small><b>리밍 | 웨딩 · 신혼</b><span>한글로 읽기 쉽게</span></div>
    </div>
    <p class="small muted">아이디는 되도록 짧고 기억하기 쉽게, 프로필 이름은 한글로 읽기 쉽게 만들어주세요!</p>`)}

  ${step('g2', '02', '내 계정의 방향 정하기', `
    <p>계정을 만들었다면 이제 <strong>“나는 여기서 어떤 이야기를 할까?”</strong>를 생각해볼 차례예요.</p>
    <p>처음부터 전문적인 지식이 있어야 하는 건 아니에요.<br>내가 지금 직접 경험하고 있는 <strong>결혼준비와 신혼생활 자체가 이미 좋은 콘텐츠 소재</strong>가 될 수 있습니다.</p>

    <h3>① 나는 어떤 이야기를 하고 싶나요?</h3>
    <div class="gcats">
      <div><b>💍 웨딩</b><small>결혼준비 과정 / 웨딩홀 / 스드메 / 결혼 비용</small></div>
      <div><b>🏠 신혼</b><small>신혼집 / 인테리어 / 혼수 / 살림템</small></div>
      <div><b>💸 재테크</b><small>결혼 예산 / 신혼부부 가계부 / 절약</small></div>
      <div><b>🍳 일상</b><small>신혼 밥상 / 부부 일상 / 데이트</small></div>
    </div>
    <p>처음에는 욕심내서 이것저것 다 넣기보다 <strong>메인 주제 1개 + 서브 주제 1~2개</strong> 정도만 생각해보세요.<br>운영하면서 얼마든지 달라져도 괜찮아요!</p>

    <h3>② 내 콘텐츠를 누가 봤으면 좋겠나요?</h3>
    <p>가장 쉽게 생각하는 방법은 <span class="gbig">‘과거의 나’</span>를 떠올려보는 거예요.</p>
    <ul class="gdots"><li>웨딩홀을 어디서부터 알아봐야 할지 막막했던 나</li><li>스드메 견적이 적정한지 궁금했던 나</li><li>결혼준비 비용이 얼마나 들지 몰랐던 나</li><li>신혼집에 어떤 가전을 사야 할지 고민했던 나</li></ul>
    <p>내가 한 번 고민했던 건 지금 누군가도 똑같이 고민하고 있을 가능성이 높아요.</p>

    <h3>③ 내 계정을 한 문장으로 설명해보세요!</h3>
    <div class="fillbox">
      <p>나는 <span class="blank"></span>한 사람들에게<br><span class="blank"></span>한 이야기를 전하는 계정을 운영할 거예요.</p>
      <p class="small"><span class="chip brown">예시</span> 결혼준비가 막막한 예비신부들에게<br>현실적인 웨딩 비용과 준비 꿀팁을 알려주는 계정</p>
    </div>
    <p>지금 바로 완벽하게 정하지 못해도 괜찮아요.<br><strong>4주 동안 콘텐츠를 만들면서 내 방향을 찾아가는 것도 리메이트의 과정이에요.</strong></p>`)}

  ${step('g3', '03', '프로필 세팅하기', `
    <p>내 콘텐츠를 보고 프로필까지 찾아온 사람이</p>
    <p class="gquote">“누구지?” “어떤 계정이지?” “팔로우하면 뭘 볼 수 있지?”</p>
    <p>를 빠르게 이해할 수 있도록 프로필을 정리해주세요.</p>

    <h3>① 프로필 사진</h3>
    <p>작은 화면에서도 잘 알아볼 수 있는 사진을 추천드려요.</p>
    ${tags(['밝고 선명한 얼굴 사진', '커플 사진', '나를 표현하는 캐릭터나 일러스트', '심플한 로고'])}
    <p>얼굴 공개는 필수가 아니에요.<br>내가 꾸준히 운영할 수 있는 <strong>부담되지 않는 방식</strong>으로 시작해주세요.</p>

    <h3>② 프로필 이름</h3>
    <p>닉네임 옆에 내 계정의 주제를 넣어주세요.</p>
    <div class="gex">${ex('하니 | 재테크 · 결혼준비')}${ex('꾸니 | 신혼살림 · 결혼준비')}${ex('말랑부부 | 신혼집 · 리빙')}</div>
    <p>처음 방문한 사람도 어떤 콘텐츠를 볼 수 있는 계정인지 쉽게 알 수 있어요.</p>

    <h3>③ 소개글 3줄 써보기</h3>
    <ol class="steps gbio">
      <li><b>나는 어떤 사람인지</b>${ex('웨딩홀 10곳 돌아본 극J 예신')}</li>
      <li><b>이 계정에서 무엇을 얻을 수 있는지</b>${ex('직접 비교한 결혼준비 정보 기록해요')}</li>
      <li><b>다음 행동</b>${ex('결혼준비 꿀팁 같이 모아봐요 ♡')}</li>
    </ol>
    <p>아직 보여줄 링크나 자료가 없다면 세 번째 줄은 생략해도 괜찮아요.</p>
    <div class="notecard">💌 프로필 세팅은 이후 RE:MATE LETTER에서도 더 자세하게 다룰 예정입니다!</div>`)}

  ${step('g4', '04', '공개 계정 + 프로페셔널 계정 설정하기', `
    <p>콘텐츠를 더 많은 사람에게 보여주고 싶다면 <strong>공개 계정</strong>으로 운영하는 것을 추천드려요.</p>
    <p>추가로 일반 개인 계정을</p>
    <p class="gflow">프로페셔널 계정 → 크리에이터</p>
    <p>로 전환해두면 좋아요. 크리에이터 계정에서는 콘텐츠를 올린 후 이런 데이터를 확인할 수 있어요.</p>
    ${tags(['조회수와 도달', '팔로워 변화', '좋아요', '댓글', '저장', '공유'])}
    <p>이런 통계 정보를 인스타그램에서는 <strong>인사이트(Insights)</strong>라고 불러요.</p>
    <div class="card pink gtip"><p>챌린지 기간 동안 <strong>“무슨 콘텐츠가 반응이 좋았지?”</strong>를 함께 살펴볼 예정이니 미리 설정해주세요.</p></div>
    <p class="tiny muted">인스타그램 메뉴 이름과 위치는 앱 업데이트에 따라 달라질 수 있어요. 설정 메뉴에서 ‘계정 유형’이나 ‘프로페셔널’ 관련 항목을 찾아보세요.</p>`)}

  ${step('g5', '05', '내 탐색 피드 세팅하기', `
    <p class="gsub">내 콘텐츠 노출을 조작하는 것이 아니라,<br>내가 좋은 레퍼런스를 많이 볼 수 있는 환경을 만드는 과정이에요.</p>
    <p>새로 만든 계정이라면 처음에는 내가 원하는 콘텐츠가 탐색 탭이나 릴스에 잘 안 뜰 수 있어요.<br>앞으로 참고하고 싶은 콘텐츠를 적극적으로 찾아보세요.</p>
    <h3>웨딩 계정이라면</h3>
    ${tags(['웨딩홀', '결혼준비', '드레스투어', '상견례', '예신'])}
    <h3>신혼 계정이라면</h3>
    ${tags(['신혼집', '살림', '리빙', '혼수', '신혼부부'])}
    <h3>이렇게 해보세요!</h3>
    ${guideCheckList('p', GUIDE_PRACTICE)}
    <p>이렇게 사용하다 보면 내 탐색 탭과 릴스 추천에도 관심 있는 주제의 콘텐츠가 점점 많아질 수 있어요.</p>
    <p><strong>내가 콘텐츠를 만들 때 자연스럽게 레퍼런스를 많이 접할 수 있는 환경을 만드는 것</strong>이 목적이에요.</p>
    <div class="card peach gtip">
      <h3>⚠️ 이것만 기억해주세요</h3>
      <p><strong>내가 보는 피드를 세팅하는 것과 내 콘텐츠가 많은 사람에게 노출되는 것은 별개의 이야기예요!</strong></p>
      <p>억지로 좋아요나 댓글을 반복하지 말고 정말 관심 있는 콘텐츠에 자연스럽게 반응해주세요.</p>
      <p>리메이트에 참여하고 있는 다른 분들의 계정도 구경해보고, 콘텐츠가 궁금하거나 마음이 맞는 분들과 자연스럽게 팔로우하며 소통해도 좋아요 🤍</p>
    </div>`)}

  ${step('g6', '06', '나만의 레퍼런스 폴더 만들기', `
    <p>좋은 콘텐츠를 발견하고 <strong>“나중에 참고해야지!”</strong> 하고 그냥 저장만 해두면<br>막상 필요할 때 못 찾는 경우가 정말 많아요.</p>
    <p>Instagram 저장 컬렉션 기능을 활용해서 주제별로 폴더를 만들어보세요.</p>
    <h3>추천 폴더</h3>
    <div class="gcats folders">
      <div><b>🎬 따라 해보고 싶은 릴스</b></div>
      <div><b>💬 첫 문장·후킹이 좋은 콘텐츠</b></div>
      <div><b>🎨 예쁜 폰트·편집</b></div>
      <div><b>💍 웨딩 콘텐츠 아이디어</b></div>
      <div><b>🏠 신혼 콘텐츠 아이디어</b></div>
    </div>
    <p>처음부터 수십 개를 모을 필요는 없어요.</p>
    <p><strong>참고하고 싶은 계정 3~5개 + 저장하고 싶은 콘텐츠 5개</strong> 정도부터 시작해보세요.</p>
    <h3>중요한 것!</h3>
    <div class="vs">
      <div class="bad"><span class="mk">❌</span><div><b>레퍼런스 = 그대로 따라 만들기</b></div></div>
      <div class="good"><span class="mk">⭕</span><div><b>좋은 후킹, 구성, 편집 방식을 참고해서<br>내 경험과 내 이야기로 다시 만들기</b></div></div>
    </div>`)}

  ${step('g7', '07', '첫 콘텐츠 후보 생각해보기', `
    <p>아직 콘텐츠를 어떻게 만드는지 모르셔도 괜찮아요.<br>지금은 <strong>“내가 올릴 수 있는 이야기가 뭐가 있지?”</strong> 정도만 생각해보면 충분해요.</p>
    <ul class="gdots"><li>결혼준비하면서 가장 놀랐던 비용이나 문화</li><li>웨딩홀 고르면서 중요했던 기준</li><li>내가 산 혼수 중 가장 만족하는 제품</li><li>신혼집 Before &amp; After</li><li>결혼준비 전에 알았으면 좋았을 것</li><li>내가 직접 해보고 후회한 것</li><li>결혼준비하며 돈 아낀 방법</li></ul>
    <p>사진첩도 한번 쭉 구경해보세요.<br>이미 찍어둔 사진과 영상 속에 콘텐츠 소재가 생각보다 많이 숨어 있을 수 있어요.</p>
    <div class="card pink gtip">
      <h3>💡 오늘부터 영상 소스도 조금씩 모아보세요!</h3>
      ${tags(['웨딩홀 보러 가는 길', '카페에서 결혼준비 하는 모습', '계약서 보는 손', '드레스 구경하는 모습', '쇼핑하는 모습', '신혼집 정리하는 모습', '남편·아내와 걷는 모습', '평범한 하루'])}
      <p>완성된 콘텐츠를 찍으려고 애쓰기보다 <strong>일상을 3~5초씩 짧게 기록</strong>해두세요.</p>
      <p>사진첩에 ${ex('인스타 소스')} 폴더를 하나 만들어두는 것도 추천해요.</p>
    </div>
    <p><strong>첫 콘텐츠는 챌린지가 시작된 후 같이 만들어봅시다 :)</strong></p>`)}

  <section class="gstep" id="gc">
    <span class="no">CHECK</span><h2>✅ 챌린지 시작 전 체크리스트</h2>
    <div class="notecard">📅 <b>${sd} START 전까지 준비해주세요!</b></div>
    <div class="card" style="margin-top:12px">
      <div class="stat"><div class="lbl"><span>준비 완료</span><span class="n" id="gcCount"></span></div><div class="bar"><i id="gcBar"></i></div></div>
      ${guideCheckList('c', GUIDE_CHECKS)}
    </div>
    <p class="tiny muted">이 체크는 이 휴대폰(브라우저)에만 저장돼요. 다른 사람에게 보이거나 현황판 기록에 들어가지 않아요.</p>
  </section>

  <section class="gend">
    <h2>🤍 처음 시작하는 리메이트에게</h2>
    <p>처음부터 모든 걸 잘할 필요는 없어요.</p>
    <p>다른 사람의 계정을 보다 보면</p>
    <p class="gquote">“왜 저 사람은 벌써 잘하지?”<br>“왜 내 영상만 반응이 없지?”</p>
    <p>라는 생각이 들 때도 분명 있을 거예요.</p>
    <p>하지만 계정을 시작한 시점도 다르고, 지금까지 만들어본 콘텐츠의 개수도 모두 달라요.</p>
    <p><strong>4주 동안 인스타의 모든 것을 완벽하게 배우는 게 이번 챌린지의 목표는 아닙니다.</strong></p>
    <p>이번 리메이트의 첫 번째 목표는</p>
    <p class="gthree"><strong>직접 기획해보고<br>직접 만들어보고<br>직접 올려보는 것.</strong></p>
    <p>처음 만든 콘텐츠가 마음에 안 들어도 괜찮아요. 몇 편을 만들다 보면</p>
    <p class="gquote soft">“나는 이런 주제가 잘 맞는구나.”<br>“이런 편집은 내가 좋아하는구나.”<br>“사람들은 이런 이야기에 반응하는구나.”</p>
    <p>조금씩 보이기 시작할 거예요.</p>
    <p>뒤처진다고 느껴져도 <strong>‘왜 나만 안 되지?’ 하고 멈추지만 마세요.</strong><br>속도가 조금 달라도 괜찮습니다.</p>
    <p><strong>4주 동안 포기하지 않고 계속 만들어보는 것.</strong><br>그 과정에서 분명 나만의 색깔과 계정의 방향이 조금씩 생길 거예요.</p>
    <p class="gfinal h-cute">완벽하게 시작하려고 하지 말고,<br>일단 시작하고 같이 만들어봐요 🤍</p>
    <img src="${IMG('liming_basic')}" alt="">
    <div class="row" style="justify-content:center;margin-top:14px">
      <a class="btn" href="${back}">${canSee() ? '현황판으로 돌아가기' : '처음으로'}</a>
      ${canSee() ? '<a class="btn ghost" href="#/letters">💌 RE:MATE LETTER</a>' : ''}
    </div>
  </section>
  </div>`;

  $$('[data-jump]').forEach((b) => (b.onclick = () => { const t = document.getElementById(b.dataset.jump); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
  const upd = () => {
    const d = guideDone();
    const n = GUIDE_CHECKS.filter((_, i) => d.has('c' + i)).length;
    $('#gcCount').textContent = `${n}/${GUIDE_CHECKS.length}`;
    $('#gcBar').style.width = pct(n, GUIDE_CHECKS.length) + '%';
  };
  const toggle = (el) => {
    const d = guideDone();
    const id = el.dataset.g;
    if (d.has(id)) d.delete(id); else d.add(id);
    LS.set(guideKey(), JSON.stringify([...d]));
    const on = d.has(id);
    el.classList.toggle('done', on); el.setAttribute('aria-pressed', on);
    if (on) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
    upd();
    if (on && id[0] === 'c' && GUIDE_CHECKS.every((_, i) => d.has('c' + i))) toast(`준비 완료! ${sd}에 같이 시작해요 🎉`, { img: 'liming_award' });
  };
  $$('[data-g]').forEach((el) => {
    el.onclick = () => toggle(el);
    el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(el); } };
  });
  requestAnimationFrame(upd);
}

/* ---------------- 레터 카드 보기 ---------------- */
function imgUrl(path) { return `${CFG.url}/storage/v1/object/public/letters/${path.split('/').map(encodeURIComponent).join('/')}`; }
function letterThumbs(l) {
  const im = l.images || [];
  if (!im.length) return '';
  const extra = im.length - 4;
  return `<button class="lthumbs" data-viewer="${l.id}" aria-label="카드 ${im.length}장 보기">${im.slice(0, 4).map((x, i) => `<span class="th"><img src="${esc(imgUrl(x.path))}" alt="" loading="lazy">${i === 3 && extra > 0 ? `<span class="plus">+${extra}</span>` : ''}</span>`).join('')}</button>
    <div class="tiny" style="color:var(--pink-d);font-weight:700;margin:-2px 0 4px">눌러서 카드 ${im.length}장 보기 ›</div>`;
}
function openLetterViewer(lid, pid, after) {
  const l = S.data.letterById[lid];
  const im = l.images || [];
  const ms = visibleMissions('letter').filter((m) => m.letter_id === l.id);
  const sh = openSheet(`<div class="row between"><div><span class="tiny muted">${l.number ? `RE:MATE LETTER #${String(l.number).padStart(2, '0')} · ` : ''}${l.published_on ? mdw(l.published_on) : ''}</span><h3>${esc(l.title)}</h3></div><span class="chip" id="vCount">1/${im.length}</span></div>
    <div class="viewwrap"><div class="viewer" id="viewer">${im.map((x, i) => `<img src="${esc(imgUrl(x.path))}" alt="카드 ${i + 1}" ${x.w ? `width="${x.w}" height="${x.h}"` : ''} loading="${i < 2 ? 'eager' : 'lazy'}">`).join('')}</div>
      ${im.length > 1 ? '<button class="varrow prev" id="vPrev" aria-label="이전 카드">‹</button><button class="varrow next" id="vNext" aria-label="다음 카드">›</button>' : ''}</div>
    <p class="tiny muted center" style="margin:6px 0 0">${im.length > 1 ? '옆으로 넘기거나 ‹ › 를 눌러 보세요' : ''}</p>
    ${ms.length ? `<div class="mrow" style="margin-top:12px"><b class="small">다 읽고 미션을 했다면 체크!</b><ul class="checklist" id="vChecks">${ms.map((m) => pid ? checkItemHtml(m, pid) : `<li class="check readonly"><span class="txt"><b>· ${esc(m.title)}</b></span></li>`).join('')}</ul></div>` : ''}
    <div class="actions"><button class="btn ghost" data-a="x">닫기</button></div>`, { wide: true });
  sh.querySelector('[data-a=x]').onclick = closeSheet;
  const v = $('#viewer');
  const step = () => v.clientWidth + 10;
  const cur = () => Math.max(0, Math.min(im.length - 1, Math.round(v.scrollLeft / step())));
  const go = (d) => v.scrollTo({ left: (cur() + d) * step(), behavior: 'smooth' });
  const upd = () => {
    const i = cur();
    $('#vCount').textContent = `${i + 1}/${im.length}`;
    const pv = $('#vPrev'), nx = $('#vNext');
    if (pv) pv.disabled = i <= 0;
    if (nx) nx.disabled = i >= im.length - 1;
  };
  v.addEventListener('scroll', upd, { passive: true });
  if ($('#vPrev')) { $('#vPrev').onclick = () => go(-1); $('#vNext').onclick = () => go(1); }
  const onKey = (e) => {
    if (!document.body.contains(v)) return document.removeEventListener('keydown', onKey);
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
  };
  document.addEventListener('keydown', onKey);
  upd();
  if (pid && S.cohort.status === 'active') bindChecks(sh, pid, after);
}
function bindViewers(root, pid, after) { $$('[data-viewer]', root).forEach((b) => (b.onclick = () => openLetterViewer(b.dataset.viewer, pid, after))); }

/* ---- 공지 ---- */
function adminNotices(body) {
  const ns = S.data.notices;
  body.innerHTML = `<div class="row between"><p class="small muted" style="margin:0">공지는 참가자 홈 맨 위에 최근 3개까지 보여요. 고정한 공지가 먼저 나와요.</p><button class="btn" id="newN">＋ 공지 등록</button></div>
    <div style="margin-top:12px">${ns.map((n) => `<div class="card" data-n="${n.id}"><div class="row between"><span class="row"><span class="chip ${n.pinned ? '' : 'brown'}">${esc(n.tag)}</span>${n.pinned ? '<span class="chip">📌 고정</span>' : ''}${n.is_public ? '' : '<span class="chip gray">비공개</span>'}</span><span class="tiny muted">${dt(n.created_at)}</span></div>
      <h3 style="font-size:16px;margin-top:8px">${esc(n.title)}</h3>${n.body ? `<p class="small" style="white-space:pre-wrap;margin:6px 0 0">${esc(n.body)}</p>` : ''}
      <div class="row" style="margin-top:10px"><button class="btn soft sm" data-a="edit">수정</button><button class="btn danger sm" data-a="del">삭제</button></div></div>`).join('') || '<div class="empty">아직 공지가 없어요.</div>'}</div>`;
  $('#newN').onclick = () => noticeForm(null, () => adminNotices(body));
  $$('[data-n]', body).forEach((card) => {
    const n = ns.find((x) => x.id === card.dataset.n);
    card.querySelector('[data-a=edit]').onclick = () => noticeForm(n, () => adminNotices(body));
    card.querySelector('[data-a=del]').onclick = async () => {
      if (!(await confirmSheet('공지를 삭제할까요?', esc(n.title), '삭제', true))) return;
      const { error } = await sb.from('notices').delete().eq('id', n.id); if (error) return toast(errMsg(error), { err: true });
      await reloadAll(); adminNotices(body);
    };
  });
}
function noticeForm(n, after) {
  const tags = ['안내', '이번 주 미션', '새 레터', '인증 마감', '다음 주 일정'];
  const sh = openSheet(`<h3>${n ? '공지 수정' : '공지 등록'}</h3>
    <label class="f"><span>분류</span><select id="nTag">${tags.map((t) => `<option ${n && n.tag === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label class="f"><span>제목</span><input type="text" id="nTitle" maxlength="120" value="${esc(n ? n.title : '')}"></label>
    <label class="f"><span>내용</span><textarea id="nBody" maxlength="2000">${esc(n ? n.body || '' : '')}</textarea></label>
    <label class="cbline"><input type="checkbox" id="nPin" ${n && n.pinned ? 'checked' : ''}> 맨 위에 고정</label>
    <label class="cbline"><input type="checkbox" id="nPub" ${!n || n.is_public ? 'checked' : ''}> 공개</label>
    <div class="err" id="nErr"></div>
    <div class="actions"><button class="btn ghost" data-a="x">취소</button><button class="btn" data-a="save">저장</button></div>`);
  sh.querySelector('[data-a=x]').onclick = closeSheet;
  sh.querySelector('[data-a=save]').onclick = async () => {
    const rec = { cohort_id: S.cohort.id, tag: $('#nTag').value, title: $('#nTitle').value.trim(), body: $('#nBody').value.trim() || null, pinned: $('#nPin').checked, is_public: $('#nPub').checked };
    if (!rec.title) return ($('#nErr').textContent = '제목을 적어 주세요.');
    const { error } = n ? await sb.from('notices').update(rec).eq('id', n.id) : await sb.from('notices').insert(rec);
    if (error) return ($('#nErr').textContent = errMsg(error));
    closeSheet(); toast('공지를 저장했어요'); await reloadAll(); after();
  };
}

/* ---- 완주·시상 ---- */
async function adminAwards(body) {
  const c = S.cohort; const r = rule(c);
  const ps = approvedParticipants();
  const pids = ps.map((p) => p.id);
  const logs = pids.length ? await selectAll('check_logs', (q) => q.in('participant_id', pids).order('created_at')) : [];
  const act = {};
  for (const l of logs) { const a = (act[l.participant_id] ||= { n: 0, first: null, last: null, edits: 0 }); a.n++; a.first ||= l.created_at; a.last = l.created_at; if (l.action !== 'check') a.edits++; }
  const rows = ps.map((p) => ({ p, g: progressOf(p.id), a: S.admin.pa[p.id] || {}, act: act[p.id] || {} }))
    .sort((x, y) => (y.g.candidate - x.g.candidate) || y.g.up - x.g.up || y.g.lt - x.g.lt);
  const mvp = rows.filter((x) => x.a.award === 'mvp').length;
  const growth = rows.filter((x) => x.a.award === 'growth').length;
  const notesBy = {}; for (const n of S.admin.notes) (notesBy[n.participant_id] ||= []).push(n);
  const fullWeeks = (g) => g.weeks.filter((x) => x.upTotal && x.up >= x.upTotal).length;
  body.innerHTML = `
  <div class="kpis">
    <div class="kpi"><div class="k">완주 후보</div><div class="v">${rows.filter((x) => x.g.candidate).length}<small>명</small></div></div>
    <div class="kpi"><div class="k">완주 확정</div><div class="v">${rows.filter((x) => x.p.completed_confirmed_at).length}<small>명</small></div></div>
    <div class="kpi"><div class="k">MVP</div><div class="v">${mvp}<small>/1명</small></div></div>
    <div class="kpi"><div class="k">성장상</div><div class="v">${growth}<small>/2명</small></div></div>
  </div>
  <p class="notecard" style="margin-top:12px">완주 후보 = 업로드 ${r.uploads}개${r.letters ? ` + 레터 미션 ${r.letters}개` : ''} 이상 체크한 사람(기준은 기수 설정에서 바꿀 수 있어요). 단톡방 인증을 확인한 뒤 <b>완주 확정</b>을 눌러 주세요. MVP·성장상은 자동으로 정하지 않아요. 아래 활동 기록과 메모를 참고해 직접 골라 주세요.</p>
  <div class="tablewrap" style="margin-top:12px"><table class="dtable">
    <thead><tr><th>닉네임</th><th>업로드</th><th>완주 주</th><th>레터 미션</th><th>체크 활동</th><th>완주</th><th>피드백권</th><th>시상</th><th>메모</th></tr></thead>
    <tbody>${rows.map(({ p, g, a, act: ac }) => `<tr data-id="${p.id}">
      <td><b>${esc(pname(p))}</b>${a.label && p.nickname ? `<div class="tiny muted">${esc(a.label)}</div>` : ''}</td>
      <td>${g.up}/${r.uploads} ${g.candidate ? '<span class="chip">후보</span>' : ''}</td>
      <td>${fullWeeks(g)}/${c.weeks}주</td>
      <td>${g.lt}/${g.ltTotal} <span class="tiny muted">${pct(g.lt, g.ltTotal)}%</span></td>
      <td class="tiny">${ac.n ? `${ac.n}회 (수정 ${ac.edits})<br><span class="muted">${dt(ac.first)} ~ ${dt(ac.last)}</span>` : '<span class="muted">없음</span>'}</td>
      <td><label class="cbline" style="margin:0;font-size:13px"><input type="checkbox" data-a="confirm" ${p.completed_confirmed_at ? 'checked' : ''}> 확정</label></td>
      <td><select data-a="fb" ${p.completed_confirmed_at ? '' : 'disabled'}><option value="none">미제공</option><option value="given" ${a.feedback_status === 'given' ? 'selected' : ''}>제공 완료</option><option value="used" ${a.feedback_status === 'used' ? 'selected' : ''}>사용 완료</option></select></td>
      <td><select data-a="award"><option value="">-</option><option value="mvp" ${a.award === 'mvp' ? 'selected' : ''}>MVP</option><option value="growth" ${a.award === 'growth' ? 'selected' : ''}>성장상</option></select></td>
      <td><button class="btn soft sm" data-a="notes">메모 ${(notesBy[p.id] || []).length || ''}</button></td></tr>`).join('') || '<tr><td colspan="9" class="muted">참가자가 없어요.</td></tr>'}</tbody></table></div>`;
  $$('tr[data-id]', body).forEach((tr) => {
    const id = tr.dataset.id; const row = rows.find((x) => x.p.id === id);
    tr.querySelector('[data-a=confirm]').onchange = async (e) => {
      if (e.target.checked && !row.g.candidate && !(await confirmSheet('아직 완주 기준에 못 미쳐요', `체크한 업로드가 ${row.g.up}/${r.uploads}개예요. 그래도 완주로 확정할까요?`, '확정'))) { e.target.checked = false; return; }
      await updParticipant(id, { completed_confirmed_at: e.target.checked ? new Date().toISOString() : null });
      toast(e.target.checked ? '완주 확정했어요 🎉' : '완주 확정을 취소했어요'); adminAwards(body);
    };
    tr.querySelector('[data-a=fb]').onchange = async (e) => { await updPA(id, { feedback_status: e.target.value }); toast('피드백권 상태를 저장했어요'); };
    tr.querySelector('[data-a=award]').onchange = async (e) => { await updPA(id, { award: e.target.value || null }); toast('시상 정보를 저장했어요'); adminAwards(body); };
    tr.querySelector('[data-a=notes]').onclick = () => notesSheet(row.p, () => adminAwards(body));
  });
}
function notesSheet(p, after) {
  const list = S.admin.notes.filter((n) => n.participant_id === p.id);
  const sh = openSheet(`<h3>${esc(pname(p))} 활동 메모</h3><p class="small muted" style="margin:0">단톡방 소통, 다른 리메이트에게 준 피드백 등 시상 참고용 메모예요. 관리자만 볼 수 있어요.</p>
    <textarea id="noteIn" maxlength="2000" placeholder="예: 12/10 단톡방에서 다른 분 릴스에 꼼꼼한 피드백" style="margin-top:10px"></textarea>
    <button class="btn sm" id="noteAdd" style="margin-top:8px">메모 추가</button>
    <div style="margin-top:12px">${list.map((n) => `<div class="logline"><span class="t">${dt(n.created_at)}</span><span class="grow" style="white-space:pre-wrap">${esc(n.body)}</span><button class="linkbtn" data-del="${n.id}">삭제</button></div>`).join('') || '<div class="muted small">아직 메모가 없어요.</div>'}</div>
    <div class="actions"><button class="btn ghost" data-a="x">닫기</button></div>`);
  sh.querySelector('[data-a=x]').onclick = () => { closeSheet(); after(); };
  $('#noteAdd').onclick = async () => {
    const body = $('#noteIn').value.trim(); if (!body) return;
    const { data, error } = await sb.from('admin_notes').insert({ participant_id: p.id, body }).select('*').single();
    if (error) return toast(errMsg(error), { err: true });
    S.admin.notes.unshift(data); notesSheet(p, after);
  };
  $$('[data-del]', sh).forEach((b) => (b.onclick = async () => {
    const { error } = await sb.from('admin_notes').delete().eq('id', b.dataset.del); if (error) return toast(errMsg(error), { err: true });
    S.admin.notes = S.admin.notes.filter((n) => String(n.id) !== b.dataset.del); notesSheet(p, after);
  }));
}

/* ---- 체크 기록 ---- */
async function adminLogs(body) {
  const ps = S.data.participants;
  const pids = ps.map((p) => p.id);
  body.innerHTML = '<div class="muted small">불러오는 중…</div>';
  const logs = pids.length ? await selectAll('check_logs', (q) => q.in('participant_id', pids).order('created_at', { ascending: false })) : [];
  const nm = Object.fromEntries(ps.map((p) => [p.id, pname(p)]));
  const draw = (who) => {
    const ls = who ? logs.filter((l) => l.participant_id === who) : logs;
    $('#logList').innerHTML = ls.slice(0, 500).map((l) => logLine(l, nm[l.participant_id])).join('') || '<div class="muted small">기록이 없어요.</div>';
  };
  body.innerHTML = `<div class="row between"><select id="logWho" style="max-width:260px"><option value="">전체 참가자</option>${[...ps].sort((a, b) => pname(a).localeCompare(pname(b), 'ko')).map((p) => `<option value="${p.id}">${esc(pname(p))}</option>`).join('')}</select>
    <button class="btn ghost sm" id="csv2">CSV로 받기</button></div>
    <p class="tiny muted">체크·해제·날짜 변경이 모두 남아요(최근 500건 표시, CSV에는 전체). “운영자 수정”은 관리자가 대신 고친 기록이에요.</p>
    <div class="card" id="logList"></div>`;
  $('#logWho').onchange = (e) => draw(e.target.value);
  $('#csv2').onclick = exportLogsCsv;
  draw('');
}

/* ---- 기수 설정 ---- */
function adminSettings(body) {
  const c = S.cohort; const r = rule(c); const it = introData(c);
  body.innerHTML = `
  <div class="card">
    <h2 style="font-size:17px">${esc(c.name)} 설정</h2>
    <label class="f"><span>프로그램 이름</span><input type="text" id="sName" value="${esc(c.name)}"></label>
    <div class="row"><label class="f grow"><span>시작일 (WEEK 1 첫날)</span><input type="date" id="sStart" value="${c.start_date}"></label>
      <label class="f grow"><span>주 수</span><input type="number" id="sWeeks" min="1" max="12" value="${c.weeks}"></label>
      <label class="f grow"><span>주당 업로드 개수</span><input type="number" id="sUp" min="1" max="7" value="${c.uploads_per_week}"></label></div>
    <label class="f"><span>운영 상태</span><select id="sStatus">
      <option value="active" ${c.status === 'active' ? 'selected' : ''}>운영 중 (참가자가 체크 가능)</option>
      <option value="readonly" ${c.status === 'readonly' ? 'selected' : ''}>읽기 전용 (기록 보기만, 관리자는 수정 가능)</option>
      <option value="draft" ${c.status === 'draft' ? 'selected' : ''}>준비 중 (참가자에게 숨김)</option></select></label>
    <hr class="soft"><b>완주 기준</b>
    <div class="row"><label class="f grow"><span>기본 업로드 몇 개 이상</span><input type="number" id="rUp" min="0" value="${r.uploads}"></label>
      <label class="f grow"><span>레터 미션 몇 개 이상 (0 = 안 봄)</span><input type="number" id="rLt" min="0" value="${r.letters}"></label></div>
    <label class="f"><span>MY RE:MATE ‘계정 셋팅 미션’으로 쓸 레터</span><select id="rSetup">${[...new Set([setupLetterNo(c), ...S.data.letters.map((l) => l.number).filter(Boolean)])].sort((x, y) => x - y).map((n) => { const l = S.data.letters.find((x) => x.number === n); return `<option value="${n}" ${n === setupLetterNo(c) ? 'selected' : ''}>${letterNoLabel(n)}${l ? ' · ' + esc(l.title) : ''}</option>`; }).join('')}</select><small>이 레터의 미션(제목이 [선택]으로 시작하는 건 빼고)을 모두 체크하면 🌱 STARTER 등급·START 배지를 받아요.</small></label>
    <hr class="soft"><b>소개 화면 문구</b> <span class="tiny muted">(로그인 안 한 사람도 보는 화면)</span>
    <label class="f"><span>한 줄 소개</span><input type="text" id="iTag" value="${esc(it.tagline)}"></label>
    <label class="f"><span>미션 (한 줄에 하나)</span><textarea id="iMis">${esc(it.missions.join('\n'))}</textarea></label>
    <label class="f"><span>팁 한 줄</span><input type="text" id="iNote" value="${esc(it.note)}"></label>
    <label class="f"><span>콘텐츠 주제 모음집 링크 (노션·드라이브 등)</span><input type="url" id="iTopics" value="${esc((c.intro && c.intro.topics_url) || '')}" placeholder="https://..."><small>홈 화면 ‘💡 뭘 올려야 할지 모르겠다면?’ 카드가 이 주소로 열려요. 비워 두면 ‘곧 공유돼요’로 보여요. 참여 링크가 있는 사람에게만 보여요.</small></label>
    <label class="f"><span>완주 혜택 (한 줄에 하나, “대상 | 혜택”)</span><textarea id="iRew">${esc(it.rewards.map((x) => `${x.title} | ${x.desc}`).join('\n'))}</textarea></label>
    <div class="err" id="sErr"></div>
    <button class="btn" id="sSave" style="margin-top:8px">설정 저장</button>
    ${c.is_current ? '<span class="chip ok" style="margin-left:8px">현재 기수</span>' : '<button class="btn ghost" id="sCur" style="margin-left:8px">현재 기수로 지정</button>'}
  </div>

  <div class="card peach">
    <h2 style="font-size:17px">새 기수 만들기</h2>
    <p class="small muted" style="margin:4px 0 0">이전 기수 기록은 그대로 남아요. 새 기수는 참가자·레터·공지가 비어 있는 상태로 시작하고, 소개 문구는 지금 기수에서 복사해요.</p>
    <div class="row"><label class="f grow"><span>이름</span><input type="text" id="nName" placeholder="예: 리메이트 INSTAGRAM 3기"></label>
      <label class="f grow"><span>주소용 짧은 이름(영문)</span><input type="text" id="nSlug" placeholder="예: insta-3"></label></div>
    <div class="row"><label class="f grow"><span>시작일</span><input type="date" id="nStart"></label>
      <label class="f grow"><span>주 수</span><input type="number" id="nWeeks" value="4" min="1" max="12"></label>
      <label class="f grow"><span>주당 업로드</span><input type="number" id="nUp" value="2" min="1" max="7"></label></div>
    <label class="cbline"><input type="checkbox" id="nCur"> 만들자마자 현재 기수로 지정 (참가자 첫 화면이 새 기수로 바뀜)</label>
    <div class="err" id="nErr"></div>
    <button class="btn brown" id="nMake" style="margin-top:6px">새 기수 만들기</button>
  </div>

  <div class="card">
    <h2 style="font-size:17px">관리자 링크</h2>
    <p class="small muted" style="margin:4px 0 0">관리자 화면은 <b>관리자 링크</b>로 한 번 열면 그 기기에서는 계속 열려요. 링크가 남에게 알려졌다면 새로 만드세요. 지금 이 기기를 뺀 다른 관리자 기기는 모두 풀려요.</p>
    <button class="btn ghost" id="rotAdmin" style="margin-top:10px">관리자 링크 새로 만들기</button>
  </div>`;
  $('#sSave').onclick = async () => {
    const weeks = Number($('#sWeeks').value); const up = Number($('#sUp').value);
    const rewards = $('#iRew').value.split('\n').map((x) => x.trim()).filter(Boolean).map((x) => { const [t, ...d] = x.split('|'); return { title: t.trim(), desc: d.join('|').trim() }; });
    const patch = {
      name: $('#sName').value.trim(), start_date: $('#sStart').value, weeks, uploads_per_week: up, status: $('#sStatus').value,
      completion_rule: { ...(c.completion_rule || {}), uploads_required: Number($('#rUp').value), letter_missions_required: Number($('#rLt').value), setup_letter: Number($('#rSetup').value) || GROWTH.defaultSetupLetter },
      intro: { ...(c.intro || {}), tagline: $('#iTag').value.trim(), missions: $('#iMis').value.split('\n').map((x) => x.trim()).filter(Boolean), note: $('#iNote').value.trim(), rewards },
    };
    const topics = $('#iTopics').value.trim();
    if (topics && !/^https?:\/\//i.test(topics)) return ($('#sErr').textContent = '주제 모음집 링크는 https:// 로 시작해야 해요.');
    patch.intro.topics_url = topics || null;
    if (!patch.name || !patch.start_date) return ($('#sErr').textContent = '이름과 시작일은 꼭 있어야 해요.');
    try {
      await sbUpd('cohorts', c.id, patch);
      if (weeks !== c.weeks || up !== c.uploads_per_week) await rpc('admin_sync_upload_missions', { p_cohort: c.id });
      await reloadAll(); toast('설정을 저장했어요'); render();
    } catch (err) { $('#sErr').textContent = errMsg(err); }
  };
  if ($('#sCur')) $('#sCur').onclick = async () => { await rpc('admin_set_current', { p_cohort: c.id }); await reloadAll(); toast('현재 기수로 지정했어요'); render(); };
  $('#nMake').onclick = async () => {
    const name = $('#nName').value.trim(); const slug = $('#nSlug').value.trim().toLowerCase();
    if (!name || !slug || !$('#nStart').value) return ($('#nErr').textContent = '이름·짧은 이름·시작일을 넣어 주세요.');
    if (!/^[a-z0-9-]{2,40}$/.test(slug)) return ($('#nErr').textContent = '짧은 이름은 영문 소문자·숫자·- 만 써 주세요.');
    try {
      const id = await rpc('admin_create_cohort', { p_name: name, p_slug: slug, p_start: $('#nStart').value, p_weeks: Number($('#nWeeks').value), p_uploads: Number($('#nUp').value), p_make_current: $('#nCur').checked, p_intro: { ...(c.intro || {}), title: name } });
      LS.set('remate-admin-cohort', id); await loadCohorts(); S.cohort = S.cohorts.find((x) => x.id === id); S.data = null; S.admin = null; S.viewWeek = null;
      toast('새 기수를 만들었어요'); render();
    } catch (err) { $('#nErr').textContent = errMsg(err); }
  };
  $('#rotAdmin').onclick = async () => {
    if (!(await confirmSheet('관리자 링크를 새로 만들까요?', '예전 관리자 링크는 바로 못 쓰게 되고, 이 기기를 뺀 관리자 기기는 풀려요. 새 링크는 한 번만 보여 주니 꼭 저장하세요.', '새로 만들기', true))) return;
    const code = await rpc('admin_rotate_admin_code');
    const link = `${SITE_URL}#/admin?a=${code}`;
    const sh = openSheet(`<h3>새 관리자 링크</h3><p class="small muted">지금만 보여요. 나에게 보내는 카톡이나 잠금 메모에 저장하세요. 다른 기기에서 이 링크를 한 번 열면 관리자로 등록돼요.</p><textarea readonly style="min-height:90px">${esc(link)}</textarea><div class="actions"><button class="btn" data-a="cp">복사</button></div>`);
    sh.querySelector('[data-a=cp]').onclick = () => copyText(link);
  };
}

/* ---------------- 시작 ---------------- */
async function boot() {
  if (!CFG.url || !CFG.key) { $('#app').innerHTML = '<div class="card">설정(config.js)이 비어 있어요.</div>'; return; }
  try {
    await loadMe();
    await loadCohorts();
  } catch (e) { console.error(e); }
  await render();
  // 다른 탭·앱에 갔다가 돌아오면 새 미션·공지를 다시 불러온다
  let last = Date.now();
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || Date.now() - last < 30000 || $('.sheet')) return;
    last = Date.now();
    await loadMe(); await loadCohorts(); S.data = null; S.admin = null;
    render();
  });
}
window.closeSheet = closeSheet;
boot();
