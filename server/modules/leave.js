// Məzuniyyət: hər işçinin illik hüququ, qalığı, məzuniyyət qeydləri və işçinin öz sorğuları.
// Qalıq hesablanması (təqvim ili üzrə):
//   başlanğıc il = HR-ın qalığı qeyd etdiyi il (leave_carryover_year); qeyd edilməyibsə yalnız cari il sayılır
//   (sistemə daxil edilməmiş keçmiş illər üçün "uydurma" qalıq yığılmasın)
//   hər il üçün: qalıq = əvvəlki ilin qalığı + bu ilin hüququ − bu il istifadə olunan (təsdiqlənmiş əmək məzuniyyəti)
//   işə başladığı il hüquq aylara görə hesablanır (məs. iyulda başlayıbsa 6/12).
// İşçi qalığını şəxsi linklə (/m/:token) görür və sorğu göndərir; sorğu HR təsdiqindən sonra qalıqdan çıxılır.
import { one, all, run, id, notify, tx } from '../db.js';
import { sha256 } from '../auth.js';
import { newToken, publicLink, fail, must, clampStr } from './common.js';

export const TYPES = { annual: 'Əmək məzuniyyəti', sick: 'Xəstəlik', unpaid: 'Ödənişsiz məzuniyyət', other: 'Digər' };
const EMPLOYEE_TYPES = ['annual', 'unpaid', 'other']; // işçi xəstəlik vərəqəsini HR vasitəsilə təqdim edir

export const bakuToday = () => new Date(Date.now() + 4 * 3600 * 1000).toISOString().slice(0, 10);
const yearOf = (d) => Number(String(d).slice(0, 4));
export function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const t = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
}
export const calendarDays = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;
const round1 = (n) => Math.round(n * 10) / 10;
const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

function companyDefault(companyId) {
  return one('SELECT leave_days_default FROM companies WHERE id = ?', companyId)?.leave_days_default ?? 21;
}

// İl üzrə hüquq: işə başladığı il aylara görə, sonrakı illər tam
function entitledIn(emp, perYear, year) {
  const start = emp.start_date && isDate(String(emp.start_date).slice(0, 10)) ? String(emp.start_date).slice(0, 10) : null;
  if (start && yearOf(start) > year) return 0;
  if (start && yearOf(start) === year) return Math.round((perYear * (12 - Number(start.slice(5, 7)) + 1)) / 12);
  return perYear;
}

// Bir işçinin balansı. sums: [{ y, type, status, d }] — illər üzrə cəmlər
function computeBalance(emp, defaultDays, sums, year) {
  const perYear = emp.leave_days_per_year ?? defaultDays;
  const baseYear = Math.min(year, emp.leave_carryover_year || year);
  const usedIn = (y, status = 'approved', type = 'annual') => round1(sums.filter((s) => Number(s.y) === y && s.status === status && s.type === type).reduce((a, s) => a + s.d, 0));
  let carry = emp.leave_carryover_year ? Number(emp.leave_carryover) || 0 : 0;
  for (let y = Math.max(baseYear, year - 50); y < year; y++) carry = round1(carry + entitledIn(emp, perYear, y) - usedIn(y));
  const entitled = entitledIn(emp, perYear, year);
  const used = usedIn(year);
  const pending = round1(sums.filter((s) => s.status === 'pending' && s.type === 'annual').reduce((a, s) => a + s.d, 0));
  const remaining = round1(carry + entitled - used);
  return {
    year, per_year: perYear, per_year_custom: emp.leave_days_per_year != null, carryover: carry, entitled, used, pending, remaining,
    available: round1(remaining - pending),
    other: { sick: usedIn(year, 'approved', 'sick'), unpaid: usedIn(year, 'approved', 'unpaid'), other: usedIn(year, 'approved', 'other') },
  };
}

const sumsFor = (employeeId) => all(
  `SELECT substr(start_date, 1, 4) AS y, type, status, SUM(days) AS d FROM leave_records
   WHERE employee_id = ? AND status IN ('approved','pending') GROUP BY y, type, status`, employeeId,
);

export function balanceFor(companyId, employeeId, year = yearOf(bakuToday())) {
  const emp = must(one('SELECT * FROM employees WHERE id = ? AND company_id = ?', employeeId, companyId), 'İşçi tapılmadı');
  return computeBalance(emp, companyDefault(companyId), sumsFor(emp.id), year);
}

