// Screen share room: one page to share and watch screens, using the VDO.Ninja SDK
// (https://github.com/steveseguin/ninjasdk, MPL-2.0) and VDO.Ninja's free signaling servers.
{
const PRESETS = [
  { id: 'smooth', name: 'Smooth', note: '720p 60', w: 1280, h: 720, fps: 60, kbps: 4000, hint: 'motion' },
  { id: 'sharp', name: 'Sharp', note: '1080p 30', w: 1920, h: 1080, fps: 30, kbps: 6000, hint: 'detail' },
  { id: 'game', name: 'Gaming', note: '1080p 60', w: 1920, h: 1080, fps: 60, kbps: 9000, hint: 'motion' },
];
const WORDS = ['neon','tiger','comet','pixel','ramen','otter','laser','mango','storm','cobra','lotus','robot','ember','waffle','falcon','nova'];

const $ = id => document.getElementById(id);
const clean = (s, n = 30) => (s || '').replace(/[^A-Za-z0-9]/g, '').slice(0, n);
const store = {
  get(k) { try { return localStorage.getItem('ssr-' + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('ssr-' + k, v); } catch (e) {} },
};
const pick = () => WORDS[Math.random() * WORDS.length | 0];
const randomRoom = () => pick() + pick() + pick() + (Math.random() * 900 + 100 | 0);

// ---- identity and room ----
// one ID per browser tab, kept across reloads, so two tabs never clash
let me = null;
try { me = sessionStorage.getItem('ssr-me'); } catch (e) {}
if (!me) { me = Math.random().toString(36).slice(2, 10); try { sessionStorage.setItem('ssr-me', me); } catch (e) {} }
const myStreamID = 'ss' + clean(me, 12);

let room = clean(decodeURIComponent(location.hash.slice(1))) || store.get('room') || randomRoom();
if (location.hash.slice(1) !== room) history.replaceState(null, '', '#' + room);
store.set('room', room);
$('room').value = room;
$('name').value = store.get('name') || '';
const myName = () => ($('name').value.trim() || 'Friend').slice(0, 20);

// ---- quality picker ----
$('quality').innerHTML = PRESETS.map(p =>
  `<label><input type="radio" name="q" value="${p.id}"><b>${p.name}</b><small>${p.note}</small></label>`).join('');
const savedQ = store.get('q') || 'sharp';
($('quality').querySelector(`input[value="${savedQ}"]`) || $('quality').querySelector('input')).checked = true;
const preset = () => PRESETS.find(p => p.id === $('quality').querySelector('input:checked')?.value) || PRESETS[1];

// ---- small UI helpers ----
let toastTimer;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2200);
}
function setStatus(text, color) {
  $('status').textContent = text;
  $('status').style.setProperty('--dot', color);
}
const ICON = {
  full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  sound: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
  mute: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="m16 9 6 6M22 9l-6 6"/></svg>',
};

// ---- tiles ----
const tiles = new Map(); // streamID -> { el, video, stream, uuid }
let soundUnlocked = false;

function layout() {
  const live = tiles.size > 0;
  document.body.classList.toggle('live', live);
  $('grid').classList.toggle('one', tiles.size === 1);
  $('dock').hidden = !live;
  // the quality picker sits under the big button when the room is empty, in the dock otherwise
  (live ? $('dock') : $('empty')).insertBefore($('quality'), live ? null : $('empty').querySelector('.small'));
  const others = [...tiles.keys()].filter(k => k !== myStreamID).length;
  setStatus(viewerReady ? (others ? `${others} sharing` : 'Connected') : 'Connecting…', viewerReady ? '#3ddc84' : '#ffb020');
}

