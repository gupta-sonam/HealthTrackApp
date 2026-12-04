// Gym / home workout library and calorie maths (no DOM).
//
// Calorie model for a strength session (gross kcal, same convention as the MET-based activities):
//   1. Time:   the whole strength part of the session at a 3.0 MET baseline (moving between sets,
//              set-up, rest with an elevated heart rate).
//   2. Work:   for every set, mechanical work = reps × (external load + moved body mass) × g × range of motion.
//              Muscle converts ~22% of metabolic energy into external work, and the lowering (eccentric)
//              phase costs roughly a third of the lifting phase, so metabolic energy ≈ work × 1.33 / 0.22.
//   3. Timed:  planks, burpees, jumping jacks etc. add (their MET − baseline) for the seconds performed.
//   4. Cardio machines use ACSM metabolic equations when speed/incline or watts are given, else MET by intensity.
// More load, more reps, bigger movements and a heavier body all raise the estimate. A typical 60-min
// session lands at ~3.5–6 MET, which matches measured values for resistance training.

export const BASE_MET = 3.0;
const G = 9.81;
const WORK_TO_KCAL = 1.33 / 0.22 / 4184; // joules of external work → kcal of metabolic energy

export const EQUIPMENT = [
  { id: 'mat', n: 'Bodyweight / mat', i: '🧘', always: true },
  { id: 'dumbbell', n: 'Dumbbells', i: '🏋️' },
  { id: 'barbell', n: 'Barbell & plates', i: '🏋️' },
  { id: 'ezbar', n: 'EZ curl bar', i: '〰️' },
  { id: 'bench', n: 'Bench (flat/incline)', i: '🛋️' },
  { id: 'rack', n: 'Squat / power rack', i: '🏗️' },
  { id: 'smith', n: 'Smith machine', i: '🏗️' },
  { id: 'kettlebell', n: 'Kettlebell', i: '🔔' },
  { id: 'cable', n: 'Cable machine', i: '🔗' },
  { id: 'latpull', n: 'Lat pulldown', i: '⬇️' },
  { id: 'seatedrow', n: 'Seated row machine', i: '🚣' },
  { id: 'chestpress', n: 'Chest press machine', i: '🫸' },
  { id: 'pecdeck', n: 'Pec deck / fly machine', i: '🦋' },
  { id: 'shoulderpress', n: 'Shoulder press machine', i: '⬆️' },
  { id: 'legpress', n: 'Leg press', i: '🦵' },
  { id: 'hacksquat', n: 'Hack squat', i: '🦵' },
  { id: 'legext', n: 'Leg extension', i: '🦵' },
  { id: 'legcurl', n: 'Leg curl', i: '🦵' },
  { id: 'calf', n: 'Calf raise machine', i: '🦶' },
  { id: 'pullup', n: 'Pull-up bar', i: '🧗' },
  { id: 'dip', n: 'Dip station', i: '⏬' },
  { id: 'bands', n: 'Resistance bands', i: '🪢' },
  { id: 'medball', n: 'Medicine ball', i: '⚪' },
  { id: 'treadmill', n: 'Treadmill', i: '🏃' },
  { id: 'bike', n: 'Stationary bike', i: '🚴' },
  { id: 'rower', n: 'Rowing machine', i: '🚣' },
  { id: 'elliptical', n: 'Elliptical / cross-trainer', i: '⚙️' },
  { id: 'stair', n: 'Stair climber', i: '🪜' },
  { id: 'rope', n: 'Skipping rope', i: '🪢' },
];

export const EQUIP_PRESETS = {
  gym: { label: '🏢 Gym', equip: EQUIPMENT.map((e) => e.id) },
  home: { label: '🏠 Home', equip: ['mat', 'dumbbell', 'bands', 'pullup', 'rope'] },
  bodyweight: { label: '🤸 Bodyweight', equip: ['mat'] },
  none: { label: '🚫 None', equip: ['mat'] },
};

export const MUSCLES = [
  ['chest', 'Chest'], ['back', 'Back'], ['legs', 'Legs'], ['glutes', 'Glutes'], ['shoulders', 'Shoulders'],
  ['arms', 'Arms'], ['core', 'Core'], ['full', 'Full body'], ['cardio', 'Cardio'],
];

