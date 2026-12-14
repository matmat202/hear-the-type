// Hear the Type: a glyph's outline, traced once by arc length, is one period of a waveform.
// The x coordinate is the signal; its first H harmonics become a Web Audio PeriodicWave.
"use strict";

const H = 32;          // harmonics handed to the oscillator
const NOTE = 0.42;     // seconds per letter
const SERIF = ["serif", "noto"], SANS = ["sans", "ubuntu"];

// Fourier coefficients of one period of xs (integers in -1000..1000), in createPeriodicWave's
// convention: the oscillator plays sum_k real[k]cos(k·wt) + imag[k]sin(k·wt).
function harmonics(xs, n = H) {
  const M = xs.length, real = new Float32Array(n + 1), imag = new Float32Array(n + 1);
  for (let k = 1; k <= n; k++) {
    let re = 0, im = 0;
    for (let i = 0; i < M; i++) {
      const a = 2 * Math.PI * k * i / M;
      re += xs[i] * Math.cos(a); im += xs[i] * Math.sin(a);
    }
    real[k] = 2 * re / M / 1000; imag[k] = 2 * im / M / 1000;
  }
  return { real, imag };
}

// The page plays a glyph's x coordinate; this is the one place that choice is made.
function glyphWave(glyph) { return harmonics(glyph.x); }

// Harmonic magnitudes 1..n in dB relative to the loudest, floored: the same measure as
// outline.py's spectrum(), so the page's claim and the measurement cannot drift apart.
function spectrumDb(xs, n = 16, floor = -30) {
  const { real, imag } = harmonics(xs, n);
  const m = []; for (let k = 1; k <= n; k++) m.push(Math.hypot(real[k], imag[k]));
  const top = Math.max(...m) || 1;
  return m.map(v => Math.max(20 * Math.log10(v / top + 1e-12), floor));
}

// spectrumDb over what the oscillator actually receives.
function spectrumOf(glyph, n = 16, floor = -30) {
  const { real, imag } = glyphWave(glyph), m = [];
  for (let k = 1; k <= n; k++) m.push(Math.hypot(real[k], imag[k]));
  const top = Math.max(...m) || 1;
  return m.map(v => Math.max(20 * Math.log10(v / top + 1e-12), floor));
}

function distDb(a, b) {
  return Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length);
}

// Ear-test round: one serif and one sans voice, a letter both have, in random order.
function makeRound(chars, rand = Math.random) {
  const pick = a => a[Math.floor(rand() * a.length)];
  const letters = chars.replace(/[^a-z]/g, "");
  const serif = pick(SERIF), sans = pick(SANS), serifFirst = rand() < 0.5;
  return { ch: pick(letters), order: serifFirst ? [serif, sans] : [sans, serif], serifFirst };
}

// The ear test's answer to its own question: how often a coin would score at least `right` of
// `n`, exactly (the one-sided binomial tail at p = 1/2). Each term is C(n,k)/2^n, built as a
// running product so nothing overflows.
function chanceTail(right, n) {
  let term = Math.pow(0.5, n), tail = 0;   // C(n,0)/2^n
  for (let k = 0; k <= n; k++) {
    if (k >= right) tail += term;
    term = term * (n - k) / (k + 1);
  }
  return Math.min(1, tail);
}
const EAR_MIN = 5;   // the fewest rounds in which a perfect score is below 5% by luck (1/32)
function scoreLine(right, n) {
  const s = `Score ${right}/${n}.`;
  if (n < EAR_MIN) return `${s} ${EAR_MIN - n} more to tell your ears from luck.`;
  const p = chanceTail(right, n);
  const pct = p < 0.001 ? "under 0.1%" : p < 0.1 ? `${(p * 100).toFixed(1)}%` : `${Math.round(p * 100)}%`;
  return `${s} Pure guessing does at least this well ${pct} of the time` +
    (p < 0.05 ? ": that is your ears, not luck." : ".");
}

