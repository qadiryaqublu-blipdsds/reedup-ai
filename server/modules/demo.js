// Test (demo) məlumatları: real namizəd olmadan modulları (test, müsahibə, referans, onboarding...) sınamaq üçün.
// AI çağırışı və kredit sərf olunmur. Bütün qeydlər demo_records cədvəlində işarələnir və bir düymə ilə silinir.
import { all, run, id, tx } from '../db.js';
import { normSkill } from './cv.js';
import { fail } from './common.js';

const DEMO_DOMAIN = 'example.com'; // qorunan domen — heç bir real ünvana məktub getmir

const VACANCIES = [
  {
    key: 'sales', title: 'Satış meneceri', department: 'Satış', location: 'Bakı', employment_type: 'full_time',
    description: 'Korporativ müştərilərlə işləmək, satış planını yerinə yetirmək, CRM-də müştəri bazasını idarə etmək.',
    requirements: ['B2B satışda ən azı 2 il təcrübə', 'Danışıq və təqdimat bacarığı', 'CRM sistemləri ilə iş'],
    skills: ['Satış danışıqları', 'CRM', 'B2B satış', 'Excel', 'Təqdimat'], min_experience_years: 2, education: 'Ali təhsil',
    languages: ['Azərbaycan', 'Rus', 'İngilis'], salary_min: 1200, salary_max: 2000,
  },
  {
    key: 'acc', title: 'Baş mühasib', department: 'Maliyyə', location: 'Bakı', employment_type: 'full_time',
    description: 'Mühasibat uçotunun aparılması, vergi bəyannamələrinin hazırlanması, maliyyə hesabatları.',
    requirements: ['Mühasibatlıqda 4+ il təcrübə', '1C proqramını bilmək', 'Vergi Məcəlləsini bilmək'],
    skills: ['1C', 'Excel', 'Vergi uçotu', 'Maliyyə hesabatları', 'IFRS'], min_experience_years: 4, education: 'Ali təhsil (iqtisadiyyat/maliyyə)',
    languages: ['Azərbaycan', 'Rus'], salary_min: 1800, salary_max: 2800,
  },
  {
    key: 'dev', title: 'Frontend developer', department: 'İT', location: 'Bakı (hibrid)', employment_type: 'full_time',
    description: 'Veb tətbiqlərin istifadəçi interfeysinin hazırlanması, dizayn komandası ilə əməkdaşlıq.',
    requirements: ['JavaScript/TypeScript', 'React təcrübəsi', 'Git ilə komanda işi'],
    skills: ['JavaScript', 'TypeScript', 'React', 'CSS', 'Git'], min_experience_years: 2, education: null,
    languages: ['Azərbaycan', 'İngilis'], salary_min: 2000, salary_max: 3500,
  },
];

