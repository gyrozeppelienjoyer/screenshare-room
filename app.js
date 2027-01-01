// Deceive (formerly Screen share room): one page to share and watch screens, using the VDO.Ninja SDK
// (https://github.com/steveseguin/ninjasdk, MPL-2.0) and VDO.Ninja's free signaling servers.
{
const PRESETS = [
  { id: 'smooth', name: 'Smooth', note: '720p 60', w: 1280, h: 720, fps: 60, kbps: 4000, hint: 'motion' },
  { id: 'sharp', name: 'Sharp', note: '1080p 30', w: 1920, h: 1080, fps: 30, kbps: 6000, hint: 'detail' },
  { id: 'game', name: 'Gaming', note: '1080p 60', w: 1920, h: 1080, fps: 60, kbps: 9000, hint: 'motion' },
];
const WORDS = ['neon','tiger','comet','pixel','ramen','otter','laser','mango','storm','cobra','lotus','robot','ember','waffle','falcon','nova','koala','cactus','disco','turbo'];

const $ = id => document.getElementById(id);
const clean = (s, n = 30) => (s || '').replace(/[^A-Za-z0-9]/g, '').slice(0, n);
const store = {
  get(k) { try { return localStorage.getItem('ssr-' + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('ssr-' + k, v); } catch (e) {} },
};
const rnd = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const pick = () => WORDS[rnd(WORDS.length)];
const randomRoom = () => pick() + pick() + pick() + (rnd(9000) + 1000);
const okRoom = r => (r = clean(r)).length >= 6 ? r : ''; // the app refuses shorter codes

// ---- identity and room ----
// one ID per browser tab, kept across reloads, so two tabs never clash
let me = null;
try { me = sessionStorage.getItem('ssr-me'); } catch (e) {}
if (!me) { me = crypto.getRandomValues(new Uint32Array(2)).reduce((s, n) => s + n.toString(36), '').slice(0, 10); try { sessionStorage.setItem('ssr-me', me); } catch (e) {} }
const myStreamID = 'ss' + clean(me, 12);

let fromHash = '';
try { fromHash = decodeURIComponent(location.hash.slice(1)); } catch (e) { fromHash = location.hash.slice(1); }
let room = okRoom(fromHash) || okRoom(store.get('room')) || randomRoom();
if (location.hash.slice(1) !== room) history.replaceState(null, '', '#' + room);
store.set('room', room);
$('room').value = room;
$('name').value = store.get('name') || '';
const myName = () => ($('name').value.trim() || 'Friend').slice(0, 20);

// ---- quality picker ----
$('quality').innerHTML = PRESETS.map(p =>
  `<label><input type="radio" name="q" value="${p.id}"><b>${p.name}</b><small>${p.note}</small></label>`).join('');
const savedQ = PRESETS.some(p => p.id === store.get('q')) ? store.get('q') : 'sharp';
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
let soundUnlocked = false, failed = false;

function layout() {
  const live = tiles.size > 0;
  document.body.classList.toggle('live', live);
  $('grid').classList.toggle('one', tiles.size === 1);
  $('dock').hidden = !live;
  // the quality picker sits under the big button when the room is empty, in the dock otherwise
  (live ? $('dock') : $('empty')).insertBefore($('quality'), live ? null : $('empty').querySelector('.small'));
  const others = [...tiles.keys()].filter(k => k !== myStreamID).length;
  if (failed) return; // keep the error on screen
  setStatus(viewerReady ? (others ? `${others} sharing` : 'Connected') : 'Connecting…', viewerReady ? '#3ddc84' : '#ffb020');
}

function makeTile(streamID, label, mine) {
  let t = tiles.get(streamID);
  if (t) return t;
  const el = document.createElement('div');
  el.className = 'tile' + (mine ? ' mine' : '');
  el.innerHTML = `<video playsinline autoplay></video><div class="wait">Connecting…</div><div class="curtain"><b></b><small>Their screen is hidden for a moment</small></div>
    <div class="tag"><i></i><span></span></div>
    <div class="tools">${mine ? '' : `<button type="button" class="mute" title="Mute" aria-label="Mute">${ICON.sound}</button>`}
    <button type="button" class="full" title="Fullscreen" aria-label="Fullscreen">${ICON.full}</button></div>`;
  const video = el.querySelector('video');
  video.muted = mine || !soundUnlocked;
  el.querySelector('.tag span').textContent = mine ? 'You' : (label || 'Friend');
  el.querySelector('.full').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    else video.webkitEnterFullscreen?.(); // iPhone: only the video itself can go fullscreen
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

function unlockSound(e) {
  if (soundUnlocked || (e?.type === 'keydown' && e.key === 'Escape')) return;
  soundUnlocked = true;
  $('soundbar').hidden = true;
  for (const [id, t] of tiles) {
    if (id === myStreamID) continue;
    t.video.muted = t.userMuted;
    t.video.play().catch(() => {
      // the browser didn't count that as a click: stay muted and keep the button
      t.video.muted = true; t.video.play().catch(() => {});
      soundUnlocked = false; $('soundbar').hidden = false;
    });
  }
}
// pointerdown doesn't count as a click on phones, so listen for the ones that do
for (const ev of ['click', 'pointerup', 'keydown']) document.addEventListener(ev, unlockSound);

// ---- watching: one SDK connection that joins the room and views every stream ----
let viewer = null, viewerReady = false;
const asked = new Map();   // streamID -> when we asked to view it
const labels = new Map();  // streamID -> name, which can arrive before the tile exists

// Only screens ('ss…'); the desktop app's "I'm here" connections ('p…') carry no picture.
// An announcement for a screen we asked for a while ago but never got means it came back:
// the SDK would only retry every 15 minutes, so ask again now.
function watch(streamID, announced) {
  if (!streamID || !streamID.startsWith('ss') || streamID === myStreamID) return;
  if (asked.has(streamID)) {
    if (!announced || tiles.has(streamID) || Date.now() - asked.get(streamID) < 20000) return;
    try { viewer.stopViewing(streamID); } catch (e) {}
  }
  asked.set(streamID, Date.now());
  viewer.view(streamID, { audio: true, video: true, label: myName() }).catch(() => asked.delete(streamID));
}
function forget(streamID, dropped) {
  if (asked.delete(streamID)) { try { viewer.stopViewing(streamID); } catch (e) {} }
  removeTile(streamID);
  // a connection that broke may just be a hiccup: ask again, in case they're still sharing
  if (dropped) setTimeout(() => { if (!tiles.has(streamID)) watch(streamID); }, 4000);
}
function setLabel(streamID, label) {
  if (!label) return;
  labels.set(streamID, String(label).slice(0, 30));
  const t = tiles.get(streamID);
  if (t) t.el.querySelector('.tag span').textContent = labels.get(streamID);
}

async function startViewer() {
  viewer = new VDONinjaSDK({ room, password: room, salt: 'vdo.ninja', label: myName() });

  viewer.addEventListener('listing', e => {
    const d = e.detail || {};
    const items = d.streamID ? [{ streamID: d.streamID, label: d.label }] : (Array.isArray(d.list) ? d.list : []);
    for (const i of items) {
      const sid = typeof i === 'string' ? i : i.streamID;
      if (i.label) setLabel(sid, i.label);
      watch(sid, true);
    }
  });
  viewer.addEventListener('videoaddedtoroom', e => watch(e.detail?.streamID, true));
  viewer.addEventListener('streamAdded', e => watch(e.detail?.streamID, true));

  viewer.addEventListener('track', e => {
    const { track, streams, uuid, streamID } = e.detail || {};
    if (!streamID || !streamID.startsWith('ss') || streamID === myStreamID || !track) return;
    const t = makeTile(streamID);
    if (labels.has(streamID)) t.el.querySelector('.tag span').textContent = labels.get(streamID);
    // a new connection (re-share, reconnect) gets a fresh stream, never tracks stacked on dead ones
    const from = streams?.[0] || null;
    if (!t.stream || t.uuid !== uuid || (from && t.from && from !== t.from)) {
      t.stream = new MediaStream();
      t.video.srcObject = t.stream;
    }
    if (from) t.from = from;
    t.uuid = uuid;
    for (const old of t.stream.getTracks()) if (old.kind === track.kind && old !== track) t.stream.removeTrack(old);
    if (!t.stream.getTracks().includes(track)) t.stream.addTrack(track);
    track.addEventListener('ended', () => {
      if (t.stream && t.stream.getTracks().every(x => x.readyState === 'ended')) forget(streamID);
    });
    play(t);
  });

  viewer.addEventListener('peerInfo', e => {
    const { streamID, info } = e.detail || {};
    if (streamID && info?.label) setLabel(streamID, info.label);
  });

  const byUuid = uuid => [...tiles.entries()].find(([id, t]) => id !== myStreamID && t.uuid === uuid)?.[0];
  viewer.addEventListener('peerDisconnected', e => {
    const { uuid, streamID } = e.detail || {};
    const id = streamID || byUuid(uuid);
    if (id && id !== myStreamID && tiles.get(id)?.uuid === uuid) forget(id, true);
  });
  viewer.addEventListener('viewingStopped', e => { const id = e.detail?.streamID; if (id && id !== myStreamID) removeTile(id); });
  viewer.addEventListener('connectionFailed', e => { const id = e.detail?.streamID || byUuid(e.detail?.uuid); if (id && id !== myStreamID) forget(id, true); });
  // the desktop app tells its viewers when the streamer hides their screen for a moment
  viewer.addEventListener('dataReceived', e => {
    const { data: m, streamID, uuid } = e.detail || {};
    if (!m || m.ssr !== 1 || m.t !== 'curtain') return;
    const id = streamID || byUuid(uuid), t = id && tiles.get(id);
    if (!t) return;
    t.el.classList.toggle('curtained', !!m.on);
    t.el.querySelector('.curtain b').textContent = `${labels.get(id) || 'They'} closed the curtain`;
  });

  viewer.addEventListener('disconnected', () => { viewerReady = false; layout(); });
  viewer.addEventListener('reconnected', () => { viewerReady = true; layout(); });
  viewer.addEventListener('reconnectFailed', () => { viewerReady = false; failed = true; setStatus('Lost the connection, reload the page', '#ff4d5e'); });

  try {
    await viewer.connect();
    await viewer.joinRoom({ room, password: room });
    viewerReady = true;
    // pick up anyone already sharing whose listing arrived while we were still joining
    for (const [sid] of viewer.streams || []) watch(sid);
  } catch (e) {
    failed = true;
    setStatus('Could not connect, reload the page', '#ff4d5e');
    return;
  }
  layout();
}

// ---- sharing: a second SDK connection that publishes your screen ----
let sharer = null, myStream = null, busy = false;

async function share() {
  if (busy) return;
  if (myStream) { busy = true; await stopShare(); busy = false; setShareButtons(); return; }
  if (!navigator.mediaDevices?.getDisplayMedia) { toast('This browser cannot share its screen, try Chrome or Edge'); return; }
  const p = preset();
  busy = true; setShareButtons();
  let stream;
  try {
    // ask for the picker first, straight from the click
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: p.w }, height: { ideal: p.h }, frameRate: { ideal: p.fps } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true },
      systemAudio: 'include', surfaceSwitching: 'include', selfBrowserSurface: 'exclude',
    });
  } catch (e) {
    busy = false; setShareButtons();
    // closing the picker is NotAllowedError too; only say something when the system said no
    if (/system/i.test(e?.message || '')) toast('Your computer blocked screen sharing: allow this browser under Screen Recording in its privacy settings');
    else if (e?.name && e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast('Could not share your screen, try again');
    return;
  }
  const vt = stream.getVideoTracks()[0];
  if (vt) { vt.contentHint = p.hint; vt.addEventListener('ended', () => stopShare()); }
  myStream = stream;

  const t = makeTile(myStreamID, myName(), true);
  t.video.srcObject = stream; t.video.muted = true; t.video.play().catch(() => {});

  try {
    sharer = new VDONinjaSDK({ room, password: room, salt: 'vdo.ninja' });
    sharer.addEventListener('reconnectFailed', () => toast('Lost the connection, new friends cannot see you. Stop and share again.'));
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
const auto = { cap: 0, calm: 0, n: -1, last: new WeakMap(), timer: null, running: false };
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
    if (n !== auto.n) { auto.n = n; auto.calm = 0; }
    let total = 0, tight = 0, capacity = 0;
    const now = performance.now();
    for (const [, pc] of pcs) {
      let bytes = 0, reason = '', lost = 0, avail = null;
      (await pc.getStats()).forEach(s => {
        if (s.type === 'outbound-rtp' && s.kind === 'video') { bytes += s.bytesSent || 0; reason = s.qualityLimitationReason || reason; }
        if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && typeof s.availableOutgoingBitrate === 'number') avail = s.availableOutgoingBitrate / 1000;
        if (s.type === 'remote-inbound-rtp' && s.kind === 'video' && typeof s.fractionLost === 'number') lost = Math.max(lost, s.fractionLost);
      });
      const prev = auto.last.get(pc); // keyed by connection, so a replaced connection starts fresh
      auto.last.set(pc, { bytes, t: now });
      const rate = prev && now > prev.t && bytes >= prev.bytes ? (bytes - prev.bytes) * 8 / (now - prev.t) : 0; // kbit/s
      total += rate;
      // a still screen sends little and the browser's estimate stays low; that is not a full upload.
      // Only a stream that uses most of what the browser allows it, and is still held back, counts.
      const held = reason === 'bandwidth' && avail !== null && avail < auto.cap * 0.8 && rate > avail * 0.7;
      if (held || lost > 0.05) tight++;
      if (avail !== null) capacity += avail;
    }
    // most streams struggling together means your upload is full, not one friend's download
    const uplinkFull = n > 0 && tight >= (n <= 2 ? n : Math.ceil(n / 2));
    if (uplinkFull && capacity > 0) {
      auto.cap = Math.min(auto.cap, capacity * 0.9 / n);
      auto.calm = 0;
    } else if (n && ++auto.calm >= 3 && auto.cap < top) {
      auto.cap *= 1.2;
      auto.calm = 0;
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
  Object.assign(auto, { cap: preset().kbps, calm: 0, n: -1 });
  $('watching').textContent = 'Nobody watching yet';
  auto.timer = setInterval(tick, 2000);
}
function stopAuto() {
  clearInterval(auto.timer); auto.timer = null; auto.last = new WeakMap();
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
let leaving = false;
function goRoom(r) {
  const typed = clean(r);
  r = okRoom(r);
  if (!r || r === room) { $('room').value = room; if (typed && typed !== room) toast('Room names need at least 6 letters or numbers'); return; }
  if (myStream && !confirm('Switch rooms? Your screen share stops.')) { $('room').value = room; return; }
  leaving = true;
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

// while you're sharing, leaving the page (a reload, the logo, closing the tab) asks first
addEventListener('beforeunload', e => { if (myStream && !leaving) { e.preventDefault(); e.returnValue = ''; } });
addEventListener('pagehide', () => { try { sharer?.stopPublishing(); } catch (e) {} });

setShareButtons();
layout();
if (typeof VDONinjaSDK === 'undefined') setStatus('Could not load VDO.Ninja, check your connection', '#ff4d5e');
else startViewer();
}