// The scope: a whole word as one frame of stereo sound. Left is x, right is y, so an
// oscilloscope in XY mode (or the canvas on this page, which reads the audio back) draws the
// word. Glyphs are set with the face's own advances, sizes and baseline; pen-up jumps take no
// time, and the n samples are spread evenly along the inked length, so the beam moves at one
// speed and every stroke is equally bright. Returns { L, R } in -0.9..0.9, plus the layout.
// What the scope draws for one character: a list of [glyph, dx, dy] parts and an advance.
// a-z, A-Z, 0-9 are one glyph; an accented letter is the parts its font composes it from
// (é is e plus an acute, as the font itself builds it); any other letter that decomposes
// (ǎ, ẽ) is drawn as its base letter rather than as a hole. null means a gap.
function glyphFor(voice, ch) {
  const g = voice.glyphs[ch];
  if (g) return { of: [[g, 0, 0]], adv: g.adv };
  const a = voice.accents && voice.accents[ch];
  if (a) return { of: a.of.map(([k, dx, dy]) => [voice.glyphs[k] || voice.parts[k], dx, dy]), adv: a.adv };
  const base = ch.normalize("NFD")[0];
  return base !== ch && voice.glyphs[base] ? glyphFor(voice, base) : null;
}

// One character as a single traced outline, for the one-letter player: the same shape as a
// shipped glyph ({x, y, up}, m points by arc length, normalised to -1000..1000). a-z etc. are
// returned as shipped; an accented letter strings its parts together in the font's own pen
// order (e's contours, a jump, then the acute's), which is the path outline.py traces for the
// font's composed glyph. As there, the wrap from the last point back to the first takes no time;
// each part's own last 1/256 (back to its contour's start) is dropped, which moved no measurement.
function letterGlyph(voice, ch, m = 256) {
  if (voice.glyphs[ch]) return voice.glyphs[ch];
  const g = glyphFor(voice, ch);
  if (!g) return null;
  // one piece, unmoved (ø, ß, or ǎ drawn as its a): already traced at full length, so use it
  if (g.of.length === 1 && !g.of[0][1] && !g.of[0][2]) return g.of[0][0];
  const P = [], pen = [];  // pen[i]: the segment from point i-1 to point i is a pen-up jump
  for (const [part, dx, dy] of g.of) {
    const up = new Set(part.up), M = part.x.length, at = i => [
      dx + part.cx + part.x[i] * part.k / 1000, dy + part.cy + part.y[i] * part.k / 1000];
    for (let i = 0; i < M; i++) {
      if (up.has(i)) continue;
      P.push(at(i)); pen.push(P.length === 1 ? false : (i === 0 || up.has(i - 1)));
    }
  }
  const seg = [0];
  for (let i = 1; i < P.length; i++) seg.push(seg[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  const x = [], y = [], up = [];
  for (let j = 0, i = 1; j < m; j++) {
    const s = seg[seg.length - 1] * j / m;
    while (i < seg.length - 1 && seg[i] <= s) i++;
    const t = seg[i] > seg[i - 1] ? (s - seg[i - 1]) / (seg[i] - seg[i - 1]) : 0;
    x.push(P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t); y.push(P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t);
    if (pen[i] && t > 0) up.push(j);
  }
  const mx = x.reduce((a, b) => a + b) / m, my = y.reduce((a, b) => a + b) / m;
  const k = Math.max(...x.map(v => Math.abs(v - mx)), ...y.map(v => Math.abs(v - my))) || 1;
  return { x: x.map(v => Math.round((v - mx) / k * 1000)), y: y.map(v => Math.round((v - my) / k * 1000)),
           up, cx: mx, cy: my, k, adv: g.adv };
}

function wordFrame(voice, text, n) {
  const paths = [];  // contours, each a list of [x, y] in font units
  const ink = (g, dx, dy) => {
    const up = new Set(g.up), M = g.x.length;
    let cur = [];
    for (let i = 0; i < M; i++) {
      if (up.has(i)) { if (cur.length > 1) paths.push(cur); cur = []; continue; }
      cur.push([dx + g.cx + g.x[i] * g.k / 1000, dy + g.cy + g.y[i] * g.k / 1000]);
    }
    if (cur.length > 1) { cur.push(cur[0]); paths.push(cur); }  // the outline wraps to its start
  };
  let pen = 0;
  for (const ch of text) {
    const g = glyphFor(voice, ch);
    if (!g) { pen += voice.upm * 0.3; continue; }  // a space or anything unknown is a gap
    for (const [part, dx, dy] of g.of) ink(part, pen + dx, dy);
    pen += g.adv;
  }
  const L = new Float32Array(n), R = new Float32Array(n);
  if (!paths.length) return { L, R, scale: 0 };
  // Centred on the ink left to right, on the face's ascent and descent up and down (so the
  // baseline holds still as you type), and scaled so neither leaves -0.9..0.9.
  let x0 = Infinity, x1 = -Infinity, y0 = voice.desc, y1 = voice.asc;  // desc is negative
  for (const c of paths) for (const [x, y] of c) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const scale = 1.8 / Math.max(x1 - x0, y1 - y0), ox = (x0 + x1) / 2, oy = (y0 + y1) / 2;
  const segs = [];  // [x0, y0, x1, y1, length]; jumps between contours are simply not segments
  let total = 0;
  for (const c of paths) for (let i = 1; i < c.length; i++) {
    const [x0, y0] = c[i - 1], [x1, y1] = c[i], d = Math.hypot(x1 - x0, y1 - y0);
    if (d > 0) { segs.push([x0, y0, x1, y1, d]); total += d; }
  }
  let si = 0, at = 0;  // at = inked length before segment si
  for (let j = 0; j < n; j++) {
    const s = total * j / n;
    while (si < segs.length - 1 && at + segs[si][4] <= s) at += segs[si++][4];
    const [x0, y0, x1, y1, d] = segs[si], t = Math.min(1, (s - at) / d);
    L[j] = (x0 + (x1 - x0) * t - ox) * scale;
    R[j] = (y0 + (y1 - y0) * t - oy) * scale;
  }
  return { L, R, scale, ox, oy };
}

// One refresh of a phosphor screen: the old picture fades, then the beam is drawn segment by
// segment, each as bright as the beam was slow there (a dot that lingers burns in, a jump
// between letters barely shows). L and R are the two channels, in -1..1.
function drawBeam(g2, L, R) {
  const W = g2.canvas.width, h = W / 2, B = 6, paths = Array.from({ length: B }, () => new Path2D());
  g2.globalCompositeOperation = "source-over";
  g2.fillStyle = "rgba(4,10,6,0.35)"; g2.fillRect(0, 0, W, W);
  let px = h + L[0] * h, py = h - R[0] * h;
  for (let i = 1; i < L.length; i++) {
    const x = h + L[i] * h, y = h - R[i] * h, d = Math.hypot(x - px, y - py);
    const v = 3 / (d + 1), b = Math.min(B - 1, Math.floor(B * v));
    if (v > 0.04) { paths[b].moveTo(px, py); paths[b].lineTo(x, y); }  // a jump is one sample: too fast to light
    px = x; py = y;
  }
  g2.globalCompositeOperation = "lighter"; g2.lineCap = "round";
  for (let b = 0; b < B; b++) {
    const a = (b + 1) / B;
    g2.strokeStyle = `rgba(90,255,150,${0.05 * a})`; g2.lineWidth = W / 60; g2.stroke(paths[b]);
    g2.strokeStyle = `rgba(170,255,200,${0.55 * a})`; g2.lineWidth = W / 320; g2.stroke(paths[b]);
  }
  g2.globalCompositeOperation = "source-over";
}

// An iPhone's ring/silent switch mutes Web Audio, because a bare AudioContext counts as
// "ambient" sound. Someone who pressed Start is asking for media, so ask for "playback", the
// kind iOS plays with the switch on silent. It has to happen before the AudioContext exists;
// where the Audio Session API is missing (everything but Safari, today) it does nothing.
function preferPlayback(nav) {
  if (nav && nav.audioSession) nav.audioSession.type = "playback";
}

// Read both channels from ONE render quantum. Two analyser reads are two calls, and the audio
// thread can move on between them, which pairs this moment's x with the next quantum's y and
// draws one scrambled frame. So: L, then R, then L again into spare; if the two L copies are
// identical nothing advanced in between and R belongs with L. False means skip this frame.
function readPair(aL, aR, bufL, bufR, spare) {
  aL.getFloatTimeDomainData(bufL); aR.getFloatTimeDomainData(bufR); aL.getFloatTimeDomainData(spare);
  for (let i = 0; i < bufL.length; i++) if (bufL[i] !== spare[i]) return false;
  return true;
}

// A share link carries the scope's word, voice and pitch, so someone can be sent "hear your name".
// Reading one is strict: an unknown voice key, or a `w` that is empty once truncated, is
// ignored rather than applied, so a hand-edited or stale link lands on the page's own defaults
// instead of an empty scope or a select showing nothing. Both directions truncate by code
// point at the word input's own maxlength, as wordFrame does.
const WORD_MAX = 12;

function shareParams(search, keys, rates, max = WORD_MAX) {
  const q = new URLSearchParams(search || ""), out = {};
  const w = q.get("w");
  if (w !== null) { const t = [...w].slice(0, max).join(""); if (t) out.word = t; }
  const f = q.get("f");
  if (f !== null && keys.indexOf(f) !== -1) out.voice = f;
  // `r` is the drawing rate, which the page calls the pitch. Out of the slider's range it is
  // IGNORED, not clamped, for the same reason an unknown voice key is: coercing it would hand
  // the recipient a screen the sender never had and say nothing about it.
  const r = q.get("r");
  if (r !== null && rates && /^[0-9]+$/.test(r)) {
    const v = +r;
    if (v >= rates.min && v <= rates.max) out.rate = v;
  }
  return out;
}

// The inverse: the word and voice on screen as a link back to this same page. An empty word
// carries no `w` at all, so the round trip is exact -- a link that said `w=` would come back as
// the default anyway, and emitting one would promise the recipient a screen they will not see.
function shareUrl(href, word, voice, rate, max = WORD_MAX) {
  const u = new URL(href);
  u.search = ""; u.hash = "";
  const t = [...String(word)].slice(0, max).join("");
  if (t) u.searchParams.set("w", t);
  u.searchParams.set("f", voice);
  u.searchParams.set("r", String(rate));
  return u.toString();
}

if (typeof module !== "undefined") {
  module.exports = { glyphFor, letterGlyph, glyphWave, harmonics, spectrumDb, spectrumOf, distDb, makeRound, chanceTail, scoreLine, EAR_MIN, wordFrame, drawBeam, preferPlayback, readPair, shareParams, shareUrl, H, SERIF, SANS, WORD_MAX };
} else {
  window.addEventListener("DOMContentLoaded", main);
}

// glyphs.json is ~450 KB: on a slow phone the controls would sit dead for seconds with nothing
// saying why, and a failed fetch used to leave the page on "…" for good. Say it is loading, keep
// the controls off until the letters arrive, and on failure say what went wrong with a retry.
async function loadGlyphs(note, retry, url = "glyphs.json") {
  for (;;) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`the server answered ${res.status}`);
      return await res.json();
    } catch (e) {
      note.firstChild.textContent = `Couldn't load the letters (${e && e.message || e}). ` +
        "Check your connection, then ";
      retry.hidden = false; retry.disabled = false;
      await new Promise((r) => retry.addEventListener("click", r, { once: true }));
      retry.hidden = true;
      note.firstChild.textContent = "Loading the letters (about 450 KB)… ";
    }
  }
}