// Hər namizəd: profil + uyğun olduğu vakansiya, mərhələ və hazır (demo) bal
const CANDIDATES = [
  { name: 'Aysel Məmmədova', city: 'Bakı', vac: 'sales', stage: 'shortlisted', score: 86, years: 5, headline: 'B2B satış meneceri',
    skills: ['Satış danışıqları', 'CRM', 'B2B satış', 'Excel', 'Təqdimat', 'Müştəri münasibətləri'],
    exp: [['Korporativ satış meneceri', 'Azər Logistika MMC', 3], ['Satış nümayəndəsi', 'Bakı Ticarət', 2]],
    edu: ['Bakalavr', 'Marketinq', 'ADİU'], langs: [['Azərbaycan', 'ana dili'], ['Rus', 'C1'], ['İngilis', 'B2']] },
  { name: 'Rauf Həsənov', city: 'Sumqayıt', vac: 'sales', stage: 'screened', score: 71, years: 3, headline: 'Satış mütəxəssisi',
    skills: ['Satış danışıqları', 'Excel', 'Soyuq zənglər', 'Təqdimat'],
    exp: [['Satış mütəxəssisi', 'Tele Market', 3]], edu: ['Bakalavr', 'Biznesin idarə edilməsi', 'Qafqaz Universiteti'],
    langs: [['Azərbaycan', 'ana dili'], ['Rus', 'B2']] },
  { name: 'Nigar Əliyeva', city: 'Bakı', vac: 'sales', stage: 'applied', score: 58, years: 1, headline: 'Müştəri xidmətləri mütəxəssisi',
    skills: ['Müştəri xidmətləri', 'CRM', 'Excel'],
    exp: [['Müştəri xidmətləri operatoru', 'Kontakt Mərkəz', 1]], edu: ['Bakalavr', 'Filologiya', 'BDU'],
    langs: [['Azərbaycan', 'ana dili'], ['İngilis', 'B1']] },
  { name: 'Elvin Quliyev', city: 'Bakı', vac: 'acc', stage: 'interview', score: 89, years: 7, headline: 'Baş mühasib',
    skills: ['1C', 'Excel', 'Vergi uçotu', 'Maliyyə hesabatları', 'IFRS', 'Audit'],
    exp: [['Baş mühasib', 'Xəzər İnşaat', 4], ['Mühasib', 'Nova Audit', 3]], edu: ['Magistr', 'Maliyyə', 'ADİU'],
    langs: [['Azərbaycan', 'ana dili'], ['Rus', 'C1'], ['İngilis', 'B1']] },
  { name: 'Günay Rzayeva', city: 'Gəncə', vac: 'acc', stage: 'screened', score: 74, years: 4, headline: 'Mühasib',
    skills: ['1C', 'Excel', 'Vergi uçotu', 'Əmək haqqı hesablanması'],
    exp: [['Mühasib', 'Gəncə Aqro', 4]], edu: ['Bakalavr', 'Mühasibat uçotu', 'Gəncə Dövlət Universiteti'],
    langs: [['Azərbaycan', 'ana dili'], ['Rus', 'B2']] },
  { name: 'Tural Abbasov', city: 'Bakı', vac: 'dev', stage: 'shortlisted', score: 82, years: 3, headline: 'Frontend developer',
    skills: ['JavaScript', 'TypeScript', 'React', 'CSS', 'Git', 'Next.js'],
    exp: [['Frontend developer', 'Kod Studiya', 2], ['Kiçik veb developer', 'Web Pro', 1]], edu: ['Bakalavr', 'Kompüter elmləri', 'ADA Universiteti'],
    langs: [['Azərbaycan', 'ana dili'], ['İngilis', 'C1']] },
  { name: 'Leyla Hüseynova', city: 'Bakı', vac: 'dev', stage: 'applied', score: 66, years: 1.5, headline: 'Junior frontend developer',
    skills: ['JavaScript', 'HTML', 'CSS', 'Vue', 'Git'],
    exp: [['Junior frontend developer', 'Start Lab', 1.5]], edu: ['Bakalavr', 'İnformasiya texnologiyaları', 'AzTU'],
    langs: [['Azərbaycan', 'ana dili'], ['İngilis', 'B2'], ['Türk', 'C1']] },
  { name: 'Kamran Nəsibov', city: 'Bakı', vac: 'dev', stage: 'offer', score: 91, years: 5, headline: 'Senior frontend developer',
    skills: ['JavaScript', 'TypeScript', 'React', 'CSS', 'Git', 'Testing', 'Node.js'],
    exp: [['Senior frontend developer', 'FinTech Az', 3], ['Frontend developer', 'Digital Agency', 2]], edu: ['Bakalavr', 'Tətbiqi riyaziyyat', 'BDU'],
    langs: [['Azərbaycan', 'ana dili'], ['İngilis', 'C1'], ['Rus', 'B2']] },
];

