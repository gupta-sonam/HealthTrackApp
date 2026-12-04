# HealthTrack (PWA)

A calorie, steps, exercise and streak tracker for **fat loss, maintenance or weight gain**. You can install it on your phone, it works offline, and it has no backend. All data stays in the browser's localStorage.

## Run

Service workers need `http://localhost` or HTTPS. Opening the file directly with `file://` won't register one.

```bash
npm start          # serves on http://localhost:5173
# or: python -m http.server 5173
```

On a phone, deploy the folder to any static host with HTTPS (Netlify, Vercel, GitHub Pages, Cloudflare Pages). Then use **Add to Home Screen** or **Install app** in Settings.

## Features

- **Onboarding:** sex, age, height, weight (metric or imperial), activity level, goal (lose / maintain / gain), weekly rate, target weight, diet type and step goal. From these it works out BMR (Mifflin-St Jeor), maintenance (TDEE), a calorie target, macros, water, BMI and a goal date.
- **Today dashboard:** a ring showing kcal remaining, the equation Goal + Exercise − Food, a **Deficit / Maintenance / Surplus** verdict that depends on your goal, and a balance bar against today's real maintenance (TDEE plus extra activity). Also macro bars, steps, exercise, water, weight/BMI and coach tips.
- **Food logging** in four ways:
  - Search a built-in database of about 150 Indian and international foods, by servings or grams. Recents and ★ favourites included.
  - Describe the meal in words, e.g. "2 roti, 1 bowl dal, 150g chicken curry". This is parsed offline, or by ✨ AI.
  - Take a photo, plus optional details, and ✨ AI analyses it.
  - Quick add: enter kcal and macros yourself, and optionally save the item as a custom food.
  - "Copy yesterday" for any meal.
- **Activity:** steps with quick-add buttons, distance and a 7-day chart. Only steps above your activity level's baseline count as extra burn, so they aren't counted twice. **Step tracking is optional:** choose _Off_ in onboarding or Settings if you only train at the gym or at home. The quick activity log uses MET values (26 activities, or custom). Water tracking too.
- **Gym & home workouts:** pick where you train (gym, home, bodyweight) and tick the equipment you have, so the library of about 75 exercises shows only what you can do. Log sets as weight × reps (or seconds for planks and similar), add cardio machines (treadmill speed and incline, or bike/rower watts), and create custom exercises. Each exercise shows what you did last time, and you can _repeat last workout_, edit a saved one, and see personal records. Calories = session time at 3 MET + the mechanical work of every set (load × reps × range of motion, at ~22% muscle efficiency) + ACSM equations for cardio machines. More weight and more reps give more calories. See `js/gym.js`.
- **Menstrual cycle (optional, women):** log period start dates, and targets follow the phase. In the luteal and pre-period days, maintenance gets +5% of BMR (≈ 60–90 kcal), protein +0.1 g/kg and water +250 ml, based on the small rise in resting metabolism after ovulation (Benton et al. 2020 meta-analysis). The Today card shows the cycle day, phase, next period and food/training tips. Weight logs warn about water-retention days. With hormonal contraception, phases show but targets aren't adjusted. Cycle length is learned from your logged periods.
- **Streaks:** a 🔥 day counter, a weekly dot calendar, a 5-week heatmap, celebrations at milestones, and 🧊 streak freezes. You earn one freeze every 7 days (up to 2), and a freeze covers a missed day automatically.
- **Weekly meal plan:** a 7-day plan sized to your calorie target and diet, with automatic protein boosters. Edit any day, tap **Log to today** to log it in one go, and use the shopping list with checkboxes.
- **Progress:** weekly average intake, net deficit or surplus, estimated weight change, days on track, a weight trend chart with your goal line and ETA, and 16 achievements.
- **Settings:** edit your profile, choose how much exercise to eat back (0–100%), step goal, diet, light/dark/auto theme, and JSON export/import.

## AI food recognition (optional)

In **Settings → AI food recognition**, choose a provider, paste its key, and tap **Test connection**. Keys are saved per provider, so you can switch between them. They stay on the device and go only to the provider you pick.

| Provider           | Key from                     | Default model             | Notes                                                                                                   |
| ------------------ | ---------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------- |
| Claude (Anthropic) | console.anthropic.com        | `claude-opus-5-5`         | Official SDK. Sonnet 5.5 / Haiku 5.5 are faster, cheaper options                                        |
| OpenAI             | platform.openai.com/api-keys | `gpt-5-mini`              | Structured JSON output                                                                                  |
| Google Gemini      | aistudio.google.com/apikey   | `gemini-2.5-flash`        | Has a free tier                                                                                         |
| OpenRouter         | openrouter.ai/keys           | `google/gemini-2.5-flash` | One key for hundreds of models                                                                          |
| Custom / local     | optional                     | `llama3.2-vision`         | Any OpenAI-compatible `/chat/completions` server: Ollama, LM Studio, Groq, Together, Mistral, DeepSeek… |

You can type any model name except for Claude, which has a fixed list. For photos, pick a model that can read images. Whichever provider you use, the app asks for structured JSON (name, portion, kcal, macros, confidence). If a model or server doesn't support that, it retries once using only the prompt and pulls the JSON out of the reply. You always review the items before they're logged.

**Ollama in the browser:** Ollama blocks requests from websites it doesn't know. Start it with `OLLAMA_ORIGINS=http://localhost:5173` (or your deployed URL). Note that an HTTPS-hosted copy of the app can't call a plain `http://` server on another machine.

> Because the key lives in the browser, this setup suits personal use. If you publish the app for other people, move the API call to a small server endpoint that holds the key.

## Files

```
index.html            app shell
css/styles.css        styles (light/dark)
js/app.js             UI, state, actions
js/logic.js           calorie maths, streaks, text parser, meal planner
js/foods.js           food DB, exercise METs, meal-plan combos
js/gym.js             equipment, exercise library, workout calorie maths
js/ai.js              AI recognition: Claude, OpenAI, Gemini, OpenRouter, custom/local
sw.js                 offline cache (bump VERSION after edits)
manifest.webmanifest  PWA manifest
icons/                app icons
```

## Data & updates

All data lives in one localStorage entry, `healthtrack.v1`, for the site's origin. Deploying a new version keeps it: on load, `migrate()` in `js/app.js` adds defaults for new fields and never removes days, weights or streak data. Keep the key name the same, and add new fields through `migrate()`. Data is lost only if the user clears site data, or uses a different browser, device or URL/domain. On iOS, Safari can also clear data from a site that isn't installed to the Home Screen after about 7 days without use. The app asks the browser for persistent storage, and **Export** gives a JSON backup.

_Estimates only. This is not medical advice._
