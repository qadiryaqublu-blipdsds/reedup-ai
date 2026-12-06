// Canlı bildirişlər (SSE), bildiriş paneli, poçt qutusu, namizəd yazışması və e-poçt parametrləri.
import { API, $, $$, esc, fmtDate, api, toast, busy, cost, modal, canEdit, getME, route, hero } from './app.js';

const ICON = {
  email_in: '✉️', email_bounce: '⚠️', interview_report: '🎙️', assessment_completed: '🧠', approval: '✅', stale: '⏳',
  reference_consent: '🤝', reference_declined: '✋', reference_completed: '📋', knowledge_test: '🎓', exit_completed: '🚪',
};
export function timeAgo(d) {
  if (!d) return '';
  const t = new Date(d.includes('T') ? d : d.replace(' ', 'T') + 'Z').getTime();
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'indicə';
  if (s < 3600) return `${Math.floor(s / 60)} dəq əvvəl`;
  if (s < 86400) return `${Math.floor(s / 3600)} saat əvvəl`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} gün əvvəl`;
  return fmtDate(d);
}
const go = (link) => {
  if (!link) return;
  if (location.hash === link) route(); else location.hash = link;
};

// ---------- Sayğaclar ----------
const counts = { unread: 0, mail: 0 };
function badge(el, n) {
  if (!el) return;
  el.textContent = n > 99 ? '99+' : String(n);
  el.classList.toggle('hidden', !n);
}
export function setCounts(unread, mail) {
  if (unread != null) { const up = unread > counts.unread; counts.unread = unread; badge($('#bell-n'), unread); if (up) ringBell(); }
  if (mail != null) { counts.mail = mail; badge($('#mail-n'), mail); }
}
export async function refreshCounts() {
  try {
    const [n, m] = await Promise.all([api('notifications?unread=1&limit=1'), api('emails?unread=1&limit=1')]);
    setCounts(n.unread, m.unread);
  } catch { /* ignore */ }
}
function ringBell() {
  const b = $('#bell');
  if (!b) return;
  b.classList.remove('ring-now');
  void b.offsetWidth; // animasiyanı yenidən başlat
  b.classList.add('ring-now');
}

// ---------- Canlı bağlantı (SSE) + ehtiyat sorğu ----------
let es = null; let fails = 0; let poll = null; let retry = null;
const subs = new Set();
export const onLive = (fn) => { subs.add(fn); return () => subs.delete(fn); };
const emit = (type, data) => subs.forEach((fn) => { try { fn(type, data); } catch { /* ignore */ } });

function startPolling() {
  if (poll) return;
  poll = setInterval(refreshCounts, 45000);
}
function stopPolling() { clearInterval(poll); poll = null; }
export function stopLive() {
  es?.close(); es = null; stopPolling(); clearTimeout(retry);
}
export function startLive() {
  stopLive();
  refreshCounts();
  if (!('EventSource' in window)) return startPolling();
  es = new EventSource(API + 'events');
  es.addEventListener('hello', (e) => { fails = 0; stopPolling(); const d = JSON.parse(e.data); setCounts(d.unread, d.email_unread); });
  es.addEventListener('notification', (e) => {
    const n = JSON.parse(e.data);
    setCounts(n.unread);
    liveToast(n);
    desktopNotify(n);
    if (!$('#bell-panel').classList.contains('hidden')) renderPanel();
    emit('notification', n);
  });
  es.addEventListener('unread', (e) => setCounts(JSON.parse(e.data).unread));
  es.addEventListener('email', (e) => { const d = JSON.parse(e.data); refreshCounts(); emit('email', d); });
  es.onerror = () => {
    // Brauzer özü yenidən qoşulur; 3 uğursuz cəhddən sonra sadə sorğuya keçirik və 2 dəqiqədən sonra yenə sınayırıq
    if (++fails >= 3) { es.close(); es = null; startPolling(); retry = setTimeout(startLive, 120000); }
  };
}

function liveToast(n) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'toast live';
  el.innerHTML = `<span class="t-ic">${ICON[n.kind] || '🔔'}</span><span><b>${esc(n.title)}</b>${n.body ? `<br><span>${esc(n.body)}</span>` : ''}</span>`;
  el.addEventListener('click', () => { api('notifications/read', { method: 'POST', body: { id: n.id } }).catch(() => {}); go(n.link); el.remove(); });
  $('#toast').append(el);
  setTimeout(() => el.classList.add('out'), 6500);
  setTimeout(() => el.remove(), 7000);
}
function desktopNotify(n) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
  try {
    const x = new Notification(n.title, { body: n.body || '', tag: `reedup-${n.id}` });
    x.onclick = () => { window.focus(); go(n.link); x.close(); };
  } catch { /* ignore */ }
}

// ---------- Bildiriş paneli ----------
async function renderPanel() {
  const p = $('#bell-panel');
  let data;
  try { data = await api('notifications?limit=15'); } catch (e) { p.innerHTML = `<div class="bp-empty">${esc(e.message)}</div>`; return; }
  setCounts(data.unread);
  const perm = 'Notification' in window ? Notification.permission : 'denied';
  p.innerHTML = `<div class="bp-head"><b>Bildirişlər</b>${data.unread ? `<button class="link-btn" id="bp-all" type="button">Hamısını oxunmuş et</button>` : '<span class="muted small">Hamısı oxunub</span>'}</div>
    <div class="bp-list">${data.items.length ? data.items.map((n) => `<button type="button" class="bp-item ${n.read_at ? '' : 'unread'}" data-id="${n.id}" data-link="${esc(n.link || '')}">
      <span class="t-ic">${ICON[n.kind] || '🔔'}</span><span class="bp-txt"><b>${esc(n.title)}</b>${n.body ? `<span>${esc(n.body)}</span>` : ''}<small>${timeAgo(n.created_at)}</small></span></button>`).join('')
      : '<div class="bp-empty"><b>Bildiriş yoxdur</b>Namizəd cavab yazanda, test bitəndə və ya təsdiq lazım olanda burada görünəcək.</div>'}</div>
    <div class="bp-foot">${perm === 'default' ? '<button class="link-btn" id="bp-perm" type="button">Brauzer bildirişlərini aç</button>' : '<span></span>'}<a href="#/automation" class="link-btn">Hamısı →</a></div>`;
  $('#bp-all', p)?.addEventListener('click', async () => { await api('notifications/read', { method: 'POST', body: {} }); renderPanel(); });
  $('#bp-perm', p)?.addEventListener('click', async () => { await Notification.requestPermission(); renderPanel(); });
  $$('.bp-item', p).forEach((b) => b.addEventListener('click', () => {
    api('notifications/read', { method: 'POST', body: { id: b.dataset.id } }).catch(() => {});
    closePanel();
    go(b.dataset.link);
  }));
}
function closePanel() { $('#bell-panel').classList.add('hidden'); $('#bell').setAttribute('aria-expanded', 'false'); }

// ---------- Mobil menyu ----------
function setNav(open) {
  document.body.classList.toggle('nav-open', open);
  $('#nav-scrim').classList.toggle('hidden', !open);
  $('#menu-btn').setAttribute('aria-expanded', String(open));
}

export function bindShell() {
  $('#bell').addEventListener('click', (e) => {
    e.stopPropagation();
    const p = $('#bell-panel');
    const open = p.classList.contains('hidden');
    p.classList.toggle('hidden', !open);
    $('#bell').setAttribute('aria-expanded', String(open));
    if (open) { p.innerHTML = '<div class="bp-empty"><span class="spin dark"></span></div>'; renderPanel(); }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.bell-wrap')) closePanel();
    $$('#nav .dd.open').forEach((d) => { if (!d.contains(e.target)) d.classList.remove('open'); });
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePanel(); setNav(false); $$('.modal-bg').pop()?.remove(); } });
  $('#menu-btn').addEventListener('click', () => setNav(true));
  $('#nav-close').addEventListener('click', () => setNav(false));
  $('#nav-scrim').addEventListener('click', () => setNav(false));
  $('#nav').addEventListener('click', (e) => { if (e.target.closest('a')) setNav(false); });
  // Toxunma ekranında açılan menyular klik ilə açılıb-bağlanır
  $$('#nav .dd-btn').forEach((b) => b.addEventListener('click', () => b.parentElement.classList.toggle('open')));
  window.addEventListener('hashchange', () => { setNav(false); closePanel(); });
}

// ---------- Şifrə bərpası ----------
export function renderForgot(back) {
  $('#topbar').classList.add('hidden');
  $('#view').innerHTML = `<div class="auth-single"><div class="card pop">
    <h2><span class="ic">🔑</span>Şifrəni bərpa et</h2>
    <p class="small muted">Qeydiyyatdakı e-poçt ünvanınızı yazın — şifrəni yeniləmək üçün link göndərəcəyik (1 saat etibarlıdır).</p>
    <form id="fg-form"><label class="f">E-poçt</label><input type="email" name="email" required autocomplete="username">
    <button class="btn pri block" style="margin-top:18px" type="submit">Link göndər</button></form>
    <div id="fg-out"></div>
    <button type="button" class="link-btn" id="fg-back" style="margin-top:14px">← Girişə qayıt</button></div></div>`;
  $('#fg-back').addEventListener('click', back);
  $('#fg-form').addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const r = await api('auth/forgot', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      $('#fg-out').innerHTML = `<div class="notice g" style="margin-top:14px">${esc(r.message)}</div>`;
      e.target.reset();
    });
  });
}
export function renderReset(token, done) {
  $('#topbar').classList.add('hidden');
  $('#view').innerHTML = `<div class="auth-single"><div class="card pop">
    <h2><span class="ic">🔒</span>Yeni şifrə təyin edin</h2>
    <form id="rs-form"><label class="f">Yeni şifrə (ən az 8 simvol)</label><input type="password" name="password" required minlength="8" autocomplete="new-password">
    <label class="f">Şifrəni təkrarlayın</label><input type="password" name="password2" required minlength="8" autocomplete="new-password">
    <button class="btn pri block" style="margin-top:18px" type="submit">Şifrəni yenilə və daxil ol</button></form></div></div>`;
  $('#rs-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (f.password !== f.password2) return toast('Şifrələr eyni deyil', true);
    busy(e.submitter, async () => {
      await api('auth/reset', { method: 'POST', body: { token, password: f.password } });
      history.replaceState(null, '', '#/');
      toast('Şifrə yeniləndi');
      done();
    });
  });
}

// ---------- Poçt qutusu ----------
const STATUS = { sent: ['göndərildi', 'g'], failed: ['çatdırılmadı', 'r'], received: ['gəlib', 'b'] };
const mailRow = (e) => `<button type="button" class="mail-item ${e.direction === 'in' && !e.read_at ? 'unread' : ''}" data-mail="${esc(e.id)}">
  <span class="mail-dir ${e.direction}" aria-hidden="true">${e.direction === 'in' ? '↙' : '↗'}</span>
  <span class="mail-main"><span class="mail-top"><b>${esc(e.candidate_name || (e.direction === 'in' ? e.from_addr : e.to_addr))}</b><small>${timeAgo(e.created_at)}</small></span>
  <span class="mail-sub">${esc(e.subject || '(mövzusuz)')}</span><span class="mail-snip">${esc(String(e.body || '').slice(0, 140))}</span></span>
  ${e.status !== 'received' ? `<span class="badge ${STATUS[e.status][1]}">${STATUS[e.status][0]}</span>` : ''}</button>`;

function openMail(e, after) {
  const m = modal(`<div class="modal-head"><div><h2>${esc(e.subject || '(mövzusuz)')}</h2>
    <span class="muted small">${e.direction === 'in' ? `Göndərən: ${esc(e.from_addr)}` : `Alıcı: ${esc(e.to_addr)}`} · ${fmtDate(e.created_at)} ${e.status !== 'received' ? `· <span class="badge ${STATUS[e.status][1]}">${STATUS[e.status][0]}</span>` : ''}</span></div><button class="x" data-close aria-label="Bağla">×</button></div>
    ${e.error ? `<div class="notice">${esc(e.error)}</div>` : ''}
    <div class="mail-body">${esc(e.body || '')}</div>
    <div class="row" style="margin-top:16px">${e.candidate_id ? `<button class="btn pri sm" id="ml-open">Namizəd və cavab</button>` : ''}<button class="btn sm" data-close>Bağla</button></div>`);
  if (e.direction === 'in' && !e.read_at) api('emails/read', { method: 'POST', body: { id: e.id } }).then(() => { refreshCounts(); after?.(); }).catch(() => {});
  $('#ml-open', m)?.addEventListener('click', () => { m.remove(); go(`#/candidates/${e.candidate_id}`); });
}

