// Namizəd üçün AI müsahibə səhifəsi (giriş tələb etmir, token ilə): yazılı, səsli və video rejimlər.
// Səsli/video rejimdə cavab mikrofon/kamera ilə yazılır; video AI-yə göndərilmir — yalnız səs mətnə çevrilir.
import { mountLiveRoom } from './live-room.js';

const token = location.pathname.split('/').filter(Boolean).pop();
const API = new URL(`../api/public/interviews/${encodeURIComponent(token)}`, location.href).pathname;
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');
const MODE_LABEL = { text: 'yazılı', voice: 'səsli', video: 'video' };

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
const fail = (msg) => { view.innerHTML = `<div class="empty"><b>Müsahibə açıla bilmədi</b>${esc(msg)}</div>`; };

function whatsappStart(d) {
  const company = d.company ? `<p>${esc(d.company)}${d.vacancy ? ` · ${esc(d.vacancy)}` : ''}</p>` : '';
  view.innerHTML = `
  <section class="page-hero"><div><span class="kicker"><i></i>WhatsApp AI müsahibə</span>
    <div class="title"><span class="hero-icon">💬</span><div><h1>${d.candidate_first_name ? `Salam, ${esc(d.candidate_first_name)}!` : 'Xoş gəlmisiniz!'}</h1>${company}</div></div></div></section>
  <div class="card"><h2>WhatsApp-da davam edin</h2>
    <p>Müsahibəni başlatmaq üçün WhatsApp söhbətini özünüz açın və hazır mesajı göndərin. Davam etməzdən əvvəl emal razılığınız soruşulacaq.</p>
    <p class="muted small" style="margin-top:10px">Yalnız cavabların məzmunu AI ilə təhlil olunur. Görünüş, səs tonu, emosiya və aksent qiymətləndirilmir. İstənilən vaxt STOP yazaraq müsahibəni dayandıra bilərsiniz.</p>
    ${d.whatsapp_link ? `<a class="btn pri block" href="${esc(d.whatsapp_link)}" target="_blank" rel="noopener" style="margin-top:18px">WhatsApp-da müsahibəyə keç →</a>` : '<div class="notice" style="margin-top:16px">WhatsApp inteqrasiyası hələ konfiqurasiya edilməyib.</div>'}
  </div>`;
}

