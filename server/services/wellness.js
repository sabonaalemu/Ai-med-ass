'use strict';
const { ageFrom } = require('./symptoms');
const { publicUser } = require('./context');

const ACTIVITY = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725 };
const SHARE = { breakfast: 0.25, lunch: 0.35, dinner: 0.3, snack: 0.1 };

// name, meal, kcal, protein, carbs, fat, avoid-tags, allergens
const F = (name, meal, kcal, p, c, f, avoid = [], allergens = []) => ({ name, meal, kcal, p, c, f, avoid, allergens });
const FOODS = [
  F('Oatmeal with banana and cinnamon', 'breakfast', 320, 9, 58, 6, ['high_gi'], ['gluten']),
  F('Scrambled eggs with spinach and whole-grain toast', 'breakfast', 360, 21, 28, 18, [], ['egg', 'gluten']),
  F('Plain yogurt with berries and walnuts', 'breakfast', 290, 15, 28, 13, [], ['dairy', 'nuts']),
  F('Ful medames (fava beans) with olive oil', 'breakfast', 380, 20, 48, 12, []),
  F('Chechebsa-style whole-wheat flatbread with a little butter', 'breakfast', 410, 10, 55, 16, ['high_sat_fat'], ['gluten', 'dairy']),
  F('Chia pudding with almond milk and mango', 'breakfast', 300, 8, 38, 13, ['high_sugar'], ['nuts']),
  F('Grilled chicken, brown rice and steamed vegetables', 'lunch', 520, 40, 58, 12, []),
  F('Misir wot (red lentil stew) with injera', 'lunch', 540, 24, 90, 8, ['high_gi']),
  F('Shiro wot (chickpea stew) with a small injera and salad', 'lunch', 500, 20, 78, 12, []),
  F('Quinoa bowl with chickpeas, cucumber and tahini', 'lunch', 510, 19, 68, 18, [], ['sesame']),
  F('Tuna and bean salad with olive oil', 'lunch', 430, 34, 32, 18, ['high_sodium'], ['fish']),
  F('Vegetable and lentil soup with whole-grain bread', 'lunch', 420, 22, 62, 8, [], ['gluten']),
  F('Baked fish with sweet potato and greens', 'dinner', 480, 38, 42, 16, [], ['fish']),
  F('Gomen (collard greens) with lean beef and a little injera', 'dinner', 470, 32, 50, 14, ['high_protein']),
  F('Stir-fried tofu with vegetables and brown rice', 'dinner', 460, 24, 58, 14, [], ['soy']),
  F('Grilled chicken salad with avocado', 'dinner', 440, 36, 18, 24, []),
  F('Vegetable stew (atkilt wot) with a small portion of rice', 'dinner', 390, 9, 70, 8, []),
  F('Lean beef kitfo-style bowl with cabbage and greens', 'dinner', 520, 38, 18, 32, ['high_sat_fat', 'high_protein']),
  F('Apple slices with peanut butter', 'snack', 200, 6, 22, 11, [], ['nuts']),
  F('Handful of roasted chickpeas (kolo)', 'snack', 180, 8, 26, 5, []),
  F('Carrot and cucumber sticks with hummus', 'snack', 150, 5, 18, 7, [], ['sesame']),
  F('Boiled egg and an orange', 'snack', 160, 8, 15, 8, [], ['egg']),
  F('Plain yogurt', 'snack', 120, 8, 10, 4, [], ['dairy']),
];

function constraints(conds, allergies) {
  const c = new Set(), tips = [];
  const txt = conds.join(' ').toLowerCase();
  if (/diabet|glucose|sugar/.test(txt)) { c.add('high_sugar'); c.add('high_gi'); tips.push('Choose high-fibre, low-glycaemic carbohydrates and spread carbs evenly across meals.'); }
  if (/hypertens|blood pressure/.test(txt)) { c.add('high_sodium'); tips.push('Aim for under 2,000 mg sodium a day (DASH-style): limit salt, processed and cured foods; add potassium-rich vegetables.'); }
  if (/heart|cholesterol|lipid/.test(txt)) { c.add('high_sat_fat'); tips.push('Favour olive oil, fish, legumes and nuts over saturated fat.'); }
  if (/kidney|renal/.test(txt)) { c.add('high_protein'); c.add('high_sodium'); tips.push('With kidney disease, ask your nephrologist/dietitian about protein, potassium and phosphorus limits.'); }
  const allergen = new Set(allergies.map((a) => a.toLowerCase()));
  return { avoid: c, allergen, tips };
}

