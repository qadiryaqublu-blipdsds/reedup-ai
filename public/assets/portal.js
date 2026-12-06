// Token ilə açılan səhifələr (giriş tələb etmir): psixometrik test (/t), işçi bilik testi (/k), referans (/r),
// exit interview (/e), karyera köməkçisi və müsahibə məşqi (/c), işçinin məzuniyyət səhifəsi (/m).
const parts = location.pathname.split('/').filter(Boolean);
const token = parts.pop();
const kind = parts.pop();
const BASE = { t: 'tests', k: 'knowledge', r: 'references', e: 'exit', c: 'career', m: 'leave' }[kind];
const API = new URL(`../api/public/${BASE}/${encodeURIComponent(token)}`, location.href).pathname;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');

async function call(path = '', method = 'GET', body, form) {
  const r = await fetch(API + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: form || (body ? JSON.stringify(body) : undefined) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Xəta (${r.status})`);
  return data;
}
function toast(msg, err) {
  const el = document.createElement('div');
  el.className = `toast${err ? ' err' : ''}`;
  el.textContent = msg;
  $('#toast').append(el);
  setTimeout(() => el.remove(), 4500);
}
async function busy(btn, fn) {
  if (btn.disabled) return;
  const html = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Gözləyin…';
  try { return await fn(); } catch (e) { toast(e.message, true); } finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = html; } }
}
const heroHtml = (icon, kicker, title, text = '') => `<section class="page-hero"><div><span class="kicker"><i></i>${esc(kicker)}</span><div class="title"><span class="hero-icon">${icon}</span><div><h1>${title}</h1>${text ? `<p>${text}</p>` : ''}</div></div></div></section>`;
const doneHtml = (title, text) => heroHtml('✓', 'Tamamlandı', esc(title), esc(text));
const li = (arr) => (arr?.length ? `<ul class="clean small">${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted small">—</p>');
const fail = (msg) => { view.innerHTML = `<div class="empty"><b>Səhifə açıla bilmədi</b>${esc(msg)}</div>`; };

// ---------- Vaxtlı test (psixometrik və bilik testi) ----------
let timerId = null;
function timedTest(d, { title, onDone }) {
  const answers = Object.fromEntries(d.items.filter((it) => it.answer != null).map((it) => [it.id, it.answer]));
  const skew = Date.now() - new Date(d.server_now).getTime();
  const deadline = new Date(d.deadline_at).getTime() + skew;
  view.innerHTML = `${heroHtml('⏱️', d.company || '', esc(title), `${d.items.length} sual · <b id="tt-left" class="mono"></b> qalıb · <span id="tt-cnt">${Object.keys(answers).length}</span>/${d.items.length} cavablandırılıb`)}
  <form id="tt" class="stack">${d.items.map((it, i) => `<div class="card"><div class="section-label" style="margin-top:0">Sual ${i + 1} / ${d.items.length}</div><h3 style="margin:0 0 6px">${esc(it.q)}</h3>
    ${it.type === 'likert' ? `<div class="likert">${(d.likert_labels || ['1', '2', '3', '4', '5']).map((l, k) => `<label><input type="radio" name="${esc(it.id)}" value="${k + 1}" ${it.answer === k + 1 ? 'checked' : ''}>${esc(l)}</label>`).join('')}</div>`
      : it.options.map((o, k) => `<label class="opt"><input type="radio" name="${esc(it.id)}" value="${k}" ${it.answer === k ? 'checked' : ''}> <span>${esc(o)}</span></label>`).join('')}</div>`).join('')}
    <button class="btn pri block" type="submit">Testi təqdim et</button></form>`;
  let saveT;
  const save = () => call('/answers', 'PUT', { answers }).catch((e) => toast(e.message, true));
  $('#tt').addEventListener('change', (e) => {
    if (e.target.type !== 'radio') return;
    answers[e.target.name] = Number(e.target.value);
    $('#tt-cnt').textContent = Object.keys(answers).length;
    clearTimeout(saveT); saveT = setTimeout(save, 600);
  });
  const submit = async (auto) => {
    clearInterval(timerId); clearTimeout(saveT);
    try { const out = await call('/submit', 'POST', { answers }); onDone(out, auto); } catch (e) { toast(e.message, true); }
  };
  $('#tt').addEventListener('submit', (e) => {
    e.preventDefault();
    const left = d.items.length - Object.keys(answers).length;
    if (left && !confirm(`${left} suala cavab verilməyib. Yenə də təqdim edilsin?`)) return;
    e.submitter.disabled = true; submit(false);
  });
  const tick = () => {
    const ms = deadline - Date.now();
    if (ms <= 0) { $('#tt-left').textContent = '0:00'; toast('Vaxt bitdi — cavablar təqdim olunur'); submit(true); return; }
    const s = Math.ceil(ms / 1000);
    $('#tt-left').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  clearInterval(timerId); timerId = setInterval(tick, 500); tick();
}

async function assessment() {
  const d = await call();
  if (d.status === 'completed') { view.innerHTML = doneHtml('Test tamamlanıb', 'Cavablarınız işəgötürənə çatdırılıb. Təşəkkür edirik!'); return; }
  if (d.status === 'in_progress' && d.items) return timedTest(d, { title: d.title, onDone: () => { view.innerHTML = doneHtml('Təşəkkür edirik!', 'Test cavablarınız qəbul edildi. Nəticələr işəgötürənin HR əməkdaşına təqdim olunur.'); } });
  view.innerHTML = `${heroHtml('🧠', d.company || 'Qiymətləndirmə', d.candidate_first_name ? `Salam, ${esc(d.candidate_first_name)}!` : 'Xoş gəlmisiniz!', esc(d.title))}
  <div class="card"><h2><span class="ic">ⓘ</span>Təlimat</h2><ul class="clean">
    <li>${d.item_count} sual, vaxt: <b>${d.time_limit_min} dəqiqə</b>. "Başla" düyməsini basdıqdan sonra vaxt sayılmağa başlayır və dayandırıla bilməz.</li>
    <li>Cavablar avtomatik yadda saxlanılır. Vaxt bitəndə test avtomatik təqdim olunur.</li>
    <li>Sakit yerdə, fasiləsiz icra edin. Kənar köməkdən istifadə etməyin.</li>
    <li>Nəticələr işə qəbul qərarında yalnız əlavə məlumat kimi istifadə olunur; yekun qərarı insan verir.</li></ul>
    <label class="check"><input type="checkbox" id="ok"> Cavablarımın işə qəbul məqsədilə emalına razıyam.</label>
    <button class="btn pri block" id="go" disabled style="margin-top:16px">Testə başla →</button></div>`;
  $('#ok').addEventListener('change', (e) => { $('#go').disabled = !e.target.checked; });
  $('#go').addEventListener('click', (e) => busy(e.currentTarget, async () => { const s = await call('/start', 'POST', { accept: true }); timedTest(s, { title: s.title, onDone: () => { view.innerHTML = doneHtml('Təşəkkür edirik!', 'Test cavablarınız qəbul edildi.'); } }); }));
}

async function knowledge() {
  const d = await call();
  const result = (score, passed) => `${heroHtml(passed ? '🎉' : '📘', d.company || '', passed ? 'Testi keçdiniz!' : 'Test tamamlandı', esc(d.title))}<div class="card"><div class="big">${score}%</div><p>Keçid balı: ${d.pass_score}%. ${passed ? 'Təbriklər!' : 'Materialı təkrar nəzərdən keçirməyiniz tövsiyə olunur — rəhbəriniz/HR sizə yenidən test təyin edə bilər.'}</p></div>`;
  if (d.status === 'completed') { view.innerHTML = result(d.score, d.passed); return; }
  const run = (s) => timedTest(s, { title: s.title, onDone: (out) => { view.innerHTML = result(out.score, out.passed); } });
  if (d.status === 'in_progress' && d.items) return run(d);
  view.innerHTML = `${heroHtml('📘', d.company || 'Təlim', d.first_name ? `Salam, ${esc(d.first_name)}!` : 'Bilik testi', esc(d.title))}
  <div class="card"><ul class="clean"><li>${d.item_count} sual · ${d.time_limit_min} dəqiqə · keçid balı ${d.pass_score}%</li><li>Başladıqdan sonra vaxt dayandırılmır; vaxt bitəndə test avtomatik təqdim olunur.</li></ul>
    <button class="btn pri block" id="go" style="margin-top:16px">Testə başla →</button></div>`;
  $('#go').addEventListener('click', (e) => busy(e.currentTarget, async () => run(await call('/start', 'POST', {}))));
}

// ---------- Referans ----------
async function reference() {
  const d = await call();
  if (d.role === 'candidate') {
    if (d.status === 'declined') { view.innerHTML = doneHtml('Qeyd edildi', 'Referans yoxlamasından imtina etdiniz. İşəgötürən məlumatlandırıldı.'); return; }
    if (d.consent_given) { view.innerHTML = doneHtml('Razılığınız qeydə alındı', 'İşəgötürən göstərdiyiniz şəxslə əlaqə saxlaya bilər. Təşəkkür edirik!'); return; }
    view.innerHTML = `${heroHtml('📞', d.company || '', 'Referans yoxlamasına razılıq', d.vacancy ? esc(d.vacancy) : '')}
    <div class="card"><p>${esc(d.company)} işə qəbul prosesi çərçivəsində aşağıdakı şəxslə əlaqə saxlayaraq sizin haqqınızda peşəkar rəy almaq istəyir:</p>
      <div class="q-item"><b>${esc(d.referee.name)}</b><br><span class="muted small">${esc([d.referee.relation, d.referee.company].filter(Boolean).join(' · '))}</span></div>
      <ul class="clean small" style="margin-top:12px"><li>Rəy yalnız peşəkar fəaliyyətinizə aiddir və yalnız bu işə qəbul qərarı üçün istifadə olunur.</li><li>Razılıq verməmək hüququnuz var.</li></ul>
      <div class="row" style="margin-top:16px"><button class="btn pri" id="yes">Razıyam</button><button class="btn" id="no">Razı deyiləm</button></div></div>`;
    $('#yes').addEventListener('click', (e) => busy(e.currentTarget, async () => { await call('/candidate', 'POST', { accept: true }); reference(); }));
    $('#no').addEventListener('click', (e) => { if (!confirm('Razılıq verməmək qərarınız təsdiqlənsin?')) return; busy(e.currentTarget, async () => { await call('/candidate', 'POST', { accept: false }); reference(); }); });
    return;
  }
  if (d.status === 'completed') { view.innerHTML = doneHtml('Təşəkkür edirik!', 'Rəyiniz qəbul edildi.'); return; }
  if (!d.consent_given) {
    view.innerHTML = `${heroHtml('📞', d.company || '', `Hörmətli ${esc(d.referee_name || '')}`, `${esc(d.candidate_name || 'Namizəd')} haqqında referans sorğusu${d.vacancy ? ` · ${esc(d.vacancy)}` : ''}`)}
    <div class="card"><p>Namizəd sizi referans şəxs kimi göstərib və sizinlə əlaqə saxlanmasına razılıq verib. Sorğu təxminən 5–10 dəqiqə çəkir.</p>
      <ul class="clean small"><li>Cavablarınız yalnız işə qəbul qərarı üçün istifadə olunur və AI ilə xülasə edilərək HR-a təqdim olunur.</li><li>Yalnız peşəkar fəaliyyət barədə yazın; sağlamlıq, ailə və digər şəxsi məlumatları qeyd etməyin.</li></ul>
      <label class="check"><input type="checkbox" id="ok"> Cavablarımın bu məqsədlə emalına razıyam.</label>
      <button class="btn pri block" id="go" disabled style="margin-top:16px">Davam et →</button></div>`;
    $('#ok').addEventListener('change', (e) => { $('#go').disabled = !e.target.checked; });
    $('#go').addEventListener('click', (e) => busy(e.currentTarget, async () => { await call('/consent', 'POST', { accept: true }); reference(); }));
    return;
  }
  view.innerHTML = `${heroHtml('📝', d.company || '', `${esc(d.candidate_name || 'Namizəd')} haqqında rəy`)}
  <form id="rf" class="stack">${d.questions.map((q, i) => `<div class="card"><div class="section-label" style="margin-top:0">Sual ${i + 1} / ${d.questions.length}</div><h3 style="margin:0 0 10px">${esc(q.q)}</h3>
    ${q.type === 'rating' ? `<div class="likert">${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="${esc(q.id)}" value="${n}">${n}${n === 1 ? ' — zəif' : n === 5 ? ' — əla' : ''}</label>`).join('')}</div>` : `<textarea name="${esc(q.id)}" maxlength="4000" style="min-height:110px"></textarea>`}</div>`).join('')}
    <button class="btn pri block" type="submit">Rəyi göndər</button></form>`;
  $('#rf').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const answers = d.questions.map((q) => ({ question_id: q.id, answer: String(f.get(q.id) ?? '') }));
    if (!answers.some((a) => a.answer.trim())) return toast('Ən azı bir suala cavab verin', true);
    busy(e.submitter, async () => { await call('/submit', 'POST', { answers }); view.innerHTML = doneHtml('Təşəkkür edirik!', 'Rəyiniz qəbul edildi.'); });
  });
}

// ---------- Səs yazısı (exit və məşq üçün, yalnız mətnə çevirmək üçün) ----------
function recorder(btn, onText, path) {
  let rec = null; let chunks = []; let stream = null; let started = 0;
  btn.addEventListener('click', async () => {
    if (rec?.state === 'recording') { rec.stop(); return; }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('Brauzer səs yazmanı dəstəkləmir', true);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        btn.textContent = '🎙️ Səslə cavab ver';
        if (Date.now() - started < 1500) return toast('Yazı çox qısadır', true);
        const blob = new Blob(chunks, { type: (rec.mimeType || 'audio/webm').split(';')[0] });
        const fd = new FormData(); fd.append('audio', blob, `a.${blob.type.includes('mp4') ? 'm4a' : 'webm'}`);
        await busy(btn, async () => { const out = await call(path, 'POST', undefined, fd); onText(out.transcript); });
      };
      rec.start(); started = Date.now();
      btn.textContent = '■ Dayandır və mətnə çevir';
      setTimeout(() => rec?.state === 'recording' && rec.stop(), 180000);
    } catch (e) { toast(`Mikrofon icazəsi alınmadı: ${e.message}`, true); }
  });
}

// ---------- Exit interview ----------
async function exitInterview() {
  const d = await call();
  if (d.status === 'completed') { view.innerHTML = doneHtml('Təşəkkür edirik!', 'Cavablarınız qəbul edildi. Uğurlar arzulayırıq!'); return; }
  if (!d.consent_given) {
    view.innerHTML = `${heroHtml('🚪', d.company || '', 'Ayrılma müsahibəsi', 'Fikirləriniz şirkətin iş mühitini yaxşılaşdırmağa kömək edəcək.')}
    <div class="card"><ul class="clean"><li>Bir neçə sual — yazılı və ya səsli cavab verə bilərsiniz (səs yalnız mətnə çevrilir, saxlanılmır).</li>
      ${d.anonymous ? `<li><b>Anonim:</b> adınız HR-a göstərilmir; departament məlumatı yalnız ən az ${d.min_group} cavab olduqda ümumiləşdirilmiş şəkildə görünür.</li>` : '<li>Cavablarınız HR tərəfindən adınızla birlikdə görünəcək.</li>'}
      <li>Cavablar AI ilə xülasə edilir və yalnız iş mühitinin təkmilləşdirilməsi üçün istifadə olunur.</li></ul>
      <label class="check"><input type="checkbox" id="ok"> Razıyam.</label><button class="btn pri block" id="go" disabled style="margin-top:16px">Başla →</button></div>`;
    $('#ok').addEventListener('change', (e) => { $('#go').disabled = !e.target.checked; });
    $('#go').addEventListener('click', (e) => busy(e.currentTarget, async () => { await call('/consent', 'POST', { accept: true }); exitInterview(); }));
    return;
  }
  const ans = Object.fromEntries((d.answers || []).map((a) => [a.question_id, a.answer]));
  view.innerHTML = `${heroHtml('📝', d.company || '', 'Ayrılma müsahibəsi', 'Cavablar avtomatik yadda saxlanılır. <span id="sv" class="badge g hidden">saxlanıldı</span>')}
  <form id="xf" class="stack">
    <div class="card"><h3 style="margin-top:0">Qiymətləndirin (1 — çox pis, 5 — əla)</h3>${Object.entries(d.rating_labels).map(([k, l]) => `<div style="margin-top:10px"><b class="small">${esc(l)}</b><div class="likert">${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="r_${k}" value="${n}" ${d.ratings?.[k] === n ? 'checked' : ''}>${n}</label>`).join('')}</div></div>`).join('')}</div>
    ${d.questions.map((q, i) => `<div class="card"><div class="section-label" style="margin-top:0">Sual ${i + 1} / ${d.questions.length}</div><h3 style="margin:0 0 10px">${esc(q.q)}</h3><textarea name="${esc(q.id)}" maxlength="5000" style="min-height:110px">${esc(ans[q.id] || '')}</textarea><button type="button" class="btn sm" data-mic="${esc(q.id)}" style="margin-top:8px">🎙️ Səslə cavab ver</button></div>`).join('')}
    <button class="btn pri block" type="submit">Göndər</button></form>`;
  const collect = () => {
    const f = new FormData($('#xf'));
    return { answers: d.questions.map((q) => ({ question_id: q.id, answer: String(f.get(q.id) || '') })), ratings: Object.fromEntries(Object.keys(d.rating_labels).map((k) => [k, Number(f.get(`r_${k}`)) || null]).filter(([, v]) => v)) };
  };
  let t;
  const autosave = () => { clearTimeout(t); t = setTimeout(async () => { try { await call('/answers', 'PUT', collect()); $('#sv').classList.remove('hidden'); setTimeout(() => $('#sv')?.classList.add('hidden'), 1500); } catch (e) { toast(e.message, true); } }, 1000); };
  $('#xf').addEventListener('input', autosave);
  $('#xf').addEventListener('change', autosave);
  $$('[data-mic]').forEach((b) => recorder(b, (text) => { const ta = $(`[name="${CSS.escape(b.dataset.mic)}"]`); ta.value = [ta.value, text].filter(Boolean).join(' '); autosave(); }, '/transcribe'));
  $('#xf').addEventListener('submit', (e) => {
    e.preventDefault();
    const body = collect();
    if (!body.answers.some((a) => a.answer.trim())) return toast('Ən azı bir suala cavab verin', true);
    busy(e.submitter, async () => { clearTimeout(t); await call('/submit', 'POST', body); view.innerHTML = doneHtml('Təşəkkür edirik!', 'Cavablarınız qəbul edildi. Uğurlar arzulayırıq!'); });
  });
}


// ---------- Məzuniyyət (işçi özü görür; namizəd portalında da göstərilir) ----------
const LV_ST = { pending: ['gözləyir', 'y'], approved: ['təsdiqlənib', 'g'], rejected: ['rədd edilib', 'r'], cancelled: ['ləğv edilib', ''] };
const lvDays = (n) => `${Number(n ?? 0).toLocaleString('az-AZ', { maximumFractionDigits: 1 })} gün`;
const lvDate = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('.') : '—'); // 18.12.2026
// Eyni ildə olan aralıq qısa yazılır: 18.12 – 22.12.2026
const lvRange = (a, b) => (String(a).slice(0, 4) === String(b).slice(0, 4) ? `${lvDate(a).slice(0, 5)} – ${lvDate(b)}` : `${lvDate(a)} – ${lvDate(b)}`);
const lvSpan = (a, b) => (a && b && b >= a ? Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1 : 0);

