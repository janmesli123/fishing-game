// Dawnwater — a quiet dawn fishing game. Hold to charge a cast, release to throw the
// bobber, wait for the bite, then reel against the fish's surges without snapping the
// line. Every catch is weighed, priced and written into the day's log; coins buy a
// better rod, richer bait and a lucky lure at the dockside shop.
//
// Controls: hold SPACE / mouse / touch to charge, release to cast; press again the
// instant the bobber dives; hold to reel, ease off when the tension needle runs red.
// L opens the catch log, B the shop, M mutes. A day lasts 150 seconds of dawn light.

import { SPECIES, RARITIES, rollFish } from './fish.js';
import { sfx, setMuted, isMuted } from './audio.js';

const W = 1280, H = 720;
const WATER_Y = 438;          // surface line
const DOCK_X = 318, DECK_Y = 462;
const ANGLER = { x: 238, y: DECK_Y };   // feet on the dock
const DAY_SECONDS = 150;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') || 1) >>> 0;
const shot = params.get('shot');

// Deterministic RNG so ?seed= replays the same lake (and screenshots are stable).
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = mulberry32(seed || 1);
const rand = (lo, hi) => lo + rng() * (hi - lo);

// ---------------------------------------------------------------- state
const G = {
  state: 'title',           // title|ready|charging|flying|waiting|bite|reeling|caught|panel|dayend
  t: 0,                     // scene clock (seconds)
  day: 1, dayT: 0,          // dawn progress
  coins: 0, caught: 0, escaped: 0, bestKg: 0,
  rod: 0, bait: 0, lure: 0, // upgrade levels 0..4
  log: [],                  // {species, kg, coins, day}
  power: 0, powerDir: 1,
  bobber: null,             // {x,y,vx,vy,landed}
  waitT: 0, biteAt: 0, nibbles: [],
  fish: null,               // the hooked / approaching fish
  tension: 0, progress: 0, surge: 0, surgeT: 0, reelTick: 0,
  card: null,               // catch card being shown
  panel: 'log',             // log|shop
  message: '', messageT: 0,
  held: false,
  ripples: [], particles: [],
  ambient: [],              // decorative fish shadows
};

for (let i = 0; i < 9; i++) {
  G.ambient.push({
    x: rand(360, 1240), y: rand(WATER_Y + 46, H - 60),
    dir: rng() < 0.5 ? -1 : 1, speed: rand(14, 34),
    len: rand(34, 74), phase: rand(0, 6.28), hue: [205, 45, 160, 330][i % 4],
  });
}
const reeds = [];
for (let i = 0; i < 46; i++) reeds.push({ x: rand(330, 1270), h: rand(26, 74), lean: rand(-7, 7), w: rand(2.5, 4.5) });
const stars = [];
for (let i = 0; i < 90; i++) stars.push({ x: rand(0, W), y: rand(0, 250), r: rand(0.6, 1.8), p: rand(0, 6.28) });
const pines = [];
for (let i = 0; i < 60; i++) pines.push({ x: i * 22 + rand(-6, 6), h: rand(34, 86) });

// ---------------------------------------------------------------- helpers
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

function say(text, secs = 2.6) { G.message = text; G.messageT = secs; }

function splash(x, y, n = 16, spread = 130) {
  for (let i = 0; i < n; i++) {
    G.particles.push({
      x, y, vx: rand(-spread, spread) * 0.55, vy: rand(-230, -70),
      life: rand(0.35, 0.8), r: rand(1.4, 3.4),
    });
  }
  G.ripples.push({ x, y: WATER_Y + 4, r: 6, life: 1 });
}

function rodTip() {
  // The rod bends with charge power and with line tension while reeling.
  const bend = G.state === 'charging' ? G.power * 0.5
    : G.state === 'reeling' ? 0.25 + G.tension / 160
    : G.state === 'waiting' || G.state === 'bite' ? 0.16 : 0.05;
  const sway = Math.sin(G.t * 1.3) * 3;
  return { x: ANGLER.x + 118 - bend * 46, y: ANGLER.y - 148 + bend * 52 + sway };
}

// ---------------------------------------------------------------- flow
function startDay() {
  G.dayT = 0;
  G.state = 'ready';
  G.bobber = null; G.fish = null; G.card = null;
  say(`Day ${G.day} — the lake is glass. Hold to cast.`, 3.2);
}

function beginCharge() {
  if (G.state !== 'ready') return;
  G.state = 'charging'; G.power = 0; G.powerDir = 1;
}

function releaseCast() {
  if (G.state !== 'charging') return;
  const tip = rodTip();
  const targetX = lerp(470, 1190, G.power);
  const flight = 0.85 + G.power * 0.55;
  G.bobber = {
    x: tip.x, y: tip.y,
    vx: (targetX - tip.x) / flight,
    vy: (WATER_Y - tip.y) / flight - 0.5 * 620 * flight,
    landed: false, t: 0,
  };
  G.state = 'flying';
  sfx.cast();
}

function landBobber() {
  G.bobber.landed = true;
  G.bobber.y = WATER_Y + 3;
  splash(G.bobber.x, WATER_Y, 12, 90);
  sfx.plop();
  G.state = 'waiting';
  // Better bait: fish find the bobber sooner.
  G.biteAt = rand(2.2, 6.5) * (1 - G.bait * 0.11);
  G.waitT = 0;
  G.nibbles = [];
  const nibCount = Math.floor(rand(0, 3));
  for (let i = 0; i < nibCount; i++) G.nibbles.push(G.biteAt * rand(0.3, 0.85));
  G.fish = rollFish(rng, G.bait);
  G.fish.x = clamp(G.bobber.x + rand(160, 320) * (rng() < 0.5 ? -1 : 1), 380, 1230);
  G.fish.y = WATER_Y + rand(70, 150);
}

