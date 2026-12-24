// Arabic text helpers shared by the training logic, notifications, CSV and the interface.

const FSI = '\u2068', LRI = '\u2066', PDI = '\u2069';
let arabicDigits = false;

/** Choose the digits used by every helper below: 'latn' (default) or 'arab'. */
export function setDigits(system) { arabicDigits = system === 'arab'; }

/** Convert the digits of a finished string to the chosen system. */
export function digits(text) {
  if (!arabicDigits) return String(text);
  return String(text)
    .replace(/(\d)\.(\d)/g, '$1٫$2')
    .replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
}

/** Wrap text so its direction never disturbs the sentence around it. */
export const isolate = text => FSI + text + PDI;

/** A number with its sign on the left, as people write it: "+5", "-15". */
export const signed = (n, sign = n < 0 ? '-' : '+') => `${LRI}${sign}${num(Math.abs(n))}${PDI}`;

/** 12.5 -> "12.5", at most two decimals, no trailing zeros. */
export const num = n => digits(String(Math.round(n * 100) / 100));

export const KG_PER_LB = 0.45359237;
export const toUnit = (kg, unit) => unit === 'lb' ? kg / KG_PER_LB : kg;
export const fromUnit = (value, unit) =>
  Math.round((unit === 'lb' ? value * KG_PER_LB : value) * 1000) / 1000;
/**
 * One step up or down. A weight left over from the other unit (20 kg = 44.1 lb) lands on the grid
 * of the new one, because no gym has a 49.1 lb dumbbell.
 */
export function nextStep(value, by) {
  const next = value + by, step = Math.abs(by), odd = Math.abs(value * 4 - Math.round(value * 4)) > 0.02;
  return Math.max(0, Math.round((odd ? Math.round(next / step) * step : next) * 100) / 100);
}
export const unitName = unit => unit === 'lb' ? 'رطل' : 'كجم';

/** Weight number in the exercise's own unit, one decimal for lb and two for kg. */
export function weightValue(kg, unit = 'kg') {
  const v = toUnit(kg, unit);
  return unit === 'lb' ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100;
}
export const weight = (kg, unit = 'kg') => isolate(`${num(weightValue(kg, unit))} ${unitName(unit)}`);

/** Arabic count: 1 -> "جولة واحدة", 2 -> "جولتين", 5 -> "5 جولات", 12 -> "12 جولة". */
export function count(n, [one, two, few, single]) {
  if (n === 1) return single;
  if (n === 2) return two;
  const tail = n % 100;
  return `${num(n)} ${tail >= 3 && tail <= 10 ? few : one}`;
}
export const WORDS = {
  set: ['جولة', 'جولتين', 'جولات', 'جولة واحدة'],
  rep: ['تكرار', 'تكرارين', 'تكرارات', 'تكرار واحد'],
  day: ['يوم', 'يومين', 'أيام', 'يوم واحد'],
  week: ['أسبوع', 'أسبوعين', 'أسابيع', 'أسبوع واحد'],
  workout: ['تمرينة', 'تمرينتين', 'تمرينات', 'تمرينة واحدة'],
  exercise: ['تمرين', 'تمرينين', 'تمارين', 'تمرين واحد'],
  second: ['ثانية', 'ثانيتين', 'ثواني', 'ثانية واحدة'],
  minute: ['دقيقة', 'دقيقتين', 'دقايق', 'دقيقة واحدة'],
};
export const sets = n => count(n, WORDS.set);

/** 95 -> "1:35", 3700 -> "1:01:40". */
export function clock(sec) {
  const s = Math.max(0, Math.round(sec)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  const two = x => String(x).padStart(2, '0');
  return digits(h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`);
}

/** Keep ranges such as "8-10" in reading order inside Arabic text he or the library wrote. */
export const plainText = text => digits(text).replace(/[\d٠-٩]+\s*[-–]\s*[\d٠-٩]+/g, range => LRI + range + PDI);

/** Length of timed work in words: minutes for cardio, seconds for holds. */
export function duration(sec, kind) {
  if (kind === 'cardio') return isolate(count(Math.round(sec / 6) / 10, WORDS.minute));
  return isolate(count(Math.round(sec), WORDS.second));
}

/** What was done in one set, e.g. "20 كجم × 8", "+5 كجم × 6", "45 ثانية". */
export function setText(ex, set) {
  const parts = [];
  if (set.kg) {
    const value = weightValue(set.kg, ex.unit), shown = ex.kind === 'body' ? signed(value) : num(value);
    parts.push(isolate(`${ex.kind === 'assist' ? 'مساعدة ' : ''}${shown} ${unitName(ex.unit)}`));
  }
  if (set.reps != null) parts.push(parts.length ? num(set.reps) : isolate(count(set.reps, WORDS.rep)));
  if (set.sec != null) parts.push(parts.length && ex.kind === 'time' ? isolate(`${num(set.sec)} ث`) : duration(set.sec, ex.kind));
  return parts.join(' × ');
}

/** All sets of one exercise in one line, the weight once: "20 كجم × 8، 8، 7". */
export function performanceText(ex, sets) {
  const runs = [];
  for (const set of sets) {
    if (runs.length && (runs.at(-1)[0].kg ?? 0) === (set.kg ?? 0)) runs.at(-1).push(set); else runs.push([set]);
  }
  return runs.map(([first, ...more]) => [setText(ex, first), ...more.map(set => isolate(num(set.reps ?? (ex.kind === 'cardio' ? set.sec / 60 : set.sec))))].join('، ')).join(' | ');
}

const ORDINALS = ['الأولى', 'التانية', 'التالتة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة', 'التامنة', 'التاسعة', 'العاشرة'];
export const ordinal = i => ORDINALS[i] ?? `رقم ${num(i + 1)}`;

const formatters = new Map();
/** A date in Arabic words, in the chosen digits. Formatters are kept because making one is slow. */
export function dateParts(date, options) {
  const key = JSON.stringify([arabicDigits, options]);
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat(`ar-EG-u-nu-${arabicDigits ? 'arab' : 'latn'}`, options));
  return formatters.get(key).format(typeof date === 'string' ? new Date(`${date}T12:00:00`) : date);
}

/** 'YYYY-MM-DD' -> "الاثنين 21 ديسمبر" (the year is added when it is not the current one). */
export const dateText = (date, today = new Date()) => dateParts(date, {
  weekday: 'long', day: 'numeric', month: 'long', ...(Number(date.slice(0, 4)) !== today.getFullYear() && { year: 'numeric' }),
});