function plan(user, { seed = 0, vitals = {} } = {}) {
  const u = publicUser(user);
  const out = { profile: u, warnings: [], tips: [] };
  if (!u.height_cm || !u.weight_kg || u.age == null) {
    out.warnings.push('Add your date of birth, height and weight in Profile to get calorie targets.');
  }
  const h = u.height_cm, w = u.weight_kg, age = u.age;
  let bmr = null, tdee = null, target = null, bmi = null;
  if (h && w && age != null) {
    const sexAdj = u.sex === 'male' ? 5 : u.sex === 'female' ? -161 : -78;
    bmr = Math.round(10 * w + 6.25 * h - 5 * age + sexAdj);
    tdee = Math.round(bmr * (ACTIVITY[u.activity] || 1.375));
    const adj = u.goal === 'lose' ? -450 : u.goal === 'gain' ? 300 : 0;
    target = Math.max(u.sex === 'male' ? 1500 : 1200, tdee + adj);
    bmi = Math.round((w / ((h / 100) ** 2)) * 10) / 10;
  }
  const bmiCat = bmi == null ? null : bmi < 18.5 ? 'Underweight' : bmi < 25 ? 'Healthy range' : bmi < 30 ? 'Overweight' : 'Obese range';
  Object.assign(out, { bmi, bmiCategory: bmiCat, bmr, tdee, calorieTarget: target });

  const protein = w ? Math.round(w * (u.goal === 'gain' ? 1.8 : 1.2)) : null;
  const diabetic = /diabet/i.test(u.conditions.join(' '));
  if (target) {
    const carbPct = diabetic ? 0.40 : 0.5, fatPct = 0.3;
    out.macros = { protein_g: protein, carbs_g: Math.round((target * carbPct) / 4), fat_g: Math.round((target * fatPct) / 9) };
  }
  out.water_l = w ? Math.round((w * 0.033) * 10) / 10 : 2;

  const { avoid, allergen, tips } = constraints(u.conditions, u.allergies);
  out.tips.push(...tips);
  if (out.warnings.length === 0 && u.allergies.length) out.tips.push(`Allergies respected in the plan: ${u.allergies.join(', ')}.`);

  // meal plan
  const kcal = target || 2000;
  out.meals = [];
  for (const meal of ['breakfast', 'lunch', 'dinner', 'snack']) {
    const pool = FOODS.filter((f) => f.meal === meal && !f.avoid.some((a) => avoid.has(a)) && !f.allergens.some((a) => allergen.has(a)));
    if (!pool.length) { out.meals.push({ meal, item: null, note: 'No safe default found – ask a dietitian.' }); continue; }
    const f = pool[(seed + out.meals.length * 2) % pool.length];
    const servings = Math.min(3, Math.max(0.5, Math.round((kcal * SHARE[meal] / f.kcal) * 2) / 2));
    out.meals.push({ meal, item: f.name, servings, kcal: Math.round(f.kcal * servings), protein: Math.round(f.p * servings), carbs: Math.round(f.c * servings), fat: Math.round(f.f * servings) });
  }
  out.totalKcal = out.meals.reduce((s, m) => s + (m.kcal || 0), 0);

  // data-driven wellness tips from wearables/readings
  if (vitals.steps != null) {
    const st = Math.round(vitals.steps);
    out.tips.push(st < 5000 ? `You averaged ${st} steps/day – try a 15-minute walk after meals and build towards 8,000.`
      : st < 8000 ? `You averaged ${st} steps/day – a good base. Adding ${8000 - st} more steps a day reaches the 8,000 goal.`
      : `Great activity: about ${st} steps/day, above the 8,000 goal.`);
  }
  if (vitals.sleep_hours != null && vitals.sleep_hours < 7) out.tips.push(`You average ${vitals.sleep_hours.toFixed(1)} h of sleep – aim for 7–9 h; consistent bed and wake times help.`);
  if (vitals.bp && vitals.bp >= 130) out.tips.push('Your recent blood pressure is elevated: reduce salt, add 30 minutes of brisk activity most days, and review with your doctor.');
  if (vitals.glucose && vitals.glucose > 140) out.tips.push('Your recent glucose is above target: pair carbohydrates with protein/fibre and walk after meals.');
  if (bmiCat === 'Overweight' || bmiCat === 'Obese range') out.tips.push('Aim for gradual loss of 0.25–0.5 kg per week with a modest calorie deficit and strength training twice weekly.');
  out.tips.push('Eat slowly, fill half your plate with vegetables, and limit sugary drinks.');
  out.disclaimer = 'General wellness guidance. For medical conditions, pregnancy or eating-disorder history, follow your clinician or registered dietitian.';
  return out;
}

module.exports = { plan };
