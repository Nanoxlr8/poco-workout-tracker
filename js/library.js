// Exercise library, muscles, equipment and the starting program. Plain data plus lookups.

export const MUSCLES = {
  chest: 'الصدر', lats: 'المجانص', upperBack: 'أعلى الظهر', shoulders: 'الأكتاف', rearDelts: 'الكتف الخلفي',
  biceps: 'الباي', triceps: 'التراي', forearms: 'السواعد', abs: 'البطن', lowerBack: 'أسفل الظهر',
  glutes: 'الأرداف', quads: 'الفخذ الأمامي', hams: 'الفخذ الخلفي', calves: 'السمانة',
};

export const EQUIPMENT = {
  bar: 'العقلة', dipbars: 'المتوازي', barbell: 'بار', dumbbell: 'دمبل', cable: 'كابل',
  machine: 'جهاز', bench: 'بنش', none: 'من غير أدوات',
};

export const KIND_NAMES = {
  weight: 'بأوزان', body: 'وزن الجسم', assist: 'بمساعدة', time: 'بالوقت', cardio: 'كارديو ومرونة',
};

const STEP = { barbell: 2.5, dumbbell: 2.5, cable: 2.5, machine: 5 };

/**
 * One row. Options: step (kg), main (a big lift, counted for deload advice), each (weight is per
 * hand), load:false (no added weight), fixed (warm-up or mobility: never progressed).
 */
const row = (id, ar, en, kind, equip, primary, secondary = '', alts = '', options = {}) => ({
  id, ar, en, kind, equip,
  primary: primary.split(' ').filter(Boolean),
  secondary: secondary.split(' ').filter(Boolean),
  alts: alts.split(' ').filter(Boolean),
  unit: 'kg', step: STEP[equip] ?? 2.5,
  main: false, each: false, load: true, fixed: kind === 'cardio', ...options,
});

const MAIN = { main: true }, EACH = { each: true }, NO_LOAD = { load: false }, WARM = { load: false, fixed: true };

