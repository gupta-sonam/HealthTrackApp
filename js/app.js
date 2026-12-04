import { FOODS, EXERCISES } from './foods.js';
import {
  ACTIVITY, MEALS, KCAL_PER_KG, dateKey, parseKey, addDays, daysBetween,
  targets, bmr, bmi, bmiCategory, daySummary, verdict, computeStreak, exerciseKcal,
  searchFoods, parseFoodText, foodToEntry, fmtMult, generateWeekPlan, planDayKcal,
  shoppingList, weightTrend, CYCLE_PHASES, cycleStats, cycleInfo, cycleAdjust,
} from './logic.js';
import {
  EQUIPMENT, EQUIP_PRESETS, MUSCLES, GYM_EX, INTENSITY, exById, available, cardioKcal,
  setCount, estimateMinutes, volumeKg, workoutKcal, fmtSet,
} from './gym.js';
import { analyzeFood, prepareImage, friendlyError, PROVIDERS, aiConfig, aiReady } from './ai.js';

// =====================================================================
// State
// =====================================================================
const LS_KEY = 'healthtrack.v1';
const DEFAULT = () => ({
  v: 2,
  profile: null,
  days: {},
  weights: [],
  periods: [], // menstrual cycle: logged period start dates (YYYY-MM-DD)
  gymCustom: [], // user-created gym exercises
  plan: null,
  custom: [],
  favorites: [],
  recents: [],
  streak: { freezes: 0, frozen: [], awardedAt: 0, lastCheck: null, celebrated: null },
  flags: {},
  shopDone: [],
  settings: { provider: 'anthropic', keys: {}, models: {}, baseUrl: '', theme: 'auto' },
});

let S = load();
const ui = {
  view: 'today',
  date: dateKey(),
  planDay: (new Date().getDay() + 6) % 7,
  showShop: false,
  onb: null,
  sheet: null,
};

function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return DEFAULT();
    return migrate(JSON.parse(raw));
  } catch { return DEFAULT(); }
}
// Upgrades never drop data: missing fields get defaults, existing days, weights and streak stay as they are.
function migrate(d) {
  const base = DEFAULT();
  const s = { ...base, ...d, v: base.v, streak: { ...base.streak, ...d.streak }, settings: migrateSettings({ ...base.settings, ...d.settings }) };
  if (s.profile) {
    s.profile.stepGoal ??= 8000;
    s.profile.cycle ??= { on: false, len: 28, period: 5, hc: false };
    s.profile.train ??= 'gym';
    s.profile.equip ??= [...EQUIP_PRESETS[s.profile.train]?.equip || EQUIP_PRESETS.gym.equip];
  }
  return s;
}
// v1 stored a single Claude key as settings.apiKey/model — move it into the per-provider maps.
function migrateSettings(st) {
  st.keys = { ...(st.keys || {}) }; st.models = { ...(st.models || {}) };
  if (st.apiKey) { st.keys.anthropic ||= st.apiKey; if (st.model) st.models.anthropic ||= st.model; }
  delete st.apiKey; delete st.model;
  return st;
}
function save() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(S)); }
  catch (e) { toast('Storage full — export & clear old photos in Settings.'); }
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => dateKey();
const $ = (sel) => document.querySelector(sel);
const fmt = (n) => Math.round(n).toLocaleString();

function getDay(k = ui.date, create = false) {
  if (!S.days[k] && create) S.days[k] = { food: [], ex: [], steps: 0, water: 0 };
  return S.days[k] || { food: [], ex: [], steps: 0, water: 0 };
}

function weightOn(k = ui.date) {
  let w = S.profile?.weightKg;
  for (const e of S.weights) { if (e.date <= k) w = e.kg; else break; }
  return w;
}

// ---------- optional modules: steps, cycle ----------
const stepsOn = () => (S.profile?.stepGoal || 0) > 0;
const cycleOn = () => S.profile?.sex === 'female' && !!S.profile?.cycle?.on;
function cycleFor(k = ui.date) {
  if (!cycleOn()) return null;
  return cycleInfo(S.periods, S.profile.cycle, k);
}
/** Day-specific target adjustment (currently: menstrual cycle). */
function adjFor(k = ui.date) {
  const info = cycleFor(k);
  if (!info) return null;
  return cycleAdjust(info, bmr({ ...S.profile, weightKg: weightOn(k) }), S.profile.cycle.hc);
}
const tgtFor = (k = ui.date) => targets(S.profile, weightOn(k), adjFor(k));
const sumFor = (k = ui.date) => daySummary(getDay(k), S.profile, weightOn(k), adjFor(k));

const imperial = () => S.profile?.units === 'imperial';
const kgToDisp = (kg) => (imperial() ? kg * 2.20462 : kg);
const dispToKg = (v) => (imperial() ? v / 2.20462 : v);
const wUnit = () => (imperial() ? 'lb' : 'kg');
const fmtW = (kg) => `${kgToDisp(kg).toFixed(1)} ${wUnit()}`;
const fmtWt = (kg) => `${+kgToDisp(kg).toFixed(1)} ${wUnit()}`; // lifting weight, no trailing .0
const fmtW0 = (kg) => `${fmt(kgToDisp(kg))} ${wUnit()}`; // training volume

// =====================================================================
// Theme / toast / celebrations
// =====================================================================
function applyTheme() {
  const t = S.settings.theme;
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}

let toastTimer;
function toast(msg) {
  document.querySelectorAll('.toast').forEach((n) => n.remove());
  const n = document.createElement('div');
  n.className = 'toast'; n.textContent = msg;
  document.body.appendChild(n);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => n.remove(), 2600);
}

function confetti() {
  const colors = ['#f97316', '#22c55e', '#2563eb', '#e11d48', '#facc15'];
  for (let i = 0; i < 60; i++) {
    const c = document.createElement('div');
    c.className = 'confetti';
    c.style.left = Math.random() * 100 + 'vw';
    c.style.background = colors[i % colors.length];
    c.style.animationDuration = 1.5 + Math.random() * 1.8 + 's';
    c.style.animationDelay = Math.random() * 0.4 + 's';
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 4000);
  }
}

function celebrate(emoji, big, title, text) {
  const n = document.createElement('div');
  n.className = 'celebrate';
  n.innerHTML = `<div class="box"><div class="e">${emoji}</div>${big ? `<div class="n">${big}</div>` : ''}
    <h2 style="margin:6px 0">${esc(title)}</h2><p class="muted">${esc(text)}</p>
    <button class="btn" style="margin-top:10px">Keep going</button></div>`;
  n.addEventListener('click', (e) => { if (e.target === n || e.target.tagName === 'BUTTON') n.remove(); });
  document.body.appendChild(n);
  confetti();
  if (navigator.vibrate) navigator.vibrate([40, 40, 80]);
}

// =====================================================================
// Streak management
// =====================================================================
function streakInfo() { return computeStreak(S.days, S.streak.frozen); }

/** Once per day: use streak freezes to cover missed days, if available. */
function applyFreezes() {
  const t = today();
  if (S.streak.lastCheck === t) return;
  S.streak.lastCheck = t;
  const active = Object.keys(S.days).filter((k) => S.days[k].food?.length && k < t).sort();
  const covered = [...active, ...S.streak.frozen].sort();
  const last = covered[covered.length - 1];
  if (!last) return save();
  const gap = daysBetween(last, addDays(t, -1)); // missed days before today
  if (gap > 0 && gap <= S.streak.freezes) {
    for (let i = 1; i <= gap; i++) S.streak.frozen.push(addDays(last, i));
    S.streak.freezes -= gap;
    setTimeout(() => toast(`🧊 ${gap} streak freeze${gap > 1 ? 's' : ''} used — your streak is safe!`), 600);
  }
  save();
}

/** Called after food is logged; handles daily streak celebration and freeze awards. */
function afterFoodLogged(dateK) {
  if (dateK !== today()) return;
  const st = streakInfo();
  if (S.streak.celebrated === today()) return;
  S.streak.celebrated = today();
  let extra = '';
  if (st.current > 0 && st.current % 7 === 0 && S.streak.awardedAt !== st.current && S.streak.freezes < 2) {
    S.streak.freezes += 1;
    S.streak.awardedAt = st.current;
    extra = ' You earned a 🧊 streak freeze!';
  }
  save();
  const milestones = { 1: 'Streak started!', 3: '3 days strong!', 7: 'One full week!', 14: 'Two weeks!', 30: 'A whole month!', 50: '50 days!', 100: 'Legendary 100!', 365: 'One year!' };
  const title = milestones[st.current] || `${st.current} day streak!`;
  setTimeout(() => celebrate('🔥', st.current, title, `You logged today — come back tomorrow to keep the flame alive.${extra}`), 250);
}

// =====================================================================
// Badges
// =====================================================================
function computeBadges() {
  const st = streakInfo();
  const days = Object.entries(S.days);
  const t = (k) => tgtFor(k);
  const any = (fn) => days.some(([k, d]) => fn(d, k));
  const count = (fn) => days.filter(([k, d]) => fn(d, k)).length;
  const onTrackDays = count((d, k) => d.food?.length && sumFor(k).onTrack && k < today());
  const workouts = days.flatMap(([, d]) => (d.ex || []).filter((x) => x.kind === 'workout'));
  return [
    { e: '🥇', n: 'First log', on: any((d) => d.food?.length) },
    { e: '🔥', n: '3-day streak', on: st.longest >= 3 },
    { e: '⚡', n: '7-day streak', on: st.longest >= 7 },
    { e: '🏆', n: '30-day streak', on: st.longest >= 30 },
    { e: '👑', n: '100 days', on: st.longest >= 100 },
    { e: '👟', n: '10k steps', on: any((d) => d.steps >= 10000) },
    { e: '💧', n: 'Hydrated', on: any((d, k) => d.water * 250 >= t(k).waterMl) },
    { e: '💪', n: 'Protein hit', on: any((d, k) => d.food?.reduce((a, x) => a + (x.p || 0), 0) >= t(k).protein) },
    { e: '🎯', n: '7 on-track days', on: onTrackDays >= 7 },
    { e: '🏋️', n: '10 workouts', on: days.reduce((a, [, d]) => a + (d.ex?.length || 0), 0) >= 10 },
    { e: '🦾', n: '10 t lifted', on: workouts.reduce((a, x) => a + (x.vol || 0), 0) >= 10000 },
    { e: '🗓️', n: 'Cycle synced', on: S.periods.length >= 2 },
    { e: '⚖️', n: '5 weigh-ins', on: S.weights.length >= 5 },
    { e: '📸', n: 'AI snap', on: !!S.flags.photo },
    { e: '📅', n: 'Planner', on: !!S.plan },
    { e: '🧊', n: 'Freeze saved', on: S.streak.frozen.length > 0 },
    { e: '🌱', n: 'Goal reached', on: goalReached() },
    { e: '🧮', n: '100 items', on: days.reduce((a, [, d]) => a + (d.food?.length || 0), 0) >= 100 },
  ];
}
function goalReached() {
  const p = S.profile; if (!p || p.goal === 'maintain' || !p.targetWeight) return false;
  const w = weightOn(today());
  return p.goal === 'lose' ? w <= p.targetWeight : w >= p.targetWeight;
}

// =====================================================================
// Rendering — shell
// =====================================================================
function render() {
  applyTheme();
  const root = $('#app');
  if (!S.profile || ui.onb) { root.innerHTML = renderOnboarding(); $('#fab').classList.add('hidden'); $('#nav').classList.add('hidden'); return; }
  $('#nav').classList.remove('hidden');
  $('#fab').classList.toggle('hidden', !['today', 'food'].includes(ui.view));
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === ui.view));
  const views = { today: renderToday, food: renderFood, activity: renderActivity, plan: renderPlan, progress: renderProgress };
  root.innerHTML = renderTopbar() + views[ui.view]();
}

function renderTopbar() {
  const st = streakInfo();
  const titles = { today: 'Today', food: 'Food log', activity: 'Activity', plan: 'Meal plan', progress: 'Progress' };
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  return `<header class="topbar">
    <div><div class="hi">${greet}, ${esc(S.profile.name || 'there')}</div><h1>${titles[ui.view]}</h1></div>
    <div class="top-actions">
      <button class="streak-pill ${st.todayDone ? '' : 'cold'}" data-a="nav" data-view="progress" title="Streak">🔥 <span class="num">${st.current}</span></button>
      <button class="icon-btn" data-a="settings" aria-label="Settings">⚙️</button>
    </div>
  </header>`;
}