function currentLeave(employeeId, today = bakuToday()) {
  return {
    on_leave: one("SELECT type, start_date, end_date FROM leave_records WHERE employee_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ? ORDER BY start_date LIMIT 1", employeeId, today, today) || null,
    next: one("SELECT type, start_date, end_date, days FROM leave_records WHERE employee_id = ? AND status = 'approved' AND start_date > ? ORDER BY start_date LIMIT 1", employeeId, today) || null,
  };
}

const RECORD_COLS = `r.id, r.employee_id, r.type, r.start_date, r.end_date, r.days, r.status, r.source, r.note, r.decision_note,
  r.decided_at, r.created_at, e.full_name, e.position, e.department`;

// ---------- HR paneli ----------
export function overview(companyId) {
  const def = companyDefault(companyId);
  const emps = all("SELECT * FROM employees WHERE company_id = ? AND status = 'active' ORDER BY full_name", companyId);
  const year = yearOf(bakuToday());
  const employees = emps.map((e) => ({
    id: e.id, full_name: e.full_name, position: e.position, department: e.department, start_date: e.start_date,
    carryover_input: e.leave_carryover, carryover_year: e.leave_carryover_year,
    balance: computeBalance(e, def, sumsFor(e.id), year), ...currentLeave(e.id),
    link_active: !!one("SELECT 1 FROM employee_links WHERE employee_id = ? AND status = 'active'", e.id),
  }));
  const pending = all(`SELECT ${RECORD_COLS} FROM leave_records r JOIN employees e ON e.id = r.employee_id
    WHERE r.company_id = ? AND r.status = 'pending' ORDER BY r.start_date`, companyId)
    .map((r) => ({ ...r, balance: employees.find((e) => e.id === r.employee_id)?.balance || null }));
  const records = all(`SELECT ${RECORD_COLS} FROM leave_records r JOIN employees e ON e.id = r.employee_id
    WHERE r.company_id = ? AND r.status != 'pending' ORDER BY r.start_date DESC LIMIT 200`, companyId);
  return {
    year, default_days: def, types: TYPES, employees, pending, records,
    totals: {
      employees: employees.length,
      on_leave: employees.filter((e) => e.on_leave).length,
      remaining: round1(employees.reduce((a, e) => a + e.balance.remaining, 0)),
      used: round1(employees.reduce((a, e) => a + e.balance.used, 0)),
      pending: pending.length,
    },
  };
}

export function employeeLeave(companyId, employeeId) {
  const emp = must(one('SELECT id, full_name FROM employees WHERE id = ? AND company_id = ?', employeeId, companyId), 'İşçi tapılmadı');
  return {
    employee: emp, balance: balanceFor(companyId, employeeId), ...currentLeave(employeeId), types: TYPES,
    records: all(`SELECT ${RECORD_COLS} FROM leave_records r JOIN employees e ON e.id = r.employee_id WHERE r.employee_id = ? ORDER BY r.start_date DESC`, employeeId),
  };
}

export function setDefault(companyId, days) {
  const d = num(days);
  if (d == null || !(d >= 0 && d <= 365)) throw fail('İllik gün sayı 0–365 arasında olmalıdır');
  run('UPDATE companies SET leave_days_default = ? WHERE id = ?', d, companyId);
  return { default_days: d };
}

// HR: işçinin illik hüququ (boşdursa şirkət üzrə standart) və müəyyən ilin əvvəlinə qalığı
export function setEmployeeSettings(companyId, employeeId, { days_per_year, carryover, carryover_year }) {
  must(one('SELECT id FROM employees WHERE id = ? AND company_id = ?', employeeId, companyId), 'İşçi tapılmadı');
  const perYear = num(days_per_year);
  if (perYear != null && !(perYear >= 0 && perYear <= 365)) throw fail('İllik gün sayı 0–365 arasında olmalıdır');
  const carry = num(carryover);
  if (carry != null && !(carry >= -365 && carry <= 1000)) throw fail('Qalıq düzgün deyil');
  const cy = carry == null ? null : (num(carryover_year) || yearOf(bakuToday()));
  if (cy != null && !(cy >= 1990 && cy <= yearOf(bakuToday()))) throw fail('Qalığın ili düzgün deyil');
  run('UPDATE employees SET leave_days_per_year = ?, leave_carryover = ?, leave_carryover_year = ? WHERE id = ?', perYear, carry ?? 0, cy, employeeId);
  return balanceFor(companyId, employeeId);
}