export const LIBRARY = [
  // ظهر: سحب رأسي
  row('pull-up', 'العقلة - قبضة علوية', 'Pull-up', 'body', 'bar', 'lats', 'upperBack biceps forearms', 'assisted-pull-up lat-pulldown neutral-pull-up inverted-row', MAIN),
  row('chin-up', 'العقلة - قبضة سفلية', 'Chin-up', 'body', 'bar', 'lats biceps', 'upperBack forearms', 'assisted-pull-up close-pulldown pull-up inverted-row', MAIN),
  row('neutral-pull-up', 'العقلة - قبضة متقابلة', 'Neutral-Grip Pull-up', 'body', 'bar', 'lats', 'upperBack biceps forearms', 'pull-up chin-up assisted-pull-up close-pulldown', MAIN),
  row('assisted-pull-up', 'عقلة بمساعدة الجهاز', 'Assisted Pull-up', 'assist', 'machine', 'lats', 'upperBack biceps', 'lat-pulldown pull-up inverted-row'),
  row('lat-pulldown', 'سحب أمامي واسع', 'Lat Pulldown', 'weight', 'cable', 'lats', 'upperBack biceps', 'pull-up assisted-pull-up close-pulldown', { step: 5, main: true }),
  row('close-pulldown', 'سحب أمامي قبضة ضيقة', 'Close-Grip Pulldown', 'weight', 'cable', 'lats', 'upperBack biceps', 'lat-pulldown chin-up assisted-pull-up', { step: 5 }),
  row('straight-arm-pulldown', 'سحب بدراعات مفرودة', 'Straight-Arm Pulldown', 'weight', 'cable', 'lats', 'triceps', 'lat-pulldown close-pulldown'),
  // ظهر: تجديف
  row('barbell-row', 'تجديف بالبار', 'Barbell Row', 'weight', 'barbell', 'upperBack lats', 'rearDelts biceps lowerBack', 't-bar-row dumbbell-row seated-cable-row', MAIN),
  row('dumbbell-row', 'منشار بالدمبل', 'One-Arm Dumbbell Row', 'weight', 'dumbbell', 'lats upperBack', 'rearDelts biceps', 'seated-cable-row chest-supported-row barbell-row'),
  row('seated-cable-row', 'سحب أرضي', 'Seated Cable Row', 'weight', 'cable', 'upperBack lats', 'rearDelts biceps', 'chest-supported-row dumbbell-row inverted-row', { step: 5 }),
  row('chest-supported-row', 'تجديف على بنش مايل', 'Chest-Supported Row', 'weight', 'dumbbell', 'upperBack', 'lats rearDelts biceps', 'seated-cable-row dumbbell-row t-bar-row', EACH),
  row('t-bar-row', 'تجديف تي بار', 'T-Bar Row', 'weight', 'barbell', 'upperBack lats', 'rearDelts biceps lowerBack', 'barbell-row chest-supported-row seated-cable-row'),
  row('inverted-row', 'تجديف بوزن الجسم', 'Inverted Row', 'body', 'bar', 'upperBack lats', 'biceps rearDelts', 'seated-cable-row dumbbell-row assisted-pull-up'),
  // صدر
  row('push-up', 'تمرين الضغط', 'Push-up', 'body', 'none', 'chest', 'triceps shoulders abs', 'incline-push-up dumbbell-press chest-press-machine', MAIN),
  row('incline-push-up', 'ضغط والإيدين على بنش', 'Incline Push-up', 'body', 'bench', 'chest', 'triceps shoulders', 'push-up chest-press-machine', NO_LOAD),
  row('diamond-push-up', 'ضغط ماسي', 'Diamond Push-up', 'body', 'none', 'triceps chest', 'shoulders', 'bench-dip triceps-pushdown push-up'),
  row('dip', 'المتوازي', 'Dip', 'body', 'dipbars', 'chest triceps', 'shoulders', 'assisted-dip bench-dip dumbbell-press', MAIN),
  row('assisted-dip', 'متوازي بمساعدة الجهاز', 'Assisted Dip', 'assist', 'machine', 'chest triceps', 'shoulders', 'dip bench-dip chest-press-machine'),
  row('bench-press', 'بنش بالبار', 'Bench Press', 'weight', 'barbell', 'chest', 'triceps shoulders', 'dumbbell-press chest-press-machine push-up', MAIN),
  row('incline-bench-press', 'بنش مايل بالبار', 'Incline Bench Press', 'weight', 'barbell', 'chest', 'shoulders triceps', 'incline-dumbbell-press bench-press', MAIN),
  row('dumbbell-press', 'بنش بالدمبل', 'Dumbbell Bench Press', 'weight', 'dumbbell', 'chest', 'triceps shoulders', 'bench-press chest-press-machine push-up', { each: true, main: true }),
  row('incline-dumbbell-press', 'بنش مايل بالدمبل', 'Incline Dumbbell Press', 'weight', 'dumbbell', 'chest', 'shoulders triceps', 'incline-bench-press dumbbell-press', EACH),
  row('chest-press-machine', 'ضغط صدر على الجهاز', 'Chest Press Machine', 'weight', 'machine', 'chest', 'triceps shoulders', 'dumbbell-press bench-press push-up'),
  row('dumbbell-fly', 'تفتيح بالدمبل', 'Dumbbell Fly', 'weight', 'dumbbell', 'chest', 'shoulders', 'cable-fly pec-deck', EACH),
  row('cable-fly', 'تفتيح على الكابل', 'Cable Fly', 'weight', 'cable', 'chest', 'shoulders', 'pec-deck dumbbell-fly', EACH),
  row('pec-deck', 'تفتيح على جهاز الفراشة', 'Pec Deck', 'weight', 'machine', 'chest', 'shoulders', 'cable-fly dumbbell-fly'),
  // أكتاف
  row('overhead-press', 'ضغط أكتاف بالبار', 'Overhead Press', 'weight', 'barbell', 'shoulders', 'triceps upperBack', 'dumbbell-shoulder-press pike-push-up', MAIN),
  row('dumbbell-shoulder-press', 'ضغط أكتاف بالدمبل', 'Dumbbell Shoulder Press', 'weight', 'dumbbell', 'shoulders', 'triceps', 'overhead-press pike-push-up', EACH),
  row('pike-push-up', 'ضغط أكتاف بوزن الجسم', 'Pike Push-up', 'body', 'none', 'shoulders', 'triceps chest', 'dumbbell-shoulder-press overhead-press', NO_LOAD),
  row('lateral-raise', 'رفرفة جانبي', 'Lateral Raise', 'weight', 'dumbbell', 'shoulders', '', 'dumbbell-shoulder-press face-pull', { each: true, step: 1 }),
  row('rear-delt-fly', 'رفرفة خلفي', 'Rear Delt Fly', 'weight', 'dumbbell', 'rearDelts', 'upperBack', 'face-pull chest-supported-row', { each: true, step: 1 }),
  row('face-pull', 'سحب للوش على الكابل', 'Face Pull', 'weight', 'cable', 'rearDelts', 'upperBack shoulders', 'rear-delt-fly'),
  row('shrug', 'ترابيس بالدمبل', 'Dumbbell Shrug', 'weight', 'dumbbell', 'upperBack', 'forearms', 'farmer-carry face-pull', EACH),
  // دراعات
  row('barbell-curl', 'باي بالبار', 'Barbell Curl', 'weight', 'barbell', 'biceps', 'forearms', 'dumbbell-curl cable-curl chin-up'),
  row('dumbbell-curl', 'باي بالدمبل', 'Dumbbell Curl', 'weight', 'dumbbell', 'biceps', 'forearms', 'barbell-curl hammer-curl cable-curl', EACH),
  row('hammer-curl', 'باي شاكوش', 'Hammer Curl', 'weight', 'dumbbell', 'biceps forearms', '', 'dumbbell-curl cable-curl', EACH),
  row('cable-curl', 'باي على الكابل', 'Cable Curl', 'weight', 'cable', 'biceps', 'forearms', 'dumbbell-curl barbell-curl'),
  row('triceps-pushdown', 'تراي على الكابل', 'Triceps Pushdown', 'weight', 'cable', 'triceps', '', 'overhead-triceps skull-crusher diamond-push-up'),
  row('skull-crusher', 'تراي بالبار على البنش', 'Skull Crusher', 'weight', 'barbell', 'triceps', '', 'overhead-triceps triceps-pushdown'),
  row('overhead-triceps', 'تراي خلف الراس بالدمبل', 'Overhead Triceps Extension', 'weight', 'dumbbell', 'triceps', '', 'triceps-pushdown skull-crusher'),
  row('bench-dip', 'تراي على البنش', 'Bench Dip', 'body', 'bench', 'triceps', 'chest shoulders', 'triceps-pushdown diamond-push-up assisted-dip'),
  row('wrist-curl', 'سواعد بالبار', 'Wrist Curl', 'weight', 'barbell', 'forearms', '', 'dead-hang farmer-carry'),
  // رجلين
  row('bodyweight-squat', 'القرفصاء', 'Squat', 'body', 'none', 'quads glutes', 'hams', 'goblet-squat lunge leg-press'),
  row('squat', 'سكوات بالبار', 'Barbell Squat', 'weight', 'barbell', 'quads glutes', 'hams lowerBack', 'leg-press front-squat goblet-squat', MAIN),
  row('front-squat', 'سكوات أمامي', 'Front Squat', 'weight', 'barbell', 'quads', 'glutes upperBack', 'squat goblet-squat leg-press', MAIN),
  row('goblet-squat', 'سكوات بالدمبل', 'Goblet Squat', 'weight', 'dumbbell', 'quads glutes', 'hams abs', 'bodyweight-squat leg-press squat'),
  row('leg-press', 'ضغط رجلين على الجهاز', 'Leg Press', 'weight', 'machine', 'quads glutes', 'hams', 'squat goblet-squat', { step: 10, main: true }),
  row('lunge', 'الطعنات', 'Lunge', 'body', 'none', 'quads glutes', 'hams', 'dumbbell-lunge step-up bulgarian-split-squat'),
  row('dumbbell-lunge', 'طعنات بالدمبل', 'Dumbbell Lunge', 'weight', 'dumbbell', 'quads glutes', 'hams', 'lunge bulgarian-split-squat step-up', EACH),
  row('bulgarian-split-squat', 'سكوات بلغاري', 'Bulgarian Split Squat', 'weight', 'dumbbell', 'quads glutes', 'hams', 'dumbbell-lunge step-up leg-press', EACH),
  row('step-up', 'الطلوع على صندوق', 'Step-up', 'body', 'bench', 'quads glutes', 'hams calves', 'lunge bulgarian-split-squat'),
  row('leg-extension', 'رفرفة أمامي للرجل', 'Leg Extension', 'weight', 'machine', 'quads', '', 'goblet-squat leg-press'),
  row('leg-curl', 'رفرفة خلفي للرجل', 'Leg Curl', 'weight', 'machine', 'hams', 'calves', 'romanian-deadlift'),
  row('deadlift', 'ديدليفت', 'Deadlift', 'weight', 'barbell', 'hams glutes lowerBack', 'upperBack quads forearms', 'romanian-deadlift hip-thrust', { step: 5, main: true }),
  row('romanian-deadlift', 'ديدليفت روماني', 'Romanian Deadlift', 'weight', 'barbell', 'hams glutes', 'lowerBack forearms', 'leg-curl deadlift back-extension', MAIN),
  row('hip-thrust', 'رفع الحوض بالبار', 'Hip Thrust', 'weight', 'barbell', 'glutes', 'hams', 'glute-bridge romanian-deadlift', { step: 5 }),
  row('glute-bridge', 'كوبري الأرداف', 'Glute Bridge', 'body', 'none', 'glutes', 'hams', 'hip-thrust back-extension'),
  row('back-extension', 'القطنية', 'Back Extension', 'body', 'bench', 'lowerBack', 'glutes hams', 'glute-bridge romanian-deadlift'),
  row('calf-raise', 'رفع السمانة', 'Calf Raise', 'body', 'none', 'calves', '', 'machine-calf-raise'),
  row('machine-calf-raise', 'سمانة على الجهاز', 'Machine Calf Raise', 'weight', 'machine', 'calves', '', 'calf-raise'),
  // بطن ووسط
  row('core', 'تمارين البطن والوسط', 'Light Core', 'body', 'none', 'abs', '', 'plank lying-leg-raise hanging-leg-raise', NO_LOAD),
  row('plank', 'بلانك', 'Plank', 'time', 'none', 'abs', 'shoulders', 'side-plank ab-wheel core', NO_LOAD),
  row('side-plank', 'بلانك جانبي', 'Side Plank', 'time', 'none', 'abs', 'shoulders', 'plank core', NO_LOAD),
  row('hanging-leg-raise', 'رفع الرجلين من العقلة', 'Hanging Leg Raise', 'body', 'bar', 'abs', 'forearms', 'lying-leg-raise cable-crunch', NO_LOAD),
  row('lying-leg-raise', 'رفع الرجلين على الأرض', 'Lying Leg Raise', 'body', 'none', 'abs', '', 'hanging-leg-raise core', NO_LOAD),
  row('cable-crunch', 'بطن على الكابل', 'Cable Crunch', 'weight', 'cable', 'abs', '', 'hanging-leg-raise ab-wheel'),
  row('ab-wheel', 'عجلة البطن', 'Ab Wheel', 'body', 'none', 'abs', 'lats shoulders', 'plank cable-crunch', NO_LOAD),
  // قبضة وتحمّل
  row('farmer-carry', 'المشي بالأوزان', "Farmer's Carry", 'time', 'dumbbell', 'forearms upperBack', 'abs glutes', 'dead-hang shrug', EACH),
  row('dead-hang', 'التعلق من العقلة', 'Dead Hang', 'time', 'bar', 'forearms', 'lats', 'farmer-carry'),
  // إحماء ومرونة وكارديو
  row('arm-circles', 'دوران الكتفين', 'Arm Circles', 'body', 'none', 'shoulders', '', 'scap-push-up', WARM),
  row('scap-push-up', 'تحريك لوح الكتف', 'Scapular Push-up', 'body', 'none', 'upperBack', '', 'arm-circles', WARM),
  row('mobility', 'إطالات خفيفة ومرونة', 'Light Mobility', 'cardio', 'none', '', '', 'stretching'),
  row('stretching', 'إطالات لطيفة', 'Gentle Stretching', 'cardio', 'none', '', '', 'mobility'),
  row('walk', 'المشي الخفيف', 'Walking', 'cardio', 'none', '', '', 'walk-or-cycle treadmill cycling'),
  row('walk-or-cycle', 'المشي أو ركوب العجلة', 'Walking or Cycling', 'cardio', 'none', '', '', 'walk cycling treadmill'),
  row('cycling', 'العجلة الثابتة', 'Stationary Bike', 'cardio', 'machine', '', '', 'walk elliptical'),
  row('treadmill', 'المشي على السير', 'Treadmill', 'cardio', 'machine', '', '', 'walk elliptical cycling'),
  row('elliptical', 'الأوربتراك', 'Elliptical', 'cardio', 'machine', '', '', 'cycling treadmill'),
  row('light-cardio', 'كارديو خفيف', 'Light Cardio', 'cardio', 'none', '', '', 'walk cycling'),
];