function renderDateNav() {
  const t = today();
  const diff = daysBetween(ui.date, t);
  const label = diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : parseKey(ui.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  return `<div class="datenav">
    <button data-a="date" data-d="-1" aria-label="Previous day">‹</button>
    <button class="label" data-a="date-today" style="width:auto;padding:0 14px;box-shadow:none;background:transparent">${label}</button>
    <button data-a="date" data-d="1" ${diff <= 0 ? 'disabled' : ''} aria-label="Next day">›</button>
  </div>`;
}

// =====================================================================
// Today
// =====================================================================
function ringSvg(frac, color, size = 168) {
  const r = size / 2 - 12, c = 2 * Math.PI * r;
  const off = c * (1 - Math.max(0, Math.min(1, frac)));
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--card-2)" stroke-width="14"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${off}" style="transition:stroke-dashoffset .6s"/></svg>`;
}

function renderToday() {
  const d = getDay();
  const w = weightOn();
  const s = sumFor();
  const isToday = ui.date === today();
  const v = verdict(s, S.profile, isToday);
  const cyc = cycleFor();
  const over = s.remaining < 0;
  const ringColor = over ? 'var(--red)' : S.profile.goal === 'gain' && s.eaten < s.budget * 0.9 ? 'var(--accent)' : 'var(--brand)';
  const max = Math.max(s.maintenance, s.eaten, s.budget) * 1.15;
  const pct = (x) => Math.min(100, (x / max) * 100);
  const fillColor = { deficit: 'var(--blue)', maintenance: 'var(--brand)', surplus: 'var(--accent)' }[s.status];

  return `${renderDateNav()}
  <section class="card">
    <div class="hero">
      <div class="side"><div class="v num">${fmt(s.eaten)}</div><div class="l">Eaten</div></div>
      <div class="ring">${ringSvg(s.eaten / s.budget, ringColor)}
        <div class="inner"><div><div class="big num" style="color:${over ? 'var(--red)' : 'inherit'}">${fmt(Math.abs(s.remaining))}</div>
        <div class="lbl">${over ? 'kcal over' : S.profile.goal === 'gain' ? 'kcal to go' : 'kcal left'}</div></div></div>
      </div>
      <div class="side"><div class="v num">${fmt(s.burnedExtra)}</div><div class="l">Burned extra</div></div>
    </div>
    <div class="equation">
      <span>Goal <b>${fmt(s.t.goal)}</b></span><span>+</span>
      <span>Exercise <b>${fmt(Math.round(s.burnedExtra * (S.profile.eatBack ?? 50) / 100))}</b></span><span>−</span>
      <span>Food <b>${fmt(s.eaten)}</b></span><span>=</span><span><b>${fmt(s.remaining)}</b></span>
    </div>
  </section>

  <section class="card status ${v.tone}">
    <span class="badge ${s.logged ? s.status : 'none'}">${s.logged ? { deficit: '⬇ DEFICIT', maintenance: '⚖ MAINTENANCE', surplus: '⬆ SURPLUS' }[s.status] : 'NO DATA'}</span>
    <h3>${esc(v.title)}</h3>
    <div class="small muted">${esc(v.text)}</div>
    ${v.advice ? `<div class="small" style="margin-top:6px;font-weight:600">${esc(v.advice)}</div>` : ''}
    <div class="balance-bar">
      <div class="fill" style="width:${pct(s.eaten)}%;background:${fillColor}"></div>
      <div class="mark" style="left:${pct(s.budget)}%;opacity:.35"></div>
      <div class="mark" style="left:${pct(s.maintenance)}%"></div>
    </div>
    <div class="balance-legend"><span>Intake ${fmt(s.eaten)}</span><span>Target ${fmt(s.budget)} · Maint. ${fmt(s.maintenance)}</span></div>
    <div class="tiny muted" style="margin-top:6px">Maintenance today = base ${fmt(s.t.tdee)}${s.t.cycleKcal ? ` (incl. +${fmt(s.t.cycleKcal)} ${CYCLE_PHASES[cyc.phase].icon} cycle)` : ''} + extra activity ${fmt(s.burnedExtra)}</div>
  </section>

  ${renderCycleCard(cyc, s)}

  <section class="card">
    <div class="card-head"><h3>Macros</h3><span class="tiny muted">target for ${S.profile.goal === 'lose' ? 'fat loss' : S.profile.goal === 'gain' ? 'muscle gain' : 'maintenance'}</span></div>
    ${macroBar('Protein', s.protein, s.t.protein, 'var(--protein)')}
    ${macroBar('Carbs', s.carbs, s.t.carbs, 'var(--carbs)')}
    ${macroBar('Fat', s.fat, s.t.fat, 'var(--fat)')}
  </section>

  <div class="grid2" style="margin-bottom:14px">
    ${stepsOn() ? `<div class="tile">
      <div class="ico">👟</div><button class="plus" data-a="steps-sheet" aria-label="Add steps">+</button>
      <div class="v num">${fmt(s.steps)}</div><div class="l">of ${fmt(S.profile.stepGoal)} steps · ~${fmt(s.stepKcalTotal)} kcal</div>
      <div class="bar"><span style="width:${Math.min(100, (s.steps / S.profile.stepGoal) * 100)}%;background:var(--brand)"></span></div>
    </div>` : weekWorkoutTile()}
    <div class="tile">
      <div class="ico">🏋️</div><button class="plus" data-a="${S.profile.train === 'none' ? 'ex-sheet' : 'wk-new'}" aria-label="Add workout">+</button>
      <div class="v num">${fmt(s.exKcal)}</div><div class="l">kcal · ${d.ex?.length || 0} workout${(d.ex?.length || 0) === 1 ? '' : 's'}</div>
      <div class="bar"><span style="width:${Math.min(100, (s.exKcal / 400) * 100)}%;background:var(--accent)"></span></div>
    </div>
    <div class="tile">
      <div class="ico">💧</div>
      <div class="v num">${((d.water || 0) * 0.25).toFixed(2).replace(/\.?0+$/, '')} L</div><div class="l">of ${(s.t.waterMl / 1000).toFixed(1)} L water</div>
      <div class="water-glasses">${Array.from({ length: Math.max(8, Math.ceil(s.t.waterMl / 250)) }, (_, i) =>
        `<button class="${i < (d.water || 0) ? 'full' : ''}" data-a="water" data-i="${i}" aria-label="Glass ${i + 1}"></button>`).join('')}</div>
    </div>
    <div class="tile">
      <div class="ico">⚖️</div><button class="plus" data-a="weight-sheet" aria-label="Log weight">+</button>
      <div class="v num">${fmtW(w)}</div><div class="l">BMI ${bmi(w, S.profile.heightCm).toFixed(1)} · ${bmiCategory(bmi(w, S.profile.heightCm))}</div>
      ${S.profile.goal !== 'maintain' && S.profile.targetWeight ? `<div class="tiny muted" style="margin-top:6px">${goalReached() ? '🎉 Goal reached!' : `${fmtW(Math.abs(w - S.profile.targetWeight))} to goal`}</div>` : ''}
      ${cyc?.waterRetention ? '<div class="tiny" style="margin-top:4px;color:var(--cycle)">💧 Water-retention days: the scale may read 0.5–2 kg high.</div>' : ''}
    </div>
  </div>

  <section class="card">
    <div class="card-head"><h3>Meals</h3><button class="btn sm secondary" data-a="nav" data-view="food">Details</button></div>
    ${MEALS.map((m) => {
      const items = (d.food || []).filter((x) => x.meal === m.id);
      const k = items.reduce((a, x) => a + x.kcal, 0);
      const tgt = Math.round(s.t.goal * m.share);
      return `<div class="meal"><div class="meal-head">
        <div><div class="t">${m.icon} ${m.label}</div><div class="tiny muted">${items.length ? esc(items.map((x) => x.name).slice(0, 3).join(', ')) + (items.length > 3 ? '…' : '') : `Suggested ~${fmt(tgt)} kcal`}</div></div>
        <div class="row"><b class="num">${fmt(k)}</b><button class="add-btn" data-a="add" data-meal="${m.id}">+</button></div>
      </div></div>`;
    }).join('')}
  </section>

  ${renderStreakCard()}
  ${renderTips(s, d, isToday)}`;
}

function macroBar(label, val, tgt, color) {
  return `<div class="macro"><div class="top"><span>${label}</span><span class="num"><b>${fmt(val)}</b> / ${fmt(tgt)} g</span></div>
    <div class="bar"><span style="width:${Math.min(100, (val / Math.max(1, tgt)) * 100)}%;background:${color}"></span></div></div>`;
}

function weekWorkoutTile() {
  const t = today();
  const start = addDays(t, -((new Date().getDay() + 6) % 7));
  let n = 0, kcal = 0, min = 0;
  for (let i = 0; i < 7; i++) for (const x of S.days[addDays(start, i)]?.ex || []) { n++; kcal += x.kcal || 0; min += x.min || 0; }
  return `<div class="tile">
    <div class="ico">📆</div>
    <div class="v num">${n}</div><div class="l">workout${n === 1 ? '' : 's'} this week · ${fmt(min)} min · ${fmt(kcal)} kcal</div>
    <div class="bar"><span style="width:${Math.min(100, (n / 4) * 100)}%;background:var(--accent)"></span></div>
  </div>`;
}

function renderCycleCard(cyc, s) {
  if (!cycleOn()) return '';
  const isToday = ui.date === today();
  if (!cyc || !cyc.phase) {
    const msg = !cyc ? 'Log the first day of your last period so targets can follow your cycle.'
      : `It's been ${cyc.day - 1} days since your last logged period. Log a new start to keep predictions accurate.`;
    return `<section class="card cycle-card"><div class="card-head"><h3>🌸 Cycle</h3>
      <button class="btn sm" data-a="period-start">${isToday ? 'Period started today' : 'Period started this day'}</button></div>
      <div class="small muted">${msg}</div>
      <button class="btn sm ghost" data-a="period-sheet" style="margin-top:8px">Pick another date</button></section>`;
  }
  const ph = CYCLE_PHASES[cyc.phase];
  const hc = S.profile.cycle.hc;
  const segs = [
    ['menstrual', cyc.period], ['follicular', cyc.ovDay - 2 - cyc.period], ['ovulation', 3],
    ['luteal', cyc.len - 5 - (cyc.ovDay + 1)], ['pms', 5],
  ].filter(([, n]) => n > 0);
  const pos = Math.min(100, ((cyc.day - 0.5) / cyc.len) * 100);
  const next = cyc.overdue ? `Period expected ${-cyc.daysToNext} day${cyc.daysToNext === -1 ? '' : 's'} ago`
    : cyc.daysToNext === 0 ? 'Period expected today' : `Next period in ~${cyc.daysToNext} day${cyc.daysToNext === 1 ? '' : 's'}`;
  const adj = [];
  if (s.t.cycleKcal) adj.push(`+${fmt(s.t.cycleKcal)} kcal`);
  if (!hc && ph.protein) adj.push('+protein');
  if (!hc && ph.waterMl) adj.push(`+${ph.waterMl} ml water`);
  return `<section class="card cycle-card" style="--ph:${ph.color}">
    <div class="card-head"><h3>${ph.icon} Day ${cyc.day} · ${esc(ph.label)}</h3><span class="tiny muted">${next}</span></div>
    <div class="cycle-bar">${segs.map(([k, n]) => `<span style="flex:${n};background:${CYCLE_PHASES[k].color}" title="${CYCLE_PHASES[k].label}"></span>`).join('')}
      <i style="left:${pos}%"></i></div>
    <div class="small" style="margin-top:10px">${esc(ph.body)}</div>
    ${hc ? '<div class="tiny muted" style="margin-top:6px">Hormonal contraception: hormone swings are mostly flattened, so targets are not adjusted.</div>'
      : adj.length ? `<div class="small" style="margin-top:6px"><b>Today's targets:</b> ${adj.join(' · ')} for the higher resting burn.</div>`
      : '<div class="tiny muted" style="margin-top:6px">No calorie adjustment in this phase.</div>'}
    <details style="margin-top:8px"><summary class="small bold">Food &amp; training tips</summary>
      <div class="small" style="margin-top:6px">🍽️ ${esc(ph.food)}</div>
      <div class="small" style="margin-top:6px">🏋️ ${esc(ph.train)}</div></details>
    <div class="btn-row" style="margin-top:10px">
      ${cyc.phase === 'menstrual' && cyc.day <= 2 ? '' : `<button class="btn sm secondary" data-a="period-start">🩸 Period started ${isToday ? 'today' : 'this day'}</button>`}
      <button class="btn sm ghost" data-a="period-sheet">Edit dates</button></div>
  </section>`;
}

function renderStreakCard() {
  const st = streakInfo();
  const t = today();
  const start = addDays(t, -((new Date().getDay() + 6) % 7)); // Monday
  const dots = Array.from({ length: 7 }, (_, i) => {
    const k = addDays(start, i);
    const done = S.days[k]?.food?.length > 0;
    const fz = S.streak.frozen.includes(k);
    return `<div><div class="d">${'MTWTFSS'[i]}</div><div class="dot ${done ? 'done' : fz ? 'frozen' : ''} ${k === t ? 'today' : ''}">${done ? '✓' : fz ? '🧊' : ''}</div></div>`;
  }).join('');
  const msg = st.todayDone ? 'Today is done — see you tomorrow!' : st.current ? 'Log a meal today to keep your streak!' : 'Log a meal to start a streak.';
  return `<section class="card">
    <div class="streak-big">
      <div class="flame ${st.todayDone ? '' : 'cold'}">🔥</div>
      <div><div class="n num">${st.current} day${st.current === 1 ? '' : 's'}</div><div class="small muted">${msg}</div></div>
      <div style="margin-left:auto;text-align:right;white-space:nowrap" class="small"><div title="Streak freezes">🧊 ${S.streak.freezes}/2</div><div class="tiny muted">Best ${st.longest}</div></div>
    </div>
    <div class="week-dots">${dots}</div>
  </section>`;
}

function renderTips(s, d, isToday) {
  const tips = [];
  const hr = new Date().getHours();
  if (!s.logged) tips.push(['📝', 'Log your first meal — even a rough estimate beats nothing.']);
  if (s.logged && s.protein < s.t.protein * 0.5 && (!isToday || hr >= 15)) tips.push(['💪', `Protein is low (${s.protein}/${s.t.protein} g). Add eggs, paneer, dal, curd, chicken or a whey shake.`]);
  const cyc = cycleFor();
  if (cyc?.phase === 'pms' && isToday) tips.push(['🌧️', 'Pre-period days: cravings and bloating are normal. Plan a portioned treat instead of fighting hunger all day.']);
  if (cyc?.phase === 'menstrual' && isToday) tips.push(['🩸', 'On your period: add iron-rich foods (dal, spinach, eggs, meat) with vitamin C, and train by feel.']);
  if (S.profile.goal === 'lose' && s.remaining < 0) {
    tips.push(stepsOn()
      ? ['🚶', `You're ${fmt(-s.remaining)} kcal over. A ${Math.round(-s.remaining / (0.0005 * weightOn() || 1) / 100) * 100} step walk would cover it.`]
      : ['🏋️', `You're ${fmt(-s.remaining)} kcal over. About ${Math.max(10, Math.round(-s.remaining / (5 * weightOn() / 60) / 5) * 5)} min of moderate training would cover it.`]);
  }
  if (S.profile.goal === 'gain' && isToday && hr >= 17 && s.remaining > 400) tips.push(['🥜', `${fmt(s.remaining)} kcal to go. Calorie-dense options: nuts, peanut butter, banana shake, paneer, ghee on rotis.`]);
  if (isToday && (d.water || 0) * 250 < s.t.waterMl / 2 && hr >= 14) tips.push(['💧', 'Drink up — you\'re under half your water goal.']);
  if (stepsOn() && isToday && s.steps < S.profile.stepGoal / 2 && hr >= 17) tips.push(['👟', `${fmt(S.profile.stepGoal - s.steps)} steps left to hit your goal. A 20-min walk ≈ 2,000 steps.`]);
  if (s.t.floored) tips.push(['ℹ️', 'Your target was raised to a safe minimum. Consider a slower rate of loss.']);
  if (!tips.length) tips.push(['✨', 'Great balance today. Consistency beats perfection!']);
  return `<section class="card"><h3>Coach tips</h3>${tips.slice(0, 3).map(([e, t]) => `<div class="row" style="align-items:flex-start;margin-bottom:8px"><span>${e}</span><span class="small">${esc(t)}</span></div>`).join('')}</section>`;
}

// =====================================================================
// Food log
// =====================================================================
function renderFood() {
  const d = getDay();
  const s = sumFor();
  const y = getDay(addDays(ui.date, -1));
  return `${renderDateNav()}
  <section class="card">
    <div class="grid3 center">
      <div class="stat"><div class="v num">${fmt(s.eaten)}</div><div class="l">Eaten</div></div>
      <div class="stat"><div class="v num" style="color:${s.remaining < 0 ? 'var(--red)' : 'var(--brand)'}">${fmt(s.remaining)}</div><div class="l">Remaining</div></div>
      <div class="stat"><div class="v num">${fmt(s.budget)}</div><div class="l">Target</div></div>
    </div>
    <div class="row tiny muted" style="justify-content:center;margin-top:10px;gap:14px">
      <span>🔴 P ${s.protein}/${s.t.protein}g</span><span>🔵 C ${s.carbs}/${s.t.carbs}g</span><span>🟠 F ${s.fat}/${s.t.fat}g</span>
    </div>
  </section>
  ${MEALS.map((m) => {
    const items = (d.food || []).filter((x) => x.meal === m.id);
    const k = items.reduce((a, x) => a + x.kcal, 0);
    const yItems = (y.food || []).filter((x) => x.meal === m.id);
    return `<section class="card">
      <div class="card-head"><h3>${m.icon} ${m.label} <span class="muted small num">· ${fmt(k)} kcal</span></h3>
        <button class="add-btn" data-a="add" data-meal="${m.id}">+ Add</button></div>
      ${items.length ? items.map(itemRow).join('') : `<div class="empty">Nothing logged.${yItems.length ? ` <button class="btn sm ghost" data-a="copy-y" data-meal="${m.id}" style="margin-left:6px">Copy yesterday (${fmt(yItems.reduce((a, x) => a + x.kcal, 0))} kcal)</button>` : ''}</div>`}
    </section>`;
  }).join('')}`;
}

function itemRow(x) {
  const isFav = S.favorites.some((f) => f.n === x.name);
  return `<div class="item">
    ${x.thumb ? `<img src="${x.thumb}" alt="">` : ''}
    <div style="min-width:0"><div class="nm">${esc(x.name)} ${x.src === 'ai' ? '<span class="conf medium">AI</span>' : ''}</div>
    <div class="meta">${esc(x.qty || '')} · P ${x.p ?? 0} · C ${x.c ?? 0} · F ${x.f ?? 0}</div></div>
    <div class="k num">${fmt(x.kcal)}</div>
    <button class="del" data-a="fav" data-id="${x.id}" aria-label="Favourite">${isFav ? '★' : '☆'}</button>
    <button class="del" data-a="del-food" data-id="${x.id}" aria-label="Delete">✕</button>
  </div>`;
}