function intro(d) {
  const media = d.mode !== 'text';
  view.innerHTML = `
  <section class="page-hero"><div><span class="kicker"><i></i>AI ${MODE_LABEL[d.mode] || ''} müsahibə</span>
    <div class="title"><span class="hero-icon">${d.mode === 'video' ? '🎥' : d.mode === 'voice' ? '🎙️' : '💬'}</span><div><h1>${d.candidate_first_name ? `Salam, ${esc(d.candidate_first_name)}!` : 'Xoş gəlmisiniz!'}</h1>
    <p>${esc(d.company || '')}${d.vacancy ? ` · ${esc(d.vacancy)}` : ''}</p></div></div></div></section>
  <div class="card">
    <h2><span class="ic">ⓘ</span>Necə işləyir</h2>
    <ul class="clean">
      ${media
        ? `<li>${d.question_count} suala ${d.mode === 'video' ? 'kamera və mikrofonla' : 'mikrofonla'} şifahi cavab verəcəksiniz. Suallar bir-bir göstərilir.</li>
           <li>Hər cavab üçün maksimum ${Math.round((d.answer_limit_sec || 180) / 60 * 10) / 10} dəqiqə. Cavabı yadda saxlamadan əvvəl yenidən yaza bilərsiniz.</li>
           ${d.max_followups ? `<li>Cavabınıza əsasən ${d.max_followups} dəqiqləşdirici sual əlavə oluna bilər.</li>` : ''}
           <li>Səsiniz mətnə çevrilir və yalnız <b>cavabın məzmunu</b> təhlil olunur. Aksent, səs tonu, emosiya və görünüş qiymətləndirilmir.</li>
           ${d.mode === 'video' ? '<li>Video süni intellektə göndərilmir — yalnız işəgötürənin HR əməkdaşı baxa bilər və məhdud müddətdən sonra avtomatik silinir.</li>' : ''}
           <li>Sakit yerdə, stabil internetlə cavab verməyiniz tövsiyə olunur.</li>`
        : `<li>${d.question_count} suala yazılı cavab verəcəksiniz. Cavablar avtomatik yadda saxlanılır — səhifəni bağlasanız, sonra davam edə bilərsiniz.</li>`}
      ${d.time_limit_min ? `<li>Tövsiyə olunan vaxt: ${d.time_limit_min} dəqiqə.</li>` : ''}
      <li>Link ${new Date(d.expires_at).toLocaleDateString('az-AZ')} tarixinədək etibarlıdır.</li>
      <li>Cavablarınız süni intellekt vasitəsilə yalnız məzmun üzrə təhlil olunur və işəgötürənin HR əməkdaşına hesabat kimi təqdim edilir. Yekun qərarı insan verir.</li>
      <li>Qiymətləndirmə cins, yaş, milliyyət və digər şəxsi xüsusiyyətlərə əsaslanmır.</li>
    </ul>
    <label class="check"><input type="checkbox" id="consent"> Cavablarımın${media ? ` (${d.mode === 'video' ? 'səs və video yazısı' : 'səs yazısı'})` : ''} işə qəbul məqsədilə emalına və AI ilə təhlil olunmasına razıyam.</label>
    <button class="btn pri block" id="start" style="margin-top:18px" disabled>Müsahibəyə başla →</button>
  </div>`;
  $('#consent').addEventListener('change', (e) => { $('#start').disabled = !e.target.checked; });
  $('#start').addEventListener('click', async () => {
    if (media && !(navigator.mediaDevices?.getUserMedia && window.MediaRecorder)) return toast('Brauzeriniz səs yazmanı dəstəkləmir. Chrome, Edge və ya Safari-nin son versiyasından istifadə edin.', true);
    try { render(await call('/consent', 'POST', { accept: true })); } catch (e) { toast(e.message, true); }
  });
}

