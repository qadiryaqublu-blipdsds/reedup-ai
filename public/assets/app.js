// Reedup AI — HR paneli (asılılıqsız, hash routing). Bütün düymələr real API əməliyyatlarına bağlıdır.
import { EXT_ROUTES, candidateP2 } from './p2p3.js';
import { startLive, stopLive, refreshCounts, bindShell, renderForgot, renderReset, viewInbox, candidateMail, emailSettings } from './live.js';
import { mountLiveRoom } from './live-room.js';
const API = new URL('api/', location.href.split('#')[0].replace(/[^/]*$/, '')).pathname;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (d) => (d ? new Date(d.includes('T') ? d : d.replace(' ', 'T') + 'Z').toLocaleDateString('az-AZ', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
const localDateTime = (d) => { if (!d) return ''; const x = new Date(d); if (!Number.isFinite(x.getTime())) return ''; x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
const STAGE = { applied: 'Müraciət', screened: 'Baxıldı', shortlisted: 'Qısa siyahı', interview: 'Müsahibə', offer: 'Təklif', hired: 'İşə qəbul', rejected: 'İmtina', withdrawn: 'Geri çəkildi' };
const GROUP = { strong: ['Güclü uyğunluq', 'g'], potential: ['Potensial', 'y'], weak: ['Zəif', 'r'] };
const REC = { strong_yes: ['Güclü tövsiyə', 'g'], yes: ['Tövsiyə olunur', 'g'], maybe: ['Əlavə yoxlama', 'y'], no: ['Tövsiyə olunmur', 'r'] };
const CATS = { professional: 'Peşəkar biliklər', experience: 'İş təcrübəsi', situational: 'Situasiya', problem_solving: 'Problem həlli', leadership: 'Liderlik', communication: 'Ünsiyyət', teamwork: 'Komanda işi', analytical: 'Analitik düşüncə', decision_making: 'Qərarvermə', technical: 'Texniki biliklər' };

let ME = null;

// ---------- API ----------
async function api(path, { method = 'GET', body, form } = {}) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (form) opts.body = form;
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
  const r = await fetch(API + path, opts);
  const isJson = (r.headers.get('content-type') || '').includes('json');
  const data = isJson ? await r.json() : await r.text();
  if (!r.ok) {
    // Sessiya bitibsə giriş ekranı; artıq çıxış edilibsə (şifrə bərpası ekranı və s.) heç nə dəyişmir
    if (r.status === 401 && !path.startsWith('auth/') && ME) { ME = null; renderAuth(); }
    const err = new Error((isJson && data.error) || `Xəta (${r.status})`);
    err.status = r.status; err.code = isJson ? data.code : null;
    throw err;
  }
  return data;
}

function toast(msg, err = false) {
  const el = document.createElement('div');
  el.className = `toast${err ? ' err' : ''}`;
  el.textContent = msg;
  $('#toast').append(el);
  setTimeout(() => el.remove(), err ? 6000 : 3500);
}

// Düyməni yükləmə vəziyyətinə salıb əməliyyatı icra edir
async function busy(btn, fn) {
  if (btn.disabled) return;
  const html = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spin"></span> Gözləyin…`;
  try { return await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; btn.innerHTML = html; if (ME) refreshCredits(); }
}

const cost = (svc) => (ME?.credit_costs?.[svc] ? `<span class="cost">${ME.credit_costs[svc]} kr</span>` : '');

function ring(value, size = '') {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  const r = size ? 23 : 40; const c = 2 * Math.PI * r; const box = size ? 54 : 92;
  // --c: halqa boşdan dolmağa başlayır (CSS animasiyası)
  return `<div class="ring ${size}"><svg width="${box}" height="${box}"><circle class="t" cx="${box / 2}" cy="${box / 2}" r="${r}"/><circle class="v" cx="${box / 2}" cy="${box / 2}" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - v / 100)}" style="--c:${c}"/></svg><span>${value == null ? '—' : Math.round(v)}</span></div>`;
}
const scoreBadge = (s) => (s == null ? '<span class="badge">—</span>' : `<span class="badge ${s >= 75 ? 'g' : s >= 50 ? 'y' : 'r'}">${s}/100</span>`);
const hero = (icon, kicker, title, text, right = '') => `<section class="page-hero"><div><span class="kicker"><i></i>${esc(kicker)}</span><div class="title"><span class="hero-icon">${icon}</span><div><h1>${title}</h1><p>${esc(text)}</p></div></div></div>${right}</section>`;
// reedup.com üslubunda yükləmə ekranı
const LOADER = '<div class="rd-loading" role="status" aria-label="Yüklənir"><div class="word">' + [...'reedup'].map((c) => `<span>${c}</span>`).join('') + '</div><div class="track"><i></i></div></div>';
const disclaimer = () => '<div class="disclaimer">ⓘ AI nəticəsi tövsiyədir; yekun qərarı HR verir. Qiymətləndirmə qorunan şəxsi xüsusiyyətlərə əsaslanmır.</div>';

function modal(html) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) bg.remove(); });
  document.body.append(bg);
  return bg;
}

// Brauzerin confirm() pəncərəsi telefonların tətbiqdaxili brauzerlərində (Telegram, WhatsApp, Instagram...) çox vaxt
// bloklanır və səssizcə false qaytarır — düymə "basılmır". Ona görə öz təsdiq pəncərəmizi istifadə edirik.
function ask(message, { ok = 'Davam et', cancel = 'Ləğv et', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(`<p style="margin:0 0 18px;white-space:pre-line;line-height:1.5">${esc(message)}</p>
      <div class="row" style="justify-content:flex-end;gap:10px;flex-wrap:wrap">
        <button class="btn" type="button" data-ask="0">${esc(cancel)}</button>
        <button class="btn ${danger ? 'danger' : 'pri'}" type="button" data-ask="1">${esc(ok)}</button>
      </div>`);
    const finish = (value) => { if (done) return; done = true; m.remove(); resolve(value); };
    m.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ask]');
      if (b) finish(b.dataset.ask === '1');
      else if (e.target === m) finish(false);
    });
    new MutationObserver((_, obs) => { if (!m.isConnected) { obs.disconnect(); finish(false); } }).observe(document.body, { childList: true });
    m.querySelector('[data-ask="1"]').focus();
  });
}

async function refreshCredits() {
  try { const c = await api('credits'); $('#credits').textContent = `${c.balance} kredit`; } catch { /* ignore */ }
}
const refreshBell = () => refreshCounts();

// KPI rəqəmləri 0-dan son dəyərə qədər sayılır (yalnız tam ədədlər)
function countUp(root) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  $$('.kpi b, .result-head .big', root).forEach((el) => {
    const end = Number(el.textContent.trim());
    if (!Number.isFinite(end) || !Number.isInteger(end) || end <= 0 || el.children.length) return;
    const t0 = performance.now(); const dur = 700;
    const step = (t) => { const k = Math.min(1, (t - t0) / dur); el.textContent = String(Math.round(end * (1 - (1 - k) ** 3))); if (k < 1) requestAnimationFrame(step); };
    el.textContent = '0';
    requestAnimationFrame(step);
  });
}

// ---------- Auth ----------
function renderAuth(mode = 'login') {
  stopLive();
  $('#topbar').classList.add('hidden');
  $('#view').innerHTML = `
  <div class="auth">
    <div>
      <span class="kicker"><i></i>Reedup AI</span>
      <h1>İşə qəbul üçün süni intellekt köməkçiniz</h1>
      <p class="lead">CV analizi, AI müsahibə, psixometrik testlər, onboarding və performans — bir paneldə, Reedup ATS ilə inteqrasiyada. AI tövsiyə edir, qərarı siz verirsiniz.</p>
      <p class="auth-guide">${mode === 'login' ? 'Hesabınız varsa daxil olun. Yeni şirkət üçün qeydiyyat bölməsini seçin.' : 'Şirkətin adını və əlaqə məlumatlarınızı yazaraq hesab yaradın.'}</p>
      <div class="feat">
        ${['CV analizi və sıralama', 'Namizəd uyğunlaşdırma', 'Yazılı, səsli, video müsahibə', 'Psixometrik testlər', 'HR Assistant', 'Onboarding və performans'].map((t) => `<div><span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></span>${t}</div>`).join('')}
      </div>
      <a class="more-link" href="welcome">Platforma haqqında ətraflı →</a>
    </div>
    <div class="card">
      <div class="seg" style="margin-bottom:6px"><button type="button" data-m="login" class="${mode === 'login' ? 'on' : ''}">Daxil ol</button><button type="button" data-m="register" class="${mode === 'register' ? 'on' : ''}">Şirkət qeydiyyatı</button></div>
      <form id="auth-form">
        ${mode === 'register' ? `<label class="f">Şirkətin adı</label><input type="text" name="company" required maxlength="200">
        <label class="f">Adınız</label><input type="text" name="name" required maxlength="120">` : ''}
        <label class="f">E-poçt</label><input type="email" name="email" required autocomplete="username">
        <label class="f">Şifrə</label><input type="password" name="password" required minlength="8" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}">
        <button class="btn pri block" style="margin-top:18px" type="submit">${mode === 'login' ? 'Daxil ol' : 'Qeydiyyatdan keç'}</button>
      </form>
      ${mode === 'login' ? '<button type="button" class="link-btn" id="forgot" style="margin-top:14px">Şifrəni unutmusunuz?</button>' : ''}
    </div>
  </div>`;
  $$('[data-m]').forEach((b) => b.addEventListener('click', () => renderAuth(b.dataset.m)));
  $('#forgot')?.addEventListener('click', () => renderForgot(() => renderAuth('login')));
  $('#auth-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    busy(e.submitter, async () => { await api(`auth/${mode}`, { method: 'POST', body }); await boot(); });
  });
}

// ---------- Router ----------
const ROUTES = { '': viewOverview, vacancies: viewVacancies, aggregator: viewAggregator, candidates: viewCandidates, matching: viewMatching, interviews: viewInterviews, assistant: viewAssistant, analytics: viewAnalytics, settings: viewSettings, inbox: viewInbox, ...EXT_ROUTES };
const PAGE_GUIDES = {
  '': 'Başlamaq üçün vakansiya yaradın, sonra namizədlərin CV-lərini əlavə edin.',
  vacancies: 'Vəzifənin adını və tələblərini yazın. Hazır mətni yoxlayıb vakansiya kimi saxlayın.',
  aggregator: 'Yalnız rəsmi RSS/API və ya yazılı icazəsi olan mənbə əlavə edin. Gələn elanlar əvvəlcə moderasiyaya düşür.',
  candidates: 'Vakansiyanı seçin, CV fayllarını yükləyin və nəticələri yoxlayın.',
  matching: 'Vakansiyanı seçib uyğun namizədləri tapın. Uyğun olanları vakansiyaya əlavə edin.',
  interviews: 'Namizədi və sual dəstini seçin. Formatı müəyyən edib linki göndərin.',
  assistant: 'Sualınızı yazın və cavabı yoxlayın. Dəyişiklik tələb edən əməliyyatı yalnız təsdiqdən sonra edin.',
  analytics: 'Tarix aralığını seçin və hesabatı nəzərdən keçirin.',
  settings: 'Lazım olan parametri dəyişin, sonra yadda saxlayın.',
  inbox: 'Məktubu seçib oxuyun. Cavab göndərməzdən əvvəl mətni və alıcını yoxlayın.',
  assessments: 'Təsdiqlənmiş testi və namizədi seçin, sonra test linkini yaradıb göndərin.',
  competency: 'Namizədi seçib xəritəni yaradın. Hər nəticənin əsasını təşkil edən sübutları yoxlayın.',
  salary: 'Vakansiya və namizədi seçin. Tövsiyəni daxili əməkhaqqı məlumatları ilə müqayisə edin.',
  references: 'Namizədin razılığını yoxlayın. Referans məlumatlarını daxil edib dəvəti göndərin.',
  automation: 'Qaydanı seçin və aktiv etməzdən əvvəl şərtlərini yoxlayın.',
  employees: 'İşçi profilini açın və məlumatları tamamlayın. Onboarding tapşırıqlarını mərhələlərlə qeyd edin.',
  training: 'Material və ya işçi seçin. Təlimi paylaşmazdan əvvəl məzmunu yoxlayın.',
  performance: 'İşçini və dövrü seçin. Nəticələri yoxlayıb inkişaf addımlarını qeyd edin.',
  exit: 'İşçini seçib müsahibə linki yaradın. Cavabları yalnız icazəli HR üzvləri ilə paylaşın.',
  career: 'İşçini və məqsədini seçin. İnkişaf təkliflərini rəhbərlə birlikdə nəzərdən keçirin.',
  risk: 'Dövrü seçib siqnalları yoxlayın. Hər hansı qərardan əvvəl sübutları nəzərdən keçirin.',
};
function addPageGuide(view, routeName) {
  const pageHero = $('.page-hero', view);
  if (!pageHero) return;
  const guide = document.createElement('aside');
  guide.className = 'page-guide';
  guide.setAttribute('aria-label', 'Bu səhifədə nə etməli');
  guide.innerHTML = `<span class="page-guide-icon" aria-hidden="true">i</span><div><b>Növbəti addım</b><p>${esc(PAGE_GUIDES[routeName] || 'Məlumatları yoxlayın və əsas düymə ilə növbəti addıma keçin.')}</p></div><button class="btn sm" type="button">İlk addıma keç</button>`;
  pageHero.after(guide);
  $('.btn', guide).addEventListener('click', () => {
    const target = [...view.querySelectorAll('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), .btn.pri:not([disabled]), a.btn[href]')]
      .find((element) => element.getClientRects().length);
    if (!target) return;
    target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    target.focus({ preventScroll: true });
  });
}
let routeSeq = 0;
async function route() {
  if (!ME) return;
  if (location.hash.startsWith('#reset=')) return boot();
  const seq = ++routeSeq;
  const [name, ...rest] = location.hash.replace(/^#\/?/, '').split('?')[0].split('/').map(decodeURIComponent);
  $$('#nav > a, #nav .dd-menu a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#/${name}`));
  $$('#nav .dd').forEach((d) => { $('.dd-btn', d).classList.toggle('active', !!$('a.active', d)); d.classList.remove('open'); });
  document.activeElement?.blur?.();
  const fn = ROUTES[name] || viewOverview;
  const view = $('#view');
  view.dataset.section = ROUTES[name] ? (name || 'overview') : 'overview';
  view.classList.remove('enter');
  view.innerHTML = LOADER;
  window.scrollTo(0, 0);
  try { await fn(...rest); } catch (e) { if (seq === routeSeq) view.innerHTML = `<div class="empty"><b>Xəta</b>${esc(e.message)}</div>`; }
  if (seq !== routeSeq) return; // istifadəçi artıq başqa səhifəyə keçib
  addPageGuide(view, name);
  void view.offsetWidth;
  view.classList.add('enter');
  countUp(view);
}
// Başqa səhifəyə keçəndə açıq pəncərələr bağlanır (səhifə yeniləməsində isə qalır)
window.addEventListener('hashchange', () => { $$('.modal-bg').forEach((m) => m.remove()); route(); });

let shellBound = false;
async function boot() {
  const reset = location.hash.match(/^#reset=([A-Za-z0-9_-]{20,})$/)?.[1];
  if (reset) return renderReset(reset, boot);
  try { ME = null; ME = await api('me'); } catch { ME = null; return renderAuth(location.hash === '#register' ? 'register' : 'login'); }
  if (location.hash === '#register') history.replaceState(null, '', '#/');
  if (!shellBound) { bindShell(); shellBound = true; }
  $('#topbar').classList.remove('hidden');
  $('#user-name').textContent = `${ME.user.name} · ${ME.company.name}`;
  $('#user-name-m').textContent = `${ME.user.name} · ${ME.company.name}`;
  $('#credits').textContent = `${ME.company.credits} kredit`;
  $('#aggregator-nav').style.display = ME.user.role === 'owner' ? '' : 'none';
  startLive();
  route();
}
const logout = async () => { stopLive(); await api('auth/logout', { method: 'POST' }); ME = null; document.body.classList.remove('nav-open'); $('#nav-scrim').classList.add('hidden'); renderAuth(); };
$('#logout').addEventListener('click', logout);
$('#logout-m').addEventListener('click', logout);

const canEdit = () => ME?.user?.role !== 'viewer';

// ---------- Test (demo) məlumatları ----------
const DEMO_LABEL = { vacancy: 'vakansiya', candidate: 'namizəd', employee: 'işçi' };
function demoCard(st) {
  const c = st.counts || {};
  return `<div class="card demo-card" id="demo-card"><div class="demo-row">
    <div><h2><span class="ic">🧪</span>Test məlumatları ${st.active ? '<span class="badge y">aktiv</span>' : ''}</h2>
    <p class="small muted" style="margin:0">${st.active
      ? `${Object.entries(c).map(([k, n]) => `${n} ${DEMO_LABEL[k] || k}`).join(' · ')} — "DEMO" kimi işarələnib, e-poçtlar <span class="mono">example.com</span> ünvanındadır (heç kimə məktub getmir). Real məlumata keçəndə bir düymə ilə silin.`
      : 'Real namizəd olmadan test, müsahibə, referans və onboarding-i sınamaq üçün nümunə vakansiya, 8 namizəd və 3 işçi yaradın. AI krediti sərf olunmur.'}</p></div>
    ${canEdit() ? (st.active ? '<button class="btn danger sm" id="demo-clear">Test məlumatlarını sil</button>' : '<button class="btn pri" id="demo-seed">Test məlumatları yarat</button>') : ''}
  </div></div>`;
}
function bindDemo() {
  $('#demo-seed')?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await api('demo', { method: 'POST' }); toast('Test məlumatları yaradıldı'); route(); }));
  $('#demo-clear')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!await ask('Bütün test (DEMO) vakansiya, namizəd və işçilər, onlara bağlı test/müsahibə nəticələri ilə birlikdə silinəcək. Davam edilsin?', { ok: 'Sil', danger: true })) return;
    busy(btn, async () => { const r = await api('demo', { method: 'DELETE' }); toast(`${r.removed} test qeydi silindi`); route(); });
  });
}