// =====================================================================
// Activity
// =====================================================================
function renderActivity() {
  const d = getDay();
  const s = sumFor();
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(today(), i - 6));
  const maxSteps = Math.max(S.profile.stepGoal, ...last7.map((k) => S.days[k]?.steps || 0));
  const cyc = cycleFor();
  const ph = cyc?.phase ? CYCLE_PHASES[cyc.phase] : null;
  const exList = d.ex || [];
  const stepsCard = stepsOn() ? `<section class="card">
    <div class="card-head"><h3>👟 Steps</h3><button class="btn sm" data-a="steps-sheet">Update</button></div>
    <div class="row between"><div><div class="bold num" style="font-size:28px">${fmt(s.steps)}</div><div class="small muted">Goal ${fmt(S.profile.stepGoal)} · ≈ ${(s.steps * (S.profile.heightCm * 0.00415) / 1000).toFixed(2)} km</div></div>
      <div class="ring" style="width:80px;height:80px">${ringSvg(s.steps / S.profile.stepGoal, 'var(--brand)', 80)}<div class="inner small bold">${Math.round((s.steps / S.profile.stepGoal) * 100)}%</div></div></div>
    <div class="btn-row" style="margin-top:12px">${[500, 1000, 2000, 5000].map((n) => `<button class="btn sm secondary" data-a="steps-add" data-n="${n}">+${fmt(n)}</button>`).join('')}</div>
    <div class="notice info" style="margin:12px 0 0">≈ ${fmt(s.stepKcalTotal)} kcal from walking. Your activity level already covers ~${fmt(s.t.baselineSteps)} steps/day, so only the <b>${fmt(Math.max(0, s.steps - s.t.baselineSteps))}</b> extra steps (+${fmt(s.stepKcal)} kcal) are added to today's burn.</div>
    ${barChart(last7.map((k) => ({ l: 'MTWTFSS'[(parseKey(k).getDay() + 6) % 7], v: S.days[k]?.steps || 0 })), maxSteps, S.profile.stepGoal, 'var(--brand)')}
  </section>` : '';
  const lastWk = lastWorkout();
  return `${renderDateNav()}
  ${stepsCard}

  <section class="card">
    <div class="card-head"><h3>🏋️ Workouts</h3><button class="btn sm secondary" data-a="ex-sheet">+ Activity</button></div>
    <div class="btn-row" style="margin-bottom:10px">
      <button class="btn" data-a="wk-new">💪 Log ${S.profile.train === 'home' ? 'home' : S.profile.train === 'bodyweight' ? 'bodyweight' : 'gym'} workout</button>
      ${lastWk ? '<button class="btn secondary" data-a="wk-repeat">↻ Repeat last</button>' : ''}
    </div>
    ${ph ? `<div class="notice info" style="margin:0 0 10px">${ph.icon} <b>${esc(ph.label)}:</b> ${esc(ph.train)}</div>` : ''}
    ${exList.length ? exList.map(exRow).join('') : '<div class="empty">No exercise logged.</div>'}
    <div class="tiny muted" style="margin-top:8px">You eat back ${S.profile.eatBack ?? 50}% of exercise calories (change in Settings). Workouts are estimated from duration plus the weight, reps and range of motion of every set; activities use MET values × your weight.</div>
  </section>

  ${renderPRs()}

  ${stepsOn() ? '' : `<section class="card"><div class="row between"><div class="small muted">👟 Step tracking is off. Your activity level already covers everyday movement.</div>
    <button class="btn sm ghost" data-a="steps-on">Turn on</button></div></section>`}

  <section class="card">
    <div class="card-head"><h3>💧 Water</h3><span class="num bold">${((d.water || 0) * 0.25).toFixed(2)} / ${(s.t.waterMl / 1000).toFixed(1)} L</span></div>
    <div class="btn-row"><button class="btn secondary" data-a="water-add" data-n="-1">− Glass</button><button class="btn" data-a="water-add" data-n="1">+ Glass (250 ml)</button></div>
  </section>`;
}

function exRow(x) {
  if (x.kind !== 'workout') {
    return `<div class="item"><span style="font-size:22px">${x.icon || '💪'}</span>
      <div><div class="nm">${esc(x.name)}</div><div class="meta">${x.min} min</div></div>
      <div class="k num">${fmt(x.kcal)} kcal</div><button class="del" data-a="del-ex" data-id="${x.id}">✕</button></div>`;
  }
  const sets = setCount(x.items);
  const names = x.items.map((it) => it.n).slice(0, 4).join(', ') + (x.items.length > 4 ? '…' : '');
  return `<div class="item wk-item" data-a="wk-edit" data-id="${x.id}" role="button" tabindex="0"><span style="font-size:22px">${x.icon || '🏋️'}</span>
    <div style="min-width:0"><div class="nm">${esc(x.name)}</div>
      <div class="meta">${x.min} min · ${x.items.length} exercise${x.items.length === 1 ? '' : 's'}${sets ? ` · ${sets} sets` : ''}${x.vol ? ` · ${fmtW0(x.vol)} volume` : ''}</div>
      <div class="meta" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(names)}</div></div>
    <div class="k num">${fmt(x.kcal)} kcal</div><button class="del" data-a="del-ex" data-id="${x.id}">✕</button></div>`;
}

/** Every logged workout item for one exercise, newest first: [{date, it}]. */
function exHistory(id, before = '9999') {
  const out = [];
  for (const k of Object.keys(S.days).filter((k) => k <= before).sort().reverse()) {
    for (const x of S.days[k].ex || []) {
      if (x.kind !== 'workout') continue;
      for (const it of x.items) if (it.id === id) out.push({ date: k, it, wid: x.id });
    }
  }
  return out;
}

function lastWorkout() {
  for (const k of Object.keys(S.days).sort().reverse()) {
    const w = (S.days[k].ex || []).filter((x) => x.kind === 'workout').pop();
    if (w) return w;
  }
  return null;
}

/** Heaviest set per exercise (weighted exercises only). */
function personalRecords() {
  const pr = {};
  for (const [k, d] of Object.entries(S.days)) {
    for (const x of d.ex || []) {
      if (x.kind !== 'workout') continue;
      for (const it of x.items) {
        for (const s of it.sets || []) {
          const w = +s.w || 0; if (!w || !(+s.r > 0)) continue;
          const cur = pr[it.id];
          if (!cur || w > cur.w || (w === cur.w && +s.r > cur.r)) pr[it.id] = { n: it.n, w, r: +s.r, date: k };
        }
      }
    }
  }
  return pr;
}