const EMPLOYEES = [
  { name: 'Orxan Babayev', position: 'Satış meneceri', department: 'Satış', manager: 'Səbinə Kazımova', monthsAgo: 14,
    goals: [['Aylıq satış həcmi', 'AZN', 50000, 46500, 'up'], ['Yeni korporativ müştəri', 'say', 6, 7, 'up']] },
  { name: 'Sevinc Məlikova', position: 'Mühasib', department: 'Maliyyə', manager: 'Elçin Rüstəmov', monthsAgo: 26,
    goals: [['Hesabatların vaxtında təqdimi', '%', 100, 96, 'up'], ['Uçot xətaları', 'say', 2, 3, 'down']] },
  { name: 'Fərid Səfərov', position: 'Frontend developer', department: 'İT', manager: 'Anar Vəliyev', monthsAgo: 2,
    goals: [['Bağlanmış tapşırıqlar (sprint)', 'say', 20, 17, 'up']] },
];

const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '.').replace(/^\.|\.$/g, '');
const monthsAgo = (n) => { const d = new Date(); d.setMonth(d.getMonth() - n); return d.toISOString().slice(0, 10); };

function mark(companyId, entity, entityId) {
  run('INSERT OR IGNORE INTO demo_records (company_id, entity, entity_id) VALUES (?,?,?)', companyId, entity, entityId);
}

export function demoStatus(companyId) {
  const rows = all('SELECT entity, COUNT(*) AS n FROM demo_records WHERE company_id = ? GROUP BY entity', companyId);
  const counts = Object.fromEntries(rows.map((r) => [r.entity, r.n]));
  return { active: rows.length > 0, counts };
}

