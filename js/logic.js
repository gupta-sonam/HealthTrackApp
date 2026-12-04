// Pure calculation & parsing helpers (no DOM).
import { FOODS, COMBOS } from './foods.js';

export const ACTIVITY = {
  sedentary: { f: 1.2, label: 'Sedentary', hint: 'Desk job, little exercise', steps: 3000 },
  light: { f: 1.375, label: 'Lightly active', hint: 'Light exercise 1–3 days/week', steps: 5000 },
  moderate: { f: 1.55, label: 'Moderately active', hint: 'Exercise 3–5 days/week', steps: 7500 },
  active: { f: 1.725, label: 'Very active', hint: 'Hard exercise 6–7 days/week', steps: 10000 },
  athlete: { f: 1.9, label: 'Athlete', hint: 'Physical job or 2× training/day', steps: 12500 },
};

export const MEALS = [
  { id: 'breakfast', label: 'Breakfast', icon: '🌅', share: 0.25 },
  { id: 'lunch', label: 'Lunch', icon: '☀️', share: 0.35 },
  { id: 'snack', label: 'Snacks', icon: '🍎', share: 0.1 },
  { id: 'dinner', label: 'Dinner', icon: '🌙', share: 0.3 },
];

export const KCAL_PER_KG = 7700;

// ---------- dates ----------
export const pad = (n) => String(n).padStart(2, '0');
export const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); };
export const daysBetween = (a, b) => Math.round((parseKey(b) - parseKey(a)) / 86400000);

// ---------- body math ----------
export function bmr({ sex, weightKg, heightCm, age }) {
  // Mifflin–St Jeor
  return 10 * weightKg + 6.25 * heightCm - 5 * age + (sex === 'male' ? 5 : -161);
}

export function bmi(weightKg, heightCm) {
  const m = heightCm / 100;
  return weightKg / (m * m);
}

export function bmiCategory(v) {
  if (v < 18.5) return 'Underweight';
  if (v < 25) return 'Healthy';
  if (v < 30) return 'Overweight';
  return 'Obese';
}

/**
 * Full set of targets for a profile at a given body weight.
 * adj (optional) = day-specific adjustments, e.g. from the menstrual cycle: { kcal, protein (g/kg), waterMl }.
 */
export function targets(profile, weightKg = profile.weightKg, adj = null) {
  const p = { ...profile, weightKg };
  const b = bmr(p);
  const act = ACTIVITY[p.activity] || ACTIVITY.light;
  const cycleKcal = adj?.kcal || 0;
  const tdee = b * act.f + cycleKcal;
  const dailyAdj = ((p.rateKg || 0) * KCAL_PER_KG) / 7;
  let goalKcal = tdee;
  if (p.goal === 'lose') goalKcal = tdee - dailyAdj;
  if (p.goal === 'gain') goalKcal = tdee + dailyAdj;
  const floor = p.sex === 'male' ? 1500 : 1200;
  const floored = p.goal === 'lose' && goalKcal < floor;
  goalKcal = Math.max(goalKcal, p.goal === 'lose' ? floor : 0);

  const proteinPerKg = (p.goal === 'maintain' ? 1.6 : 1.8) + (adj?.protein || 0);
  // For higher body-fat, base protein on the weight at BMI 25 (closer to lean mass).
  const refKg = Math.min(weightKg, 25 * (p.heightCm / 100) ** 2);
  const protein = Math.round(refKg * proteinPerKg);
  const fat = Math.round((goalKcal * 0.27) / 9);
  const carbs = Math.max(0, Math.round((goalKcal - protein * 4 - fat * 9) / 4));
  return {
    bmr: Math.round(b),
    tdee: Math.round(tdee),
    goal: Math.round(goalKcal),
    floored,
    protein, carbs, fat,
    fiber: Math.round((goalKcal / 1000) * 14),
    waterMl: Math.round((weightKg * 35 + (adj?.waterMl || 0)) / 250) * 250,
    baselineSteps: act.steps,
    cycleKcal: Math.round(cycleKcal),
  };
}

