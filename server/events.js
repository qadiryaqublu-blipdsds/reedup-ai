// Canlı hadisələr: server daxilində şirkət üzrə yayım (SSE ilə açıq panellərə ötürülür).
import { EventEmitter } from 'node:events';

export const bus = new EventEmitter();
bus.setMaxListeners(0);

export function publish(companyId, type, data) {
  if (companyId) bus.emit('evt', { companyId, type, data });
}

// Açıq SSE bağlantıları: paylaşımlı hostinqdə resursu qorumaq üçün limit
const open = new Map();
export const MAX_PER_COMPANY = 20;
export const MAX_TOTAL = 300;
let total = 0;

// GET /api/events — EventSource üçün axın. Bağlantı 10 dəqiqədən sonra bağlanır, brauzer avtomatik yenidən qoşulur.
export function sseHandler(req, res, hello) {
  const cid = req.companyId;
  if (total >= MAX_TOTAL || (open.get(cid) || 0) >= MAX_PER_COMPANY) {
    return res.status(429).json({ error: 'Çox sayda canlı bağlantı', code: 'sse_limit' });
  }
  total++; open.set(cid, (open.get(cid) || 0) + 1);
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  res.write('retry: 5000\n\n');
  send('hello', hello);
  const on = (e) => { if (e.companyId === cid) send(e.type, e.data); };
  bus.on('evt', on);
  // Proksi bağlantını boş saymasın deyə hər 25 saniyədə "ping"
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  const life = setTimeout(() => res.end(), 10 * 60 * 1000);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(ping); clearTimeout(life); bus.off('evt', on);
    total--; open.set(cid, open.get(cid) - 1);
    if (!open.get(cid)) open.delete(cid);
  };
  req.on('close', close);
  res.on('close', close);
}