function validateRange({ type, start_date, end_date, days }, allowedTypes = Object.keys(TYPES)) {
  if (!allowedTypes.includes(type)) throw fail('Məzuniyyət növü düzgün deyil');
  if (!isDate(start_date) || !isDate(end_date)) throw fail('Başlama və bitmə tarixini göstərin');
  if (end_date < start_date) throw fail('Bitmə tarixi başlama tarixindən əvvəl ola bilməz');
  const span = calendarDays(start_date, end_date);
  if (span > 366) throw fail('Məzuniyyət bir ildən uzun ola bilməz');
  const d = num(days) ?? span;
  if (!(d > 0 && d <= span)) throw fail(`Gün sayı 1 ilə ${span} arasında olmalıdır`);
  return round1(d);
}

function assertNoOverlap(employeeId, start, end, exceptId = null) {
  const clash = one(`SELECT start_date, end_date FROM leave_records WHERE employee_id = ? AND status IN ('pending','approved')
    AND start_date <= ? AND end_date >= ? AND id IS NOT ? LIMIT 1`, employeeId, end, start, exceptId);
  if (clash) throw fail(`Bu tarixlər mövcud məzuniyyətlə üst-üstə düşür (${clash.start_date} – ${clash.end_date})`, 409);
}

// HR məzuniyyəti birbaşa qeyd edir (təsdiqlənmiş)
export function addRecord(companyId, userId, body = {}) {
  const emp = must(one('SELECT id FROM employees WHERE id = ? AND company_id = ?', body.employee_id, companyId), 'İşçi tapılmadı');
  const days = validateRange(body);
  assertNoOverlap(emp.id, body.start_date, body.end_date);
  const rid = id('lv');
  run(`INSERT INTO leave_records (id, company_id, employee_id, type, start_date, end_date, days, status, source, note, created_by, decided_by, decided_at)
       VALUES (?,?,?,?,?,?,?, 'approved', 'hr', ?, ?, ?, datetime('now'))`,
    rid, companyId, emp.id, body.type, body.start_date, body.end_date, days, clampStr(body.note, 500) || null, userId, userId);
  return one('SELECT * FROM leave_records WHERE id = ?', rid);
}

export function decide(companyId, userId, recordId, status, note) {
  if (!['approved', 'rejected', 'cancelled'].includes(status)) throw fail('Status: approved | rejected | cancelled');
  const r = must(one('SELECT * FROM leave_records WHERE id = ? AND company_id = ?', recordId, companyId), 'Qeyd tapılmadı');
  if (status === 'cancelled' ? !['pending', 'approved'].includes(r.status) : r.status !== 'pending') throw fail('Bu qeydin statusu artıq dəyişib', 409);
  if (status === 'approved') assertNoOverlap(r.employee_id, r.start_date, r.end_date, r.id);
  run("UPDATE leave_records SET status = ?, decided_by = ?, decided_at = datetime('now'), decision_note = ? WHERE id = ?",
    status, userId, clampStr(note, 500) || null, r.id);
  return one('SELECT * FROM leave_records WHERE id = ?', r.id);
}

export function deleteRecord(companyId, recordId) {
  must(one('SELECT id FROM leave_records WHERE id = ? AND company_id = ?', recordId, companyId), 'Qeyd tapılmadı');
  run('DELETE FROM leave_records WHERE id = ?', recordId);
  return { deleted: true };
}

// İşçinin şəxsi linki: yenisi yaradılanda köhnəsi ləğv olunur
export function createLink(companyId, userId, employeeId) {
  const emp = must(one('SELECT id, status FROM employees WHERE id = ? AND company_id = ?', employeeId, companyId), 'İşçi tapılmadı');
  if (emp.status !== 'active') throw fail('Ayrılmış işçi üçün link yaradılmır', 409);
  const token = newToken();
  tx(() => {
    run("UPDATE employee_links SET status = 'revoked' WHERE employee_id = ? AND status = 'active'", emp.id);
    run('INSERT INTO employee_links (id, company_id, employee_id, token_hash, created_by) VALUES (?,?,?,?,?)', id('el'), companyId, emp.id, sha256(token), userId);
  });
  return { link: publicLink('m', token) };
}