export const kcalPerStep = (kg) => 0.0005 * kg;
export const exerciseKcal = (met, kg, minutes) => Math.round(met * kg * (minutes / 60));

/** Everything the dashboard needs to know about one day. */
export function daySummary(day, profile, weightKg, adj = null) {
  const t = targets(profile, weightKg, adj);
  const food = day?.food || [];
  const ex = day?.ex || [];
  const sum = (k) => food.reduce((a, x) => a + (Number(x[k]) || 0), 0);
  const eaten = Math.round(sum('kcal'));
  const protein = Math.round(sum('p'));
  const carbs = Math.round(sum('c'));
  const fat = Math.round(sum('f'));
  const exKcal = Math.round(ex.reduce((a, x) => a + (Number(x.kcal) || 0), 0));
  const steps = day?.steps || 0;
  const extraSteps = Math.max(0, steps - t.baselineSteps);
  const stepKcal = Math.round(extraSteps * kcalPerStep(weightKg));
  const stepKcalTotal = Math.round(steps * kcalPerStep(weightKg));
  const burnedExtra = exKcal + stepKcal;
  const eatBack = (profile.eatBack ?? 50) / 100;
  const budget = Math.round(t.goal + burnedExtra * eatBack);
  const remaining = budget - eaten;
  const maintenance = t.tdee + burnedExtra; // what you actually burned today (est.)
  const balance = eaten - maintenance; // negative = deficit
  const band = Math.max(100, Math.round(maintenance * 0.05));
  let status = 'maintenance';
  if (balance < -band) status = 'deficit';
  else if (balance > band) status = 'surplus';

  const want = profile.goal === 'lose' ? 'deficit' : profile.goal === 'gain' ? 'surplus' : 'maintenance';
  const onTrack = status === want;
  return {
    t, eaten, protein, carbs, fat, exKcal, steps, stepKcal, stepKcalTotal, burnedExtra,
    budget, remaining, maintenance, balance, status, want, onTrack, band,
    logged: food.length > 0,
  };
}

export function verdict(s, profile, isToday) {
  const abs = Math.abs(Math.round(s.balance));
  const so = isToday ? 'So far today' : 'This day';
  const kg = (abs / KCAL_PER_KG).toFixed(2);
  if (!s.logged) return { tone: 'muted', title: 'Nothing logged yet', text: 'Log your meals to see your energy balance.' };
  const base = {
    deficit: { title: `Deficit · ${abs} kcal`, text: `${so} you're ${abs} kcal under maintenance (≈ ${kg} kg of fat).` },
    surplus: { title: `Surplus · ${abs} kcal`, text: `${so} you're ${abs} kcal over maintenance (≈ ${kg} kg potential gain).` },
    maintenance: { title: 'Maintenance', text: `${so} you're within ±${s.band} kcal of maintenance.` },
  }[s.status];
  let advice = '';
  const goalWord = { lose: 'fat loss', gain: 'weight gain', maintain: 'maintenance' }[profile.goal];
  if (s.onTrack) advice = `On track for ${goalWord}. 🎯`;
  else if (profile.goal === 'lose' && s.status === 'surplus') advice = `Over for your fat-loss goal — a walk or lighter dinner helps.`;
  else if (profile.goal === 'lose' && s.status === 'maintenance') advice = isToday ? `Close to maintenance — keep the rest of the day light.` : `Maintenance day — fine occasionally.`;
  else if (profile.goal === 'gain' && s.status !== 'surplus') advice = isToday ? `You need ${Math.max(0, s.remaining)} more kcal to hit your gain target.` : `Under-ate for your gain goal.`;
  else if (profile.goal === 'maintain') advice = `Slightly ${s.status === 'deficit' ? 'under' : 'over'} for maintenance.`;
  const tone = s.onTrack ? 'good' : (s.status === 'maintenance' ? 'warn' : 'bad');
  return { tone, title: base.title, text: base.text, advice };
}

