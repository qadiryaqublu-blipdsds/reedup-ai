// 5. AI HR Assistant — istifadəçinin icazəli ATS məlumatları üzərində işləyən agent.
// Provayderdən asılı olmayan "planlayıcı" dövrü: hər addımda model ya alət çağırır, ya da yekun cavab verir.
// Məlumatı dəyişən əməliyyatlar (status, dəvət, məktub, tapşırıq) birbaşa icra olunmur — "təsdiq gözləyən" əməliyyat yaradılır.
import { aiCall, AIError } from '../ai/service.js';
import { S } from '../ai/schema.js';
import { one, all, run, id, json } from '../db.js';
import { rankingForVacancy } from './cv.js';
import { metrics } from './analytics.js';
import { listVacancies, listApplications, changeStage, createTask, STAGES } from './ats.js';
import { matchForVacancy } from './matching.js';
import { listInterviews, createInterview, generateQuestions, interviewLink } from './interviews.js';
import { draftEmail, sendEmail } from './email.js';

const MAX_STEPS = 6;

const TOOLS = {
  list_vacancies: {
    desc: 'Vakansiyaların siyahısı. args: {"status": "open|closed|paused|draft" (istəyə bağlı)}',
    run: (ctx, a) => listVacancies(ctx.companyId, { status: a.status }).map(({ id: vid, title, department, status, applications, top_score, created_at }) => ({ id: vid, title, department, status, applications, top_score, created_at })),
  },
  search_candidates: {
    desc: 'Namizəd bazasında axtarış. args: {"query": "vəzifə və ya bacarıq sözləri", "min_experience": rəqəm, "limit": 10}',
    run: (ctx, a) => {
      const words = String(a.query || '').toLowerCase().split(/[\s,]+/).filter((w) => w.length > 1);
      const rows = all("SELECT id, full_name, city, total_experience_years, profile, skills_index FROM candidates WHERE company_id = ? AND parse_status = 'ok' AND duplicate_of IS NULL", ctx.companyId);
      return rows.map((c) => {
        const p = json(c.profile, {});
        const hay = `${c.skills_index} ${(p.headline || '').toLowerCase()} ${(p.experience || []).map((e) => e.title).join(' ').toLowerCase()}`;
        const hits = words.filter((w) => hay.includes(w)).length;
        return { id: c.id, full_name: c.full_name, headline: p.headline, experience_years: c.total_experience_years, top_skills: (p.skills || []).slice(0, 8), hits };
      }).filter((c) => (words.length ? c.hits > 0 : true) && (a.min_experience ? (c.experience_years ?? 0) >= a.min_experience : true))
        .sort((x, y) => y.hits - x.hits || (y.experience_years ?? 0) - (x.experience_years ?? 0))
        .slice(0, Math.min(Number(a.limit) || 10, 30));
    },
  },
  vacancy_ranking: {
    desc: 'Vakansiya üzrə AI CV balına görə sıralanmış namizədlər. args: {"vacancy_id": "...", "limit": 10}',
    run: (ctx, a) => rankingForVacancy(ctx.companyId, a.vacancy_id, Math.min(Number(a.limit) || 10, 50)),
  },
  match_candidates: {
    desc: 'Bütün bazadan vakansiyaya ən uyğun namizədləri tapır (müraciət etməyənlər daxil, razılıq nəzərə alınır). args: {"vacancy_id": "...", "limit": 5}',
    run: (ctx, a) => matchForVacancy({ companyId: ctx.companyId, userId: ctx.userId, vacancyId: a.vacancy_id, limit: Math.min(Number(a.limit) || 5, 15), useAI: false }),
  },
  recent_applications: {
    desc: 'Son N gündə müraciətlər. args: {"days": 7, "vacancy_id": "..." (istəyə bağlı)}',
    run: (ctx, a) => listApplications(ctx.companyId, { days: Number(a.days) || 7, vacancyId: a.vacancy_id }).slice(0, 100).map((x) => ({ application_id: x.id, candidate_id: x.candidate_id, full_name: x.full_name, vacancy: x.vacancy_title, stage: x.stage, score: x.score, created_at: x.created_at, source: x.source })),
  },
  hiring_stats: {
    desc: 'İşə qəbul statistikası və KPI-lar (time to hire, time to fill, konversiya, mənbələr, bağlanma müddəti). args: {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "department": "..."}',
    run: (ctx, a) => {
      const m = metrics(ctx.companyId, { from: a.from, to: a.to, department: a.department });
      return { totals: m.totals, kpis: m.kpis, notes: m.notes, pipeline: m.pipeline, sources: m.sources.slice(0, 8), vacancies: m.vacancies.slice(0, 15).map((v) => ({ title: v.title, days_open: v.days_open, applications: v.applications, hires: v.hires })), risks: m.risks.slice(0, 10) };
    },
  },
  compare_interviews: {
    desc: 'Vakansiya üzrə müsahibə nəticələrinin müqayisəsi. args: {"vacancy_id": "..."}',
    run: (ctx, a) => listInterviews(ctx.companyId, { vacancyId: a.vacancy_id }).map(({ id: iid, candidate_name, status, overall, recommendation, completed_at }) => ({ interview_id: iid, candidate_name, status, overall, recommendation, completed_at })),
  },
  group_candidates: {
    desc: 'Vakansiyanın namizədlərini təcrübə və bacarıqlara görə qruplaşdırır. args: {"vacancy_id": "..."}',
    run: (ctx, a) => {
      const apps = listApplications(ctx.companyId, { vacancyId: a.vacancy_id });
      const buckets = { '0-1 il': [], '1-3 il': [], '3-5 il': [], '5+ il': [], 'naməlum': [] };
      const skills = new Map();
      for (const x of apps) {
        const c = one('SELECT total_experience_years AS y, profile FROM candidates WHERE id = ?', x.candidate_id);
        const y = c?.y;
        const b = y == null ? 'naməlum' : y < 1 ? '0-1 il' : y < 3 ? '1-3 il' : y < 5 ? '3-5 il' : '5+ il';
        buckets[b].push({ full_name: x.full_name, score: x.score, stage: x.stage });
        for (const s of json(c?.profile, {}).skills || []) skills.set(s, (skills.get(s) || 0) + 1);
      }
      return { by_experience: buckets, top_skills: [...skills.entries()].sort((p, q) => q[1] - p[1]).slice(0, 15) };
    },
  },
  propose_action: {
    desc: `Məlumatı dəyişən əməliyyatı TƏKLİF edir (istifadəçi təsdiqləyənə qədər icra olunmur). args: {"type": "change_stage|create_interview|send_email|create_task", ...}.
  change_stage: {"application_id","stage": ${STAGES.join('|')}}
  create_interview: {"candidate_id","vacancy_id","question_set_id" (istəyə bağlı; yoxdursa suallar avtomatik yaradılır)}
  send_email: {"candidate_id","vacancy_id","kind": "interview_invite|rejection|next_stage|offer_followup|info_request","notes"}
  create_task: {"title","due_date": "YYYY-MM-DD"}`,
    run: (ctx, a) => proposeAction(ctx, a),
  },
};