function leaveSummaryHtml(L) {
  const b = L.balance;
  const tone = b.remaining < 0 ? 'r' : b.remaining < 5 ? 'y' : 'g';
  return `<div class="grid-4">
      <div class="kpi"><small>Qalan məzuniyyət</small><b><span class="badge ${tone}" style="font-size:22px;padding:6px 12px">${lvDays(b.remaining)}</span></b><span>${b.year}-ci il üzrə</span></div>
      <div class="kpi"><small>İstifadə etmisiniz</small><b>${lvDays(b.used)}</b><span>bu il</span></div>
      <div class="kpi"><small>Bu ilin hüququ</small><b>${lvDays(b.entitled)}</b><span>illik ${lvDays(b.per_year)}${b.carryover ? ` · əvvəlki illərdən ${lvDays(b.carryover)}` : ''}</span></div>
      <div class="kpi"><small>Təsdiq gözləyir</small><b>${lvDays(b.pending)}</b><span>istifadə edə bilərsiniz: ${lvDays(b.available)}</span></div>
    </div>
    ${L.on_leave ? `<div class="notice g" style="margin-top:14px">🌴 Hazırda məzuniyyətdəsiniz — <b>${lvDate(L.on_leave.end_date)}</b> tarixinədək.</div>` : L.next ? `<div class="notice" style="margin-top:14px">Növbəti məzuniyyətiniz: <b>${lvRange(L.next.start_date, L.next.end_date)}</b> (${lvDays(L.next.days)})</div>` : ''}
    ${b.other.sick || b.other.unpaid || b.other.other ? `<p class="small muted" style="margin-top:10px">Bu il digər: xəstəlik ${lvDays(b.other.sick)} · ödənişsiz ${lvDays(b.other.unpaid)} · digər ${lvDays(b.other.other)} (qalıqdan çıxılmır)</p>` : ''}`;
}