const BY_ID = new Map(LIBRARY.map(ex => [ex.id, ex]));

/** Library entry merged with the owner's record for it (custom exercise or changed fields). */
export function resolveExercise(id, record) {
  const base = BY_ID.get(id);
  if (base && !record) return base;
  return {
    id, ar: 'تمرين محذوف', en: '', kind: 'body', equip: '', primary: [], secondary: [], alts: [],
    unit: 'kg', step: 2.5, main: false, each: false, load: true, fixed: record?.kind === 'cardio',
    ...base, ...record, custom: !base,
  };
}

/** Smallest useful jump for an exercise in a unit; pounds are about double, in 2.5 lb plates. */
export function usualStep(id, unit) {
  const kg = BY_ID.get(id)?.step ?? 2.5;
  return unit === 'lb' ? Math.max(1, Math.round(kg * 2 / 2.5)) * 2.5 : kg;
}

/** Listed alternatives first, then anything of a similar kind that trains the same main muscle. */
export function alternatives(id, exercises) {
  const ex = exercises.find(e => e.id === id);
  if (!ex) return [];
  const listed = ex.alts.map(alt => exercises.find(e => e.id === alt)).filter(Boolean);
  const similar = exercises.filter(e => e.id !== id && !listed.includes(e) && !e.fixed
    && e.primary.some(m => ex.primary.includes(m)));
  return [...listed, ...similar];
}