// ---------- menstrual cycle ----------
// Evidence used (estimates, not medical advice):
// • Resting metabolism is modestly higher in the luteal phase (meta-analysis, Benton et al. 2020, PLoS One:
//   small effect, ES 0.33, weaker in newer studies; single studies ≈ 100 kcal/day). We use a conservative
//   +5% of BMR (≈ 60–90 kcal/day).
// • Energy intake and cravings rise in the luteal phase (meta-analysis, 2024): the extra budget absorbs part of that.
// • Protein breakdown is higher in the luteal phase → +0.1 g/kg protein.
// • Core temperature is ~0.3–0.5 °C higher after ovulation → +250 ml water.
// • Water retention of ~0.5–2 kg is common in the last days before and the first days of a period.
// • Hormonal contraception flattens these swings, so no adjustments are applied then.
export const CYCLE_PHASES = {
  menstrual: {
    label: 'Period', icon: '🩸', color: '#e11d48', kcalPct: 0, protein: 0, waterMl: 0,
    body: 'Hormones are at their lowest. Energy can dip and cramps are common.',
    food: 'Focus on iron (spinach, dal, rajma, eggs, red meat) with vitamin C to absorb it. Ginger and warm drinks may ease cramps.',
    train: 'Train by feel: light-to-moderate work, walks, yoga or mobility. Heavy lifting is fine if you feel good.',
  },
  follicular: {
    label: 'Follicular', icon: '🌱', color: '#16a34a', kcalPct: 0, protein: 0, waterMl: 0,
    body: 'Estrogen rises. Energy, mood and recovery usually improve.',
    food: 'Appetite is often lower, so this is a good time to stick closely to your plan.',
    train: 'Often your strongest weeks: a good time for heavier sets, PR attempts and harder intervals.',
  },
  ovulation: {
    label: 'Ovulation', icon: '✨', color: '#f59e0b', kcalPct: 0, protein: 0, waterMl: 0,
    body: 'Estrogen peaks. Strength and energy are typically high.',
    food: 'Appetite may dip briefly. Keep protein and fibre up.',
    train: 'Good for intensity. Warm up well: joints can be a little looser around ovulation.',
  },
  luteal: {
    label: 'Luteal', icon: '🌙', color: '#7c3aed', kcalPct: 0.05, protein: 0.1, waterMl: 250,
    body: 'Progesterone rises. Resting burn and body temperature go up slightly, and you may feel hungrier.',
    food: 'Your budget includes a small extra for the higher burn. Choose filling, high-protein, high-fibre foods.',
    train: 'Heat tolerance is lower, so hydrate well. Moderate, steady sessions often feel best.',
  },
  pms: {
    label: 'Late luteal (PMS)', icon: '🌧️', color: '#6366f1', kcalPct: 0.05, protein: 0.1, waterMl: 250,
    body: 'Hormones drop before your period. Bloating, cravings and water retention are common.',
    food: 'Cravings are normal: plan a portioned treat, go easy on salt, and favour magnesium-rich foods (nuts, seeds, dark chocolate, bananas).',
    train: 'Lower the intensity if you feel flat. Any movement helps mood and bloating.',
  },
};

/** Typical cycle and period length, learned from logged period starts once there are enough. */
export function cycleStats(starts = [], cfg = {}) {
  const sorted = [...new Set(starts)].sort();
  const gaps = [];
  for (let i = 1; i < sorted.length; i++) {
    const g = daysBetween(sorted[i - 1], sorted[i]);
    if (g >= 21 && g <= 45) gaps.push(g);
  }
  const recent = gaps.slice(-6);
  const learned = recent.length >= 2 ? Math.round(recent.reduce((a, x) => a + x, 0) / recent.length) : null;
  return {
    len: learned || Math.min(45, Math.max(21, +cfg.len || 28)),
    learned: !!learned,
    samples: recent.length,
    period: Math.min(10, Math.max(2, +cfg.period || 5)),
  };
}

