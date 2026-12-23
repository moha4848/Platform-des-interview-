/* Optional API URL: set window.MULTIINTERVIEW_API_URL in config.js, or enter it when prompted. */
(() => {
  const $ = (s) => document.querySelector(s);
  const apiUrl = () => (window.MULTIINTERVIEW_API_URL || localStorage.getItem('multiinterview_api_url') || '').replace(/\/$/, '');
  async function ensureApiUrl() {
    let base = apiUrl();
    if (!base) {
      base = window.prompt('Enter your deployed MultiInterview API URL (Render), e.g. https://your-api.onrender.com');
      if (base) { base = base.trim().replace(/\/$/, ''); localStorage.setItem('multiinterview_api_url', base); }
    }
    return base || '';
  }
  let socket = null, localStream = null, peer = null, currentRoom = '';
  const rtcConfig = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] };
  function setCallStatus(text) { const el = $('#call-status'); if (el) el.textContent = text; }
  function stopMedia() {
    if (peer) { peer.onicecandidate = null; peer.ontrack = null; peer.close(); peer = null; }
    if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
    const local = $('#local-video'); if (local) local.srcObject = null;
    const remote = $('#remote-video'); if (remote) remote.srcObject = null;
    if (socket) { socket.disconnect(); socket = null; }
    $('#join-call').disabled = false; $('#leave-call').disabled = true; setCallStatus('Pas connecté');
  }
  async function makePeer() {
    if (peer) return peer;
    peer = new RTCPeerConnection(rtcConfig);
    localStream.getTracks().forEach(track => peer.addTrack(track, localStream));
    peer.onicecandidate = e => { if (e.candidate && socket) socket.emit('ice-candidate', e.candidate); };
    peer.ontrack = e => { const remote = $('#remote-video'); if (remote) remote.srcObject = e.streams[0]; };
    peer.onconnectionstatechange = () => setCallStatus(({connected:'Appel connecté',connecting:'Connexion…',disconnected:'Connexion interrompue',failed:'Échec de connexion',closed:'Appel terminé'})[peer?.connectionState] || 'Connexion…');
    return peer;
  }
  async function joinCall() {
    const base = await ensureApiUrl(); if (!base) return;
    const room = ($('#room-code').value || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0,48);
    if (!room) { alert('Saisissez un code de salle.'); return; }
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) { alert('La vidéo nécessite un navigateur compatible et HTTPS.'); return; }
    $('#join-call').disabled = true; setCallStatus('Accès caméra/micro…');
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      $('#local-video').srcObject = localStream;
      // Socket.IO client is served by the Render API; no media is routed through the API.
      if (!window.io) { const script = document.createElement('script'); script.src = base + '/socket.io/socket.io.js'; script.onload = () => connectSignal(base, room); script.onerror = () => { setCallStatus('Impossible de charger le service d’appel'); $('#join-call').disabled = false; }; document.head.appendChild(script); }
      else connectSignal(base, room);
    } catch (e) { stopMedia(); alert('Impossible d’accéder à la caméra ou au microphone. Vérifiez les autorisations du navigateur.'); }
  }
  function connectSignal(base, room) {
    currentRoom = room; socket = window.io(base, { transports: ['websocket','polling'] });
    socket.on('connect', () => { socket.emit('join-room', { room }); setCallStatus('Salle ouverte · en attente du participant'); });
    socket.on('room-ready', ({peers}) => { if (peers > 0) setCallStatus('Participant présent · établissement de l’appel…'); else setCallStatus('Salle ouverte · en attente du participant'); });
    socket.on('peer-joined', async () => { if (peer && peer.signalingState === 'stable') await createOffer(); });
    socket.on('offer', async offer => { try { await makePeer(); await peer.setRemoteDescription(new RTCSessionDescription(offer)); const answer = await peer.createAnswer(); await peer.setLocalDescription(answer); socket.emit('answer', peer.localDescription); } catch (e) { console.error('WebRTC offer error', e); } });
    socket.on('answer', async answer => { try { if (peer && peer.signalingState === 'have-local-offer') await peer.setRemoteDescription(new RTCSessionDescription(answer)); } catch (e) { console.error('WebRTC answer error', e); } });
    socket.on('ice-candidate', async candidate => { try { if (peer) await peer.addIceCandidate(new RTCIceCandidate(candidate)); } catch (e) { console.warn('ICE candidate could not be added', e); } });
    socket.on('peer-left', () => { const remote = $('#remote-video'); if (remote) remote.srcObject = null; setCallStatus('L’autre participant a quitté la salle'); });
    socket.on('call-error', message => { setCallStatus(message); alert(message); stopMedia(); });
    socket.on('connect_error', () => { setCallStatus('Erreur de connexion au serveur'); stopMedia(); });
    $('#leave-call').disabled = false;
  }
  async function createOffer() {
    try { await makePeer(); if (peer.signalingState !== 'stable') return; const offer = await peer.createOffer(); await peer.setLocalDescription(offer); socket.emit('offer', peer.localDescription); setCallStatus('Appel en cours de connexion…'); }
    catch (e) { console.error('WebRTC offer creation failed', e); }
  }
  function toggleMode() {
    const remote = $('#interview-type')?.value === 'remote';
    $('#online-call-panel')?.classList.toggle('hidden', !remote);
    const note = document.querySelector('.record-card .tiny-note');
    if (note) note.textContent = remote ? 'L’enregistrement audio des réponses est distinct de l’appel vidéo. Il reste dans le navigateur dans cette version.' : 'L’audio reste dans cette session de navigateur et n’est pas envoyé au serveur.';
  }
  document.addEventListener('DOMContentLoaded', () => {
    const apiInput = $('#api-url-input'); if (apiInput) apiInput.value = apiUrl(); $('#save-api-url')?.addEventListener('click', () => { const v = ($('#api-url-input')?.value || '').trim().replace(/\/$/, ''); if (v && !/^https?:\/\//i.test(v)) { alert('Entrez une URL http(s) valide.'); return; } if (v) localStorage.setItem('multiinterview_api_url', v); else localStorage.removeItem('multiinterview_api_url'); alert(v ? 'URL API enregistrée dans ce navigateur.' : 'URL API supprimée.'); }); $('#interview-type')?.addEventListener('change', toggleMode); toggleMode();
    $('#join-call')?.addEventListener('click', joinCall); $('#leave-call')?.addEventListener('click', stopMedia);
    $('#suggest-score')?.addEventListener('click', async () => {
      const answer = $('#answer-text')?.value.trim(), question = $('#active-question')?.textContent.trim();
      if (!answer) { alert('Saisissez ou transcrivez la réponse avant de proposer une note.'); return; }
      const base = await ensureApiUrl(); if (!base) return;
      const button = $('#suggest-score'); button.disabled = true; button.textContent = 'Évaluation…';
      try {
        const lang = $('#interview-language')?.value || 'fr';
        const response = await fetch(base + '/api/score-answer', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({question,answer,language:lang,position:$('#candidate-position')?.value,expectedCriteria:window.__miExpectedCriteria || []}) });
        const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Scoring failed');
        $('#score-slider').value = data.score; $('#current-score').textContent = data.score;
        const prior = $('#reviewer-comment').value.trim(); $('#reviewer-comment').value = [prior, `Suggestion automatique (${data.source}) : ${data.feedback || ''}`, data.missing?.length ? `Éléments à vérifier : ${data.missing.join('; ')}` : ''].filter(Boolean).join('\n');
        $('#score-suggestion-note').textContent = data.notice || 'Suggestion uniquement : vérifiez la réponse avant de confirmer la note.';
      } catch (e) { alert('Impossible de proposer une note : ' + e.message); }
      finally { button.disabled = false; button.textContent = 'Proposer une note automatiquement'; }
    });
  });
  window.addEventListener('beforeunload', stopMedia);
})();
