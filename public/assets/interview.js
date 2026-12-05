// Namizəd üçün AI yazılı müsahibə səhifəsi (giriş tələb etmir, token ilə).
const token = location.pathname.split('/').filter(Boolean).pop();
const API = new URL(`../api/public/interviews/${encodeURIComponent(token)}`, location.href).pathname;
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');

async function call(path = '', method = 'GET', body) {
  const r = await fetch(API + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Xəta (${r.status})`);
  return data;
}
function toast(msg, err) {
  const el = document.createElement('div');
  el.className = `toast${err ? ' err' : ''}`;
  el.textContent = msg;
  $('#toast').append(el);
  setTimeout(() => el.remove(), 4000);
}
const fail = (msg) => { view.innerHTML = `<div class="empty"><b>Müsahibə açıla bilmədi</b>${esc(msg)}</div>`; };

function intro(d) {
  view.innerHTML = `
  <section class="page-hero"><div><span class="kicker"><i></i>AI yazılı müsahibə</span>
    <div class="title"><span class="hero-icon">💬</span><div><h1>${d.candidate_first_name ? `Salam, ${esc(d.candidate_first_name)}!` : 'Xoş gəlmisiniz!'}</h1>
    <p>${esc(d.company || '')}${d.vacancy ? ` · ${esc(d.vacancy)}` : ''}</p></div></div></div></section>
  <div class="card">
    <h2><span class="ic">ⓘ</span>Necə işləyir</h2>
    <ul class="clean">
      <li>${d.question_count} suala yazılı cavab verəcəksiniz. Cavablar avtomatik yadda saxlanılır — səhifəni bağlasanız, sonra davam edə bilərsiniz.</li>
      ${d.time_limit_min ? `<li>Tövsiyə olunan vaxt: ${d.time_limit_min} dəqiqə.</li>` : ''}
      <li>Link ${new Date(d.expires_at).toLocaleDateString('az-AZ')} tarixinədək etibarlıdır.</li>
      <li>Cavablarınız süni intellekt vasitəsilə yalnız məzmun üzrə təhlil olunur və işəgötürənin HR əməkdaşına hesabat kimi təqdim edilir. Yekun qərarı insan verir.</li>
      <li>Qiymətləndirmə cins, yaş, milliyyət və digər şəxsi xüsusiyyətlərə əsaslanmır.</li>
    </ul>
    <label class="check"><input type="checkbox" id="consent"> Cavablarımın işə qəbul məqsədilə emalına və AI ilə təhlil olunmasına razıyam.</label>
    <button class="btn pri block" id="start" style="margin-top:18px" disabled>Müsahibəyə başla →</button>
  </div>`;
  $('#consent').addEventListener('change', (e) => { $('#start').disabled = !e.target.checked; });
  $('#start').addEventListener('click', async () => {
    try { render(await call('/consent', 'POST', { accept: true })); } catch (e) { toast(e.message, true); }
  });
}

function render(d) {
  if (d.status === 'completed') return done();
  if (!d.consent_given) return intro(d);
  const answers = Object.fromEntries((d.answers || []).map((a) => [a.question_id, a.answer]));
  view.innerHTML = `
  <section class="page-hero"><div><span class="kicker"><i></i>${esc(d.vacancy || 'Müsahibə')}</span><div class="title"><span class="hero-icon">✍️</span><div><h1>Suallar</h1><p>Hər suala konkret nümunələrlə cavab verin. <span id="saved" class="badge g hidden">yadda saxlanıldı</span></p></div></div></div></section>
  <form id="f" class="stack">
    ${d.questions.map((q, i) => `<div class="card"><div class="section-label" style="margin-top:0">Sual ${i + 1} / ${d.questions.length}</div><h3 style="margin:0 0 10px">${esc(q.question)}</h3>
      <textarea name="${esc(q.id)}" maxlength="8000" placeholder="Cavabınız…" style="min-height:140px">${esc(answers[q.id] || '')}</textarea></div>`).join('')}
    <button class="btn pri block" type="submit">Cavabları təqdim et</button>
  </form>`;
  const collect = () => d.questions.map((q) => ({ question_id: q.id, answer: document.querySelector(`[name="${CSS.escape(q.id)}"]`).value }));
  let t;
  $('#f').addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      try { await call('/answers', 'PUT', { answers: collect() }); $('#saved').classList.remove('hidden'); setTimeout(() => $('#saved')?.classList.add('hidden'), 1500); } catch (e) { toast(e.message, true); }
    }, 1200);
  });
  $('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const list = collect();
    const empty = list.filter((a) => !a.answer.trim()).length;
    if (empty && !confirm(`${empty} suala cavab verilməyib. Yenə də təqdim edilsin? Təqdimatdan sonra dəyişiklik mümkün deyil.`)) return;
    const btn = e.submitter; btn.disabled = true; btn.textContent = 'Göndərilir…';
    try { clearTimeout(t); await call('/submit', 'POST', { answers: list }); done(); } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = 'Cavabları təqdim et'; }
  });
}

function done() {
  view.innerHTML = `<section class="page-hero"><div><span class="kicker"><i></i>Tamamlandı</span><div class="title"><span class="hero-icon">✓</span><div><h1>Təşəkkür edirik!</h1><p>Cavablarınız qəbul edildi. İşəgötürən nəticələr barədə sizinlə əlaqə saxlayacaq.</p></div></div></div></section>`;
}

call().then(render).catch((e) => fail(e.message));
