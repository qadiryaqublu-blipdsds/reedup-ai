let sdkPromise;

function loadSdk() {
  if (window.LivekitClient) return Promise.resolve(window.LivekitClient);
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('livekit-client.js', import.meta.url).href;
      script.onload = () => window.LivekitClient ? resolve(window.LivekitClient) : reject(new Error('LiveKit SDK yüklənmədi'));
      script.onerror = () => reject(new Error('LiveKit SDK yüklənə bilmədi'));
      document.head.append(script);
    });
  }
  return sdkPromise;
}

const escapeHtml = (value) => String(value || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function mountLiveRoom(root, { ticket, requestTicket, onLeave }) {
  const sdk = await loadSdk();
  root.innerHTML = `
    <div class="live-room">
      <div class="row between"><span class="badge b" id="live-status">Qoşulur…</span><span class="mono" id="live-clock">00:00</span></div>
      <div class="live-videos" id="live-videos"></div>
      <div class="row live-controls">
        <button class="btn" type="button" id="live-mic" aria-pressed="true">Mikrofonu söndür</button>
        <button class="btn" type="button" id="live-camera" aria-pressed="true">Kameranı söndür</button>
        <button class="btn" type="button" id="live-share" aria-pressed="false">Ekranı paylaş</button>
        <button class="btn danger" type="button" id="live-leave">Görüşdən çıx</button>
      </div>
      <p class="muted small" id="live-error" role="status"></p>
      <button class="btn hidden" type="button" id="live-retry">Yenidən qoşul</button>
    </div>`;

  const $ = (selector) => root.querySelector(selector);
  let room = null;
  let micOn = false;
  let cameraOn = false;
  let shareOn = false;
  let leaving = false;
  let startedAt = Date.now();
  const status = (text, error = false) => {
    $('#live-status').textContent = text;
    $('#live-status').className = `badge ${error ? 'r' : 'b'}`;
  };
  const error = (text) => { $('#live-error').textContent = text || ''; };
  const tileFor = (participant) => {
    const identity = participant.identity;
    let tile = [...$('#live-videos').children].find((item) => item.dataset.identity === identity);
    if (!tile) {
      tile = document.createElement('section');
      tile.className = 'live-tile';
      tile.dataset.identity = identity;
      tile.innerHTML = `<div class="live-track"></div><b>${escapeHtml(participant.name || participant.identity)}</b>`;
      $('#live-videos').append(tile);
    }
    return tile.querySelector('.live-track');
  };
  const attachTrack = (track, participant) => {
    const element = track.attach();
    element.autoplay = true;
    element.playsInline = true;
    element.className = track.kind === sdk.Track.Kind.Video ? 'live-video-track' : 'live-audio-track';
    tileFor(participant).append(element);
  };
  const attachParticipant = (participant) => {
    tileFor(participant);
    participant.trackPublications.forEach((publication) => {
      if (publication.track) attachTrack(publication.track, participant);
    });
  };
  const connect = async (credential) => {
    if (room) await room.disconnect();
    $('#live-retry').classList.add('hidden');
    status('Qoşulur…');
    error('');
    room = new sdk.Room({ adaptiveStream: true, dynacast: true });
    room.on(sdk.RoomEvent.Reconnecting, () => status('Bağlantı bərpa olunur…'));
    room.on(sdk.RoomEvent.Reconnected, () => status('Bağlantı bərpa edildi'));
    room.on(sdk.RoomEvent.ParticipantConnected, (participant) => attachParticipant(participant));
    room.on(sdk.RoomEvent.ParticipantDisconnected, (participant) => {
      const tile = [...$('#live-videos').children].find((item) => item.dataset.identity === escapeHtml(participant.identity));
      tile?.remove();
    });
    room.on(sdk.RoomEvent.TrackSubscribed, (track, _publication, participant) => attachTrack(track, participant));
    room.on(sdk.RoomEvent.TrackUnsubscribed, (track) => track.detach().forEach((element) => element.remove()));
    room.on(sdk.RoomEvent.LocalTrackPublished, (publication, participant) => {
      if (publication.track) attachTrack(publication.track, participant);
    });
    room.on(sdk.RoomEvent.Disconnected, () => {
      if (leaving) return;
      status('Bağlantı kəsildi', true);
      $('#live-retry').classList.remove('hidden');
    });
    await room.connect(credential.url, credential.token);
    status('Canlı görüşə qoşuldunuz');
    attachParticipant(room.localParticipant);
    for (const participant of room.remoteParticipants.values()) attachParticipant(participant);
    await room.localParticipant.setMicrophoneEnabled(true);
    micOn = true;
    $('#live-mic').setAttribute('aria-pressed', 'true');
    $('#live-mic').textContent = 'Mikrofonu söndür';
    await room.localParticipant.setCameraEnabled(true);
    cameraOn = true;
    $('#live-camera').setAttribute('aria-pressed', 'true');
    $('#live-camera').textContent = 'Kameranı söndür';
    startedAt = Date.now();
  };

  const clock = setInterval(() => {
    const elapsed = Math.floor((Date.now() - startedAt) / 1000);
    $('#live-clock').textContent = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;
  }, 1000);
  $('#live-mic').addEventListener('click', async () => {
    try { micOn = !micOn; await room.localParticipant.setMicrophoneEnabled(micOn); $('#live-mic').setAttribute('aria-pressed', String(micOn)); $('#live-mic').textContent = micOn ? 'Mikrofonu söndür' : 'Mikrofonu yandır'; }
    catch (e) { micOn = !micOn; error(`Mikrofon dəyişdirilmədi: ${e.message}`); }
  });
  $('#live-camera').addEventListener('click', async () => {
    try { cameraOn = !cameraOn; await room.localParticipant.setCameraEnabled(cameraOn); $('#live-camera').setAttribute('aria-pressed', String(cameraOn)); $('#live-camera').textContent = cameraOn ? 'Kameranı söndür' : 'Kameranı yandır'; }
    catch (e) { cameraOn = !cameraOn; error(`Kamera dəyişdirilmədi: ${e.message}`); }
  });
  $('#live-share').addEventListener('click', async () => {
    try { shareOn = !shareOn; await room.localParticipant.setScreenShareEnabled(shareOn); $('#live-share').setAttribute('aria-pressed', String(shareOn)); $('#live-share').textContent = shareOn ? 'Ekran paylaşımını dayandır' : 'Ekranı paylaş'; }
    catch (e) { shareOn = !shareOn; error(`Ekran paylaşımı mümkün olmadı: ${e.message}`); }
  });
  $('#live-retry').addEventListener('click', async () => {
    const button = $('#live-retry');
    button.disabled = true;
    try { await connect(await requestTicket()); }
    catch (e) { status('Yenidən qoşulmaq mümkün olmadı', true); error(e.message); button.classList.remove('hidden'); }
    finally { button.disabled = false; }
  });
  $('#live-leave').addEventListener('click', async () => {
    leaving = true;
    clearInterval(clock);
    await room?.disconnect();
    await onLeave?.();
  });
  try { await connect(ticket); }
  catch (e) {
    status('Kamera və ya mikrofona qoşulmaq alınmadı', true);
    error(e.message);
    $('#live-retry').classList.remove('hidden');
  }
}