function renderPRs() {
  const list = Object.values(personalRecords()).sort((a, b) => b.date.localeCompare(a.date));
  if (!list.length) return '';
  return `<section class="card"><h3>🏆 Personal records</h3>
    <ul class="list-plain small">${list.slice(0, 8).map((p) => `<li><span>${esc(p.n)}</span><span><b class="num">${fmtWt(p.w)}</b> × ${p.r} <span class="tiny muted">${parseKey(p.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span></span></li>`).join('')}</ul>
    ${list.length > 8 ? `<div class="tiny muted">+${list.length - 8} more</div>` : ''}</section>`;
}

function barChart(points, max, goalLine, color, colorFn) {
  const W = 320, H = 120, pad = 18, bw = (W - pad * 2) / points.length;
  const y = (v) => H - 18 - (v / (max || 1)) * (H - 30);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="margin-top:12px">
    ${goalLine ? `<line x1="${pad}" x2="${W - pad}" y1="${y(goalLine)}" y2="${y(goalLine)}" stroke="var(--muted)" stroke-dasharray="4 4" stroke-width="1"/>` : ''}
    ${points.map((p, i) => {
      const h = Math.max(2, H - 18 - y(p.v));
      return `<rect x="${pad + i * bw + bw * 0.2}" y="${H - 18 - h}" width="${bw * 0.6}" height="${h}" rx="4" fill="${colorFn ? colorFn(p) : color}" opacity="${p.v ? 1 : 0.25}"/>
      <text x="${pad + i * bw + bw / 2}" y="${H - 4}" text-anchor="middle">${p.l}</text>`;
    }).join('')}
  </svg>`;
}

// =====================================================================
// Meal plan
// =====================================================================
function renderPlan() {
  const t = targets(S.profile, weightOn(today()));
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  if (!S.plan) {
    return `<section class="card center">
      <div style="font-size:48px">📅</div><h2>Plan your week</h2>
      <p class="muted small">Get a 7-day ${S.profile.diet === 'veg' ? 'vegetarian' : S.profile.diet === 'egg' ? 'eggetarian' : ''} meal plan sized to your ${fmt(t.goal)} kcal target, with a shopping list. Edit anything, then log a day with one tap.</p>
      <button class="btn" data-a="plan-gen">Generate my plan</button>
      <button class="btn ghost" data-a="plan-empty" style="margin-top:8px">Start blank</button>
    </section>`;
  }
  const dp = S.plan[ui.planDay] || {};
  const total = planDayKcal(dp);
  const protein = Math.round(Object.values(dp).flat().reduce((a, x) => a + (x.p || 0), 0));
  const shop = shoppingList(S.plan);
  return `<div class="chips" style="margin:4px 0 12px">${days.map((n, i) => `<button class="chip ${i === ui.planDay ? 'on' : ''}" data-a="plan-day" data-d="${i}">${n}${i === (new Date().getDay() + 6) % 7 ? ' •' : ''}</button>`).join('')}</div>
  <section class="card">
    <div class="row between"><div><div class="bold num" style="font-size:24px">${fmt(total)} kcal</div><div class="small muted">target ${fmt(t.goal)} · protein ${protein}/${t.protein} g</div></div>
      <button class="btn sm" data-a="plan-log">Log to today</button></div>
    <div class="bar" style="margin-top:10px"><span style="width:${Math.min(100, (total / t.goal) * 100)}%;background:${Math.abs(total - t.goal) < t.goal * 0.1 ? 'var(--brand)' : 'var(--amber)'}"></span></div>
  </section>
  ${MEALS.map((m) => {
    const items = dp[m.id] || [];
    return `<section class="card"><div class="card-head"><h3>${m.icon} ${m.label} <span class="muted small num">· ${fmt(items.reduce((a, x) => a + x.kcal, 0))} kcal</span></h3>
      <button class="add-btn" data-a="plan-add" data-meal="${m.id}">+ Add</button></div>
      ${items.length ? items.map((x, i) => `<div class="item"><div><div class="nm">${esc(x.name)}</div><div class="meta">${esc(x.qty)} · P ${x.p}g</div></div>
        <div class="k num">${fmt(x.kcal)}</div><button class="del" data-a="plan-del" data-meal="${m.id}" data-i="${i}">✕</button></div>`).join('') : '<div class="empty">Nothing planned.</div>'}
    </section>`;
  }).join('')}
  <section class="card">
    <div class="card-head"><h3>🛒 Shopping list <span class="muted small">(${shop.length})</span></h3><button class="btn sm secondary" data-a="shop-toggle">${ui.showShop ? 'Hide' : 'Show'}</button></div>
    ${ui.showShop ? `<ul class="list-plain">${shop.map((x) => {
      const done = S.shopDone.includes(x.name);
      return `<li><label class="check ${done ? 'done' : ''}"><input type="checkbox" data-a="shop-check" data-name="${esc(x.name)}" ${done ? 'checked' : ''}><span>${esc(x.name)}</span></label><span class="small muted">${fmtMult(Math.round(x.mult * 4) / 4)} × ${esc(x.s)}</span></li>`;
    }).join('')}</ul>` : '<div class="small muted">Everything you need for the week, grouped by item.</div>'}
  </section>
  <div class="btn-row" style="margin-bottom:14px"><button class="btn secondary" data-a="plan-gen">↻ Regenerate week</button><button class="btn ghost" data-a="plan-clear">Clear</button></div>`;
}

// =====================================================================
// Progress
// =====================================================================
function renderProgress() {
  const st = streakInfo();
  const t = today();
  // heatmap: last 5 weeks aligned to Monday
  const startHeat = addDays(t, -((new Date().getDay() + 6) % 7) - 28);
  const heat = Array.from({ length: 35 }, (_, i) => {
    const k = addDays(startHeat, i);
    const n = S.days[k]?.food?.length || 0;
    const fz = S.streak.frozen.includes(k);
    const cls = k > t ? 'future' : n >= 5 ? 'l3' : n >= 3 ? 'l2' : n ? 'l1' : fz ? 'fz' : '';
    return `<div class="${cls}" title="${k}"></div>`;
  }).join('');

  // last 7 days kcal
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(t, i - 6));
  const sums = last7.map((k) => ({ k, s: sumFor(k) }));
  const logged = sums.filter((x) => x.s.logged && x.k !== t);
  const loggedIncl = sums.filter((x) => x.s.logged);
  const avg = (arr, f) => (arr.length ? arr.reduce((a, x) => a + f(x), 0) / arr.length : 0);
  const avgEaten = avg(loggedIncl, (x) => x.s.eaten);
  const totalBal = logged.reduce((a, x) => a + x.s.balance, 0);
  const onTrack = logged.filter((x) => x.s.onTrack).length;
  const maxK = Math.max(...sums.map((x) => Math.max(x.s.eaten, x.s.maintenance)));
  const goalK = targets(S.profile, weightOn(t)).goal;

  const badges = computeBadges();
  const trend = weightTrend(S.weights);
  const w = weightOn(t);
  let eta = '';
  if (S.profile.goal !== 'maintain' && S.profile.targetWeight && !goalReached()) {
    const rate = trend && Math.sign(trend) === (S.profile.goal === 'lose' ? -1 : 1) ? Math.abs(trend) : S.profile.rateKg;
    const weeks = Math.abs(w - S.profile.targetWeight) / (rate || 0.25);
    const dt = new Date(); dt.setDate(dt.getDate() + weeks * 7);
    eta = `At ${rate.toFixed(2)} ${'kg'}/week you'll reach ${fmtW(S.profile.targetWeight)} around <b>${dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</b>.`;
  }

  return `<section class="card">
    ${renderStreakCard().replace('<section class="card">', '').replace(/<\/section>$/, '')}
    <h3 style="margin-top:16px">Last 5 weeks</h3>
    <div class="heat">${heat}</div>
    <div class="tiny muted" style="margin-top:8px">Earn a 🧊 freeze every 7-day streak (max 2). A freeze automatically protects one missed day.</div>
  </section>

  <section class="card">
    <h3>This week</h3>
    <div class="grid2">
      <div class="stat"><div class="v num">${fmt(avgEaten)}</div><div class="l">Avg kcal / day</div></div>
      <div class="stat"><div class="v num" style="color:${totalBal < 0 ? 'var(--blue)' : 'var(--accent)'}">${totalBal < 0 ? '−' : '+'}${fmt(Math.abs(totalBal))}</div><div class="l">Net ${totalBal < 0 ? 'deficit' : 'surplus'} (past days)</div></div>
      <div class="stat"><div class="v num">${totalBal < 0 ? '−' : '+'}${(Math.abs(totalBal) / KCAL_PER_KG).toFixed(2)} kg</div><div class="l">Est. weight change</div></div>
      <div class="stat"><div class="v num">${onTrack}/${logged.length}</div><div class="l">Days on track</div></div>
    </div>
    ${barChart(sums.map((x) => ({ l: 'MTWTFSS'[(parseKey(x.k).getDay() + 6) % 7], v: x.s.eaten, st: x.s.status })), maxK, goalK, null,
      (p) => ({ deficit: 'var(--blue)', maintenance: 'var(--brand)', surplus: 'var(--accent)' }[p.st]))}
    <div class="row tiny muted" style="justify-content:center;gap:12px"><span>🟦 Deficit</span><span>🟩 Maintenance</span><span>🟧 Surplus</span><span>--- Goal</span></div>
  </section>

  <section class="card">
    <div class="card-head"><h3>⚖️ Weight</h3><button class="btn sm" data-a="weight-sheet">+ Log</button></div>
    <div class="grid3 center">
      <div class="stat"><div class="v num">${fmtW(w)}</div><div class="l">Current</div></div>
      <div class="stat"><div class="v num">${S.profile.targetWeight && S.profile.goal !== 'maintain' ? fmtW(S.profile.targetWeight) : '—'}</div><div class="l">Goal</div></div>
      <div class="stat"><div class="v num">${trend == null ? '—' : `${trend > 0 ? '+' : ''}${kgToDisp(trend).toFixed(2)}`}</div><div class="l">${wUnit()}/week trend</div></div>
    </div>
    ${weightChart()}
    ${eta ? `<div class="small" style="margin-top:8px">${eta}</div>` : ''}
    ${S.weights.length ? `<details style="margin-top:8px"><summary class="small muted">History (${S.weights.length})</summary><ul class="list-plain small">${S.weights.slice().reverse().slice(0, 30).map((x) => `<li><span>${parseKey(x.date).toLocaleDateString()}</span><span>${fmtW(x.kg)} <button class="del" data-a="del-weight" data-date="${x.date}">✕</button></span></li>`).join('')}</ul></details>` : ''}
  </section>

  <section class="card">
    <h3>🏅 Achievements <span class="muted small">${badges.filter((b) => b.on).length}/${badges.length}</span></h3>
    <div class="badges">${badges.map((b) => `<div class="badge-i ${b.on ? 'on' : 'off'}"><div class="e">${b.e}</div>${b.n}</div>`).join('')}</div>
  </section>`;
}

function weightChart() {
  const pts = [{ date: S.profile.createdAt || today(), kg: S.profile.startWeight || S.profile.weightKg }, ...S.weights]
    .filter((p, i, arr) => arr.findIndex((q) => q.date === p.date) === i)
    .sort((a, b) => a.date.localeCompare(b.date)).slice(-60);
  if (pts.length < 2) return '<div class="small muted" style="margin-top:10px">Log your weight a few times to see your trend line.</div>';
  const W = 320, H = 140, pad = 26;
  const vals = pts.map((p) => p.kg).concat(S.profile.goal !== 'maintain' && S.profile.targetWeight ? [S.profile.targetWeight] : []);
  const mn = Math.min(...vals) - 0.5, mx = Math.max(...vals) + 0.5;
  const t0 = parseKey(pts[0].date).getTime(), t1 = parseKey(pts[pts.length - 1].date).getTime() || t0 + 1;
  const x = (d) => pad + ((parseKey(d).getTime() - t0) / Math.max(1, t1 - t0)) * (W - pad - 10);
  const y = (v) => 10 + (1 - (v - mn) / (mx - mn)) * (H - 30);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.kg).toFixed(1)}`).join(' ');
  const goal = S.profile.goal !== 'maintain' && S.profile.targetWeight;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" style="margin-top:12px">
    ${[mn, (mn + mx) / 2, mx].map((v) => `<text x="2" y="${y(v) + 3}">${kgToDisp(v).toFixed(0)}</text><line x1="${pad}" x2="${W - 10}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/>`).join('')}
    ${goal ? `<line x1="${pad}" x2="${W - 10}" y1="${y(goal)}" y2="${y(goal)}" stroke="var(--brand)" stroke-dasharray="5 4"/><text x="${W - 40}" y="${y(goal) - 4}" style="fill:var(--brand)">goal</text>` : ''}
    <path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round"/>
    ${pts.map((p) => `<circle cx="${x(p.date)}" cy="${y(p.kg)}" r="3" fill="var(--accent)"/>`).join('')}
    <text x="${pad}" y="${H - 4}">${parseKey(pts[0].date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</text>
    <text x="${W - 10}" y="${H - 4}" text-anchor="end">${parseKey(pts[pts.length - 1].date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</text>
  </svg>`;
}

// =====================================================================
// Onboarding
// =====================================================================
const ONB_STEPS = ['welcome', 'about', 'body', 'activity', 'goal', 'prefs', 'result'];

function startOnboarding(edit = false) {
  const p = S.profile;
  ui.onb = {
    step: edit ? 1 : 0, edit,
    d: p ? {
      ...p, weightKg: weightOn(today()),
      cycleOn: !!p.cycle?.on, cycleLen: p.cycle?.len || 28, periodLen: p.cycle?.period || 5, hc: !!p.cycle?.hc,
      lastPeriod: [...S.periods].sort().pop() || '',
    } : {
      name: '', sex: 'male', age: '', units: 'metric', heightCm: '', weightKg: '', activity: 'light',
      goal: 'lose', rateKg: 0.5, targetWeight: '', diet: 'veg', stepGoal: 8000, eatBack: 50,
      cycleOn: false, cycleLen: 28, periodLen: 5, hc: false, lastPeriod: '', train: 'gym',
    },
  };
}

function cycleFields(d) {
  const yn = (k, v) => [[true, 'Yes'], [false, 'No']].map(([x, l]) => `<button data-a="onb-set" data-k="${k}" data-v="${x}" class="${!!v === x ? 'on' : ''}">${l}</button>`).join('');
  return `<label class="field"><span>Adjust targets to my menstrual cycle</span><div class="seg">${yn('cycleOn', d.cycleOn)}</div>
      <small class="muted">Resting burn rises slightly after ovulation, and water retention changes the scale. HealthTrack adjusts calories, protein and water by phase and explains weight swings. Skip this if you're pregnant, breastfeeding, peri/post-menopausal or don't have regular periods.</small></label>
    ${d.cycleOn ? `<label class="field"><span>First day of your last period</span><input class="input" type="date" data-in="lastPeriod" max="${today()}" value="${esc(d.lastPeriod)}"><small class="muted">Optional now. You can log it later from the Today screen.</small></label>
      <div class="grid2">
        <label class="field"><span>Cycle length (days)</span><input class="input" type="number" inputmode="numeric" min="21" max="45" data-in="cycleLen" value="${esc(d.cycleLen)}"></label>
        <label class="field"><span>Period length (days)</span><input class="input" type="number" inputmode="numeric" min="2" max="10" data-in="periodLen" value="${esc(d.periodLen)}"></label>
      </div>
      <label class="field"><span>Using hormonal contraception (pill, patch, ring, hormonal IUD, implant)?</span><div class="seg">${yn('hc', d.hc)}</div>
        <small class="muted">If yes, we'll still track your cycle and bleeding but won't change calorie targets, because hormones stay fairly flat.</small></label>` : ''}`;
}

function renderOnboarding() {
  if (!ui.onb) startOnboarding();
  const o = ui.onb, d = o.d, step = ONB_STEPS[o.step];
  const prog = `<div class="progress"><span style="width:${(o.step / (ONB_STEPS.length - 1)) * 100}%"></span></div>`;
  const imp = d.units === 'imperial';
  let body = '';
  if (step === 'welcome') {
    body = `<div class="logo">🔥🥗</div><h1 class="center">HealthTrack</h1>
      <p class="sub center">Track food, steps & workouts. See if you're in a deficit, at maintenance or in a surplus — every day.</p>
      <label class="field"><span>What should we call you?</span><input class="input" data-in="name" value="${esc(d.name)}" placeholder="Your name" autocomplete="given-name"></label>`;
  } else if (step === 'about') {
    body = `<h1>About you</h1><p class="sub">Used to estimate your metabolism (BMR).</p>
      <label class="field"><span>Sex</span><div class="seg">${['male', 'female'].map((x) => `<button data-a="onb-set" data-k="sex" data-v="${x}" class="${d.sex === x ? 'on' : ''}">${x === 'male' ? '♂ Male' : '♀ Female'}</button>`).join('')}</div></label>
      <label class="field"><span>Age (years)</span><input class="input" type="number" inputmode="numeric" min="13" max="100" data-in="age" value="${esc(d.age)}" placeholder="e.g. 28"></label>
      ${d.sex === 'female' ? cycleFields(d) : ''}`;
  } else if (step === 'body') {
    const ft = d.heightCm ? Math.floor(d.heightCm / 30.48) : '';
    const inch = d.heightCm ? Math.round((d.heightCm / 2.54) % 12) : '';
    body = `<h1>Your body</h1><p class="sub">Height and current weight.</p>
      <label class="field"><span>Units</span><div class="seg">${[['metric', 'kg / cm'], ['imperial', 'lb / ft']].map(([x, l]) => `<button data-a="onb-set" data-k="units" data-v="${x}" class="${d.units === x ? 'on' : ''}">${l}</button>`).join('')}</div></label>
      ${imp ? `<label class="field"><span>Height</span><div class="row"><input class="input" type="number" inputmode="numeric" data-in="ft" value="${ft}" placeholder="ft"><input class="input" type="number" inputmode="numeric" data-in="in" value="${inch}" placeholder="in"></div></label>`
        : `<label class="field"><span>Height (cm)</span><input class="input" type="number" inputmode="decimal" data-in="heightCm" value="${esc(d.heightCm ? Math.round(d.heightCm) : '')}" placeholder="e.g. 170"></label>`}
      <label class="field"><span>Weight (${imp ? 'lb' : 'kg'})</span><input class="input" type="number" inputmode="decimal" step="0.1" data-in="weight" value="${d.weightKg ? (imp ? (d.weightKg * 2.20462).toFixed(1) : (+d.weightKg).toFixed(1)) : ''}" placeholder="${imp ? 'e.g. 165' : 'e.g. 75'}"></label>`;
  } else if (step === 'activity') {
    body = `<h1>Activity level</h1><p class="sub">Your typical week, not counting what you'll log.</p>
      ${Object.entries(ACTIVITY).map(([k, a]) => `<button class="choice ${d.activity === k ? 'on' : ''}" data-a="onb-set" data-k="activity" data-v="${k}"><b>${a.label}</b><small>${a.hint} · ~${a.steps.toLocaleString()} steps/day</small></button>`).join('')}`;
  } else if (step === 'goal') {
    const rates = d.goal === 'lose' ? [[0.25, 'Gentle'], [0.5, 'Recommended'], [0.75, 'Aggressive'], [1, 'Very aggressive']] : [[0.25, 'Lean gain (recommended)'], [0.5, 'Faster gain']];
    body = `<h1>Your goal</h1><p class="sub">Works for fat loss and weight gain.</p>
      ${[['lose', '🔥 Lose fat', 'Eat in a calorie deficit'], ['maintain', '⚖️ Maintain', 'Stay at your current weight'], ['gain', '💪 Gain weight / muscle', 'Eat in a calorie surplus']].map(([k, t, h]) =>
        `<button class="choice ${d.goal === k ? 'on' : ''}" data-a="onb-set" data-k="goal" data-v="${k}"><b>${t}</b><small>${h}</small></button>`).join('')}
      ${d.goal !== 'maintain' ? `<label class="field" style="margin-top:14px"><span>Rate per week</span><div class="seg" style="flex-wrap:wrap">${rates.map(([r, l]) =>
        `<button data-a="onb-set" data-k="rateKg" data-v="${r}" class="${+d.rateKg === r ? 'on' : ''}" title="${l}">${imp ? (r * 2.2).toFixed(1) + ' lb' : r + ' kg'}</button>`).join('')}</div>
        <small class="muted">${rates.find(([r]) => r === +d.rateKg)?.[1] || ''} · ≈ ${Math.round((d.rateKg * KCAL_PER_KG) / 7)} kcal/day ${d.goal === 'lose' ? 'deficit' : 'surplus'}</small></label>
      <label class="field"><span>Target weight (${imp ? 'lb' : 'kg'})</span><input class="input" type="number" inputmode="decimal" step="0.1" data-in="target" value="${d.targetWeight ? (imp ? (d.targetWeight * 2.20462).toFixed(1) : (+d.targetWeight).toFixed(1)) : ''}" placeholder="optional"></label>` : ''}`;
  } else if (step === 'prefs') {
    body = `<h1>Preferences</h1><p class="sub">For meal plans and daily goals.</p>
      <label class="field"><span>Diet</span><div class="seg">${[['veg', '🥦 Veg'], ['egg', '🥚 Egg'], ['nonveg', '🍗 Non-veg']].map(([k, l]) => `<button data-a="onb-set" data-k="diet" data-v="${k}" class="${d.diet === k ? 'on' : ''}">${l}</button>`).join('')}</div></label>
      <label class="field"><span>Where do you work out?</span><div class="seg" style="flex-wrap:wrap">${Object.entries(EQUIP_PRESETS).map(([k, x]) => `<button data-a="onb-set" data-k="train" data-v="${k}" class="${(d.train || 'gym') === k ? 'on' : ''}">${x.label}</button>`).join('')}</div>
        <small class="muted">Sets up the exercise library with the equipment you have. You can fine-tune it in Settings.</small></label>
      <label class="field"><span>Daily step goal</span><div class="seg" style="flex-wrap:wrap">${[5000, 8000, 10000, 12000].map((n) => `<button data-a="onb-set" data-k="stepGoal" data-v="${n}" class="${+d.stepGoal === n ? 'on' : ''}">${n / 1000}k</button>`).join('')}
        <button data-a="onb-set" data-k="stepGoal" data-v="0" class="${+d.stepGoal === 0 ? 'on' : ''}">Off</button></div>
        <small class="muted">Steps are optional. Choose <b>Off</b> if you only train at the gym or at home. Your activity level already covers normal daily movement.</small></label>`;
  } else if (step === 'result') {
    const p = normalizeProfile(d);
    const t = targets(p);
    let eta = '';
    if (p.goal !== 'maintain' && p.targetWeight) {
      const weeks = Math.abs(p.weightKg - p.targetWeight) / p.rateKg;
      const dt = new Date(); dt.setDate(dt.getDate() + weeks * 7);
      eta = `<div class="notice ok">🎯 Reach ${fmtWp(p.targetWeight, p)} in about <b>${Math.ceil(weeks)} weeks</b> (${dt.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}).</div>`;
    }
    body = `<h1>Your plan is ready${p.name ? ', ' + esc(p.name) : ''}!</h1><p class="sub">Calculated with the Mifflin-St Jeor equation.</p>
      <div class="big-stat"><div class="l">Daily calorie target</div><div class="v num">${fmt(t.goal)}</div><div class="small muted">${p.goal === 'lose' ? `${fmt(t.tdee - t.goal)} kcal deficit` : p.goal === 'gain' ? `${fmt(t.goal - t.tdee)} kcal surplus` : 'maintenance'}</div></div>
      <div class="grid2" style="margin-bottom:12px">
        <div class="stat"><div class="v num">${fmt(t.tdee)}</div><div class="l">Maintenance (TDEE)</div></div>
        <div class="stat"><div class="v num">${fmt(t.bmr)}</div><div class="l">BMR (at rest)</div></div>
        <div class="stat"><div class="v num">${bmi(p.weightKg, p.heightCm).toFixed(1)}</div><div class="l">BMI · ${bmiCategory(bmi(p.weightKg, p.heightCm))}</div></div>
        <div class="stat"><div class="v num">${(t.waterMl / 1000).toFixed(1)} L</div><div class="l">Water / day</div></div>
      </div>
      <div class="card" style="box-shadow:none;background:var(--card-2)">
        <div class="row between small"><span>🔴 Protein</span><b>${t.protein} g</b></div>
        <div class="row between small"><span>🔵 Carbs</span><b>${t.carbs} g</b></div>
        <div class="row between small"><span>🟠 Fat</span><b>${t.fat} g</b></div>
        <div class="row between small"><span>🥬 Fibre</span><b>${t.fiber} g</b></div>
      </div>
      ${t.floored ? '<div class="notice">Your target was raised to a safe minimum. Consider a slower rate.</div>' : ''}
      ${eta}`;
  }
  const canBack = o.step > 0 && !(o.edit && o.step === 1);
  const last = step === 'result';
  return `<div class="onb">${prog}<div class="body">${body}</div>
    <div class="foot">${canBack ? '<button class="btn secondary" data-a="onb-back">Back</button>' : o.edit ? '<button class="btn secondary" data-a="onb-cancel">Cancel</button>' : ''}
    <button class="btn" data-a="onb-next">${last ? (o.edit ? 'Save changes' : "Let's go 🚀") : step === 'welcome' ? 'Get started' : 'Continue'}</button></div></div>`;
}

const fmtWp = (kg, p) => (p.units === 'imperial' ? `${(kg * 2.20462).toFixed(1)} lb` : `${kg.toFixed(1)} kg`);

function normalizeProfile(d) {
  return {
    name: (d.name || '').trim(), sex: d.sex, age: +d.age, units: d.units, heightCm: +d.heightCm, weightKg: +d.weightKg,
    activity: d.activity, goal: d.goal, rateKg: d.goal === 'maintain' ? 0 : +d.rateKg || 0.5,
    targetWeight: d.goal === 'maintain' ? null : (+d.targetWeight || null), diet: d.diet,
    stepGoal: +d.stepGoal === 0 ? 0 : (+d.stepGoal || 8000),
    eatBack: d.eatBack ?? 50, createdAt: d.createdAt || today(), startWeight: d.startWeight || +d.weightKg,
    cycle: {
      on: d.sex === 'female' && !!d.cycleOn,
      len: Math.min(45, Math.max(21, +d.cycleLen || 28)),
      period: Math.min(10, Math.max(2, +d.periodLen || 5)),
      hc: !!d.hc,
    },
    train: d.train || 'gym',
    // Keep a hand-tuned equipment list when editing; otherwise use the preset for the chosen place.
    equip: d.equip && d.train === S.profile?.train ? d.equip : [...EQUIP_PRESETS[d.train || 'gym'].equip],
  };
}

function onbValidate() {
  const o = ui.onb, d = o.d, step = ONB_STEPS[o.step];
  if (step === 'about' && !(+d.age >= 13 && +d.age <= 100)) return 'Please enter an age between 13 and 100.';
  if (step === 'about' && d.sex === 'female' && d.cycleOn) {
    if (d.lastPeriod && (d.lastPeriod > today() || daysBetween(d.lastPeriod, today()) > 365)) return 'Please enter a period start date within the last year.';
    if (!(+d.cycleLen >= 21 && +d.cycleLen <= 45)) return 'Cycle length is usually 21–45 days.';
    if (!(+d.periodLen >= 2 && +d.periodLen <= 10)) return 'Period length is usually 2–10 days.';
  }
  if (step === 'body') {
    if (!(+d.heightCm >= 120 && +d.heightCm <= 230)) return 'Please enter a valid height.';
    if (!(+d.weightKg >= 30 && +d.weightKg <= 300)) return 'Please enter a valid weight.';
  }
  if (step === 'goal' && d.goal !== 'maintain' && d.targetWeight) {
    if (d.goal === 'lose' && +d.targetWeight >= +d.weightKg) return 'Target weight should be below your current weight for fat loss.';
    if (d.goal === 'gain' && +d.targetWeight <= +d.weightKg) return 'Target weight should be above your current weight for gaining.';
  }
  return null;
}

function onbInput(el) {
  const d = ui.onb.d, k = el.dataset.in, v = el.value;
  const imp = d.units === 'imperial';
  if (k === 'name') d.name = v;
  else if (k === 'age') d.age = v;
  else if (k === 'heightCm') d.heightCm = v;
  else if (k === 'ft' || k === 'in') {
    const ft = +document.querySelector('[data-in=ft]').value || 0, inch = +document.querySelector('[data-in=in]').value || 0;
    d.heightCm = (ft * 12 + inch) * 2.54;
  } else if (k === 'weight') d.weightKg = imp ? +v / 2.20462 : +v;
  else if (k === 'target') d.targetWeight = v ? (imp ? +v / 2.20462 : +v) : '';
  else if (k === 'lastPeriod' || k === 'cycleLen' || k === 'periodLen') d[k] = v;
}

// =====================================================================
// Sheets (bottom modals)
// =====================================================================
function openSheet(s) { ui.sheet = s; renderSheet(); }
function closeSheet() { ui.sheet = null; renderSheet(); }

function renderSheet() {
  const root = $('#sheet-root');
  const s = ui.sheet;
  if (!s) { root.innerHTML = ''; document.body.style.overflow = ''; return; }
  document.body.style.overflow = 'hidden';
  const renderers = { add: sheetAdd, steps: sheetSteps, ex: sheetEx, weight: sheetWeight, settings: sheetSettings, workout: sheetWorkout, period: sheetPeriod };
  const scroll = root.querySelector('.sheet')?.scrollTop || 0;
  root.innerHTML = `<div class="overlay" data-a="sheet-bg"><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${renderers[s.type]()}</div></div>`;
  root.querySelector('.sheet').scrollTop = scroll;
  if (s.focus) { const f = root.querySelector(s.focus); if (f) { f.focus(); const L = f.value?.length; try { f.setSelectionRange(L, L); } catch { } } s.focus = null; }
}

// ---------- add food ----------
function openAdd(meal, target = 'log') {
  const hr = new Date().getHours();
  meal = meal || (hr < 11 ? 'breakfast' : hr < 16 ? 'lunch' : hr < 19 ? 'snack' : 'dinner');
  openSheet({ type: 'add', meal, target, tab: 'search', q: '', sel: null, mult: 1, grams: '', text: '', img: null, review: null, notes: '', loading: false, quick: {}, focus: '#food-q' });
}

function sheetAdd() {
  const s = ui.sheet;
  const tabs = [['search', '🔎 Search'], ['describe', '✍️ Describe'], ['photo', '📸 Photo'], ['quick', '⚡ Quick']];
  const dest = s.target === 'plan' ? ` · ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][ui.planDay]} plan` : '';
  let body = '';
  if (s.review) body = reviewPane();
  else if (s.sel) body = selPane();
  else if (s.tab === 'search') body = searchPane();
  else if (s.tab === 'describe') body = describePane();
  else if (s.tab === 'photo') body = photoPane();
  else body = quickPane();
  return `<h2>Add food${dest}</h2>
    <div class="chips" style="margin-bottom:10px">${MEALS.map((m) => `<button class="chip ${s.meal === m.id ? 'on' : ''}" data-a="add-meal" data-meal="${m.id}">${m.icon} ${m.label}</button>`).join('')}</div>
    ${s.review || s.sel ? '' : `<div class="seg" style="margin-bottom:14px">${tabs.map(([k, l]) => `<button class="${s.tab === k ? 'on' : ''}" data-a="add-tab" data-tab="${k}">${l}</button>`).join('')}</div>`}
    ${body}`;
}

function foodResult(f, i) {
  return `<button class="result" data-a="pick" data-i="${i}"><div><div class="bold">${esc(f.n)}</div><div class="tiny muted">${esc(f.s)} · P ${f.p} · C ${f.c} · F ${f.f}</div></div><div class="k num">${fmt(f.k)}</div></button>`;
}

function searchPane() {
  const s = ui.sheet;
  let list = [], heading = '';
  if (s.q.trim()) { list = searchFoods(s.q, S.custom); heading = list.length ? '' : 'No match — try Describe or Quick add.'; }
  else {
    const seen = new Set();
    list = [...S.favorites.map((f) => ({ ...f, fav: true })), ...S.recents].filter((f) => !seen.has(f.n) && seen.add(f.n)).slice(0, 25);
    heading = list.length ? '★ Favourites & recent' : 'Popular';
    if (!list.length) list = FOODS.filter((_, i) => [0, 9, 52, 30, 85, 89, 10, 31].includes(i));
  }
  s._list = list;
  return `<input id="food-q" class="input" data-sin="q" placeholder="Search e.g. roti, paneer, banana…" value="${esc(s.q)}" autocomplete="off">
    ${heading ? `<div class="small muted" style="margin:12px 0 8px">${heading}</div>` : '<div style="height:12px"></div>'}
    ${list.map(foodResult).join('')}`;
}

function selPane() {
  const s = ui.sheet, f = s.sel;
  const mult = s.grams ? +s.grams / f.g : s.mult;
  const e = foodToEntry(f, mult || 0);
  return `<button class="btn sm ghost" data-a="sel-back">‹ Back</button>
    <h3 style="margin:14px 0 2px">${esc(f.n)}</h3><div class="small muted">1 serving = ${esc(f.s)}${f.g ? ` (${f.g} g)` : ''}</div>
    <div class="big-stat" style="margin:14px 0"><div class="v num">${fmt(e.kcal)}</div><div class="l">kcal · P ${e.p}g · C ${e.c}g · F ${e.f}g</div></div>
    <label class="field"><span>Servings</span><div class="qty-row">
      <button data-a="mult" data-d="-0.25">−</button><input class="input" type="number" step="0.25" min="0" data-sin="mult" value="${s.grams ? '' : s.mult}" inputmode="decimal">
      <button data-a="mult" data-d="0.25">+</button>
      ${[0.5, 1, 1.5, 2].map((m) => `<button class="chip ${!s.grams && s.mult === m ? 'on' : ''}" style="width:auto;padding:0 10px" data-a="mult-set" data-v="${m}">${fmtMult(m)}</button>`).join('')}
    </div></label>
    ${f.g ? `<label class="field"><span>…or exact grams / ml</span><input class="input" type="number" inputmode="decimal" data-sin="grams" value="${esc(s.grams)}" placeholder="e.g. 150"></label>` : ''}
    <button class="btn" data-a="sel-add" ${mult > 0 ? '' : 'disabled'}>Add to ${MEALS.find((m) => m.id === s.meal).label}</button>`;
}

function describePane() {
  const s = ui.sheet;
  const hasKey = aiReady(S.settings);
  return `<label class="field"><span>Describe what you ate</span>
    <textarea class="input" data-sin="text" placeholder="e.g. 2 roti, 1 bowl dal, 150g chicken curry and a glass of chaas">${esc(s.text)}</textarea></label>
    <div class="btn-row">
      <button class="btn secondary" data-a="desc-local" ${s.text.trim() ? '' : 'disabled'}>Estimate (offline)</button>
      <button class="btn" data-a="desc-ai" ${s.text.trim() && !s.loading ? '' : 'disabled'}>${s.loading ? 'Analysing…' : '✨ AI estimate'}</button>
    </div>
    ${hasKey ? '' : '<div class="notice info" style="margin-top:12px">Offline mode uses the built-in food list. For any dish or restaurant meal, connect an AI provider (Claude, OpenAI, Gemini…) in ⚙️ Settings to enable ✨ AI.</div>'}`;
}

function photoPane() {
  const s = ui.sheet;
  const hasKey = aiReady(S.settings);
  return `${hasKey ? '' : '<div class="notice">📸 Photo recognition uses AI. Connect an AI provider in ⚙️ Settings first.</div>'}
    <label class="photo-drop">${s.img ? `<img src="${s.img.preview}" alt="Meal photo">` : '<div style="font-size:40px">📷</div><div class="bold">Take or choose a photo</div><div class="small">Plate from above works best</div>'}
      <input type="file" accept="image/*" capture="environment" data-a="photo-file" hidden></label>
    <label class="field" style="margin-top:12px"><span>Add details (optional, improves accuracy)</span>
      <textarea class="input" data-sin="text" placeholder="e.g. cooked in 1 tbsp ghee, 3 rotis, half plate rice">${esc(s.text)}</textarea></label>
    <button class="btn" data-a="photo-ai" ${s.img && hasKey && !s.loading ? '' : 'disabled'}>${s.loading ? 'Analysing photo…' : '✨ Analyse photo'}</button>`;
}

function quickPane() {
  const q = ui.sheet.quick;
  return `<label class="field"><span>Name</span><input class="input" data-qin="name" value="${esc(q.name || '')}" placeholder="e.g. Office canteen thali"></label>
    <div class="grid2">
      <label class="field"><span>Calories (kcal) *</span><input class="input" type="number" inputmode="numeric" data-qin="kcal" value="${esc(q.kcal || '')}"></label>
      <label class="field"><span>Protein (g)</span><input class="input" type="number" inputmode="decimal" data-qin="p" value="${esc(q.p || '')}"></label>
      <label class="field"><span>Carbs (g)</span><input class="input" type="number" inputmode="decimal" data-qin="c" value="${esc(q.c || '')}"></label>
      <label class="field"><span>Fat (g)</span><input class="input" type="number" inputmode="decimal" data-qin="f" value="${esc(q.f || '')}"></label>
    </div>
    <label class="check small" style="margin-bottom:12px"><input type="checkbox" data-qin="save" ${q.save ? 'checked' : ''}> <span>Save to my foods for quick search</span></label>
    <button class="btn" data-a="quick-add">Add</button>`;
}

function reviewPane() {
  const s = ui.sheet;
  const total = s.review.filter((x) => x.on !== false).reduce((a, x) => a + (+x.kcal || 0), 0);
  return `<div class="row between" style="margin-bottom:8px"><h3 style="margin:0">Review estimate</h3><span class="bold num">${fmt(total)} kcal</span></div>
    ${s.notes ? `<div class="notice info">${esc(s.notes)}</div>` : ''}
    ${s.unknown?.length ? `<div class="notice">Couldn't recognise: <b>${esc(s.unknown.join(', '))}</b>. ${aiReady(S.settings) ? 'Try ✨ AI estimate.' : 'Use Quick add or connect an AI provider in Settings.'}</div>` : ''}
    ${s.review.map((x, i) => `<div class="result ${x.on !== false ? 'sel' : ''}" style="flex-wrap:wrap">
      <input type="checkbox" data-a="rv-toggle" data-i="${i}" ${x.on !== false ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--brand)">
      <div style="flex:1;min-width:120px"><div class="bold">${esc(x.name)} ${x.confidence ? `<span class="conf ${x.confidence}">${x.confidence}</span>` : ''}</div>
      <div class="tiny muted">${esc(x.qty)} · P ${x.p} · C ${x.c} · F ${x.f}</div>
      ${x.from ? `<div class="tiny muted">from “${esc(x.from)}”</div>` : ''}</div>
      <div class="qty-row"><button data-a="rv-scale" data-i="${i}" data-f="0.75">−</button><input class="input" style="width:72px;padding:8px" type="number" data-rv="${i}" value="${x.kcal}"><button data-a="rv-scale" data-i="${i}" data-f="1.25">+</button></div>
    </div>`).join('')}
    <div class="tiny muted" style="margin:6px 0 12px">Adjust calories if needed — macros scale with them.</div>
    <div class="btn-row"><button class="btn secondary" data-a="rv-cancel">Back</button><button class="btn" data-a="rv-add" ${total > 0 ? '' : 'disabled'}>Add ${s.review.filter((x) => x.on !== false).length} item(s)</button></div>`;
}

function addEntries(entries, src, thumb) {
  const s = ui.sheet;
  if (s.target === 'plan') {
    S.plan = S.plan || emptyPlan();
    S.plan[ui.planDay][s.meal] = [...(S.plan[ui.planDay][s.meal] || []), ...entries.map(stripEntry)];
    save(); closeSheet(); render(); toast('Added to plan');
    return;
  }
  const d = getDay(ui.date, true);
  const wasEmpty = !d.food.length;
  for (const e of entries) {
    d.food.push({ ...stripEntry(e), id: uid(), meal: s.meal, src, at: Date.now(), ...(thumb ? { thumb } : {}) });
    pushRecent(e);
  }
  save(); closeSheet(); render();
  toast(`Added ${fmt(entries.reduce((a, x) => a + x.kcal, 0))} kcal to ${MEALS.find((m) => m.id === s.meal).label}`);
  if (wasEmpty) afterFoodLogged(ui.date);
}

function stripEntry(e) {
  const { on, confidence, from, ...rest } = e;
  return rest;
}

function entryToFood(e) {
  // Convert a logged entry back into a "food" (per-serving) for recents/favourites
  const m = e.mult || 1;
  return { n: e.name, s: e.base?.s || e.qty || '1 serving', g: e.base?.g || 0, k: Math.round(e.kcal / m), p: +(e.p / m).toFixed(1), c: +(e.c / m).toFixed(1), f: +(e.f / m).toFixed(1) };
}

function pushRecent(e) {
  const f = entryToFood(e);
  S.recents = [f, ...S.recents.filter((x) => x.n !== f.n)].slice(0, 20);
}

function emptyPlan() { return Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i, {}])); }

// ---------- other sheets ----------
function sheetSteps() {
  const d = getDay();
  return `<h2>👟 Steps</h2>
    <label class="field"><span>Total steps for ${ui.date === today() ? 'today' : ui.date}</span><input class="input" id="steps-in" type="number" inputmode="numeric" value="${d.steps || ''}" placeholder="e.g. 8500"></label>
    <div class="btn-row" style="margin-bottom:12px">${[1000, 2500, 5000].map((n) => `<button class="btn sm secondary" data-a="steps-add" data-n="${n}" data-close="1">+${fmt(n)}</button>`).join('')}</div>
    <div class="small muted" style="margin-bottom:12px">Tip: copy the number from your phone's health app or watch.</div>
    <button class="btn" data-a="steps-save">Save</button>`;
}

function sheetEx() {
  const s = ui.sheet;
  const w = weightOn();
  const ex = s.ex;
  const kcal = s.kcalOverride ?? (ex ? exerciseKcal(ex.met, w, +s.min || 0) : 0);
  const list = s.q ? EXERCISES.filter((x) => x.n.toLowerCase().includes(s.q.toLowerCase())) : EXERCISES;
  return `<h2>🏋️ Log exercise</h2>
    ${ex ? `<div class="result sel"><span style="font-size:24px">${ex.i}</span><div><div class="bold">${esc(ex.n)}</div><div class="tiny muted">MET ${ex.met}</div></div><button class="btn sm ghost" data-a="ex-clear" style="margin-left:auto">Change</button></div>
      <label class="field"><span>Duration (minutes)</span><div class="qty-row"><button data-a="ex-min" data-d="-5">−</button><input class="input" type="number" inputmode="numeric" data-ein="min" value="${s.min}"><button data-a="ex-min" data-d="5">+</button>
      ${[15, 30, 45, 60].map((m) => `<button class="chip ${+s.min === m ? 'on' : ''}" style="width:auto;padding:0 10px" data-a="ex-min-set" data-v="${m}">${m}</button>`).join('')}</div></label>
      <label class="field"><span>Calories burned (edit if your watch says otherwise)</span><input class="input" type="number" inputmode="numeric" data-ein="kcal" value="${kcal}"></label>
      <button class="btn" data-a="ex-add" ${kcal > 0 ? '' : 'disabled'}>Add ${fmt(kcal)} kcal</button>`
      : `<input class="input" data-ein="q" placeholder="Search exercise…" value="${esc(s.q || '')}" id="ex-q">
      <div style="height:10px"></div>
      ${list.map((x) => `<button class="result" data-a="ex-pick" data-n="${esc(x.n)}"><span style="font-size:22px">${x.i}</span><div class="bold">${esc(x.n)}</div><div class="k tiny muted">~${exerciseKcal(x.met, w, 30)} kcal / 30 min</div></button>`).join('')}
      <button class="result" data-a="ex-pick" data-n="__custom"><span style="font-size:22px">✏️</span><div class="bold">Custom activity</div></button>`}`;
}

function sheetWeight() {
  const cur = weightOn();
  return `<h2>⚖️ Log weight</h2>
    <label class="field"><span>Weight on ${ui.date === today() ? 'today' : ui.date} (${wUnit()})</span>
    <input class="input" id="w-in" type="number" inputmode="decimal" step="0.1" value="${kgToDisp(cur).toFixed(1)}"></label>
    <div class="small muted" style="margin-bottom:12px">Weigh in the morning, after the bathroom, before eating — for consistent readings. Daily fluctuations of 0.5–1 kg are normal; watch the trend.</div>
    ${cycleFor()?.waterRetention ? '<div class="notice info">🌸 You\'re in the days around your period, when water retention often adds 0.5–2 kg. That\'s water, not fat. Compare with the same cycle day next month.</div>' : ''}
    <button class="btn" data-a="weight-save">Save</button>`;
}

// ---------- menstrual cycle ----------
function addPeriod(k) {
  // A start within 10 days of an existing one is the same period: keep the earlier date.
  const near = S.periods.find((d) => Math.abs(daysBetween(d, k)) < 10);
  if (near && near <= k) return false;
  S.periods = [...S.periods.filter((d) => d !== near), k].sort();
  return true;
}

function sheetPeriod() {
  const cs = cycleStats(S.periods, S.profile.cycle);
  const list = [...S.periods].sort().reverse();
  return `<h2>🌸 Period dates</h2>
    <div class="small muted" style="margin-bottom:12px">Log the <b>first day</b> of each period. After 3 periods, HealthTrack learns your own cycle length.</div>
    <div class="grid2" style="margin-bottom:12px">
      <div class="stat"><div class="v num">${cs.len} d</div><div class="l">${cs.learned ? `Avg cycle (last ${cs.samples})` : 'Cycle length (set)'}</div></div>
      <div class="stat"><div class="v num">${cs.period} d</div><div class="l">Period length</div></div>
    </div>
    <label class="field"><span>Add a period start</span><div class="row"><input class="input" id="period-in" type="date" max="${today()}" value="${ui.date}"><button class="btn sm" style="width:auto" data-a="period-add">Add</button></div></label>
    ${list.length ? `<ul class="list-plain small">${list.map((d, i) => {
      const gap = list[i + 1] ? daysBetween(list[i + 1], d) : null;
      return `<li><span>🩸 ${parseKey(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span>
        <span>${gap ? `<span class="tiny muted">${gap} d cycle</span> ` : ''}<button class="del" data-a="period-del" data-d="${d}" aria-label="Delete">✕</button></span></li>`;
    }).join('')}</ul>` : '<div class="empty">No periods logged yet.</div>'}`;
}

// ---------- gym / home workouts ----------
const allGymEx = () => [...S.gymCustom, ...GYM_EX];
const muscleLabel = (m) => MUSCLES.find(([k]) => k === m)?.[1] || '';
const equipLabel = (ex) => ex.e.map((id) => EQUIPMENT.find((q) => q.id === id)?.n || id).join(' / ');
const wDisp = (kg) => (kg === '' || kg == null ? '' : +kgToDisp(+kg).toFixed(1));

function newItem(ex) {
  const { e, ...snap } = ex;
  const prev = exHistory(ex.id)[0]?.it;
  if (ex.k === 'c') return { ...snap, c: prev?.c ? { ...prev.c } : { min: 20, lvl: 1 } };
  const sets = prev?.sets?.length ? prev.sets.map((s) => ({ ...s }))
    : Array.from({ length: 3 }, () => (ex.k === 't' ? { s: 30 } : { w: '', r: ex.k === 'b' ? 12 : 10 }));
  return { ...snap, sets };
}

function openWorkout(entry = null, copy = false) {
  const items = entry ? JSON.parse(JSON.stringify(entry.items)) : [];
  openSheet({
    type: 'workout', id: entry && !copy ? entry.id : null, name: entry?.name || '',
    min: entry?.min || 0, minAuto: !entry, items, pick: !entry, q: '', mf: '', all: false, cx: null,
    focus: entry ? null : '#wk-q',
  });
}

function wkEstimate(s) {
  const min = s.minAuto ? estimateMinutes(s.items) : +s.min || 0;
  return { min, ...workoutKcal(s.items, min, weightOn(), S.gymCustom), vol: volumeKg(s.items, S.gymCustom) };
}

function sheetWorkout() {
  const s = ui.sheet;
  if (s.pick) return wkPickPane();
  const est = wkEstimate(s);
  const u = wUnit();
  return `<h2>💪 ${s.id ? 'Edit workout' : 'Workout'}</h2>
    <input class="input" data-win="name" value="${esc(s.name)}" placeholder="Name (optional), e.g. Push day, Leg day" style="margin-bottom:12px">
    ${s.items.length ? s.items.map((it, i) => wkItem(it, i, u)).join('') : '<div class="empty">No exercises yet. Add your first one.</div>'}
    <button class="btn secondary" data-a="wk-pick" style="margin:4px 0 14px">+ Add exercise</button>
    <label class="field"><span>Total duration (minutes)${s.minAuto ? ' <span class="tiny muted">· auto from sets</span>' : ''}</span>
      <div class="qty-row"><button data-a="wk-min" data-d="-5">−</button><input class="input" type="number" inputmode="numeric" data-win="min" value="${est.min}"><button data-a="wk-min" data-d="5">+</button></div>
      <small class="muted">Include rest between sets. Auto ≈ 2.5 min per set + cardio time.</small></label>
    <div class="big-stat wk-est" style="margin:6px 0 12px">${wkEstHtml(est)}</div>
    <button class="btn" data-a="wk-save" ${s.items.length ? '' : 'disabled'}>${s.id ? 'Save changes' : 'Save workout'}</button>`;
}

function wkEstHtml(est) {
  const parts = [`time ${fmt(est.base)}`, `lifting ${fmt(est.work)}`];
  if (est.cardio) parts.push(`cardio ${fmt(est.cardio)}`);
  return `<div class="v num">${fmt(est.kcal)}</div><div class="l">kcal · ${est.min} min${est.vol ? ` · ${fmtW0(est.vol)} volume` : ''}</div>
    <div class="tiny muted">${parts.join(' + ')}</div>`;
}

function wkItem(it, i, u) {
  const ex = exById(it.id, S.gymCustom) || it;
  const hist = exHistory(it.id).filter((h) => h.wid !== ui.sheet.id)[0];
  const last = hist ? `Last ${parseKey(hist.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}: ${hist.it.c
    ? `${hist.it.c.min} min` : (hist.it.sets || []).map((x) => fmtSet(ex, x, fmtWt)).join(', ')}` : 'First time: enjoy!';
  let body = '';
  if (ex.k === 'c') {
    const c = it.c;
    const extra = ex.mode === 'speed'
      ? `<label class="field"><span>Speed (km/h)</span><input class="input" type="number" inputmode="decimal" step="0.1" data-win="speed" data-i="${i}" value="${esc(c.speed ?? '')}" placeholder="e.g. 6"></label>
         <label class="field"><span>Incline (%)</span><input class="input" type="number" inputmode="decimal" step="0.5" data-win="incline" data-i="${i}" value="${esc(c.incline ?? '')}" placeholder="0"></label>`
      : ex.mode === 'watts' ? `<label class="field"><span>Avg watts (if shown)</span><input class="input" type="number" inputmode="numeric" data-win="watts" data-i="${i}" value="${esc(c.watts ?? '')}" placeholder="optional"></label>` : '';
    body = `<div class="grid2"><label class="field"><span>Minutes</span><input class="input" type="number" inputmode="numeric" data-win="cmin" data-i="${i}" value="${esc(c.min)}"></label>${extra}</div>
      <div class="seg" style="margin-bottom:4px">${INTENSITY.map((l, j) => `<button data-a="wk-lvl" data-i="${i}" data-v="${j}" class="${(c.lvl ?? 1) === j ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="tiny muted">${ex.mode === 'speed' ? 'With a speed entered, calories use the ACSM treadmill equation (speed + incline).' : ex.mode === 'watts' ? 'With watts entered, calories use your power output. Otherwise intensity is used.' : 'Calories by intensity (MET).'}</div>`;
  } else {
    const timed = ex.k === 't';
    body = `<div class="set-rows">${it.sets.map((st, j) => `<div class="set-row">
        <span class="set-n">${j + 1}</span>
        ${timed ? `<input class="input" type="number" inputmode="numeric" data-win="s" data-i="${i}" data-j="${j}" value="${esc(st.s)}" placeholder="sec"><span class="tiny muted">sec</span>`
          : `<input class="input" type="number" inputmode="decimal" step="0.5" data-win="w" data-i="${i}" data-j="${j}" value="${wDisp(st.w)}" placeholder="${ex.k === 'b' ? `+${u}` : u}">
             <span class="tiny muted">${ex.x2 ? `${u} each ×` : `${u} ×`}</span>
             <input class="input" type="number" inputmode="numeric" data-win="r" data-i="${i}" data-j="${j}" value="${esc(st.r)}" placeholder="reps"><span class="tiny muted">reps</span>`}
        <button class="del" data-a="wk-set-del" data-i="${i}" data-j="${j}" aria-label="Remove set">✕</button></div>`).join('')}</div>
      <button class="btn sm ghost" data-a="wk-set-add" data-i="${i}">+ Set</button>
      ${ex.k === 'b' ? '<span class="tiny muted"> Leave weight empty for bodyweight only.</span>' : ''}`;
  }
  return `<div class="wk-ex">
    <div class="row between" style="align-items:flex-start"><div style="min-width:0"><div class="bold">${esc(it.n)}</div>
      <div class="tiny muted">${esc(muscleLabel(ex.m))}${ex.e ? ` · ${esc(equipLabel(ex))}` : ''}</div>
      <div class="tiny" style="color:var(--brand)">${esc(last)}</div></div>
      <button class="del" data-a="wk-del" data-i="${i}" aria-label="Remove exercise">✕</button></div>
    ${body}</div>`;
}

function wkPickPane() {
  const s = ui.sheet;
  const equip = S.profile.equip || EQUIP_PRESETS.gym.equip;
  const q = s.q.trim().toLowerCase();
  const base = allGymEx().filter((x) => (!s.mf || x.m === s.mf) && (!q || x.n.toLowerCase().includes(q) || muscleLabel(x.m).toLowerCase().includes(q)));
  const list = s.all ? base : base.filter((x) => available(x, equip));
  const hidden = base.length - list.length;
  if (s.cx) {
    const c = s.cx;
    return `<button class="btn sm ghost" data-a="wk-cx-cancel">‹ Back</button>
      <h3 style="margin:12px 0">New exercise</h3>
      <label class="field"><span>Name</span><input class="input" data-win="cxn" value="${esc(c.n)}" placeholder="e.g. Landmine press" id="wk-cxn"></label>
      <label class="field"><span>Type</span><div class="seg">${[['w', 'Weight × reps'], ['b', 'Bodyweight'], ['t', 'Timed']].map(([k, l]) => `<button data-a="wk-cx-k" data-v="${k}" class="${c.k === k ? 'on' : ''}">${l}</button>`).join('')}</div></label>
      <label class="field"><span>Muscle group</span><select class="input" data-win="cxm">${MUSCLES.filter(([k]) => k !== 'cardio').map(([k, l]) => `<option value="${k}" ${c.m === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <button class="btn" data-a="wk-cx-save">Create &amp; add</button>`;
  }
  return `${s.items.length ? '<button class="btn sm ghost" data-a="wk-pick-back">‹ Back to workout</button><div style="height:10px"></div>' : ''}
    <h2 style="margin-top:0">Add exercise</h2>
    <input class="input" id="wk-q" data-win="q" value="${esc(s.q)}" placeholder="Search e.g. bench, squat, curl…" autocomplete="off">
    <div class="chips" style="margin:10px 0">${[['', 'All'], ...MUSCLES].map(([k, l]) => `<button class="chip ${s.mf === k ? 'on' : ''}" data-a="wk-mf" data-v="${k}">${l}</button>`).join('')}</div>
    <label class="check small" style="margin-bottom:8px"><input type="checkbox" data-a="wk-all" ${s.all ? '' : 'checked'}> <span>Only equipment I have (${S.profile.train === 'gym' ? 'gym' : esc(EQUIP_PRESETS[S.profile.train]?.label.replace(/^\S+\s/, '') || 'custom')})</span></label>
    ${list.map((x) => `<button class="result" data-a="wk-add" data-id="${esc(x.id)}"><div style="min-width:0"><div class="bold">${esc(x.n)}</div>
      <div class="tiny muted">${esc(muscleLabel(x.m))} · ${esc(equipLabel(x))}${x.custom ? ' · custom' : ''}</div></div>
      <div class="k tiny muted">${{ w: 'weight', b: 'bodyweight', t: 'timed', c: 'cardio' }[x.k]}</div></button>`).join('') || '<div class="empty">No match.</div>'}
    ${hidden ? `<div class="tiny muted" style="margin:8px 0">${hidden} more need equipment you haven't selected. Untick the box above to see them, or update your equipment in ⚙️ Settings.</div>` : ''}
    <button class="result" data-a="wk-cx"><span style="font-size:22px">✏️</span><div class="bold">Create custom exercise</div></button>`;
}

function updateWkEst() {
  const s = ui.sheet; if (s?.type !== 'workout' || s.pick) return;
  const est = wkEstimate(s);
  const box = document.querySelector('.sheet .wk-est'); if (box) box.innerHTML = wkEstHtml(est);
  const mi = document.querySelector('[data-win=min]'); if (mi && s.minAuto && document.activeElement !== mi) mi.value = est.min;
}

function saveWorkout() {
  const s = ui.sheet;
  const items = s.items.map((it) => it.c ? it : { ...it, sets: it.sets.filter((x) => (it.k === 't' ? +x.s > 0 : +x.r > 0)) })
    .filter((it) => (it.c ? +it.c.min > 0 : it.sets.length));
  if (!items.length) return toast('Add at least one set with reps (or minutes for cardio).');
  const before = personalRecords();
  const est = wkEstimate({ ...s, items });
  const muscles = [...new Set(items.map((it) => muscleLabel((exById(it.id, S.gymCustom) || it).m)))].filter(Boolean);
  const name = s.name.trim() || (muscles.length ? muscles.slice(0, 2).join(' & ') + ' workout' : 'Workout');
  const entry = { id: s.id || uid(), kind: 'workout', name, icon: '🏋️', min: est.min, kcal: est.kcal, vol: est.vol, items };
  const d = getDay(ui.date, true);
  const idx = d.ex.findIndex((x) => x.id === entry.id);
  if (idx >= 0) d.ex[idx] = entry; else d.ex.push(entry);
  save(); closeSheet(); render();
  const after = personalRecords();
  const pr = Object.keys(after).find((id) => items.some((it) => it.id === id) && (!before[id] || after[id].w > before[id].w) && before[id]);
  if (pr) celebrate('🏆', '', 'New personal record!', `${after[pr].n}: ${fmtWt(after[pr].w)} × ${after[pr].r}. Strong work!`);
  else toast(`🔥 ${fmt(est.kcal)} kcal · ${est.min} min saved`);
}

function sheetSettings() {
  const p = S.profile, t = targets(p, weightOn(today()));
  const st = S.settings;
  return `<h2>⚙️ Settings</h2>
    <section class="card" style="box-shadow:none;background:var(--card-2)">
      <div class="row between"><div><div class="bold">${esc(p.name || 'Profile')}</div>
      <div class="small muted">${p.sex}, ${p.age}y · ${p.units === 'imperial' ? `${Math.floor(p.heightCm / 30.48)}'${Math.round((p.heightCm / 2.54) % 12)}"` : Math.round(p.heightCm) + ' cm'} · ${fmtW(weightOn(today()))} · ${ACTIVITY[p.activity].label}</div>
      <div class="small">Maintenance <b>${fmt(t.tdee)}</b> · Target <b>${fmt(t.goal)}</b> kcal</div></div>
      <button class="btn sm" data-a="edit-profile">Edit</button></div>
    </section>
    <label class="field"><span>Eat back exercise calories: <b>${p.eatBack ?? 50}%</b></span>
      <input type="range" min="0" max="100" step="25" value="${p.eatBack ?? 50}" data-set="eatBack">
      <small class="muted">Trackers often overestimate burn. 50% is a safe middle ground; 0% for faster fat loss.</small></label>
    <label class="field"><span>Step tracking</span><div class="seg">${[[true, '👟 On'], [false, 'Off']].map(([v, l]) => `<button data-a="steps-toggle" data-v="${v}" class="${stepsOn() === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <small class="muted">Turn off if you only do gym or home workouts. Streaks and calorie targets don't depend on steps.</small></label>
    ${stepsOn() ? `<label class="field"><span>Daily step goal</span><input class="input" type="number" inputmode="numeric" data-set="stepGoal" value="${p.stepGoal}"></label>` : ''}

    <h3 style="margin-top:20px">🏋️ Training setup</h3>
    <label class="field"><span>Where you train</span><div class="seg" style="flex-wrap:wrap">${Object.entries(EQUIP_PRESETS).map(([k, x]) => `<button data-a="train-set" data-v="${k}" class="${p.train === k ? 'on' : ''}">${x.label}</button>`).join('')}</div></label>
    <div class="small muted" style="margin-bottom:8px">Equipment available (tap to toggle). The exercise library only shows what you can do.</div>
    <div class="chips wrap" style="margin-bottom:8px">${EQUIPMENT.filter((q) => !q.always).map((q) => `<button class="chip ${(p.equip || []).includes(q.id) ? 'on' : ''}" data-a="equip-toggle" data-id="${q.id}">${q.i} ${esc(q.n)}</button>`).join('')}</div>
    ${S.gymCustom.length ? `<details style="margin-bottom:8px"><summary class="small muted">My custom exercises (${S.gymCustom.length})</summary><ul class="list-plain small">${S.gymCustom.map((x) => `<li><span>${esc(x.n)} <span class="tiny muted">${esc(muscleLabel(x.m))}</span></span><button class="del" data-a="cx-del" data-id="${esc(x.id)}">✕</button></li>`).join('')}</ul></details>` : ''}

    ${p.sex === 'female' ? `<h3 style="margin-top:20px">🌸 Menstrual cycle</h3>
    <label class="field"><span>Adjust targets to my cycle</span><div class="seg">${[[true, 'On'], [false, 'Off']].map(([v, l]) => `<button data-a="cycle-set" data-k="on" data-v="${v}" class="${!!p.cycle?.on === v ? 'on' : ''}">${l}</button>`).join('')}</div></label>
    ${p.cycle?.on ? `<div class="grid2">
      <label class="field"><span>Cycle length (days)</span><input class="input" type="number" inputmode="numeric" data-set="cycleLen" value="${p.cycle.len}"></label>
      <label class="field"><span>Period length (days)</span><input class="input" type="number" inputmode="numeric" data-set="periodLen" value="${p.cycle.period}"></label></div>
      ${cycleStats(S.periods, p.cycle).learned ? `<div class="tiny muted" style="margin:-6px 0 10px">Using your logged average of <b>${cycleStats(S.periods, p.cycle).len} days</b> instead.</div>` : ''}
      <label class="field"><span>Hormonal contraception</span><div class="seg">${[[true, 'Yes'], [false, 'No']].map(([v, l]) => `<button data-a="cycle-set" data-k="hc" data-v="${v}" class="${!!p.cycle.hc === v ? 'on' : ''}">${l}</button>`).join('')}</div>
        <small class="muted">With hormonal contraception, phases are shown but calorie targets aren't adjusted.</small></label>
      <button class="btn secondary" data-a="period-sheet" style="margin-bottom:8px">🩸 Period dates (${S.periods.length})</button>` : ''}` : ''}
    <label class="field"><span>Diet preference (meal plans)</span><select class="input" data-set="diet">${[['veg', 'Vegetarian'], ['egg', 'Eggetarian'], ['nonveg', 'Non-vegetarian']].map(([k, l]) => `<option value="${k}" ${p.diet === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field"><span>Theme</span><div class="seg">${[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([k, l]) => `<button data-a="theme" data-v="${k}" class="${st.theme === k ? 'on' : ''}">${l}</button>`).join('')}</div></label>

${aiSettings(st)}

    <h3 style="margin-top:20px">Your data</h3>
    <div class="small muted" style="margin-bottom:10px">Everything is stored locally in this browser on this device. App updates keep your data and streak. Clearing site data, uninstalling, or switching browser, device or web address starts fresh, so export a backup regularly.${S.flags.lastExport ? ` Last backup: ${parseKey(S.flags.lastExport).toLocaleDateString()}.` : ''}</div>
    <div class="btn-row" style="margin-bottom:8px"><button class="btn secondary" data-a="export">⬇ Export</button>
      <label class="btn secondary" style="text-align:center">⬆ Import<input type="file" accept="application/json" data-a="import" hidden></label></div>
    ${deferredInstall ? '<button class="btn ghost" data-a="install" style="margin-bottom:8px">📲 Install app</button>' : ''}
    <button class="btn danger" data-a="reset">Delete all data</button>
    <div class="tiny muted center" style="margin-top:14px">HealthTrack · estimates only, not medical advice.</div>`;
}

function aiSettings(st) {
  const c = aiConfig(st), p = PROVIDERS[c.provider];
  const opt = (k, l, cur) => `<option value="${esc(k)}" ${cur === k ? 'selected' : ''}>${esc(l || k)}</option>`;
  const name = p.label.split(' (')[0];
  const where = c.provider === 'custom' ? 'your own server' : name;
  return `<h3 style="margin-top:20px">✨ AI food recognition</h3>
    <div class="small muted" style="margin-bottom:10px">Recognise meals from photos and free-text descriptions. Pick any provider you have a key for. Keys stay on this device and go only to the provider you choose; usage is billed to your account there.</div>
    <label class="field"><span>AI provider</span><select class="input" data-set="provider">
      ${Object.entries(PROVIDERS).map(([k, v]) => opt(k, v.label + (st.keys?.[k] || (k === 'custom' && st.baseUrl) ? ' ✓' : ''), c.provider)).join('')}
    </select></label>
    ${p.needsUrl ? `<label class="field"><span>Server URL (OpenAI-compatible)</span><input class="input" type="url" inputmode="url" data-set="baseUrl" value="${esc(st.baseUrl || '')}" placeholder="${p.urlHint}" autocomplete="off">
      <small class="muted">Ollama: http://localhost:11434/v1 · LM Studio: http://localhost:1234/v1 · or Groq, Together, Mistral, DeepSeek etc. Use a model that can see images for photos.</small></label>` : ''}
    <label class="field"><span>${esc(name)} API key${p.keyOptional ? ' (optional)' : ''}</span>
      <input class="input" type="password" data-set="aikey" value="${esc(c.apiKey)}" placeholder="${p.keyHint}" autocomplete="off">
      ${p.keyUrl ? `<small class="muted">Get one at <a href="${p.keyUrl}" target="_blank" rel="noopener">${new URL(p.keyUrl).host}</a></small>` : ''}</label>
    <label class="field"><span>Model</span>${p.fixedModels
      ? `<select class="input" data-set="aimodel">${p.models.map(([k, l]) => opt(k, l, c.model)).join('')}</select>`
      : `<input class="input" data-set="aimodel" list="ai-models" value="${esc(st.models?.[c.provider] || '')}" placeholder="${esc(p.def)}" autocomplete="off" autocapitalize="off" spellcheck="false">
        <datalist id="ai-models">${p.models.map(([k]) => `<option value="${esc(k)}">`).join('')}</datalist>
        <small class="muted">Leave blank for ${esc(p.def)}, or type any model name your provider offers.</small>`}</label>
    <button class="btn secondary" data-a="ai-test" ${aiReady(st) ? '' : 'disabled'}>Test connection</button>
    <div class="tiny muted" style="margin-top:6px">Requests are sent directly to ${esc(where)}.</div>`;
}

// =====================================================================
// Actions
// =====================================================================
const A = {
  nav: (el) => { ui.view = el.dataset.view; if (ui.view !== 'today' && ui.view !== 'food' && ui.view !== 'activity') ui.date = today(); closeSheet(); render(); window.scrollTo(0, 0); },
  date: (el) => { const n = addDays(ui.date, +el.dataset.d); if (n <= today()) { ui.date = n; render(); } },
  'date-today': () => { ui.date = today(); render(); },
  settings: () => openSheet({ type: 'settings' }),
  'sheet-bg': (el, e) => { if (e.target === el) closeSheet(); },

  // onboarding
  'onb-set': (el) => {
    const d = ui.onb.d; let v = el.dataset.v;
    if (['rateKg', 'stepGoal'].includes(el.dataset.k)) v = +v;
    if (['cycleOn', 'hc'].includes(el.dataset.k)) v = v === 'true';
    d[el.dataset.k] = v; if (el.dataset.k === 'goal' && v === 'gain' && d.rateKg > 0.5) d.rateKg = 0.25; render(); },
  'onb-back': () => { ui.onb.step--; render(); },
  'onb-cancel': () => { ui.onb = null; render(); },
  'onb-next': () => {
    const err = onbValidate(); if (err) return toast(err);
    const o = ui.onb;
    if (ONB_STEPS[o.step] === 'result') {
      const p = normalizeProfile(o.d);
      const prevW = S.profile ? weightOn(today()) : null;
      S.profile = p;
      if (p.cycle.on && o.d.lastPeriod && !S.periods.includes(o.d.lastPeriod)) addPeriod(o.d.lastPeriod);
      if (prevW == null || Math.abs(prevW - p.weightKg) > 0.05) {
        S.weights = S.weights.filter((w) => w.date !== today());
        S.weights.push({ date: today(), kg: Math.round(p.weightKg * 10) / 10 });
        S.weights.sort((a, b) => a.date.localeCompare(b.date));
      }
      const edit = o.edit;
      ui.onb = null; save(); render();
      if (!edit) setTimeout(() => celebrate('🎉', '', 'Welcome aboard!', 'Log your first meal to start your streak. Tap + any time.'), 200);
      else toast('Profile updated');
      return;
    }
    o.step++; render(); window.scrollTo(0, 0);
  },

  // food
  add: (el) => openAdd(el.dataset.meal),
  fab: () => openAdd(),
  'add-meal': (el) => { ui.sheet.meal = el.dataset.meal; renderSheet(); },
  'add-tab': (el) => { Object.assign(ui.sheet, { tab: el.dataset.tab, focus: el.dataset.tab === 'search' ? '#food-q' : null }); renderSheet(); },
  pick: (el) => { const f = ui.sheet._list[+el.dataset.i]; Object.assign(ui.sheet, { sel: f, mult: 1, grams: '' }); renderSheet(); },
  'sel-back': () => { ui.sheet.sel = null; renderSheet(); },
  mult: (el) => { const s = ui.sheet; s.grams = ''; s.mult = Math.max(0.25, Math.round((s.mult + +el.dataset.d) * 100) / 100); renderSheet(); },
  'mult-set': (el) => { Object.assign(ui.sheet, { mult: +el.dataset.v, grams: '' }); renderSheet(); },
  'sel-add': () => {
    const s = ui.sheet, f = s.sel;
    const mult = s.grams ? +s.grams / f.g : s.mult;
    addEntries([foodToEntry(f, mult, s.grams ? `${s.grams} g` : null)], 'db');
  },
  'desc-local': () => {
    const s = ui.sheet;
    const { items, unknown } = parseFoodText(s.text, S.custom);
    if (!items.length) { toast(aiReady(S.settings) ? 'Not recognised offline — try ✨ AI estimate.' : 'Not recognised. Try simpler names or Quick add.'); return; }
    Object.assign(s, { review: items, unknown, notes: '', src: 'text' }); renderSheet();
  },
  'desc-ai': () => runAI(false),
  'photo-ai': () => runAI(true),
  'rv-toggle': (el) => { const x = ui.sheet.review[+el.dataset.i]; x.on = x.on === false; renderSheet(); },
  'rv-scale': (el) => { scaleReview(+el.dataset.i, Math.round(ui.sheet.review[+el.dataset.i].kcal * +el.dataset.f)); renderSheet(); },
  'rv-cancel': () => { ui.sheet.review = null; renderSheet(); },
  'rv-add': () => {
    const s = ui.sheet;
    const items = s.review.filter((x) => x.on !== false && +x.kcal > 0);
    addEntries(items, s.src === 'ai' || s.src === 'photo' ? 'ai' : 'text', s.src === 'photo' ? s.img?.thumb : null);
  },
  'quick-add': () => {
    const q = ui.sheet.quick;
    if (!(+q.kcal > 0)) return toast('Enter calories');
    const name = (q.name || '').trim() || 'Quick add';
    const f = { n: name, s: '1 serving', g: 0, k: +q.kcal, p: +q.p || 0, c: +q.c || 0, f: +q.f || 0, a: [name.toLowerCase()] };
    if (q.save) S.custom = [f, ...S.custom.filter((x) => x.n !== name)];
    addEntries([foodToEntry(f, 1, '1 serving')], 'manual');
  },
  'del-food': (el) => { const d = getDay(); d.food = d.food.filter((x) => x.id !== el.dataset.id); save(); render(); toast('Removed'); },
  fav: (el) => {
    const x = getDay().food.find((i) => i.id === el.dataset.id); if (!x) return;
    const f = entryToFood(x);
    if (S.favorites.some((v) => v.n === f.n)) { S.favorites = S.favorites.filter((v) => v.n !== f.n); toast('Removed from favourites'); }
    else { S.favorites.unshift(f); toast('★ Saved to favourites'); }
    save(); render();
  },
  'copy-y': (el) => {
    const y = getDay(addDays(ui.date, -1));
    const items = y.food.filter((x) => x.meal === el.dataset.meal);
    const d = getDay(ui.date, true); const wasEmpty = !d.food.length;
    d.food.push(...items.map((x) => ({ ...x, id: uid(), at: Date.now() })));
    save(); render(); toast(`Copied ${items.length} item(s)`);
    if (wasEmpty) afterFoodLogged(ui.date);
  },

  // activity
  'steps-sheet': () => openSheet({ type: 'steps', focus: '#steps-in' }),
  'steps-add': (el) => { const d = getDay(ui.date, true); d.steps = (d.steps || 0) + +el.dataset.n; save(); if (el.dataset.close) closeSheet(); render(); toast(`+${fmt(+el.dataset.n)} steps`); },
  'steps-save': () => { const v = +$('#steps-in').value; if (!(v >= 0)) return; getDay(ui.date, true).steps = Math.round(v); save(); closeSheet(); render(); },
  water: (el) => { const d = getDay(ui.date, true); const i = +el.dataset.i; d.water = d.water === i + 1 ? i : i + 1; save(); render(); },
  'water-add': (el) => { const d = getDay(ui.date, true); d.water = Math.max(0, (d.water || 0) + +el.dataset.n); save(); render(); },
  'ex-sheet': () => openSheet({ type: 'ex', ex: null, min: 30, q: '', focus: '#ex-q' }),
  'ex-pick': (el) => {
    const n = el.dataset.n;
    if (n === '__custom') {
      const name = prompt('Activity name'); if (!name) return;
      ui.sheet.ex = { n: name, met: 5, i: '💪' };
    } else ui.sheet.ex = EXERCISES.find((x) => x.n === n);
    ui.sheet.kcalOverride = null; renderSheet();
  },
  'ex-clear': () => { ui.sheet.ex = null; renderSheet(); },
  'ex-min': (el) => { ui.sheet.min = Math.max(5, (+ui.sheet.min || 0) + +el.dataset.d); ui.sheet.kcalOverride = null; renderSheet(); },
  'ex-min-set': (el) => { ui.sheet.min = +el.dataset.v; ui.sheet.kcalOverride = null; renderSheet(); },
  'ex-add': () => {
    const s = ui.sheet; const kcal = s.kcalOverride ?? exerciseKcal(s.ex.met, weightOn(), +s.min);
    getDay(ui.date, true).ex.push({ id: uid(), name: s.ex.n, icon: s.ex.i, min: +s.min, kcal: Math.round(kcal) });
    save(); closeSheet(); render(); toast(`🔥 ${fmt(kcal)} kcal burned`);
  },
  'del-ex': (el) => {
    const d = getDay(); const x = d.ex.find((i) => i.id === el.dataset.id);
    if (x?.kind === 'workout' && !confirm(`Delete "${x.name}"?`)) return;
    d.ex = d.ex.filter((i) => i.id !== el.dataset.id); save(); render();
  },
  'steps-on': () => { S.profile.stepGoal = 8000; save(); render(); toast('👟 Step tracking on'); },
  'steps-toggle': (el) => {
    const p = S.profile;
    if (el.dataset.v === 'true') p.stepGoal = p.stepGoal || p.lastStepGoal || 8000;
    else { if (p.stepGoal) p.lastStepGoal = p.stepGoal; p.stepGoal = 0; }
    save(); renderSheet(); render();
  },

  // workouts
  'wk-new': () => openWorkout(),
  'wk-repeat': () => { const w = lastWorkout(); if (w) openWorkout(w, true); },
  'wk-edit': (el) => { const w = getDay().ex.find((x) => x.id === el.dataset.id); if (w) openWorkout(w); },
  'wk-pick': () => { Object.assign(ui.sheet, { pick: true, q: '', focus: '#wk-q' }); renderSheet(); },
  'wk-pick-back': () => { ui.sheet.pick = false; renderSheet(); },
  'wk-mf': (el) => { ui.sheet.mf = el.dataset.v; renderSheet(); },
  'wk-all': (el) => { ui.sheet.all = !el.checked; renderSheet(); },
  'wk-add': (el) => {
    const ex = allGymEx().find((x) => x.id === el.dataset.id); if (!ex) return;
    ui.sheet.items.push(newItem(ex)); ui.sheet.pick = false; renderSheet();
    const sh = document.querySelector('.sheet'); if (sh) sh.scrollTop = sh.scrollHeight;
  },
  'wk-del': (el) => { ui.sheet.items.splice(+el.dataset.i, 1); renderSheet(); },
  'wk-set-add': (el) => { const it = ui.sheet.items[+el.dataset.i]; const last = it.sets[it.sets.length - 1]; it.sets.push(last ? { ...last } : it.k === 't' ? { s: 30 } : { w: '', r: 10 }); renderSheet(); },
  'wk-set-del': (el) => { ui.sheet.items[+el.dataset.i].sets.splice(+el.dataset.j, 1); renderSheet(); },
  'wk-lvl': (el) => { ui.sheet.items[+el.dataset.i].c.lvl = +el.dataset.v; renderSheet(); },
  'wk-min': (el) => { const s = ui.sheet; s.min = Math.max(5, wkEstimate(s).min + +el.dataset.d); s.minAuto = false; renderSheet(); },
  'wk-save': () => saveWorkout(),
  'wk-cx': () => { ui.sheet.cx = { n: ui.sheet.q || '', k: 'w', m: ui.sheet.mf && ui.sheet.mf !== 'cardio' ? ui.sheet.mf : 'chest' }; ui.sheet.focus = '#wk-cxn'; renderSheet(); },
  'wk-cx-cancel': () => { ui.sheet.cx = null; renderSheet(); },
  'wk-cx-k': (el) => { ui.sheet.cx.k = el.dataset.v; renderSheet(); },
  'wk-cx-save': () => {
    const c = ui.sheet.cx; const n = c.n.trim(); if (!n) return toast('Enter a name');
    const ex = { id: 'c-' + uid(), n, m: c.m, e: ['mat'], k: c.k, custom: true, ...(c.k === 't' ? { met: 5 } : c.k === 'b' ? { rom: 0.3, bw: 0.6 } : { rom: 0.4 }) };
    S.gymCustom = [ex, ...S.gymCustom]; save();
    ui.sheet.items.push(newItem(ex)); Object.assign(ui.sheet, { cx: null, pick: false }); renderSheet();
  },
  'cx-del': (el) => { S.gymCustom = S.gymCustom.filter((x) => x.id !== el.dataset.id); save(); renderSheet(); },
  'train-set': (el) => { S.profile.train = el.dataset.v; S.profile.equip = [...EQUIP_PRESETS[el.dataset.v].equip]; save(); renderSheet(); render(); },
  'equip-toggle': (el) => {
    const id = el.dataset.id, eq = S.profile.equip || [];
    S.profile.equip = eq.includes(id) ? eq.filter((x) => x !== id) : [...eq, id];
    save(); renderSheet();
  },

  // menstrual cycle
  'cycle-set': (el) => {
    S.profile.cycle = { on: false, len: 28, period: 5, hc: false, ...S.profile.cycle, [el.dataset.k]: el.dataset.v === 'true' };
    save(); renderSheet(); render();
  },
  'period-sheet': () => openSheet({ type: 'period' }),
  'period-start': () => {
    if (!addPeriod(ui.date)) return toast('A period start is already logged a few days before this date.');
    save(); render(); toast('🩸 Period start logged — targets updated');
  },
  'period-add': () => {
    const v = $('#period-in').value; if (!v || v > today()) return toast('Pick a date up to today');
    if (!addPeriod(v)) return toast('Already logged within a few days of that date.');
    save(); renderSheet(); render();
  },
  'period-del': (el) => { S.periods = S.periods.filter((d) => d !== el.dataset.d); save(); renderSheet(); render(); },
  'weight-sheet': () => openSheet({ type: 'weight', focus: '#w-in' }),
  'weight-save': () => {
    const v = parseFloat($('#w-in').value); if (!(v > 0)) return toast('Enter a weight');
    const kg = Math.round(dispToKg(v) * 10) / 10;
    S.weights = S.weights.filter((w) => w.date !== ui.date); S.weights.push({ date: ui.date, kg });
    S.weights.sort((a, b) => a.date.localeCompare(b.date));
    S.profile.weightKg = S.weights[S.weights.length - 1].kg;
    save(); closeSheet(); render();
    if (goalReached() && !S.flags.goalCelebrated) { S.flags.goalCelebrated = true; save(); celebrate('🏆', '', 'Goal weight reached!', 'Amazing work. Update your goal in Settings to keep going.'); }
    else toast('Weight saved');
  },
  'del-weight': (el) => { S.weights = S.weights.filter((w) => w.date !== el.dataset.date); save(); render(); },

  // plan
  'plan-gen': () => {
    if (S.plan && !confirm('Replace your current week plan?')) return;
    const t = targets(S.profile, weightOn(today()));
    S.plan = generateWeekPlan(t.goal, S.profile.diet, S.custom, t.protein);
    S.shopDone = []; save(); render(); toast('📅 New week plan ready');
  },
  'plan-empty': () => { S.plan = emptyPlan(); save(); render(); },
  'plan-clear': () => { if (confirm('Clear the whole plan?')) { S.plan = null; save(); render(); } },
  'plan-day': (el) => { ui.planDay = +el.dataset.d; render(); },
  'plan-add': (el) => openAdd(el.dataset.meal, 'plan'),
  'plan-del': (el) => { S.plan[ui.planDay][el.dataset.meal].splice(+el.dataset.i, 1); save(); render(); },
  'plan-log': () => {
    const dp = S.plan[ui.planDay] || {};
    const d = getDay(today(), true); const wasEmpty = !d.food.length;
    let n = 0;
    for (const [meal, items] of Object.entries(dp)) for (const it of items) { d.food.push({ ...it, id: uid(), meal, src: 'plan', at: Date.now() }); n++; }
    if (!n) return toast('Nothing planned for this day');
    save(); ui.view = 'today'; ui.date = today(); render(); toast(`Logged ${n} planned items`);
    if (wasEmpty) afterFoodLogged(today());
  },
  'shop-toggle': () => { ui.showShop = !ui.showShop; render(); },
  'shop-check': (el) => { const n = el.dataset.name; S.shopDone = S.shopDone.includes(n) ? S.shopDone.filter((x) => x !== n) : [...S.shopDone, n]; save(); render(); },

  // settings
  'edit-profile': () => { closeSheet(); startOnboarding(true); render(); window.scrollTo(0, 0); },
  'ai-test': async (el) => {
    if (!navigator.onLine) { toast('You are offline — AI needs internet.'); return; }
    el.disabled = true; el.textContent = 'Testing…';
    try {
      const res = await analyzeFood({ ...aiConfig(S.settings), text: '1 medium banana' });
      const x = res.items[0];
      toast(x ? `✓ Works: ${x.name} ≈ ${x.kcal} kcal` : '✓ Connected, but no items came back. Try another model.');
    } catch (e) { toast(friendlyError(e)); console.error(e); }
    if (el.isConnected) { el.disabled = false; el.textContent = 'Test connection'; }
  },
  theme: (el) => { S.settings.theme = el.dataset.v; save(); applyTheme(); renderSheet(); },
  export: () => {
    const blob = new Blob([JSON.stringify({ ...S, settings: { ...S.settings, keys: {} } }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `healthtrack-backup-${today()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    S.flags.lastExport = today(); save();
  },
  reset: () => { if (confirm('Delete ALL your data? This cannot be undone.') && confirm('Are you absolutely sure?')) { localStorage.removeItem(LS_KEY); S = DEFAULT(); ui.onb = null; closeSheet(); render(); } },
  install: async () => { if (!deferredInstall) return; deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; renderSheet(); },
};

function scaleReview(i, kcal) {
  const x = ui.sheet.review[i];
  const old = +x.kcal || 1;
  const f = kcal / old;
  x.kcal = Math.max(0, Math.round(kcal));
  x.p = Math.round(x.p * f * 10) / 10; x.c = Math.round(x.c * f * 10) / 10; x.f = Math.round(x.f * f * 10) / 10;
  x.mult = (x.mult || 1) * f;
}

async function runAI(withPhoto) {
  const s = ui.sheet;
  if (!aiReady(S.settings)) { toast('Connect an AI provider in ⚙️ Settings first'); return; }
  if (!navigator.onLine) { toast('You are offline — AI needs internet.'); return; }
  s.loading = true; renderSheet();
  try {
    const res = await analyzeFood({ ...aiConfig(S.settings), text: s.text, image: withPhoto ? s.img : null });
    if (ui.sheet !== s) return; // sheet closed meanwhile
    s.loading = false;
    if (!res.items.length) { toast(res.notes || 'No food detected.'); renderSheet(); return; }
    Object.assign(s, { review: res.items, notes: res.notes, unknown: [], src: withPhoto ? 'photo' : 'ai' });
    if (withPhoto) { S.flags.photo = true; save(); }
    renderSheet();
  } catch (e) {
    s.loading = false; renderSheet();
    toast(friendlyError(e));
    console.error(e);
  }
}

// =====================================================================
// Event wiring
// =====================================================================
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]');
  if (!el) return;
  const a = el.dataset.a;
  if (el.tagName === 'INPUT' && (el.type === 'file')) return; // handled on change
  if (el.tagName === 'INPUT' && el.type === 'checkbox' && a !== 'shop-check' && a !== 'rv-toggle' && a !== 'wk-all') return;
  if (A[a]) { A[a](el, e); }
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.in && ui.onb) { onbInput(el); return; }
  const s = ui.sheet;
  if (el.dataset.sin && s) {
    const k = el.dataset.sin;
    if (k === 'mult') { s.mult = +el.value || 0; s.grams = ''; }
    else s[k] = el.value;
    if (k === 'q') { s.focus = '#food-q'; renderSheet(); }
    else if (k === 'mult' || k === 'grams') { updateSelLive(); }
    else if (k === 'text') { const btns = document.querySelectorAll('[data-a=desc-local],[data-a=desc-ai]'); btns.forEach((b) => (b.disabled = !el.value.trim() || (b.dataset.a === 'desc-ai' && s.loading))); }
    return;
  }
  if (el.dataset.qin && s) { s.quick[el.dataset.qin] = el.type === 'checkbox' ? el.checked : el.value; return; }
  if (el.dataset.rv !== undefined && s?.review) { scaleReview(+el.dataset.rv, +el.value || 0); updateReviewTotal(); return; }
  if (el.dataset.win && s?.type === 'workout') {
    const k = el.dataset.win, v = el.value;
    const it = s.items[+el.dataset.i];
    if (k === 'q') { s.q = v; s.focus = '#wk-q'; renderSheet(); return; }
    if (k === 'cxn') { s.cx.n = v; return; }
    if (k === 'cxm') { s.cx.m = v; return; }
    if (k === 'name') s.name = v;
    else if (k === 'min') { s.min = +v || 0; s.minAuto = false; }
    else if (k === 'w') it.sets[+el.dataset.j].w = v === '' ? '' : Math.round(dispToKg(+v) * 100) / 100;
    else if (k === 'r') it.sets[+el.dataset.j].r = v === '' ? '' : Math.max(0, Math.round(+v));
    else if (k === 's') it.sets[+el.dataset.j].s = v === '' ? '' : Math.max(0, Math.round(+v));
    else if (k === 'cmin') it.c.min = +v || 0;
    else if (['speed', 'incline', 'watts'].includes(k)) it.c[k] = v === '' ? '' : +v;
    updateWkEst();
    return;
  }
  if (el.dataset.ein && s) {
    const k = el.dataset.ein;
    if (k === 'q') { s.q = el.value; s.focus = '#ex-q'; renderSheet(); }
    else if (k === 'min') { s.min = el.value; s.kcalOverride = null; const ki = document.querySelector('[data-ein=kcal]'); if (ki && s.ex) ki.value = exerciseKcal(s.ex.met, weightOn(), +el.value || 0); updateExBtn(); }
    else if (k === 'kcal') { s.kcalOverride = +el.value || 0; updateExBtn(); }
    return;
  }
  if (el.dataset.set && S.profile) {
    const k = el.dataset.set;
    const prov = aiConfig(S.settings).provider;
    if (k === 'aikey') S.settings.keys[prov] = el.value.trim();
    else if (k === 'aimodel') S.settings.models[prov] = el.value.trim();
    else if (k === 'baseUrl') S.settings.baseUrl = el.value.trim();
    if (['aikey', 'baseUrl'].includes(k)) { const b = document.querySelector('[data-a=ai-test]'); if (b) b.disabled = !aiReady(S.settings); }
    else if (k === 'provider') { S.settings.provider = el.value; save(); renderSheet(); return; }
    else if (k === 'eatBack') { S.profile.eatBack = +el.value; el.previousElementSibling.querySelector('b').textContent = el.value + '%'; }
    else if (k === 'stepGoal') S.profile.stepGoal = Math.max(1000, +el.value || 8000);
    else if (k === 'diet') S.profile.diet = el.value;
    else if (k === 'cycleLen' || k === 'periodLen') {
      const n = +el.value;
      if (k === 'cycleLen' && n >= 21 && n <= 45) S.profile.cycle.len = n;
      else if (k === 'periodLen' && n >= 2 && n <= 10) S.profile.cycle.period = n;
      else return;
    }
    save(); render();
  }
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset.a === 'photo-file' && el.files?.[0]) {
    try { ui.sheet.img = await prepareImage(el.files[0]); renderSheet(); }
    catch { toast('Could not read that image'); }
  }
  if (el.dataset.a === 'import' && el.files?.[0]) {
    try {
      const data = JSON.parse(await el.files[0].text());
      if (!data.profile || !data.days) throw new Error('bad');
      if (!confirm('Replace current data with this backup?')) return;
      const keys = S.settings.keys;
      S = migrate(data); S.settings.keys = keys;
      save(); closeSheet(); render(); toast('Backup restored');
    } catch { toast('Invalid backup file'); }
  }
});

function updateSelLive() {
  const s = ui.sheet; if (!s?.sel) return;
  const mult = s.grams ? +s.grams / s.sel.g : s.mult;
  const e = foodToEntry(s.sel, mult || 0);
  const bs = document.querySelector('.sheet .big-stat');
  if (bs) bs.innerHTML = `<div class="v num">${fmt(e.kcal)}</div><div class="l">kcal · P ${e.p}g · C ${e.c}g · F ${e.f}g</div>`;
  const btn = document.querySelector('[data-a=sel-add]'); if (btn) btn.disabled = !(mult > 0);
  if (s.grams) { const mi = document.querySelector('[data-sin=mult]'); if (mi && document.activeElement !== mi) mi.value = ''; }
}
function updateReviewTotal() {
  const s = ui.sheet;
  const total = s.review.filter((x) => x.on !== false).reduce((a, x) => a + (+x.kcal || 0), 0);
  const el = document.querySelector('.sheet .row.between .bold.num'); if (el) el.textContent = `${fmt(total)} kcal`;
}
function updateExBtn() {
  const s = ui.sheet; const kcal = s.kcalOverride ?? exerciseKcal(s.ex.met, weightOn(), +s.min || 0);
  const b = document.querySelector('[data-a=ex-add]'); if (b) { b.textContent = `Add ${fmt(kcal)} kcal`; b.disabled = !(kcal > 0); }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.sheet) closeSheet();
  if (e.key === 'Enter' && e.target.id === 'steps-in') A['steps-save']();
  if (e.key === 'Enter' && e.target.id === 'w-in') A['weight-save']();
  if (e.key === 'Enter' && e.target.dataset?.in && ui.onb) A['onb-next']();
});

// Day rollover while app stays open
let lastDay = today();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && today() !== lastDay) {
    if (ui.date === lastDay) ui.date = today();
    lastDay = today(); applyFreezes(); render();
  }
});

// =====================================================================
// PWA
// =====================================================================
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(console.warn));
}

// =====================================================================
// Boot
// =====================================================================
if (S.profile) applyFreezes();
// Ask the browser to keep our storage even under disk pressure (installed PWAs are usually granted this).
navigator.storage?.persist?.().catch(() => { });
render();
if (S.profile && location.hash === '#add') { history.replaceState(null, '', location.pathname); openAdd(); }