async function main() {
  const off = [...document.querySelectorAll("button, select, input")].filter((e) => !e.disabled && e.id !== "retry");
  for (const e of off) e.disabled = true;
  const data = await loadGlyphs(document.getElementById("loadnote"), document.getElementById("retry"));
  for (const e of off) e.disabled = false;
  document.getElementById("loadnote").hidden = true;
  const voices = Object.fromEntries(data.voices.map(v => [v.key, v]));
  const $ = id => document.getElementById(id);
  const letter = (vkey, ch) => letterGlyph(voices[vkey], ch);  // null: a rest
  let ctx = null, waves = {}, drawTimer = null, score = { right: 0, n: 0 }, round = null;

  for (const sel of [$("voice"), $("va"), $("vb"), $("xyvoice")]) {
    for (const v of data.voices) sel.add(new Option(v.label, v.key));
  }
  // ?w=<word>&f=<voice>&r=<rate> sets the scope up before anything is drawn, so a shared link
  // opens on the sender's word, face and pitch rather than the defaults.
  const link = shareParams(location.search, data.voices.map(v => v.key),
                           { min: +$("rate").min, max: +$("rate").max });
  if (link.word) $("word").value = link.word;
  if (link.voice) $("xyvoice").value = link.voice;
  if (link.rate) { $("rate").value = String(link.rate); $("rateout").textContent = $("rate").value; }

  const c = data.claims;
  $("c-ss").textContent = `${c.serif_sans[0]}–${c.serif_sans[1]}%`;
  $("c-sans").textContent = `${c.sans_sans}%`;
  $("c-serif").textContent = `${c.serif_serif}%`;
  $("c-hi").textContent = `at least ${c.hi_ratio}×`;
  $("vb").value = "sans"; $("va").value = "serif";

  function audio() {
    if (!ctx) { preferPlayback(navigator); ctx = new AudioContext(); }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }
  function wave(vkey, ch) {
    const id = vkey + ch;
    if (!waves[id]) {
      const { real, imag } = glyphWave(letter(vkey, ch));
      waves[id] = audio().createPeriodicWave(real, imag);
    }
    return waves[id];
  }
  function note(vkey, ch, t0, dur = NOTE) {
    const c = audio(), o = c.createOscillator(), g = c.createGain();
    o.setPeriodicWave(wave(vkey, ch));
    o.frequency.value = +$("pitch").value;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.25, t0 + 0.02);
    g.gain.setValueAtTime(0.25, t0 + dur - 0.06);
    g.gain.linearRampToValueAtTime(0, t0 + dur);
    o.connect(g).connect(c.destination);
    o.start(t0); o.stop(t0 + dur + 0.01);
  }

  // Draw the outline with a dot travelling once round it per note: the dot is the waveform.
  function draw(canvas, vkey, ch, label) {
    const g2 = canvas.getContext("2d"), W = canvas.width, Hh = canvas.height;
    const gl = letter(vkey, ch);
    const up = new Set(gl.up), sc = Math.min(W, Hh) * 0.4 / 1000;
    const X = i => W / 2 + gl.x[i] * sc, Y = i => Hh / 2 - gl.y[i] * sc;
    const t0 = performance.now();
    const frame = () => {
      const f = ((performance.now() - t0) / 1000 / NOTE) % 1, at = Math.floor(f * gl.x.length);
      g2.clearRect(0, 0, W, Hh);
      g2.strokeStyle = "#999"; g2.lineWidth = 2; g2.beginPath();
      for (let i = 0; i < gl.x.length; i++) {
        if (i === 0 || up.has(i)) g2.moveTo(X(i), Y(i)); else g2.lineTo(X(i), Y(i));
      }
      g2.stroke();
      g2.fillStyle = "#c0392b"; g2.beginPath(); g2.arc(X(at), Y(at), 6, 0, 7); g2.fill();
      if (label) { g2.fillStyle = "#555"; g2.font = "14px sans-serif"; g2.fillText(label, 8, 18); }
    };
    frame();
    return setInterval(frame, 30);
  }
  function show(vkey, ch) {
    clearInterval(drawTimer);
    drawTimer = draw($("scope"), vkey, ch, voices[vkey].label + "  ·  " + ch);
  }

  $("play").onclick = () => {
    const v = $("voice").value, text = [...$("text").value.normalize("NFC")].slice(0, 40);
    const t = audio().currentTime + 0.05;
    text.forEach((ch, i) => {
      if (!letter(v, ch)) return;  // spaces and punctuation are rests
      note(v, ch, t + i * NOTE);
      setTimeout(() => show(v, ch), (t + i * NOTE - ctx.currentTime) * 1000);
    });
  };
  $("text").onkeydown = e => { if (e.key === "Enter") $("play").onclick(); };

  $("cmp").onclick = () => {
    const ch = [...$("cl").value.normalize("NFC")].find(c => letter("serif", c)) || "a";
    const t = audio().currentTime + 0.05, a = $("va").value, b = $("vb").value;
    note(a, ch, t, 0.8); note(b, ch, t + 1.0, 0.8);
    show(a, ch); setTimeout(() => show(b, ch), 1050);
    const d = distDb(spectrumOf(letter(a, ch)), spectrumOf(letter(b, ch)));
    $("cmpout").textContent = `“${ch}”: the two spectra differ by ${d.toFixed(1)} dB ` +
      (d > 3 ? "— usually audible." : "— probably too close to hear.");
  };

  function ask() {
    round = makeRound(data.chars);
    const t = audio().currentTime + 0.05;
    note(round.order[0], round.ch, t, 0.8); note(round.order[1], round.ch, t + 1.0, 0.8);
    $("ask").textContent = `Letter “${round.ch}”, two voices. Which one was the serif?`;
    $("first").disabled = $("second").disabled = false;
    $("verdict").textContent = "";
    clearInterval(drawTimer); $("scope").getContext("2d").clearRect(0, 0, 9999, 9999);
  }
  function answer(saidFirst) {
    if (!round) return;
    const right = saidFirst === round.serifFirst;
    score.n++; if (right) score.right++;
    $("first").disabled = $("second").disabled = true;
    $("verdict").textContent = (right ? "Right. " : "No. ") +
      `First: ${voices[round.order[0]].label}; second: ${voices[round.order[1]].label}. ` +
      scoreLine(score.right, score.n);
    show(round.order[round.serifFirst ? 0 : 1], round.ch);
    round = null;
  }
  $("new").onclick = ask;
  $("again").onclick = () => {
    if (!round) return;
    const t = audio().currentTime + 0.05;
    note(round.order[0], round.ch, t, 0.8); note(round.order[1], round.ch, t + 1.0, 0.8);
  };
  $("first").onclick = () => answer(true);
  $("second").onclick = () => answer(false);
  show("serif", "a");

  // The oscilloscope: the word's stereo frame loops in an AudioBuffer; two analysers read each
  // channel back and the screen is drawn from those samples, never from the glyph data.
  let xy = null;
  const bufL = new Float32Array(2048), bufR = new Float32Array(2048), spare = new Float32Array(2048), g2 = $("xy").getContext("2d");
  function frameNow(rate) {
    return wordFrame(voices[$("xyvoice").value], [...$("word").value].slice(0, WORD_MAX).join(""), rate);
  }
  function startScope() {
    const c = audio();
    if (!xy) {
      const split = c.createChannelSplitter(2), aL = c.createAnalyser(), aR = c.createAnalyser(), gain = c.createGain();
      aL.fftSize = aR.fftSize = 2048; gain.gain.value = 0.2;
      split.connect(aL, 0); split.connect(aR, 1); gain.connect(c.destination);
      xy = { split, aL, aR, gain, src: null };
    }
    const f = frameNow(Math.round(c.sampleRate / +$("rate").value));
    const b = c.createBuffer(2, f.L.length, c.sampleRate);
    b.copyToChannel(f.L, 0); b.copyToChannel(f.R, 1);
    const src = c.createBufferSource(); src.buffer = b; src.loop = true;
    src.connect(xy.split); src.connect(xy.gain);
    if (xy.src) xy.src.stop();
    src.start(); xy.src = src;
    window.__scope = { aL: xy.aL, aR: xy.aR, n: f.L.length };  // for test/shot.cjs: what the screen reads
    $("xyplay").textContent = "Stop";
    $("xynote").textContent = `${f.L.length} samples per drawing at ${c.sampleRate / 1000} kHz` +
      (f.scale ? "" : " — nothing to draw: try some letters or digits");
  }
  function stopScope() {
    if (xy && xy.src) { xy.src.stop(); xy.src = null; }
    $("xyplay").textContent = "Start";
    preview();
  }
  const live = () => xy && xy.src;
  function tick() {
    if (live() && readPair(xy.aL, xy.aR, bufL, bufR, spare)) drawBeam(g2, bufL, bufR);
    requestAnimationFrame(tick);
  }
  function preview() {  // before any sound: the same frame, drawn straight from the data, to show what Start will do
    if (live()) return;
    const f = frameNow(1600);
    for (let i = 0; i < 8; i++) drawBeam(g2, f.L, f.R);
  }
  $("xyplay").onclick = () => (live() ? stopScope() : startScope());
  // The link is shown as well as copied: a browser that refuses the clipboard (no permission,
  // or no secure context) must still leave something the sender can select by hand.
  $("share").onclick = async () => {
    const url = shareUrl(location.href, $("word").value, $("xyvoice").value, $("rate").value);
    let copied = false;
    try { await navigator.clipboard.writeText(url); copied = true; } catch (e) { copied = false; }
    $("sharenote").textContent = (copied ? "Link copied: " : "Copy this link: ") + url;
  };
  // Keep the address bar on the word, face and pitch, so the URL the browser itself offers --
  // copied from the bar, or handed to its share button -- is the same link Copy link gives.
  // replaceState, not pushState: otherwise every keystroke becomes a Back-button entry.
  //
  // DEBOUNCED, because the rate slider fires `input` continuously while it is dragged: a drag
  // from 30 to 240 is well over a hundred events in a second or two, and Safari throttles
  // replaceState to roughly 100 per 30 s and then drops the rest -- which would leave the bar
  // stale exactly when it had just been changed. One trailing call per idle 300 ms is enough;
  // the bar only has to be right by the time someone reaches for it.
  //
  // Not called on load: a plain visit keeps its clean URL rather than being rewritten to
  // ?w=Hello&f=serif&r=60, which nobody asked to share. The bar gains parameters only once
  // there is something on screen worth sending.
  let urlTimer = null;
  function syncUrl() {
    clearTimeout(urlTimer);
    urlTimer = setTimeout(() => {
      // shareUrl clears the search before setting its three, so repeated calls cannot accumulate.
      try { history.replaceState(null, "", shareUrl(location.href, $("word").value, $("xyvoice").value, $("rate").value)); }
      catch (e) { /* file:// forbids replaceState: the page still works, the bar just stops following */ }
    }, 300);
  }
  // The input stops taking keys at its maxlength without a word of why, so a long name just
  // stops growing. Say so the moment it is full, with the number read from the input itself.
  function wordFull() {
    const max = $("word").maxLength;
    $("wordmax").textContent = $("word").value.length >= max ? `${max} letters is the most the scope can draw clearly` : "";
  }
  wordFull();
  for (const id of ["word", "xyvoice", "rate"]) $(id).addEventListener("input", () => {
    $("rateout").textContent = $("rate").value;
    wordFull();
    $("sharenote").textContent = "";  // a shown link no longer matches the screen
    syncUrl();
    if (live()) startScope(); else preview();
  });
  preview();
  requestAnimationFrame(tick);
}
