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
const sideItems = [
  ['grid', 'İcmal', '#top'],
  ['brief', 'Vakansiyalar', '#module-cv'],
  ['file', 'CV analizi', '#module-cv', true],
  ['chat', 'AI müsahibə', '#module-interview'],
  ['test', 'Testlər', '#module-assessment'],
  ['users', 'Onboarding', '#module-onboarding'],
  ['chart', 'Performans', '#module-onboarding'],
];
set('side', sideItems.map((s, i) => `${i === 5 ? '<small>İşçilər</small>' : ''}<button type="button" class="side-link${s[3] ? ' on' : ''}" data-target="${s[2]}"${s[3] ? ' aria-current="page"' : ''}>${ic(s[0], 16)}${s[1]}</button>`).join(''));

const candidates = [
  { id: 'am', initials: 'AM', name: 'Aysel M.', role: 'B2B satış · 5 il · Bakı', score: 86, stage: 'Müsahibə', stageProgress: 4, testScore: 92, color: '#00a859', metrics: [['Bacarıqlar', 92], ['Təcrübə', 88], ['Təhsil', 74], ['Dillər', 80]], evidence: 'Rüblük satış planını ardıcıl 3 rüb 110%-dən çox icra edib.' },
  { id: 'ta', initials: 'TA', name: 'Tural A.', role: 'Satış + CRM · 3 il', score: 78, stage: 'Test', stageProgress: 3, testScore: 84, color: '#0284c7', metrics: [['Bacarıqlar', 84], ['Təcrübə', 78], ['Təhsil', 76], ['Dillər', 72]], evidence: 'CRM sistemində satış hunisini idarə edib və aylıq hesabatlar hazırlayıb.' },
  { id: 'rh', initials: 'RH', name: 'Rauf H.', role: 'Satış mütəxəssisi · 3 il', score: 71, stage: 'İlkin seçim', stageProgress: 2, testScore: 68, color: '#7c3aed', metrics: [['Bacarıqlar', 76], ['Təcrübə', 72], ['Təhsil', 70], ['Dillər', 66]], evidence: 'Yeni müştərilərin cəlbi üzrə ölçülə bilən nəticələr göstərib.' },
  { id: 'gr', initials: 'GR', name: 'Günay R.', role: 'Hesab meneceri · 4 il', score: 66, stage: 'Yeni', stageProgress: 1, testScore: 74, color: '#b45309', metrics: [['Bacarıqlar', 70], ['Təcrübə', 68], ['Təhsil', 72], ['Dillər', 64]], evidence: 'Müştəri portfelini qorumaq və yeniləmək üzrə təcrübəsi var.' },
  { id: 'ne', initials: 'NƏ', name: 'Nigar Ə.', role: 'Müştəri xidmətləri · 1 il', score: 58, stage: 'Yeni', stageProgress: 1, testScore: 61, color: '#475569', metrics: [['Bacarıqlar', 66], ['Təcrübə', 54], ['Təhsil', 70], ['Dillər', 62]], evidence: 'Müştəri müraciətlərinin cavablandırılması üzrə ilkin təcrübə toplayıb.' },
];
let selectedCandidate = candidates[0];
let candidateMode = 'fit';
const renderCandidates = () => {
  const sorted = [...candidates].sort((a, b) => candidateMode === 'stage'
    ? b.stageProgress - a.stageProgress || b.score - a.score
    : candidateMode === 'tests' ? b.testScore - a.testScore : b.score - a.score);
  set('rows', sorted.map((candidate) => {
    const value = candidateMode === 'stage' ? candidate.stage : candidateMode === 'tests' ? `${candidate.testScore}%` : candidate.score;
    const progress = candidateMode === 'stage' ? candidate.stageProgress * 20 : candidateMode === 'tests' ? candidate.testScore : candidate.score;
    const hint = candidateMode === 'stage' ? 'Mərhələ' : candidateMode === 'tests' ? 'Test nəticəsi' : candidate.role;
    return `<button type="button" class="li${candidate.id === selectedCandidate.id ? ' sel' : ''}" data-candidate="${candidate.id}" aria-pressed="${candidate.id === selectedCandidate.id}"><span class="av" style="background:${candidate.color}">${candidate.initials}</span><span class="candidate-copy"><b>${candidate.name}</b><span>${hint}</span></span><span class="meter" aria-hidden="true"><i data-w="${progress}"></i></span><em>${value}</em></button>`;
  }).join(''));
  requestAnimationFrame(() => document.querySelectorAll('#rows .meter i').forEach((meter) => { meter.style.width = `${meter.dataset.w}%`; }));
};
const renderReport = () => {
  const reportTitle = document.getElementById('report-title');
  reportTitle.textContent = `AI hesabatı — ${selectedCandidate.name}`;
  document.getElementById('report-score').textContent = selectedCandidate.score;
  document.getElementById('report-ring').style.strokeDashoffset = String(169.6 * (1 - selectedCandidate.score / 100));
  document.getElementById('report-fit').textContent = selectedCandidate.score >= 80 ? 'Güclü uyğunluq' : selectedCandidate.score >= 65 ? 'Orta uyğunluq' : 'Əlavə baxış tövsiyə olunur';
  document.getElementById('report-recommendation').textContent = selectedCandidate.score >= 80 ? 'Müsahibəyə dəvət tövsiyə olunur' : selectedCandidate.score >= 65 ? 'HR tərəfindən nəzərdən keçirilsin' : 'CV-ni ətraflı yoxlayın';
  document.getElementById('report-evidence').textContent = `“${selectedCandidate.evidence}”`;
  const metrics = selectedCandidate.metrics.map((metric) => `<div><span>${metric[0]}</span><div class="meter"><i data-w="${metric[1]}"></i></div><em>${metric[1]}</em></div>`).join('');
  set('kv', metrics);
  set('bars', metrics);
  requestAnimationFrame(() => document.querySelectorAll('#kv .meter i').forEach((meter) => { meter.style.width = `${meter.dataset.w}%`; }));
};
renderCandidates();
renderReport();
document.getElementById('rows').addEventListener('click', (event) => {
  const row = event.target.closest('[data-candidate]');
  if (!row) return;
  selectedCandidate = candidates.find((candidate) => candidate.id === row.dataset.candidate);
  renderCandidates();
  renderReport();
});
document.querySelector('.tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('[data-mode]');
  if (!tab) return;
  candidateMode = tab.dataset.mode;
  document.querySelectorAll('.tabs [role="tab"]').forEach((item) => {
    const active = item === tab;
    item.classList.toggle('on', active);
    item.setAttribute('aria-selected', String(active));
  });
  renderCandidates();
});
document.getElementById('side').addEventListener('click', (event) => {
  const item = event.target.closest('[data-target]');
  if (!item) return;
  document.querySelectorAll('.side-link').forEach((link) => {
    link.classList.toggle('on', link === item);
    if (link === item) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  const target = document.querySelector(item.dataset.target);
  if (target?.classList.contains('b')) {
    const toggle = target.querySelector('.module-toggle');
    if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click();
  }
  target?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
});
document.querySelector('.act').addEventListener('click', (event) => {
  const action = event.target.closest('[data-demo-action]');
  if (!action) return;
  const feedback = document.getElementById('demo-feedback');
  feedback.textContent = `Demo rejimi: ${selectedCandidate.name} üçün ${action.dataset.demoAction.toLowerCase()} linki göndərilmir. Daxil olaraq real əməliyyatı başladın.`;
  feedback.hidden = false;
});

document.querySelectorAll('.module-toggle').forEach((button) => {
  button.addEventListener('click', () => {
    const expanded = button.getAttribute('aria-expanded') === 'true';
    const detail = button.nextElementSibling;
    button.setAttribute('aria-expanded', String(!expanded));
    button.firstChild.textContent = expanded ? 'Ətraflı bax ' : 'Daha az göstər ';
    button.querySelector('span').textContent = expanded ? '+' : '−';
    detail.hidden = expanded;
    button.closest('.b').classList.toggle('is-open', !expanded);
  });
});
set('wave', Array.from({ length: 34 }, (_, i) => `<i style="height:${Math.round(18 + Math.abs(Math.sin(i * 0.7)) * 62 + (i % 3) * 6)}%"></i>`).join(''));

set('steps', [
  ['upload', 'Vakansiya və CV-lər', 'Vəzifə adını yazın, AI mətni üç dildə hazırlasın. CV-ləri yükləyin, sistem onları oxuyub sıralasın.', '~5 dəq', 'Mövcud vakansiyanızı seçin və ya yeni rol yaradın; namizəd məlumatlarını yoxlamadan əvvəl AI nəticələri qərar kimi tətbiq edilmir.'],
  ['send', 'Müsahibə və test linki', 'Seçdiyiniz namizədlərə yazılı, səsli və ya video müsahibə, psixometrik test göndərin.', '1 klik', 'Göndərməzdən əvvəl sualları və alıcıları nəzərdən keçirin. Namizəd cavab verdikcə mərhələ ATS-də yenilənir.'],
  ['chart', 'Hesabat və qərar', 'Sübutlara əsaslanan hesabatı oxuyun, müqayisə edin, qərarı komandanızla verin.', 'avtomatik', 'Hesabatda hər nəticənin mənbəyi görünür; yekun seçim və namizədə cavab HR komandasının nəzarətində qalır.'],
].map((s) => `<article class="st"><small>${s[3]}</small><span class="ic">${ic(s[0], 20)}</span><h3>${s[1]}</h3><p>${s[2]}</p><button class="step-toggle" type="button" aria-expanded="false">Addımın detalları <span aria-hidden="true">+</span></button><p class="step-more" hidden>${s[4]}</p></article>`).join(''));

set('trust', [
  ['lock', 'Açarlar serverdə', 'API açarları heç vaxt brauzerə ötürülmür.', 'Açarların server tərəfdə saxlanması brauzer tarixçəsinə və səhifə koduna düşməsinin qarşısını alır.'],
  ['shield', 'Razılıq əsaslı', 'Namizəd razılığı olmadan məlumat emal olunmur.', 'Namizədin məlumatlarına giriş və emal təşkilatınızın razılıq və saxlanma qaydalarına uyğun aparılır.'],
  ['eye', 'Tam audit', 'Hər AI çağırışı, xərci və müəllifi qeydə alınır.', 'Əməliyyat qeydləri nəticələrin yoxlanmasına, istifadə və xərclərin izlənməsinə kömək edir.'],
  ['hand', 'İnsan təsdiqi', 'Status dəyişikliyi və məktub yalnız HR təsdiqi ilə.', 'AI təklif verir; namizədin mərhələsi və ona göndərilən cavab üzərində son nəzarət HR-da qalır.'],
].map((t) => `<details class="trust-point"><summary>${ic(t[0], 20)}<b>${t[1]}</b><span>${t[2]}</span>${ic('plus', 16)}</summary><p>${t[3]}</p></details>`).join(''));

document.querySelectorAll('.step-toggle').forEach((button) => {
  button.addEventListener('click', () => {
    const expanded = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded', String(!expanded));
    button.firstChild.textContent = expanded ? 'Addımın detalları ' : 'Detalları gizlə ';
    button.querySelector('span').textContent = expanded ? '+' : '−';
    button.nextElementSibling.hidden = expanded;
  });
});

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

const menuToggle = document.getElementById('menu-toggle');
const menu = document.getElementById('main-menu');
const closeMenu = () => {
  menu.classList.remove('is-open');
  menuToggle.setAttribute('aria-expanded', 'false');
  menuToggle.setAttribute('aria-label', 'Menyunu aç');
};
menuToggle.addEventListener('click', () => {
  const open = menuToggle.getAttribute('aria-expanded') !== 'true';
  menu.classList.toggle('is-open', open);
  menuToggle.setAttribute('aria-expanded', String(open));
  menuToggle.setAttribute('aria-label', open ? 'Menyunu bağla' : 'Menyunu aç');
});
menu.addEventListener('click', (event) => {
  if (event.target.closest('a')) closeMenu();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeMenu();
});
document.addEventListener('click', (event) => {
  if (!menu.contains(event.target) && !menuToggle.contains(event.target)) closeMenu();
});

const navLinks = [...menu.querySelectorAll('a[href^="#"]')];
if ('IntersectionObserver' in window) {
  const sectionObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      navLinks.forEach((link) => {
        const active = link.hash === `#${entry.target.id}`;
        if (active) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      });
    }
  }, { rootMargin: '-18% 0px -70% 0px' });
  navLinks.forEach((link) => {
    const section = document.querySelector(link.hash);
    if (section) sectionObserver.observe(section);
  });
}
}
