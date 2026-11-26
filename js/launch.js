// Launch-day page animation (was inline in launch.html; kept separate so the site can use a strict Content-Security-Policy).
// ---- background stars
const starBox = document.getElementById('stars');
for (let i = 0; i < 90; i++) {
  const s = document.createElement('i');
  s.style.left = Math.random() * 100 + '%'; s.style.top = Math.random() * 100 + '%';
  s.style.animationDelay = (Math.random() * 3).toFixed(2) + 's';
  if (Math.random() < 0.2) { s.style.width = s.style.height = '3px'; }
  starBox.append(s);
}

// ---- sounds (made with Web Audio, no files needed)
let ac = null;
function audio() { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch { ac = null; } return ac; }
function beep(freq, dur = 0.15, type = 'sine', vol = 0.25, delay = 0) {
  if (!ac) return;
  const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ac.destination); o.start(t); o.stop(t + dur + 0.05);
}
function whoosh() {
  if (!ac) return;
  const len = ac.sampleRate * 1.6, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), t = ac.currentTime;
  src.buffer = buf; f.type = 'lowpass'; f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(3000, t + 1.4);
  g.gain.value = 0.5; src.connect(f).connect(g).connect(ac.destination); src.start();
}
const fanfare = () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => beep(f, 0.25, 'triangle', 0.22, i * 0.12));

// ---- confetti
const cv = document.getElementById('confetti'), cx = cv.getContext('2d');
let bits = [], raf = 0;
const size = () => { cv.width = innerWidth * devicePixelRatio; cv.height = innerHeight * devicePixelRatio; cx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0); };
size(); addEventListener('resize', size);
const COLORS = ['#ffd166', '#ff7a59', '#ff5fa2', '#8a5cf6', '#5b4bdb', '#34d6ff', '#1f9d6b'];
function burst(x, y, n = 160) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 9;
    bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 6, w: 6 + Math.random() * 6, h: 8 + Math.random() * 8,
      r: Math.random() * 6, vr: (Math.random() - .5) * .4, c: COLORS[i % COLORS.length], life: 0 });
  }
  if (!raf) raf = requestAnimationFrame(draw);
}
function draw() {
  cx.clearRect(0, 0, innerWidth, innerHeight);
  bits = bits.filter((b) => b.y < innerHeight + 40 && b.life < 400);
  for (const b of bits) {
    b.vy += 0.22; b.vx *= 0.99; b.x += b.vx; b.y += b.vy; b.r += b.vr; b.life++;
    cx.save(); cx.translate(b.x, b.y); cx.rotate(b.r); cx.fillStyle = b.c;
    cx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h * Math.abs(Math.cos(b.life / 8))); cx.restore();
  }
  raf = bits.length ? requestAnimationFrame(draw) : 0;
}

// ---- launch sequence
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const btn = document.getElementById('launch'), count = document.getElementById('count');
btn.addEventListener('click', async () => {
  btn.disabled = true;
  audio();
  document.getElementById('stage').classList.add('gone');
  for (const n of [3, 2, 1]) {
    count.innerHTML = `<span>${n}</span>`;
    beep(n === 1 ? 880 : 660, 0.18, 'square', 0.15);
    await wait(900);
  }
  count.innerHTML = '';
  whoosh();
  document.getElementById('rocket').classList.add('fly');
  document.body.classList.add('shake');
  await wait(1000);
  document.getElementById('flash').classList.add('on');
  burst(innerWidth / 2, innerHeight * 0.4, 200);
  setTimeout(() => burst(innerWidth * 0.2, innerHeight * 0.3, 90), 250);
  setTimeout(() => burst(innerWidth * 0.8, innerHeight * 0.3, 90), 450);
  fanfare();
  showModal();
});

function showModal() {
  const m = document.getElementById('modal');
  document.getElementById('m-date').textContent = '📅 Launched on ' + new Date().toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });
  m.classList.add('show'); m.setAttribute('aria-hidden', 'false');
  document.getElementById('enter').focus();
  // go to the site automatically after a short pause (can be cancelled)
  let left = 10;
  const r = document.getElementById('redirect');
  const tickText = () => { r.innerHTML = `Opening SOBO in ${left}s · <button type="button" id="stay">Stay here</button>`; document.getElementById('stay').onclick = () => { clearInterval(timer); r.textContent = ''; }; };
  tickText();
  const timer = setInterval(() => { left--; if (left <= 0) { clearInterval(timer); location.href = 'index.html'; } else tickText(); }, 1000);
  document.querySelector('.card').addEventListener('click', (e) => { if (!e.target.closest('a,button')) burst(e.clientX, e.clientY, 60); });
}
