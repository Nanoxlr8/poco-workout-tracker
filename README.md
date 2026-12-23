<div align="center">

<img src="icons/icon-192.png" alt="Poco Workout icon" width="96" height="96">

# Poco Workout Tracker

**An Arabic-first, offline-ready workout tracker for clean 10-rep strength training.**

**متتبع تمارين عربي أولاً لبناء القوة البدنية بتكرارات نظيفة ومتقنة.**

![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white)
![Vanilla JS](https://img.shields.io/badge/JavaScript-vanilla-F7DF1E?logo=javascript&logoColor=black)
![Python](https://img.shields.io/badge/server-Python%203-3776AB?logo=python&logoColor=white)
![RTL](https://img.shields.io/badge/UI-Arabic%20%2F%20RTL-00BFA5)
![Offline](https://img.shields.io/badge/data-local%20only-00C853)

</div>

## Screenshots

| Today's workout | Progress chart |
|:---:|:---:|
| <img src="docs/images/desktop-today.png" alt="Today view" width="100%"> | <img src="docs/images/desktop-progress.png" alt="Progress view" width="100%"> |
| Weekly rhythm, day selector, session goal and warm-up | Streak, totals and per-exercise rep curve toward the 10-rep target |
| **Workout history** | **Weekly plan** |
| <img src="docs/images/desktop-history.png" alt="History view" width="100%"> | <img src="docs/images/desktop-plan.png" alt="Plan view" width="100%"> |
| Every completed session with sets, reps and load | Editable 7-day split of hard, recovery and rest days |

<div align="center">

| Mobile: today | Mobile: logging sets | Mobile: progress |
|:---:|:---:|:---:|
| <img src="docs/images/mobile-today.png" alt="Mobile today" width="240"> | <img src="docs/images/mobile-sets.png" alt="Mobile set logging" width="240"> | <img src="docs/images/mobile-progress.png" alt="Mobile progress" width="240"> |

<sub>Screenshots use generated demo data.</sub>

</div>

## Features

| | Feature | |
|:---:|---|---|
| 🏋️ | **Set logging** | Load, reps stepper, RIR and one-tap completion per set |
| ⏱️ | **Rest & warm-up timers** | Auto rest countdown with ±15s/+30s and timed warm-up drills |
| 🔄 | **Weekly rhythm** | Hard / recovery / light / rest days laid out at a glance |
| 📈 | **Progressive overload** | Streak, total reps and per-exercise progression chart |
| 🕒 | **History** | Previous-session hints shown next to each exercise |
| ✏️ | **Plan editor** | Add, edit or reset exercises for any day |
| 💾 | **Safe data** | Saved on the phone at every tap, merged with the PC at home, backup files |
| 📱 | **Installable app** | Works at the gym with no connection at all |

## Run

**On the phone.** Open the published address (`https://<user>.github.io/poco-workout-tracker/`) in Chrome once while online, then choose *Install app*. From then on it works in airplane mode. Workouts stay on the phone.

**Home sync (optional).** Run `start_app.bat` on the PC and scan the QR code it shows with the phone. The app then merges both sides whenever the phone is on the same Wi-Fi:

- `workout_progress.json` and `workout_log.md`, next to the app folder, always hold all workouts.
- `workout_backups`, beside them, keeps the last 30 daily copies, the original v1 file, any overwritten edits and the pairing key.

Opening the app on a new device can only add data to the PC, never remove it. Data from the first version is converted automatically and its old copy is left alone.

**Publishing (once).** In the repository: Settings > Pages > Source = *GitHub Actions*. After that every push to `main` runs the tests and publishes the files listed in `app-files.json`, and nothing else.

## Files

| Path | Purpose |
|---|---|
| `index.html`, `manifest.json`, `sw.js` | App shell, install information, offline copy and the background rest alarm |
| `app-files.json` | The files that are cached, served by the PC and published. Add new files here |
| `js/model.js`, `js/library.js`, `js/format.js` | Data model, v1 migration, merging, exercises, Arabic texts |
| `js/progress.js`, `js/workout.js` | Training logic and the workout in progress, as pure functions |
| `js/store.js`, `js/sync.js`, `js/timer.js`, `js/pwa.js`, `js/main.js` | Storage, PC sync and backups, timers, updates, start-up |
| `server/` | Home sync server, Python 3 standard library only |

## Tests

```
npm test              # logic, storage and sync against the real server
npm run test:server   # the server on its own
npm run test:browser  # the app in Chromium (needs playwright)
xvfb-run -a node tests/browser/freeze.js   # 150 s rest while the page is frozen
```