export function seedDemo(companyId, userId) {
  if (demoStatus(companyId).active) throw fail('Test məlumatları artıq yaradılıb. Yenidən yaratmaq üçün əvvəlcə silin.', 409);
  return tx(() => {
    const vacIds = {};
    for (const v of VACANCIES) {
      const vid = id('vac');
      vacIds[v.key] = vid;
      run(`INSERT INTO vacancies (id, company_id, title, department, location, employment_type, description, requirements, skills,
           min_experience_years, education, languages, salary_min, salary_max, currency, status, owner_user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'AZN','open',?)`,
        vid, companyId, `[DEMO] ${v.title}`, v.department, v.location, v.employment_type, v.description, JSON.stringify(v.requirements),
        JSON.stringify(v.skills), v.min_experience_years, v.education, JSON.stringify(v.languages), v.salary_min, v.salary_max, userId);
      mark(companyId, 'vacancy', vid);
    }

    CANDIDATES.forEach((c, i) => {
      const cid = id('cand');
      const email = `${slug(c.name)}@${DEMO_DOMAIN}`;
      const phone = `+994 50 000 00 ${String(10 + i).padStart(2, '0')}`;
      const profile = {
        full_name: c.name, email, phone, city: c.city, headline: c.headline,
        summary: `${c.years} illik təcrübəyə malik ${c.headline.toLowerCase()}. (Test məlumatıdır — real şəxs deyil.)`,
        total_experience_years: c.years,
        experience: c.exp.map(([title, company, years]) => ({ title, company, start: null, end: null, years, highlights: [] })),
        education: [{ degree: c.edu[0], field: c.edu[1], institution: c.edu[2], year: null }],
        skills: c.skills, languages: c.langs.map(([language, level]) => ({ language, level })), certifications: [],
      };
      const cvText = [`${c.name} — ${c.headline}`, `${c.city} | ${email} | ${phone}`, '', 'TƏCRÜBƏ',
        ...c.exp.map(([t, co, y]) => `${t}, ${co} — ${y} il`), '', 'TƏHSİL', `${c.edu[0]}, ${c.edu[1]}, ${c.edu[2]}`, '',
        'BACARIQLAR', c.skills.join(', '), '', 'DİLLƏR', c.langs.map(([l, lv]) => `${l} (${lv})`).join(', '), '', '[Test məlumatı]'].join('\n');
      run(`INSERT INTO candidates (id, company_id, full_name, email, phone, city, file_name, cv_text, profile, skills_index, total_experience_years,
           consent_processing, consent_matching, consent_at, source, parse_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,1,datetime('now'),'demo','ok')`,
        cid, companyId, c.name, email, phone, c.city, 'demo-cv.txt', cvText, JSON.stringify(profile),
        '|' + c.skills.map(normSkill).join('|') + '|', c.years);
      mark(companyId, 'candidate', cid);

      const vid = vacIds[c.vac];
      const vac = VACANCIES.find((v) => v.key === c.vac);
      const aid = id('app');
      run("INSERT INTO applications (id, company_id, vacancy_id, candidate_id, stage, source, recruiter_user_id, updated_at) VALUES (?,?,?,?,?,'demo',?,datetime('now'))",
        aid, companyId, vid, cid, c.stage, userId);
      run('INSERT INTO stage_events (company_id, application_id, from_stage, to_stage, user_id) VALUES (?,?,?,?,?)', companyId, aid, null, 'applied', userId);
      if (c.stage !== 'applied') run('INSERT INTO stage_events (company_id, application_id, from_stage, to_stage, user_id) VALUES (?,?,?,?,?)', companyId, aid, 'applied', c.stage, userId);

      const have = new Set(c.skills.map(normSkill));
      const missing = vac.skills.filter((s) => !have.has(normSkill(s)));
      const matched = vac.skills.filter((s) => have.has(normSkill(s)));
      run(`INSERT INTO cv_scores (id, company_id, candidate_id, vacancy_id, score, breakdown, strengths, gaps, missing_skills, summary, evidence, provider, model, prompt_version)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,'demo','demo','demo')`,
        id('scr'), companyId, cid, vid, c.score,
        JSON.stringify({ skills: Math.round(c.score * 0.4), experience: Math.round(c.score * 0.3), education: Math.round(c.score * 0.15), languages: Math.round(c.score * 0.15) }),
        JSON.stringify(matched.length ? [`Uyğun bacarıqlar: ${matched.join(', ')}`, `${c.years} il təcrübə`] : [`${c.years} il təcrübə`]),
        JSON.stringify(c.years < vac.min_experience_years ? [`Tələb olunan ${vac.min_experience_years} il təcrübədən az`] : []),
        JSON.stringify(missing), `Test balı (AI deyil): ${c.headline}, ${c.years} il təcrübə.`, JSON.stringify([]));
    });

    for (const e of EMPLOYEES) {
      const eid = id('emp');
      run("INSERT INTO employees (id, company_id, full_name, email, position, department, manager_name, manager_email, start_date, status, created_by) VALUES (?,?,?,?,?,?,?,?,?,'active',?)",
        eid, companyId, e.name, `${slug(e.name)}@${DEMO_DOMAIN}`, e.position, e.department, e.manager, `${slug(e.manager)}@${DEMO_DOMAIN}`, monthsAgo(e.monthsAgo), userId);
      mark(companyId, 'employee', eid);
      for (const [title, unit, target, actual, direction] of e.goals) {
        run("INSERT INTO goals (id, company_id, employee_id, title, kpi, target, actual, unit, period, direction, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
          id('goal'), companyId, eid, title, title, target, actual, unit, new Date().toISOString().slice(0, 7), direction, userId);
      }
    }
    return demoStatus(companyId);
  });
}

// Yalnız demo kimi işarələnmiş qeydlər silinir; bağlı məlumatlar (müraciət, bal, dəvət, plan) FK cascade ilə gedir.
export function clearDemo(companyId) {
  const rows = all('SELECT entity, entity_id FROM demo_records WHERE company_id = ?', companyId);
  const table = { vacancy: 'vacancies', candidate: 'candidates', employee: 'employees' };
  let removed = 0;
  tx(() => {
    for (const r of rows) {
      const t = table[r.entity];
      if (t) removed += Number(run(`DELETE FROM ${t} WHERE id = ? AND company_id = ?`, r.entity_id, companyId).changes);
    }
    run('DELETE FROM demo_records WHERE company_id = ?', companyId);
  });
  return { removed };
}