function leaveHistoryHtml(L, { canCancel = false } = {}) {
  if (!L.records.length) return '<p class="muted small">Hələ məzuniyyət qeydi yoxdur.</p>';
  // Telefonda da sığsın deyə: status və düymə vəzifə xanasının altında, ayrıca sütun yoxdur
  return `<div class="table-wrap"><table><thead><tr><th>Məzuniyyət</th><th>Tarix</th><th>Gün</th></tr></thead><tbody>${L.records.map((r) => {
    const st = LV_ST[r.status] || [r.status, ''];
    return `<tr><td>${esc(L.types[r.type] || r.type)}<br><span class="badge ${st[1]}">${esc(st[0])}</span>${r.note ? `<br><span class="small muted">${esc(r.note)}</span>` : ''}${r.decision_note ? `<br><span class="small muted">HR: ${esc(r.decision_note)}</span>` : ''}${canCancel && r.status === 'pending' ? `<br><button class="btn sm" type="button" data-lv-cancel="${esc(r.id)}" style="margin-top:6px">Geri götür</button>` : ''}</td><td style="white-space:nowrap">${lvRange(r.start_date, r.end_date)}</td><td style="white-space:nowrap">${lvDays(r.days)}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

async function leavePage(d0) {
  const d = d0 || await call();
  const name = d.employee.first_name;
  view.innerHTML = `${heroHtml('🌴', d.company || '', name ? `Salam, ${esc(name)}!` : 'Məzuniyyətim', `${esc(d.employee.position || '')}${d.employee.department ? ` · ${esc(d.employee.department)}` : ''} — məzuniyyət qalığınız və tarixçəniz`)}
  <div class="card">${leaveSummaryHtml(d)}</div>
  <div class="card"><h2><span class="ic">📝</span>Məzuniyyət sorğusu</h2>
    <form id="lv-req" class="stack" style="gap:6px">
      <div class="grid-2"><div><label class="f">Növ</label><select name="type">${d.request_types.map((t) => `<option value="${t}">${esc(d.types[t])}</option>`).join('')}</select></div><div><label class="f">Gün sayı</label><input type="text" name="days" readonly id="lv-n" placeholder="tarixləri seçin"></div></div>
      <div class="grid-2"><div><label class="f">Başlama</label><input type="date" name="start_date" min="${esc(d.today)}" required></div><div><label class="f">Bitmə (daxil)</label><input type="date" name="end_date" min="${esc(d.today)}" required></div></div>
      <label class="f">Qeyd (istəyə bağlı)</label><input type="text" name="note" maxlength="500" placeholder="məs. ailə səfəri">
      <p class="small muted" style="margin:4px 0 0">Gün sayı təqvim günü ilə hesablanır. Sorğu HR-a gedir; təsdiqləndikdən sonra qalığınızdan çıxılır.</p>
      <button class="btn pri block" type="submit" style="margin-top:8px">Sorğu göndər</button>
    </form></div>
  <div class="card"><h2><span class="ic">🗂️</span>Tarixçə</h2>${leaveHistoryHtml(d, { canCancel: true })}</div>
  <p class="small muted" style="text-align:center">Bu səhifə yalnız sizin üçündür — linki başqası ilə paylaşmayın. Səhifəni telefonda əlfəcinə əlavə edin ki, hər dəfə asan açasınız.</p>`;
  const f = $('#lv-req');
  const upd = () => { if (f.start_date.value && (!f.end_date.value || f.end_date.value < f.start_date.value)) f.end_date.value = f.start_date.value; const n = lvSpan(f.start_date.value, f.end_date.value); $('#lv-n').value = n ? `${n} gün` : ''; };
  f.start_date.addEventListener('change', upd); f.end_date.addEventListener('change', upd);
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(f)); delete body.days;
    busy(e.submitter, async () => { const out = await call('/requests', 'POST', body); toast('Sorğunuz HR-a göndərildi'); leavePage(out); });
  });
  $$('[data-lv-cancel]').forEach((b) => b.addEventListener('click', () => busy(b, async () => { const out = await call(`/requests/${b.dataset.lvCancel}/cancel`, 'POST', {}); toast('Sorğu geri götürüldü'); leavePage(out); })));
}