function proposeAction(ctx, a) {
  const type = a.type;
  let summary;
  if (type === 'change_stage') {
    const app = one('SELECT a.id, c.full_name, v.title, a.stage FROM applications a JOIN candidates c ON c.id = a.candidate_id JOIN vacancies v ON v.id = a.vacancy_id WHERE a.id = ? AND a.company_id = ?', a.application_id, ctx.companyId);
    if (!app) return { error: 'Müraciət tapılmadı' };
    if (!STAGES.includes(a.stage)) return { error: 'Yanlış mərhələ' };
    summary = `${app.full_name} — "${app.title}": mərhələ ${app.stage} → ${a.stage}`;
  } else if (type === 'create_interview') {
    const c = one('SELECT full_name FROM candidates WHERE id = ? AND company_id = ?', a.candidate_id, ctx.companyId);
    if (!c) return { error: 'Namizəd tapılmadı' };
    summary = `${c.full_name} üçün AI yazılı müsahibə linki yaratmaq`;
  } else if (type === 'send_email') {
    const c = one('SELECT full_name, email FROM candidates WHERE id = ? AND company_id = ?', a.candidate_id, ctx.companyId);
    if (!c) return { error: 'Namizəd tapılmadı' };
    summary = `${c.full_name} (${c.email || 'e-poçt yoxdur'}) ünvanına "${a.kind}" məktubu göndərmək`;
  } else if (type === 'create_task') {
    if (!a.title) return { error: 'Tapşırıq adı yoxdur' };
    summary = `Tapşırıq: ${a.title}${a.due_date ? ` (son tarix ${a.due_date})` : ''}`;
  } else {
    return { error: 'Naməlum əməliyyat növü' };
  }
  const pid = id('act');
  run('INSERT INTO pending_actions (id, company_id, user_id, type, payload, summary) VALUES (?,?,?,?,?,?)', pid, ctx.companyId, ctx.userId, type, JSON.stringify(a), summary);
  ctx.proposed.push({ id: pid, type, summary });
  return { pending_action_id: pid, summary, status: 'İstifadəçi təsdiqi gözlənilir' };
}