// k: w = weighted (reps × weight), b = bodyweight (reps, optional added weight), t = timed (seconds), c = cardio machine
// e: equipment needed (any one of them). rom: range of motion (m). bw: share of body mass moved each rep.
// x2: the weight you enter is per hand and both hands work. f: load factor (e.g. 45° leg-press sled).
export const GYM_EX = [
  // Chest
  { id: 'bench-bb', n: 'Bench press (barbell)', m: 'chest', e: ['barbell'], k: 'w', rom: 0.45 },
  { id: 'incline-bb', n: 'Incline bench press (barbell)', m: 'chest', e: ['barbell'], k: 'w', rom: 0.45 },
  { id: 'bench-db', n: 'Dumbbell bench press', m: 'chest', e: ['dumbbell'], k: 'w', rom: 0.4, x2: true },
  { id: 'incline-db', n: 'Incline dumbbell press', m: 'chest', e: ['dumbbell'], k: 'w', rom: 0.4, x2: true },
  { id: 'fly-db', n: 'Dumbbell fly', m: 'chest', e: ['dumbbell'], k: 'w', rom: 0.35, x2: true },
  { id: 'chest-press', n: 'Chest press machine', m: 'chest', e: ['chestpress'], k: 'w', rom: 0.4 },
  { id: 'smith-bench', n: 'Smith machine bench press', m: 'chest', e: ['smith'], k: 'w', rom: 0.45 },
  { id: 'pec-deck', n: 'Pec deck fly', m: 'chest', e: ['pecdeck'], k: 'w', rom: 0.35 },
  { id: 'cable-cross', n: 'Cable crossover', m: 'chest', e: ['cable'], k: 'w', rom: 0.45, x2: true },
  { id: 'pushup', n: 'Push-up', m: 'chest', e: ['mat'], k: 'b', rom: 0.3, bw: 0.65 },
  { id: 'band-press', n: 'Band chest press', m: 'chest', e: ['bands'], k: 'w', rom: 0.4 },
  { id: 'dips', n: 'Dips', m: 'chest', e: ['dip'], k: 'b', rom: 0.4, bw: 0.95 },
  // Back
  { id: 'deadlift', n: 'Deadlift', m: 'back', e: ['barbell'], k: 'w', rom: 0.55, bw: 0.45 },
  { id: 'row-bb', n: 'Barbell row', m: 'back', e: ['barbell'], k: 'w', rom: 0.4, bw: 0.1 },
  { id: 'row-db', n: 'One-arm dumbbell row', m: 'back', e: ['dumbbell'], k: 'w', rom: 0.35 },
  { id: 'lat-pulldown', n: 'Lat pulldown', m: 'back', e: ['latpull', 'cable'], k: 'w', rom: 0.5 },
  { id: 'seated-row', n: 'Seated cable row', m: 'back', e: ['seatedrow', 'cable'], k: 'w', rom: 0.4 },
  { id: 'pullup', n: 'Pull-up', m: 'back', e: ['pullup'], k: 'b', rom: 0.5, bw: 1 },
  { id: 'chinup', n: 'Chin-up', m: 'back', e: ['pullup'], k: 'b', rom: 0.5, bw: 1 },
  { id: 'band-row', n: 'Band row', m: 'back', e: ['bands'], k: 'w', rom: 0.4 },
  { id: 'kb-swing', n: 'Kettlebell swing', m: 'full', e: ['kettlebell', 'dumbbell'], k: 'w', rom: 0.7, bw: 0.3 },
  { id: 'superman', n: 'Superman hold', m: 'back', e: ['mat'], k: 't', met: 3.0 },
  // Legs & glutes
  { id: 'squat-bb', n: 'Back squat (barbell)', m: 'legs', e: ['barbell'], k: 'w', rom: 0.6, bw: 0.85 },
  { id: 'front-squat', n: 'Front squat', m: 'legs', e: ['barbell'], k: 'w', rom: 0.6, bw: 0.85 },
  { id: 'smith-squat', n: 'Smith machine squat', m: 'legs', e: ['smith'], k: 'w', rom: 0.55, bw: 0.85 },
  { id: 'goblet', n: 'Goblet squat', m: 'legs', e: ['dumbbell', 'kettlebell'], k: 'w', rom: 0.55, bw: 0.85 },
  { id: 'leg-press', n: 'Leg press', m: 'legs', e: ['legpress'], k: 'w', rom: 0.5, f: 0.7 },
  { id: 'hack-squat', n: 'Hack squat', m: 'legs', e: ['hacksquat'], k: 'w', rom: 0.5, bw: 0.8, f: 0.7 },
  { id: 'lunge-db', n: 'Dumbbell lunges', m: 'legs', e: ['dumbbell'], k: 'w', rom: 0.45, bw: 0.8, x2: true },
  { id: 'bss', n: 'Bulgarian split squat', m: 'legs', e: ['dumbbell'], k: 'w', rom: 0.45, bw: 0.8, x2: true },
  { id: 'rdl', n: 'Romanian deadlift', m: 'legs', e: ['barbell'], k: 'w', rom: 0.45, bw: 0.4 },
  { id: 'rdl-db', n: 'Dumbbell Romanian deadlift', m: 'legs', e: ['dumbbell'], k: 'w', rom: 0.45, bw: 0.4, x2: true },
  { id: 'leg-ext', n: 'Leg extension', m: 'legs', e: ['legext'], k: 'w', rom: 0.35 },
  { id: 'leg-curl', n: 'Leg curl', m: 'legs', e: ['legcurl'], k: 'w', rom: 0.3 },
  { id: 'calf-raise', n: 'Calf raise (machine)', m: 'legs', e: ['calf', 'smith'], k: 'w', rom: 0.08, bw: 0.9 },
  { id: 'hip-thrust', n: 'Hip thrust', m: 'glutes', e: ['barbell'], k: 'w', rom: 0.3, bw: 0.5 },
  { id: 'glute-bridge', n: 'Glute bridge', m: 'glutes', e: ['mat'], k: 'b', rom: 0.25, bw: 0.5 },
  { id: 'squat-bw', n: 'Bodyweight squat', m: 'legs', e: ['mat'], k: 'b', rom: 0.5, bw: 0.85 },
  { id: 'lunge-bw', n: 'Lunges (bodyweight)', m: 'legs', e: ['mat'], k: 'b', rom: 0.45, bw: 0.8 },
  { id: 'step-up', n: 'Step-ups', m: 'legs', e: ['mat', 'bench'], k: 'b', rom: 0.4, bw: 1 },
  { id: 'jump-squat', n: 'Jump squats', m: 'legs', e: ['mat'], k: 'b', rom: 0.8, bw: 1 },
  { id: 'band-squat', n: 'Band squat', m: 'legs', e: ['bands'], k: 'w', rom: 0.5, bw: 0.85 },
  // Shoulders
  { id: 'ohp', n: 'Overhead press (barbell)', m: 'shoulders', e: ['barbell'], k: 'w', rom: 0.5 },
  { id: 'ohp-db', n: 'Dumbbell shoulder press', m: 'shoulders', e: ['dumbbell'], k: 'w', rom: 0.45, x2: true },
  { id: 'shoulder-machine', n: 'Shoulder press machine', m: 'shoulders', e: ['shoulderpress'], k: 'w', rom: 0.45 },
  { id: 'lateral', n: 'Lateral raise', m: 'shoulders', e: ['dumbbell', 'cable'], k: 'w', rom: 0.45, x2: true },
  { id: 'face-pull', n: 'Face pull', m: 'shoulders', e: ['cable', 'bands'], k: 'w', rom: 0.35 },
  { id: 'pike-pushup', n: 'Pike push-up', m: 'shoulders', e: ['mat'], k: 'b', rom: 0.3, bw: 0.7 },
  // Arms
  { id: 'curl-bb', n: 'Barbell curl', m: 'arms', e: ['barbell', 'ezbar'], k: 'w', rom: 0.45 },
  { id: 'curl-db', n: 'Dumbbell curl', m: 'arms', e: ['dumbbell'], k: 'w', rom: 0.4, x2: true },
  { id: 'hammer', n: 'Hammer curl', m: 'arms', e: ['dumbbell'], k: 'w', rom: 0.4, x2: true },
  { id: 'cable-curl', n: 'Cable curl', m: 'arms', e: ['cable'], k: 'w', rom: 0.4 },
  { id: 'pushdown', n: 'Triceps pushdown', m: 'arms', e: ['cable'], k: 'w', rom: 0.35 },
  { id: 'skull', n: 'Skull crusher', m: 'arms', e: ['ezbar', 'barbell', 'dumbbell'], k: 'w', rom: 0.4 },
  { id: 'oh-ext', n: 'Overhead triceps extension', m: 'arms', e: ['dumbbell', 'cable'], k: 'w', rom: 0.4 },
  { id: 'bench-dip', n: 'Bench dips', m: 'arms', e: ['mat', 'bench'], k: 'b', rom: 0.3, bw: 0.6 },
  { id: 'band-curl', n: 'Band curl', m: 'arms', e: ['bands'], k: 'w', rom: 0.4 },
  // Core
  { id: 'plank', n: 'Plank', m: 'core', e: ['mat'], k: 't', met: 3.8 },
  { id: 'side-plank', n: 'Side plank', m: 'core', e: ['mat'], k: 't', met: 3.8 },
  { id: 'crunch', n: 'Crunches', m: 'core', e: ['mat'], k: 'b', rom: 0.2, bw: 0.3 },
  { id: 'leg-raise', n: 'Hanging leg raise', m: 'core', e: ['pullup'], k: 'b', rom: 0.5, bw: 0.35 },
  { id: 'russian', n: 'Russian twist', m: 'core', e: ['mat', 'medball'], k: 'b', rom: 0.2, bw: 0.2 },
  { id: 'cable-crunch', n: 'Cable crunch', m: 'core', e: ['cable'], k: 'w', rom: 0.3 },
  { id: 'mountain', n: 'Mountain climbers', m: 'core', e: ['mat'], k: 't', met: 8.0 },
  // Full body / conditioning
  { id: 'burpee', n: 'Burpees', m: 'full', e: ['mat'], k: 't', met: 8.0 },
  { id: 'jacks', n: 'Jumping jacks', m: 'full', e: ['mat'], k: 't', met: 7.7 },
  { id: 'high-knees', n: 'High knees', m: 'full', e: ['mat'], k: 't', met: 8.0 },
  { id: 'clean-press', n: 'Clean & press', m: 'full', e: ['barbell', 'dumbbell', 'kettlebell'], k: 'w', rom: 1.2, bw: 0.3 },
  { id: 'thruster', n: 'Thrusters', m: 'full', e: ['barbell', 'dumbbell'], k: 'w', rom: 1.0, bw: 0.85 },
  { id: 'medball-slam', n: 'Medicine ball slam', m: 'full', e: ['medball'], k: 'w', rom: 1.0, bw: 0.3 },
  // Cardio machines
  { id: 'treadmill', n: 'Treadmill', m: 'cardio', e: ['treadmill'], k: 'c', mode: 'speed', lv: [4.3, 8.3, 10.5] },
  { id: 'bike', n: 'Stationary bike', m: 'cardio', e: ['bike'], k: 'c', mode: 'watts', lv: [4.8, 6.8, 8.8] },
  { id: 'rower', n: 'Rowing machine', m: 'cardio', e: ['rower'], k: 'c', mode: 'watts', lv: [4.8, 7.0, 8.5] },
  { id: 'elliptical', n: 'Elliptical', m: 'cardio', e: ['elliptical'], k: 'c', lv: [4.0, 5.0, 6.8] },
  { id: 'stair', n: 'Stair climber', m: 'cardio', e: ['stair'], k: 'c', lv: [6.0, 8.0, 9.0] },
  { id: 'skipping', n: 'Skipping rope', m: 'cardio', e: ['rope'], k: 'c', lv: [8.8, 11.0, 12.3] },
];