function hookFish() {
  G.state = 'reeling';
  G.tension = 34; G.progress = 0; G.surge = 0;
  G.surgeT = rand(0.9, 1.8);
  splash(G.bobber.x, WATER_Y, 26, 170);
  sfx.splash();
  say('Hooked! Hold to reel — ease off in the red.', 2.2);
}

function missBite() {
  G.state = 'ready'; G.bobber = null; G.fish = null;
  say('Too slow — it spat the hook and drifted off.', 2.4);
}

function snapLine() {
  G.escaped++;
  G.state = 'ready'; G.bobber = null; G.fish = null;
  sfx.snap();
  say('The line snapped! A stronger rod would hold.', 2.6);
}

function landFish() {
  const f = G.fish;
  const coins = Math.round(f.coins * (1 + G.lure * 0.15));
  G.coins += coins; G.caught++;
  G.bestKg = Math.max(G.bestKg, f.kg);
  G.log.unshift({ species: f.species, kg: f.kg, coins, day: G.day });
  G.card = { ...f, coins };
  G.state = 'caught';
  splash(ANGLER.x + 150, WATER_Y, 30, 190);
  sfx.caught(f.species.rarity);
  setTimeout(() => sfx.coin(), 420);
}

const SHOP = [
  { key: 'rod',  name: 'Carbon Rod',   desc: 'Reels faster, line holds more tension', base: 60 },
  { key: 'bait', name: 'Rich Bait',    desc: 'Fish bite sooner, rarer species visit', base: 50 },
  { key: 'lure', name: 'Lucky Lure',   desc: 'Every catch sells for +15% more',      base: 70 },
];
const priceOf = (item) => Math.round(item.base * (1.9 ** G[item.key]));

function buy(i) {
  const item = SHOP[i];
  if (G[item.key] >= 4) { sfx.denied(); return; }
  const price = priceOf(item);
  if (G.coins < price) { sfx.denied(); say('Not enough coins yet — catch a few more.', 2); return; }
  G.coins -= price; G[item.key]++;
  sfx.buy();
  say(`${item.name} upgraded to Lv ${G[item.key]}.`, 2.2);
}

// ---------------------------------------------------------------- update
function update(dt) {
  G.t += dt;
  if (G.messageT > 0) G.messageT -= dt;

  for (const p of G.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 640 * dt; p.life -= dt; }
  G.particles = G.particles.filter((p) => p.life > 0 && p.y < WATER_Y + 26);
  for (const r of G.ripples) { r.r += 46 * dt; r.life -= dt * 0.7; }
  G.ripples = G.ripples.filter((r) => r.life > 0);

  for (const a of G.ambient) {
    a.x += a.dir * a.speed * dt;
    a.y += Math.sin(G.t * 0.9 + a.phase) * 6 * dt;
    if (a.x < 340) a.dir = 1;
    if (a.x > 1250) a.dir = -1;
  }

  if (!['title', 'panel', 'dayend'].includes(G.state)) {
    G.dayT += dt;
    if (G.dayT >= DAY_SECONDS && ['ready', 'charging'].includes(G.state)) {
      G.state = 'dayend'; G.bobber = null;
    }
  }

  switch (G.state) {
    case 'charging':
      G.power += G.powerDir * dt * 0.85;
      if (G.power >= 1) { G.power = 1; G.powerDir = -1; }
      if (G.power <= 0) { G.power = 0; G.powerDir = 1; }
      break;
    case 'flying': {
      const b = G.bobber;
      b.t += dt; b.x += b.vx * dt; b.y += b.vy * dt; b.vy += 620 * dt;
      if (b.y >= WATER_Y && b.vy > 0) landBobber();
      break;
    }
    case 'waiting': {
      G.waitT += dt;
      const b = G.bobber, f = G.fish;
      b.y = WATER_Y + 3 + Math.sin(G.t * 2.1) * 2.4;
      // The interested fish drifts in under the bobber.
      const k = clamp(G.waitT / G.biteAt, 0, 1);
      f.x = lerp(f.x, b.x + Math.sin(G.t * 1.7) * 26, dt * (0.25 + k * 1.5));
      f.y = lerp(f.y, WATER_Y + 44, dt * (0.2 + k));
      if (G.nibbles.length && G.waitT >= G.nibbles[0]) {
        G.nibbles.shift();
        G.ripples.push({ x: b.x, y: WATER_Y + 4, r: 4, life: 0.8 });
        sfx.nibble();
      }
      if (G.waitT >= G.biteAt) {
        G.state = 'bite'; G.waitT = 0;
        splash(b.x, WATER_Y, 18, 130);
        sfx.bite();
      }
      break;
    }
    case 'bite':
      G.waitT += dt;
      G.bobber.y = WATER_Y + 13 + Math.sin(G.t * 22) * 2;
      if (G.waitT > 0.85) missBite();   // the reaction window
      break;
    case 'reeling': {
      const f = G.fish, fight = f.species.fight;
      G.surgeT -= dt;
      if (G.surgeT <= 0) { G.surge = rand(0.5, 1.1); G.surgeT = rand(1.1, 2.4) / fight; }
      if (G.surge > 0) G.surge -= dt;
      const surging = G.surge > 0;
      if (G.held) {
        G.progress += dt * (0.16 + G.rod * 0.035) * (surging ? 0.35 : 1);
        G.tension += dt * (26 * fight + (surging ? 34 * fight : 0)) * (1 - G.rod * 0.09);
        G.reelTick -= dt;
        if (G.reelTick <= 0) { sfx.reel(); G.reelTick = 0.09; }
      } else {
        G.tension -= dt * 46;
        G.progress -= dt * (surging ? 0.05 * fight : 0.008);
      }
      G.tension = clamp(G.tension, 0, 108);
      G.progress = clamp(G.progress, 0, 1);
      // Fish position: pulled from the bobber toward the dock as progress grows,
      // thrashing near the surface.
      const startX = G.bobber.x;
      f.x = lerp(startX, ANGLER.x + 150, G.progress) + Math.sin(G.t * 9) * (surging ? 16 : 6);
      f.y = WATER_Y + 30 + Math.sin(G.t * 6.3) * 14 - G.progress * 16;
      if (rng() < dt * (surging ? 14 : 5)) splash(f.x, WATER_Y, 3, 80);
      if (G.tension >= 100) snapLine();
      else if (G.progress >= 1) landFish();
      break;
    }
    default: break;
  }
}