function makeTile(streamID, label, mine) {
  let t = tiles.get(streamID);
  if (t) return t;
  const el = document.createElement('div');
  el.className = 'tile' + (mine ? ' mine' : '');
  el.innerHTML = `<video playsinline autoplay></video><div class="wait">Connecting…</div>
    <div class="tag"><i></i><span></span></div>
    <div class="tools">${mine ? '' : `<button type="button" class="mute" title="Mute" aria-label="Mute">${ICON.sound}</button>`}
    <button type="button" class="full" title="Fullscreen" aria-label="Fullscreen">${ICON.full}</button></div>`;
  const video = el.querySelector('video');
  video.muted = mine || !soundUnlocked;
  el.querySelector('.tag span').textContent = mine ? 'You' : (label || 'Friend');
  el.querySelector('.full').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen(); else el.requestFullscreen?.().catch(() => {});
  });
  el.addEventListener('dblclick', () => el.querySelector('.full').click());
  const muteBtn = el.querySelector('.mute');
  if (muteBtn) muteBtn.addEventListener('click', () => {
    t.userMuted = !t.userMuted;
    video.muted = t.userMuted || !soundUnlocked;
    muteBtn.innerHTML = t.userMuted ? ICON.mute : ICON.sound;
    muteBtn.title = t.userMuted ? 'Unmute' : 'Mute';
  });
  video.addEventListener('playing', () => el.querySelector('.wait')?.remove());
  // the person sharing goes first
  if (mine) $('grid').prepend(el); else $('grid').append(el);
  t = { el, video, stream: null, uuid: null, userMuted: false };
  tiles.set(streamID, t);
  layout();
  return t;
}

function removeTile(streamID) {
  const t = tiles.get(streamID);
  if (!t) return;
  t.video.srcObject = null;
  t.el.remove();
  tiles.delete(streamID);
  layout();
}

async function play(t) {
  // browsers block sound until the visitor has clicked once, so remote video starts muted until then
  try { await t.video.play(); }
  catch (e) { t.video.muted = true; t.video.play().catch(() => {}); }
  if (!soundUnlocked) $('soundbar').hidden = false;
}

function unlockSound() {
  if (soundUnlocked) return;
  soundUnlocked = true;
  $('soundbar').hidden = true;
  for (const [id, t] of tiles) {
    if (id === myStreamID) continue;
    t.video.muted = t.userMuted;
    t.video.play().catch(() => {});
  }
}
$('sound').addEventListener('click', unlockSound);
document.addEventListener('pointerdown', unlockSound, { once: true });
document.addEventListener('keydown', unlockSound, { once: true });

// ---- watching: one SDK connection that joins the room and views every stream ----
let viewer = null, viewerReady = false;
const viewing = new Set();

async function watch(streamID) {
  if (!streamID || streamID === myStreamID || viewing.has(streamID)) return;
  viewing.add(streamID);
  try {
    await viewer.view(streamID, { audio: true, video: true });
  } catch (e) {
    viewing.delete(streamID);
  }
}

async function startViewer() {
  viewer = new VDONinjaSDK({ room, password: room, salt: 'vdo.ninja' });

  viewer.addEventListener('listing', e => {
    const d = e.detail || {};
    if (Array.isArray(d.list) && !d.streamID) d.list.forEach(i => watch(typeof i === 'string' ? i : i.streamID));
    else if (d.streamID) watch(d.streamID);
  });
  viewer.addEventListener('videoaddedtoroom', e => watch(e.detail?.streamID));
  viewer.addEventListener('streamAdded', e => watch(e.detail?.streamID));

  viewer.addEventListener('track', e => {
    const { track, streams, uuid, streamID } = e.detail || {};
    if (!streamID || streamID === myStreamID) return;
    const t = makeTile(streamID);
    t.uuid = uuid;
    if (!t.stream) { t.stream = (streams && streams[0]) || new MediaStream(); t.video.srcObject = t.stream; }
    if (!t.stream.getTracks().includes(track)) t.stream.addTrack(track);
    track.addEventListener('ended', () => {
      if (t.stream && t.stream.getTracks().every(x => x.readyState === 'ended')) { viewing.delete(streamID); removeTile(streamID); }
    });
    play(t);
  });

  viewer.addEventListener('peerInfo', e => {
    const { streamID, info } = e.detail || {};
    const t = tiles.get(streamID);
    if (t && info?.label) t.el.querySelector('.tag span').textContent = info.label;
  });

  const gone = e => {
    const { uuid, streamID } = e.detail || {};
    for (const [id, t] of tiles) {
      if (id === myStreamID) continue;
      if ((uuid && t.uuid === uuid) || (streamID && id === streamID)) { viewing.delete(id); removeTile(id); }
    }
    if (streamID) viewing.delete(streamID);
  };
  viewer.addEventListener('peerDisconnected', gone);
  viewer.addEventListener('viewingStopped', gone);

  viewer.addEventListener('disconnected', () => { viewerReady = false; layout(); });
  viewer.addEventListener('reconnected', () => { viewerReady = true; layout(); });

  try {
    await viewer.connect();
    await viewer.joinRoom({ room, password: room });
    viewerReady = true;
    // pick up anyone already sharing whose listing arrived while we were still joining
    for (const [sid] of viewer.streams || []) watch(sid);
  } catch (e) {
    setStatus('Could not connect, reload the page', '#ff4d5e');
    return;
  }
  layout();
}