export const INTENSITY = ['Light', 'Moderate', 'Hard'];

export function exById(id, custom = []) {
  return custom.find((x) => x.id === id) || GYM_EX.find((x) => x.id === id) || null;
}

export function available(ex, equip) {
  return ex.e.some((e) => e === 'mat' || equip.includes(e));
}

/** External load in kg for one rep of a set. */
function loadKg(ex, w) {
  return (Number(w) || 0) * (ex.x2 ? 2 : 1) * (ex.f ?? 1);
}

/** Metabolic kcal from the work of one set (on top of the session's time baseline). */
export function setKcal(ex, set, bodyKg) {
  if (ex.k === 't') return Math.max(0, (ex.met || 4) - BASE_MET) * bodyKg * ((Number(set.s) || 0) / 3600);
  const reps = Number(set.r) || 0;
  const mass = loadKg(ex, set.w) + (ex.bw || 0) * bodyKg;
  return reps * mass * G * (ex.rom || 0.4) * WORK_TO_KCAL;
}

/** Gross kcal and MET for a cardio machine entry. */
export function cardioKcal(ex, c, bodyKg) {
  const min = Number(c.min) || 0;
  let met = ex.lv?.[c.lvl ?? 1] ?? 6;
  if (ex.mode === 'speed' && +c.speed > 0) {
    const S = (+c.speed * 1000) / 60; // m/min
    const G2 = (+c.incline || 0) / 100;
    const vo2 = +c.speed <= 6.5 ? 0.1 * S + 1.8 * S * G2 + 3.5 : 0.2 * S + 0.9 * S * G2 + 3.5; // ACSM walk / run
    met = vo2 / 3.5;
  } else if (ex.id === 'bike' && +c.watts > 0) {
    const vo2 = (1.8 * (+c.watts * 6.12)) / bodyKg + 7; // ACSM leg cycling
    met = vo2 / 3.5;
  } else if (ex.id === 'rower' && +c.watts > 0) {
    // ~20% gross efficiency on the rower + resting metabolism
    met = ((+c.watts / 0.2) * 60 / 4184 + bodyKg / 60) / (bodyKg / 60);
  }
  return { kcal: met * bodyKg * (min / 60), met };
}