// ---------- Karyera köməkçisi + müsahibə məşqi ----------
async function career(tab = 'cv') {
  const d = await call();
  if (!d.consent_given) {
    view.innerHTML = `${heroHtml('🚀', d.company || '', d.first_name ? `Salam, ${esc(d.first_name)}!` : 'Karyera köməkçisi', 'CV-nizi gücləndirin, karyera planı qurun və müsahibəyə hazırlaşın.')}
    <div class="card"><ul class="clean"><li>CV-nizin AI təhlili və təkmilləşdirmə nümunələri</li><li>Hədəf vəzifəyə uyğun CV qaralaması</li><li>Karyera inkişaf planı</li><li>Müsahibə məşqi — rəy yalnız sizə göstərilir, işəgötürənə qiymətləndirmə kimi göndərilmir</li></ul>
      <label class="check"><input type="checkbox" id="ok"> CV məlumatlarımın bu xidmət üçün AI ilə emalına razıyam.</label>
      <label class="check"><input type="checkbox" id="mt"> ${esc(d.company || 'Şirkət')} mənə uyğun digər vakansiyaları təklif edə bilər (istəyə bağlı).</label>
      <button class="btn pri block" id="go" disabled style="margin-top:16px">Başla →</button></div>`;
    $('#ok').addEventListener('change', (e) => { $('#go').disabled = !e.target.checked; });
    $('#go').addEventListener('click', (e) => busy(e.currentTarget, async () => { await call('/consent', 'POST', { accept: true, matching: $('#mt').checked }); career(); }));
    return;
  }
  const a = d.analysis; const cvd = d.cv_draft; const p = d.plan;
  const u = d.units;
  view.innerHTML = `${heroHtml('🚀', d.company || '', 'Karyera köməkçisi', `${d.target_role ? `Hədəf: ${esc(d.target_role)} · ` : ''}AI limiti: <b>${d.units_left}</b> vahid qalıb`)}
  <div class="card"><div class="tabs">${[['cv', 'CV analizi'], ['plan', 'Karyera planı'], ['prep', 'Müsahibə məşqi'], ['jobs', 'Vakansiyalar'], ...(d.leave ? [['leave', 'Məzuniyyət']] : [])].map(([k, l]) => `<button type="button" data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div data-pane="cv" class="${tab === 'cv' ? '' : 'hidden'}">
      <div class="row"><input id="c-role" value="${esc(d.target_role || '')}" placeholder="Hədəf vəzifə" style="max-width:280px"><button class="btn pri sm" id="c-an">CV-ni təhlil et (${u.cv_analysis} vahid)</button><button class="btn sm" id="c-rw">CV-ni yenidən yaz (${u.cv_rewrite} vahid)</button></div>
      ${a ? `<h3>Ümumi təhlil</h3><p class="small">${esc(a.summary)}</p><div class="grid-2"><div><h3>Güclü tərəflər</h3>${li(a.strengths)}</div><div><h3>Zəif tərəflər</h3>${li(a.weaknesses)}</div></div>
        ${a.missing_sections?.length ? `<h3>Çatışmayan bölmələr</h3>${li(a.missing_sections)}` : ''}
        <h3>Təkmilləşdirmə</h3><div class="stack" style="gap:8px">${(a.improvements || []).map((x) => `<div class="q-item small"><b>${esc(x.section)}:</b> ${esc(x.suggestion)}${x.example ? `<div class="evidence">Nümunə: ${esc(x.example)}</div>` : ''}</div>`).join('')}</div>
        <h3>Bacarıq boşluqları</h3><div class="stack" style="gap:8px">${(a.skill_gaps || []).map((x) => `<div class="q-item small"><b>${esc(x.skill)}</b> — ${esc(x.why)}<br><span class="muted">Necə öyrənmək: ${esc(x.how_to_learn)}</span></div>`).join('')}</div>` : ''}
      ${cvd ? `<h3>CV qaralaması</h3><textarea readonly style="min-height:320px">${esc(cvd.cv_text)}</textarea><button class="btn sm" id="c-copy" style="margin-top:8px">Kopyala</button>${cvd.notes?.length ? `<h3>Özünüz tamamlayın</h3>${li(cvd.notes)}` : ''}<p class="muted small">AI yeni fakt uydurmur — qaralamanı yoxlayıb öz məlumatlarınızla tamamlayın.</p>` : ''}
    </div>
    <div data-pane="plan" class="${tab === 'plan' ? '' : 'hidden'}">
      <div class="row"><input id="c-goal" placeholder="Karyera məqsədiniz (məs. 3 ilə komanda rəhbəri)" style="flex:1"><button class="btn pri sm" id="c-plan">Plan qur (${u.career_plan} vahid)</button></div>
      ${p ? `<h3>Hazırkı mövqe</h3><p class="small">${esc(p.current_position)}</p><h3>Mümkün yollar</h3><div class="stack" style="gap:8px">${(p.paths || []).map((x) => `<div class="q-item small"><b>${esc(x.role)}</b> · ${esc(x.timeframe)}${li(x.requirements)}</div>`).join('')}</div>
        <h3>Addımlar</h3><div class="stack" style="gap:6px">${(p.steps || []).map((x) => `<div class="list-item small"><span><b>${esc(x.horizon)}:</b> ${esc(x.action)}</span><span class="muted">${esc(x.outcome)}</span></div>`).join('')}</div>
        <h3>Öyrənmə</h3>${li((p.learning || []).map((x) => `${x.topic} (${x.format}) — ${x.reason}`))}` : ''}
    </div>
    <div data-pane="prep" class="${tab === 'prep' ? '' : 'hidden'}" id="prep"></div>
    ${d.leave ? `<div data-pane="leave" class="${tab === 'leave' ? '' : 'hidden'}">${leaveSummaryHtml(d.leave)}<h3>Tarixçə</h3>${leaveHistoryHtml(d.leave)}<p class="small muted">Məzuniyyət sorğusu üçün HR-dan şəxsi məzuniyyət linkinizi istəyin.</p></div>` : ''}
    <div data-pane="jobs" class="${tab === 'jobs' ? '' : 'hidden'}">
      ${d.consent_matching ? (d.vacancies.length ? `<div class="stack" style="gap:8px">${d.vacancies.map((v) => `<div class="list-item"><span><b>${esc(v.title)}</b></span><span class="badge">${v.score}% uyğun</span></div>`).join('')}</div>` : '<p class="muted">Hazırda profilinizə uyğun açıq vakansiya tapılmadı.</p>')
        : `<p class="small">Uyğun vakansiyaları görmək üçün razılıq verin.</p><button class="btn sm" id="c-match">Uyğun vakansiyaları göstər</button>`}
      ${d.consent_matching ? '<button class="btn sm" id="c-unmatch" style="margin-top:12px">Vakansiya təkliflərindən imtina et</button>' : ''}
    </div>
  </div>`;
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => { $$('.tabs button').forEach((x) => x.classList.toggle('on', x === b)); $$('[data-pane]').forEach((x) => x.classList.toggle('hidden', x.dataset.pane !== b.dataset.tab)); }));
  $('#c-an').addEventListener('click', (e) => busy(e.currentTarget, async () => { await call('/analyze', 'POST', { role: $('#c-role').value }); career('cv'); }));
  $('#c-rw').addEventListener('click', (e) => busy(e.currentTarget, async () => { await call('/rewrite', 'POST', { role: $('#c-role').value }); career('cv'); }));
  $('#c-copy')?.addEventListener('click', async () => { await navigator.clipboard.writeText(cvd.cv_text); toast('Kopyalandı'); });
  $('#c-plan').addEventListener('click', (e) => busy(e.currentTarget, async () => { await call('/plan', 'POST', { goal: $('#c-goal').value }); career('plan'); }));
  $('#c-match')?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await call('/matching', 'POST', { matching: true }); career('jobs'); }));
  $('#c-unmatch')?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await call('/matching', 'POST', { matching: false }); career('jobs'); }));
  prepPane(d);
}

function prepPane(d) {
  const box = $('#prep');
  const u = d.units;
  box.innerHTML = `<p class="small">Müsahibə suallarına məşq edin: yazılı və ya səsli cavab verin, məzmun üzrə rəy alın. Nəticələr işəgötürənə göndərilmir.</p>
    <div class="row"><select id="p-vac" style="max-width:260px"><option value="">— vəzifə adı ilə —</option>${(d.open_vacancies || []).map((v) => `<option value="${esc(v.id)}">${esc(v.title)}</option>`).join('')}</select><input id="p-role" value="${esc(d.target_role || '')}" placeholder="Vəzifə" style="max-width:220px"><input type="number" id="p-n" min="3" max="10" value="5" style="width:70px"><button class="btn pri sm" id="p-new">Yeni məşq (${u.prep_questions} vahid)</button></div>
    ${d.sessions.length ? `<h3>Məşqlər</h3><div class="stack" style="gap:6px">${d.sessions.map((s) => `<div class="list-item small"><span>${esc(s.role)} · ${new Date(s.created_at.replace(' ', 'T') + 'Z').toLocaleDateString('az-AZ')}</span><span class="row">${s.completed_at ? '<span class="badge g">rəy hazırdır</span>' : ''}<button class="btn sm" data-ps="${esc(s.id)}">Aç</button></span></div>`).join('')}</div>` : ''}
    <div id="p-sess"></div>`;
  $('#p-new').addEventListener('click', (e) => busy(e.currentTarget, async () => { const s = await call('/prep', 'POST', { vacancy_id: $('#p-vac').value || undefined, role: $('#p-role').value, count: Number($('#p-n').value) }); openSession(s, u); }));
  $$('[data-ps]', box).forEach((b) => b.addEventListener('click', () => busy(b, async () => openSession(await call(`/prep/${b.dataset.ps}`), u))));
}

function openSession(s, u) {
  const box = $('#p-sess');
  const fb = s.feedback;
  const ans = Object.fromEntries((s.answers || []).map((a) => [a.question_id, a.answer]));
  const fbBy = Object.fromEntries((fb?.answers || []).map((a) => [a.question_id, a]));
  box.innerHTML = `<div class="card flat" style="margin-top:14px"><h3 style="margin-top:0">${esc(s.role)}</h3>
    ${fb ? `<div class="result-head"><div class="big">${fb.overall}/100</div><span class="badge ${fb.readiness === 'ready' ? 'g' : fb.readiness === 'almost' ? 'y' : 'r'}">${({ ready: 'hazırsınız', almost: 'demək olar hazırsınız', needs_practice: 'daha çox məşq lazımdır' })[fb.readiness]}</span></div><h3>Əsas məsləhətlər</h3>${li(fb.top_tips)}` : ''}
    <form id="pf" class="stack" style="margin-top:12px">${s.questions.map((q, i) => `<div class="q-item"><span class="badge">${esc(q.category)}</span><p style="margin:6px 0"><b>${i + 1}. ${esc(q.question)}</b></p>${q.tip ? `<p class="muted small">💡 ${esc(q.tip)}</p>` : ''}
      ${fb ? `<p class="small" style="white-space:pre-wrap">${esc(ans[q.id] || '—')}</p>${fbBy[q.id] ? `<div class="evidence"><b>${fbBy[q.id].score}/100</b> · ✓ ${esc(fbBy[q.id].went_well)}<br>↗ ${esc(fbBy[q.id].improve)}<br><b>Daha yaxşı cavab:</b> ${esc(fbBy[q.id].better_answer)}</div>` : ''}`
        : `<textarea name="${esc(q.id)}" style="min-height:100px">${esc(ans[q.id] || '')}</textarea><button type="button" class="btn sm" data-mic="${esc(q.id)}" style="margin-top:6px">🎙️ Səslə cavab ver (${u.transcribe} vahid)</button>`}</div>`).join('')}
      ${fb ? '' : `<button class="btn pri block">Rəy al (${u.prep_feedback} vahid)</button>`}</form></div>`;
  $$('[data-mic]', box).forEach((b) => recorder(b, (text) => { const ta = $(`[name="${CSS.escape(b.dataset.mic)}"]`, box); ta.value = [ta.value, text].filter(Boolean).join(' '); }, '/transcribe'));
  $('#pf', box).addEventListener('submit', (e) => {
    e.preventDefault();
    if (fb) return;
    const f = new FormData(e.target);
    const answers = s.questions.map((q) => ({ question_id: q.id, answer: String(f.get(q.id) || '') }));
    busy(e.submitter, async () => openSession(await call(`/prep/${s.id}/finish`, 'POST', { answers }), u));
  });
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const RUN = { t: assessment, k: knowledge, r: reference, e: exitInterview, c: career, m: () => leavePage() }[kind];
if (!RUN) fail('Link etibarsızdır');
else RUN().catch((e) => fail(e.message));