// Təsdiqdən sonra icra
export async function decideAction({ companyId, user, actionId, approve }) {
  const act = one("SELECT * FROM pending_actions WHERE id = ? AND company_id = ? AND status = 'pending'", actionId, companyId);
  if (!act) throw new AIError('Gözləyən əməliyyat tapılmadı', { status: 404 });
  if (!approve) {
    run("UPDATE pending_actions SET status = 'rejected', decided_by = ?, decided_at = datetime('now') WHERE id = ?", user.id, actionId);
    return { status: 'rejected' };
  }
  const a = json(act.payload, {});
  let result;
  try {
    if (act.type === 'change_stage') result = changeStage(companyId, user.id, a.application_id, a.stage);
    else if (act.type === 'create_task') result = createTask(companyId, user.id, a);
    else if (act.type === 'create_interview') {
      let qsId = a.question_set_id;
      if (!qsId) qsId = (await generateQuestions({ companyId, userId: user.id, vacancyId: a.vacancy_id, count: 8 })).id;
      const r = createInterview({ companyId, userId: user.id, candidateId: a.candidate_id, vacancyId: a.vacancy_id, questionSetId: qsId });
      result = { interview_id: r.interview.id, link: r.link };
    } else if (act.type === 'send_email') {
      const c = one('SELECT email FROM candidates WHERE id = ? AND company_id = ?', a.candidate_id, companyId);
      const draft = await draftEmail({ companyId, userId: user.id, kind: a.kind, candidateId: a.candidate_id, vacancyId: a.vacancy_id, notes: a.notes, link: a.link });
      result = { ...draft, ...(await sendEmail({ to: c?.email, subject: draft.subject, body: draft.body, companyId, candidateId: a.candidate_id, related: `assistant:${a.kind}`, userId: user.id })) };
    }
    run("UPDATE pending_actions SET status = 'approved', result = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?", JSON.stringify(result ?? {}), user.id, actionId);
    return { status: 'approved', result };
  } catch (e) {
    run("UPDATE pending_actions SET status = 'failed', result = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?", JSON.stringify({ error: e.message }), user.id, actionId);
    throw e;
  }
}

const STEP_SCHEMA = S.obj({
  action: S.enum(['answer', 'call_tool']),
  tool: S.enum(['none', ...Object.keys(TOOLS)]),
  args_json: S.str('Alət arqumentləri JSON mətni kimi, məs. {"days":7}. Alət yoxdursa "{}"'),
  answer: S.str('Yekun cavab (action=answer olduqda), Azərbaycan dilində, aydın və strukturlu. Əks halda boş.'),
});