function render(d) {
  if (d.status === 'completed') return done();
  if (d.mode === 'whatsapp') return whatsappStart(d);
  if (d.mode === 'live') return liveLobby(d);
  if (!d.consent_given) return intro(d);
  if (d.mode === 'voice' || d.mode === 'video') return mediaInterview(d);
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

function liveLobby(d) {
  const statusLabels = { scheduled: 'Təyin edildi', confirmed: 'Təsdiqləndi', in_progress: 'Davam edir', completed: 'Tamamlandı', missed: 'Buraxıldı', cancelled: 'Ləğv edildi' };
  view.innerHTML = `
    <section class="page-hero"><div><span class="kicker"><i></i>Canlı video müsahibə</span>
      <div class="title"><span class="hero-icon">🎥</span><div><h1>${d.candidate_first_name ? `Salam, ${esc(d.candidate_first_name)}!` : 'Canlı müsahibə'}</h1>
      <p>${esc(d.company || '')}${d.vacancy ? ` · ${esc(d.vacancy)}` : ''}</p></div></div></div></section>
    <div class="card">
      <h2>Görüş məlumatı</h2>
      <div class="list-item"><span>Vaxt</span><b>${new Date(d.scheduled_at).toLocaleString('az-AZ', { dateStyle: 'medium', timeStyle: 'short' })}</b></div>
      <div class="list-item" style="margin-top:8px"><span>Müddət</span><b>${d.meeting_duration_min} dəqiqə</b></div>
      <div class="list-item" style="margin-top:8px"><span>Status</span><span class="badge ${d.meeting_status === 'completed' ? 'g' : 'b'}">${esc(statusLabels[d.meeting_status] || d.meeting_status)}</span></div>
      <p class="muted small" style="margin-top:12px">Canlı səs və video LiveKit Cloud vasitəsilə ötürülür. Görüş qeydə alınmır. Kamera və mikrofon yalnız qoşulmaq istədiyiniz zaman aktivləşir.</p>
      ${!d.consent_given ? `<label class="check" style="margin-top:16px"><input type="checkbox" id="live-consent"> Canlı görüşdə səs və videomun LiveKit Cloud üzərindən ötürülməsinə razıyam.</label><button class="btn pri block" id="live-consent-start" style="margin-top:12px" disabled>Davam et</button>` : ''}
      ${d.consent_given && d.meeting_status === 'scheduled' ? '<button class="btn pri block" id="live-confirm" style="margin-top:16px">İştirakı təsdiqlə</button>' : ''}
      ${d.consent_given && d.meeting_status === 'confirmed' ? '<button class="btn pri block" id="live-join" style="margin-top:16px">Görüşə qoşul</button>' : ''}
      ${d.consent_given && d.meeting_status === 'in_progress' ? '<button class="btn pri block" id="live-join" style="margin-top:16px">Görüşə yenidən qoşul</button>' : ''}
      ${['completed', 'missed', 'cancelled'].includes(d.meeting_status) ? '<div class="notice" style="margin-top:14px">Bu görüş üçün qoşulma bağlıdır. İşəgötürənlə əlaqə saxlayın.</div>' : ''}
      <div id="live-lobby-error" class="muted small" role="status" style="margin-top:10px"></div>
      <div id="live-room-mount" style="margin-top:16px"></div>
    </div>`;
  $('#live-consent')?.addEventListener('change', (e) => { $('#live-consent-start').disabled = !e.target.checked; });
  $('#live-consent-start')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { liveLobby(await call('/consent', 'POST', { accept: true })); }
    catch (err) { $('#live-lobby-error').textContent = err.message; e.currentTarget.disabled = false; }
  });
  $('#live-confirm')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { liveLobby(await call('/live-confirm', 'POST', {})); }
    catch (err) { $('#live-lobby-error').textContent = err.message; e.currentTarget.disabled = false; }
  });
  $('#live-join')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      const requestTicket = () => call('/live-token', 'POST', {});
      await mountLiveRoom($('#live-room-mount'), { ticket: await requestTicket(), requestTicket });
    } catch (err) {
      $('#live-lobby-error').textContent = err.message;
      e.currentTarget.disabled = false;
    }
  });
}

// ---------- Səsli / video müsahibə ----------
const pickMime = (kind) => {
  const list = kind === 'video' ? ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
  return list.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
};
const VOICE_LANG = { az: 'az', en: 'en', ru: 'ru' };
function speakable(lang) {
  if (!('speechSynthesis' in window)) return null;
  const voices = speechSynthesis.getVoices();
  return voices.find((v) => v.lang?.toLowerCase().startsWith(VOICE_LANG[lang] || 'az')) || null;
}

let stream = null;
async function getStream(mode) {
  if (stream) return stream;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: mode === 'video' ? { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' } : false });
  return stream;
}
const stopStream = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; };