export function setCount(items) {
  return items.reduce((a, it) => a + (it.c ? 0 : (it.sets || []).length), 0);
}

export function cardioMinutes(items) {
  return items.reduce((a, it) => a + (it.c ? Number(it.c.min) || 0 : 0), 0);
}

/** Suggested session length: ~2.5 min per set (work + rest) plus cardio time. */
export function estimateMinutes(items) {
  const strength = setCount(items) * 2.5;
  return Math.max(5, Math.round((strength + cardioMinutes(items)) / 5) * 5);
}

/** Total volume (kg lifted) for weighted / loaded sets. */
export function volumeKg(items, custom = []) {
  let v = 0;
  for (const it of items) {
    const ex = exById(it.id, custom) || it;
    if (ex.k === 'c' || ex.k === 't') continue;
    for (const s of it.sets || []) v += loadKg(ex, s.w) * (Number(s.r) || 0);
  }
  return Math.round(v);
}

/** Full workout estimate. */
export function workoutKcal(items, minutes, bodyKg, custom = []) {
  let work = 0, cardio = 0;
  for (const it of items) {
    const ex = exById(it.id, custom) || it;
    if (ex.k === 'c') { cardio += cardioKcal(ex, it.c || {}, bodyKg).kcal; continue; }
    for (const s of it.sets || []) work += setKcal(ex, s, bodyKg);
  }
  const strengthMin = Math.max(0, (Number(minutes) || 0) - cardioMinutes(items));
  const hasStrength = items.some((it) => !it.c);
  const base = hasStrength ? BASE_MET * bodyKg * (strengthMin / 60) : 0;
  // Keep the strength part within a plausible ceiling (~8 MET).
  const strength = Math.min(base + work, 8 * bodyKg * (strengthMin / 60) || base + work);
  return { kcal: Math.round(strength + cardio), base: Math.round(base), work: Math.round(work), cardio: Math.round(cardio) };
}

/** Short description of a set for history lines. */
export function fmtSet(ex, s, wFmt) {
  if (ex.k === 't') return `${s.s || 0}s`;
  const w = Number(s.w) || 0;
  return w ? `${s.r || 0}×${wFmt(w)}` : `${s.r || 0}`;
}