// ---------- v1 names ----------

/** Every exercise name v1 shipped -> library id. null marks "passive rest", which is not an exercise. */
export const V1_NAMES = {
  'العقلة – قبضة علوية': 'pull-up',
  'تمرين الضغط': 'push-up',
  'المتوازي / غطس المتوازي': 'dip',
  'العقلة – قبضة سفلية': 'chin-up',
  'حمل الأوزان أثناء المشي': 'farmer-carry',
  'المشي الخفيف': 'walk',
  'دوران الكتفين': 'arm-circles',
  'تحريك لوح الكتف': 'scap-push-up',
  'إطالات خفيفة ومرونة': 'mobility',
  'إطالات لطيفة ومرونة': 'stretching',
  'المشي أو ركوب الدراجة': 'walk-or-cycle',
  'القرفصاء': 'bodyweight-squat',
  'الطعنات': 'lunge',
  'رفع السمانة': 'calf-raise',
  'تمارين عضلات البطن والوسط': 'core',
  'التعلق من العقلة': 'dead-hang',
  'كارديو خفيف (اختياري)': 'light-cardio',
  'راحة سلبية تامة': null,
};

/** v1 plan ids, needed for unfinished workouts saved under the untouched default plan. */
export const V1_EXERCISE_IDS = Object.fromEntries([
  'pull-up', 'push-up', 'dip', 'chin-up', 'farmer-carry',
  'walk', 'arm-circles', 'scap-push-up', 'mobility',
  'push-up', 'chin-up', 'dip', 'pull-up', 'farmer-carry',
  'walk', 'stretching',
  'pull-up', 'push-up', 'dip', 'chin-up', 'farmer-carry',
  'walk-or-cycle', 'bodyweight-squat', 'lunge', 'calf-raise', 'core',
  null,
].map((id, i) => [`e${i + 1}`, id]));