function mediaInterview(d) {
  const answered = new Set((d.answers || []).map((a) => a.question_id));
  const idx = d.questions.findIndex((q) => !answered.has(q.id));
  if (idx === -1) return finishScreen(d);
  const q = d.questions[idx];
  const limit = d.answer_limit_sec || 180;
  const mainTotal = d.question_count;
  const mainIdx = d.questions.slice(0, idx + 1).filter((x) => !x.followup).length;
  view.innerHTML = `
  <section class="page-hero"><div><span class="kicker"><i></i>${esc(d.vacancy || 'Müsahibə')}</span><div class="title"><span class="hero-icon">${d.mode === 'video' ? '🎥' : '🎙️'}</span><div><h1>${q.followup ? 'Dəqiqləşdirici sual' : `Sual ${mainIdx} / ${mainTotal}`}</h1><p>Cavab üçün maksimum ${limit} saniyə.</p></div></div></div>
    <div class="bar" style="width:180px"><i style="width:${Math.round(answered.size / d.questions.length * 100)}%"></i></div></section>
  <div class="card">
    ${q.followup ? '<span class="badge b">Əvvəlki cavabınıza əsasən</span>' : ''}
    <h2 style="margin-top:8px">${esc(q.question)}</h2>
    <div class="row" id="tts-row"></div>
    ${d.mode === 'video' ? '<video id="preview" autoplay muted playsinline style="width:100%;max-width:520px;border-radius:14px;background:#0b1b16;margin-top:14px;aspect-ratio:4/3"></video>' : ''}
    <div class="rec-box" style="margin-top:16px">
      <div class="row between"><div class="row"><span id="rec-dot" class="badge">● hazır</span><b id="rec-time" class="mono">0:00 / ${Math.floor(limit / 60)}:${String(limit % 60).padStart(2, '0')}</b></div>
        <div class="row"><button class="btn pri" id="rec">● Yazmağa başla</button><button class="btn hidden" id="stop">■ Dayandır</button></div></div>
      <audio id="playback" controls class="hidden" style="width:100%;margin-top:12px"></audio>
      <video id="vplayback" controls playsinline class="hidden" style="width:100%;max-width:520px;border-radius:14px;margin-top:12px"></video>
      <div class="row hidden" id="after" style="margin-top:12px"><button class="btn" id="redo">↺ Yenidən yaz</button><button class="btn pri" id="save">Cavabı göndər →</button></div>
      <p class="muted small" id="hint" style="margin-top:10px">Düyməni basın, cavabınızı söyləyin, sonra "Dayandır" düyməsini basın. Cavabı göndərməzdən əvvəl dinləyə bilərsiniz.</p>
    </div>
  </div>`;

  // Sualı səsləndirmə (brauzerin səs sintezi; dil üçün səs yoxdursa göstərilmir)
  const setupTTS = () => {
    const voice = speakable(d.language);
    $('#tts-row').innerHTML = voice ? '<button class="btn sm" id="tts">🔊 Sualı dinlə</button>' : '';
    $('#tts')?.addEventListener('click', () => { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(q.question); u.voice = voice; u.lang = voice.lang; speechSynthesis.speak(u); });
  };
  setupTTS();
  if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = setupTTS;

  let audioRec = null; let videoRec = null; let audioChunks = []; let videoChunks = []; let started = 0; let timer = null;
  let audioBlob = null; let videoBlob = null; let duration = 0;

  if (d.mode === 'video') getStream('video').then((s) => { $('#preview').srcObject = s; }).catch((e) => toast(`Kamera/mikrofon icazəsi alınmadı: ${e.message}`, true));

  const tick = () => {
    const s = Math.floor((Date.now() - started) / 1000);
    $('#rec-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} / ${Math.floor(limit / 60)}:${String(limit % 60).padStart(2, '0')}`;
    if (s >= limit) stop();
  };
  const stop = () => {
    clearInterval(timer);
    if (audioRec?.state === 'recording') audioRec.stop();
    if (videoRec?.state === 'recording') videoRec.stop();
  };

  $('#rec').addEventListener('click', async () => {
    try {
      const s = await getStream(d.mode);
      if (d.mode === 'video') $('#preview').srcObject = s;
      speechSynthesis?.cancel?.();
      audioChunks = []; videoChunks = []; audioBlob = null; videoBlob = null;
      const am = pickMime('audio');
      audioRec = new MediaRecorder(new MediaStream(s.getAudioTracks()), am ? { mimeType: am, audioBitsPerSecond: 64000 } : undefined);
      audioRec.ondataavailable = (e) => e.data.size && audioChunks.push(e.data);
      const doneP = [new Promise((r) => { audioRec.onstop = r; })];
      if (d.mode === 'video') {
        const vm = pickMime('video');
        videoRec = new MediaRecorder(s, vm ? { mimeType: vm, videoBitsPerSecond: 600000, audioBitsPerSecond: 64000 } : undefined);
        videoRec.ondataavailable = (e) => e.data.size && videoChunks.push(e.data);
        doneP.push(new Promise((r) => { videoRec.onstop = r; }));
        videoRec.start(1000);
      }
      audioRec.start(1000);
      started = Date.now();
      timer = setInterval(tick, 250);
      $('#rec').classList.add('hidden'); $('#stop').classList.remove('hidden'); $('#after').classList.add('hidden');
      $('#playback').classList.add('hidden'); $('#vplayback').classList.add('hidden');
      $('#rec-dot').className = 'badge r'; $('#rec-dot').textContent = '● yazılır';
      Promise.all(doneP).then(() => {
        duration = Math.round((Date.now() - started) / 1000);
        audioBlob = new Blob(audioChunks, { type: (audioRec.mimeType || 'audio/webm').split(';')[0] });
        if (d.mode === 'video') {
          videoBlob = new Blob(videoChunks, { type: (videoRec.mimeType || 'video/webm').split(';')[0] });
          $('#vplayback').src = URL.createObjectURL(videoBlob); $('#vplayback').classList.remove('hidden');
        } else { $('#playback').src = URL.createObjectURL(audioBlob); $('#playback').classList.remove('hidden'); }
        $('#stop').classList.add('hidden'); $('#after').classList.remove('hidden');
        $('#rec-dot').className = 'badge g'; $('#rec-dot').textContent = '✓ yazıldı';
      });
    } catch (e) { toast(`Mikrofon${d.mode === 'video' ? '/kamera' : ''} icazəsi alınmadı: ${e.message}`, true); }
  });
  $('#stop').addEventListener('click', stop);
  $('#redo').addEventListener('click', () => { $('#after').classList.add('hidden'); $('#playback').classList.add('hidden'); $('#vplayback').classList.add('hidden'); $('#rec').classList.remove('hidden'); $('#rec-dot').className = 'badge'; $('#rec-dot').textContent = '● hazır'; });
  $('#save').addEventListener('click', async (e) => {
    if (!audioBlob?.size) return toast('Səs yazısı boşdur — yenidən yazın', true);
    if (duration < 2) return toast('Cavab çox qısadır — yenidən yazın', true);
    const btn = e.currentTarget; btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Göndərilir və mətnə çevrilir…'; $('#redo').disabled = true;
    const fd = new FormData();
    fd.append('question_id', q.id);
    fd.append('duration_sec', String(duration));
    fd.append('audio', audioBlob, `answer.${audioBlob.type.includes('mp4') ? 'm4a' : 'webm'}`);
    if (videoBlob?.size) fd.append('video', videoBlob, `answer.${videoBlob.type.includes('mp4') ? 'mp4' : 'webm'}`);
    try {
      const out = await call('/media', 'POST', undefined, fd);
      if (out.followup) toast('Cavab qəbul edildi. Dəqiqləşdirici sual əlavə olundu.');
      else toast('Cavab qəbul edildi');
      mediaInterview(await call());
    } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = 'Cavabı göndər →'; $('#redo').disabled = false; }
  });
}