// ---------------------------------------------------------------- drawing
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawSky() {
  const dawn = clamp(G.dayT / DAY_SECONDS, 0, 1);
  const sky = ctx.createLinearGradient(0, 0, 0, WATER_Y);
  sky.addColorStop(0, '#232a4d');
  sky.addColorStop(0.45, '#4a4a7d');
  sky.addColorStop(0.78, '#c96f5a');
  sky.addColorStop(1, '#f2a65a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, WATER_Y);

  // Fading stars up top.
  for (const s of stars) {
    ctx.globalAlpha = (0.25 + 0.55 * Math.abs(Math.sin(G.t * 0.7 + s.p))) * (1 - dawn * 0.8);
    ctx.fillStyle = '#e8ecff';
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Sun climbing from the ridge as the day runs.
  const sunX = lerp(880, 1080, dawn), sunY = lerp(WATER_Y - 96, WATER_Y - 230, dawn);
  const glow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 190);
  glow.addColorStop(0, 'rgba(255,214,140,0.85)');
  glow.addColorStop(0.35, 'rgba(255,170,100,0.35)');
  glow.addColorStop(1, 'rgba(255,170,100,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(sunX - 200, sunY - 200, 400, 400);
  ctx.fillStyle = '#ffd98c';
  ctx.beginPath(); ctx.arc(sunX, sunY, 30, 0, 6.29); ctx.fill();

  // Mountain ridges, far then near.
  ridge(300, 120, '#3d4066', 0.9);
  ridge(356, 84, '#2c2f4e', 1.7);
  // Pine treeline.
  ctx.fillStyle = '#1d2138';
  for (const p of pines) {
    const base = WATER_Y + 2;
    ctx.beginPath();
    ctx.moveTo(p.x - p.h * 0.22, base);
    ctx.lineTo(p.x, base - p.h);
    ctx.lineTo(p.x + p.h * 0.22, base);
    ctx.closePath(); ctx.fill();
  }
}

function ridge(baseY, amp, color, freq) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, WATER_Y);
  for (let x = 0; x <= W; x += 16) {
    const y = baseY - Math.abs(Math.sin(x * 0.0016 * freq + freq * 3)) * amp
      - Math.sin(x * 0.004 * freq) * amp * 0.25;
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, WATER_Y);
  ctx.closePath(); ctx.fill();
}