export function revokeLinks(companyId, employeeId) {
  must(one('SELECT id FROM employees WHERE id = ? AND company_id = ?', employeeId, companyId), 'İşçi tapılmadı');
  run("UPDATE employee_links SET status = 'revoked' WHERE employee_id = ? AND status = 'active'", employeeId);
  return { ok: true };
}

// ---------- İşçi tərəfi (/m/:token) ----------
function byToken(token) {
  const l = one(`SELECT l.*, e.status AS employee_status FROM employee_links l JOIN employees e ON e.id = l.employee_id
    WHERE l.token_hash = ?`, sha256(String(token)));
  if (!l) throw fail('Link etibarsızdır', 404);
  if (l.status !== 'active') throw fail('Bu link deaktiv edilib. Yeni link üçün HR ilə əlaqə saxlayın.', 410);
  if (l.employee_status !== 'active') throw fail('Bu link artıq aktiv deyil', 410);
  return l;
}

// İşçiyə göstərilən hissə (namizəd portalında da istifadə olunur)
export function selfView(companyId, employeeId) {
  const e = one('SELECT full_name, position, department, start_date FROM employees WHERE id = ?', employeeId);
  const year = yearOf(bakuToday());
  return {
    employee: { first_name: (e.full_name || '').split(' ')[0] || null, full_name: e.full_name, position: e.position, department: e.department, start_date: e.start_date },
    balance: balanceFor(companyId, employeeId, year), ...currentLeave(employeeId), types: TYPES, request_types: EMPLOYEE_TYPES, today: bakuToday(),
    records: all(`SELECT id, type, start_date, end_date, days, status, source, note, decision_note, created_at FROM leave_records
      WHERE employee_id = ? AND (substr(start_date, 1, 4) >= ? OR status = 'pending') ORDER BY start_date DESC`, employeeId, String(year - 1)),
  };
}

export function publicLeave(token) {
  const l = byToken(token);
  run("UPDATE employee_links SET last_seen_at = datetime('now') WHERE id = ?", l.id);
  return { kind: 'leave', company: one('SELECT name FROM companies WHERE id = ?', l.company_id)?.name, ...selfView(l.company_id, l.employee_id) };
}

export function requestLeave(token, body = {}) {
  const l = byToken(token);
  const days = validateRange(body, EMPLOYEE_TYPES);
  if (body.start_date < bakuToday()) throw fail('Keçmiş tarix üçün sorğu göndərilə bilməz');
  assertNoOverlap(l.employee_id, body.start_date, body.end_date);
  if (body.type === 'annual') {
    const bal = balanceFor(l.company_id, l.employee_id, yearOf(body.start_date));
    if (days > bal.available) throw fail(`Qalıq kifayət etmir: istifadə edə biləcəyiniz ${bal.available} gün var`, 409);
  }
  const rid = id('lv');
  run(`INSERT INTO leave_records (id, company_id, employee_id, type, start_date, end_date, days, status, source, note)
       VALUES (?,?,?,?,?,?,?, 'pending', 'employee', ?)`,
    rid, l.company_id, l.employee_id, body.type, body.start_date, body.end_date, days, clampStr(body.note, 500) || null);
  const name = one('SELECT full_name FROM employees WHERE id = ?', l.employee_id)?.full_name || 'İşçi';
  notify(l.company_id, { kind: 'leave_request', title: `Məzuniyyət sorğusu: ${name}`, body: `${TYPES[body.type]} · ${body.start_date} – ${body.end_date} · ${days} gün`, link: '#/leave', dedupeKey: `leave:${rid}` });
  return publicLeave(token);
}

export function cancelOwnRequest(token, recordId) {
  const l = byToken(token);
  const r = must(one('SELECT id, status FROM leave_records WHERE id = ? AND employee_id = ?', recordId, l.employee_id), 'Sorğu tapılmadı');
  if (r.status !== 'pending') throw fail('Yalnız gözləyən sorğu geri götürülə bilər', 409);
  run("UPDATE leave_records SET status = 'cancelled', decided_at = datetime('now'), decision_note = 'İşçi geri götürüb' WHERE id = ?", r.id);
  return publicLeave(token);
}