/** Where a date falls in the cycle. Returns null if no period start is logged on or before that date. */
export function cycleInfo(starts = [], cfg = {}, k = dateKey()) {
  const sorted = [...new Set(starts)].sort();
  const last = sorted.filter((d) => d <= k).pop();
  if (!last) return null;
  const { len, period, learned } = cycleStats(sorted.filter((d) => d <= k), cfg);
  const day = daysBetween(last, k) + 1;
  const ov = Math.max(period + 2, len - 14); // ovulation ≈ 14 days before the next period
  let phase;
  if (day <= period) phase = 'menstrual';
  else if (day < ov - 1) phase = 'follicular';
  else if (day <= ov + 1) phase = 'ovulation';
  else if (day <= len - 5) phase = 'luteal';
  else phase = 'pms';
  const stale = day > len + 10; // long past the expected period: stop guessing
  const nextStart = addDays(last, len);
  return {
    day, len, period, learned, ovDay: ov, phase: stale ? null : phase, overdue: day > len, stale,
    lastStart: last, nextStart, daysToNext: daysBetween(k, nextStart),
    // The scale often reads high from ~5 days before to ~3 days into a period.
    waterRetention: !stale && (day <= 3 || day > len - 5),
  };
}

/** Day-specific target adjustments for a cycle phase (null = none). */
export function cycleAdjust(info, bmrKcal, hormonal = false) {
  if (!info?.phase || hormonal) return null;
  const ph = CYCLE_PHASES[info.phase];
  if (!ph.kcalPct && !ph.protein && !ph.waterMl) return null;
  return { kcal: Math.round(bmrKcal * ph.kcalPct), protein: ph.protein, waterMl: ph.waterMl, phase: info.phase };
}

// ---------- streaks ----------
/**
 * Computes current/longest streak. A day counts if food was logged or a freeze covers it.
 * Today not being logged yet does not break the streak (it's "at risk").
 */
export function computeStreak(days, frozen = [], today = dateKey()) {
  const active = (k) => (days[k]?.food?.length || 0) > 0;
  const covered = (k) => active(k) || frozen.includes(k);
  let cur = 0;
  let k = covered(today) ? today : addDays(today, -1);
  while (covered(k)) { cur++; k = addDays(k, -1); }
  // longest
  const keys = Object.keys(days).filter(active).concat(frozen).sort();
  let longest = 0, run = 0, prev = null;
  for (const key of [...new Set(keys)]) {
    run = prev && daysBetween(prev, key) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = key;
  }
  return { current: cur, longest: Math.max(longest, cur), todayDone: active(today) };
}

// ---------- food text parsing (offline) ----------
const NUMWORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5, quarter: 0.25, couple: 2, few: 3, ek: 1, do: 2, teen: 3, char: 4 };
const UNITS = {
  g: 1, gm: 1, gms: 1, gram: 1, grams: 1, kg: 1000, ml: 1, l: 1000, litre: 1000, liter: 1000,
};
const SERVING_WORDS = ['cup', 'cups', 'bowl', 'bowls', 'katori', 'plate', 'plates', 'piece', 'pieces', 'pc', 'pcs', 'slice', 'slices', 'glass', 'glasses', 'scoop', 'scoops', 'serving', 'servings', 'tbsp', 'tsp', 'spoon', 'spoons', 'tablespoon', 'teaspoon', 'can', 'bottle', 'pack', 'packet', 'handful', 'large', 'medium', 'small', 'of', 'x'];

function norm(s) { return s.toLowerCase().replace(/[^a-z0-9.\s/]/g, ' ').replace(/\s+/g, ' ').trim(); }