// ---------- İcmal ----------
async function viewOverview() {
  const [vacs, cands, ivs, m, actions, demo] = await Promise.all([api('vacancies'), api('candidates'), api('interviews'), api('analytics'), api('assistant/actions'), api('demo')]);
  const pending = actions.filter((a) => a.status === 'pending');
  $('#view').innerHTML = `
  ${hero('✦', 'Reedup AI', 'İşə qəbul <span class="grad">idarə paneli</span>', 'CV-dən təklifə qədər — AI tövsiyə edir, qərarı siz verirsiniz.', `<a class="btn pri" href="#/candidates">CV yüklə →</a>`)}
  ${demo.active || !cands.length ? demoCard(demo) : ''}
  <div class="grid-4">
    <div class="kpi"><small>AI kredit</small><b>${ME.company.credits}</b><span>bu ay istifadə: ${ME.company.month_usage}</span></div>
    <div class="kpi"><small>Açıq vakansiya</small><b>${vacs.filter((v) => v.status === 'open').length}</b><span>cəmi ${vacs.length}</span></div>
    <div class="kpi"><small>Namizəd bazası</small><b>${cands.length}</b><span>${cands.filter((c) => c.best_score != null).length} qiymətləndirilib</span></div>
    <div class="kpi"><small>AI müsahibə</small><b>${ivs.filter((i) => i.status === 'completed').length}</b><span>${ivs.filter((i) => i.status === 'invited' || i.status === 'in_progress').length} gözləmədə</span></div>
  </div>
  <div class="grid-2" style="margin-top:20px">
    <div class="card"><h2><span class="ic">⚡</span>Sürətli addımlar</h2>
      <div class="stack">
        <a class="list-item" href="#/vacancies"><span><b>Vakansiya mətni yarat</b><br><span class="muted small">Vəzifə adı → AZ/EN/RU mətn, ayrı-seçkilik yoxlaması</span></span><span>→</span></a>
        <a class="list-item" href="#/candidates"><span><b>CV-ləri analiz et</b><br><span class="muted small">PDF/DOC/DOCX → 100 ballıq uyğunluq və sıralama</span></span><span>→</span></a>
        <a class="list-item" href="#/interviews"><span><b>AI müsahibə linki göndər</b><br><span class="muted small">Suallar → yazılı müsahibə → avtomatik hesabat</span></span><span>→</span></a>
        <a class="list-item" href="#/assistant"><span><b>HR Assistant-dan soruş</b><br><span class="muted small">"Son 7 gündə müraciət edənləri təhlil et"</span></span><span>→</span></a>
      </div>
    </div>
    <div class="card"><h2><span class="ic">⚠️</span>Risk siqnalları və təsdiqlər</h2>
      ${pending.length ? `<div class="notice g" style="margin-bottom:12px">${pending.length} əməliyyat təsdiqinizi gözləyir — <a href="#/assistant">bax</a></div>` : ''}
      ${m.risks.length ? `<div class="stack">${m.risks.slice(0, 6).map((r) => `<div class="list-item"><span class="small">${esc(r.text)}</span><span class="badge ${r.severity === 'high' ? 'r' : 'y'}">${r.severity === 'high' ? 'yüksək' : 'orta'}</span></div>`).join('')}</div>` : '<div class="empty"><b>Risk yoxdur</b>Gecikən vakansiya və ya mərhələ aşkarlanmadı.</div>'}
    </div>
  </div>`;
  bindDemo();
}