function drawWater() {
  const g = ctx.createLinearGradient(0, WATER_Y, 0, H);
  g.addColorStop(0, '#e08a5c');
  g.addColorStop(0.12, '#7a5a72');
  g.addColorStop(0.4, '#2e4468');
  g.addColorStop(1, '#16233d');
  ctx.fillStyle = g;
  ctx.fillRect(0, WATER_Y, W, H - WATER_Y);

  // Sun glitter path.
  const dawn = clamp(G.dayT / DAY_SECONDS, 0, 1);
  const sunX = lerp(880, 1080, dawn);
  for (let i = 0; i < 70; i++) {
    const yy = WATER_Y + 8 + (i * 37 % 240);
    const spread = 26 + (yy - WATER_Y) * 0.55;
    const xx = sunX + Math.sin(i * 12.9898 + G.t * 1.6) * spread;
    ctx.globalAlpha = 0.10 + 0.16 * Math.abs(Math.sin(G.t * 2 + i));
    ctx.fillStyle = '#ffd98c';
    ctx.fillRect(xx - 14, yy, 28, 2.4);
  }
  ctx.globalAlpha = 1;

  // Ambient fish shadows.
  for (const a of G.ambient) drawFishShape(a.x, a.y, a.len, a.dir, `hsla(${a.hue},45%,26%,0.55)`, G.t * 6 + a.phase);

  // Wavelets.
  ctx.strokeStyle = 'rgba(255,220,180,0.20)';
  ctx.lineWidth = 1.6;
  for (let row = 0; row < 5; row++) {
    const y = WATER_Y + 16 + row * 44;
    ctx.beginPath();
    for (let x = 330; x <= W; x += 14) {
      const yy = y + Math.sin(x * 0.02 + G.t * 1.8 + row * 2.1) * 2.6;
      x === 330 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }

  // Reeds along the far bank.
  ctx.strokeStyle = '#22301f';
  for (const r of reeds) {
    ctx.lineWidth = r.w;
    ctx.beginPath();
    ctx.moveTo(r.x, WATER_Y + 26);
    ctx.quadraticCurveTo(r.x + r.lean * 0.4, WATER_Y + 26 - r.h * 0.6,
      r.x + r.lean + Math.sin(G.t * 1.1 + r.x) * 2.5, WATER_Y + 26 - r.h);
    ctx.stroke();
  }

  // Ripples.
  for (const r of G.ripples) {
    ctx.globalAlpha = Math.max(0, r.life) * 0.55;
    ctx.strokeStyle = '#ffe3c0';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r, r.r * 0.26, 0, 0, 6.29); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawFishShape(x, y, len, dir, color, wiggle = 0, belly = null) {
  const h = len * 0.34;
  const tailSwing = Math.sin(wiggle) * len * 0.10;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir, 1);
  ctx.fillStyle = color;
  // Tail.
  ctx.beginPath();
  ctx.moveTo(-len * 0.42, 0);
  ctx.lineTo(-len * 0.72, -h * 0.85 + tailSwing);
  ctx.lineTo(-len * 0.66, tailSwing * 0.4);
  ctx.lineTo(-len * 0.72, h * 0.85 + tailSwing);
  ctx.closePath(); ctx.fill();
  // Body.
  ctx.beginPath();
  ctx.moveTo(-len * 0.48, 0);
  ctx.quadraticCurveTo(-len * 0.1, -h, len * 0.34, -h * 0.42);
  ctx.quadraticCurveTo(len * 0.55, 0, len * 0.34, h * 0.42);
  ctx.quadraticCurveTo(-len * 0.1, h, -len * 0.48, 0);
  ctx.fill();
  // Dorsal fin.
  ctx.beginPath();
  ctx.moveTo(-len * 0.12, -h * 0.72);
  ctx.quadraticCurveTo(len * 0.05, -h * 1.35, len * 0.2, -h * 0.55);
  ctx.closePath(); ctx.fill();
  if (belly) {
    ctx.fillStyle = belly;
    ctx.beginPath();
    ctx.ellipse(len * 0.05, h * 0.34, len * 0.34, h * 0.42, 0, 0, 6.29);
    ctx.fill();
  }
  // Eye + gill.
  ctx.fillStyle = 'rgba(10,14,24,0.9)';
  ctx.beginPath(); ctx.arc(len * 0.36, -h * 0.14, Math.max(2, len * 0.045), 0, 6.29); ctx.fill();
  ctx.strokeStyle = 'rgba(10,14,24,0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(len * 0.22, 0, h * 0.62, -1.1, 1.1); ctx.stroke();
  ctx.restore();
}

function drawDockAndAngler() {
  // Dock planks + posts.
  ctx.fillStyle = '#4a3423';
  ctx.fillRect(0, DECK_Y, DOCK_X, 14);
  ctx.fillStyle = '#5d422c';
  for (let x = 6; x < DOCK_X; x += 34) ctx.fillRect(x, DECK_Y, 28, 14);
  ctx.fillStyle = '#3a281a';
  ctx.fillRect(38, DECK_Y + 12, 16, 120);
  ctx.fillRect(258, DECK_Y + 12, 16, 132);
  // Bucket + lantern on the dock.
  ctx.fillStyle = '#7a4a2e';
  ctx.beginPath();
  ctx.moveTo(96, DECK_Y); ctx.lineTo(102, DECK_Y - 34); ctx.lineTo(134, DECK_Y - 34); ctx.lineTo(140, DECK_Y);
  ctx.closePath(); ctx.fill();
  const flicker = 0.75 + Math.sin(G.t * 11) * 0.12 + Math.sin(G.t * 23) * 0.08;
  const lg = ctx.createRadialGradient(66, DECK_Y - 30, 4, 66, DECK_Y - 30, 74);
  lg.addColorStop(0, `rgba(255,196,110,${0.55 * flicker})`);
  lg.addColorStop(1, 'rgba(255,196,110,0)');
  ctx.fillStyle = lg;
  ctx.fillRect(0, DECK_Y - 110, 150, 150);
  ctx.fillStyle = '#2b2118';
  ctx.fillRect(56, DECK_Y - 46, 20, 30);
  ctx.fillStyle = '#ffcf87';
  ctx.fillRect(60, DECK_Y - 41, 12, 18);

  // Angler silhouette: hat, coat, legs, arm to the rod grip.
  const ax = ANGLER.x, ay = ANGLER.y;
  const lean = G.state === 'charging' ? -G.power * 7
    : G.state === 'reeling' ? 5 + G.tension * 0.05 : 0;
  ctx.strokeStyle = '#171a2b';
  ctx.fillStyle = '#171a2b';
  ctx.lineWidth = 13; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(ax - 4, ay); ctx.lineTo(ax + lean * 0.4, ay - 58); ctx.stroke(); // back leg
  ctx.beginPath(); ctx.moveTo(ax + 16, ay); ctx.lineTo(ax + 8 + lean * 0.4, ay - 58); ctx.stroke(); // front leg
  ctx.lineWidth = 19;
  ctx.beginPath(); ctx.moveTo(ax + 2 + lean * 0.4, ay - 54); ctx.lineTo(ax + 10 + lean, ay - 112); ctx.stroke(); // torso
  ctx.beginPath(); ctx.arc(ax + 14 + lean, ay - 128, 14, 0, 6.29); ctx.fill(); // head
  ctx.beginPath(); // hat brim + crown
  ctx.ellipse(ax + 14 + lean, ay - 138, 26, 6, -0.06, 0, 6.29); ctx.fill();
  ctx.fillRect(ax + 2 + lean, ay - 156, 24, 18);
  const grip = { x: ax + 44 + lean, y: ay - 96 };
  ctx.lineWidth = 11;
  ctx.beginPath(); ctx.moveTo(ax + 10 + lean, ay - 106); ctx.lineTo(grip.x, grip.y); ctx.stroke(); // arm

  // Rod: quadratic curve from grip through a control point to the tip.
  const tip = rodTip();
  const ctrl = { x: (grip.x + tip.x) / 2 + 14, y: (grip.y + tip.y) / 2 - 34 };
  ctx.strokeStyle = '#241a12';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.moveTo(grip.x - 16, grip.y + 12);
  ctx.quadraticCurveTo(ctrl.x, ctrl.y, tip.x, tip.y);
  ctx.stroke();
  ctx.fillStyle = '#c9a24d';
  ctx.beginPath(); ctx.arc(grip.x, grip.y + 8, 7, 0, 6.29); ctx.fill(); // reel

  // Line to the bobber / fish.
  let lineEnd = null;
  if (G.bobber && ['flying', 'waiting', 'bite'].includes(G.state)) lineEnd = G.bobber;
  else if (G.state === 'reeling' && G.fish) lineEnd = { x: G.fish.x, y: Math.min(G.fish.y, WATER_Y + 6) };
  if (lineEnd) {
    const sag = G.state === 'reeling' ? 4 : 46;
    ctx.strokeStyle = 'rgba(240,244,255,0.75)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.quadraticCurveTo((tip.x + lineEnd.x) / 2, Math.max(tip.y, lineEnd.y) + sag, lineEnd.x, lineEnd.y);
    ctx.stroke();
  }
}

function drawBobberAndFish() {
  if (G.fish && ['waiting', 'bite', 'reeling'].includes(G.state)) {
    const f = G.fish;
    const len = 64 * f.species.len;
    const dir = G.state === 'reeling' ? -1 : (f.x < (G.bobber?.x ?? f.x) ? 1 : -1);
    const alpha = G.state === 'waiting' ? 0.5 : 0.92;
    drawFishShape(f.x, f.y, len, dir,
      `hsla(${f.species.hue},62%,${G.state === 'waiting' ? 30 : 52}%,${alpha})`,
      G.t * (G.state === 'reeling' ? 16 : 7), `hsla(${f.species.hue},70%,78%,${alpha * 0.8})`);
  }
  if (G.bobber && ['flying', 'waiting', 'bite'].includes(G.state)) {
    const b = G.bobber;
    ctx.fillStyle = '#f4f1e8';
    ctx.beginPath(); ctx.arc(b.x, b.y, 8, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#d8452e';
    ctx.beginPath(); ctx.arc(b.x, b.y, 8, Math.PI, 6.29); ctx.fill();
    ctx.fillRect(b.x - 1.5, b.y - 17, 3, 10);
    ctx.fillStyle = '#ffd98c';
    ctx.beginPath(); ctx.arc(b.x, b.y - 18, 3.4, 0, 6.29); ctx.fill();
  }
  if (G.state === 'bite' && G.bobber) {
    const b = G.bobber;
    const pop = 1 + Math.sin(G.t * 18) * 0.12;
    ctx.save();
    ctx.translate(b.x, b.y - 58);
    ctx.scale(pop, pop);
    ctx.fillStyle = '#ffd23e';
    ctx.strokeStyle = '#7a4a00';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 21, 0, 6.29); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#5a3400';
    ctx.font = '900 30px Georgia, serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('!', 0, 2);
    ctx.restore();
  }
  // Splash particles.
  ctx.fillStyle = 'rgba(230,242,255,0.9)';
  for (const p of G.particles) {
    ctx.globalAlpha = clamp(p.life * 1.6, 0, 0.95);
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function panel(x, y, w, h, alpha = 0.88) {
  ctx.fillStyle = `rgba(16,20,36,${alpha})`;
  roundRect(x, y, w, h, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,217,140,0.35)';
  ctx.lineWidth = 1.5;
  roundRect(x, y, w, h, 14); ctx.stroke();
}

function text(str, x, y, { size = 20, color = '#f2ead8', align = 'left', weight = 600, font = 'Georgia, serif' } = {}) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}

function drawHUD() {
  panel(18, 16, 430, 58, 0.72);
  // Coin.
  ctx.fillStyle = '#f2c14e';
  ctx.beginPath(); ctx.arc(48, 45, 13, 0, 6.29); ctx.fill();
  ctx.fillStyle = '#8a5f10';
  ctx.font = '900 15px Georgia, serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('¢', 48, 46);
  text(`${G.coins}`, 70, 45, { size: 24, weight: 800 });
  // Caught counter.
  drawFishShape(168, 45, 40, 1, '#8fd0e8', G.t * 5);
  text(`× ${G.caught} caught`, 196, 45, { size: 21, weight: 700 });
  text(`Day ${G.day}`, 418, 45, { size: 21, align: 'right', color: '#ffd98c', weight: 800 });

  // Dawn progress bar.
  panel(880, 16, 382, 58, 0.72);
  text('dawn', 904, 45, { size: 17, color: '#b8c4ce' });
  const bx = 962, bw = 252;
  const grad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
  grad.addColorStop(0, '#3d4066'); grad.addColorStop(0.6, '#c96f5a'); grad.addColorStop(1, '#ffd98c');
  ctx.fillStyle = grad;
  roundRect(bx, 36, bw, 16, 8); ctx.fill();
  const px = bx + clamp(G.dayT / DAY_SECONDS, 0, 1) * bw;
  ctx.fillStyle = '#fff3d6';
  ctx.beginPath(); ctx.arc(px, 44, 11, 0, 6.29); ctx.fill();
  ctx.strokeStyle = '#c96f5a'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(px, 44, 11, 0, 6.29); ctx.stroke();

  // Gear levels + hints, bottom left.
  panel(18, H - 52, 560, 38, 0.62);
  text(`Rod Lv${G.rod}   Bait Lv${G.bait}   Lure Lv${G.lure}      L log · B shop · M ${isMuted() ? 'unmute' : 'mute'}`,
    36, H - 33, { size: 17, color: '#cfd8e6' });

  if (G.messageT > 0 && G.message) {
    ctx.globalAlpha = clamp(G.messageT, 0, 1);
    text(G.message, W / 2, 108, { size: 27, align: 'center', weight: 800, color: '#fff3d6' });
    ctx.globalAlpha = 1;
  }
}

function drawPower() {
  const x = ANGLER.x + 60, y = ANGLER.y - 210, w = 240, h = 22;
  panel(x - 14, y - 34, w + 28, 74, 0.85);
  text('CAST POWER', x, y - 16, { size: 15, color: '#ffd98c', weight: 800 });
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(x, y, w, h, 10); ctx.fill();
  const grad = ctx.createLinearGradient(x, 0, x + w, 0);
  grad.addColorStop(0, '#7fd08c'); grad.addColorStop(0.65, '#f2c14e'); grad.addColorStop(1, '#d8452e');
  ctx.fillStyle = grad;
  roundRect(x, y, Math.max(14, w * G.power), h, 10); ctx.fill();
  // Sweet spot marker: deep water holds the rarer fish.
  ctx.fillStyle = '#fff3d6';
  ctx.fillRect(x + w * 0.72 - 1.5, y - 5, 3, h + 10);
  text('deep', x + w * 0.72, y + h + 13, { size: 13, align: 'center', color: '#b8c4ce' });
}

function drawReelMeters() {
  const x = 430, y = 128, w = 560;
  panel(x - 18, y - 40, w + 36, 118, 0.85);
  text('LINE TENSION', x, y - 20, { size: 15, color: '#ffd98c', weight: 800 });
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(x, y, w, 20, 9); ctx.fill();
  const grad = ctx.createLinearGradient(x, 0, x + w, 0);
  grad.addColorStop(0, '#7fd08c'); grad.addColorStop(0.62, '#f2c14e'); grad.addColorStop(0.85, '#e07b39'); grad.addColorStop(1, '#d8452e');
  ctx.fillStyle = grad;
  roundRect(x, y, Math.max(12, w * clamp(G.tension, 0, 100) / 100), 20, 9); ctx.fill();
  if (G.surge > 0) text('IT SURGES — EASE OFF!', x + w, y - 20, { size: 16, align: 'right', color: '#ff9d7a', weight: 900 });
  text('REEL-IN', x, y + 42, { size: 15, color: '#ffd98c', weight: 800 });
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  roundRect(x, y + 56, w, 16, 8); ctx.fill();
  ctx.fillStyle = '#8fd0e8';
  roundRect(x, y + 56, Math.max(10, w * G.progress), 16, 8); ctx.fill();
  drawFishShape(x + w * G.progress, y + 64, 34, 1, '#dff3ff', G.t * 14);
}

function drawCatchCard() {
  const c = G.card, sp = c.species, rar = RARITIES[sp.rarity];
  ctx.fillStyle = 'rgba(10,12,24,0.45)';
  ctx.fillRect(0, 0, W, H);
  const x = W / 2 - 300, y = 118, w = 600, h = 440;
  panel(x, y, w, h, 0.94);
  ctx.strokeStyle = rar.color; ctx.lineWidth = 3;
  roundRect(x, y, w, h, 14); ctx.stroke();
  text('CAUGHT!', W / 2, y + 46, { size: 34, align: 'center', weight: 900, color: '#ffd98c' });
  // The fish, big and proud, with a soft halo.
  const halo = ctx.createRadialGradient(W / 2, y + 178, 10, W / 2, y + 178, 210);
  halo.addColorStop(0, `hsla(${sp.hue},80%,65%,0.4)`);
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(x, y + 60, w, 250);
  const bob = Math.sin(G.t * 2.4) * 7;
  drawFishShape(W / 2, y + 182 + bob, 330 * sp.len, 1,
    `hsl(${sp.hue},64%,54%)`, G.t * 7, `hsl(${sp.hue},75%,82%)`);
  text(sp.name, W / 2, y + 296, { size: 38, align: 'center', weight: 900 });
  text(`${'★'.repeat(rar.stars)} ${rar.name}`, W / 2, y + 334, { size: 21, align: 'center', color: rar.color, weight: 800 });
  text(`${c.kg.toFixed(2)} kg      +${c.coins} coins`, W / 2, y + 372, { size: 26, align: 'center', weight: 800, color: '#f2c14e' });
  text(sp.blurb, W / 2, y + 406, { size: 17, align: 'center', color: '#b8c4ce', weight: 500 });
  text('press SPACE / click to cast again', W / 2, y + h + 34, { size: 18, align: 'center', color: '#fff3d6' });
}

function drawPanel() {
  ctx.fillStyle = 'rgba(10,12,24,0.55)';
  ctx.fillRect(0, 0, W, H);
  const x = W / 2 - 380, y = 84, w = 760, h = 552;
  panel(x, y, w, h, 0.96);
  // Tabs.
  for (const [i, tab] of ['log', 'shop'].entries()) {
    const tx = x + 36 + i * 190;
    ctx.fillStyle = G.panel === tab ? 'rgba(242,193,78,0.22)' : 'rgba(255,255,255,0.06)';
    roundRect(tx, y + 24, 172, 46, 10); ctx.fill();
    text(tab === 'log' ? 'Catch Log' : 'Dock Shop', tx + 86, y + 47,
      { size: 21, align: 'center', weight: 800, color: G.panel === tab ? '#ffd98c' : '#b8c4ce' });
  }
  text(`¢ ${G.coins}`, x + w - 36, y + 47, { size: 24, align: 'right', weight: 900, color: '#f2c14e' });

  if (G.panel === 'log') {
    const totalKg = G.log.reduce((a, e) => a + e.kg, 0);
    const totalCoins = G.log.reduce((a, e) => a + e.coins, 0);
    text(`${G.caught} caught · ${totalKg.toFixed(1)} kg total · ${totalCoins} coins earned · best ${G.bestKg.toFixed(2)} kg · ${G.escaped} got away`,
      x + 36, y + 102, { size: 19, color: '#cfd8e6' });
    if (!G.log.length) text('Nothing yet — the first cast is waiting.', x + 36, y + 160, { size: 20, color: '#8a97a8' });
    G.log.slice(0, 8).forEach((e, i) => {
      const ry = y + 142 + i * 40;
      const rar = RARITIES[e.species.rarity];
      drawFishShape(x + 74, ry, 52 * e.species.len, 1, `hsl(${e.species.hue},62%,54%)`, i * 2);
      text(e.species.name, x + 128, ry, { size: 20, weight: 700 });
      text(`${'★'.repeat(rar.stars)} ${rar.name}`, x + 372, ry, { size: 16, color: rar.color, weight: 800 });
      text(`${e.kg.toFixed(2)} kg`, x + 512, ry, { size: 19, color: '#cfd8e6' });
      text(`+${e.coins}¢`, x + 618, ry, { size: 19, color: '#f2c14e', weight: 800 });
      text(`day ${e.day}`, x + w - 36, ry, { size: 15, align: 'right', color: '#8a97a8' });
    });
    // Species checklist.
    const seen = new Set(G.log.map((e) => e.species.name));
    text(`Species found ${seen.size} / ${SPECIES.length}:`, x + 36, y + h - 78, { size: 17, color: '#ffd98c', weight: 800 });
    text(SPECIES.map((s) => (seen.has(s.name) ? s.name : '???')).join(' · '),
      x + 36, y + h - 46, { size: 16, color: '#b8c4ce', weight: 500 });
  } else {
    SHOP.forEach((item, i) => {
      const ry = y + 128 + i * 118;
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      roundRect(x + 36, ry - 44, w - 72, 100, 12); ctx.fill();
      text(`${i + 1}. ${item.name}`, x + 62, ry - 16, { size: 25, weight: 900 });
      text(item.desc, x + 62, ry + 18, { size: 17, color: '#b8c4ce', weight: 500 });
      // Level pips.
      for (let p = 0; p < 4; p++) {
        ctx.fillStyle = p < G[item.key] ? '#f2c14e' : 'rgba(255,255,255,0.16)';
        ctx.beginPath(); ctx.arc(x + 420 + p * 30, ry - 14, 10, 0, 6.29); ctx.fill();
      }
      const maxed = G[item.key] >= 4;
      text(maxed ? 'MAX' : `¢ ${priceOf(item)}`, x + w - 62, ry - 14,
        { size: 26, align: 'right', weight: 900, color: maxed ? '#7fd08c' : (G.coins >= priceOf(item) ? '#f2c14e' : '#8a97a8') });
      text(maxed ? 'fully upgraded' : `press ${i + 1} to buy`, x + w - 62, ry + 18,
        { size: 15, align: 'right', color: '#8a97a8', weight: 500 });
    });
    text('Coins come from every catch — rarer fish, richer mornings.', x + 36, y + h - 40, { size: 17, color: '#b8c4ce', weight: 500 });
  }
  text('L log · B shop · ESC back to the dock', W / 2, y + h + 32, { size: 17, align: 'center', color: '#fff3d6' });
}

function drawTitle() {
  ctx.fillStyle = 'rgba(10,12,24,0.34)';
  ctx.fillRect(0, 0, W, H);
  text('DAWNWATER', W / 2, 196, { size: 96, align: 'center', weight: 900, color: '#fff3d6' });
  text('a quiet fishing game', W / 2, 258, { size: 30, align: 'center', color: '#ffd98c', weight: 600 });
  const lines = [
    'Hold SPACE / mouse to charge your cast — release to throw.',
    'When the bobber dives and the ! pops, press fast to hook.',
    'Hold to reel, ease off when the tension runs red or the line snaps.',
    'Weigh every catch, fill the log, spend coins at the dock shop.',
  ];
  lines.forEach((l, i) => text(l, W / 2, 338 + i * 36, { size: 21, align: 'center', color: '#e8ecff', weight: 500 }));
  const pulse = 0.72 + Math.sin(G.t * 3.2) * 0.28;
  ctx.globalAlpha = pulse;
  text('press SPACE or click to start day 1', W / 2, 540, { size: 26, align: 'center', weight: 900, color: '#ffd98c' });
  ctx.globalAlpha = 1;
}

function drawDayEnd() {
  ctx.fillStyle = 'rgba(10,12,24,0.55)';
  ctx.fillRect(0, 0, W, H);
  const x = W / 2 - 320, y = 150, w = 640, h = 400;
  panel(x, y, w, h, 0.96);
  text(`Day ${G.day} — the sun is up`, W / 2, y + 58, { size: 36, align: 'center', weight: 900, color: '#ffd98c' });
  const today = G.log.filter((e) => e.day === G.day);
  const kg = today.reduce((a, e) => a + e.kg, 0);
  const coins = today.reduce((a, e) => a + e.coins, 0);
  const best = today.reduce((a, e) => (e.kg > (a?.kg || 0) ? e : a), null);
  const rows = [
    ['Fish caught today', `${today.length}`],
    ['Total weight', `${kg.toFixed(1)} kg`],
    ['Coins earned', `${coins}`],
    ['Best of the day', best ? `${best.species.name} · ${best.kg.toFixed(2)} kg` : '—'],
    ['Coin purse', `¢ ${G.coins}`],
  ];
  rows.forEach(([k, v], i) => {
    text(k, x + 70, y + 138 + i * 44, { size: 21, color: '#b8c4ce' });
    text(v, x + w - 70, y + 138 + i * 44, { size: 22, align: 'right', weight: 800 });
  });
  text('press SPACE / click for the next dawn', W / 2, y + h + 36, { size: 19, align: 'center', color: '#fff3d6' });
}

function draw() {
  drawSky();
  drawWater();
  drawBobberAndFish();
  drawDockAndAngler();
  if (G.state === 'title') { drawTitle(); return; }
  drawHUD();
  if (G.state === 'charging') drawPower();
  if (G.state === 'reeling') drawReelMeters();
  if (G.state === 'caught' && G.card) drawCatchCard();
  if (G.state === 'panel') drawPanel();
  if (G.state === 'dayend') drawDayEnd();
  if (G.state === 'ready' && G.messageT <= 0) {
    text('hold to cast', ANGLER.x + 120, ANGLER.y - 196, { size: 19, align: 'center', color: 'rgba(255,243,214,0.85)', weight: 700 });
  }
}

// ---------------------------------------------------------------- input
function press() {
  if (G.held) return;
  G.held = true;
  switch (G.state) {
    case 'title': startDay(); break;
    case 'ready': beginCharge(); break;
    case 'bite': hookFish(); break;
    case 'caught': G.card = null; G.state = 'ready'; G.bobber = null; G.fish = null; break;
    case 'dayend': G.day++; startDay(); break;
    default: break;
  }
}
function release() {
  G.held = false;
  if (G.state === 'charging') releaseCast();
}

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === ' ' || k === 'enter') { e.preventDefault(); press(); }
  else if (k === 'l' && !['title', 'dayend'].includes(G.state)) {
    G.state = G.state === 'panel' && G.panel === 'log' ? 'ready' : 'panel'; G.panel = 'log';
  } else if (k === 'b' && !['title', 'dayend'].includes(G.state)) {
    G.state = G.state === 'panel' && G.panel === 'shop' ? 'ready' : 'panel'; G.panel = 'shop';
  } else if (k === 'escape' && G.state === 'panel') G.state = 'ready';
  else if (k === 'm') setMuted(!isMuted());
  else if (G.state === 'panel' && G.panel === 'shop' && ['1', '2', '3'].includes(k)) buy(Number(k) - 1);
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ' || e.key === 'Enter') release();
});
canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); press(); });
window.addEventListener('pointerup', release);