// ---- sharing: a second SDK connection that publishes your screen ----
let sharer = null, myStream = null, busy = false;

async function share() {
  if (busy) return;
  if (myStream) return stopShare();
  if (!navigator.mediaDevices?.getDisplayMedia) { toast('This browser cannot share its screen, try Chrome or Edge'); return; }
  const p = preset();
  busy = true; setShareButtons();
  let stream;
  try {
    // ask for the picker first, straight from the click
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: p.w }, height: { ideal: p.h }, frameRate: { ideal: p.fps } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include', surfaceSwitching: 'include', selfBrowserSurface: 'exclude',
    });
  } catch (e) {
    busy = false; setShareButtons();
    return; // picker closed
  }
  const vt = stream.getVideoTracks()[0];
  if (vt) { vt.contentHint = p.hint; vt.addEventListener('ended', () => stopShare()); }
  myStream = stream;

  const t = makeTile(myStreamID, myName(), true);
  t.video.srcObject = stream; t.video.muted = true; t.video.play().catch(() => {});

  try {
    sharer = new VDONinjaSDK({ room, password: room, salt: 'vdo.ninja' });
    await sharer.connect();
    await sharer.joinRoom({ room, password: room });
    await sharer.publish(stream, { streamID: myStreamID, label: myName(), videoBitrate: p.kbps, audioBitrate: 128 });
    if (!stream.getAudioTracks().length) toast('Sharing without sound: tick “Share audio” in the picker next time');
    else toast('You are live');
    startAuto();
  } catch (e) {
    toast('Could not start sharing, try again');
    await stopShare();
  }
  busy = false; setShareButtons();
}

async function stopShare() {
  const s = sharer; sharer = null;
  const stream = myStream; myStream = null;
  stream?.getTracks().forEach(tr => tr.stop());
  stopAuto();
  removeTile(myStreamID);
  setShareButtons();
  if (s) { try { s.stopPublishing(); } catch (e) {} try { await s.disconnect(); } catch (e) {} }
}

function setShareButtons() {
  for (const b of [$('share'), $('bigshare')]) {
    b.textContent = myStream ? 'Stop sharing' : 'Share my screen';
    b.classList.toggle('stop', !!myStream);
    b.disabled = busy;
  }
  $('watching').hidden = !myStream;
}

// ---- automatic upload: split what your connection can send across everyone watching ----
// Each friend gets their own stream from you, and the browser already adapts each one to that
// friend's download. This loop adds the part the browser can't see: your total upload is shared,
// so when several streams struggle at once it lowers everyone's cap, and it raises it again when
// things are calm. The quality switch only sets the ceiling.
const auto = { cap: 0, upload: 0, calm: 0, n: -1, last: new Map(), timer: null, running: false };
window.ssrAuto = auto; // handy to look at in the browser console

function publisherPCs() {
  const out = [];
  for (const [uuid, c] of sharer?.connections || []) {
    const pc = c?.publisher?.pc;
    if (pc && pc.connectionState === 'connected') out.push([uuid, pc]);
  }
  return out;
}

function setCap(pc, kbps) {
  const want = Math.round(kbps) * 1000;
  for (const s of pc.getSenders()) {
    if (s.track?.kind !== 'video') continue;
    const params = s.getParameters();
    if (!params.encodings?.length) params.encodings = [{}];
    if (Math.abs((params.encodings[0].maxBitrate || 0) - want) < 50000) continue;
    params.encodings[0].maxBitrate = want;
    s.setParameters(params).catch(() => {});
  }
}