export async function viewInbox(tab = 'all') {
  const ME = getME();
  const [st, list] = await Promise.all([api('email/status').catch(() => null), api(`emails?limit=200${tab === 'in' || tab === 'out' ? `&direction=${tab}` : ''}${tab === 'unread' ? '&unread=1' : ''}`)]);
  const items = tab === 'failed' ? list.items.filter((e) => e.status === 'failed') : list.items;
  $('#view').innerHTML = `
  ${hero('✉️', 'E-poçt', 'Poçt <span class="grad">qutusu</span>', 'Namizədlərə göndərilən və onlardan gələn məktublar bir yerdə. Cavablar avtomatik namizəd profilinə bağlanır.',
    `<div class="hero-stats"><span class="badge ${ME.smtp ? 'g' : 'r'}">${ME.smtp ? 'Göndərmə aktiv' : 'Göndərmə qurulmayıb'}</span><span class="badge ${ME.imap ? 'g' : 'y'}">${ME.imap ? 'Qəbul aktiv' : 'Qəbul qurulmayıb'}</span></div>`)}
  ${!ME.smtp || !ME.imap ? `<div class="notice" style="margin-bottom:16px">${!ME.smtp ? 'Məktub göndərmək üçün serverdə SMTP qurulmalıdır.' : 'Namizəd cavablarını avtomatik almaq üçün serverdə IMAP qurulmalıdır.'} Ətraflı: <a href="#/settings">Parametrlər → E-poçt</a>.</div>` : ''}
  <div class="card">
    <div class="tabs" id="mb-tabs">${[['all', 'Hamısı'], ['unread', `Oxunmamış${list.unread ? ` (${list.unread})` : ''}`], ['in', 'Gələnlər'], ['out', 'Göndərilənlər'], ['failed', 'Çatdırılmayan']].map(([k, l]) => `<button type="button" data-tab="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="mail-list" id="mb-list">${items.length ? items.map(mailRow).join('') : `<div class="empty"><b>${tab === 'unread' ? 'Oxunmamış məktub yoxdur' : 'Məktub yoxdur'}</b>Namizəd profilindən məktub göndərin — cavablar burada görünəcək.</div>`}</div>
    ${st?.imap_last ? `<p class="small muted" style="margin:14px 0 0">Son yoxlama: ${timeAgo(st.imap_last.at)}${st.imap_last.ok ? '' : ` — <span class="sev-high">${esc(st.imap_last.error)}</span>`}</p>` : ''}
  </div>`;
  $$('#mb-tabs [data-tab]').forEach((b) => b.addEventListener('click', () => viewInbox(b.dataset.tab)));
  $$('#mb-list [data-mail]').forEach((b) => b.addEventListener('click', () => openMail(items.find((x) => x.id === b.dataset.mail), () => b.classList.remove('unread'))));
  // Açıq ikən yeni məktub gələrsə siyahı yenilənir
  const off = onLive((type) => {
    if (!$('#mb-list')) return off();
    if (type === 'email') viewInbox(tab);
  });
}

// ---------- Namizəd profilində yazışma ----------
const DRAFT_KINDS = { interview_invite: 'Müsahibəyə dəvət', next_stage: 'Növbəti mərhələ', info_request: 'Əlavə məlumat', offer_followup: 'Təklif barədə', rejection: 'Nəzakətli imtina' };
export async function candidateMail(box, c, getVacancy) {
  const ME = getME();
  const draw = async () => {
    const { items } = await api(`emails?candidate_id=${encodeURIComponent(c.id)}&limit=100`);
    const thread = [...items].reverse();
    const demo = /@example\.(com|org|net)$/i.test(c.email || '');
    const canSend = ME.smtp && c.email && !demo && canEdit();
    const why = !c.email ? 'Namizədin e-poçt ünvanı yoxdur.' : demo ? 'Bu test (DEMO) namizədidir — məktub göndərilmir.' : !ME.smtp ? 'SMTP qurulmayıb — Parametrlər → E-poçt bölməsinə baxın.' : !canEdit() ? 'Baxış rolunda məktub göndərmək olmur.' : '';
    const lastIn = items.find((e) => e.direction === 'in');
    box.innerHTML = `<h3>Yazışma ${items.length ? `<span class="badge">${items.length}</span>` : ''}</h3>
      <div class="thread">${thread.length ? thread.map((e) => `<div class="bubble ${e.direction}"><div class="b-meta">${e.direction === 'in' ? 'Namizəd' : 'Siz'} · ${timeAgo(e.created_at)}${e.status === 'failed' ? ' · <span class="sev-high">çatdırılmadı</span>' : ''}</div><b>${esc(e.subject || '')}</b><div class="b-body">${esc(e.body || '')}</div></div>`).join('') : '<p class="small muted" style="margin:0">Hələ yazışma yoxdur.</p>'}</div>
      <details class="compose" ${thread.length ? '' : 'open'}><summary>${lastIn ? 'Cavab yaz' : 'Məktub yaz'}</summary>
        ${why ? `<div class="notice" style="margin-top:10px">${esc(why)}</div>` : ''}
        <div class="row" style="margin-top:10px"><select id="cm-kind" style="max-width:240px" ${canEdit() ? '' : 'disabled'}>${Object.entries(DRAFT_KINDS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><button class="btn sm" type="button" id="cm-draft" ${canEdit() ? '' : 'disabled'}>AI ilə qaralama ${cost('email_draft')}</button></div>
        <label class="f">Mövzu</label><input type="text" id="cm-sub" maxlength="300" value="${lastIn ? esc(/^re:/i.test(lastIn.subject || '') ? lastIn.subject : `Re: ${lastIn.subject || ''}`) : ''}">
        <label class="f">Mətn</label><textarea id="cm-body" style="min-height:150px"></textarea>
        <button class="btn pri block" type="button" id="cm-send" style="margin-top:12px" ${canSend ? '' : 'disabled'}>Göndər → ${esc(c.email || '')}</button>
      </details>`;
    const th = $('.thread', box);
    th.scrollTop = th.scrollHeight;
    $('#cm-draft', box).addEventListener('click', (e) => busy(e.currentTarget, async () => {
      const d = await api('email/draft', { method: 'POST', body: { kind: $('#cm-kind', box).value, candidate_id: c.id, vacancy_id: getVacancy?.() || undefined } });
      // Cavab yazılırsa "Re: ..." mövzusu saxlanılır ki, namizədin poçtunda eyni yazışma kimi görünsün
      if (!lastIn || !$('#cm-sub', box).value.trim()) $('#cm-sub', box).value = d.subject;
      $('#cm-body', box).value = d.body;
    }));
    $('#cm-send', box).addEventListener('click', (e) => busy(e.currentTarget, async () => {
      await api('email/send', { method: 'POST', body: { candidate_id: c.id, subject: $('#cm-sub', box).value, body: $('#cm-body', box).value, reply_to_id: lastIn?.id } });
      toast('Məktub göndərildi');
      await draw();
    }));
    if (items.some((e) => e.direction === 'in' && !e.read_at)) api('emails/read', { method: 'POST', body: { candidate_id: c.id } }).then(refreshCounts).catch(() => {});
  };
  await draw();
  const off = onLive((type, d) => { if (!box.isConnected) return off(); if (type === 'email' && d.candidate_id === c.id) draw(); });
}

// ---------- Parametrlər: e-poçt ----------
export async function emailSettings(el) {
  const ME = getME();
  const isOwner = ME.user.role === 'owner';
  const st = await api('email/status');
  const last = st.imap_last;
  el.innerHTML = `<h2><span class="ic">✉️</span>E-poçt (göndərmə və qəbul)</h2>
    <div class="mail-status">
      <div class="ms ${st.smtp ? 'on' : ''}"><i></i><div><b>Göndərmə (SMTP)</b><span>${st.smtp ? `${esc(st.smtp_host)} · ${esc(st.from)}` : 'qurulmayıb'}</span></div></div>
      <div class="ms ${st.imap ? (last && !last.ok ? 'err' : 'on') : ''}"><i></i><div><b>Qəbul (IMAP)</b><span>${st.imap ? `${esc(st.imap_host)} · hər ${Math.round(st.imap_interval_sec / 60) || 1} dəq${last ? ` · son yoxlama ${timeAgo(last.at)}${last.ok ? '' : `: ${esc(last.error)}`}` : ''}` : 'qurulmayıb'}</span></div></div>
    </div>
    ${isOwner ? `<div class="row" style="margin-top:14px"><button class="btn sm" id="em-test" ${st.smtp ? '' : 'disabled'}>Özümə test məktubu göndər</button><button class="btn sm" id="em-poll" ${st.imap ? '' : 'disabled'}>Gələnləri indi yoxla</button></div>` : ''}
    <details class="setup" ${st.smtp && st.imap ? '' : 'open'}><summary>Necə qurulur?</summary>
      <ol class="small">
        <li>Hostinqdə (cPanel → Email Accounts) məs. <span class="mono">hr@jobia.az</span> poçt qutusu yaradın.</li>
        <li>Serverin mühit dəyişənlərinə yazın: <span class="mono">SMTP_HOST</span>, <span class="mono">SMTP_PORT=465</span>, <span class="mono">SMTP_USER</span>, <span class="mono">SMTP_PASS</span>, <span class="mono">SMTP_FROM</span>.</li>
        <li>Cavabları almaq üçün: <span class="mono">IMAP_HOST</span> (adətən SMTP ilə eyni), <span class="mono">IMAP_PORT=993</span>. İstifadəçi/şifrə SMTP ilə eynidirsə ayrıca yazmaq lazım deyil.</li>
        <li>Tətbiqi yenidən başladın və "Özümə test məktubu göndər" düyməsi ilə yoxlayın.</li>
      </ol>
      <p class="small muted">Şifrələr yalnız serverdə saxlanılır, brauzerə göndərilmir.</p></details>`;
  $('#em-test', el)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { const r = await api('email/test', { method: 'POST' }); toast(`Test məktubu göndərildi: ${r.to}`); }));
  $('#em-poll', el)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const r = await api('email/poll', { method: 'POST' });
    toast(r.ok ? `Yoxlanıldı: ${r.stored} yeni məktub${r.bounced ? `, ${r.bounced} çatdırılmayan` : ''}` : r.error, !r.ok);
    emailSettings(el);
  }));
}
