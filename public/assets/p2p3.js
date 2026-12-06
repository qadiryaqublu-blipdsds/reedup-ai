// Reedup AI — P2/P3 HR paneli səhifələri. Hər düymə real API əməliyyatına bağlıdır; AI nəticələri tövsiyədir, qərarı HR verir.
import { API, $, $$, esc, fmtDate, STAGE, api, toast, busy, cost, ring, scoreBadge, hero, disclaimer, modal, ask, canEdit, route, getME, candidateDetail } from './app.js';

// ---------- Ortaq köməkçilər ----------
const opts = (list, sel, label = (x) => x.title, val = (x) => x.id) => list.map((x) => `<option value="${esc(val(x))}" ${val(x) === sel ? 'selected' : ''}>${esc(label(x))}</option>`).join('');
const li = (arr) => (arr?.length ? `<ul class="clean small">${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted small">—</p>');
const sevBadge = (s) => `<span class="badge ${s === 'high' ? 'r' : s === 'medium' ? 'y' : ''}">${s === 'high' ? 'yüksək' : s === 'medium' ? 'orta' : 'aşağı'}</span>`;
const pct = (v) => (v == null ? '—' : `${v}%`);
const money = (v, cur = 'AZN') => (v == null ? '—' : `${Math.round(v).toLocaleString('az-AZ')} ${esc(cur)}`);
const bar = (label, v, note = '') => `<div><div class="bar-row"><span>${esc(label)}</span><div class="bar"><i style="width:${Math.max(0, Math.min(100, v ?? 0))}%"></i></div><b>${v ?? '—'}</b></div>${note ? `<div class="evidence">${note}</div>` : ''}</div>`;
const emptyBox = (t, s = '') => `<div class="empty"><b>${esc(t)}</b>${esc(s)}</div>`;
const statusBadge = (s, map = {}) => `<span class="badge ${['completed', 'approved', 'done', 'active', 'on_track'].includes(s) ? 'g' : ['cancelled', 'expired', 'declined', 'revoked', 'archived', 'left'].includes(s) ? 'r' : 'b'}">${esc(map[s] || s)}</span>`;
const ST = { invited: 'dəvət edilib', in_progress: 'icra olunur', completed: 'tamamlanıb', cancelled: 'ləğv edilib', expired: 'müddəti bitib', draft: 'qaralama', approved: 'təsdiqlənib', archived: 'arxiv', active: 'aktiv', revoked: 'ləğv edilib', left: 'ayrılıb', awaiting_consent: 'razılıq gözlənilir', ready: 'göndərilməyə hazır', sent: 'göndərilib', declined: 'imtina' };

function linkBox(link, title = 'Link hazırdır', extra = '') {
  return `<div class="notice g" style="margin-top:12px"><b>${esc(title)}</b>${extra ? ` ${extra}` : ''}<input type="text" readonly value="${esc(link)}" style="margin-top:8px"><div class="row" style="margin-top:8px"><button class="btn sm" type="button" data-copy="${esc(link)}">Linki kopyala</button></div></div>`;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); toast('Kopyalandı'); } catch { toast('Kopyalamaq alınmadı — linki əl ilə seçin', true); }
});
function bindTabs(root, onChange) {
  $$('.tabs button', root).forEach((b) => b.addEventListener('click', () => {
    $$('.tabs button', root).forEach((x) => x.classList.toggle('on', x === b));
    $$('[data-pane]', root).forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== b.dataset.tab));
    onChange?.(b.dataset.tab);
  }));
}
const tabs = (list, on) => `<div class="tabs">${list.map(([k, l]) => `<button type="button" data-tab="${k}" class="${k === on ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const candName = (c) => c.full_name || c.email || c.id;

// =====================================================================
// 2.6 Psixometrik qiymətləndirmə
// =====================================================================
async function viewAssessments(sub, xid) {
  const [tests, invites, cands, vacs, meta] = await Promise.all([api('assessments/tests'), api('assessments/invites'), api('candidates'), api('vacancies'), api('assessments/meta')]);
  const genDims = Object.entries(meta.dimensions).filter(([k]) => !['work_style', 'teamwork', 'leadership', 'time_management'].includes(k));
  const approved = tests.filter((t) => t.status === 'approved');
  $('#view').innerHTML = `
  ${hero('🧠', 'AI Psychometric Assessment', 'Psixometrik <span class="grad">qiymətləndirmə</span>', 'Məntiqi, rəqəmsal, analitik, situasiya və iş üslubu testləri: vaxtlı icra, avtomatik hesablama, namizədlərin müqayisəsi.')}
  <div class="notice" style="margin-bottom:16px">ⓘ ${esc(meta.note)}</div>
  <div class="grid-tool">
    <div class="card"><h2><span class="ic">📋</span>Testlər</h2>
      <div class="stack" style="gap:10px">${tests.map((t) => `<div class="list-item"><span><b>${esc(t.title)}</b> ${t.source === 'library' ? '<span class="badge g">hazır kitabxana</span>' : '<span class="badge b">AI qaralama</span>'} ${statusBadge(t.status, ST)}<br><span class="muted small">${t.item_count} sual · ${t.time_limit_min} dəq · ${t.dimensions.map((d) => esc(d.label)).join(', ')} · ${t.completed}/${t.invites} tamamlanıb</span></span>
        <span class="row"><button class="btn sm" data-test="${esc(t.id)}">Aç</button>${t.completed ? `<button class="btn sm" data-cmp="${esc(t.id)}">Müqayisə</button>` : ''}</span></div>`).join('')}</div>
      <h3>AI ilə yeni test (qaralama)</h3>
      <p class="muted small">AI sualları qaralama kimi yaradır — HR yoxlayıb təsdiqləmədən namizədə göndərilmir. İş üslubu sualları yalnız hazır kitabxanadadır.</p>
      <div class="grid-2"><div><label class="f">Vakansiya</label><select id="ag-vac"><option value="">— vəzifə adı ilə —</option>${opts(vacs)}</select></div><div><label class="f">Vəzifə adı</label><input type="text" id="ag-role" placeholder="Məs: Maliyyə analitiki"></div></div>
      <label class="f">İstiqamətlər</label><div class="chips" id="ag-dims">${genDims.map(([k, l]) => `<button type="button" class="chip ${['logical', 'numerical', 'analytical', 'situational'].includes(k) ? 'on' : ''}" data-d="${k}">${esc(l)}</button>`).join('')}</div>
      <div class="grid-2"><div><label class="f">Sual sayı</label><input type="number" id="ag-n" min="4" max="30" value="12"></div><div><label class="f">Vaxt (dəq)</label><input type="number" id="ag-t" min="5" max="90" value="20"></div></div>
      <button class="btn pri block" style="margin-top:14px" id="ag-run" ${canEdit() ? '' : 'disabled'}>Test qaralaması yarat ${cost('assessment_generate')}</button>
    </div>
    <div class="card"><h2><span class="ic">🔗</span>Namizədə test göndər</h2>
      <label class="f">Test (yalnız təsdiqlənmiş)</label><select id="ai-test">${opts(approved)}</select>
      <label class="f">Namizəd</label><select id="ai-cand">${opts(cands.filter((c) => c.parse_status === 'ok'), xid, candName)}</select>
      <div class="grid-2"><div><label class="f">Vakansiya (istəyə bağlı)</label><select id="ai-vac"><option value="">—</option>${opts(vacs)}</select></div><div><label class="f">Etibarlılıq (gün)</label><input type="number" id="ai-exp" min="1" max="30" value="7"></div></div>
      <button class="btn pri block" style="margin-top:14px" id="ai-send" ${canEdit() && approved.length && cands.length ? '' : 'disabled'}>Test linki yarat ${cost('assessment')}</button>
      <div id="ai-link"></div>
      <p class="muted small" style="margin-top:12px">Namizəd razılıq verib testə başlayanda vaxt sayılmağa başlayır. Vaxt bitəndə cavablar avtomatik təqdim olunur. Başlanmamış dəvət ləğv edilərsə kredit qaytarılır.</p>
    </div>
  </div>
  <div class="card" style="margin-top:20px"><h2><span class="ic">🗂️</span>Dəvətlər və nəticələr</h2>
    ${invites.length ? `<div class="table-wrap"><table><thead><tr><th>Namizəd</th><th>Test</th><th>Vakansiya</th><th>Status</th><th>Ümumi</th><th>Tarix</th></tr></thead><tbody>
    ${invites.map((i) => `<tr class="click" data-inv="${esc(i.id)}"><td><b>${esc(i.candidate_name || '—')}</b></td><td>${esc(i.test_title)}</td><td>${esc(i.vacancy_title || '—')}</td><td>${statusBadge(i.status, ST)}</td><td>${i.result ? scoreBadge(i.result.overall) : '—'}</td><td>${fmtDate(i.completed_at || i.created_at)}</td></tr>`).join('')}</tbody></table></div>` : emptyBox('Hələ dəvət yoxdur')}
  </div>`;
  const dims = new Set(['logical', 'numerical', 'analytical', 'situational']);
  $$('#ag-dims .chip').forEach((b) => b.addEventListener('click', () => { b.classList.toggle('on'); b.classList.contains('on') ? dims.add(b.dataset.d) : dims.delete(b.dataset.d); }));
  $('#ag-run').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const t = await api('assessments/tests/generate', { method: 'POST', body: { vacancy_id: $('#ag-vac').value || undefined, role: $('#ag-role').value, dimensions: [...dims], count: Number($('#ag-n').value), time_limit_min: Number($('#ag-t').value) } });
    toast('Qaralama yaradıldı — yoxlayıb təsdiqləyin'); await route(); testDetail(t.id);
  }));
  $('#ai-send').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const out = await api('assessments/invites', { method: 'POST', body: { test_id: $('#ai-test').value, candidate_id: $('#ai-cand').value, vacancy_id: $('#ai-vac').value || null, expires_days: Number($('#ai-exp').value) } });
    $('#ai-link').innerHTML = linkBox(out.link, 'Test linki hazırdır', `(${fmtDate(out.invite.expires_at)} tarixinədək)`);
  }));
  $$('[data-test]').forEach((b) => b.addEventListener('click', () => testDetail(b.dataset.test)));
  $$('[data-cmp]').forEach((b) => b.addEventListener('click', () => compareModal(b.dataset.cmp)));
  $$('[data-inv]').forEach((tr) => tr.addEventListener('click', () => inviteDetail(tr.dataset.inv)));
  if (sub === 'invite' && xid) inviteDetail(xid);
}

async function testDetail(tid) {
  const t = await api(`assessments/tests/${tid}`);
  const editable = t.source === 'ai' && t.status === 'draft' && canEdit();
  const m = modal(`<div class="modal-head"><div><h2>${esc(t.title)}</h2><span class="muted small">${t.item_count} sual · ${t.time_limit_min} dəq · ${statusBadge(t.status, ST)}</span></div><button class="x" data-close>×</button></div>
    ${t.description ? `<p class="small">${esc(t.description)}</p>` : ''}
    ${editable ? `<div class="grid-2"><div><label class="f">Ad</label><input type="text" id="td-title" value="${esc(t.title)}"></div><div><label class="f">Vaxt (dəq)</label><input type="number" id="td-time" value="${t.time_limit_min}" min="5" max="90"></div></div>` : ''}
    <div class="stack" style="gap:10px;margin-top:12px" id="td-items">${t.items.map((it, i) => `<div class="q-item" data-i="${i}"><span class="badge">${esc(it.dim)}</span> <span class="muted small">${it.type === 'likert' ? `Likert 1–5${it.reverse ? ' (tərs bal)' : ''}` : 'çoxvariantlı'}</span>
      ${editable ? `<textarea data-k="q" style="margin-top:6px">${esc(it.q)}</textarea>${it.options.map((o, k) => `<div class="row" style="margin-top:6px"><input type="radio" name="ans-${i}" value="${k}" ${it.answer === k ? 'checked' : ''} title="Düzgün cavab"><input type="text" data-opt="${k}" value="${esc(o)}" style="flex:1"></div>`).join('')}<input type="text" data-k="explanation" value="${esc(it.explanation || '')}" placeholder="İzah (HR üçün)" style="margin-top:6px">`
      : `<p style="margin:6px 0"><b>${esc(it.q)}</b></p>${it.options ? `<ol class="small" start="0" style="margin:0;padding-left:20px">${it.options.map((o, k) => `<li style="${k === it.answer ? 'font-weight:800;color:var(--strong)' : ''}">${esc(o)}${k === it.answer ? ' ✓' : ''}</li>`).join('')}</ol>` : ''}${it.explanation ? `<div class="evidence">${esc(it.explanation)}</div>` : ''}`}</div>`).join('')}</div>
    <div class="row" style="margin-top:14px">${editable ? '<button class="btn sm" id="td-save">Yadda saxla</button><button class="btn pri sm" id="td-approve">Yoxladım, təsdiqlə</button>' : ''}${t.source !== 'library' && canEdit() ? '<button class="btn danger sm" id="td-arch">Arxivə göndər</button>' : ''}</div>`);
  const collect = () => t.items.map((it, i) => {
    const el = $(`.q-item[data-i="${i}"]`, m);
    return { ...it, q: $('[data-k="q"]', el).value, explanation: $('[data-k="explanation"]', el).value, options: $$('[data-opt]', el).map((x) => x.value), answer: Number($(`input[name="ans-${i}"]:checked`, el)?.value ?? it.answer) };
  });
  const save = () => api(`assessments/tests/${tid}`, { method: 'PUT', body: { title: $('#td-title', m).value, time_limit_min: Number($('#td-time', m).value), items: collect() } });
  $('#td-save', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await save(); toast('Saxlanıldı'); }));
  $('#td-approve', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await save(); await api(`assessments/tests/${tid}/approve`, { method: 'POST' }); toast('Test təsdiqləndi'); m.remove(); route(); }));
  $('#td-arch', m)?.addEventListener('click', async (e) => { const btn = e.currentTarget; if (!await ask('Test arxivə göndərilsin?')) return; busy(btn, async () => { await api(`assessments/tests/${tid}`, { method: 'DELETE' }); m.remove(); route(); }); });
}

async function inviteDetail(iid) {
  const x = await api(`assessments/invites/${iid}`);
  const r = x.result;
  const m = modal(`<div class="modal-head"><div><h2>${esc(x.candidate_name || 'Namizəd')}</h2><span class="muted small">${esc(x.test_title || '')} · ${statusBadge(x.status, ST)}</span></div><button class="x" data-close>×</button></div>
    ${r ? `<div class="result-head">${ring(r.overall)}<div><div class="muted small">ÜMUMİ (bilik/bacarıq hissəsi)</div><div class="big">${r.overall ?? '—'}/100</div><span class="muted small">${r.answered}/${r.total} cavab · ${r.duration_min ?? '?'} dəq${r.timed_out ? ' · <b>vaxt bitdi, avtomatik təqdim olundu</b>' : ''}</span></div></div>
      <h3>İstiqamətlər üzrə</h3><div class="bars">${r.dimensions.map((d) => bar(d.label, d.score, d.kind === 'self_report' ? 'Özünüqiymətləndirmə profili — "düzgün/yanlış" yoxdur' : `${d.correct}/${d.total} düzgün`)).join('')}</div>
      <div class="notice" style="margin-top:12px">ⓘ ${esc(x.note)}</div>` : `<div class="notice">Namizəd testi hələ tamamlamayıb (${fmtDate(x.expires_at)} tarixinədək).</div>`}
    ${['invited'].includes(x.status) && canEdit() ? '<button class="btn danger sm" id="iv-x" style="margin-top:12px">Dəvəti ləğv et</button>' : ''}`);
  $('#iv-x', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { const o = await api(`assessments/invites/${iid}/cancel`, { method: 'POST' }); toast(o.refunded ? `Ləğv edildi, ${o.refunded} kredit qaytarıldı` : 'Ləğv edildi'); m.remove(); route(); }));
}

async function compareModal(tid) {
  const c = await api(`assessments/tests/${tid}/compare`);
  const dims = c.test.dimensions;
  modal(`<div class="modal-head"><div><h2>Müqayisə: ${esc(c.test.title)}</h2><span class="muted small">${c.candidates.length} namizəd</span></div><button class="x" data-close>×</button></div>
    ${c.note ? `<div class="notice">${esc(c.note)}</div>` : ''}
    <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Namizəd</th><th>Ümumi</th><th>Faizlik</th>${dims.map((d) => `<th>${esc(d.label)}</th>`).join('')}</tr></thead><tbody>
    ${c.candidates.map((x) => `<tr><td><b>${esc(x.full_name || '—')}</b>${x.timed_out ? ' <span class="badge y">vaxt bitdi</span>' : ''}</td><td>${scoreBadge(x.overall)}</td><td>${x.percentile == null ? '—' : `${x.percentile}-ci`}</td>${dims.map((d) => `<td>${(x.dimensions || []).find((y) => y.key === d.key)?.score ?? '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="notice" style="margin-top:12px">ⓘ ${esc(c.validation_note)}</div>`);
}

// =====================================================================
// 2.4 Kompetensiya xəritəsi
// =====================================================================
async function viewCompetency(sub) {
  const [data, cands, vacs] = await Promise.all([api('competency'), api('candidates'), api('vacancies')]);
  const keys = Object.entries(data.competencies);
  $('#view').innerHTML = `
  ${hero('🧭', 'AI Competency Map', 'Kompetensiya <span class="grad">xəritəsi</span>', 'CV, müsahibə, test və referans nəticələrindən 10 kompetensiya üzrə sübutlu profil. Sübut yoxdursa bal verilmir.')}
  <div class="grid-tool">
    <div class="card"><h2><span class="ic">✦</span>Xəritə qur</h2>
      <label class="f">Namizəd</label><select id="cm-cand">${opts(cands.filter((c) => c.parse_status === 'ok'), sub, candName)}</select>
      <label class="f">Vakansiya (kontekst, istəyə bağlı)</label><select id="cm-vac"><option value="">—</option>${opts(vacs)}</select>
      <button class="btn sm" id="cm-ev" style="margin-top:12px">Hansı sübutlar var?</button><div id="cm-src"></div>
      <button class="btn pri block" style="margin-top:14px" id="cm-run" ${canEdit() ? '' : 'disabled'}>Kompetensiya xəritəsi yarat ${cost('competency_map')}</button>
    </div>
    <div class="card"><h2><span class="ic">📐</span>Kompetensiyalar</h2><div class="chips">${keys.map(([, l]) => `<span class="badge">${esc(l)}</span>`).join('')}</div>
      <p class="muted small" style="margin-top:12px">Hər bal sübuta istinad edir (CV bölməsi, müsahibə sualının id-si, test istiqaməti, referans cavabı). Kompetensiya xəritəsi qərar deyil — HR üçün strukturlaşdırılmış məlumatdır.</p></div>
  </div>
  <div class="card" style="margin-top:20px"><h2><span class="ic">🗺️</span>Xəritələr</h2>
    ${data.maps.length ? `<div class="table-wrap"><table><thead><tr><th>Namizəd</th><th>Vakansiya</th><th>Orta</th><th>Qiymətləndirilən</th>${keys.slice(0, 5).map(([, l]) => `<th>${esc(l)}</th>`).join('')}<th>Tarix</th></tr></thead><tbody>
    ${data.maps.map((x) => `<tr class="click" data-map="${esc(x.id)}"><td><b>${esc(x.full_name || '—')}</b></td><td>${esc(x.vacancy_title || '—')}</td><td>${scoreBadge(x.average)}</td><td>${x.scored}/${keys.length}</td>${keys.slice(0, 5).map(([k]) => `<td>${x.competencies.find((c) => c.key === k)?.score ?? '—'}</td>`).join('')}<td>${fmtDate(x.created_at)}</td></tr>`).join('')}</tbody></table></div>` : emptyBox('Hələ xəritə yoxdur', 'Namizəd seçib xəritə yaradın.')}
  </div>`;
  $('#cm-ev').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const ev = await api(`candidates/${$('#cm-cand').value}/evidence`);
    $('#cm-src').innerHTML = `<div class="chips" style="margin-top:10px">${Object.entries(ev.sources).map(([k, v]) => `<span class="badge ${v ? 'g' : ''}">${esc(k)}: ${esc(String(v))}</span>`).join('')}</div>`;
  }));
  $('#cm-run').addEventListener('click', (e) => busy(e.currentTarget, async () => { const mp = await api(`candidates/${$('#cm-cand').value}/competency`, { method: 'POST', body: { vacancy_id: $('#cm-vac').value || null } }); await route(); mapModal(mp); }));
  $$('[data-map]').forEach((tr) => tr.addEventListener('click', async () => mapModal(await api(`competency/${tr.dataset.map}`))));
}

function mapHtml(mp) {
  return `<div class="bars">${mp.competencies.map((c) => bar(c.label, c.score, `${c.score == null ? '<b>Sübut yoxdur</b> — ' : ''}${esc(c.rationale || '')} <span class="badge">${esc(c.confidence || '')}</span>${(c.evidence || []).length ? `<br>${c.evidence.map((x) => `<span class="mono">[${esc(x.source)}${x.ref ? ': ' + esc(x.ref) : ''}]</span> ${esc(x.quote)}`).join('<br>')}` : ''}`)).join('')}</div>
    <h3>Xülasə</h3><p class="small">${esc(mp.summary || '—')}</p>
    <h3>İnkişaf sahələri</h3>${li(mp.development_areas)}
    <p class="muted small">${esc(mp.provider || '')} · ${esc(mp.model || '')} · ${fmtDate(mp.created_at)}</p><div class="disclaimer">ⓘ ${esc(mp.disclaimer)}</div>`;
}
function mapModal(mp) {
  modal(`<div class="modal-head"><div><h2>${esc(mp.full_name || 'Namizəd')}</h2><span class="muted small">${esc(mp.vacancy_title || 'Ümumi profil')}</span></div><button class="x" data-close>×</button></div>${mapHtml(mp)}`);
}

// =====================================================================
// 2.2 Əməkhaqqı tövsiyəsi
// =====================================================================
async function viewSalary(sub) {
  const [vacs, cands, bands] = await Promise.all([api('vacancies'), api('candidates'), api('salary/bands')]);
  $('#view').innerHTML = `
  ${hero('💰', 'AI Salary Recommendation', 'Əməkhaqqı <span class="grad">tövsiyəsi</span>', 'Daxili diapazonlar, vakansiya tarixçəsi və qəbul olunmuş təkliflər əsasında. Məlumat yoxdursa rəqəm uydurulmur.')}
  <div class="card">${tabs([['rec', 'Tövsiyə'], ['bands', 'Diapazonlar və bazar məlumatı'], ['budget', 'Büdcə planlaması']], sub === 'bands' ? 'bands' : sub === 'budget' ? 'budget' : 'rec')}
    <div data-pane="rec" class="${sub === 'bands' || sub === 'budget' ? 'hidden' : ''}">
      <div class="grid-2"><div><label class="f">Vakansiya</label><select id="sl-vac">${opts(vacs)}</select></div><div><label class="f">Namizəd (istəyə bağlı — təcrübəyə görə mövqe)</label><select id="sl-cand"><option value="">—</option>${opts(cands.filter((c) => c.parse_status === 'ok'), null, candName)}</select></div></div>
      <div class="row" style="margin-top:14px"><button class="btn pri" id="sl-run" ${vacs.length ? '' : 'disabled'}>Hesabla (pulsuz)</button><button class="btn" id="sl-ai" ${vacs.length && canEdit() ? '' : 'disabled'}>AI izahı və danışıq məsləhəti ${cost('salary_explain')}</button></div>
      <div id="sl-out" style="margin-top:16px"></div>
    </div>
    <div data-pane="bands" class="${sub === 'bands' ? '' : 'hidden'}">
      ${bands.length ? `<div class="table-wrap"><table><thead><tr><th>Vəzifə</th><th>Səviyyə</th><th>Departament</th><th>Diapazon</th><th>Növ</th><th>Mənbə</th><th></th></tr></thead><tbody>
      ${bands.map((b) => `<tr><td><b>${esc(b.title)}</b></td><td>${esc(b.level || '—')}</td><td>${esc(b.department || '—')}</td><td>${money(b.min, b.currency)} – ${money(b.max, b.currency)}</td><td>${b.kind === 'market' ? '<span class="badge b">bazar</span>' : '<span class="badge g">daxili</span>'}</td><td class="small">${esc(b.source_note || '—')}</td><td>${canEdit() ? `<button class="btn sm danger" data-del-band="${esc(b.id)}">Sil</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : emptyBox('Diapazon yoxdur', 'Daxili əməkhaqqı strukturunuzu və ya etibarlı bazar sorğusu məlumatını əlavə edin.')}
      <form id="band-form" class="card flat" style="margin-top:16px"><h3 style="margin-top:0">Yeni diapazon</h3>
        <div class="grid-3"><div><label class="f">Vəzifə</label><input name="title" required maxlength="200"></div><div><label class="f">Səviyyə</label><input name="level" placeholder="məs. Junior / Senior"></div><div><label class="f">Departament</label><input name="department"></div></div>
        <div class="grid-4"><div><label class="f">Minimum</label><input name="min" type="number" min="0" required></div><div><label class="f">Maksimum</label><input name="max" type="number" min="0" required></div><div><label class="f">Valyuta</label><input name="currency" value="AZN" maxlength="6"></div><div><label class="f">Növ</label><select name="kind"><option value="internal">Daxili struktur</option><option value="market">Bazar məlumatı</option></select></div></div>
        <label class="f">Mənbə (bazar məlumatı üçün məcburi: sorğu adı, il)</label><input name="source_note" maxlength="300">
        <button class="btn pri" style="margin-top:12px" ${canEdit() ? '' : 'disabled'}>Əlavə et</button></form>
    </div>
    <div data-pane="budget" class="${sub === 'budget' ? '' : 'hidden'}" id="sl-budget"></div>
  </div>`;
  bindTabs($('#view'), (t) => { if (t === 'budget') loadBudget(); });
  const render = (r) => {
    if (!r.available) return `<div class="notice">${esc(r.note)}</div>${li(r.missing)}`;
    const rr = r.range;
    return `<div class="grid-3"><div class="kpi"><small>Minimum</small><b>${money(rr.min, rr.currency)}</b></div><div class="kpi"><small>Orta nöqtə</small><b>${money(rr.midpoint, rr.currency)}</b></div><div class="kpi"><small>Maksimum</small><b>${money(rr.max, rr.currency)}</b></div></div>
      <p class="small" style="margin-top:10px"><b>Əsas:</b> ${esc(rr.basis)}</p>
      ${r.recommended ? `<div class="card dark" style="margin-top:12px"><div class="small" style="opacity:.8">${esc(r.candidate.full_name || 'Namizəd')} ÜÇÜN TÖVSİYƏ</div><div class="big" style="color:#fff">${money(r.recommended.amount, rr.currency)}</div><span class="small">diapazonun ${r.recommended.position_pct}%-i · ${esc(r.recommended.basis)}</span></div>` : ''}
      ${r.market ? `<h3>Bazar müqayisəsi</h3><p class="small">${esc(r.market.title)}: ${money(r.market.min, r.market.currency)} – ${money(r.market.max, r.market.currency)} (${esc(r.market.source || '')}). Orta nöqtə fərqi: <b>${r.market.midpoint_diff_pct > 0 ? '+' : ''}${r.market.midpoint_diff_pct}%</b></p>` : ''}
      <h3>Daxili təhlil</h3><dl class="kv"><dt>Oxşar vakansiyalar</dt><dd>${r.internal_analysis.similar_vacancies} (median ${money(r.internal_analysis.vacancy_min_median)} – ${money(r.internal_analysis.vacancy_max_median)})</dd><dt>Qəbul olunmuş təkliflər</dt><dd>${r.internal_analysis.hired_offers}${r.internal_analysis.hired_offers ? ` (median ${money(r.internal_analysis.hired_median)})` : ''}</dd></dl>
      ${r.offers.length ? `<h3>Bu vakansiya üzrə təkliflər</h3><div class="stack" style="gap:8px">${r.offers.map((o) => `<div class="list-item small"><span>${esc(o.full_name || '—')} · ${esc(STAGE[o.stage] || o.stage)}</span><span>${money(o.offer_amount, o.offer_currency)} <span class="badge ${o.position === 'within' ? 'g' : 'y'}">${o.position === 'within' ? 'diapazonda' : o.position === 'below' ? 'aşağı' : 'yuxarı'}</span></span></div>`).join('')}</div>` : ''}
      ${r.missing.length ? `<h3>Çatışmayan məlumat</h3>${li(r.missing)}` : ''}
      ${r.ai ? `<h3>AI izahı</h3><p class="small">${esc(r.ai.explanation)}</p><h3>Danışıq məsləhətləri</h3>${li(r.ai.negotiation_tips)}<h3>Risklər</h3>${li(r.ai.risks)}` : ''}${disclaimer()}`;
  };
  const q = () => `vacancy_id=${encodeURIComponent($('#sl-vac').value)}${$('#sl-cand').value ? `&candidate_id=${encodeURIComponent($('#sl-cand').value)}` : ''}`;
  $('#sl-run').addEventListener('click', (e) => busy(e.currentTarget, async () => { $('#sl-out').innerHTML = render(await api(`salary/recommend?${q()}`)); }));
  $('#sl-ai').addEventListener('click', (e) => busy(e.currentTarget, async () => { $('#sl-out').innerHTML = render(await api('salary/explain', { method: 'POST', body: { vacancy_id: $('#sl-vac').value, candidate_id: $('#sl-cand').value || null } })); }));
  $('#band-form').addEventListener('submit', (e) => { e.preventDefault(); busy(e.submitter, async () => { await api('salary/bands', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast('Əlavə edildi'); location.hash = '#/salary/bands'; route(); }); });
  $$('[data-del-band]').forEach((b) => b.addEventListener('click', async () => { if (!await ask('Diapazon silinsin?')) return; busy(b, async () => { await api(`salary/bands/${b.dataset.delBand}`, { method: 'DELETE' }); route(); }); }));
  async function loadBudget() {
    const bd = await api('salary/budget');
    $('#sl-budget').innerHTML = `<div class="grid-3"><div class="kpi"><small>Aylıq fond (orta)</small><b>${money(bd.monthly.midpoint)}</b><span>${money(bd.monthly.min)} – ${money(bd.monthly.max)}</span></div><div class="kpi"><small>İllik fond (orta)</small><b>${money(bd.annual.midpoint)}</b><span>${money(bd.annual.min)} – ${money(bd.annual.max)}</span></div><div class="kpi"><small>Daxil edilməyən</small><b>${bd.excluded.length}</b><span>məlumat yoxdur</span></div></div>
      <div class="table-wrap" style="margin-top:14px"><table><thead><tr><th>Vakansiya</th><th>Departament</th><th>Aylıq (min–max)</th><th>Orta</th><th>Əsas</th></tr></thead><tbody>${bd.vacancies.map((v) => `<tr><td><b>${esc(v.title)}</b></td><td>${esc(v.department || '—')}</td><td>${v.available ? `${money(v.min)} – ${money(v.max)}` : '<span class="badge">məlumat yoxdur</span>'}</td><td>${money(v.midpoint)}</td><td class="small">${esc(v.basis || '—')}</td></tr>`).join('')}</tbody></table></div>
      ${bd.by_department.length ? `<h3>Departamentlər üzrə</h3><div class="stack" style="gap:8px">${bd.by_department.map((d) => `<div class="list-item small"><span>${esc(d.department)}</span><span>${money(d.monthly)} / ay · ${money(d.annual)} / il</span></div>`).join('')}</div>` : ''}
      <p class="muted small" style="margin-top:10px">${esc(bd.note)}</p>`;
  }
  if (sub === 'budget') loadBudget();
}

// =====================================================================
// 2.3 Referans yoxlaması
// =====================================================================
async function viewReferences(rid) {
  const [list, cands, vacs] = await Promise.all([api('references'), api('candidates'), api('vacancies')]);
  const me = getME();
  $('#view').innerHTML = `
  ${hero('📞', 'AI Reference Check', 'Referans <span class="grad">yoxlaması</span>', 'Namizədin razılığı ilə referans şəxsə strukturlaşdırılmış sorğu, cavabların təhlili və CV ilə uyğunluq yoxlaması.')}
  <div class="grid-tool">
    <div class="card"><h2><span class="ic">＋</span>Yeni sorğu</h2>
      <form id="rf-form">
        <div class="grid-2"><div><label class="f">Namizəd</label><select name="candidate_id">${opts(cands.filter((c) => c.parse_status === 'ok'), null, candName)}</select></div><div><label class="f">Vakansiya</label><select name="vacancy_id"><option value="">—</option>${opts(vacs)}</select></div></div>
        <div class="grid-2"><div><label class="f">Referans şəxsin adı</label><input name="name" required maxlength="160"></div><div><label class="f">Əlaqəsi (məs. keçmiş rəhbər)</label><input name="relation" maxlength="120"></div></div>
        <div class="grid-2"><div><label class="f">Şirkət</label><input name="company" maxlength="160"></div><div><label class="f">E-poçt</label><input name="email" type="email"></div></div>
        <label class="f">Telefon</label><input name="phone" maxlength="40">
        <label class="f">Namizədin razılığı</label>
        <div class="seg" id="rf-cm"><button type="button" class="on" data-cm="candidate_link">Namizədə razılıq linki</button><button type="button" data-cm="hr_attested">Razılıq artıq alınıb</button></div>
        <label class="check hidden" id="rf-att"><input type="checkbox" name="attestation"> Namizədin referans şəxslə əlaqə saxlanmasına yazılı/şifahi razılığını aldığımı təsdiq edirəm (audit jurnalına yazılır).</label>
        <button class="btn pri block" style="margin-top:14px" ${canEdit() && cands.length ? '' : 'disabled'}>Sorğu yarat</button>
      </form><div id="rf-out"></div>
    </div>
    <div class="card"><h2><span class="ic">ⓘ</span>Proses</h2><ol class="small">
      <li>Namizəd razılıq verir (link ilə və ya HR təsdiqi).</li><li>Sualları redaktə edin və ya AI ilə vəzifəyə uyğunlaşdırın ${cost('reference_questions')}.</li>
      <li>Referans şəxsə link göndərin${me?.smtp ? ' (e-poçtla və ya əl ilə)' : ' (link və məktub mətni hazırlanır)'}.</li><li>Cavablar gələndə AI hesabatı avtomatik hazırlanır ${cost('reference_report')}.</li></ol>
      <p class="muted small">Referans şəxs də öz razılığını verir. Cavablar yalnız işə qəbul qərarı üçün istifadə olunur.</p></div>
  </div>
  <div class="card" style="margin-top:20px"><h2><span class="ic">🗂️</span>Sorğular</h2>
    ${list.length ? `<div class="table-wrap"><table><thead><tr><th>Namizəd</th><th>Referans şəxs</th><th>Vakansiya</th><th>Status</th><th>Tarix</th></tr></thead><tbody>
    ${list.map((r) => `<tr class="click" data-ref="${esc(r.id)}"><td><b>${esc(r.candidate_name || '—')}</b></td><td>${esc(r.referee_name)}<br><span class="muted small">${esc([r.referee_relation, r.referee_company].filter(Boolean).join(' · '))}</span></td><td>${esc(r.vacancy_title || '—')}</td><td>${statusBadge(r.status, ST)}</td><td>${fmtDate(r.completed_at || r.created_at)}</td></tr>`).join('')}</tbody></table></div>` : emptyBox('Hələ sorğu yoxdur')}
  </div>`;
  let cm = 'candidate_link';
  $$('#rf-cm button').forEach((b) => b.addEventListener('click', () => { $$('#rf-cm button').forEach((x) => x.classList.toggle('on', x === b)); cm = b.dataset.cm; $('#rf-att').classList.toggle('hidden', cm !== 'hr_attested'); }));
  $('#rf-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    busy(e.submitter, async () => {
      const out = await api('references', { method: 'POST', body: { candidate_id: f.candidate_id, vacancy_id: f.vacancy_id || null, referee: { name: f.name, relation: f.relation, company: f.company, email: f.email, phone: f.phone }, consent_method: cm, attestation: f.attestation === 'on' } });
      $('#rf-out').innerHTML = out.candidate_link ? linkBox(out.candidate_link, 'Namizəd üçün razılıq linki', '— namizədə göndərin') : '<div class="notice g" style="margin-top:12px">Sorğu yaradıldı. Sualları yoxlayıb referans şəxsə göndərin.</div>';
      setTimeout(() => referenceDetail(out.reference.id), 300);
    });
  });
  $$('[data-ref]').forEach((tr) => tr.addEventListener('click', () => referenceDetail(tr.dataset.ref)));
  if (rid) referenceDetail(rid);
}

async function referenceDetail(id) {
  const r = await api(`references/${id}`);
  const me = getME();
  const editable = ['awaiting_consent', 'ready'].includes(r.status) && canEdit();
  const rep = r.report;
  const ans = Object.fromEntries(r.answers.map((a) => [a.question_id, a.answer]));
  const m = modal(`<div class="modal-head"><div><h2>${esc(r.referee_name)} → ${esc(r.candidate_name || '')}</h2><span class="muted small">${esc([r.referee_relation, r.referee_company, r.referee_email, r.referee_phone].filter(Boolean).join(' · '))} · ${statusBadge(r.status, ST)} ${esc(r.status_label || '')}</span></div><button class="x" data-close>×</button></div>
    <dl class="kv"><dt>Razılıq üsulu</dt><dd>${r.consent_method === 'hr_attested' ? 'HR tərəfindən təsdiqlənib' : 'Namizəd linki'}${r.candidate_consent_at ? ` · ${fmtDate(r.candidate_consent_at)}` : ''}</dd><dt>Vakansiya</dt><dd>${esc(r.vacancy_title || '—')}</dd><dt>Etibarlılıq</dt><dd>${fmtDate(r.expires_at)}</dd></dl>
    ${rep ? `<div class="card dark" style="margin-top:14px"><h3>AI hesabatı</h3><p style="margin:0">${esc(rep.summary)}</p></div>
      <div class="grid-2"><div><h3>Güclü tərəflər</h3>${li(rep.strengths)}</div><div><h3>Narahatlıqlar / inkişaf</h3>${li(rep.concerns)}</div></div>
      <h3>CV ilə uyğunluq</h3><div class="stack" style="gap:6px">${(rep.consistency || []).map((c) => `<div class="list-item small"><span><b>${esc(c.topic)}</b> — ${esc(c.note)}</span><span class="badge ${c.status === 'consistent' ? 'g' : c.status === 'inconsistent' ? 'r' : 'y'}">${c.status === 'consistent' ? 'uyğun' : c.status === 'inconsistent' ? 'uyğunsuz' : 'aydın deyil'}</span></div>`).join('')}</div>
      <h3>Dəqiqləşdirici suallar</h3>${li(rep.follow_up_questions)}${rep.ratings_note ? `<p class="small">${esc(rep.ratings_note)}</p>` : ''}${disclaimer()}` : r.status === 'completed' ? `<div class="notice">Hesabat hazır deyil.</div><button class="btn pri sm" id="rd-rep" style="margin-top:8px">Hesabatı yarat ${cost('reference_report')}</button>` : ''}
    <h3>Suallar ${editable ? '<span class="muted small">(redaktə edilə bilər)</span>' : ''}</h3>
    <div class="stack" style="gap:8px" id="rd-qs">${r.questions.map((q, i) => `<div class="q-item" data-i="${i}">${editable ? `<div class="row"><select data-k="type" style="max-width:140px"><option value="text" ${q.type === 'text' ? 'selected' : ''}>mətn</option><option value="rating" ${q.type === 'rating' ? 'selected' : ''}>1–5 qiymət</option></select><button class="btn sm danger" type="button" data-del="${i}">Sil</button></div><textarea data-k="q" style="margin-top:6px">${esc(q.q)}</textarea>` : `<b class="small">${esc(q.q)}</b>${ans[q.id] != null ? `<p class="small" style="white-space:pre-wrap;margin:6px 0 0">${esc(ans[q.id])}</p>` : ''}`}</div>`).join('')}</div>
    <div class="row" style="margin-top:12px">
      ${editable ? `<button class="btn sm" id="rd-add">+ Sual</button><button class="btn sm" id="rd-save">Yadda saxla</button><button class="btn sm" id="rd-tailor">AI ilə uyğunlaşdır ${cost('reference_questions')}</button>` : ''}
      ${r.status === 'ready' && canEdit() ? `<label class="check" style="margin:0"><input type="checkbox" id="rd-mail" ${me?.smtp && r.referee_email ? '' : 'disabled'}> e-poçtla göndər</label><button class="btn pri sm" id="rd-send">Referans şəxsə göndər</button>` : ''}
      ${!['completed', 'cancelled', 'declined', 'expired'].includes(r.status) && canEdit() ? '<button class="btn danger sm" id="rd-cancel">Ləğv et</button>' : ''}
    </div><div id="rd-out"></div>`);
  const collect = () => $$('#rd-qs .q-item', m).map((el) => ({ id: r.questions[Number(el.dataset.i)]?.id, type: $('[data-k="type"]', el).value, q: $('[data-k="q"]', el).value }));
  $$('[data-del]', m).forEach((b) => b.addEventListener('click', () => b.closest('.q-item').remove()));
  $('#rd-add', m)?.addEventListener('click', () => { r.questions.push({ type: 'text', q: '' }); const i = r.questions.length - 1; $('#rd-qs', m).insertAdjacentHTML('beforeend', `<div class="q-item" data-i="${i}"><div class="row"><select data-k="type" style="max-width:140px"><option value="text">mətn</option><option value="rating">1–5 qiymət</option></select></div><textarea data-k="q" style="margin-top:6px"></textarea></div>`); });
  $('#rd-save', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await api(`references/${id}/questions`, { method: 'PUT', body: { questions: collect() } }); toast('Saxlanıldı'); m.remove(); referenceDetail(id); }));
  $('#rd-tailor', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await api(`references/${id}/tailor`, { method: 'POST' }); toast('Suallar uyğunlaşdırıldı'); m.remove(); referenceDetail(id); }));
  $('#rd-send', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const out = await api(`references/${id}/send`, { method: 'POST', body: { send_email: $('#rd-mail', m).checked } });
    $('#rd-out', m).innerHTML = `${linkBox(out.link, out.emailed ? 'E-poçt göndərildi. Link:' : 'Referans şəxs üçün link')}<label class="f">Məktub mövzusu</label><input type="text" readonly value="${esc(out.email.subject)}"><label class="f">Məktub mətni</label><textarea readonly style="min-height:160px">${esc(out.email.body)}</textarea>`;
  }));
  $('#rd-rep', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await api(`references/${id}/report`, { method: 'POST' }); m.remove(); referenceDetail(id); }));
  $('#rd-cancel', m)?.addEventListener('click', async (e) => { const btn = e.currentTarget; if (!await ask('Sorğu ləğv edilsin? Linklər etibarsız olacaq.')) return; busy(btn, async () => { await api(`references/${id}/cancel`, { method: 'POST' }); m.remove(); route(); }); });
}

// =====================================================================
// 2.7 Avtomatlaşdırma agenti + bildirişlər
// =====================================================================
async function viewAutomation() {
  const [cfg, notes, actions] = await Promise.all([api('automation'), api('notifications'), api('assistant/actions')]);
  const owner = getME()?.user?.role === 'owner';
  const pending = actions.filter((a) => a.status === 'pending');
  $('#view').innerHTML = `
  ${hero('🤖', 'AI Recruitment Automation Agent', 'Avtomatlaşdırma <span class="grad">agenti</span>', `Seçdiyiniz qaydalar hər ${cfg.interval_min} dəqiqədən bir işləyir. Namizədə təsir edən addımlar (mərhələ, dəvət) yalnız sizin təsdiqinizdən sonra icra olunur.`,
    `<div class="row"><span class="badge ${cfg.paused ? 'r' : 'g'}">${cfg.paused ? 'dayandırılıb' : 'aktiv'}</span>${owner ? `<button class="btn" id="au-pause">${cfg.paused ? 'Davam etdir' : 'Dayandır'}</button>` : ''}<button class="btn pri" id="au-run" ${canEdit() ? '' : 'disabled'}>İndi işə sal</button></div>`)}
  <div class="grid-tool">
    <div class="card"><h2><span class="ic">⚙️</span>Qaydalar</h2>${owner ? '' : '<p class="muted small">Qaydaları yalnız şirkət sahibi dəyişə bilər.</p>'}
      <div class="stack" style="gap:10px">${cfg.rules.map((r) => `<div class="q-item" data-rule="${esc(r.key)}"><div class="row between"><label class="check" style="margin:0"><input type="checkbox" data-en ${r.enabled ? 'checked' : ''} ${owner ? '' : 'disabled'}> <b>${esc(r.label)}</b></label>${r.ai ? '<span class="badge y">kredit sərf edir</span>' : '<span class="badge">pulsuz</span>'}</div>
        <p class="muted small" style="margin:6px 0">${esc(r.desc)}</p>
        ${Object.keys(r.params).length ? `<div class="row">${Object.entries(r.params).map(([k, v]) => `<label class="small">${esc(({ max_per_run: 'Hər dəfə maks.', threshold: 'Bal həddi', count: 'Sual sayı', vacancy_days: 'Vakansiya (gün)', stage_days: 'Mərhələ (gün)', interview_days: 'Müsahibə (gün)' })[k] || k)} <input type="number" data-p="${esc(k)}" value="${esc(v)}" style="width:80px" ${owner ? '' : 'disabled'}></label>`).join('')}</div>` : ''}
        ${owner ? '<button class="btn sm" data-save style="margin-top:8px">Yadda saxla</button>' : ''}</div>`).join('')}</div>
    </div>
    <div class="stack">
      <div class="card"><h2><span class="ic">✋</span>Təsdiq gözləyən</h2>${pending.length ? `<p class="small">${pending.length} əməliyyat təsdiqinizi gözləyir.</p><a class="btn pri sm" href="#/assistant">Təsdiq panelinə keç →</a>` : '<p class="muted small">Gözləyən əməliyyat yoxdur.</p>'}</div>
      <div class="card"><h2><span class="ic">🕒</span>Son işləmələr</h2>${cfg.last_runs.length ? `<div class="stack" style="gap:6px">${cfg.last_runs.map((x) => `<div class="list-item small"><span>${fmtDate(x.started_at)} · ${esc(x.trigger === 'manual' ? 'əl ilə' : 'avtomatik')}</span><span class="muted">${esc(x.summary || '')}</span></div>`).join('')}</div>` : '<p class="muted small">Hələ işləməyib.</p>'}</div>
    </div>
  </div>
  <div class="card" style="margin-top:20px"><div class="row between"><h2 style="margin:0"><span class="ic">🔔</span>Bildirişlər <span class="badge">${notes.unread} oxunmamış</span></h2>${notes.unread ? '<button class="btn sm" id="nt-all">Hamısını oxunmuş et</button>' : ''}</div>
    ${notes.items.length ? `<div class="stack" style="gap:8px;margin-top:12px">${notes.items.map((n) => `<div class="list-item" style="${n.read_at ? 'opacity:.65' : ''}"><span><b>${esc(n.title)}</b>${n.body ? `<br><span class="small muted">${esc(n.body)}</span>` : ''}<br><span class="muted small">${fmtDate(n.created_at)}</span></span><span class="row">${n.link && n.link.startsWith('#/') ? `<a class="btn sm" href="${esc(n.link)}" data-nread="${esc(n.id)}">Aç</a>` : ''}${n.read_at ? '' : `<button class="btn sm" data-nr="${esc(n.id)}">✓</button>`}</span></div>`).join('')}</div>` : emptyBox('Bildiriş yoxdur')}
  </div>`;
  $('#au-run').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const out = await api('automation/run', { method: 'POST' });
    toast(out.skipped ? out.skipped : `Tamamlandı: ${out.scored} CV, ${out.proposed_shortlist + out.proposed_invites} təklif, ${out.notifications} bildiriş${out.errors?.length ? ` · ${out.errors.length} xəta` : ''}`, !!out.errors?.length);
    route();
  }));
  $('#au-pause')?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await api('automation/pause', { method: 'POST', body: { paused: !cfg.paused } }); route(); }));
  $$('[data-rule]').forEach((el) => $('[data-save]', el)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    await api(`automation/rules/${el.dataset.rule}`, { method: 'PUT', body: { enabled: $('[data-en]', el).checked, params: Object.fromEntries($$('[data-p]', el).map((i) => [i.dataset.p, Number(i.value)])) } });
    toast('Qayda yeniləndi');
  })));
  $('#nt-all')?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await api('notifications/read', { method: 'POST', body: {} }); route(); }));
  $$('[data-nr]').forEach((b) => b.addEventListener('click', () => busy(b, async () => { await api('notifications/read', { method: 'POST', body: { id: b.dataset.nr } }); route(); })));
  $$('[data-nread]').forEach((a) => a.addEventListener('click', () => api('notifications/read', { method: 'POST', body: { id: a.dataset.nread } }).catch(() => {})));
}

// =====================================================================
// 8.1 İşçilər və onboarding
// =====================================================================
async function viewEmployees(eid, tab) {
  if (eid) return employeeDetail(eid, tab);
  const [data, dash] = await Promise.all([api('employees'), api('employees/onboarding')]);
  const active = data.employees.filter((e) => e.status === 'active');
  $('#view').innerHTML = `
  ${hero('👥', 'AI Onboarding Assistant', 'İşçilər və <span class="grad">onboarding</span>', 'İşə qəbul olunan namizədlər işçi profilinə keçir: 30/60/90 günlük plan, sənədlər, checklist, adaptasiyanın izlənməsi.')}
  <div class="grid-4"><div class="kpi"><small>Aktiv işçi</small><b>${active.length}</b></div><div class="kpi"><small>Onboarding-də</small><b>${dash.filter((d) => d.status !== 'completed').length}</b></div><div class="kpi"><small>Gecikən tapşırıq</small><b>${dash.reduce((s, d) => s + d.overdue, 0)}</b></div><div class="kpi"><small>Profil gözləyən</small><b>${data.hired_pending.length}</b><span>işə qəbul olunub</span></div></div>
  ${data.hired_pending.length ? `<div class="card" style="margin-top:20px"><h2><span class="ic">🎉</span>İşə qəbul olunanlar — işçi profili yaradın</h2><div class="stack" style="gap:8px">${data.hired_pending.map((a) => `<div class="list-item"><span><b>${esc(a.full_name || '—')}</b> · ${esc(a.title)}<br><span class="muted small">${fmtDate(a.hired_at)}</span></span><button class="btn pri sm" data-hire="${esc(a.id)}" ${canEdit() ? '' : 'disabled'}>İşçi profili yarat</button></div>`).join('')}</div></div>` : ''}
  <div class="grid-tool" style="margin-top:20px">
    <div class="card"><h2><span class="ic">📋</span>İşçilər</h2>
      ${data.employees.length ? `<div class="table-wrap"><table><thead><tr><th>Ad</th><th>Vəzifə</th><th>Rəhbər</th><th>Başlama</th><th>Onboarding</th><th>Status</th></tr></thead><tbody>
      ${data.employees.map((e) => `<tr class="click" data-emp="${esc(e.id)}"><td><b>${esc(e.full_name)}</b></td><td>${esc(e.position)}<br><span class="muted small">${esc(e.department || '')}</span></td><td>${esc(e.manager_name || '—')}</td><td>${fmtDate(e.start_date)}</td><td>${e.onboarding_progress == null ? '<span class="badge">plan yoxdur</span>' : `<div class="bar" style="width:90px"><i style="width:${e.onboarding_progress}%"></i></div><span class="small">${e.onboarding_progress}%</span>`}</td><td>${statusBadge(e.status, ST)}</td></tr>`).join('')}</tbody></table></div>` : emptyBox('Hələ işçi yoxdur', 'İşə qəbul olunmuş namizəddən və ya əl ilə əlavə edin.')}
    </div>
    <div class="card"><h2><span class="ic">＋</span>İşçi əlavə et</h2>
      <form id="emp-form"><label class="f">Ad, soyad</label><input name="full_name" required maxlength="160"><label class="f">Vəzifə</label><input name="position" required maxlength="160">
        <div class="grid-2"><div><label class="f">Departament</label><input name="department"></div><div><label class="f">Başlama tarixi</label><input name="start_date" type="date"></div></div>
        <div class="grid-2"><div><label class="f">Rəhbər</label><input name="manager_name"></div><div><label class="f">E-poçt</label><input name="email" type="email"></div></div>
        <button class="btn pri block" style="margin-top:14px" ${canEdit() ? '' : 'disabled'}>Əlavə et</button></form>
    </div>
  </div>`;
  $$('[data-emp]').forEach((tr) => tr.addEventListener('click', () => { location.hash = `#/employees/${tr.dataset.emp}`; }));
  $('#emp-form').addEventListener('submit', (e) => { e.preventDefault(); busy(e.submitter, async () => { const emp = await api('employees', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); location.hash = `#/employees/${emp.id}`; }); });
  $$('[data-hire]').forEach((b) => b.addEventListener('click', () => {
    const m = modal(`<div class="modal-head"><h2>İşçi profili</h2><button class="x" data-close>×</button></div><form id="hf"><div class="grid-2"><div><label class="f">Başlama tarixi</label><input type="date" name="start_date"></div><div><label class="f">Rəhbər</label><input name="manager_name"></div></div><label class="f">Rəhbərin e-poçtu</label><input type="email" name="manager_email"><button class="btn pri block" style="margin-top:14px">Yarat</button></form>`);
    $('#hf', m).addEventListener('submit', (e) => { e.preventDefault(); busy(e.submitter, async () => { const emp = await api(`employees/from-application/${b.dataset.hire}`, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); m.remove(); location.hash = `#/employees/${emp.id}`; }); });
  }));
}

async function employeeDetail(eid, tab = 'onboarding') {
  const e = await api(`employees/${eid}`);
  $('#view').innerHTML = `
  ${hero('👤', e.department || 'İşçi', esc(e.full_name), `${e.position}${e.manager_name ? ` · rəhbər: ${e.manager_name}` : ''}${e.start_date ? ` · başlama: ${fmtDate(e.start_date)}` : ''}`, `<div class="row">${statusBadge(e.status, ST)}<a class="btn" href="#/employees">← İşçilər</a></div>`)}
  <div class="card">${tabs([['onboarding', 'Onboarding'], ['training', 'Təlim'], ['performance', 'Performans'], ['profile', 'Profil']], tab)}
    <div data-pane="onboarding" class="${tab === 'onboarding' ? '' : 'hidden'}" id="pane-onb"></div>
    <div data-pane="training" class="${tab === 'training' ? '' : 'hidden'}" id="pane-trn"></div>
    <div data-pane="performance" class="${tab === 'performance' ? '' : 'hidden'}" id="pane-perf"></div>
    <div data-pane="profile" class="${tab === 'profile' ? '' : 'hidden'}" id="pane-prof"></div>
  </div>`;
  const loaders = { onboarding: () => onboardingPane(e), training: () => trainingPane(e), performance: () => performancePane(e), profile: () => profilePane(e) };
  const loaded = new Set();
  const load = (t) => { if (loaded.has(t)) return; loaded.add(t); loaders[t]().catch((err) => toast(err.message, true)); };
  bindTabs($('#view'), load);
  load(tab);
}

async function onboardingPane(e) {
  const box = $('#pane-onb');
  const o = e.onboarding;
  if (!o) {
    box.innerHTML = `${emptyBox('Onboarding planı yoxdur', 'AI vəzifəyə uyğun 30/60/90 günlük plan, sənəd siyahısı və birinci həftə checklist-i hazırlayır. Sonra redaktə edə bilərsiniz.')}
      <label class="f">Əlavə qeydlər (istəyə bağlı)</label><textarea id="ob-notes" placeholder="Məs: CRM sistemi, ilk ay müştəri görüşlərində iştirak"></textarea>
      <button class="btn pri" style="margin-top:12px" id="ob-gen" ${canEdit() ? '' : 'disabled'}>Onboarding planı yarat ${cost('onboarding_plan')}</button>`;
    $('#ob-gen').addEventListener('click', (ev) => busy(ev.currentTarget, async () => { await api(`employees/${e.id}/onboarding`, { method: 'POST', body: { notes: $('#ob-notes').value } }); employeeDetail(e.id, 'onboarding'); }));
    return;
  }
  const ev = o.evaluation?.latest;
  box.innerHTML = `<div class="grid-3"><div class="kpi"><small>İrəliləyiş</small><b>${o.progress}%</b></div><div class="kpi"><small>İşdə</small><b>${o.current_day ?? '—'}</b><span>gün</span></div><div class="kpi"><small>Gecikən</small><b>${o.overdue.length}</b><span>tapşırıq</span></div></div>
    ${o.evaluation?.adaptation_program ? `<p class="small" style="margin-top:12px"><b>Adaptasiya proqramı:</b> ${esc(o.evaluation.adaptation_program)}</p>` : ''}
    ${o.phases.map((p, pi) => `<div class="phase"><h3>${p.day} gün — ${esc(p.goal)}</h3>${p.tasks.map((t, ti) => `<label class="check" style="margin-top:6px"><input type="checkbox" data-task="${pi}:${ti}" ${t.done ? 'checked' : ''} ${canEdit() ? '' : 'disabled'}> <span>${esc(t.title)} <span class="muted small">· ${esc(({ employee: 'işçi', manager: 'rəhbər', hr: 'HR' })[t.owner])} · ${t.due_day}-ci gün</span>${o.overdue.includes(t.id) ? ' <span class="badge r">gecikir</span>' : ''}</span></label>`).join('')}</div>`).join('')}
    <div class="grid-2" style="margin-top:16px"><div><h3>Sənədlər və prosedurlar</h3>${o.documents.map((d, i) => `<label class="check" style="margin-top:6px"><input type="checkbox" data-doc="${i}" ${d.acknowledged ? 'checked' : ''} ${canEdit() ? '' : 'disabled'}> <span><b>${esc(d.title)}</b><br><span class="muted small">${esc(d.purpose)}</span></span></label>`).join('')}</div>
      <div><h3>Birinci həftə checklist</h3>${o.checklist.map((c, i) => `<label class="check" style="margin-top:6px"><input type="checkbox" data-chk="${i}" ${c.done ? 'checked' : ''} ${canEdit() ? '' : 'disabled'}> ${esc(c.title)}</label>`).join('')}</div></div>
    <div class="row" style="margin-top:14px">${canEdit() ? `<button class="btn pri sm" id="ob-save">Yadda saxla</button><button class="btn sm" id="ob-done">${o.status === 'completed' ? 'Yenidən aktiv et' : 'Onboarding-i tamamla'}</button><button class="btn sm danger" id="ob-regen">Planı yenidən yarat ${cost('onboarding_plan')}</button>` : ''}</div>
    <h3>Adaptasiyanın qiymətləndirilməsi</h3>
    ${ev ? `<div class="card flat"><span class="badge ${ev.on_track === 'on_track' ? 'g' : ev.on_track === 'needs_attention' ? 'r' : 'y'}">${ev.on_track === 'on_track' ? 'plana uyğun' : ev.on_track === 'needs_attention' ? 'diqqət tələb edir' : 'məlumat azdır'}</span> <span class="muted small">${fmtDate(ev.at)}</span><p class="small">${esc(ev.summary)}</p>
      <div class="grid-3"><div><h3>Nailiyyətlər</h3>${li(ev.achievements)}</div><div><h3>Risklər</h3>${li(ev.risks)}</div><div><h3>Tövsiyələr</h3>${li(ev.recommendations)}</div></div>${disclaimer()}</div>` : ''}
    <label class="f">Rəhbərin qeydləri</label><textarea id="ob-mn" placeholder="Məs: müştəri görüşlərində aktivdir, hesabatlarda dəstəyə ehtiyac var"></textarea>
    <button class="btn sm" style="margin-top:8px" id="ob-eval" ${canEdit() ? '' : 'disabled'}>Adaptasiyanı qiymətləndir ${cost('onboarding_eval')}</button>`;
  const collect = (status) => ({
    status: status ?? o.status,
    phases: o.phases.map((p, pi) => ({ ...p, tasks: p.tasks.map((t, ti) => ({ ...t, done: $(`[data-task="${pi}:${ti}"]`, box).checked })) })),
    documents: o.documents.map((d, i) => ({ ...d, acknowledged: $(`[data-doc="${i}"]`, box).checked })),
    checklist: o.checklist.map((c, i) => ({ ...c, done: $(`[data-chk="${i}"]`, box).checked })),
  });
  $('#ob-save')?.addEventListener('click', (ev2) => busy(ev2.currentTarget, async () => { await api(`employees/${e.id}/onboarding`, { method: 'PUT', body: collect() }); toast('Saxlanıldı'); employeeDetail(e.id, 'onboarding'); }));
  $('#ob-done')?.addEventListener('click', (ev2) => busy(ev2.currentTarget, async () => { await api(`employees/${e.id}/onboarding`, { method: 'PUT', body: collect(o.status === 'completed' ? 'active' : 'completed') }); employeeDetail(e.id, 'onboarding'); }));
  $('#ob-regen')?.addEventListener('click', async (ev2) => { const btn = ev2.currentTarget; if (!await ask('Mövcud plan və qeyd olunmuş tapşırıqlar yeni planla əvəz olunacaq. Davam edilsin?')) return; busy(btn, async () => { await api(`employees/${e.id}/onboarding`, { method: 'POST', body: {} }); employeeDetail(e.id, 'onboarding'); }); });
  $('#ob-eval')?.addEventListener('click', (ev2) => busy(ev2.currentTarget, async () => { await api(`employees/${e.id}/onboarding`, { method: 'PUT', body: collect() }); await api(`employees/${e.id}/onboarding/evaluate`, { method: 'POST', body: { manager_notes: $('#ob-mn').value } }); employeeDetail(e.id, 'onboarding'); }));
}

async function trainingPane(e) {
  const box = $('#pane-trn');
  const [t, all] = await Promise.all([api(`employees/${e.id}/training`), api('training')]);
  const tests = all.tests.filter((x) => x.status === 'approved');
  box.innerHTML = `${t.recommendations.length ? `<div class="notice" style="margin-bottom:12px"><b>Tövsiyələr</b>${li(t.recommendations.map((r) => r.text))}</div>` : ''}
    <div class="grid-2"><div><h3>Fərdi təlim planı</h3>
      ${t.plans.length ? `<div class="stack" style="gap:8px">${t.plans.map((p) => `<div class="list-item"><span><b>${esc(p.title)}</b><br><span class="muted small">${fmtDate(p.created_at)}</span></span><button class="btn sm" data-plan="${esc(p.id)}">Aç</button></div>`).join('')}</div>` : '<p class="muted small">Plan yoxdur.</p>'}
      <label class="f">Fokus (istəyə bağlı)</label><input type="text" id="tp-focus" placeholder="Məs: danışıq bacarıqları">
      <button class="btn sm" style="margin-top:8px" id="tp-gen" ${canEdit() ? '' : 'disabled'}>Təlim planı yarat ${cost('training_plan')}</button>
      <p class="muted small">Plan test nəticələrinə, KPI-lara və rəhbər qeydlərinə əsaslanır.</p></div>
    <div><h3>Bilik testi təyin et</h3>${tests.length ? `<select id="tp-test">${opts(tests)}</select><button class="btn sm" style="margin-top:8px" id="tp-assign" ${canEdit() ? '' : 'disabled'}>Test linki yarat</button><div id="tp-link"></div>` : '<p class="muted small">Təsdiqlənmiş bilik testi yoxdur — <a href="#/training">Təlim</a> bölməsində yaradın.</p>'}
      <h3>Test nəticələri</h3>${t.attempts.length ? `<div class="stack" style="gap:6px">${t.attempts.map((a) => `<div class="list-item small"><span>${esc(a.title)}</span><span>${a.status === 'completed' ? `${scoreBadge(a.score)} ${a.passed ? '<span class="badge g">keçdi</span>' : '<span class="badge r">keçmədi</span>'}` : statusBadge(a.status, ST)}</span></div>`).join('')}</div>` : '<p class="muted small">—</p>'}</div></div>
    <h3>Təlim tarixçəsi</h3>${t.history.length ? `<div class="stack" style="gap:6px">${t.history.map((h) => `<div class="list-item small"><span>${esc(h.text)}</span><span class="muted">${fmtDate(h.at)}</span></div>`).join('')}</div>` : '<p class="muted small">—</p>'}`;
  $('#tp-gen')?.addEventListener('click', (ev) => busy(ev.currentTarget, async () => { const p = await api(`employees/${e.id}/training-plan`, { method: 'POST', body: { focus: $('#tp-focus').value } }); planModal(p.id); trainingPane(e); }));
  $('#tp-assign')?.addEventListener('click', (ev) => busy(ev.currentTarget, async () => { const out = await api(`training/tests/${$('#tp-test').value}/assign`, { method: 'POST', body: { employee_id: e.id } }); $('#tp-link').innerHTML = linkBox(out.link, 'İşçi üçün test linki'); }));
  $$('[data-plan]', box).forEach((b) => b.addEventListener('click', () => planModal(b.dataset.plan)));
}

async function planModal(pid) {
  const p = await api(`training/plans/${pid}`);
  const m = modal(`<div class="modal-head"><div><h2>${esc(p.title)}</h2><span class="muted small">İrəliləyiş: ${p.progress}%</span></div><button class="x" data-close>×</button></div>
    <h3>Boşluqlar</h3><div class="stack" style="gap:6px">${p.gaps.map((g) => `<div class="list-item small"><span><b>${esc(g.skill)}</b> — ${esc(g.evidence)}</span>${sevBadge(g.priority)}</div>`).join('') || '—'}</div>
    <h3>Plan</h3><div class="stack" style="gap:8px">${p.items.map((it) => `<div class="q-item"><div class="row between"><b>${esc(it.skill)}</b><span class="row"><span class="muted small">son tarix ${esc(it.due || '—')}</span><select data-item="${esc(it.id)}" ${canEdit() ? '' : 'disabled'}>${['todo', 'in_progress', 'done'].map((s) => `<option value="${s}" ${it.status === s ? 'selected' : ''}>${({ todo: 'başlanmayıb', in_progress: 'davam edir', done: 'tamamlanıb' })[s]}</option>`).join('')}</select></span></div><p class="small" style="margin:6px 0 0">${esc(it.objective)}<br><span class="muted">${esc(it.activity)}</span></p></div>`).join('')}</div>${disclaimer()}`);
  $$('[data-item]', m).forEach((s) => s.addEventListener('change', async () => { try { await api(`training/plans/${pid}/items/${s.dataset.item}`, { method: 'PUT', body: { status: s.value } }); toast('Yeniləndi'); } catch (err) { toast(err.message, true); } }));
}

async function performancePane(e) {
  const box = $('#pane-perf');
  const p = await api(`employees/${e.id}/performance`);
  const k = p.kpi;
  box.innerHTML = `<div class="grid-3"><div class="kpi"><small>Çəkili icra</small><b>${pct(k.weighted_attainment)}</b><span>${k.measured}/${k.goals} ölçülüb</span></div><div class="kpi"><small>80%-dən aşağı</small><b>${k.below_80.length}</b></div><div class="kpi"><small>110%-dən yuxarı</small><b>${k.above_110.length}</b></div></div>
    <h3>Məqsədlər və KPI</h3>
    ${p.goals.length ? `<div class="table-wrap"><table><thead><tr><th>Məqsəd</th><th>KPI</th><th>Hədəf</th><th>Faktiki</th><th>İcra</th><th>Çəki</th><th></th></tr></thead><tbody>${p.goals.map((g) => `<tr><td><b>${esc(g.title)}</b><br><span class="muted small">${esc(g.period || '')} ${g.direction === 'down' ? '· azalma hədəfi' : ''} ${g.status !== 'active' ? `· ${esc(g.status)}` : ''}</span></td><td>${esc(g.kpi || '—')}</td><td>${g.target ?? '—'} ${esc(g.unit || '')}</td><td>${canEdit() ? `<input type="number" step="any" data-actual="${esc(g.id)}" value="${g.actual ?? ''}" style="width:110px">` : g.actual ?? '—'}</td><td>${g.attainment == null ? '—' : `<span class="badge ${g.attainment >= 100 ? 'g' : g.attainment >= 80 ? 'y' : 'r'}">${g.attainment}%</span>`}</td><td>${g.weight}</td><td>${canEdit() ? `<button class="btn sm danger" data-gdel="${esc(g.id)}">Sil</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">Məqsəd yoxdur.</p>'}
    ${canEdit() ? `<form id="goal-form" class="card flat" style="margin-top:12px"><div class="grid-3"><div><label class="f">Məqsəd</label><input name="title" required></div><div><label class="f">KPI</label><input name="kpi"></div><div><label class="f">Dövr</label><input name="period" placeholder="2026 Q4"></div></div>
      <div class="grid-4"><div><label class="f">Hədəf</label><input name="target" type="number" step="any"></div><div><label class="f">Faktiki</label><input name="actual" type="number" step="any"></div><div><label class="f">Vahid</label><input name="unit" placeholder="AZN, %, ədəd"></div><div><label class="f">Çəki</label><input name="weight" type="number" step="0.1" value="1"></div></div>
      <label class="check"><input type="checkbox" name="down"> Azalma hədəfi (məs. xərc, gecikmə — az olması yaxşıdır)</label><button class="btn sm pri" style="margin-top:10px">Məqsəd əlavə et</button></form>` : ''}
    <h3>AI performans təhlili</h3>
    <div class="grid-2"><div><label class="f">Dövr</label><input id="pa-period" placeholder="2026 Q4"></div><div><label class="f">Rəhbərin qeydi</label><input id="pa-note"></div></div>
    <button class="btn sm" style="margin-top:8px" id="pa-run" ${canEdit() ? '' : 'disabled'}>Təhlil et ${cost('performance_analysis')}</button>
    <div id="pa-out"></div>
    ${p.reviews.length ? `<h3>Əvvəlki təhlillər</h3><div class="stack" style="gap:6px">${p.reviews.map((r) => `<div class="list-item small"><span>${esc(r.period || '—')} · çəkili icra ${pct(r.kpi_summary?.weighted_attainment)}</span><span class="row"><span class="muted">${fmtDate(r.created_at)}</span><button class="btn sm" data-rev="${esc(r.id)}">Aç</button></span></div>`).join('')}</div>` : ''}`;
  const showReview = (r) => {
    const a = r.analysis;
    $('#pa-out').innerHTML = `<div class="card flat" style="margin-top:12px"><p class="small"><b>${esc(r.period || '')}</b> ${esc(a.summary)}</p><div class="grid-2"><div><h3>KPI müşahidələri</h3>${li(a.kpi_insights)}</div><div><h3>Kompetensiya boşluqları</h3>${li(a.competency_gaps)}</div></div>
      <h3>İnkişaf planı</h3><div class="stack" style="gap:6px">${(a.development_plan || []).map((d) => `<div class="list-item small"><span>${esc(d.action)}</span><span class="muted">${esc(({ employee: 'işçi', manager: 'rəhbər', hr: 'HR' })[d.owner] || d.owner)} · ${esc(d.timeframe)}</span></div>`).join('')}</div>
      <div class="grid-2"><div><h3>Görüş üçün suallar</h3>${li(a.questions_for_manager)}</div><div><h3>Çatışmayan məlumat</h3>${li(a.data_gaps)}</div></div><div class="disclaimer">ⓘ ${esc(r.disclaimer)}</div></div>`;
  };
  $('#goal-form')?.addEventListener('submit', (ev) => { ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target)); busy(ev.submitter, async () => { await api(`employees/${e.id}/goals`, { method: 'POST', body: { ...f, direction: f.down ? 'down' : 'up' } }); performancePane(e); }); });
  $$('[data-actual]', box).forEach((inp) => inp.addEventListener('change', async () => { const g = p.goals.find((x) => x.id === inp.dataset.actual); try { await api(`employees/${e.id}/goals/${g.id}`, { method: 'PUT', body: { ...g, actual: inp.value } }); performancePane(e); } catch (err) { toast(err.message, true); } }));
  $$('[data-gdel]', box).forEach((b) => b.addEventListener('click', async () => { if (!await ask('Məqsəd silinsin?')) return; busy(b, async () => { await api(`employees/${e.id}/goals/${b.dataset.gdel}`, { method: 'DELETE' }); performancePane(e); }); }));
  $('#pa-run')?.addEventListener('click', (ev) => busy(ev.currentTarget, async () => { showReview(await api(`employees/${e.id}/performance/analyze`, { method: 'POST', body: { period: $('#pa-period').value, manager_note: $('#pa-note').value } })); }));
  $$('[data-rev]', box).forEach((b) => b.addEventListener('click', () => busy(b, async () => showReview(await api(`performance/reviews/${b.dataset.rev}`)))));
}

async function profilePane(e) {
  const box = $('#pane-prof');
  box.innerHTML = `<form id="pf"><div class="grid-2"><div><label class="f">Ad, soyad</label><input name="full_name" value="${esc(e.full_name)}" required></div><div><label class="f">Vəzifə</label><input name="position" value="${esc(e.position)}" required></div></div>
    <div class="grid-3"><div><label class="f">Departament</label><input name="department" value="${esc(e.department || '')}"></div><div><label class="f">Başlama tarixi</label><input type="date" name="start_date" value="${esc((e.start_date || '').slice(0, 10))}"></div><div><label class="f">E-poçt</label><input type="email" name="email" value="${esc(e.email || '')}"></div></div>
    <div class="grid-2"><div><label class="f">Rəhbər</label><input name="manager_name" value="${esc(e.manager_name || '')}"></div><div><label class="f">Rəhbərin e-poçtu</label><input type="email" name="manager_email" value="${esc(e.manager_email || '')}"></div></div>
    <button class="btn pri sm" style="margin-top:12px" ${canEdit() ? '' : 'disabled'}>Yadda saxla</button></form>
    ${canEdit() ? `<h3>Ayrılma</h3><div class="row">${e.status === 'active' ? `<button class="btn sm" id="pf-exit">Exit interview linki yarat ${cost('exit_interview')}</button><button class="btn sm" id="pf-left">Ayrılmış kimi qeyd et</button>` : `<span class="muted small">Ayrılma tarixi: ${fmtDate(e.left_at)}</span>`}<button class="btn sm danger" id="pf-del">İşçi məlumatlarını sil</button></div><div id="pf-out"></div>` : ''}`;
  $('#pf').addEventListener('submit', (ev) => { ev.preventDefault(); busy(ev.submitter, async () => { await api(`employees/${e.id}`, { method: 'PUT', body: Object.fromEntries(new FormData(ev.target)) }); toast('Saxlanıldı'); employeeDetail(e.id, 'profile'); }); });
  $('#pf-left')?.addEventListener('click', async (ev) => { const btn = ev.currentTarget; if (!await ask('İşçi ayrılmış kimi qeyd edilsin?')) return; busy(btn, async () => { await api(`employees/${e.id}/left`, { method: 'POST', body: {} }); employeeDetail(e.id, 'profile'); }); });
  $('#pf-exit')?.addEventListener('click', (ev) => exitCreateModal(e));
  $('#pf-del')?.addEventListener('click', async (ev) => { const btn = ev.currentTarget; if (!await ask('İşçinin profili, onboarding, təlim və performans məlumatları birdəfəlik silinəcək. Davam edilsin?')) return; busy(btn, async () => { await api(`employees/${e.id}`, { method: 'DELETE' }); location.hash = '#/employees'; }); });
}

// =====================================================================
// 8.2 Təlim
// =====================================================================
async function viewTraining(sub) {
  const [d, emps] = await Promise.all([api('training'), api('employees?status=active')]);
  const tab = ['tests', 'plans', 'results'].includes(sub) ? sub : 'materials';
  $('#view').innerHTML = `
  ${hero('🎓', 'AI Training Assistant', 'Təlim <span class="grad">köməkçisi</span>', 'Təlim materialı, bilik testləri, fərdi inkişaf planı və nəticələrin izlənməsi.')}
  ${d.recommendations.length ? `<div class="notice" style="margin-bottom:16px"><b>Təkrar təlim tövsiyələri (${d.recommendations.length})</b>${li(d.recommendations.slice(0, 8).map((r) => `${r.full_name}: ${r.text}`))}</div>` : ''}
  <div class="card">${tabs([['materials', `Materiallar (${d.materials.length})`], ['tests', `Bilik testləri (${d.tests.length})`], ['plans', `Planlar (${d.plans.length})`], ['results', `Nəticələr (${d.attempts.length})`]], tab)}
    <div data-pane="materials" class="${tab === 'materials' ? '' : 'hidden'}"><div class="grid-tool">
      <div>${d.materials.length ? `<div class="stack" style="gap:8px">${d.materials.map((m) => `<div class="list-item"><span><b>${esc(m.title)}</b><br><span class="muted small">${esc(m.topic || '')} · ${esc(m.level || '')} · ${m.source === 'ai' ? 'AI' : 'əl ilə'} · ${fmtDate(m.created_at)}</span></span><button class="btn sm" data-mat="${esc(m.id)}">Aç</button></div>`).join('')}</div>` : emptyBox('Material yoxdur')}</div>
      <div class="card flat"><h3 style="margin-top:0">AI ilə material yarat</h3><label class="f">Mövzu</label><input id="tm-topic" placeholder="Məs: Müştəri şikayətlərinin idarə edilməsi">
        <div class="grid-2"><div><label class="f">Səviyyə</label><select id="tm-level"><option>başlanğıc</option><option>orta</option><option>irəli</option></select></div><div><label class="f">Auditoriya</label><input id="tm-aud" placeholder="Məs: satış komandası"></div></div>
        <label class="f">Qeydlər (şirkətə xas proseslər)</label><textarea id="tm-notes"></textarea>
        <button class="btn pri block" style="margin-top:10px" id="tm-gen" ${canEdit() ? '' : 'disabled'}>Material yarat ${cost('training_material')}</button>
        <details style="margin-top:12px"><summary class="small">və ya öz materialınızı əlavə edin</summary><form id="tm-form"><label class="f">Başlıq</label><input name="title" required><label class="f">Mövzu</label><input name="topic"><label class="f">Məzmun</label><textarea name="content" required style="min-height:160px"></textarea><button class="btn sm" style="margin-top:8px" ${canEdit() ? '' : 'disabled'}>Əlavə et</button></form></details></div>
    </div></div>
    <div data-pane="tests" class="${tab === 'tests' ? '' : 'hidden'}">${d.tests.length ? `<div class="table-wrap"><table><thead><tr><th>Test</th><th>Sual</th><th>Keçid balı</th><th>Status</th><th>Tamamlanan</th><th></th></tr></thead><tbody>${d.tests.map((t) => `<tr><td><b>${esc(t.title)}</b></td><td>${t.count}</td><td>${t.pass_score}%</td><td>${statusBadge(t.status, ST)}</td><td>${t.completed}</td><td><button class="btn sm" data-kt="${esc(t.id)}">Aç</button></td></tr>`).join('')}</tbody></table></div>` : emptyBox('Bilik testi yoxdur', 'Materialı açıb "Bilik testi yarat" düyməsini basın.')}</div>
    <div data-pane="plans" class="${tab === 'plans' ? '' : 'hidden'}">${d.plans.length ? `<div class="stack" style="gap:8px">${d.plans.map((p) => `<div class="list-item"><span><b>${esc(p.full_name)}</b> — ${esc(p.title)}<br><span class="muted small">${fmtDate(p.created_at)}</span></span><span class="row"><a class="btn sm" href="#/employees/${esc(p.employee_id)}/training">İşçi</a><button class="btn sm" data-plan="${esc(p.id)}">Aç</button></span></div>`).join('')}</div>` : emptyBox('Plan yoxdur', 'İşçi profilində "Təlim" bölməsindən yaradın.')}</div>
    <div data-pane="results" class="${tab === 'results' ? '' : 'hidden'}">${d.attempts.length ? `<div class="table-wrap"><table><thead><tr><th>İşçi</th><th>Test</th><th>Status</th><th>Bal</th><th>Nəticə</th><th>Tarix</th></tr></thead><tbody>${d.attempts.map((a) => `<tr><td><b>${esc(a.full_name)}</b></td><td>${esc(a.title)}</td><td>${statusBadge(a.status, ST)}</td><td>${a.score == null ? '—' : `${a.score}%`}</td><td>${a.status === 'completed' ? (a.passed ? '<span class="badge g">keçdi</span>' : '<span class="badge r">keçmədi</span>') : '—'}</td><td>${fmtDate(a.completed_at || a.created_at)}</td></tr>`).join('')}</tbody></table></div>` : emptyBox('Hələ nəticə yoxdur')}</div>
  </div>`;
  bindTabs($('#view'));
  $('#tm-gen').addEventListener('click', (e) => busy(e.currentTarget, async () => { const m = await api('training/materials/generate', { method: 'POST', body: { topic: $('#tm-topic').value, level: $('#tm-level').value, audience: $('#tm-aud').value, notes: $('#tm-notes').value } }); await route(); materialModal(m.id, emps); }));
  $('#tm-form').addEventListener('submit', (e) => { e.preventDefault(); busy(e.submitter, async () => { const m = await api('training/materials', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); await route(); materialModal(m.id, emps); }); });
  $$('[data-mat]').forEach((b) => b.addEventListener('click', () => materialModal(b.dataset.mat, emps)));
  $$('[data-kt]').forEach((b) => b.addEventListener('click', () => knowledgeTestModal(b.dataset.kt, emps)));
  $$('[data-plan]').forEach((b) => b.addEventListener('click', () => planModal(b.dataset.plan)));
}

async function materialModal(mid, emps) {
  const mt = await api(`training/materials/${mid}`);
  const m = modal(`<div class="modal-head"><div><h2>${esc(mt.title)}</h2><span class="muted small">${esc(mt.topic || '')} · ${esc(mt.level || '')}</span></div><button class="x" data-close>×</button></div>
    <textarea id="mm-c" style="min-height:320px" ${canEdit() ? '' : 'readonly'}>${esc(mt.content)}</textarea>
    <div class="row" style="margin-top:12px">${canEdit() ? `<button class="btn sm" id="mm-save">Yadda saxla</button><div class="row"><input type="number" id="mm-n" min="3" max="25" value="10" style="width:80px"><button class="btn pri sm" id="mm-test">Bilik testi yarat ${cost('knowledge_test')}</button></div><button class="btn sm danger" id="mm-del">Sil</button>` : ''}</div>`);
  $('#mm-save', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await api(`training/materials/${mid}`, { method: 'PUT', body: { title: mt.title, topic: mt.topic, level: mt.level, content: $('#mm-c', m).value } }); toast('Saxlanıldı'); }));
  $('#mm-test', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { const t = await api(`training/materials/${mid}/test`, { method: 'POST', body: { count: Number($('#mm-n', m).value) } }); m.remove(); knowledgeTestModal(t.id, emps); }));
  $('#mm-del', m)?.addEventListener('click', async (e) => { const btn = e.currentTarget; if (!await ask('Material silinsin?')) return; busy(btn, async () => { await api(`training/materials/${mid}`, { method: 'DELETE' }); m.remove(); route(); }); });
}

async function knowledgeTestModal(tid, emps) {
  const t = await api(`training/tests/${tid}`);
  const draft = t.status === 'draft' && canEdit();
  const m = modal(`<div class="modal-head"><div><h2>${esc(t.title)}</h2><span class="muted small">${t.items.length} sual · ${statusBadge(t.status, ST)}</span></div><button class="x" data-close>×</button></div>
    <div class="grid-2"><div><label class="f">Keçid balı (%)</label><input type="number" id="kt-pass" value="${t.pass_score}" min="1" max="100" ${draft ? '' : 'disabled'}></div><div><label class="f">Vaxt (dəq)</label><input type="number" id="kt-time" value="${t.time_limit_min}" min="3" max="120" ${draft ? '' : 'disabled'}></div></div>
    <div class="stack" style="gap:8px;margin-top:12px">${t.items.map((it, i) => `<div class="q-item" data-i="${i}">${draft ? `<textarea data-k="q">${esc(it.q)}</textarea>${it.options.map((o, k) => `<div class="row" style="margin-top:6px"><input type="radio" name="ka-${i}" value="${k}" ${it.answer === k ? 'checked' : ''} title="Düzgün cavab"><input type="text" data-opt value="${esc(o)}" style="flex:1"></div>`).join('')}<label class="check"><input type="checkbox" data-rm> Bu sualı sil</label>`
      : `<b class="small">${esc(it.q)}</b><ol class="small" start="0" style="margin:4px 0 0;padding-left:20px">${it.options.map((o, k) => `<li style="${k === it.answer ? 'font-weight:800;color:var(--strong)' : ''}">${esc(o)}${k === it.answer ? ' ✓' : ''}</li>`).join('')}</ol>`}</div>`).join('')}</div>
    <div class="row" style="margin-top:12px">${draft ? '<button class="btn sm" id="kt-save">Yadda saxla</button><button class="btn pri sm" id="kt-approve">Yoxladım, təsdiqlə</button>' : ''}</div>
    ${t.status === 'approved' && canEdit() ? `<h3>İşçiyə təyin et</h3><div class="row"><select id="kt-emp" style="max-width:300px">${opts(emps.employees, null, (x) => `${x.full_name} — ${x.position}`)}</select><button class="btn pri sm" id="kt-assign" ${emps.employees.length ? '' : 'disabled'}>Test linki yarat</button></div><div id="kt-link"></div>` : ''}`);
  const collect = () => $$('.q-item', m).filter((el) => !$('[data-rm]', el)?.checked).map((el) => { const i = Number(el.dataset.i); return { id: t.items[i].id, q: $('[data-k="q"]', el).value, options: $$('[data-opt]', el).map((x) => x.value), answer: Number($(`input[name="ka-${i}"]:checked`, el)?.value ?? t.items[i].answer), explanation: t.items[i].explanation }; });
  const save = (approve) => api(`training/tests/${tid}`, { method: 'PUT', body: { items: collect(), pass_score: Number($('#kt-pass', m).value), time_limit_min: Number($('#kt-time', m).value), approve } });
  $('#kt-save', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await save(false); toast('Saxlanıldı'); m.remove(); knowledgeTestModal(tid, emps); }));
  $('#kt-approve', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await save(true); toast('Təsdiqləndi'); m.remove(); knowledgeTestModal(tid, emps); }));
  $('#kt-assign', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { const out = await api(`training/tests/${tid}/assign`, { method: 'POST', body: { employee_id: $('#kt-emp', m).value } }); $('#kt-link', m).innerHTML = linkBox(out.link, 'İşçi üçün test linki'); }));
}

// =====================================================================
// 8.3 Performans (komanda hesabatı)
// =====================================================================
async function viewPerformance() {
  const dept = new URLSearchParams(location.hash.split('?')[1] || '').get('d') || '';
  const [rows, emps] = await Promise.all([api(`performance/team${dept ? `?department=${encodeURIComponent(dept)}` : ''}`), api('employees?status=active')]);
  const depts = [...new Set(emps.employees.map((e) => e.department).filter(Boolean))];
  $('#view').innerHTML = `
  ${hero('📈', 'AI Performance Support', 'Performans <span class="grad">dəstəyi</span>', 'Məqsəd və KPI izlənməsi, AI təhlili, kompetensiya boşluqları və inkişaf planı. AI performans qərarı vermir.')}
  <div class="card"><div class="row between"><h2 style="margin:0"><span class="ic">👥</span>Rəhbər üçün komanda hesabatı</h2><select id="pf-dept" style="max-width:240px"><option value="">Bütün departamentlər</option>${depts.map((d) => `<option ${d === dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
    ${rows.length ? `<div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>İşçi</th><th>Departament</th><th>Məqsəd</th><th>Çəkili icra</th><th>80%-dən aşağı</th><th>Məlumatsız</th><th>Son təhlil</th></tr></thead><tbody>
    ${rows.map((r) => `<tr class="click" data-pe="${esc(r.id)}"><td><b>${esc(r.full_name)}</b><br><span class="muted small">${esc(r.position)}</span></td><td>${esc(r.department || '—')}</td><td>${r.kpi.goals}</td><td>${r.kpi.weighted_attainment == null ? '—' : `<span class="badge ${r.kpi.weighted_attainment >= 100 ? 'g' : r.kpi.weighted_attainment >= 80 ? 'y' : 'r'}">${r.kpi.weighted_attainment}%</span>`}</td><td>${r.kpi.below_80.length ? `<span class="badge r">${r.kpi.below_80.length}</span>` : '0'}</td><td>${r.kpi.missing_data.length}</td><td>${fmtDate(r.last_review)}</td></tr>`).join('')}</tbody></table></div>` : `<div style="margin-top:12px">${emptyBox('Aktiv işçi yoxdur', 'İşçilər bölməsindən əlavə edin.')}</div>`}
    ${disclaimer()}</div>`;
  $('#pf-dept').addEventListener('change', (e) => { location.hash = `#/performance${e.target.value ? `?d=${encodeURIComponent(e.target.value)}` : ''}`; });
  $$('[data-pe]').forEach((tr) => tr.addEventListener('click', () => { location.hash = `#/employees/${tr.dataset.pe}/performance`; }));
}

// =====================================================================
// 8.4 Exit interview
// =====================================================================
function exitCreateModal(emp) {
  const m = modal(`<div class="modal-head"><h2>Exit interview linki</h2><button class="x" data-close>×</button></div>
    <form id="xf">${emp ? `<p class="small"><b>${esc(emp.full_name)}</b> · ${esc(emp.position)}</p>` : `<div class="grid-2"><div><label class="f">Departament</label><input name="department"></div><div><label class="f">Vəzifə</label><input name="position"></div></div>`}
      <label class="f">Dil</label><select name="language"><option value="az">Azərbaycan</option><option value="en">English</option><option value="ru">Русский</option></select>
      <label class="check"><input type="checkbox" name="anonymous" checked> Anonim (ad göstərilmir; departament yalnız ${3}+ cavab olduqda görünür)</label>
      ${emp ? '<label class="check"><input type="checkbox" name="mark_left"> İşçini ayrılmış kimi qeyd et</label>' : ''}
      <button class="btn pri block" style="margin-top:14px">Link yarat ${cost('exit_interview')}</button></form><div id="xf-out"></div>`);
  $('#xf', m).addEventListener('submit', (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    busy(e.submitter, async () => {
      const out = await api('exit', { method: 'POST', body: { employee_id: emp?.id || null, department: f.department, position: f.position, language: f.language, anonymous: f.anonymous === 'on', mark_left: f.mark_left === 'on' } });
      $('#xf', m).remove();
      $('#xf-out', m).innerHTML = linkBox(out.link, 'Exit interview linki', '— ayrılan işçiyə göndərin');
    });
  });
}

async function viewExit(xid) {
  const [list, t, emps] = await Promise.all([api('exit'), api('exit/trends'), api('employees')]);
  const tab = xid === 'trends' ? 'trends' : 'list';
  $('#view').innerHTML = `
  ${hero('🚪', 'AI Exit Interview', 'Exit <span class="grad">interview</span>', 'Ayrılan işçilərlə yazılı və ya səsli müsahibə, səbəblərin təsnifatı, trendlər və işçi dövriyyəsi riskləri. Anonimlik qorunur.', canEdit() ? '<button class="btn pri" id="ex-new">Yeni exit interview</button>' : '')}
  <div class="card">${tabs([['list', `Müsahibələr (${list.length})`], ['trends', 'Trendlər və risklər']], tab)}
    <div data-pane="list" class="${tab === 'list' ? '' : 'hidden'}">
      ${list.length ? `<div class="table-wrap"><table><thead><tr><th>İşçi</th><th>Departament</th><th>Status</th><th>Əsas səbəb</th><th>Tarix</th></tr></thead><tbody>${list.map((x) => `<tr class="click" data-ex="${esc(x.id)}"><td>${x.anonymous ? '<span class="badge">anonim</span>' : `<b>${esc(x.employee_name || '—')}</b>`}</td><td>${esc(x.department || (x.anonymous ? 'gizli' : '—'))}</td><td>${statusBadge(x.status, ST)}</td><td>${esc(x.reason_label || '—')}</td><td>${fmtDate(x.completed_at || x.created_at)}</td></tr>`).join('')}</tbody></table></div>` : emptyBox('Hələ exit interview yoxdur')}
      ${emps.employees.filter((e) => e.status === 'active').length ? `<h3>İşçi üçün yarat</h3><div class="row"><select id="ex-emp" style="max-width:320px">${opts(emps.employees.filter((e) => e.status === 'active'), null, (x) => `${x.full_name} — ${x.position}`)}</select><button class="btn sm" id="ex-emp-go" ${canEdit() ? '' : 'disabled'}>Link yarat</button></div>` : ''}
    </div>
    <div data-pane="trends" class="${tab === 'trends' ? '' : 'hidden'}">
      <div class="grid-4"><div class="kpi"><small>Cavab (${t.turnover.period_months} ay)</small><b>${t.responses}</b></div><div class="kpi"><small>Dövriyyə</small><b>${pct(t.turnover.rate_pct)}</b><span>${t.turnover.total_left} ayrılıb · ${t.turnover.active} aktiv</span></div><div class="kpi"><small>İlk 6 ayda ayrılan</small><b>${t.turnover.early_leavers}</b></div><div class="kpi"><small>Risk siqnalı</small><b>${t.risks.length}</b></div></div>
      <div class="grid-2" style="margin-top:16px"><div><h3>Ayrılma səbəbləri</h3>${t.by_reason.length ? `<div class="bars">${t.by_reason.map((r) => bar(r.label, Math.round(r.count / t.responses * 100), `${r.count} cavab`)).join('')}</div>` : '<p class="muted small">Məlumat yoxdur.</p>'}</div>
        <div><h3>Risklər</h3>${t.risks.length ? `<div class="stack" style="gap:6px">${t.risks.map((r) => `<div class="list-item small"><span>${esc(r.text)}</span>${sevBadge(r.severity)}</div>`).join('')}</div>` : '<p class="muted small">Risk aşkarlanmadı.</p>'}</div></div>
      <h3>Departamentlər</h3>${t.departments.length ? `<div class="table-wrap"><table><thead><tr><th>Departament</th><th>Cavab</th><th>Əsas səbəb</th><th>Rəhbərlik</th><th>Mühit</th><th>Əməkhaqqı</th><th>İnkişaf</th></tr></thead><tbody>${t.departments.map((d) => d.hidden ? `<tr><td>${esc(d.department)}</td><td>${d.responses}</td><td colspan="5" class="muted small">Anonimlik üçün ${t.min_group}-dən az cavab göstərilmir</td></tr>` : `<tr><td><b>${esc(d.department)}</b></td><td>${d.responses}</td><td>${esc(d.top_reason || '—')}</td>${['manager', 'environment', 'compensation', 'growth'].map((k) => `<td>${d.ratings[k] ?? '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="muted small">—</p>'}
      <h3>Departamentlər üzrə dövriyyə</h3>${t.turnover.departments.length ? `<div class="stack" style="gap:6px">${t.turnover.departments.map((d) => `<div class="list-item small"><span>${esc(d.department)}</span><span>${pct(d.rate_pct)} · ${d.left} ayrılıb / ${d.active} aktiv</span></div>`).join('')}</div>` : '<p class="muted small">—</p>'}
      <button class="btn pri" style="margin-top:16px" id="ex-ins" ${canEdit() && t.responses >= t.min_group ? '' : 'disabled'}>AI trend təhlili ${cost('exit_trends')}</button>${t.responses < t.min_group ? `<p class="muted small">Anonimlik üçün ən az ${t.min_group} tamamlanmış cavab lazımdır.</p>` : ''}
      <div id="ex-ins-out"></div>
    </div>
  </div>`;
  bindTabs($('#view'));
  $('#ex-new')?.addEventListener('click', () => exitCreateModal(null));
  $('#ex-emp-go')?.addEventListener('click', () => exitCreateModal(emps.employees.find((e) => e.id === $('#ex-emp').value)));
  $$('[data-ex]').forEach((tr) => tr.addEventListener('click', () => exitDetail(tr.dataset.ex)));
  $('#ex-ins')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const r = await api('exit/trends/insights', { method: 'POST', body: {} });
    const i = r.insights;
    $('#ex-ins-out').innerHTML = `<div class="card flat" style="margin-top:12px"><p><b>${esc(i.headline)}</b></p><div class="stack" style="gap:6px">${i.findings.map((f) => `<div class="list-item small"><span><b>${esc(f.title)}</b> — ${esc(f.detail)}</span>${sevBadge(f.severity)}</div>`).join('')}</div><h3>Tövsiyə olunan addımlar</h3>${li(i.actions)}${disclaimer()}</div>`;
  }));
  if (xid && xid !== 'trends') exitDetail(xid);
}

async function exitDetail(id) {
  const x = await api(`exit/${id}`);
  const a = x.analysis;
  const m = modal(`<div class="modal-head"><div><h2>${x.anonymous ? 'Anonim exit interview' : esc(x.employee_name || 'Exit interview')}</h2><span class="muted small">${esc(x.department || '')} ${esc(x.position || '')} · ${statusBadge(x.status, ST)}</span></div><button class="x" data-close>×</button></div>
    ${x.status !== 'completed' ? `<div class="notice">İşçi hələ cavab verməyib (${fmtDate(x.expires_at)} tarixinədək).</div>${canEdit() ? '<button class="btn danger sm" id="xd-cancel" style="margin-top:10px">Ləğv et</button>' : ''}` : `
    ${a ? `<div class="card dark"><span class="badge">${esc(x.reason_label || a.reason_category)}</span> <span class="badge">${esc(({ positive: 'müsbət', neutral: 'neytral', negative: 'mənfi', mixed: 'qarışıq' })[a.sentiment] || a.sentiment)}</span><p style="margin:10px 0 0">${esc(a.summary)}</p></div>
      <div class="grid-2"><div><h3>Rəhbərlik</h3><p class="small">${esc(a.management_feedback)}</p></div><div><h3>İş mühiti</h3><p class="small">${esc(a.environment_feedback)}</p></div></div>
      ${a.risk_flags?.length ? `<h3>Risk siqnalları</h3><div class="stack" style="gap:6px">${a.risk_flags.map((f) => `<div class="list-item small"><span><b>${esc(f.type)}</b> — ${esc(f.note)}</span>${sevBadge(f.severity)}</div>`).join('')}</div>` : ''}
      <h3>Saxlama tövsiyələri</h3>${li(a.retention_suggestions)}` : `<div class="notice">Təhlil hazır deyil.</div>${canEdit() ? `<button class="btn pri sm" id="xd-an" style="margin-top:8px">Təhlil et</button>` : ''}`}
    <h3>Qiymətlər (1–5)</h3><dl class="kv">${Object.entries(x.rating_labels || {}).map(([k, l]) => `<dt>${esc(l)}</dt><dd>${x.ratings?.[k] ?? '—'}</dd>`).join('')}</dl>
    <h3>Cavablar</h3><div class="stack" style="gap:8px">${(x.qa || []).map((q) => `<div class="q-item"><b class="small">${esc(q.q)}</b><p class="small" style="white-space:pre-wrap;margin:6px 0 0">${esc(q.answer || '—')}</p></div>`).join('')}</div>${disclaimer()}`}`);
  $('#xd-cancel', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await api(`exit/${id}/cancel`, { method: 'POST' }); m.remove(); route(); }));
  $('#xd-an', m)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { await api(`exit/${id}/analyze`, { method: 'POST' }); m.remove(); exitDetail(id); }));
}

// =====================================================================
// 11.1 / 11.3 Karyera köməkçisi və müsahibəyə hazırlıq (namizəd portalı)
// =====================================================================
async function viewCareer(pre) {
  const [links, cands] = await Promise.all([api('career'), api('candidates')]);
  $('#view').innerHTML = `
  ${hero('🚀', 'AI Career Assistant', 'Karyera <span class="grad">köməkçisi</span>', 'Namizəd üçün şəxsi portal: CV analizi və təkmilləşdirilməsi, karyera planı, uyğun vakansiyalar və müsahibəyə hazırlıq (məşq).')}
  <div class="grid-tool">
    <div class="card"><h2><span class="ic">🔗</span>Namizəd üçün portal linki</h2>
      <label class="f">Namizəd</label><select id="cr-cand">${opts(cands.filter((c) => c.parse_status === 'ok'), pre, candName)}</select>
      <label class="f">Hədəf vəzifə (istəyə bağlı)</label><input id="cr-role" placeholder="Məs: Satış rəhbəri">
      <div class="grid-2"><div><label class="f">AI limiti (vahid)</label><input type="number" id="cr-cap" min="5" max="200" value="30"></div><div><label class="f">Etibarlılıq (gün)</label><input type="number" id="cr-exp" min="1" max="90" value="30"></div></div>
      <button class="btn pri block" style="margin-top:14px" id="cr-new" ${canEdit() && cands.length ? '' : 'disabled'}>Portal linki yarat ${cost('career_portal')}</button><div id="cr-out"></div>
      <p class="muted small" style="margin-top:10px">Portal açılışı paket şəklində ödənilir; namizədin AI istifadəsi "vahid" limiti ilə məhdudlaşır (CV analizi 2, yenidən yazma 3, plan 3, məşq sualları 1, rəy 2). Limit bitəndə AI funksiyaları dayanır.</p></div>
    <div class="card"><h2><span class="ic">ⓘ</span>Namizəd nə görür?</h2><ul class="clean small"><li>CV-nin güclü/zəif tərəfləri və konkret təkmilləşdirmə nümunələri</li><li>Hədəf vəzifəyə uyğun yenidən yazılmış CV qaralaması</li><li>3 ay – 3 il üfüqlü karyera planı və öyrənmə tövsiyələri</li><li>Razılıq verərsə — şirkətinizin uyğun açıq vakansiyaları</li><li>Müsahibə məşqi: suallar, yazılı və ya səsli cavab, məzmun üzrə rəy (işəgötürənə qiymətləndirmə kimi göndərilmir)</li></ul></div>
  </div>
  <div class="card" style="margin-top:20px"><h2><span class="ic">🗂️</span>Linklər</h2>
    ${links.length ? `<div class="table-wrap"><table><thead><tr><th>Namizəd</th><th>Hədəf</th><th>Status</th><th>AI istifadəsi</th><th>Məşq</th><th>Etibarlılıq</th><th></th></tr></thead><tbody>${links.map((l) => `<tr><td><b>${esc(l.full_name || '—')}</b></td><td>${esc(l.target_role || '—')}</td><td>${statusBadge(l.status, ST)} ${l.consent_at ? '<span class="badge g">açılıb</span>' : ''}</td><td>${l.credits_used}/${l.credit_cap}</td><td>${l.sessions}</td><td>${fmtDate(l.expires_at)}</td><td>${l.status === 'active' && canEdit() ? `<button class="btn sm danger" data-rv="${esc(l.id)}">Ləğv et</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : emptyBox('Hələ link yoxdur')}
  </div>`;
  $('#cr-new').addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const out = await api('career', { method: 'POST', body: { candidate_id: $('#cr-cand').value, target_role: $('#cr-role').value, credit_cap: Number($('#cr-cap').value), expires_days: Number($('#cr-exp').value) } });
    $('#cr-out').innerHTML = linkBox(out.link, 'Portal linki hazırdır', '— namizədə göndərin');
  }));
  $$('[data-rv]').forEach((b) => b.addEventListener('click', async () => { if (!await ask('Link ləğv edilsin?')) return; busy(b, async () => { await api(`career/${b.dataset.rv}/revoke`, { method: 'POST' }); route(); }); }));
}

// =====================================================================
// 11.4 Risk monitoru
// =====================================================================
async function viewRisk() {
  const r = await api('risk');
  const LV = { high: ['yüksək', 'r'], medium: ['orta', 'y'], low: ['aşağı', 'g'] };
  const draw = (x) => `
    <div class="grid-4"><div class="kpi"><small>Risk səviyyəsi</small><b><span class="badge ${LV[x.level][1]}" style="font-size:18px">${LV[x.level][0]}</span></b><span>bal ${x.score}/100</span></div><div class="kpi"><small>Uzun açıq vakansiya</small><b>${x.long_open.length}</b><span>hədd ${x.threshold_days} gün${x.fill_median_days != null ? ` · median bağlanma ${x.fill_median_days} gün` : ''}</span></div><div class="kpi"><small>Müsahibə gecikməsi</small><b>${x.interviews.pending + x.interviews.no_decision}</b><span>${x.interviews.pending} tamamlanmayıb · ${x.interviews.no_decision} qərarsız</span></div><div class="kpi"><small>Təklifdən imtina</small><b>${pct(x.offers.decline_rate)}</b><span>${x.offers.declined}/${x.offers.accepted + x.offers.declined} · ${x.offers.waiting} gözləyir</span></div></div>
    <div class="grid-2" style="margin-top:20px"><div class="card"><h2><span class="ic">⚠️</span>Risklər (${x.risks.length})</h2>${x.risks.length ? `<div class="stack" style="gap:6px">${x.risks.map((k) => `<div class="list-item small"><span>${esc(k.text)}</span>${sevBadge(k.severity)}</div>`).join('')}</div>` : emptyBox('Risk aşkarlanmadı')}</div>
      <div class="card"><h2><span class="ic">🔻</span>Namizəd axını (funnel)</h2><div class="bars">${x.funnel.map((f) => bar(f.label, x.funnel[0].reached ? Math.round(f.reached / x.funnel[0].reached * 100) : 0, `${f.reached} namizəd`)).join('')}</div>
        <h3>Mərhələlərdə orta qalma</h3><div class="stack" style="gap:6px">${x.stages.map((s) => `<div class="list-item small"><span>${esc(s.label)} <span class="muted">· hazırda ${s.current}</span></span><span>${s.avg_days == null ? '—' : `${s.avg_days} gün`} <span class="muted">(${s.samples})</span></span></div>`).join('')}</div></div></div>
    ${x.long_open.length ? `<div class="card" style="margin-top:20px"><h2><span class="ic">⏳</span>Uzun müddət açıq qalan vakansiyalar</h2><div class="table-wrap"><table><thead><tr><th>Vakansiya</th><th>Departament</th><th>Açıq (gün)</th><th>Müraciət</th></tr></thead><tbody>${x.long_open.map((v) => `<tr><td><b>${esc(v.title)}</b></td><td>${esc(v.department || '—')}</td><td>${v.days_open}</td><td>${v.applications}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    ${x.insights ? `<div class="card dark" style="margin-top:20px"><h2>AI şərhi</h2><p>${esc(x.insights.headline)}</p></div><div class="grid-2" style="margin-top:12px"><div class="card">${x.insights.top_risks.map((t) => `<h3>${esc(t.title)}</h3><p class="small">${esc(t.why)}</p><p class="small"><b>Addım:</b> ${esc(t.action)}</p>`).join('')}</div><div class="card"><h3>Sürətli qazanclar</h3>${li(x.insights.quick_wins)}</div></div>${disclaimer()}` : ''}`;
  $('#view').innerHTML = `${hero('🛡️', 'AI Recruitment Risk Monitor', 'İşə qəbul <span class="grad">risk monitoru</span>', 'Göstəricilər real məlumatdan hesablanır; AI yalnız şərh və tövsiyə verir.', `<button class="btn pri" id="rk-ai">AI şərhi ${cost('risk_insight')}</button>`)}<div id="rk">${draw(r)}</div>`;
  $('#rk-ai').addEventListener('click', (e) => busy(e.currentTarget, async () => { $('#rk').innerHTML = draw(await api('risk/insights', { method: 'POST' })); }));
}

// =====================================================================
// Namizəd profili: P2 alətləri
// =====================================================================
export async function candidateP2(el, c, vacs, getVac) {
  if (!el) return;
  let d;
  try { d = await api(`candidates/${c.id}/p2`); } catch { return; }
  const tests = canEdit() ? (await api('assessments/tests').catch(() => [])).filter((t) => t.status === 'approved') : [];
  el.innerHTML = `<h3>Əlavə qiymətləndirmə</h3>
    <div class="row">${canEdit() ? `<select id="p2-test" style="max-width:260px">${opts(tests)}</select><button class="btn sm" id="p2-inv" ${tests.length ? '' : 'disabled'}>Test göndər ${cost('assessment')}</button>` : ''}
      <button class="btn sm" id="p2-map">${d.competency ? 'Kompetensiya xəritəsi' : `Kompetensiya xəritəsi yarat ${cost('competency_map')}`}</button>
      <button class="btn sm" id="p2-sal" ${vacs.length ? '' : 'disabled'}>Əməkhaqqı tövsiyəsi</button>
      ${canEdit() ? `<a class="btn sm" href="#/references">Referans sorğusu</a><a class="btn sm" href="#/career/${esc(c.id)}">Karyera portalı</a>` : ''}</div>
    <div id="p2-out"></div>
    ${d.assessments.length ? `<div class="stack" style="gap:6px;margin-top:10px">${d.assessments.map((a) => `<div class="list-item small"><span>🧠 ${esc(a.test_title)} · ${statusBadge(a.status, ST)}</span><span>${a.result ? scoreBadge(a.result.overall) : ''}<button class="btn sm" data-ainv="${esc(a.id)}">Bax</button></span></div>`).join('')}</div>` : ''}
    ${d.references.length ? `<div class="stack" style="gap:6px;margin-top:8px">${d.references.map((r) => `<div class="list-item small"><span>📞 ${esc(r.referee_name)} · ${statusBadge(r.status, ST)}</span><a class="btn sm" href="#/references/${esc(r.id)}">Bax</a></div>`).join('')}</div>` : ''}
    ${(c.applications || []).filter((a) => ['offer', 'hired'].includes(a.stage)).map((a) => `<div class="list-item small" style="margin-top:8px"><span>💰 Təklif məbləği — ${esc(a.vacancy_title || '')}</span><span class="row"><input type="number" min="0" data-offer="${esc(a.id)}" value="${a.offer_amount ?? ''}" style="width:110px" ${canEdit() ? '' : 'disabled'}><span class="muted">AZN</span></span></div>`).join('')}`;
  $('#p2-inv', el)?.addEventListener('click', (e) => busy(e.currentTarget, async () => { const out = await api('assessments/invites', { method: 'POST', body: { test_id: $('#p2-test', el).value, candidate_id: c.id, vacancy_id: getVac() || null } }); $('#p2-out', el).innerHTML = linkBox(out.link, 'Test linki hazırdır'); }));
  $('#p2-map', el).addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const mp = d.competency || await api(`candidates/${c.id}/competency`, { method: 'POST', body: { vacancy_id: getVac() || null } });
    d.competency = mp;
    $('#p2-out', el).innerHTML = `<div class="card flat" style="margin-top:10px"><div class="row between"><b>Kompetensiya xəritəsi</b>${canEdit() ? `<button class="btn sm" id="p2-remap">Yenilə ${cost('competency_map')}</button>` : ''}</div>${mapHtml(mp)}</div>`;
    $('#p2-remap', el)?.addEventListener('click', (ev) => busy(ev.currentTarget, async () => { d.competency = null; d.competency = await api(`candidates/${c.id}/competency`, { method: 'POST', body: { vacancy_id: getVac() || null } }); $('#p2-map', el).click(); }));
  }));
  $('#p2-sal', el).addEventListener('click', (e) => busy(e.currentTarget, async () => {
    const r = await api(`salary/recommend?vacancy_id=${encodeURIComponent(getVac())}&candidate_id=${encodeURIComponent(c.id)}`);
    $('#p2-out', el).innerHTML = r.available
      ? `<div class="notice g" style="margin-top:10px"><b>${esc(r.vacancy.title)}:</b> diapazon ${money(r.range.min, r.range.currency)} – ${money(r.range.max, r.range.currency)}${r.recommended ? ` · tövsiyə <b>${money(r.recommended.amount, r.range.currency)}</b> (${esc(r.recommended.basis)})` : ''}<br><span class="small">${esc(r.range.basis)}</span> · <a href="#/salary">ətraflı</a></div>`
      : `<div class="notice" style="margin-top:10px">${esc(r.note)}</div>`;
  }));
  $$('[data-ainv]', el).forEach((b) => b.addEventListener('click', () => inviteDetail(b.dataset.ainv)));
  $$('[data-offer]', el).forEach((inp) => inp.addEventListener('change', async () => { try { await api(`applications/${inp.dataset.offer}/offer`, { method: 'PUT', body: { amount: inp.value, currency: 'AZN' } }); toast('Təklif məbləği saxlanıldı'); } catch (err) { toast(err.message, true); } }));
}


// =====================================================================
// Məzuniyyət: qalıqlar, qeydlər, işçi sorğuları, işçinin şəxsi linki
// =====================================================================
const LEAVE_ST = { pending: 'gözləyir', approved: 'təsdiqlənib', rejected: 'rədd edilib', cancelled: 'ləğv edilib' };
const leaveStatus = (s) => `<span class="badge ${s === 'approved' ? 'g' : s === 'pending' ? 'y' : 'r'}">${esc(LEAVE_ST[s] || s)}</span>`;
const lvDays = (n) => `${Number(n ?? 0).toLocaleString('az-AZ', { maximumFractionDigits: 1 })} gün`;
const remainBadge = (n) => `<span class="badge ${n < 0 ? 'r' : n < 5 ? 'y' : 'g'}" style="font-size:14px">${lvDays(n)}</span>`;
const spanDays = (a, b) => (a && b && b >= a ? Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1 : '');

async function viewLeave() {
  const d = await api('leave');
  const t = d.totals;
  const typeOpts = (sel) => Object.entries(d.types).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const now = (e) => (e.on_leave ? `<span class="badge b">məzuniyyətdə · ${fmtDate(e.on_leave.end_date)}-dək</span>` : e.next ? `<span class="small muted">növbəti: ${fmtDate(e.next.start_date)}</span>` : '<span class="small muted">—</span>');
  $('#view').innerHTML = `
  ${hero('🌴', 'İşçilər', 'Məzuniyyət <span class="grad">qalıqları</span>', `${d.year}-ci il üzrə hər işçinin hüququ, istifadə etdiyi və qalan günləri. İşçi öz qalığını şəxsi linklə görür və sorğu göndərir.`, canEdit() ? '<button class="btn pri" type="button" id="lv-add">+ Məzuniyyət qeyd et</button>' : '')}
  <div class="grid-4">
    <div class="kpi"><small>Aktiv işçi</small><b>${t.employees}</b><span>standart: ${lvDays(d.default_days)}/il</span></div>
    <div class="kpi"><small>Hazırda məzuniyyətdə</small><b>${t.on_leave}</b><span>işçi</span></div>
    <div class="kpi"><small>Cəmi qalıq</small><b>${lvDays(t.remaining)}</b><span>bu il istifadə: ${lvDays(t.used)}</span></div>
    <div class="kpi"><small>Gözləyən sorğu</small><b>${t.pending}</b><span>işçilərdən</span></div>
  </div>
  ${d.pending.length ? `<section class="card" style="margin-top:20px"><h2><span class="ic">📨</span>İşçi sorğuları</h2><div class="table-wrap"><table><thead><tr><th>İşçi</th><th>Növ</th><th>Tarix</th><th>Gün</th><th>Qalığı</th><th>Qeyd</th><th></th></tr></thead><tbody>
    ${d.pending.map((r) => `<tr><td><b>${esc(r.full_name)}</b><br><span class="small muted">${esc(r.position || '')}</span></td><td>${esc(d.types[r.type])}</td><td style="white-space:nowrap">${fmtDate(r.start_date)} – ${fmtDate(r.end_date)}</td><td>${lvDays(r.days)}</td><td>${r.balance ? remainBadge(r.balance.remaining) : '—'}</td><td class="small">${esc(r.note || '—')}</td><td>${canEdit() ? `<span class="row"><button class="btn sm pri" type="button" data-lv-decide="${esc(r.id)}" data-status="approved">Təsdiqlə</button><button class="btn sm danger" type="button" data-lv-decide="${esc(r.id)}" data-status="rejected">Rədd et</button></span>` : ''}</td></tr>`).join('')}
  </tbody></table></div></section>` : ''}
  <section class="card" style="margin-top:20px">
    <div class="row between" style="flex-wrap:wrap;gap:10px"><h2 style="margin:0"><span class="ic">📊</span>Qalıqlar — ${d.year}</h2>
      <span class="row" style="flex-wrap:wrap"><input id="lv-q" type="text" placeholder="İşçi axtar…" style="max-width:220px">${getME()?.user?.role === 'owner' ? `<label class="small row" style="gap:6px">Standart illik gün <input id="lv-def" type="number" min="0" max="365" step="1" value="${esc(d.default_days)}" style="width:80px"></label>` : ''}</span></div>
    ${d.employees.length ? `<div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>İşçi</th><th>İllik hüquq</th><th>Əvvəlki illərdən</th><th>Bu ilin hüququ</th><th>İstifadə</th><th>Gözləyir</th><th>Qalıq</th><th>Vəziyyət</th><th></th></tr></thead><tbody>
      ${d.employees.map((e) => `<tr data-lv-row="${esc((e.full_name + ' ' + (e.position || '') + ' ' + (e.department || '')).toLowerCase())}"><td><b>${esc(e.full_name)}</b><br><span class="small muted">${esc(e.position || '')}${e.department ? ` · ${esc(e.department)}` : ''}</span></td>
        <td>${lvDays(e.balance.per_year)}${e.balance.per_year_custom ? ' <span class="badge" title="Bu işçi üçün ayrıca təyin olunub">fərdi</span>' : ''}</td><td>${lvDays(e.balance.carryover)}</td><td>${lvDays(e.balance.entitled)}</td><td>${lvDays(e.balance.used)}</td><td>${e.balance.pending ? lvDays(e.balance.pending) : '—'}</td><td>${remainBadge(e.balance.remaining)}</td><td>${now(e)}</td>
        <td>${canEdit() ? `<span class="row" style="flex-wrap:nowrap;white-space:nowrap"><button class="btn sm" type="button" data-lv-rec="${esc(e.id)}">Qeyd et</button><button class="btn sm" type="button" data-lv-set="${esc(e.id)}">Ayarlar</button><button class="btn sm ${e.link_active ? '' : 'pri'}" type="button" data-lv-link="${esc(e.id)}">${e.link_active ? 'Link ✓' : 'İşçi linki'}</button></span>` : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="small muted" style="margin-top:10px">Qalıq = əvvəlki illərdən qalan + bu ilin hüququ − bu il istifadə olunan əmək məzuniyyəti. İşə bu il başlayanlar üçün hüquq aylara görə hesablanır. Sistemə hələ daxil edilməmiş keçmiş məzuniyyətlər varsa, "Ayarlar"da həmin ilin əvvəlinə qalığı yazın.</p>` : emptyBox('Aktiv işçi yoxdur', '"İşçilər və onboarding" bölməsindən işçi əlavə edin.')}
  </section>
  <section class="card" style="margin-top:20px"><h2><span class="ic">🗂️</span>Məzuniyyət tarixçəsi</h2>
    ${d.records.length ? `<div class="table-wrap"><table><thead><tr><th>İşçi</th><th>Növ</th><th>Tarix</th><th>Gün</th><th>Status</th><th>Mənbə</th><th></th></tr></thead><tbody>
      ${d.records.map((r) => `<tr><td><b>${esc(r.full_name)}</b></td><td>${esc(d.types[r.type])}${r.note ? `<br><span class="small muted">${esc(r.note)}</span>` : ''}</td><td style="white-space:nowrap">${fmtDate(r.start_date)} – ${fmtDate(r.end_date)}</td><td>${lvDays(r.days)}</td><td>${leaveStatus(r.status)}${r.decision_note ? `<br><span class="small muted">${esc(r.decision_note)}</span>` : ''}</td><td class="small">${r.source === 'employee' ? 'işçi sorğusu' : 'HR'}</td>
        <td>${canEdit() ? `<span class="row">${r.status === 'approved' ? `<button class="btn sm" type="button" data-lv-decide="${esc(r.id)}" data-status="cancelled">Ləğv et</button>` : ''}<button class="btn sm danger" type="button" data-lv-del="${esc(r.id)}">Sil</button></span>` : ''}</td></tr>`).join('')}
    </tbody></table></div>` : emptyBox('Hələ qeyd yoxdur', '"Məzuniyyət qeyd et" ilə əlavə edin və ya işçilərə link göndərin ki, sorğu göndərsinlər.')}
  </section>`;

  $('#lv-q')?.addEventListener('input', (e) => { const q = e.target.value.trim().toLowerCase(); $$('[data-lv-row]').forEach((tr) => { tr.style.display = !q || tr.dataset.lvRow.includes(q) ? '' : 'none'; }); });
  $('#lv-def')?.addEventListener('change', async (e) => { try { await api('leave/settings', { method: 'PUT', body: { default_days: e.target.value } }); toast('Standart illik gün sayı saxlanıldı'); route(); } catch (err) { toast(err.message, true); } });

  const recordForm = (empId) => {
    const m = modal(`<h2>Məzuniyyət qeyd et</h2><form id="lv-f" class="stack" style="gap:6px">
      <label class="f">İşçi</label><select name="employee_id" required>${opts(d.employees, empId, (x) => `${x.full_name} — qalıq ${x.balance.remaining} gün`)}</select>
      <label class="f">Növ</label><select name="type">${typeOpts('annual')}</select>
      <div class="grid-2"><div><label class="f">Başlama</label><input type="date" name="start_date" required></div><div><label class="f">Bitmə (daxil)</label><input type="date" name="end_date" required></div></div>
      <label class="f">Gün sayı <span class="small muted">(təqvim günü avtomatik hesablanır; bayram günlərini çıxmaq üçün dəyişə bilərsiniz)</span></label><input type="number" name="days" min="0.5" step="0.5" required>
      <label class="f">Qeyd</label><input type="text" name="note" maxlength="500" placeholder="məs. əmr №…">
      <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" type="button" data-close>Ləğv et</button><button class="btn pri" type="submit">Saxla</button></div></form>`);
    const f = $('#lv-f', m);
    const calc = () => { const n = spanDays(f.start_date.value, f.end_date.value); if (n) f.days.value = n; };
    f.start_date.addEventListener('change', () => { if (!f.end_date.value || f.end_date.value < f.start_date.value) f.end_date.value = f.start_date.value; calc(); });
    f.end_date.addEventListener('change', calc);
    f.addEventListener('submit', (e) => { e.preventDefault(); busy(e.submitter, async () => { await api('leave/records', { method: 'POST', body: Object.fromEntries(new FormData(f)) }); m.remove(); toast('Məzuniyyət qeyd edildi'); route(); }); });
  };
  $('#lv-add')?.addEventListener('click', () => recordForm(d.employees[0]?.id));
  $$('[data-lv-rec]').forEach((b) => b.addEventListener('click', () => recordForm(b.dataset.lvRec)));

  $$('[data-lv-set]').forEach((b) => b.addEventListener('click', () => {
    const e = d.employees.find((x) => x.id === b.dataset.lvSet);
    const m = modal(`<h2>${esc(e.full_name)} — məzuniyyət ayarları</h2><form id="lv-s" class="stack" style="gap:6px">
      <label class="f">İllik məzuniyyət hüququ (gün)</label><input type="number" name="days_per_year" min="0" max="365" step="1" value="${e.balance.per_year_custom ? esc(e.balance.per_year) : ''}" placeholder="boş = şirkət standartı (${esc(d.default_days)})">
      <p class="small muted" style="margin:0">Əmək Məcəlləsinə görə əsas məzuniyyət ən azı 21 təqvim günüdür; staj, iş şəraiti və vəzifəyə görə artıra bilərsiniz.</p>
      <div class="grid-2"><div><label class="f">Qalıq (gün)</label><input type="number" name="carryover" step="0.5" value="${e.carryover_year ? esc(e.carryover_input) : ''}" placeholder="məs. 7"></div>
      <div><label class="f">Hansı ilin əvvəlinə</label><input type="number" name="carryover_year" min="1990" max="${d.year}" value="${esc(e.carryover_year || d.year)}"></div></div>
      <p class="small muted" style="margin:0">Məs. 2026-cı ilin əvvəlinə 7 gün yazsanız: qalıq = 7 + 2026 hüququ − 2026-da istifadə olunan. Boş saxlasanız, yalnız bu ilin hüququ sayılır. Növbəti illərə istifadə olunmamış günlər avtomatik keçir.</p>
      <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" type="button" data-close>Ləğv et</button><button class="btn pri" type="submit">Saxla</button></div></form>`);
    $('#lv-s', m).addEventListener('submit', (ev) => { ev.preventDefault(); busy(ev.submitter, async () => { await api(`leave/employees/${e.id}`, { method: 'PUT', body: Object.fromEntries(new FormData(ev.target)) }); m.remove(); toast('Saxlanıldı'); route(); }); });
  }));

  $$('[data-lv-link]').forEach((b) => b.addEventListener('click', async () => {
    const e = d.employees.find((x) => x.id === b.dataset.lvLink);
    if (e.link_active && !await ask(`${e.full_name} üçün yeni link yaradılsın?\nKöhnə link işləməyəcək.`, { ok: 'Yeni link yarat' })) return;
    busy(b, async () => {
      const out = await api(`leave/employees/${e.id}/link`, { method: 'POST' });
      const m = modal(`<h2>${esc(e.full_name)} — məzuniyyət səhifəsi</h2><p class="small">Bu linki işçiyə göndərin (WhatsApp, e-poçt). İşçi hər dəfə bu linkdən girib qalığını, tarixçəsini görəcək və məzuniyyət sorğusu göndərə biləcək. Giriş üçün parol lazım deyil — linki yalnız işçinin özünə verin.</p>
        ${linkBox(out.link)}<div class="row" style="justify-content:space-between;margin-top:14px"><button class="btn sm danger" type="button" id="lv-revoke">Linki deaktiv et</button><button class="btn" type="button" data-close>Bağla</button></div>`);
      $('#lv-revoke', m).addEventListener('click', (ev) => busy(ev.currentTarget, async () => { await api(`leave/employees/${e.id}/link/revoke`, { method: 'POST' }); m.remove(); toast('Link deaktiv edildi'); route(); }));
      m.addEventListener('click', (ev) => { if (ev.target === m || ev.target.closest('[data-close]')) route(); });
    });
  }));

  $$('[data-lv-decide]').forEach((b) => b.addEventListener('click', async () => {
    const st = b.dataset.status;
    if (st !== 'approved' && !await ask(st === 'rejected' ? 'Sorğu rədd edilsin?' : 'Məzuniyyət ləğv edilsin? Günlər qalığa qayıdacaq.', { ok: st === 'rejected' ? 'Rədd et' : 'Ləğv et', danger: true })) return;
    busy(b, async () => { await api(`leave/records/${b.dataset.lvDecide}/decision`, { method: 'POST', body: { status: st } }); toast(st === 'approved' ? 'Təsdiqləndi' : st === 'rejected' ? 'Rədd edildi' : 'Ləğv edildi'); route(); });
  }));
  $$('[data-lv-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!await ask('Qeyd birdəfəlik silinsin?', { ok: 'Sil', danger: true })) return;
    busy(b, async () => { await api(`leave/records/${b.dataset.lvDel}`, { method: 'DELETE' }); toast('Silindi'); route(); });
  }));
}

export const EXT_ROUTES = {
  assessments: viewAssessments, competency: viewCompetency, salary: viewSalary, references: viewReferences, automation: viewAutomation,
  employees: viewEmployees, leave: viewLeave, training: viewTraining, performance: viewPerformance, exit: viewExit, career: viewCareer, risk: viewRisk,
};