async function tick() {
  if (!sharer || !myStream || auto.running) return;
  auto.running = true;
  try {
    const top = preset().kbps;
    const pcs = publisherPCs();
    const n = pcs.length;
    if (!auto.cap) auto.cap = top;
    if (n !== auto.n) {
      // someone joined or left: split the upload we know about again, right away
      if (n && auto.upload) auto.cap = auto.upload * 0.9 / n;
      auto.n = n; auto.calm = 0;
    }
    let total = 0, limited = 0;
    const now = performance.now();
    for (const [uuid, pc] of pcs) {
      let bytes = 0, reason = '', lost = 0;
      (await pc.getStats()).forEach(s => {
        if (s.type === 'outbound-rtp' && s.kind === 'video') { bytes += s.bytesSent || 0; reason = s.qualityLimitationReason || reason; }
        if (s.type === 'remote-inbound-rtp' && s.kind === 'video' && typeof s.fractionLost === 'number') lost = Math.max(lost, s.fractionLost);
      });
      const prev = auto.last.get(uuid);
      auto.last.set(uuid, { bytes, t: now });
      if (prev && now > prev.t) total += (bytes - prev.bytes) * 8 / (now - prev.t); // kbit/s
      if (reason === 'bandwidth' || lost > 0.05) limited++;
    }
    // most streams struggling together means your upload is full, not one friend's download
    const congested = n > 0 && total > 0 && limited >= (n <= 2 ? n : Math.ceil(n / 2));
    if (congested) {
      auto.upload = total;
      auto.cap = Math.min(auto.cap, total * 0.85 / n);
      auto.calm = 0;
    } else if (n && ++auto.calm >= 2 && auto.cap < top) {
      auto.cap *= 1.2;
      auto.calm = 0;
      if (auto.cap * n > auto.upload) auto.upload = auto.cap * n; // there was more room than we thought
    }
    auto.cap = Math.max(500, Math.min(top, auto.cap));
    auto.total = Math.round(total);
    for (const [, pc] of pcs) setCap(pc, auto.cap);
    $('watching').textContent = n ? `${n} watching` : 'Nobody watching yet';
    $('watching').title = n ? `Sending up to ${(auto.cap / 1000).toFixed(1)} Mbit/s to each` : '';
  } catch (e) {
    // stats can fail while a connection is closing; the next tick tries again
  } finally {
    auto.running = false;
  }
}

function startAuto() {
  stopAuto();
  Object.assign(auto, { cap: preset().kbps, upload: 0, calm: 0, n: -1 });
  $('watching').textContent = 'Nobody watching yet';
  auto.timer = setInterval(tick, 2000);
}
function stopAuto() {
  clearInterval(auto.timer); auto.timer = null; auto.last.clear();
}

$('share').addEventListener('click', share);
$('bigshare').addEventListener('click', share);

// live quality change while sharing
$('quality').addEventListener('change', () => {
  const p = preset(); store.set('q', p.id);
  if (!myStream || !sharer) return;
  const vt = myStream.getVideoTracks()[0];
  vt?.applyConstraints({ width: { ideal: p.w }, height: { ideal: p.h }, frameRate: { ideal: p.fps } }).catch(() => {});
  if (vt) vt.contentHint = p.hint;
  sharer.updatePublisherMedia?.({ videoBitrate: p.kbps })?.catch?.(() => {});
  auto.cap = Math.min(auto.cap || p.kbps, p.kbps); auto.calm = 0; // new ceiling; the auto loop climbs to it when there's room
});

// ---- room and name ----
function goRoom(r) {
  r = clean(r);
  if (!r || r === room) { $('room').value = room; return; }
  store.set('room', r);
  location.hash = r; // the hashchange handler reloads into the new room
}
$('room').addEventListener('change', () => goRoom($('room').value));
$('room').addEventListener('keydown', e => { if (e.key === 'Enter') $('room').blur(); });
$('newroom').addEventListener('click', () => goRoom(randomRoom()));
addEventListener('hashchange', () => { if (clean(location.hash.slice(1)) !== room) location.reload(); });
$('name').addEventListener('input', () => store.set('name', $('name').value));

$('invite').addEventListener('click', async () => {
  const url = location.href.split('#')[0] + '#' + room;
  try { await navigator.clipboard.writeText(url); toast('Link copied, paste it in TeamSpeak'); }
  catch (e) { prompt('Copy this link:', url); }
});

addEventListener('beforeunload', () => { try { sharer?.stopPublishing(); } catch (e) {} });

setShareButtons();
layout();
if (typeof VDONinjaSDK === 'undefined') setStatus('Could not load VDO.Ninja, check your connection', '#ff4d5e');
else startViewer();
}
