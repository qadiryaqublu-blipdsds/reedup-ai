// robots.txt oxuyucu (RFC 9309): bizim bota (ReedupBot) aid qrup, yoxdursa "*" qrupu.
// Ən uzun uyğun qayda qalib gəlir, bərabərlikdə Allow. "*" və "$" dəstəklənir.
// Əlavə: Crawl-delay və Cloudflare "Content-Signal" (ai-train=no → elan AI-a verilmir).

export function parseRobots(text = '') {
  const groups = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [], crawlDelay: null, contentSignal: null }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === 'allow' || key === 'disallow') {
      if (key === 'disallow' && val === '') continue; // boş Disallow = hər şey icazəlidir
      cur.rules.push({ allow: key === 'allow', path: val });
    } else if (key === 'crawl-delay') {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 0) cur.crawlDelay = n;
    } else if (key === 'content-signal') {
      cur.contentSignal = Object.fromEntries(val.split(',').map((p) => p.split('=').map((s) => s.trim().toLowerCase())).filter((p) => p.length === 2));
    }
  }
  return groups;
}

// Bizim bota aid qrup(lar): adı tokeni ehtiva edən qrup varsa yalnız o, yoxdursa "*".
export function selectGroup(groups, token = 'reedupbot') {
  const named = groups.filter((g) => g.agents.some((a) => a && a !== '*' && token.includes(a.replace(/\/.*$/, ''))));
  const chosen = named.length ? named : groups.filter((g) => g.agents.includes('*'));
  return {
    rules: chosen.flatMap((g) => g.rules),
    crawlDelay: chosen.map((g) => g.crawlDelay).filter((x) => x !== null).reduce((a, b) => Math.max(a, b), 0),
    contentSignal: chosen.map((g) => g.contentSignal).find(Boolean) || null,
  };
}

function patternToRegex(p) {
  const anchored = p.endsWith('$');
  const body = (anchored ? p.slice(0, -1) : p).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp('^' + body + (anchored ? '$' : ''));
}

export function isAllowed(group, pathAndQuery) {
  let best = null;
  for (const r of group.rules) {
    if (!r.path) continue;
    if (!patternToRegex(r.path).test(pathAndQuery)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

export class Robots {
  constructor(text, { token = 'reedupbot', mode = 'normal' } = {}) {
    this.mode = mode; // normal | allow_all (404) | deny_all (401/403/5xx)
    this.group = selectGroup(parseRobots(text), token);
  }
  allows(url) {
    if (this.mode === 'allow_all') return true;
    if (this.mode === 'deny_all') return false;
    const u = new URL(url);
    return isAllowed(this.group, u.pathname + u.search);
  }
  get crawlDelayMs() { return Math.round((this.group.crawlDelay || 0) * 1000); }
  // Sayt AI istifadəsinə açıq "yox" deyibsə false
  get aiAllowed() {
    const s = this.group.contentSignal;
    return !(s && (s['ai-train'] === 'no' || s['ai-input'] === 'no'));
  }
}