export function allFoods(custom = []) { return [...custom, ...FOODS]; }

export function searchFoods(q, custom = [], limit = 30) {
  const nq = norm(q);
  if (!nq) return [];
  const words = nq.split(' ');
  const scored = [];
  for (const f of allFoods(custom)) {
    const names = [f.n.toLowerCase(), ...(f.a || [])];
    let best = 0;
    for (const name of names) {
      if (name === nq) best = Math.max(best, 100);
      else if (name.startsWith(nq)) best = Math.max(best, 80);
      else if (name.includes(nq)) best = Math.max(best, 60);
      else {
        const hits = words.filter((w) => w.length > 1 && name.includes(w)).length;
        if (hits) best = Math.max(best, 20 + (hits / words.length) * 30);
      }
    }
    if (best) scored.push({ f, s: best - f.n.length * 0.05 });
  }
  return scored.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.f);
}

function matchFood(text, custom) {
  // Prefer the longest alias that appears in the text.
  let best = null, bestLen = 0;
  for (const f of allFoods(custom)) {
    for (const alias of [f.n.toLowerCase(), ...(f.a || [])]) {
      const re = new RegExp(`(^|\\s)${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(s|es)?(\\s|$)`);
      if (alias.length > bestLen && re.test(text)) { best = f; bestLen = alias.length; }
    }
  }
  return best;
}

/** Parse "2 roti, 1 bowl dal and 150g chicken" into estimated items using the local DB. */
export function parseFoodText(input, custom = []) {
  const parts = input.replace(/\band\b|\bwith\b|\+|&|;|\n/gi, ',').split(',').map((s) => norm(s)).filter(Boolean);
  const items = [], unknown = [];
  for (const raw of parts) {
    let txt = ` ${raw} `;
    let qty = 1, grams = null;
    const gm = txt.match(/(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|grams?|ml|l|litre|liter)\b/);
    if (gm) { grams = parseFloat(gm[1]) * UNITS[gm[2]]; txt = txt.replace(gm[0], ' '); }
    else {
      const frac = txt.match(/(\d+)\s*\/\s*(\d+)/);
      const num = txt.match(/(\d+(?:\.\d+)?)/);
      if (frac) { qty = parseInt(frac[1]) / parseInt(frac[2]); txt = txt.replace(frac[0], ' '); }
      else if (num) { qty = parseFloat(num[1]); txt = txt.replace(num[0], ' '); }
      else {
        for (const [w, v] of Object.entries(NUMWORDS)) {
          const re = new RegExp(`\\s${w}\\s`);
          if (re.test(txt)) { qty = v; txt = txt.replace(re, ' '); break; }
        }
      }
    }
    for (const w of SERVING_WORDS) txt = txt.replace(new RegExp(`\\s${w}\\s`, 'g'), ' ');
    const clean = txt.replace(/\s+/g, ' ').trim();
    const f = matchFood(` ${clean} `, custom) || matchFood(` ${raw} `, custom);
    if (!f) { unknown.push(raw); continue; }
    const mult = grams ? grams / f.g : qty;
    items.push({ ...foodToEntry(f, mult, grams ? `${grams} g` : null), from: raw });
  }
  return { items, unknown };
}

export function foodToEntry(f, mult = 1, qtyLabel = null) {
  const r = (x) => Math.round(x * mult * 10) / 10;
  return {
    name: f.n,
    qty: qtyLabel || `${fmtMult(mult)} × ${f.s}`,
    mult,
    base: { s: f.s, g: f.g, k: f.k, p: f.p, c: f.c, f: f.f },
    kcal: Math.round(f.k * mult), p: r(f.p), c: r(f.c), f: r(f.f),
  };
}

export function fmtMult(m) {
  const map = { 0.25: '¼', 0.5: '½', 0.75: '¾', 1.5: '1½', 2.5: '2½' };
  return map[m] || String(Math.round(m * 100) / 100);
}

