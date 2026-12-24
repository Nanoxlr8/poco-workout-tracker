<div align="center">

<img src="icons/icon-192.png" alt="تماريني" width="96" height="96">

# تماريني · Poco Workout Tracker

**سجّل تمرينك في الجيم بدوسة واحدة، من غير نت.**

An Arabic workout tracker for the phone. One tap per set, works in airplane mode, your data stays yours.

</div>

| ابدأ | سجّل الجولة | ارتاح |
|:---:|:---:|:---:|
| <img src="docs/images/home.png" alt="الشاشة الرئيسية: تمرين النهارده" width="240"> | <img src="docs/images/gym.png" alt="تسجيل الجولات" width="240"> | <img src="docs/images/rest.png" alt="عدّاد الراحة والجولة الجاية" width="240"> |
| **الأقراص** | **السجل** | **التقدم** |
| <img src="docs/images/plates.png" alt="حاسبة الأقراص وجولات الإحماء" width="240"> | <img src="docs/images/history.png" alt="سجل التمارين بالشهر" width="240"> | <img src="docs/images/progress.png" alt="رسم تطور التمرين" width="240"> |

<sub>الصور ببيانات تجريبية. Screenshots use made-up data.</sub>

## بالعربي

### بيعمل إيه؟

- **الجولة بدوسة واحدة.** الوزن والتكرارات مكتوبين من المرة اللي فاتت ومن هدف النهارده، وتقدر تغيّرهم بزراير كبيرة.
- **الراحة بتبدأ لوحدها،** وبترن في ميعادها حتى لو الشاشة مقفولة أو وانت على سبوتيفاي.
- **بيقولك تزود إمتى،** وبيكتبلك السبب في سطر واحد.
- بدّل التمرين، سوبر سيت، ملاحظات، حاسبة أقراص، وجولات إحماء مقترحة.
- سجل بالشهر تقدر تعدّله، ورسوم لتطور كل تمرين، وجولات كل عضلة في الأسبوع، ووزن جسمك.
- كل حاجة بتتحفظ على الموبايل مع كل دوسة. لو التطبيق اتقفل هتكمّل من نفس المكان.

### 1. شغّل صفحة التطبيق (مرة واحدة بس)

1. افتح المشروع ده على GitHub، وادخل **Settings** ثم **Pages**.
2. عند **Source** اختار **GitHub Actions**.
3. افتح **Actions**، اختار **Publish**، ودوس **Run workflow**.
4. بعد دقيقة أو اتنين هتلاقي عنوان التطبيق مكتوب في صفحة **Pages**. شكله كده: `https://nanoxlr8.github.io/poco-workout-tracker/`

### 2. ثبّته على الموبايل

1. افتح العنوان ده في **Chrome** على الموبايل وانت على النت.
2. من قايمة النقط التلاتة اختار **إضافة إلى الشاشة الرئيسية**، وبعدها **تثبيت**.
3. افتح التطبيق من الأيقونة، وادخل **الإعدادات**. لما تلاقي مكتوب "جاهز يشتغل من غير نت" يبقى خلاص، جرّبه على وضع الطيران.

### 3. ظبط الموبايل عشان التنبيه يرن (HyperOS)

1. في التطبيق: **الإعدادات** ثم **فعّل تنبيه نهاية الراحة**، ووافق.
2. في الموبايل، دوس مطوّل على أيقونة التطبيق وافتح **معلومات التطبيق**. من **توفير البطارية** اختار **بدون قيود**. اعمل نفس الحاجة لتطبيق **Chrome**.
3. من **الإشعارات** في نفس الصفحة، اسمح بالإشعارات على شاشة القفل وبالصوت.
4. ارجع للتطبيق ودوس **جرّب التنبيه والشاشة مقفولة**، واقفل الشاشة، واستنى دقيقة ونص.

لو التنبيه اتأخر، شغّل **وضع مضمون للتنبيه** من الإعدادات. بيستهلك بطارية أكتر شوية. أسماء القوايم ممكن تختلف حاجة بسيطة حسب نسخة النظام.

### 4. نسخة تانية على الكمبيوتر (اختياري)

1. نزّل المشروع على الكمبيوتر، وافتح `start_app.bat`. لو Python مش متثبّت هيقولك تجيبه منين.
2. أول مرة هيسألك عن عنوان التطبيق، اكتب العنوان بتاع الخطوة 1.
3. صوّر المربع اللي هيظهر بكاميرا الموبايل، والموبايل على نفس الواي فاي، ووافق على الربط.

بعد كده الموبايل بيبعت تمارينك لوحده كل ما الشباك ده يبقى مفتوح وانت في البيت. الربط بيضيف بس، عمره ما بيمسح تمارين من الكمبيوتر.

### تمارينك القديمة

لو كنت بتستخدم النسخة الأولى، تمارينك بتتنقل لوحدها. ولو عنوان التطبيق اتغيّر، من **الإعدادات** دوس **استورد نسخة** واختار ملف `workout_progress.json`، أو اربط الكمبيوتر وهي هتوصل.

## In English

**What it does.** Logs a set with one tap, starts the rest timer by itself and rings on a locked screen, suggests when to add weight and says why. It also has exercise swaps, supersets, notes, a plate calculator, warm-up sets, an editable history, progress charts, weekly sets per muscle and a body weight log. Everything is saved on the phone at every tap.

**Turn the page on (once).** In this repository open **Settings > Pages** and set **Source** to **GitHub Actions**. Then open **Actions > Publish > Run workflow**. The address appears on the Pages screen a minute or two later. After that, every push to `main` tests and publishes the app.

**Install it.** Open that address in Chrome on the phone while online, then menu > **Add to Home screen > Install**. When the app's settings say "جاهز يشتغل من غير نت", it works with no connection.

**Make the alarm reliable on HyperOS.** Allow notifications, including on the lock screen. Open **App info** for the app and for Chrome and set **Battery saver** to **No restrictions**. Then run the 90 second alarm test in the app's settings with the screen locked.

**Sync with a PC (optional).** Run `start_app.bat` (Python 3, nothing else to install) and scan the QR code with the phone on the same Wi-Fi. Syncing merges both sides and never removes workouts from the PC. Next to the app folder it keeps:

| File | What it holds |
|---|---|
| `workout_progress.json` | All workouts |
| `workout_log.md` | The same, readable |
| `workout_backups/` | The last 30 daily copies, the original first-version file, overwritten edits and the pairing key. Keep this folder private |

## For developers

No dependencies and no build step.

| Path | Purpose |
|---|---|
| `index.html`, `app.css`, `manifest.json`, `sw.js` | Page, look, install information, offline copy and the background rest alarm |
| `app-files.json` | The files that are cached, served by the PC and published. Add new files here |
| `js/ui/` | The screens: `app.js` starts them, `gym.js` is the workout screen |
| `js/model.js`, `js/library.js`, `js/format.js` | Data model, first-version migration, merging, exercises, Arabic texts |
| `js/progress.js`, `js/workout.js` | Training logic and the workout in progress, as pure functions |
| `js/store.js`, `js/sync.js`, `js/timer.js`, `js/pwa.js`, `js/main.js` | Storage, PC sync and backups, timers, updates, start-up |
| `server/` | Home sync server, Python standard library only |

```
npm test              # logic, storage and sync against the real server
npm run test:server   # the server on its own
npm run test:browser  # the app in Chromium, needs playwright
xvfb-run -a node tests/browser/freeze.js   # 150 s rest while the page is frozen
```