// ---------- Vakansiyalar + JD Generator ----------
async function viewVacancies(openId) {
  const [vacs, templates] = await Promise.all([api('vacancies'), api('vacancies/templates')]);
  $('#view').innerHTML = `
  ${hero('✍️', 'AI Job Description Generator', 'Vakansiya <span class="grad">generatoru</span>', 'Vəzifə adını yazın — AI öhdəlikləri, tələbləri, kompetensiyaları 3 dildə hazırlasın. Əməkhaqqı yalnız daxili məlumatdan hesablanır.', ME.user.role === 'owner' ? '<a class="btn" href="#/aggregator">Xarici mənbələrə bax →</a>' : '')}
  <div class="grid-tool">
    <div class="card">
      <h2><span class="ic">⚙️</span>Əsas məlumatlar</h2>
      <div class="section-label">Hazır şablon</div>
      <div class="chips">${templates.map((t) => `<button type="button" class="chip" data-tpl="${esc(t.key)}">${esc(t.title)}</button>`).join('')}</div>
      <form id="jd-form">
        <label class="f">Vəzifənin adı</label><input type="text" name="title" required placeholder="Məs: Baş mühasib">
        <div class="grid-2"><div><label class="f">Departament</label><input type="text" name="department" placeholder="Maliyyə"></div>
        <div><label class="f">Səviyyə</label><select name="level"><option value="">—</option><option>Junior</option><option>Middle</option><option>Senior</option><option>Rəhbər</option></select></div></div>
        <label class="f">Əlavə qeydlər (istəyə bağlı)</label><textarea name="notes" placeholder="Məs: 1C və MHBS bilikləri vacibdir, hibrid iş rejimi"></textarea>
        <label class="f">Dillər</label>
        <div class="chips" id="jd-langs"><button type="button" class="chip on" data-l="az">AZ</button><button type="button" class="chip" data-l="en">EN</button><button type="button" class="chip" data-l="ru">RU</button></div>
        <button class="btn pri block" style="margin-top:18px" type="submit" ${canEdit() ? '' : 'disabled'}>AI ilə yarat ${cost('jd_generate')}</button>
      </form>
    </div>
    <div class="card" id="jd-result"><div class="empty"><b>Nəticə burada görünəcək</b>Mətn yaradıldıqdan sonra redaktə edib vakansiya kimi saxlaya bilərsiniz.</div></div>
  </div>
  <div class="card" style="margin-top:20px">
    <div class="row between"><h2 style="margin:0"><span class="ic">📋</span>Vakansiyalar</h2><button class="btn sm" id="new-vac" type="button" ${canEdit() ? '' : 'disabled'}>+ Əl ilə əlavə et</button></div>
    <div style="margin-top:14px">${vacs.length ? `<div class="table-wrap"><table><thead><tr><th>Vəzifə</th><th>Departament</th><th>Status</th><th>Müraciət</th><th>Ən yüksək bal</th><th>Yaradılıb</th></tr></thead><tbody>
      ${vacs.map((v) => `<tr class="click" data-vac="${esc(v.id)}"><td><b>${esc(v.title)}</b></td><td>${esc(v.department || '—')}</td><td><span class="badge ${v.status === 'open' ? 'g' : ''}">${esc(v.status)}</span></td><td>${v.applications}</td><td>${scoreBadge(v.top_score)}</td><td>${fmtDate(v.created_at)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty"><b>Hələ vakansiya yoxdur</b>Yuxarıdakı generatorla və ya əl ilə əlavə edin.</div>'}</div>
  </div>`;

  const langs = new Set(['az']);
  $$('#jd-langs .chip').forEach((b) => b.addEventListener('click', () => { b.classList.toggle('on'); b.classList.contains('on') ? langs.add(b.dataset.l) : langs.delete(b.dataset.l); }));
  $$('[data-tpl]').forEach((b) => b.addEventListener('click', () => {
    const t = templates.find((x) => x.key === b.dataset.tpl);
    $('#jd-form [name=title]').value = t.title;
    $('#jd-form [name=department]').value = t.department;
    $('#jd-form [name=notes]').value = `Əsas bacarıqlar: ${t.skills.join(', ')}. Minimum təcrübə: ${t.min_experience_years} il.`;
  }));
  $('#jd-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const body = { ...Object.fromEntries(new FormData(e.target)), languages: [...langs] };
    busy(e.submitter, async () => renderJD(await api('vacancies/generate', { method: 'POST', body }), body));
  });
  $('#new-vac').addEventListener('click', () => vacancyEditor({}));
  $$('[data-vac]').forEach((tr) => tr.addEventListener('click', () => vacancyDetail(tr.dataset.vac)));
  if (openId && vacs.some((v) => v.id === openId)) vacancyDetail(openId);
}

// Crawler mənbəsinin son işləməsi: nə vaxt, neçə elan tapıldı, neçəsi yeni, xəta varsa nə
const fmtDateTime = (d) => (d ? new Date(d.includes('T') ? d : d.replace(' ', 'T') + 'Z').toLocaleString('az-AZ', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const CRAWL_RUN_STATUS = { ok: ['uğurlu', 'g'], partial: ['qismən', 'y'], running: ['gedir…', 'y'], error: ['xəta', 'r'], stopped: ['dayandı', 'r'], skipped: ['ötürüldü', ''] };
function crawlRunCell(r) {
  if (!r) return '<span class="small muted">hələ işləməyib</span>';
  const st = CRAWL_RUN_STATUS[r.status] || [r.status, ''];
  const when = fmtDateTime(r.finished_at || r.started_at);
  const counts = r.status === 'skipped' ? '' : `<br><span class="small">${r.listed} tapıldı · ${r.created} yeni · ${r.updated} yeniləndi${r.closed ? ` · ${r.closed} bağlandı` : ''}</span>`;
  const note = r.note && r.status !== 'ok' ? `<br><span class="small muted">${esc(r.note)}</span>` : '';
  return `<span class="badge ${st[1]}">${esc(st[0])}</span> <span class="small muted">${esc(when)}</span>${counts}${note}`;
}

async function viewAggregator() {
  if (ME.user.role !== 'owner') {
    $('#view').innerHTML = '<div class="empty"><b>İcazə yoxdur</b>Vakansiya mənbələrini yalnız şirkət sahibi idarə edə bilər.</div>';
    return;
  }
  const data = await api('aggregator');
  const fieldMap = {
    id: 'id', title: 'title', employer: 'company', location: 'location', employment_type: 'employment_type',
    description: 'description', url: 'url', published_at: 'published_at', salary_min: 'salary_min',
    salary_max: 'salary_max', currency: 'currency',
  };
  $('#view').innerHTML = `
  ${hero('↗', 'Authorized feeds · review before publish', 'Vakansiya <span class="grad">aqreqatoru</span>', 'Rəsmi RSS/Atom və ya icazəli JSON API axınlarını əlavə edin. İdxal olunan elanlar ictimai lentə çıxmazdan əvvəl təsdiqlənir.')}
  <div class="notice" style="margin-bottom:18px"><b>Mənbə hüquqları</b><br>robots.txt-də icazə olması kontenti yenidən dərc etmək hüququ demək deyil. Yalnız rəsmi RSS/API və ya yazılı icazə ilə qoşun. CAPTCHA, login və anti-bot məhdudiyyətləri keçilmir. API açarının dəyərini yox, yalnız serverdəki env dəyişəninin adını qeyd edin. LinkedIn mənbə kimi qoşulmur.<br><span class="small">Partnyor serverləri elanları <code>POST /api/v1/jobs</code> ilə göndərə bilər; onlar moderasiyaya düşür və icazə sübutu yoxlanmalıdır. Mərkəzi Reedup lenti üçün ayrılmış inteqrasiya şirkətinin API açarı ilə <code>GET /api/v1/jobs</code> çağırın; açarı brauzerdə saxlamayın.</span></div>
  <div class="grid-4">
    <div class="kpi"><small>Moderasiya gözləyir</small><b>${data.counts.pending}</b><span>təsdiq olunmamış elan</span></div>
    <div class="kpi"><small>İctimai lentdə</small><b>${data.counts.approved}</b><span>aktiv elan</span></div>
    <div class="kpi"><small>Mənbələr</small><b>${data.sources.length}</b><span>${data.sources.filter((s) => s.enabled).length} aktiv</span></div>
    <div class="kpi"><small>İcazə</small><b>${data.sources.filter((s) => s.rights_confirmed).length}</b><span>təsdiq qeydi olan mənbə</span></div>
  </div>
  <div class="grid-tool" style="margin-top:20px">
    <section class="card">
      <h2><span class="ic">🔌</span>Rəsmi axın qoş</h2>
      <p class="small muted">Mənbə domeni əvvəlcədən məhdudlaşdırılıb. Feed URL-si həmin domenin HTTPS ünvanı olmalıdır. Təsdiqiniz olmadan kollektor işləmir.</p>
      <form id="agg-source-form">
        <label class="f">Vakansiya saytı</label>
        <select name="source_key" required><option value="">Mənbə seçin</option>${data.catalog.filter((s) => !s.restricted).map((s) => `<option value="${esc(s.key)}">${esc(s.name)} — ${esc(s.website)}</option>`).join('')}${data.catalog.some((s) => s.restricted) ? `<optgroup label="Yalnız yazılı icazə ilə (şərtləri avtomatik toplamanı qadağan edir)">${data.catalog.filter((s) => s.restricted).map((s) => `<option value="${esc(s.key)}">${esc(s.name)} — yalnız yazılı icazə ilə</option>`).join('')}</optgroup>` : ''}</select>
        <div class="notice hidden" id="agg-source-restriction" style="margin-top:8px"></div>
        <label class="f">Rəsmi feed/API URL</label><input type="url" name="feed_url" required placeholder="https://jobsearch.az/feed.xml">
        <div class="grid-2"><div><label class="f">Format</label><select name="feed_format"><option value="rss">RSS</option><option value="atom">Atom</option><option value="json">JSON API</option></select></div>
        <div><label class="f">Yoxlama intervalı (dəqiqə)</label><input type="number" name="poll_interval_min" min="15" max="1440" value="360" required></div></div>
        <label class="f">İstifadə şərtləri / icazə səhifəsi</label><input type="url" name="terms_url" required placeholder="https://jobsearch.az/terms">
        <label class="f">İcazə əsası</label><select name="rights_basis" required><option value="official_rss">Rəsmi RSS şərtləri icazə verir</option><option value="official_api">Rəsmi API müqaviləsi</option><option value="written_permission">Yazılı tərəfdaşlıq/icazə</option></select>
        <label class="f">İcazə qeydi (məs: müqavilə/şərtin bölməsi)</label><textarea name="rights_note" required minlength="12" maxlength="1000" placeholder="İcazəni təsdiqləyən qeyd və ya müqavilə istinadı"></textarea>
        <details style="margin-top:10px"><summary class="small">JSON API konfiqurasiyası</summary>
          <label class="f">API açarı üçün env dəyişəninin adı</label><input name="api_key_env" maxlength="80" placeholder="JOB_FEED_BOSS_API_TOKEN">
          <label class="f">JSON sahə xəritəsi</label><textarea name="field_map" style="min-height:110px">${esc(JSON.stringify(fieldMap, null, 2))}</textarea>
          <p class="small muted">API cavabı array, jobs, items və ya data.jobs/data.items olmalıdır. Sirr dəyərini bu formaya yazmayın.</p>
        </details>
        <label class="check"><input type="checkbox" name="enabled"> Yadda saxladıqdan sonra kollektor aktiv olsun</label>
        <label class="check"><input type="checkbox" name="rights_confirmed" required> Bu axını götürmək və seçilmiş sahələri Reedup-da göstərmək üçün icazəm var.</label>
        <div class="row" style="margin-top:14px"><button class="btn pri" id="agg-source-save" type="submit">Mənbəni əlavə et</button><button class="btn hidden" id="agg-source-cancel" type="button">Dəyişikliyi ləğv et</button></div>
      </form>
    </section>
    <section class="card">
      <h2><span class="ic">📡</span>Mənbə vəziyyəti</h2>
      ${data.sources.length ? `<div class="stack">${data.sources.map((s) => `<div class="list-item" style="align-items:flex-start"><span><b>${esc(s.name)}</b> <span class="badge ${s.enabled ? 'g' : 'y'}">${s.enabled ? 'aktiv' : 'dayandırılıb'}</span><br><span class="small muted">${esc(s.feed_format.toUpperCase())} · ${s.linked_jobs} elan · son yoxlama: ${fmtDate(s.last_attempt_at)}</span>${s.last_error ? `<br><span class="small" style="color:var(--red,#c45b64)">${esc(s.last_error)}</span>` : ''}</span><span class="row"><button class="btn sm" type="button" data-edit-source="${esc(s.id)}">Düzəliş</button><button class="btn sm" type="button" data-run-source="${esc(s.id)}" ${s.enabled ? '' : 'disabled'}>İndi yoxla</button>${s.enabled ? `<button class="btn sm danger" type="button" data-disable-source="${esc(s.id)}">Dayandır</button>` : ''}</span></div>`).join('')}</div>` : '<div class="empty"><b>Hələ mənbə yoxdur</b>Yalnız icazəli RSS/API axınını əlavə edin.</div>'}
      ${data.runs.length ? `<h3 style="margin-top:22px">Son icralar</h3><div class="table-wrap"><table><thead><tr><th>Mənbə</th><th>Nəticə</th><th>Vaxt</th></tr></thead><tbody>${data.runs.slice(0, 8).map((r) => `<tr><td>${esc(r.source_key)}</td><td><span class="badge ${r.status === 'succeeded' ? 'g' : r.status === 'failed' ? 'r' : ''}">${esc(r.status)}</span> ${r.imported_count} yeni · ${r.updated_count} yeniləndi</td><td>${fmtDate(r.started_at)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    </section>
  </div>
  <section class="card" style="margin-top:20px">
    <div class="row between"><h2 style="margin:0"><span class="ic">🛡️</span>Moderasiya növbəsi</h2><span class="badge y">${data.counts.pending} gözləyir</span></div>
    ${data.jobs.length ? `<div class="table-wrap" style="margin-top:14px"><table><thead><tr><th>Vakansiya</th><th>Yer</th><th>Mənbə və icazə</th><th>Tarix</th><th>Əməl</th></tr></thead><tbody>${data.jobs.map((j) => `<tr><td><b>${esc(j.title)}</b>${j.origin === 'crawler' ? ' <span class="badge">toplayıcı</span>' : ''}${j.origin === 'crawler' && !j.ai_allowed ? ' <span class="badge y" title="Mənbə AI analizinə icazə vermir">AI yox</span>' : ''}<br><span class="small muted">${esc(j.employer || '')}</span></td><td>${esc(j.location || '—')}</td><td>${j.source_url ? `<a href="${esc(j.source_url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(j.source_name || 'Aç')}</a>` : esc(j.source_name || '—')}${j.terms_url ? `<br><a href="${esc(j.terms_url)}" target="_blank" rel="noopener noreferrer nofollow">İcazə şərtləri</a>` : ''}${j.rights_note ? `<br><span class="small muted">${esc(j.rights_note)}</span>` : ''}</td><td>${fmtDate(j.published_at)}</td><td><span class="row"><button class="btn sm pri" type="button" data-moderate="${esc(j.id)}" data-status="approved">Təsdiqlə</button><button class="btn sm danger" type="button" data-moderate="${esc(j.id)}" data-status="rejected">Rədd et</button></span></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>Gözləyən elan yoxdur</b>Yeni mənbədən və ya partnyor API-dən gələn elanlar burada görünəcək.</div>'}
  </section>`;
  const crawler = data.crawler || { sources: [] };
  const CRAWL_STATUS = { active: ['aktiv', 'g'], paused_tos: ['şərtlər qadağan edir', 'r'], paused_robots: ['robots.txt bağlayıb', 'r'], paused_blocked: ['sayt blokladı', 'y'], paused_error: ['xətalar', 'y'], opt_out: ['sayt imtina edib', 'r'], disabled: ['söndürülüb', ''] };
  $('#view').insertAdjacentHTML('beforeend', `
  <section class="card" style="margin-top:20px">
    <div class="row between"><h2 style="margin:0"><span class="ic">🕷️</span>Avtomatik toplayıcı (crawler)</h2><span class="row"><span class="badge ${crawler.running ? 'y' : crawler.enabled ? 'g' : 'y'}">${crawler.running ? 'toplama gedir…' : crawler.enabled ? `hər gün ${String(crawler.hourBaku).padStart(2, '0')}:00-dan sonra` : 'serverdə söndürülüb'}</span>${crawler.enabled && crawler.linked ? `<button class="btn sm pri" type="button" id="crawler-run" ${crawler.running ? 'disabled' : ''}>${crawler.running ? 'Toplanır…' : 'İndi topla'}</button>` : ''}</span></div>
    ${crawler.totals ? `<p class="small" style="margin:8px 0 0">Son toplama: <b>${crawler.lastStartedAt ? fmtDateTime(crawler.lastStartedAt) : 'hələ olmayıb'}</b> · Bazada aktiv vakansiya: <b>${crawler.totals.active_jobs}</b> · Moderasiya gözləyir: <b>${crawler.totals.pending}</b> · Lentdə: <b>${crawler.totals.approved}</b></p>` : ''}
    <p class="small muted">Yalnız robots.txt və istifadə şərtləri icazə verən açıq saytlardan toplanır. Elanlar burada moderasiyaya düşür; ictimai lentdə qısa çıxarış və mənbə linki göstərilir. Şərtləri qadağan edən saytlar avtomatik dayandırılır.</p>
    ${!crawler.linked && crawler.claimable ? '<div class="notice" style="margin:10px 0"><b>Toplanan vakansiyalar hələ heç bir şirkətə bağlı deyil.</b><br>Bağlasanız, onlar bu şirkətin moderasiya növbəsinə düşəcək.<div class="row" style="margin-top:10px"><button class="btn pri" type="button" id="crawler-claim">Toplanan elanları bu şirkətə bağla</button></div></div>' : ''}
    ${!crawler.linked && !crawler.claimable && crawler.sources.length ? '<div class="notice" style="margin:10px 0">Toplanan vakansiyalar başqa şirkətə bağlıdır (CRAWLER_COMPANY_ID).</div>' : ''}
    ${crawler.sources.length ? `<div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Mənbə</th><th>Vəziyyət</th><th>Aktiv elan</th><th>Son işləmə</th><th>Gözləyən</th></tr></thead><tbody>${crawler.sources.map((s) => { const st = CRAWL_STATUS[s.status] || [s.status, '']; return `<tr><td><b>${esc(s.name)}</b>${s.ai_allowed ? '' : ' <span class="badge y" title="Sayt AI istifadəsinə icazə vermir">AI yox</span>'}</td><td><span class="badge ${st[1]}" title="${esc(s.status_reason || '')}">${esc(st[0])}</span>${s.status !== 'active' && s.status_reason ? `<br><span class="small muted">${esc(s.status_reason)}</span>` : ''}${s.last_error ? `<br><span class="small" style="color:var(--red,#c45b64)">${esc(s.last_error)}</span>` : ''}</td><td>${s.active_postings}</td><td>${crawlRunCell(s.last_run)}</td><td>${s.pending_jobs ? `<span class="row"><button class="btn sm pri" type="button" data-bulk-source="${esc(s.id)}" data-status="approved">Hamısını təsdiqlə (${s.pending_jobs})</button><button class="btn sm danger" type="button" data-bulk-source="${esc(s.id)}" data-status="rejected">Rədd et</button></span>` : '—'}</td></tr>`; }).join('')}</tbody></table></div>` : '<div class="empty"><b>Toplayıcı hələ işləməyib</b>Serverdə CRAWLER_ENABLED=true olduqda ilk işləmədən sonra mənbələr burada görünəcək.</div>'}
  </section>
  <section class="card" style="margin-top:20px">
    <div class="row between"><h2 style="margin:0"><span class="ic">✓</span>İctimai lentdəki elanlar</h2><span class="badge g">${data.approvedJobs.length} təsdiqlənib</span></div>
    ${data.approvedJobs.length ? `<div class="table-wrap" style="margin-top:14px"><table><thead><tr><th>Vakansiya</th><th>Yer</th><th>Mənbə</th><th>Tarix</th><th></th></tr></thead><tbody>${data.approvedJobs.map((j) => `<tr><td><b>${esc(j.title)}</b><br><span class="small muted">${esc(j.employer || '')}</span></td><td>${esc(j.location || '—')}</td><td>${j.source_url ? `<a href="${esc(j.source_url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(j.source_name || 'Aç')}</a>` : esc(j.source_name || '—')}</td><td>${fmtDate(j.published_at)}</td><td><button class="btn sm danger" type="button" data-moderate="${esc(j.id)}" data-status="removed">Lentdən çıxar</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><b>İctimai elan yoxdur</b>Təsdiqlənmiş vakansiyalar burada görünəcək.</div>'}
  </section>`);

  const form = $('#agg-source-form');
  const saveButton = $('#agg-source-save');
  const cancelButton = $('#agg-source-cancel');
  // Şərtləri avtomatik toplamanı qadağan edən sayt seçiləndə yalnız "yazılı icazə" əsası qalır
  const restrictionBox = $('#agg-source-restriction');
  const syncRestriction = () => {
    const entry = data.catalog.find((s) => s.key === form.elements.source_key.value);
    const restricted = Boolean(entry?.restricted);
    restrictionBox.classList.toggle('hidden', !restricted);
    restrictionBox.innerHTML = restricted
      ? `<b>${esc(entry.name)}: yalnız yazılı icazə ilə.</b><br>${esc(entry.restriction_note || '')}.${entry.terms_url ? ` <a href="${esc(entry.terms_url)}" target="_blank" rel="noopener noreferrer">Şərtlər</a>` : ''}<br>Saytla yazılı tərəfdaşlıq müqaviləniz yoxdursa, bu mənbəni qoşmayın.`
      : '';
    for (const option of form.elements.rights_basis.options) option.disabled = restricted && option.value !== 'written_permission';
    if (restricted) form.elements.rights_basis.value = 'written_permission';
  };
  form.elements.source_key.addEventListener('change', syncRestriction);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    body.enabled = form.elements.enabled.checked;
    body.rights_confirmed = form.elements.rights_confirmed.checked;
    try { body.field_map = JSON.parse(body.field_map || '{}'); } catch { toast('JSON sahə xəritəsi düzgün deyil', true); return; }
    const editingId = form.dataset.sourceId;
    busy(event.submitter, async () => {
      await api(editingId ? `aggregator/sources/${editingId}` : 'aggregator/sources', { method: editingId ? 'PUT' : 'POST', body });
      toast(editingId ? 'Mənbə yeniləndi' : 'Mənbə əlavə edildi');
      route();
    });
  });
  cancelButton.addEventListener('click', () => route());
  $$('[data-edit-source]').forEach((button) => button.addEventListener('click', () => {
    const source = data.sources.find((item) => item.id === button.dataset.editSource);
    if (!source) return;
    form.dataset.sourceId = source.id;
    for (const key of ['source_key', 'feed_url', 'feed_format', 'terms_url', 'rights_basis', 'rights_note', 'poll_interval_min', 'api_key_env']) {
      form.elements[key].value = source[key] ?? '';
    }
    syncRestriction();
    form.elements.field_map.value = JSON.stringify(source.field_map, null, 2);
    form.elements.enabled.checked = source.enabled;
    form.elements.rights_confirmed.checked = source.rights_confirmed;
    saveButton.textContent = 'Dəyişiklikləri saxla';
    cancelButton.classList.remove('hidden');
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  $$('[data-run-source]').forEach((button) => button.addEventListener('click', () => busy(button, async () => {
    const result = await api(`aggregator/sources/${button.dataset.runSource}/run`, { method: 'POST' });
    toast(`Axın yoxlanıldı: ${result.imported} yeni, ${result.updated} yeniləndi, ${result.skipped} ötürüldü`);
    route();
  })));
  $$('[data-disable-source]').forEach((button) => button.addEventListener('click', async () => {
    if (!await ask('Mənbə dayandırılacaq və onun elanları ictimai lentdən çıxacaq. Davam edilsin?', { ok: 'Dayandır', danger: true })) return;
    busy(button, async () => { await api(`aggregator/sources/${button.dataset.disableSource}`, { method: 'DELETE' }); toast('Mənbə dayandırıldı'); route(); });
  }));
  $('#crawler-run')?.addEventListener('click', (event) => busy(event.currentTarget, async () => {
    await api('aggregator/crawler/run', { method: 'POST' });
    toast('Toplama başladı. Bir neçə dəqiqə çəkir — nəticə bu cədvəldə görünəcək.');
    route();
  }));
  if (crawler.running) setTimeout(() => { if (location.hash === '#/aggregator') route(); }, 30000);
  $('#crawler-claim')?.addEventListener('click', (event) => busy(event.currentTarget, async () => {
    const result = await api('aggregator/crawler/claim', { method: 'POST' });
    toast(`Bağlandı: ${result.published?.created ?? 0} elan moderasiya növbəsinə əlavə edildi`);
    route();
  }));
  $$('[data-bulk-source]').forEach((button) => button.addEventListener('click', async () => {
    const approve = button.dataset.status === 'approved';
    if (!await ask(approve ? 'Bu mənbədən gözləyən bütün elanlar ictimai lentə çıxacaq. Davam edilsin?' : 'Bu mənbədən gözləyən bütün elanlar rədd ediləcək. Davam edilsin?', approve ? { ok: 'Təsdiqlə' } : { ok: 'Rədd et', danger: true })) return;
    busy(button, async () => {
      const result = await api('aggregator/crawler/bulk-moderation', { method: 'POST', body: { source: button.dataset.bulkSource, status: button.dataset.status } });
      toast(`${result.changed} elan ${approve ? 'təsdiqləndi' : 'rədd edildi'}`);
      route();
    });
  }));
  $$('[data-moderate]').forEach((button) => button.addEventListener('click', () => busy(button, async () => {
    await api(`aggregator/jobs/${button.dataset.moderate}/moderation`, { method: 'PUT', body: { status: button.dataset.status } });
    toast(button.dataset.status === 'approved' ? 'Elan ictimai lentə əlavə edildi' : button.dataset.status === 'removed' ? 'Elan lentdən çıxarıldı' : 'Elan rədd edildi');
    route();
  })));
}

function renderJD(jd, input) {
  let cur = 0;
  const draw = () => {
    const v = jd.versions[cur];
    $('#jd-result').innerHTML = `
      <div class="row between"><h2 style="margin:0"><span class="ic">📝</span>${esc(v.title)}</h2>
        <div class="seg">${jd.versions.map((x, i) => `<button type="button" data-i="${i}" class="${i === cur ? 'on' : ''}">${x.language.toUpperCase()}</button>`).join('')}</div></div>
      ${jd.bias_flags.length ? `<div class="notice" style="margin-top:12px"><b>Ayrı-seçkilik riski:</b><ul class="clean">${jd.bias_flags.map((f) => `<li>"${esc(f.phrase)}" — ${esc(f.issue)}. ${esc(f.suggestion)}</li>`).join('')}</ul></div>` : '<div class="notice g" style="margin-top:12px">✓ Ayrı-seçkilik yaradan ifadə aşkarlanmadı</div>'}
      <p>${esc(v.summary)}</p>
      <h3>Vəzifə öhdəlikləri</h3><ul class="clean">${v.responsibilities.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <h3>Tələblər</h3><ul class="clean">${v.requirements.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <h3>Təhsil və təcrübə</h3><p class="small">${esc(v.education)}<br>${esc(v.experience)}</p>
      <h3>Kompetensiyalar</h3><div class="chips">${v.competencies.map((x) => `<span class="badge g">${esc(x)}</span>`).join('')}</div>
      <h3>Bacarıqlar</h3><div class="chips">${v.skills.map((x) => `<span class="badge">${esc(x)}</span>`).join('')}</div>
      ${v.benefits.length ? `<h3>Təkliflər</h3><ul class="clean">${v.benefits.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      <h3>Əməkhaqqı intervalı</h3>
      ${jd.salary.available ? `<div class="result-head"><div class="big">${jd.salary.min}–${jd.salary.max} ₼</div><span class="muted small">${esc(jd.salary.basis)} · nümunə: ${jd.salary.sample_size}</span></div>` : `<div class="notice">${esc(jd.salary.note)}</div>`}
      <button class="btn pri block" style="margin-top:18px" id="jd-save" type="button">Vakansiya kimi saxla →</button>`;
    $$('#jd-result [data-i]').forEach((b) => b.addEventListener('click', () => { cur = Number(b.dataset.i); draw(); }));
    $('#jd-save').addEventListener('click', () => vacancyEditor({
      title: v.title, department: input.department,
      description: [v.summary, '', 'Öhdəliklər:', ...v.responsibilities.map((x) => `• ${x}`), '', 'Təkliflər:', ...v.benefits.map((x) => `• ${x}`)].join('\n'),
      requirements: v.requirements, skills: v.skills, education: v.education, min_experience_years: jd.min_experience_years,
      salary_min: jd.salary.available ? jd.salary.min : '', salary_max: jd.salary.available ? jd.salary.max : '',
    }));
  };
  draw();
}

function vacancyEditor(v) {
  const m = modal(`
    <div class="modal-head"><h2>${v.id ? 'Vakansiyanı redaktə et' : 'Yeni vakansiya'}</h2><button class="x" data-close>×</button></div>
    <form id="vac-form">
      <label class="f">Vəzifə</label><input type="text" name="title" required value="${esc(v.title)}">
      <div class="grid-2"><div><label class="f">Departament</label><input type="text" name="department" value="${esc(v.department)}"></div><div><label class="f">Yer</label><input type="text" name="location" value="${esc(v.location)}"></div></div>
      <label class="f">Təsvir</label><textarea name="description" style="min-height:160px">${esc(v.description)}</textarea>
      <label class="f">Tələblər (hər sətirdə bir)</label><textarea name="requirements">${esc((v.requirements || []).join('\n'))}</textarea>
      <label class="f">Bacarıqlar (vergüllə)</label><input type="text" name="skills" value="${esc((v.skills || []).join(', '))}">
      <div class="grid-3"><div><label class="f">Min. təcrübə (il)</label><input type="number" step="0.5" min="0" name="min_experience_years" value="${esc(v.min_experience_years)}"></div>
      <div><label class="f">Maaş min (₼)</label><input type="number" min="0" name="salary_min" value="${esc(v.salary_min)}"></div><div><label class="f">Maaş max (₼)</label><input type="number" min="0" name="salary_max" value="${esc(v.salary_max)}"></div></div>
      <div class="grid-2"><div><label class="f">Təhsil</label><input type="text" name="education" value="${esc(v.education)}"></div><div><label class="f">Dillər (vergüllə)</label><input type="text" name="languages" value="${esc((v.languages || []).join(', '))}"></div></div>
      <label class="f">Status</label><select name="status">${['open', 'draft', 'paused', 'closed'].map((s) => `<option ${v.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <button class="btn pri block" style="margin-top:18px" type="submit">Yadda saxla</button>
    </form>`);
  $('#vac-form', m).addEventListener('submit', (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    body.requirements = body.requirements.split('\n');
    busy(e.submitter, async () => {
      const bias = await api('vacancies/bias-check', { method: 'POST', body: { text: `${body.title}\n${body.description}\n${body.requirements.join('\n')}` } });
      if (bias.flags.length && !await ask(`Diqqət — ayrı-seçkilik riski:\n${bias.flags.map((f) => `• "${f.phrase}" — ${f.issue}`).join('\n')}\n\nYenə də saxlanılsın?`)) return;
      await api(v.id ? `vacancies/${v.id}` : 'vacancies', { method: v.id ? 'PUT' : 'POST', body });
      m.remove(); toast('Vakansiya saxlanıldı'); route();
    });
  });
}

async function vacancyDetail(vid) {
  const [v, ranking] = await Promise.all([api(`vacancies/${vid}`), api(`vacancies/${vid}/ranking`)]);
  const m = modal(`
    <div class="modal-head"><div><h2>${esc(v.title)}</h2><span class="muted small">${esc(v.department || '')} · ${esc(v.status)}</span></div><button class="x" data-close>×</button></div>
    <div class="row"><button class="btn sm" id="vd-edit" ${canEdit() ? '' : 'disabled'}>Redaktə</button><a class="btn sm" href="#/matching/${esc(v.id)}" data-close>Bazadan uyğun namizəd tap</a><a class="btn sm" href="#/interviews/${esc(v.id)}" data-close>Müsahibə sualları</a></div>
    <h3 style="margin-top:18px">AI CV sıralaması</h3>
    ${ranking.length ? `<div class="table-wrap"><table><thead><tr><th>#</th><th>Namizəd</th><th>Bal</th><th>Mərhələ</th><th>Çatışmayan</th></tr></thead><tbody>
      ${ranking.map((r, i) => `<tr class="click" data-cand="${esc(r.candidate_id)}"><td>${i + 1}</td><td><b>${esc(r.full_name || '—')}</b>${r.duplicate_of ? ' <span class="badge y">dublikat</span>' : ''}</td><td>${scoreBadge(r.score)}</td><td>${r.stage ? esc(STAGE[r.stage]) : '—'}</td><td class="small">${esc(r.missing_skills.slice(0, 3).join(', '))}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty"><b>Hələ qiymətləndirmə yoxdur</b>CV analizi bölməsində bu vakansiya üçün CV yükləyin.</div>'}`);
  $('#vd-edit', m).addEventListener('click', () => { m.remove(); vacancyEditor(v); });
  $$('[data-cand]', m).forEach((tr) => tr.addEventListener('click', () => { m.remove(); candidateDetail(tr.dataset.cand, vid); }));
}

// ---------- CV analizi ----------
async function viewCandidates(openId) {
  const [vacs, cands] = await Promise.all([api('vacancies?status=open'), api('candidates')]);
  // Bildirişdən gələn link (#/candidates/<id>) namizəd kartını birbaşa açır
  if (openId) setTimeout(() => candidateDetail(openId).catch((e) => toast(e.message, true)), 0);
  $('#view').innerHTML = `
  ${hero('📄', 'AI CV Scoring & Analysis', 'CV <span class="grad">analizi</span>', 'PDF, DOC, DOCX — avtomatik strukturlaşdırma, dublikat aşkarlama və vakansiyaya 100 ballıq uyğunluq.')}
  <div class="grid-tool">
    <div class="card">
      <h2><span class="ic">⬆️</span>CV yüklə</h2>
      <form id="up-form">
        <label class="f">Vakansiya (qiymətləndirmə üçün)</label>
        <select name="vacancy_id"><option value="">— yalnız bazaya əlavə et —</option>${vacs.map((v) => `<option value="${esc(v.id)}">${esc(v.title)}</option>`).join('')}</select>
        <label class="f">Mənbə</label>
        <div class="seg" id="src">${['upload', 'email', 'referral', 'linkedin', 'other'].map((s, i) => `<button type="button" data-s="${s}" class="${i === 0 ? 'on' : ''}">${{ upload: 'Yükləmə', email: 'E-poçt', referral: 'Tövsiyə', linkedin: 'LinkedIn', other: 'Digər' }[s]}</button>`).join('')}</div>
        <label class="f">Fayllar (maks. 20)</label>
        <label class="drop" id="drop"><input type="file" name="files" multiple accept=".pdf,.doc,.docx,.txt" hidden><b>Faylları buraya atın və ya seçin</b><span class="muted small">PDF · DOC · DOCX · TXT, hər biri ≤ ${10} MB</span><span id="file-count" class="badge g hidden"></span></label>
        <label class="check"><input type="checkbox" name="consent_processing" value="true" required> Namizədlərin şəxsi məlumatlarının işə qəbul məqsədilə emalına razılıq alınıb.</label>
        <label class="check"><input type="checkbox" name="consent_matching" value="true"> Namizədlər digər vakansiyalara uyğunlaşdırılmağa razıdır.</label>
        <button class="btn pri block" style="margin-top:18px" type="submit" ${canEdit() ? '' : 'disabled'}>Analiz et ${cost('cv_score')}<span class="small" style="opacity:.8">/ CV</span></button>
      </form>
    </div>
    <div class="card" id="up-result"><div class="empty"><b>Nəticələr burada görünəcək</b>Hər CV üçün bal, dublikat statusu və təhlil.</div></div>
  </div>
  <div class="card" style="margin-top:20px">
    <div class="row between"><h2 style="margin:0"><span class="ic">👥</span>Namizəd bazası (${cands.length})</h2><input type="text" id="cand-q" placeholder="Ad, bacarıq, vəzifə…" style="max-width:280px"></div>
    <div id="cand-table" style="margin-top:14px"></div>
  </div>`;

  const drawTable = (list) => {
    $('#cand-table').innerHTML = list.length ? `<div class="table-wrap"><table><thead><tr><th>Namizəd</th><th>Başlıq</th><th>Təcrübə</th><th>Ən yüksək bal</th><th>Müraciət</th><th>Status</th><th>Əlavə edilib</th></tr></thead><tbody>
      ${list.map((c) => `<tr class="click" data-cand="${esc(c.id)}"><td><b>${esc(c.full_name || '—')}</b><br><span class="muted small">${esc(c.email || '')}</span></td><td>${esc(c.headline || '—')}</td><td>${c.total_experience_years ?? '—'} il</td><td>${scoreBadge(c.best_score)}</td><td>${c.applications}</td>
      <td>${c.parse_status === 'ok' ? (c.duplicate_of ? '<span class="badge y">dublikat</span>' : '<span class="badge g">emal olunub</span>') : `<span class="badge r">${esc(c.parse_status)}</span>`}</td><td>${fmtDate(c.created_at)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty"><b>Namizəd yoxdur</b>CV yükləyərək bazanı yaradın.</div>';
    $$('#cand-table [data-cand]').forEach((tr) => tr.addEventListener('click', () => candidateDetail(tr.dataset.cand)));
  };
  drawTable(cands);
  let t;
  $('#cand-q').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(async () => drawTable(await api(`candidates?q=${encodeURIComponent(e.target.value)}`)), 250); });

  let source = 'upload';
  $$('#src button').forEach((b) => b.addEventListener('click', () => { $$('#src button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); source = b.dataset.s; }));
  const input = $('#drop input');
  const showCount = () => { const n = input.files.length; $('#file-count').textContent = `${n} fayl seçildi`; $('#file-count').classList.toggle('hidden', !n); };
  input.addEventListener('change', showCount);
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => { input.files = e.dataTransfer.files; showCount(); });

  $('#up-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!input.files.length) return toast('Fayl seçin', true);
    const fd = new FormData(e.target);
    fd.set('source', source);
    const files = [...input.files];
    // Fayllar 4-lük qruplarla göndərilir: hər sorğu qısa olur (server vaxt limitinə düşmür) və irəliləyiş görünür
    const BATCH = 4;
    busy(e.submitter, async () => {
      const results = [];
      const t0 = Date.now();
      const draw = () => {
        const done = results.length;
        const pct = Math.round((done / files.length) * 100);
        const left = done ? Math.round(((Date.now() - t0) / done) * (files.length - done) / 1000) : null;
        $('#up-result').innerHTML = `<h2><span class="ic">⏳</span>Emal olunur</h2>
          <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${files.length}" aria-valuenow="${done}">
            <div class="ptop"><span>CV oxunur və qiymətləndirilir</span><b>${done} / ${files.length}</b></div>
            <div class="pbar"><i style="width:${pct}%"></i></div>
            <div class="muted small">${left != null && done < files.length ? `Təxminən ${left} san qalıb` : 'Başlayır…'}</div>
          </div>`;
      };
      draw();
      for (let i = 0; i < files.length; i += BATCH) {
        const part = new FormData();
        for (const [k, v] of fd.entries()) if (k !== 'files') part.append(k, v);
        files.slice(i, i + BATCH).forEach((f) => part.append('files', f, f.name));
        try {
          const r = await api('candidates/upload', { method: 'POST', form: part });
          results.push(...r.results);
          // Kredit/limit bitibsə qalan qrupları göndərmirik
          if (r.results.some((x) => !x.ok && /kredit|limit|konfiqurasiya/i.test(x.error || ''))) {
            files.slice(i + BATCH).forEach((f) => results.push({ file: f.name, ok: false, error: 'Göndərilmədi: kredit və ya limit bitib' }));
            break;
          }
        } catch (err) {
          files.slice(i, i + BATCH).forEach((f) => results.push({ file: f.name, ok: false, error: err.message }));
        }
        draw();
      }
      $('#up-result').innerHTML = `<h2><span class="ic">✓</span>Nəticələr <span class="badge g">${results.filter((r) => r.ok).length}/${results.length}</span></h2><div class="stack">${results.map((r) => `
        <div class="list-item">${r.ok ? ring(r.score, 'sm') : ''}<div style="flex:1"><b>${esc(r.full_name || r.file)}</b><br><span class="muted small">${esc(r.file)}</span>
        ${r.duplicate ? `<br><span class="badge y">${r.duplicate.type === 'same_file' ? 'Eyni fayl artıq bazadadır' : 'Eyni şəxs (e-poçt/telefon) artıq bazadadır'}</span>` : ''}
        ${r.ok ? '' : `<br><span class="badge r">${esc(r.error)}</span>`}</div>${r.ok ? `<button class="btn sm" data-open="${esc(r.candidate_id)}">Bax</button>` : ''}</div>`).join('')}</div>${disclaimer()}`;
      $$('[data-open]').forEach((b) => b.addEventListener('click', () => candidateDetail(b.dataset.open, fd.get('vacancy_id'))));
      drawTable(await api('candidates'));
    });
  });
}

// Azərbaycan nömrəsini beynəlxalq formata salır: 050 123 45 67 → 994501234567
function intlPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 10 && d.startsWith('0')) d = '994' + d.slice(1);
  else if (d.length === 9) d = '994' + d;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

// Namizədlə sürətli əlaqə: WhatsApp (hazır salamlama ilə), zəng, e-poçt
function contactBar(c) {
  const ph = intlPhone(c.phone);
  const first = String(c.full_name || '').trim().split(/\s+/)[0] || '';
  const hello = `Salam${first ? ', ' + first : ''}! ${ME?.company?.name || ''} HR komandasından yazırıq. Müraciətiniz barədə danışmaq istərdik.`.replace(/\s+/g, ' ');
  const wa = ph ? `<a class="btn sm wa" href="https://wa.me/${ph}?text=${encodeURIComponent(hello)}" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>WhatsApp-a yaz</a>` : '';
  const tel = ph ? `<a class="btn sm" href="tel:+${ph}">📞 Zəng et</a>` : '';
  const mail = c.email ? `<a class="btn sm" href="mailto:${esc(c.email)}">✉ E-poçt</a>` : '';
  if (!wa && !mail) return '';
  return `<div class="row contact-bar">${wa}${tel}${mail}${ph ? '' : '<span class="muted small">Telefon nömrəsi yoxdur və ya səhvdir</span>'}</div>`;
}

async function candidateDetail(cid, vacancyId = null) {
  const [c, vacs] = await Promise.all([api(`candidates/${cid}`), api('vacancies')]);
  const p = c.profile || {};
  const m = modal(`
    <div class="modal-head"><div><h2>${esc(c.full_name || 'Namizəd')}</h2><span class="muted small">${esc(p.headline || '')} · ${esc(c.email || '')} · ${esc(c.phone || '')}</span></div><button class="x" data-close>×</button></div>
    ${contactBar(c)}
    ${c.duplicate_of ? '<div class="notice">Bu namizəd bazada artıq mövcud olan profilin dublikatı ola bilər.</div>' : ''}
    <div class="grid-2">
      <div><h3>Xülasə</h3><p class="small">${esc(p.summary || '—')}</p>
        <h3>Təcrübə (${c.total_experience_years ?? '?'} il)</h3><ul class="clean small">${(p.experience || []).map((e) => `<li><b>${esc(e.title)}</b> — ${esc(e.company || '')} <span class="muted">${esc([e.start, e.end].filter(Boolean).join(' – '))}</span></li>`).join('') || '<li>—</li>'}</ul>
        <h3>Təhsil</h3><ul class="clean small">${(p.education || []).map((e) => `<li>${esc([e.degree, e.field, e.institution, e.year].filter(Boolean).join(', '))}</li>`).join('') || '<li>—</li>'}</ul>
      </div>
      <div><h3>Bacarıqlar</h3><div class="chips">${(p.skills || []).map((s) => `<span class="badge">${esc(s)}</span>`).join('') || '—'}</div>
        <h3>Dillər</h3><div class="chips">${(p.languages || []).map((l) => `<span class="badge b">${esc(l.language)}${l.level ? ' · ' + esc(l.level) : ''}</span>`).join('') || '—'}</div>
        <h3>Sertifikatlar</h3><ul class="clean small">${(p.certifications || []).map((x) => `<li>${esc(x)}</li>`).join('') || '<li>—</li>'}</ul>
        <h3>Alternativ vakansiyalar</h3>${c.alternatives.vacancies.length ? c.alternatives.vacancies.map((v) => `<div class="row between small"><span>${esc(v.title)}</span><span class="badge">${v.score}%</span></div>`).join('') : `<span class="muted small">${esc(c.alternatives.note || 'Uyğun açıq vakansiya yoxdur')}</span>`}
      </div>
    </div>
    <h3>Vakansiya üzrə qiymətləndirmə</h3>
    <div class="row"><select id="cd-vac" style="max-width:320px">${vacs.map((v) => `<option value="${esc(v.id)}" ${v.id === vacancyId ? 'selected' : ''}>${esc(v.title)}</option>`).join('')}</select>
      <button class="btn pri sm" id="cd-score" ${canEdit() && vacs.length ? '' : 'disabled'}>Qiymətləndir ${cost('cv_score')}</button></div>
    <div id="cd-scores" class="stack" style="margin-top:12px">${c.scores.map((s) => `<div class="list-item"><span>${esc(s.vacancy_title)}</span><span class="row">${scoreBadge(s.score)}<button class="btn sm" data-score="${esc(s.id)}">Hesabat</button></span></div>`).join('')}</div>
    <div id="cd-score-detail"></div>
    <div id="cd-p2"></div>
    <div id="cd-mail"></div>
    <h3>Məlumat və razılıq</h3>
    <label class="check"><input type="checkbox" id="cd-consent" ${c.consent_matching ? 'checked' : ''} ${canEdit() ? '' : 'disabled'}> Digər vakansiyalara uyğunlaşdırma razılığı</label>
    <div class="row" style="margin-top:12px"><button class="btn danger sm" id="cd-del" ${canEdit() ? '' : 'disabled'}>Namizədin bütün məlumatlarını sil</button></div>`);
  const showScore = async (sid) => {
    const s = await api(`scores/${sid}`);
    $('#cd-score-detail', m).innerHTML = `<div class="card flat" style="margin-top:12px">
      <div class="result-head">${ring(s.score)}<div><div class="muted small">UYĞUNLUQ BALI</div><div class="big">${s.score}/100</div><span class="muted small">${esc(s.provider)} · ${esc(s.model)} · ${esc(s.prompt_version)}</span></div></div>
      <h3>Meyarlar üzrə</h3><div class="bars">${s.breakdown.map((b) => `<div><div class="bar-row"><span>${esc(b.label)} <span class="muted small">(${Math.round(b.weight * 100)}%)</span></span><div class="bar"><i style="width:${b.score}%"></i></div><b>${b.score}</b></div><div class="evidence">${esc(b.reason)}${b.evidence.length ? '<br>Sübut: ' + b.evidence.map(esc).join(' · ') : ''}</div></div>`).join('')}</div>
      <div class="grid-2"><div><h3>Güclü tərəflər</h3><ul class="clean small">${s.strengths.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div><div><h3>İnkişaf etdirilməli</h3><ul class="clean small">${s.gaps.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div></div>
      ${s.missing_skills.length ? `<h3>Çatışmayan bacarıqlar</h3><div class="chips">${s.missing_skills.map((x) => `<span class="badge r">${esc(x)}</span>`).join('')}</div>` : ''}
      <h3>Təhlil</h3><p class="small">${esc(s.summary)}</p>
      <a class="btn sm" href="${API}scores/${esc(s.id)}/report.txt">Hesabatı yüklə (.txt)</a>${disclaimer()}</div>`;
  };
  $$('[data-score]', m).forEach((b) => b.addEventListener('click', () => showScore(b.dataset.score)));
  $('#cd-score', m).addEventListener('click', (e) => busy(e.currentTarget, async () => { const s = await api(`candidates/${cid}/score`, { method: 'POST', body: { vacancy_id: $('#cd-vac', m).value } }); await showScore(s.id); toast(`Bal: ${s.score}/100`); }));
  $('#cd-consent', m).addEventListener('change', async (e) => { await api(`candidates/${cid}/consent`, { method: 'PUT', body: { consent_matching: e.target.checked } }); toast('Razılıq yeniləndi'); });
  $('#cd-del', m).addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!await ask('Namizədin CV-si, balları, müsahibələri və hesabatları birdəfəlik silinəcək. Bu əməliyyat geri qaytarıla bilməz. Davam edilsin?', { ok: 'Sil', danger: true })) return;
    busy(btn, async () => { await api(`candidates/${cid}`, { method: 'DELETE' }); m.remove(); toast('Silindi'); route(); });
  });
  if (c.scores[0]) showScore(c.scores.find((s) => s.vacancy_id === vacancyId)?.id || c.scores[0].id);
  candidateP2($('#cd-p2', m), c, vacs, () => $('#cd-vac', m).value);
  candidateMail($('#cd-mail', m), c, () => $('#cd-vac', m).value).catch(() => {});
}

// ---------- Uyğunlaşdırma ----------
async function viewMatching(preselect) {
  const vacs = await api('vacancies?status=open');
  $('#view').innerHTML = `
  ${hero('🎯', 'AI Candidate Matching', 'Namizəd <span class="grad">uyğunlaşdırma</span>', 'Bütün namizəd bazasını vakansiyaya görə təhlil edir — müraciət etməyən, lakin razılığı olan namizədlər daxil.')}
  <div class="grid-tool">
    <div class="card"><h2><span class="ic">🔍</span>Axtarış</h2>
      <label class="f">Vakansiya</label><select id="mt-vac">${vacs.map((v) => `<option value="${esc(v.id)}" ${v.id === preselect ? 'selected' : ''}>${esc(v.title)}</option>`).join('')}</select>
      <label class="f">Nəticə sayı</label><div class="seg" id="mt-n">${[5, 10, 15].map((n) => `<button type="button" data-n="${n}" class="${n === 10 ? 'on' : ''}">${n}</button>`).join('')}</div>
      <label class="f">Metod</label><div class="seg" id="mt-m"><button type="button" data-ai="1" class="on">AI təhlil</button><button type="button" data-ai="0">Sürətli (bacarıq indeksi, pulsuz)</button></div>
      <button class="btn pri block" style="margin-top:18px" id="mt-run" ${vacs.length && canEdit() ? '' : 'disabled'}>Uyğun namizədləri tap ${cost('matching')}</button>
      ${vacs.length ? '' : '<div class="notice" style="margin-top:12px">Açıq vakansiya yoxdur.</div>'}
      <p class="muted small" style="margin-top:12px">Qeyd: yalnız bu vakansiyaya müraciət edən və ya digər vakansiyalara uyğunlaşdırılmağa razılıq vermiş namizədlər göstərilir.</p>
    </div>
    <div class="card" id="mt-result"><div class="empty"><b>Nəticə burada görünəcək</b>Namizədlər uyğunluq səviyyəsinə görə qruplaşdırılır.</div></div>
  </div>`;
  let n = 10; let useAI = true;
  $$('#mt-n button').forEach((b) => b.addEventListener('click', () => { $$('#mt-n button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); n = Number(b.dataset.n); }));
  $$('#mt-m button').forEach((b) => b.addEventListener('click', () => { $$('#mt-m button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); useAI = b.dataset.ai === '1'; }));
  $('#mt-run').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const vid = $('#mt-vac').value;
    const r = await api(`vacancies/${vid}/match`, { method: 'POST', body: { limit: n, use_ai: useAI } });
    $('#mt-result').innerHTML = `<h2><span class="ic">✓</span>${esc(r.vacancy.title)} <span class="badge">${r.method === 'ai' ? 'AI' : 'bacarıq indeksi'}</span></h2>
      ${r.matches.length ? `<div class="stack">${r.matches.map((x) => `<div class="list-item">${ring(x.match_score, 'sm')}<div style="flex:1"><b>${esc(x.full_name || '—')}</b> <span class="badge ${GROUP[x.group][1]}">${GROUP[x.group][0]}</span> ${x.applied ? '<span class="badge b">müraciət edib</span>' : ''}<br><span class="small">${esc(x.reason)}</span>${x.missing?.length ? `<br><span class="muted small">Çatışmayan: ${esc(x.missing.join(', '))}</span>` : ''}</div>
        <div class="stack" style="gap:6px"><button class="btn sm" data-cd="${esc(x.candidate_id)}">Profil</button>${x.applied ? '' : `<button class="btn sm" data-apply="${esc(x.candidate_id)}">Vakansiyaya əlavə et</button>`}</div></div>`).join('')}</div>${disclaimer()}` : `<div class="empty"><b>Namizəd tapılmadı</b>${esc(r.note || '')}</div>`}`;
    $$('[data-cd]').forEach((b) => b.addEventListener('click', () => candidateDetail(b.dataset.cd, vid)));
    $$('[data-apply]').forEach((b) => b.addEventListener('click', () => busy(b, async () => { await api(`candidates/${b.dataset.apply}/apply`, { method: 'POST', body: { vacancy_id: vid, source: 'ai_match' } }); b.replaceWith(Object.assign(document.createElement('span'), { className: 'badge g', textContent: 'əlavə edildi' })); })));
  }));
}

// ---------- AI müsahibə ----------
async function viewInterviews(preVacancy) {
  const [vacs, sets, ivs, cands] = await Promise.all([api('vacancies'), api('question-sets'), api('interviews'), api('candidates')]);
  const defaultMeeting = new Date(Date.now() + 60 * 60000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  $('#view').innerHTML = `
  ${hero('💬', 'AI Interview Center', 'AI <span class="grad">müsahibə</span>', 'Yazılı, səsli, video və WhatsApp formatı: sualları yaradın, namizədə dəvət linki göndərin, cavabları məzmun üzrə qiymətləndirib hesabatı ATS-də izləyin.')}
  <div class="grid-tool">
    <div class="card"><h2><span class="ic">❓</span>Sual generatoru</h2>
      <label class="f">Vakansiya</label><select id="qg-vac"><option value="">— vəzifə adı ilə —</option>${vacs.map((v) => `<option value="${esc(v.id)}" ${v.id === preVacancy ? 'selected' : ''}>${esc(v.title)}</option>`).join('')}</select>
      <div id="qg-title-wrap"><label class="f">Vəzifə adı</label><input type="text" id="qg-title" placeholder="Məs: HR Manager"></div>
      <label class="f">İstiqamətlər</label><div class="chips" id="qg-cats">${Object.entries(CATS).map(([k, l]) => `<button type="button" class="chip on" data-c="${k}">${l}</button>`).join('')}</div>
      <div class="grid-2"><div><label class="f">Sual sayı</label><input type="number" id="qg-n" min="3" max="25" value="10"></div>
      <div><label class="f">Dil</label><div class="seg" id="qg-lang"><button type="button" class="on" data-l="az">AZ</button><button type="button" data-l="en">EN</button><button type="button" data-l="ru">RU</button></div></div></div>
      <button class="btn pri block" style="margin-top:18px" id="qg-run" ${canEdit() ? '' : 'disabled'}>Suallar yarat ${cost('questions_generate')}</button>
    </div>
    <div class="card" id="qs-editor"><div class="empty"><b>Sual dəsti</b>Yaradın və ya aşağıdan mövcud dəsti seçin. Sualları redaktə edə, silə və əlavə edə bilərsiniz.</div></div>
  </div>
  <div class="grid-2" style="margin-top:20px">
    <div class="card"><h2><span class="ic">🔗</span>Müsahibə linki yarat</h2>
      <label class="f">Namizəd</label><select id="iv-cand">${cands.filter((c) => c.parse_status === 'ok').map((c) => `<option value="${esc(c.id)}">${esc(c.full_name || c.email || c.id)}</option>`).join('')}</select>
      <label class="f">Sual dəsti</label><select id="iv-qs">${sets.map((s) => `<option value="${esc(s.id)}" data-vac="${esc(s.vacancy_id || '')}">${esc(s.title)} (${s.count})</option>`).join('')}</select>
      <label class="f">Format</label><div class="seg" id="iv-mode"><button type="button" class="on" data-mode="text">✍️ Yazılı</button><button type="button" data-mode="voice">🎙️ Səsli</button><button type="button" data-mode="video">🎥 Async video</button><button type="button" data-mode="live" ${ME.livekit_available ? '' : 'disabled title="LiveKit secrets konfiqurasiya edilməyib"'}>📹 Canlı video</button><button type="button" data-mode="whatsapp">WhatsApp</button></div>
      <div id="iv-media-opts" class="grid-2 hidden"><div><label class="f">Cavab limiti (saniyə)</label><input type="number" id="iv-ans" min="30" max="600" value="180"></div><div><label class="f">Dəqiqləşdirici suallar (maks.)</label><input type="number" id="iv-fu" min="0" max="5" value="2"></div></div>
      <div id="iv-live-opts" class="grid-2 hidden"><div><label class="f">Görüş vaxtı</label><input type="datetime-local" id="iv-scheduled" value="${defaultMeeting}"></div><div><label class="f">Müddət (dəqiqə)</label><input type="number" id="iv-duration" min="15" max="180" value="30"></div></div>
      <p class="muted small hidden" id="iv-media-note"></p>
      <div class="grid-2"><div><label class="f">Etibarlılıq (gün)</label><input type="number" id="iv-exp" min="1" max="30" value="7"></div><div><label class="f">Vaxt limiti (dəq, istəyə bağlı)</label><input type="number" id="iv-limit" min="5" max="240" placeholder="—"></div></div>
      <button class="btn pri block" style="margin-top:18px" id="iv-create" ${canEdit() && sets.length && cands.length ? '' : 'disabled'}>Link yarat <span id="iv-cost"></span></button>
      <div id="iv-link"></div>
    </div>
    <div class="card"><h2><span class="ic">📚</span>Sual dəstləri</h2>
      ${sets.length ? `<div class="stack">${sets.map((s) => `<div class="list-item"><span><b>${esc(s.title)}</b><br><span class="muted small">${s.count} sual · ${esc(s.language)} · ${fmtDate(s.created_at)}</span></span><button class="btn sm" data-qs="${esc(s.id)}">Aç</button></div>`).join('')}</div>` : '<div class="empty"><b>Hələ sual dəsti yoxdur</b></div>'}
    </div>
  </div>
  <div class="card" style="margin-top:20px"><h2><span class="ic">🗂️</span>Müsahibələr</h2>
    ${ivs.length ? `<div class="table-wrap"><table><thead><tr><th>Namizəd</th><th>Vakansiya</th><th>Format</th><th>Status</th><th>Ümumi bal</th><th>Tövsiyə</th><th>Tarix</th></tr></thead><tbody>
      ${ivs.map((i) => `<tr class="click" data-iv="${esc(i.id)}"><td><b>${esc(i.candidate_name || '—')}</b></td><td>${esc(i.vacancy_title || '—')}</td><td>${({ text: '✍️ Yazılı', voice: '🎙️ Səsli', video: '🎥 Async video', live: '📹 Canlı', whatsapp: 'WhatsApp' })[i.mode] || '✍️ Yazılı'}</td><td><span class="badge ${i.mode === 'live' ? (i.meeting_status === 'completed' ? 'g' : i.meeting_status === 'cancelled' || i.meeting_status === 'missed' ? 'r' : 'b') : i.status === 'completed' ? 'g' : i.status === 'expired' || i.status === 'cancelled' ? 'r' : 'b'}">${esc(i.mode === 'live' ? i.meeting_status : i.status)}</span></td><td>${scoreBadge(i.overall)}</td><td>${i.recommendation ? `<span class="badge ${REC[i.recommendation][1]}">${REC[i.recommendation][0]}</span>` : '—'}</td><td>${fmtDate(i.scheduled_at || i.completed_at || i.created_at)}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty"><b>Hələ müsahibə yoxdur</b></div>'}
  </div>`;

  const cats = new Set(Object.keys(CATS)); let lang = 'az';
  $$('#qg-cats .chip').forEach((b) => b.addEventListener('click', () => { b.classList.toggle('on'); b.classList.contains('on') ? cats.add(b.dataset.c) : cats.delete(b.dataset.c); }));
  $$('#qg-lang button').forEach((b) => b.addEventListener('click', () => { $$('#qg-lang button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); lang = b.dataset.l; }));
  const toggleTitle = () => $('#qg-title-wrap').classList.toggle('hidden', !!$('#qg-vac').value);
  $('#qg-vac').addEventListener('change', toggleTitle); toggleTitle();
  $('#qg-run').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const qs = await api('question-sets/generate', { method: 'POST', body: { vacancy_id: $('#qg-vac').value || undefined, title: $('#qg-title').value, categories: [...cats], count: Number($('#qg-n').value), language: lang } });
    editQuestionSet(qs); toast('Suallar yaradıldı');
  }));
  $$('[data-qs]').forEach((b) => b.addEventListener('click', async () => editQuestionSet(await api(`question-sets/${b.dataset.qs}`))));
  $$('[data-iv]').forEach((tr) => tr.addEventListener('click', () => interviewDetail(tr.dataset.iv)));
  let mode = 'text';
  $$('#iv-mode button').forEach((b) => b.addEventListener('click', () => {
    $$('#iv-mode button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); mode = b.dataset.mode;
    $('#iv-media-opts').classList.toggle('hidden', !['voice', 'video'].includes(mode));
    $('#iv-live-opts').classList.toggle('hidden', mode !== 'live');
    $('#iv-media-note').classList.toggle('hidden', mode === 'text');
    $('#iv-media-note').textContent = mode === 'whatsapp'
      ? 'Namizəd WhatsApp söhbətini özü başladır. Razılıq ilk mesajda alınır; AI yalnız cavab məzmununu qiymətləndirir.'
      : mode === 'live'
        ? 'Canlı görüş qeydə alınmır. İştirak linki namizədə e-poçt qaralaması ilə göndərilə bilər; LiveKit istifadəsi ayrıca hesablanır.'
        : `Səs mətnə çevrilir və yalnız cavabın məzmunu təhlil olunur — aksent, ton və emosiya qiymətləndirilmir. Video AI-yə göndərilmir, yalnız HR baxa bilər və ${esc(String(ME.media_retention_days || 90))} gündən sonra silinir.`;
    $('#iv-cost').innerHTML = mode === 'text' || mode === 'live' ? '' : cost(`${mode}_interview`);
  }));
  $('#iv-create').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const opt = $('#iv-qs').selectedOptions[0];
    const scheduled = mode === 'live' ? new Date($('#iv-scheduled').value) : null;
    if (mode === 'live' && (!scheduled || !Number.isFinite(scheduled.getTime()))) return toast('Görüş vaxtını seçin', true);
    const out = await api('interviews', { method: 'POST', body: { candidate_id: $('#iv-cand').value, question_set_id: opt.value, vacancy_id: opt.dataset.vac || undefined, expires_days: Number($('#iv-exp').value), time_limit_min: Number($('#iv-limit').value) || null, mode, answer_limit_sec: mode === 'text' || mode === 'whatsapp' || mode === 'live' ? null : Number($('#iv-ans').value) || 180, max_followups: mode === 'text' || mode === 'whatsapp' || mode === 'live' ? 0 : Number($('#iv-fu').value) || 0, scheduled_at: scheduled?.toISOString(), duration_min: mode === 'live' ? Number($('#iv-duration').value) : undefined } });
    showInviteBox(out);
  }));
  if (preVacancy && ivs.some((i) => i.id === preVacancy)) interviewDetail(preVacancy);
}

function showInviteBox(out) {
  const iv = out.interview;
  const liveDetails = iv.mode === 'live' ? `<br>Görüş: ${new Date(iv.scheduled_at).toLocaleString('az-AZ', { dateStyle: 'medium', timeStyle: 'short' })} · ${iv.meeting_duration_min} dəqiqə` : '';
  $('#iv-link').innerHTML = `<div class="notice g" style="margin-top:14px"><b>Link hazırdır</b> (${fmtDate(iv.expires_at)} tarixinədək etibarlıdır)${liveDetails}<br><input type="text" readonly value="${esc(out.link)}" id="iv-url" style="margin-top:8px"></div>
    ${iv.mode === 'whatsapp' ? out.whatsapp_link
      ? `<div class="notice" style="margin-top:10px"><b>WhatsApp söhbət linki</b><br><a href="${esc(out.whatsapp_link)}" target="_blank" rel="noopener">WhatsApp-da aç</a><input type="text" readonly value="${esc(out.whatsapp_link)}" id="iv-wa-url" style="margin-top:8px"><button class="btn sm" id="iv-wa-copy" style="margin-top:8px">WhatsApp linkini kopyala</button></div>`
      : '<div class="notice" style="margin-top:10px">WhatsApp bağlantısı hazır deyil. Railway secrets-də META_WA_BUSINESS_NUMBER və WhatsApp Cloud API dəyişənlərini qurun.</div>'
      : ''}
    <div class="row" style="margin-top:10px"><button class="btn sm" id="iv-copy">Linki kopyala</button><button class="btn sm" id="iv-draft">Dəvət məktubu hazırla ${cost('email_draft')}</button></div><div id="iv-mail"></div>`;
  $('#iv-copy').addEventListener('click', async () => { await navigator.clipboard.writeText(out.link); toast('Kopyalandı'); });
  $('#iv-wa-copy')?.addEventListener('click', async () => { await navigator.clipboard.writeText(out.whatsapp_link); toast('WhatsApp linki kopyalandı'); });
  $('#iv-draft').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const d = await api('email/draft', { method: 'POST', body: { kind: 'interview_invite', candidate_id: iv.candidate_id, vacancy_id: iv.vacancy_id, link: out.link } });
    const body = iv.mode === 'live' ? `${d.body}\n\nGörüş vaxtı: ${new Date(iv.scheduled_at).toLocaleString('az-AZ', { dateStyle: 'medium', timeStyle: 'short' })}\nMüddət: ${iv.meeting_duration_min} dəqiqə` : d.body;
    $('#iv-mail').innerHTML = `<label class="f">Mövzu</label><input type="text" id="m-sub" value="${esc(d.subject)}"><label class="f">Mətn (${esc(iv.candidate_email || 'e-poçt yoxdur')})</label><textarea id="m-body" style="min-height:180px">${esc(body)}</textarea>
      <button class="btn pri block" style="margin-top:12px" id="m-send" ${ME.smtp && iv.candidate_email ? '' : 'disabled'}>Təsdiqlə və göndər</button>${ME.smtp ? '' : '<p class="muted small">SMTP qoşulmayıb — mətni kopyalayıb özünüz göndərin.</p>'}`;
    $('#m-send')?.addEventListener('click', (ev) => busy(ev.currentTarget, async () => { await api('email/send', { method: 'POST', body: { candidate_id: iv.candidate_id, subject: $('#m-sub').value, body: $('#m-body').value, related: 'interview_invite' } }); toast('Məktub göndərildi'); }));
  }));
}

function editQuestionSet(qs) {
  const box = $('#qs-editor');
  const draw = () => {
    box.innerHTML = `<div class="row between"><h2 style="margin:0"><span class="ic">✏️</span>Sual dəsti</h2><span class="badge">${qs.questions.length} sual</span></div>
      <label class="f">Ad</label><input type="text" id="qs-title" value="${esc(qs.title)}">
      <div class="stack" style="margin-top:12px">${qs.questions.map((q, i) => `<div class="q-item" data-i="${i}">
        <div class="row between"><select data-k="category" style="max-width:220px">${Object.entries(CATS).map(([k, l]) => `<option value="${k}" ${q.category === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <span class="row"><select data-k="difficulty" style="max-width:120px">${['easy', 'medium', 'hard'].map((d) => `<option ${q.difficulty === d ? 'selected' : ''}>${d}</option>`).join('')}</select><button class="btn sm danger" data-del="${i}" type="button">Sil</button></span></div>
        <textarea data-k="question" style="margin-top:8px">${esc(q.question)}</textarea>
        <input type="text" data-k="look_for" placeholder="HR üçün: nə axtarılmalıdır" value="${esc(q.look_for)}" style="margin-top:6px"></div>`).join('')}</div>
      <div class="row" style="margin-top:12px"><button class="btn sm" id="qs-add" type="button">+ Sual əlavə et</button><button class="btn pri sm" id="qs-save" type="button" ${canEdit() ? '' : 'disabled'}>Yadda saxla</button></div>`;
    const collect = () => {
      qs.title = $('#qs-title').value;
      $$('.q-item', box).forEach((el) => { const q = qs.questions[Number(el.dataset.i)]; $$('[data-k]', el).forEach((f) => { q[f.dataset.k] = f.value; }); });
    };
    $$('[data-del]', box).forEach((b) => b.addEventListener('click', () => { collect(); qs.questions.splice(Number(b.dataset.del), 1); draw(); }));
    $('#qs-add').addEventListener('click', () => { collect(); qs.questions.push({ category: 'professional', question: '', look_for: '', difficulty: 'medium' }); draw(); });
    $('#qs-save').addEventListener('click', (e) => busy(e.currentTarget, async () => { collect(); Object.assign(qs, await api(`question-sets/${qs.id}`, { method: 'PUT', body: { title: qs.title, questions: qs.questions } })); toast('Saxlanıldı'); route(); }));
  };
  draw();
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function interviewDetail(ivId) {
  const iv = await api(`interviews/${ivId}`);
  const r = iv.report;
  const live = iv.mode === 'live';
  const meetingStatus = { scheduled: 'Təyin edildi', confirmed: 'Təsdiqləndi', in_progress: 'Davam edir', completed: 'Tamamlandı', missed: 'Buraxıldı', cancelled: 'Ləğv edildi' };
  const joinAt = iv.scheduled_at ? new Date(iv.scheduled_at).getTime() : 0;
  const canJoinLive = live && ['scheduled', 'confirmed', 'in_progress'].includes(iv.meeting_status) && Date.now() >= joinAt - 15 * 60000 && Date.now() <= joinAt + (Number(iv.meeting_duration_min) + 30) * 60000;
  const canEvaluate = canEdit() && (iv.status === 'completed' || iv.meeting_status === 'completed');
  const evaluations = canEdit() ? await api(`interviews/${ivId}/evaluations`) : [];
  const myEvaluation = evaluations.find((x) => x.user_id === ME.user.id);
  const ans = Object.fromEntries(iv.answers.map((a) => [a.question_id, a.answer]));
  const notes = Object.fromEntries((r?.answer_notes || []).map((n) => [n.question_id, n]));
  const m = modal(`
    <div class="modal-head"><div><h2>${esc(iv.candidate_name)}</h2><span class="muted small">${esc(iv.vacancy_title || '')} · ${esc(live ? meetingStatus[iv.meeting_status] || iv.meeting_status : iv.status)}</span></div><button class="x" data-close>×</button></div>
    ${r ? `<div class="card dark"><div class="result-head">${ring(r.overall).replace('class="ring ', 'class="ring ')}<div><div class="small" style="opacity:.8">ÜMUMİ QİYMƏTLƏNDİRMƏ</div><div class="big" style="color:#fff">${r.overall ?? '—'}/100</div><span class="badge ${REC[r.recommendation][1]}">${esc(r.recommendation_label)}</span></div></div><p style="margin:12px 0 0">${esc(r.summary)}</p></div>
      <h3>Kompetensiyalar</h3><div class="bars">${r.scores.map((s) => `<div><div class="bar-row"><span>${esc(s.label)}</span><div class="bar"><i style="width:${s.score ?? 0}%"></i></div><b>${s.score ?? '—'}</b></div><div class="evidence">${esc(s.rationale)}${s.evidence_question_ids.length ? ` <span class="mono">[${s.evidence_question_ids.map(esc).join(', ')}]</span>` : ''}</div></div>`).join('')}</div>
      <div class="grid-2"><div><h3>Güclü tərəflər</h3><ul class="clean small">${r.strengths.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div><div><h3>İnkişaf etdirilməli</h3><ul class="clean small">${r.improvements.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div></div>
      <h3>Növbəti müsahibə üçün suallar</h3><ul class="clean small">${r.next_questions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <p class="muted small">${esc(r.provider)} · ${esc(r.model)} · ${esc(r.prompt_version)} · ${fmtDate(r.created_at)}</p>${disclaimer()}` : live ? '<div class="notice">Canlı görüş qeydə alınmır və AI hesabatı yaradılmır. Qiymətləndirməni HR ayrıca əlavə edə bilər.</div>' : iv.status === 'completed' ? `<div class="notice">Hesabat hələ hazır deyil və ya hazırlanarkən xəta baş verib.</div><button class="btn pri" id="iv-rep" style="margin-top:10px">Hesabatı yarat ${cost('interview_report')}</button>` : `<div class="notice">Namizəd hələ müsahibəni tamamlamayıb.</div>`}
    ${live ? `<div class="card"><h3>Canlı görüş</h3><div class="list-item"><span>Vaxt</span><b>${new Date(iv.scheduled_at).toLocaleString('az-AZ', { dateStyle: 'medium', timeStyle: 'short' })} · ${iv.meeting_duration_min} dəq.</b></div>
      <div class="list-item" style="margin-top:8px"><span>Status</span><span class="badge">${esc(meetingStatus[iv.meeting_status] || iv.meeting_status)}</span></div>
      ${iv.participants?.length ? `<div class="stack" style="margin-top:10px">${iv.participants.map((p) => `<div class="list-item"><span>${esc(p.display_name)} · ${p.role === 'hr' ? 'HR' : 'namizəd'}</span><span class="small muted">${p.left_at ? 'çıxıb' : p.joined_at ? 'qoşulub' : 'gözləyir'}</span></div>`).join('')}</div>` : ''}
      ${canJoinLive ? '<button class="btn pri" id="iv-live-join" style="margin-top:12px">Canlı görüşə qoşul</button>' : '<p class="muted small" style="margin-top:10px">Qoşulma görüşdən 15 dəqiqə əvvəl açılır və bitdikdən 30 dəqiqə sonra bağlanır.</p>'}
      <div id="iv-live-room" style="margin-top:12px"></div>
      ${!['completed', 'missed', 'cancelled'].includes(iv.meeting_status) ? `<div class="grid-2" style="margin-top:12px"><label class="f">Yeni vaxt<input type="datetime-local" id="iv-reschedule-at" value="${localDateTime(iv.scheduled_at)}"></label><label class="f">Müddət (dəqiqə)<input type="number" id="iv-reschedule-duration" min="15" max="180" value="${iv.meeting_duration_min}"></label></div><button class="btn sm" id="iv-reschedule" style="margin-top:8px">Vaxtı dəyiş</button>` : ''}
    </div>` : ''}
    ${canEvaluate ? `<div class="card"><h3>HR qiymətləndirməsi</h3><label class="f">Namizədin qiyməti (1–5)<select id="iv-rating"><option value="">Qiymətləndirmə seçin</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${Number(myEvaluation?.rating) === n ? 'selected' : ''}>${n} / 5</option>`).join('')}</select></label>
      <label class="f">Daxili qeyd<textarea id="iv-evaluation-notes" maxlength="3000" placeholder="Yalnız HR komandası görə bilər">${esc(myEvaluation?.notes || '')}</textarea></label><button class="btn pri sm" id="iv-evaluation-save">Qiymətləndirməni saxla</button>
      ${evaluations.length ? `<div class="stack" style="margin-top:12px">${evaluations.map((x) => `<div class="list-item"><span><b>${esc(x.reviewer_name)}</b><br><span class="small">${esc(x.notes)}</span></span><span class="badge">${x.rating ? `${x.rating}/5` : '—'}</span></div>`).join('')}</div>` : ''}</div>` : ''}
    <h3>Suallar və cavablar ${iv.mode && iv.mode !== 'text' ? `<span class="badge b">${iv.mode === 'video' ? '🎥 async video' : live ? '📹 canlı video' : iv.mode === 'voice' ? '🎙️ səsli' : 'WhatsApp'}${iv.mode === 'live' ? '' : ' — cavablar transkriptdir'}</span>` : ''}</h3>
    <div class="stack">${iv.questions.map((q) => {
      const media = (iv.media || []).filter((x) => x.question_id === q.id);
      return `<div class="q-item">${q.followup_of ? '<span class="badge b">dəqiqləşdirici sual</span>' : `<span class="badge">${esc(CATS[q.category] || q.category || '')}</span>`} <span class="mono muted">${esc(q.id)}</span><p style="margin:6px 0"><b>${esc(q.question)}</b></p>
        ${media.map((x) => `<div style="margin:6px 0">${x.kind === 'video' ? `<video controls preload="none" playsinline src="${API}interviews/${esc(ivId)}/media/${esc(x.id)}" style="width:100%;max-width:420px;border-radius:12px"></video>` : `<audio controls preload="none" src="${API}interviews/${esc(ivId)}/media/${esc(x.id)}" style="width:100%"></audio>`}
          ${x.kind === 'audio' ? `<div class="row small muted">${x.duration_sec ? `${x.duration_sec} san · ` : ''}transkript: ${x.transcript_status === 'done' ? '✓' : `<span class="badge r">${esc(x.transcript_status || 'gözləyir')}</span>`} ${x.transcript_status !== 'done' && canEdit() ? `<button class="btn sm" data-retr="${esc(x.id)}">Yenidən mətnə çevir</button>` : ''}</div>` : ''}</div>`).join('')}
        <p class="small" style="white-space:pre-wrap">${esc(ans[q.id] || '— cavab yoxdur —')}</p>${notes[q.id] ? `<div class="evidence">${esc(notes[q.id].note)} (${esc(notes[q.id].quality)})</div>` : ''}</div>`;
    }).join('')}</div>
    ${iv.status !== 'completed' && iv.status !== 'cancelled' && canEdit() && (!live || !['completed', 'missed', 'cancelled'].includes(iv.meeting_status)) ? '<button class="btn danger sm" id="iv-cancel" style="margin-top:12px">Müsahibəni ləğv et</button>' : ''}`);
  $('#iv-live-join', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const requestTicket = () => api(`interviews/${ivId}/live-token`, { method: 'POST', body: {} });
    await mountLiveRoom($('#iv-live-room', m), { ticket: await requestTicket(), requestTicket });
  }));
  $('#iv-reschedule', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const out = await api(`interviews/${ivId}/reschedule`, { method: 'POST', body: { scheduled_at: new Date($('#iv-reschedule-at', m).value).toISOString(), duration_min: Number($('#iv-reschedule-duration', m).value) } });
    toast('Görüş vaxtı yeniləndi');
    m.remove();
    interviewDetail(ivId);
  }));
  $('#iv-evaluation-save', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    await api(`interviews/${ivId}/evaluation`, { method: 'PUT', body: { rating: $('#iv-rating', m).value || null, notes: $('#iv-evaluation-notes', m).value } });
    toast('Qiymətləndirmə saxlanıldı');
    m.remove();
    interviewDetail(ivId);
  }));
  $('#iv-rep', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await api(`interviews/${ivId}/report`, { method: 'POST' }); m.remove(); interviewDetail(ivId); }));
  $('#iv-cancel', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { const out = await api(`interviews/${ivId}/cancel`, { method: 'POST' }); if (out.refunded) toast(`${out.refunded} kredit geri qaytarıldı`); m.remove(); route(); }));
  $$('[data-retr]', m).forEach((b) => b.addEventListener('click', () => busy(b, async () => { await api(`interviews/${ivId}/media/${b.dataset.retr}/transcribe`, { method: 'POST' }); toast('Transkript yeniləndi'); m.remove(); interviewDetail(ivId); })));
}

// ---------- HR Assistant ----------
let CONV = null;
async function viewAssistant() {
  const actions = await api('assistant/actions');
  const examples = ['Mənə 5 uyğun mühasib namizədi tap', 'Son 7 gündə müraciət edənləri təhlil et', 'Bu ay işə qəbul statistikasını göstər', 'Vakansiyalar üzrə bağlanma müddətini hesabla', 'Namizədlərin müsahibə nəticələrini müqayisə et', 'Yeni HR Manager vakansiyası üçün suallar hazırla'];
  $('#view').innerHTML = `
  ${hero('🧭', 'AI HR Assistant', 'HR <span class="grad">assistent</span>', 'ATS məlumatlarınız üzərində işləyən köməkçi. Status dəyişmək, məktub göndərmək kimi əməliyyatlar yalnız sizin təsdiqinizlə icra olunur.')}
  <div class="grid-tool">
    <div class="card"><h2><span class="ic">💬</span>Söhbət <button class="btn sm" id="as-new" style="margin-left:auto">Yeni söhbət</button></h2>
      <div class="chat" id="chat"></div>
      <div class="chips" style="margin-top:10px">${examples.map((x) => `<button type="button" class="chip" data-ex="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <form class="chat-input" id="as-form"><textarea name="message" placeholder="Sualınızı yazın…" required maxlength="4000"></textarea><button class="btn pri" type="submit">Göndər ${cost('assistant')}</button></form>
    </div>
    <div class="card"><h2><span class="ic">✅</span>Təsdiq gözləyən əməliyyatlar</h2><div id="as-actions"></div></div>
  </div>`;
  const drawActions = (list) => {
    $('#as-actions').innerHTML = list.length ? `<div class="stack">${list.slice(0, 20).map((a) => `<div class="list-item"><span class="small"><b>${esc(a.summary)}</b><br><span class="muted">${fmtDate(a.created_at)}</span>${a.status === 'approved' && a.result?.link ? `<br><a href="${esc(a.result.link)}" target="_blank" rel="noopener">${esc(a.result.link)}</a>` : ''}${a.status === 'failed' ? `<br><span class="badge r">${esc(a.result?.error)}</span>` : ''}</span>
      ${a.status === 'pending' && canEdit() ? `<span class="row"><button class="btn pri sm" data-ok="${esc(a.id)}">Təsdiqlə</button><button class="btn sm" data-no="${esc(a.id)}">Rədd et</button></span>` : `<span class="badge ${a.status === 'approved' ? 'g' : a.status === 'pending' ? 'b' : 'r'}">${esc(a.status)}</span>`}</div>`).join('')}</div>` : '<div class="empty"><b>Gözləyən əməliyyat yoxdur</b>Assistant əməliyyat təklif etdikdə burada görünəcək.</div>';
    $$('[data-ok],[data-no]').forEach((b) => b.addEventListener('click', () => busy(b, async () => {
      const out = await api(`assistant/actions/${b.dataset.ok || b.dataset.no}`, { method: 'POST', body: { approve: !!b.dataset.ok } });
      toast(out.status === 'approved' ? 'İcra olundu' : 'Rədd edildi');
      drawActions(await api('assistant/actions'));
    })));
  };
  drawActions(actions);
  const chat = $('#chat');
  const add = (role, text, extra = '') => { const d = document.createElement('div'); d.className = `msg ${role}`; d.innerHTML = esc(text) + extra; chat.append(d); chat.scrollTop = chat.scrollHeight; };
  if (CONV) (await api(`assistant/conversations/${CONV}`)).forEach((m) => add(m.role === 'user' ? 'user' : 'ai', m.content));
  else add('ai', 'Salam! ATS məlumatlarınızla bağlı sual verin: namizəd axtarışı, statistika, müsahibə nəticələri, məktub mətni…');
  $('#as-new').addEventListener('click', () => { CONV = null; viewAssistant(); });
  $$('[data-ex]').forEach((b) => b.addEventListener('click', () => { $('#as-form textarea').value = b.dataset.ex; $('#as-form textarea').focus(); }));
  $('#as-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const ta = $('#as-form textarea'); const message = ta.value.trim();
    if (!message) return;
    add('user', message); ta.value = '';
    busy(e.submitter, async () => {
      const r = await api('assistant/chat', { method: 'POST', body: { message, conversation_id: CONV } });
      CONV = r.conversation_id;
      const tools = r.steps.length ? `<div class="tools">İstifadə olunan məlumat: ${r.steps.map((s) => esc(s.tool)).join(' → ')}</div>` : '';
      const acts = r.proposed_actions.length ? `<div class="tools">⏳ ${r.proposed_actions.length} əməliyyat təsdiqinizi gözləyir (sağ panel)</div>` : '';
      add('ai', r.answer, tools + acts);
      if (r.proposed_actions.length) drawActions(await api('assistant/actions'));
    });
  });
  $('#as-form textarea').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#as-form').requestSubmit(); } });
}

// ---------- Analitika ----------
async function viewAnalytics() {
  const filters = await api('analytics/filters');
  $('#view').innerHTML = `
  ${hero('📊', 'AI Recruitment Analytics', 'İşə qəbul <span class="grad">analitikası</span>', 'Time to Hire, konversiyalar, mənbə effektivliyi, departament və recruiter göstəriciləri — real ATS məlumatlarından.')}
  <div class="card"><form id="an-f" class="grid-4" style="align-items:end">
    <div><label class="f">Başlanğıc</label><input type="date" name="from"></div><div><label class="f">Son</label><input type="date" name="to"></div>
    <div><label class="f">Departament</label><select name="department"><option value="">Hamısı</option>${filters.departments.map((d) => `<option>${esc(d)}</option>`).join('')}</select></div>
    <div><label class="f">Vakansiya</label><select name="vacancy_id"><option value="">Hamısı</option>${filters.vacancies.map((v) => `<option value="${esc(v.id)}">${esc(v.title)}</option>`).join('')}</select></div>
    <div><label class="f">HR əməkdaşı</label><select name="recruiter"><option value="">Hamısı</option>${filters.recruiters.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('')}</select></div>
    <div><label class="f">Kanal</label><select name="source"><option value="">Hamısı</option>${filters.sources.map((s) => `<option>${esc(s)}</option>`).join('')}</select></div>
    <div><label class="f">Status</label><select name="stage"><option value="">Hamısı</option>${Object.entries(STAGE).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div>
    <div class="row"><button class="btn pri" type="submit">Tətbiq et</button><button class="btn" type="button" id="an-ai">AI şərhi ${cost('analytics_insight')}</button></div>
  </form></div>
  <div id="an-ins"></div><div id="an-body" style="margin-top:20px"></div>`;
  const params = () => { const o = Object.fromEntries([...new FormData($('#an-f'))].filter(([, v]) => v)); return o; };
  const load = async () => draw(await api(`analytics?${new URLSearchParams(params())}`));
  $('#an-f').addEventListener('submit', (e) => { e.preventDefault(); busy(e.submitter, load); });
  $('#an-ai').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const { insights: ins } = await api('analytics/insights', { method: 'POST', body: params() });
    $('#an-ins').innerHTML = `<div class="card dark" style="margin-top:20px"><h2>✦ ${esc(ins.headline)}</h2><div class="stack">${ins.findings.map((f) => `<div><span class="badge ${f.severity === 'high' ? 'r' : f.severity === 'medium' ? 'y' : 'g'}">${esc(f.severity)}</span> <b>${esc(f.title)}</b><br><span style="opacity:.85">${esc(f.detail)}</span></div>`).join('')}</div><h3>Tövsiyələr</h3><ul class="clean">${ins.recommendations.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
  }));
  const k = (v, unit = '') => (v == null ? '—' : `${v}${unit}`);
  const draw = (m) => {
    const maxReached = Math.max(1, ...m.pipeline.map((p) => p.reached || 0));
    $('#an-body').innerHTML = `
      <div class="grid-3">
        <div class="kpi"><small>Time to Hire</small><b>${k(m.kpis.time_to_hire_days, ' gün')}</b><span>müraciətdən işə qəbula</span></div>
        <div class="kpi"><small>Time to Fill</small><b>${k(m.kpis.time_to_fill_days, ' gün')}</b><span>vakansiyanın açılmasından</span></div>
        <div class="kpi"><small>Cost per Hire</small><b>${k(m.kpis.cost_per_hire, ' ₼')}</b><span>${esc(m.notes.cost_per_hire || 'qeydə alınmış xərclər')}</span></div>
        <div class="kpi"><small>Application conversion</small><b>${k(m.kpis.application_conversion_rate, '%')}</b><span>qısa siyahıya keçən</span></div>
        <div class="kpi"><small>Interview conversion</small><b>${k(m.kpis.interview_conversion_rate, '%')}</b><span>müsahibədən təklifə</span></div>
        <div class="kpi"><small>Offer acceptance</small><b>${k(m.kpis.offer_acceptance_rate, '%')}</b><span>${m.totals.hires} işə qəbul / ${m.totals.applications} müraciət</span></div>
      </div>
      <div class="grid-2" style="margin-top:20px">
        <div class="card"><h2><span class="ic">🧪</span>Candidate pipeline</h2><div class="bars">${m.pipeline.filter((p) => p.reached != null).map((p) => `<div class="bar-row"><span>${STAGE[p.stage]} <span class="muted small">(hazırda ${p.current})</span></span><div class="bar"><i style="width:${(p.reached / maxReached) * 100}%"></i></div><b>${p.reached}</b></div>`).join('')}</div>
          <h3>Mərhələlər üzrə itki</h3><div class="bars">${m.dropoff.map((d) => `<div class="bar-row"><span>${STAGE[d.from]} → ${STAGE[d.to]}</span><div class="bar"><i style="width:${d.drop_rate ?? 0}%;background:linear-gradient(90deg,#f59e0b,#c0362c)"></i></div><b>${k(d.drop_rate, '%')}</b></div>`).join('')}</div></div>
        <div class="card"><h2><span class="ic">📡</span>Mənbə effektivliyi</h2>${table(m.sources, 'Kanal')}<h3>Departamentlər</h3>${table(m.departments, 'Departament')}</div>
      </div>
      <div class="grid-2" style="margin-top:20px">
        <div class="card"><h2><span class="ic">📋</span>Vakansiya performansı</h2>${m.vacancies.length ? `<div class="table-wrap"><table><thead><tr><th>Vakansiya</th><th>Açıq (gün)</th><th>Müraciət</th><th>Orta bal</th><th>Qəbul</th></tr></thead><tbody>${m.vacancies.map((v) => `<tr><td>${esc(v.title)}</td><td>${v.days_open}</td><td>${v.applications}</td><td>${k(v.avg_score)}</td><td>${v.hires}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Məlumat yoxdur</div>'}</div>
        <div class="card"><h2><span class="ic">👤</span>Recruiter performansı</h2>${table(m.recruiters, 'HR əməkdaşı')}<h3>Risk siqnalları</h3>${m.risks.length ? m.risks.map((r) => `<div class="list-item small" style="margin-bottom:6px">${esc(r.text)}<span class="badge ${r.severity === 'high' ? 'r' : 'y'}">${esc(r.severity)}</span></div>`).join('') : '<span class="muted small">Risk aşkarlanmadı</span>'}</div>
      </div>`;
  };
  const table = (rows, label) => (rows.length ? `<div class="table-wrap"><table><thead><tr><th>${label}</th><th>Müraciət</th><th>Qısa siyahı %</th><th>Orta bal</th><th>Qəbul</th></tr></thead><tbody>${rows.map((s) => `<tr><td>${esc(s.key)}</td><td>${s.applications}</td><td>${k(s.quality_rate, '%')}</td><td>${k(s.avg_score)}</td><td>${s.hires}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Məlumat yoxdur</div>');
  load();
}

// ---------- Parametrlər ----------
async function viewSettings() {
  const isOwner = ME.user.role === 'owner';
  const [credits, logs, team, auditLog, demo] = await Promise.all([api('credits'), canEdit() ? api('ai-logs') : { logs: [], summary: [] }, api('team'), isOwner ? api('audit') : [], api('demo')]);
  $('#view').innerHTML = `
  ${hero('⚙️', 'Parametrlər', 'Kredit, <span class="grad">inteqrasiya</span> və nəzarət', `AI provayder: ${ME.provider}. Hər AI əməliyyatı loqlanır, xərci və krediti qeydə alınır.`)}
  ${demoCard(demo)}
  <div class="grid-2">
    <div class="card"><h2><span class="ic">💳</span>AI kreditlər</h2>
      <div class="result-head"><div class="big">${credits.balance}</div><span class="muted">kredit balansı · bu ay istifadə: ${credits.month_usage}</span></div>
      <h3>Xidmət qiymətləri</h3><div class="chips">${Object.entries(ME.credit_costs).filter(([, v]) => v > 0).map(([k, v]) => `<span class="badge">${esc(k)}: ${v} kr</span>`).join('')}</div>
      <label class="f">Aylıq istifadə limiti (kredit, boş = limitsiz)</label>
      <div class="row"><input type="number" id="st-limit" min="0" value="${esc(ME.company.monthly_credit_limit ?? '')}" style="max-width:200px" ${isOwner ? '' : 'disabled'}><button class="btn sm" id="st-limit-save" ${isOwner ? '' : 'disabled'}>Saxla</button></div>
      <h3>Son əməliyyatlar</h3><div class="table-wrap"><table><thead><tr><th>Tarix</th><th>Səbəb</th><th>Dəyişiklik</th><th>Balans</th></tr></thead><tbody>${credits.ledger.slice(0, 15).map((l) => `<tr><td>${fmtDate(l.created_at)}</td><td>${esc(l.reason)}</td><td>${l.delta > 0 ? '+' : ''}${l.delta}</td><td>${l.balance}</td></tr>`).join('')}</tbody></table></div>
    </div>
    <div class="card"><h2><span class="ic">🔌</span>Reedup ATS inteqrasiyası</h2>
      <p class="small muted">Mövcud Reedup backend-i vakansiya və müraciətləri <span class="mono">X-Api-Key</span> başlığı ilə <span class="mono">${esc(API)}v1/…</span> ünvanına göndərir. Açar yalnız serverdə saxlanmalıdır.</p>
      <p class="small">Cari açar: <span class="mono">${esc(ME.company.api_key_prefix ? ME.company.api_key_prefix + '…' : 'yaradılmayıb')}</span></p>
      <button class="btn sm" id="st-key" ${isOwner ? '' : 'disabled'}>${ME.company.api_key_prefix ? 'Açarı yenilə' : 'API açarı yarat'}</button><div id="st-key-out"></div>
      <h3>Komanda</h3><div class="stack">${team.map((u) => `<div class="list-item small"><span><b>${esc(u.name)}</b> · ${esc(u.email)}</span><span class="badge">${esc(u.role)}</span></div>`).join('')}</div>
      ${isOwner ? `<form id="st-team" style="margin-top:10px"><div class="grid-2"><input type="text" name="name" placeholder="Ad" required><input type="email" name="email" placeholder="E-poçt" required></div><div class="grid-2" style="margin-top:8px"><input type="password" name="password" placeholder="Müvəqqəti şifrə (8+)" minlength="8" required><select name="role"><option value="hr">HR</option><option value="viewer">Yalnız baxış</option><option value="owner">Sahib</option></select></div><button class="btn sm" style="margin-top:8px" type="submit">İstifadəçi əlavə et</button></form>` : ''}
    </div>
  </div>
  ${canEdit() ? '<div class="card" style="margin-top:20px" id="st-email"><div class="rd-loading" style="padding:20px 0"><div class="track"><i></i></div></div></div>' : ''}
  ${canEdit() ? `<div class="card" style="margin-top:20px"><h2><span class="ic">🧾</span>AI istifadə və xərc (bu ay)</h2>
    ${logs.summary.length ? `<div class="table-wrap"><table><thead><tr><th>Xidmət</th><th>Çağırış</th><th>Giriş token</th><th>Çıxış token</th><th>Xərc (USD)</th><th>Kredit</th><th>Xəta</th></tr></thead><tbody>${logs.summary.map((s) => `<tr><td>${esc(s.service)}</td><td>${s.calls}</td><td>${s.input_tokens}</td><td>${s.output_tokens}</td><td>$${s.cost_usd}</td><td>${s.credits}</td><td>${s.errors}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Bu ay AI əməliyyatı yoxdur</div>'}
    <h3>Son çağırışlar</h3><div class="table-wrap"><table><thead><tr><th>Tarix</th><th>Xidmət</th><th>Model</th><th>Token</th><th>Müddət</th><th>Status</th></tr></thead><tbody>${logs.logs.slice(0, 25).map((l) => `<tr><td>${fmtDate(l.created_at)}</td><td>${esc(l.service)}</td><td class="mono">${esc(l.provider)}/${esc(l.model || '—')}</td><td>${l.input_tokens}/${l.output_tokens}</td><td>${l.duration_ms ?? '—'} ms</td><td>${l.status === 'ok' ? '<span class="badge g">ok</span>' : `<span class="badge r" title="${esc(l.error)}">xəta</span>`}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
  ${isOwner ? `<div class="card" style="margin-top:20px"><h2><span class="ic">🛡️</span>Audit jurnalı</h2><div class="table-wrap"><table><thead><tr><th>Tarix</th><th>İstifadəçi</th><th>Əməliyyat</th><th>Obyekt</th></tr></thead><tbody>${auditLog.slice(0, 40).map((a) => `<tr><td>${fmtDate(a.created_at)}</td><td>${esc(a.user_name || 'sistem')}</td><td class="mono">${esc(a.action)}</td><td class="mono">${esc(a.entity || '')} ${esc(a.entity_id || '')}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
  bindDemo();
  if ($('#st-email')) emailSettings($('#st-email')).catch((e) => { $('#st-email').innerHTML = `<div class="empty"><b>E-poçt</b>${esc(e.message)}</div>`; });
  $('#st-limit-save').addEventListener('click', (e) => busy(e.currentTarget, async () => { await api('settings/limits', { method: 'PUT', body: { monthly_credit_limit: $('#st-limit').value } }); toast('Limit saxlanıldı'); ME = await api('me'); }));
  $('#st-key').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (ME.company.api_key_prefix && !await ask('Köhnə açar dərhal etibarsız olacaq. Davam edilsin?')) return;
    busy(btn, async () => { const k = await api('settings/api-key', { method: 'POST' }); $('#st-key-out').innerHTML = `<div class="notice g" style="margin-top:10px"><b>Yeni açar:</b><br><span class="mono" style="word-break:break-all">${esc(k.api_key)}</span><br>${esc(k.note)}</div>`; ME = await api('me'); });
  });
  $('#st-team')?.addEventListener('submit', (e) => { e.preventDefault(); busy(e.submitter, async () => { const r = await api('team', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast(r.emailed ? 'İstifadəçi əlavə edildi, dəvət məktubu göndərildi' : 'İstifadəçi əlavə edildi'); route(); }); });
}

// P2/P3 modulları (p2p3.js) üçün ortaq köməkçilər
const getME = () => ME;
export { API, $, $$, esc, fmtDate, STAGE, REC, api, toast, busy, cost, ring, scoreBadge, hero, disclaimer, modal, ask, canEdit, route, getME, candidateDetail, refreshBell };

boot();