// ---------------------------------------------------------------- shot presets
// ?shot=title|cast|bite|catch|log&seed=N renders one frozen, representative frame so
// screenshots are real renders of the game's own code at a known state.
function preset(name) {
  G.dayT = 34; // mid-dawn light
  if (name === 'title') { G.state = 'title'; G.t = 2.4; return; }
  G.coins = 186; G.caught = 7; G.rod = 1; G.bait = 1; G.bestKg = 3.41;
  const demo = [
    [SPECIES[3], 1.86, 64], [SPECIES[0], 0.54, 9], [SPECIES[5], 1.72, 128],
    [SPECIES[2], 2.63, 31], [SPECIES[1], 0.92, 16], [SPECIES[4], 3.41, 88], [SPECIES[0], 0.38, 6],
  ];
  G.log = demo.map(([species, kg, coins]) => ({ species, kg, coins, day: 1 }));
  if (name === 'cast') {
    G.state = 'waiting'; G.t = 5.2;
    G.bobber = { x: 905, y: WATER_Y + 4, landed: true };
    G.fish = { species: SPECIES[3], kg: 1.9, coins: 66, x: 828, y: WATER_Y + 52 };
    G.ripples.push({ x: 905, y: WATER_Y + 6, r: 26, life: 0.8 }, { x: 905, y: WATER_Y + 6, r: 52, life: 0.5 });
    say('Something is circling the bobber…', 9);
  } else if (name === 'bite') {
    G.state = 'reeling'; G.t = 7.8; G.held = true;
    G.bobber = { x: 940, y: WATER_Y + 10, landed: true };
    G.fish = { species: SPECIES[6], kg: 5.8, coins: 319, x: 862, y: WATER_Y + 26 };
    G.tension = 71; G.progress = 0.42; G.surge = 0.6;
    for (let i = 0; i < 22; i++) {
      G.particles.push({ x: 862 + rand(-40, 40), y: WATER_Y - rand(0, 46), vx: rand(-60, 60), vy: rand(-160, -40), life: 0.7, r: rand(1.6, 3.4) });
    }
    G.ripples.push({ x: 862, y: WATER_Y + 6, r: 44, life: 0.85 });
  } else if (name === 'catch') {
    G.state = 'caught'; G.t = 3.1;
    G.card = { species: SPECIES[5], kg: 2.34, coins: 172 };
    G.caught = 8; G.coins = 358;
  } else if (name === 'log') {
    G.state = 'panel'; G.panel = 'log'; G.t = 4.4;
  }
}

if (shot) {
  preset(shot);
  draw();
  // One more frame after fonts settle, then stop: a still, honest render.
  requestAnimationFrame(() => draw());
} else {
  let last = performance.now();
  const frame = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