function finishScreen(d) {
  stopStream();
  view.innerHTML = `
  <section class="page-hero"><div><span class="kicker"><i></i>${esc(d.vacancy || 'Müsahibə')}</span><div class="title"><span class="hero-icon">✓</span><div><h1>Bütün suallara cavab verdiniz</h1><p>Təqdim etdikdən sonra cavabları dəyişmək mümkün olmayacaq.</p></div></div></div></section>
  <div class="card"><button class="btn pri block" id="submit">Müsahibəni tamamla</button></div>`;
  $('#submit').addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Göndərilir…';
    for (let i = 0; i < 6; i++) {
      try { await call('/submit', 'POST', {}); return done(); } catch (err) {
        if (!/transkript|emal/i.test(err.message) || i === 5) { toast(err.message, true); btn.disabled = false; btn.textContent = 'Müsahibəni tamamla'; return; }
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
  });
}

function done() {
  stopStream();
  view.innerHTML = `<section class="page-hero"><div><span class="kicker"><i></i>Tamamlandı</span><div class="title"><span class="hero-icon">✓</span><div><h1>Təşəkkür edirik!</h1><p>Cavablarınız qəbul edildi. İşəgötürən nəticələr barədə sizinlə əlaqə saxlayacaq.</p></div></div></div></section>`;
}

call().then(render).catch((e) => fail(e.message));