// ---------- meal plan ----------
const dietOk = (comboDiet, pref) => pref === 'nonveg' || comboDiet === 'v' || (pref === 'egg' && comboDiet === 'e');

const PROTEIN_BOOST = {
  veg: ['Greek Yogurt', 'Whey Protein', 'Soya Chunks (cooked)'],
  egg: ['Greek Yogurt', 'Whey Protein', 'Soya Chunks (cooked)'],
  nonveg: ['Chicken Breast (cooked)', 'Greek Yogurt', 'Whey Protein'],
};

export function generateWeekPlan(goalKcal, dietPref = 'veg', custom = [], proteinTarget = 0) {
  const byName = Object.fromEntries(allFoods(custom).map((f) => [f.n, f]));
  const plan = {};
  const build = (d, combos, kcal) => {
    const day = {};
    for (const meal of MEALS) {
      const combo = combos[meal.id];
      const target = kcal * meal.share;
      const base = combo.items.reduce((a, [n, s]) => a + (byName[n]?.k || 0) * s, 0) || 1;
      // scale combo to target, rounded to 0.25 steps, within reasonable bounds
      const scale = Math.min(2.5, Math.max(0.5, Math.round((target / base) * 4) / 4));
      day[meal.id] = combo.items
        .filter(([n]) => byName[n])
        .map(([n, s]) => foodToEntry(byName[n], Math.max(0.25, Math.round(s * scale * 4) / 4)));
    }
    return day;
  };
  for (let d = 0; d < 7; d++) {
    const combos = {};
    for (const meal of MEALS) {
      const pool = COMBOS[meal.id].filter((c) => dietOk(c.d, dietPref));
      // rotate through the pool so each day differs
      combos[meal.id] = pool[(d * 3 + MEALS.indexOf(meal) * 2 + Math.floor(Math.random() * pool.length)) % pool.length];
    }
    let day = build(d, combos, goalKcal);
    const protein = Object.values(day).flat().reduce((a, x) => a + x.p, 0);
    if (proteinTarget && protein < proteinTarget * 0.85) {
      // Add a protein booster and shrink the rest of the day to keep calories on target.
      const boostName = PROTEIN_BOOST[dietPref][d % 3];
      const boost = byName[boostName];
      const servings = Math.min(2, Math.max(1, Math.round((proteinTarget - protein) / boost.p)));
      day = build(d, combos, goalKcal - boost.k * servings);
      day.snack.push(foodToEntry(boost, servings));
    }
    plan[d] = day;
  }
  return plan;
}

export function planDayKcal(dayPlan) {
  return Math.round(Object.values(dayPlan || {}).flat().reduce((a, x) => a + x.kcal, 0));
}

export function shoppingList(plan) {
  const map = {};
  for (const d of Object.values(plan || {})) {
    for (const items of Object.values(d)) {
      for (const it of items) {
        const key = it.name;
        map[key] = map[key] || { name: key, mult: 0, s: it.base?.s || '' };
        map[key].mult += it.mult || 1;
      }
    }
  }
  return Object.values(map).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- weight projection ----------
export function weightTrend(weights) {
  // simple linear regression on last 30 days of entries: kg/week
  if (!weights || weights.length < 2) return null;
  const last = weights.slice(-30);
  const x0 = parseKey(last[0].date).getTime();
  const pts = last.map((w) => [(parseKey(w.date).getTime() - x0) / 86400000, w.kg]);
  const n = pts.length;
  const sx = pts.reduce((a, p) => a + p[0], 0), sy = pts.reduce((a, p) => a + p[1], 0);
  const sxx = pts.reduce((a, p) => a + p[0] * p[0], 0), sxy = pts.reduce((a, p) => a + p[0] * p[1], 0);
  const den = n * sxx - sx * sx;
  if (!den) return null;
  const slope = (n * sxy - sx * sy) / den; // kg/day
  return slope * 7;
}