// ---------- starting program ----------

const warmup = day => [
  { id: `${day}-w1`, exId: 'arm-circles', text: '10-15 لفة في كل اتجاه', sec: 0 },
  { id: `${day}-w2`, exId: 'scap-push-up', text: 'جولتين، 8-10 تكرارات', sec: 0 },
  { id: `${day}-w3`, exId: 'dead-hang', text: 'مرتين، 15-30 ثانية', sec: 30 },
  { id: `${day}-w4`, exId: 'light-cardio', text: 'دقيقتين أو تلاتة لو حابب', sec: 150 },
];

/** Compact item spec: exercise, sets, min, max, rest, note. */
const items = (day, rows) => rows.map(([exId, sets, min, max, rest, note], i) =>
  ({ id: `${day}-${i + 1}`, exId, sets, min, max, rest, group: null, note }));

const MIN = 60;

/** The program v1 shipped, as a 7-slot rotation. Its u is 1, so any edited program wins a sync. */
export const defaultProgram = () => ({
  id: 'main', u: 1, del: false, name: 'برنامج القوة',
  rotation: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
  days: [
    { id: 'monday', name: 'تمرين أ', focus: 'قوة الجزء العلوي', kind: 'train', warmup: warmup('monday'), items: items('monday', [
      ['pull-up', 3, 6, 10, 150, 'قبضة واسعة، واسحب لحد الصدر'],
      ['push-up', 3, 6, 10, 105, 'الجسم مستقيم والنزول كامل'],
      ['dip', 3, 6, 10, 150, 'انزل لزاوية 90 وادفع بقوة'],
      ['chin-up', 2, 6, 10, 150, 'ركّز على الباي والظهر'],
      ['farmer-carry', 3, 30, 45, 90, 'امشي وكتافك مشدودة'],
    ]) },
    { id: 'tuesday', name: 'استشفاء', focus: 'مشي خفيف ومرونة', kind: 'recovery', warmup: [], items: items('tuesday', [
      ['walk', 1, 25 * MIN, 25 * MIN, 0, 'مشي مريح تقدر تتكلم وانت ماشي'],
      ['arm-circles', 2, 15, 15, 45, 'في الاتجاهين'],
      ['scap-push-up', 2, 10, 10, 60, 'مرونة لوح الكتف'],
      ['mobility', 1, 10 * MIN, 10 * MIN, 0, 'إطالات خفيفة من غير ضغط'],
    ]) },
    { id: 'wednesday', name: 'تمرين ب', focus: 'قوة الجزء العلوي', kind: 'train', warmup: warmup('wednesday'), items: items('wednesday', [
      ['push-up', 3, 6, 10, 105, 'ابدأ بيه وانت بكامل قوتك'],
      ['chin-up', 3, 6, 10, 150, ''],
      ['dip', 3, 6, 10, 150, 'تكرارات نظيفة'],
      ['pull-up', 2, 6, 10, 150, ''],
      ['farmer-carry', 3, 30, 45, 90, ''],
    ]) },
    { id: 'thursday', name: 'استشفاء ومرونة', focus: 'مشي وإطالات', kind: 'recovery', warmup: [], items: items('thursday', [
      ['walk', 1, 25 * MIN, 25 * MIN, 0, 'سرعة مريحة'],
      ['stretching', 1, 10 * MIN, 10 * MIN, 0, 'من غير عقلة أو ضغط على الكتف'],
    ]) },
    { id: 'friday', name: 'تمرين أ (إعادة)', focus: 'قوة الجزء العلوي', kind: 'train', warmup: warmup('friday'), items: items('friday', [
      ['pull-up', 3, 6, 10, 150, 'ثبات في الأداء'],
      ['push-up', 3, 6, 10, 105, 'انزل ببطء'],
      ['dip', 3, 6, 10, 150, 'سيب تكرار أو اتنين احتياطي'],
      ['chin-up', 2, 6, 10, 150, ''],
      ['farmer-carry', 3, 30, 45, 90, ''],
    ]) },
    { id: 'saturday', name: 'تمرين خفيف', focus: 'رجلين وبطن', kind: 'light', warmup: [], items: items('saturday', [
      ['walk-or-cycle', 1, 30 * MIN, 30 * MIN, 0, 'سرعة خفيفة تنشّط الجسم'],
      ['bodyweight-squat', 3, 6, 10, 90, ''],
      ['lunge', 2, 6, 10, 90, 'لكل رجل'],
      ['calf-raise', 3, 6, 10, 60, 'اثبت ثانية فوق'],
      ['core', 3, 8, 12, 60, 'بلانك أو رفع رجلين خفيف'],
    ]) },
    { id: 'sunday', name: 'راحة تامة', focus: 'نوم كويس وحركة عادية', kind: 'rest', warmup: [], items: [] },
  ],
});