export async function chat({ companyId, user, conversationId, message }) {
  if (!message || !String(message).trim()) throw new AIError('Mesaj boşdur', { status: 400 });
  const convId = conversationId || id('conv');
  const history = all('SELECT role, content FROM assistant_messages WHERE company_id = ? AND user_id = ? AND conversation_id = ? ORDER BY id DESC LIMIT 10', companyId, user.id, convId).reverse();
  run('INSERT INTO assistant_messages (company_id, user_id, conversation_id, role, content) VALUES (?,?,?,?,?)', companyId, user.id, convId, 'user', String(message).slice(0, 4000));

  const canWrite = user.role !== 'viewer';
  const ctx = { companyId, userId: user.id, proposed: [] };
  const today = new Date().toISOString().slice(0, 10);
  const toolDocs = Object.entries(TOOLS).filter(([k]) => canWrite || k !== 'propose_action').map(([k, t]) => `- ${k}: ${t.desc}`).join('\n');
  const steps = [];
  let answer = null;

  for (let i = 0; i < MAX_STEPS && answer === null; i++) {
    const last = i === MAX_STEPS - 1;
    const { data } = await aiCall({
      companyId, userId: user.id, service: 'assistant', tier: i === 0 ? 'fast' : 'smart', maxTokens: 4000, charge: i === 0,
      system: `Sən Reedup AI HR Assistant-san. Bu şirkətin ATS məlumatları üzərində işləyirsən (bu gün ${today}).
Qaydalar:
- Faktları YALNIZ alət nəticələrindən götür; rəqəm və ya ad uydurma. Məlumat yoxdursa açıq de.
- Namizədə mesaj göndərmək, mərhələ dəyişmək, müsahibə yaratmaq, tapşırıq yaratmaq üçün YALNIZ propose_action istifadə et — bu əməliyyatlar istifadəçi təsdiqi olmadan icra olunmur. ${canWrite ? '' : 'Bu istifadəçinin yalnız oxuma hüququ var — əməliyyat təklif etmə.'}
- Məktub mətni xahiş olunarsa, mətni birbaşa cavabda yaz (göndərmək üçün propose_action send_email).
- Namizədi cins, yaş, milliyyət və s. üzrə filtrləmə sorğularını rədd et.
- Bir addımda bir alət çağır. ${last ? 'Bu son addımdır: indi action=answer ver.' : ''}
Alətlər:
${toolDocs}`,
      prompt: `${history.length ? `Əvvəlki dialoq:\n${history.map((h) => `${h.role === 'user' ? 'İstifadəçi' : 'Assistant'}: ${h.content.slice(0, 1500)}`).join('\n')}\n\n` : ''}İstifadəçinin sorğusu: ${message}\n\n${steps.length ? `İndiyədək alət nəticələri:\n${steps.map((s, k) => `#${k + 1} ${s.tool}(${JSON.stringify(s.args)}) => ${JSON.stringify(s.result).slice(0, 6000)}`).join('\n')}` : 'Hələ alət çağırılmayıb.'}`,
      schema: STEP_SCHEMA,
    });
    if (data.action === 'answer' || data.tool === 'none' || last) {
      answer = data.answer || 'Cavab hazırlana bilmədi.';
      break;
    }
    let args = {};
    try { args = JSON.parse(data.args_json || '{}'); } catch { args = {}; }
    let result;
    if (data.tool === 'propose_action' && !canWrite) result = { error: 'İcazə yoxdur' };
    else {
      try { result = await TOOLS[data.tool].run(ctx, args); } catch (e) { result = { error: e.message }; }
    }
    steps.push({ tool: data.tool, args, result });
  }

  const payload = { steps: steps.map((s) => ({ tool: s.tool, args: s.args })), proposed_actions: ctx.proposed };
  run('INSERT INTO assistant_messages (company_id, user_id, conversation_id, role, content, data) VALUES (?,?,?,?,?,?)', companyId, user.id, convId, 'assistant', answer, JSON.stringify(payload));
  return { conversation_id: convId, answer, ...payload };
}

export function listPending(companyId) {
  return all("SELECT id, type, summary, status, created_at, result FROM pending_actions WHERE company_id = ? ORDER BY created_at DESC LIMIT 50", companyId).map((x) => ({ ...x, result: json(x.result, null) }));
}

export function conversation(companyId, userId, convId) {
  return all('SELECT role, content, data, created_at FROM assistant_messages WHERE company_id = ? AND user_id = ? AND conversation_id = ? ORDER BY id', companyId, userId, convId).map((m) => ({ ...m, data: json(m.data, null) }));
}

export { interviewLink };
