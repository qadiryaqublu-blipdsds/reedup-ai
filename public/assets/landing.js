// Açıq tanıtım səhifəsi (/welcome): statik məzmunun təkrarlanan hissələri və xərc kalkulyatoru.
// Qiymətlər serverdən (/api/pricing) gəlir — config.credits.cost dəyişəndə səhifə avtomatik yenilənir.
{
const I = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  brief: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  test: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  chart: '<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 6-6"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/>',
  send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  hand: '<path d="M9 11V5a2 2 0 0 1 4 0v6M13 10V4a2 2 0 0 1 4 0v8M9 11a2 2 0 0 0-4 0v3a8 8 0 0 0 16 0v-4a2 2 0 0 0-4 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
const ic = (k, s = 18, w = 2) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[k]}</svg>`;
const set = (id, html) => { document.getElementById(id).innerHTML = html; };
const azn = (c) => (c / 10).toLocaleString('az-AZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

set('checks', ['Kart tələb olunmur', 'Azərbaycan, ingilis, rus', 'Reedup ATS ilə inteqrasiya'].map((t) => `<span>${ic('check', 15, 2.6)}${t}</span>`).join(''));
set('side', [['grid', 'İcmal'], ['brief', 'Vakansiyalar'], ['file', 'CV analizi', 1], ['chat', 'AI müsahibə'], ['test', 'Testlər']].map((s) => `<div class="${s[2] ? 'on' : ''}">${ic(s[0], 16)}${s[1]}</div>`).join('')
  + '<small>İşçilər</small>' + [['users', 'Onboarding'], ['chart', 'Performans']].map((s) => `<div>${ic(s[0], 16)}${s[1]}</div>`).join(''));

const rows = [['AM', 'Aysel M.', 'B2B satış · 5 il · Bakı', 86, '#00a859'], ['TA', 'Tural A.', 'Satış + CRM · 3 il', 78, '#0284c7'], ['RH', 'Rauf H.', 'Satış mütəxəssisi · 3 il', 71, '#7c3aed'], ['GR', 'Günay R.', 'Hesab meneceri · 4 il', 66, '#b45309'], ['NƏ', 'Nigar Ə.', 'Müştəri xidmətləri · 1 il', 58, '#475569']];
set('rows', rows.map((r, i) => `<div class="li${i === 0 ? ' sel' : ''}"><span class="av" style="background:${r[4]}">${r[0]}</span><div><b>${r[1]}</b><span>${r[2]}</span></div><div class="meter"><i data-w="${r[3]}"></i></div><em>${r[3]}</em></div>`).join(''));
const sub = [['Bacarıqlar', 92], ['Təcrübə', 88], ['Təhsil', 74], ['Dillər', 80]];
const meterRows = sub.map((k) => `<div><span>${k[0]}</span><div class="meter"><i data-w="${k[1]}"></i></div><em>${k[1]}</em></div>`).join('');
set('kv', meterRows);
set('bars', meterRows);
set('wave', Array.from({ length: 34 }, (_, i) => `<i style="height:${Math.round(18 + Math.abs(Math.sin(i * 0.7)) * 62 + (i % 3) * 6)}%"></i>`).join(''));

set('steps', [['upload', 'Vakansiya və CV-lər', 'Vəzifə adını yazın, AI mətni üç dildə hazırlasın. CV-ləri yükləyin, sistem onları oxuyub sıralasın.', '~5 dəq'], ['send', 'Müsahibə və test linki', 'Seçdiyiniz namizədlərə yazılı, səsli və ya video müsahibə, psixometrik test göndərin.', '1 klik'], ['chart', 'Hesabat və qərar', 'Sübutlara əsaslanan hesabatı oxuyun, müqayisə edin, qərarı komandanızla verin.', 'avtomatik']]
  .map((s) => `<div class="st"><small>${s[3]}</small><span class="ic">${ic(s[0], 20)}</span><h3>${s[1]}</h3><p>${s[2]}</p></div>`).join(''));

set('trust', [['lock', 'Açarlar serverdə', 'API açarları heç vaxt brauzerə ötürülmür.'], ['shield', 'Razılıq əsaslı', 'Namizəd razılığı olmadan məlumat emal olunmur.'], ['eye', 'Tam audit', 'Hər AI çağırışı, xərci və müəllifi qeydə alınır.'], ['hand', 'İnsan təsdiqi', 'Status dəyişikliyi və məktub yalnız HR təsdiqi ilə.']]
  .map((t) => `<div>${ic(t[0], 20)}<b>${t[1]}</b><span>${t[2]}</span></div>`).join(''));

set('faqs', [
  ['AI namizəd haqqında qərar verirmi?', 'Xeyr. AI bal, sübut və tövsiyə hazırlayır. Mərhələ dəyişikliyi, imtina və təklif yalnız HR əməkdaşının təsdiqi ilə icra olunur.'],
  ['Hansı fayl formatları dəstəklənir?', 'PDF, DOC, DOCX və TXT. Skan edilmiş şəkil formatlı CV-lərdən mətn çıxmırsa, sistem bunu bildirir.'],
  ['Reedup ATS ilə necə birləşir?', 'Parametrlər bölməsində API açarı yaradılır. ATS vakansiya və müraciətləri bu açarla göndərir, nəticələr geri yazılır.'],
  ['Kredit bitəndə nə olur?', 'Yeni AI əməliyyatı başlamır və panel xəbərdarlıq edir. Aylıq limit təyin etməklə gözlənilməz xərcin qarşısını ala bilərsiniz.'],
  ['Real namizəd olmadan sınaya bilərəmmi?', 'Bəli. Bir düymə ilə nümunə vakansiya, namizəd və işçilər yaradılır, AI krediti sərf olunmur. Real məlumata keçəndə onlar bir düymə ilə silinir.'],
  ['Namizədin məlumatları necə qorunur?', 'Məlumat yalnız namizədin razılığı ilə emal olunur, istənilən vaxt silinə bilər. Səsli və video cavablar təyin etdiyiniz müddətdən sonra avtomatik silinir.'],
].map((q) => `<details><summary>${q[0]}${ic('plus', 20)}</summary><p>${q[1]}</p></details>`).join(''));

// Qiymətlər: serverdən; əlçatan deyilsə — bu ehtiyat cədvəl
const LABELS = { cv_score: 'CV qiymətləndirmə', matching: 'Namizəd uyğunlaşdırma', jd_generate: 'Vakansiya mətni (3 dil)', interview_report: 'Yazılı AI müsahibə', voice_interview: 'Səsli AI müsahibə', video_interview: 'Video AI müsahibə', assessment: 'Psixometrik test, namizəd başına', onboarding_plan: 'Onboarding planı', exit_interview: 'Exit interview' };
const FALLBACK = { cv_score: 1, matching: 2, jd_generate: 2, interview_report: 5, voice_interview: 20, video_interview: 50, assessment: 20, onboarding_plan: 3, exit_interview: 5 };
const CALC = [['cv_score', 'CV qiymətləndirmə', 200], ['interview_report', 'Yazılı müsahibə', 20], ['voice_interview', 'Səsli müsahibə', 5], ['video_interview', 'Video müsahibə', 0], ['assessment', 'Psixometrik test', 10]];
let costs = FALLBACK;
const drawPrices = () => {
  set('prices', Object.keys(LABELS).filter((k) => costs[k] != null).map((k) => `<tr><td>${LABELS[k]}</td><td class="n">${costs[k]}</td><td class="n az">${azn(costs[k])} ₼</td></tr>`).join(''));
  document.querySelectorAll('[data-cost]').forEach((el) => { el.textContent = `${costs[el.dataset.cost] ?? 0} kredit`; });
  calc();
};
set('fields', CALC.map((f) => `<div class="fld"><label for="c-${f[0]}">${f[1]}<small data-cost="${f[0]}"></small></label><input id="c-${f[0]}" type="number" min="0" step="1" value="${f[2]}" inputmode="numeric"></div>`).join(''));
function calc() {
  let cr = 0;
  for (const f of CALC) cr += Math.max(0, Math.floor(Number(document.getElementById('c-' + f[0]).value) || 0)) * (costs[f[0]] ?? 0);
  document.getElementById('t-cr').textContent = `${cr.toLocaleString('az-AZ')} kredit ayda`;
  document.getElementById('t-azn').textContent = `${azn(cr)} ₼`;
}
const form = document.getElementById('calc');
form.addEventListener('input', calc);
form.addEventListener('submit', (e) => e.preventDefault());
drawPrices();
fetch('api/pricing').then((r) => (r.ok ? r.json() : null)).then((d) => {
  if (!d?.credit_costs) return;
  costs = d.credit_costs;
  set('facts', facts(d.signup_bonus));
  drawPrices();
}).catch(() => {});

const facts = (bonus = 200) => [['15+', 'AI modulu bir paneldə'], ['3', 'dil: AZ, EN, RU'], [`${azn(costs.cv_score ?? 1)} ₼`, 'CV qiymətləndirmə'], [String(bonus), 'qeydiyyatda pulsuz kredit']].map((f) => `<div><strong>${f[0]}</strong><span>${f[1]}</span></div>`).join('');
set('facts', facts());

requestAnimationFrame(() => setTimeout(() => document.querySelectorAll('.meter i').forEach((m) => { m.style.width = m.dataset.w + '%'; }), 150));
const hdr = document.getElementById('hdr');
const onScroll = () => hdr.classList.toggle('s', scrollY > 8);
addEventListener('scroll', onScroll, { passive: true });
onScroll();
}
