export const APP_NAME = 'kadroon - البحيره';
export const COPYRIGHT_TEXT = 'kadroon - البحيره | تصميم وتطوير أسامه الصماد 01069579757';
export const ORG_TITLE = 'kadroon - البحيره | محافظة البحيرة - مديرية الشباب والرياضة - مكتب قادرون باختلاف';

export const OFFICIAL_BRANCHES = ['الابعاديه', 'ايتاى البارود', 'بريم', 'رشيد'];
export const BRANCHES = ['الابعاديه', 'ايتاى البارود', 'بريم', 'رشيد', 'الإدارة المركزية', 'أخرى'];

export const BRANCH_ALIASES = {
  'الابعادية': 'الابعاديه',
  'الأبعاديه': 'الابعاديه',
  'الأبعادية': 'الابعاديه',
  'ايتاي البارود': 'ايتاى البارود',
  'إيتاي البارود': 'ايتاى البارود',
  'إيتاى البارود': 'ايتاى البارود',
  'دمنهور': 'الإدارة المركزية',
};

export function normalizeBranchName(name) {
  const raw = String(name || '').trim();
  if (!raw) return 'الابعاديه';
  return BRANCH_ALIASES[raw] || raw;
}

export const OFFICIAL_STAFF_ROSTER = [
  { seq: 1, name: 'محمد صلاح متولي بكر', nationalId: '28605261800734', branch: 'الإدارة المركزية', center: '', role: 'مشرف عام علي المراكز', isBranchManager: false, phone: '' },
  { seq: 2, name: 'نسرين محمد رياض', nationalId: '28104261801109', branch: 'الإدارة المركزية', center: '', role: 'مشرف عام علي المراكز', isBranchManager: false, phone: '' },
  { seq: 3, name: 'اسامه حسن الصماد', nationalId: '27704071803014', branch: 'الابعاديه', center: 'م.ش الابعادية بدمنهور', role: 'مدير فرع الابعاديه', isBranchManager: true, phone: '' },
  { seq: 7, name: 'محمد ممدوح حنفي زويل', nationalId: '29203131800182', branch: 'الابعاديه', center: 'م.ش الابعادية بدمنهور', role: 'اخصائي', isBranchManager: false, phone: '' },
  { seq: 8, name: 'ايمان خليل عبد المنعم', nationalId: '28411111804406', branch: 'الابعاديه', center: 'م.ش الابعادية بدمنهور', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 9, name: 'نيره احمد سعد الأشقر', nationalId: '29900081820663', branch: 'الابعاديه', center: 'م.ش الابعادية بدمنهور', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 10, name: 'مناريز كرم عطيه زكي', nationalId: '29702151804946', branch: 'الابعاديه', center: 'م.ش الابعادية بدمنهور', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 11, name: 'جهاد جمعه علي', nationalId: '29908111800783', branch: 'الابعاديه', center: 'م.ش الابعادية بدمنهور', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 12, name: 'نور رضا محمد فاضل', nationalId: '29601901801521', branch: 'الابعاديه', center: 'م.ش الابعادية بدمنهور', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 13, name: 'وليد عوض عبد العزيز', nationalId: '28210021800295', branch: 'الابعاديه', center: 'م.ش الابعادية بدمنهور', role: 'عامل', isBranchManager: false, phone: '' },
  { seq: 4, name: 'انتصار احمد إبراهيم خليفه', nationalId: '29106011816063', branch: 'ايتاى البارود', center: 'م.ش ايتاي البارود', role: 'مدير فرع ايتاي البارود', isBranchManager: true, phone: '' },
  { seq: 14, name: 'احمد امين محمد عامر', nationalId: '3001223181076', branch: 'ايتاى البارود', center: 'م.ش ايتاي البارود', role: 'اخصائي', isBranchManager: false, phone: '' },
  { seq: 15, name: 'ندى عماد عبد الرحمن', nationalId: '30109121803042', branch: 'ايتاى البارود', center: 'م.ش ايتاي البارود', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 16, name: 'هايدي سليمان مصطفى', nationalId: '30105251803243', branch: 'ايتاى البارود', center: 'م.ش ايتاي البارود', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 17, name: 'مي جمال محمد أبو الفتوح', nationalId: '296111251200503', branch: 'ايتاى البارود', center: 'م.ش ايتاي البارود', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 18, name: 'ايه احمد أبراهيم جمعه', nationalId: '29809102201143', branch: 'ايتاى البارود', center: 'م.ش ايتاي البارود', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 19, name: 'محمود سمير محمود عيسي', nationalId: '30109301806317', branch: 'ايتاى البارود', center: 'م.ش ايتاي البارود', role: 'اخصائي', isBranchManager: false, phone: '' },
  { seq: 20, name: 'أحمد نصر محمد محمد', nationalId: '28902271800877', branch: 'ايتاى البارود', center: 'م.ش ايتاي البارود', role: 'عامل', isBranchManager: false, phone: '' },
  { seq: 5, name: 'الزهراء سامي الشلوقي', nationalId: '30110011822244', branch: 'بريم', center: 'م.ش بريم بكوم حماده', role: 'مدير فرع بريم', isBranchManager: true, phone: '' },
  { seq: 21, name: 'دينا ناصر عبد العاطي الجمل', nationalId: '30012031802701', branch: 'بريم', center: 'م.ش بريم بكوم حماده', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 22, name: 'اشرقت يوسف حامد الجندي', nationalId: '30312151800846', branch: 'بريم', center: 'م.ش بريم بكوم حماده', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 23, name: 'دينا أشرف أيوب', nationalId: '30009011817183', branch: 'بريم', center: 'م.ش بريم بكوم حماده', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 24, name: 'نهاد مدحت مخيمر العيسوي', nationalId: '29705141800682', branch: 'بريم', center: 'م.ش بريم بكوم حماده', role: 'أخصائية', isBranchManager: false, phone: '' },
  { seq: 25, name: 'محمد السيد فوزي محمد', nationalId: '30109091805436', branch: 'بريم', center: 'م.ش بريم بكوم حماده', role: 'اخصائي', isBranchManager: false, phone: '' },
  { seq: 6, name: 'مي محمد عبد ريشه', nationalId: '29205271801785', branch: 'رشيد', center: 'م.ش رشيد', role: 'مدير فرع رشيد', isBranchManager: true, phone: '' },
];

export const OFFICIAL_DECISION_REF = 'قرار رقم (463) لسنة 2026';

export const OFFICIAL_SPECIALTIES = [
  'تنمية مهارات وتعديل سلوك',
  'تخاطب',
  'تكامل حسي',
  'تقيم شامل',
  'ارشاد نفسي واختبارات ومقاييس',
];

export const CASE_PATHWAY_STAGES = [
  'حجز كشف وتقيم',
  'تم الكشف والتقييم',
  'موزع على التخصصات',
  'أنهى البرنامج',
];

export const WORK_DAYS_LIST = [
  'السبت',
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
];

export const DEFAULT_WORK_HOURS_ENTRY = {
  days: ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء'],
  startTime: '09:00',
  endTime: '15:00',
  slotMinutes: 45,
  shiftLabel: 'فترة صباحية رسمية',
  notes: '',
};

export function createDefaultWorkHoursConfig() {
  const perBranch = {};
  ['الابعاديه', 'ايتاى البارود', 'بريم', 'رشيد', 'الإدارة المركزية'].forEach((b) => {
    perBranch[b] = { ...DEFAULT_WORK_HOURS_ENTRY, days: [...DEFAULT_WORK_HOURS_ENTRY.days] };
  });
  return {
    global: { ...DEFAULT_WORK_HOURS_ENTRY, days: [...DEFAULT_WORK_HOURS_ENTRY.days] },
    branches: perBranch,
  };
}

export const DEFAULT_THEME_CONFIG = {
  preset: 'kadroon-royal',
  mode: 'light', // 'light' | 'dark'
  primaryColor: '#1e3a8a',
  accentColor: '#2563eb',
  density: 'comfortable', // 'compact' | 'balanced' | 'comfortable' | 'spacious'
  fontFamily: 'Cairo', // 'Cairo' | 'Tajawal' | 'IBM Plex Sans Arabic' | 'Almarai' | 'Noto Kufi Arabic' | 'system'
  fontSize: '16px', // '14.5px' | '16px' | '17.5px' | '19px'
  radius: 'rounded', // 'sharp' | 'rounded' | 'soft'
  contentWidth: '1100px', // '1100px' | '1280px' | '100%'
  panelStyle: 'elevated', // 'elevated' | 'flat' | 'glass'
  iconStyle: 'standard', // 'standard' | 'outline' | 'filled'
  iconSize: 'md', // 'sm' | 'md' | 'lg'
};

export function getTodayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getStoredCustomBranches() {
  try {
    const raw = localStorage.getItem('casefile_custom_branches');
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map((b) => normalizeBranchName(b)).filter((b) => b && b !== 'الإدارة المركزية' && b !== 'أخرى'))];
  } catch {
    return [];
  }
}

export function getEditableBranches() {
  const custom = getStoredCustomBranches();
  return [...new Set([...OFFICIAL_BRANCHES, ...custom])];
}

export function getAllBranches() {
  const editable = getEditableBranches();
  return [...new Set([...editable, 'الإدارة المركزية', 'أخرى'])];
}

export function isOfficialBranch(name) {
  return OFFICIAL_BRANCHES.includes(normalizeBranchName(name));
}

export const GOVS = {
  '01': 'القاهرة',
  '02': 'الإسكندرية',
  '03': 'بورسعيد',
  '04': 'السويس',
  '11': 'دمياط',
  '12': 'الدقهلية',
  '13': 'الشرقية',
  '14': 'القليوبية',
  '15': 'كفر الشيخ',
  '16': 'الغربية',
  '17': 'المنوفية',
  '18': 'البحيرة',
  '19': 'الإسماعيلية',
  '21': 'الجيزة',
  '22': 'بني سويف',
  '23': 'الفيوم',
  '24': 'المنيا',
  '25': 'أسيوط',
  '26': 'سوهاج',
  '27': 'قنا',
  '28': 'أسوان',
  '29': 'الأقصر',
  '31': 'البحر الأحمر',
  '32': 'الوادي الجديد',
  '33': 'مطروح',
  '34': 'شمال سيناء',
  '35': 'جنوب سيناء',
  '88': 'خارج الجمهورية',
};

export const DEFAULT_CLOUD_CONFIG = {
  enabled: false,
  dbUrl: '',
  nodePath: 'qaderoon_beheira_2026',
  apiKey: '',
  autoConnect: true,
};

export const DEFAULT_EDITION_CONFIG = {
  editionType: 'central', // 'branch' | 'trial' | 'central' | 'central_mohamed_salah' | 'central_nesreen_riad' | 'field' | 'reports' | 'developer'
  branch: 'الابعاديه',
  title: 'الإدارة المركزية - الفروع الأربعة',
  holderName: '',
  issuedBy: 'أسامة الصماد',
  autoLogin: true,
  autoCloud: true,
  lockBranch: false,
  allowGenerator: true,
  editionLocked: false,
  startTab: 'auto',
};

export const DEFAULT_APP_SETTINGS = {
  autoSave: true,
  autoValidate: true,
  autoDedup: true,
  branchIsolation: true,
  showIncompleteAlerts: true,
  showTodayBanner: true,
  defaultExportFormat: 'excel',
  notifyOnSave: true,
  enforceScheduleConflicts: true,
  enforceWorkHoursWarning: true,
};

function resolveEditionDefaultTitle(editionType, branch) {
  const normBranch = normalizeBranchName(branch || 'الابعاديه');
  switch (editionType) {
    case 'branch':
      return `نسخة فرع ${normBranch}`;
    case 'trial':
      return 'نسخة تجريبية - kadroon البحيره';
    case 'developer':
      return 'نسخة المطور الشاملة - أسامة الصماد';
    case 'central_mohamed_salah':
      return 'نسخة محمد صلاح من الإدارة المركزية';
    case 'central_nesreen_riad':
      return 'نسخة نسرين رياض من الإدارة المركزية';
    case 'reports':
      return 'نسخة التقارير والبيانات';
    case 'field':
      return 'نسخة التشغيل الميداني';
    default:
      return DEFAULT_EDITION_CONFIG.title;
  }
}

function resolveEditionDefaultHolder(editionType) {
  if (editionType === 'central_mohamed_salah') return 'محمد صلاح متولي بكر';
  if (editionType === 'central_nesreen_riad') return 'نسرين محمد رياض';
  if (editionType === 'developer') return 'أسامة الصماد';
  return '';
}

export function parseEditionFromUrlOrStorage() {
  const embedded = typeof window !== 'undefined' && window.__EMBEDDED_EDITION__ ? window.__EMBEDDED_EDITION__ : null;
  if (embedded && typeof embedded === 'object') {
    const edType = embedded.editionType || DEFAULT_EDITION_CONFIG.editionType;
    const isLocked = embedded.editionLocked !== undefined ? Boolean(embedded.editionLocked) : edType !== 'developer';
    return {
      ...DEFAULT_EDITION_CONFIG,
      ...embedded,
      editionType: edType,
      branch: normalizeBranchName(embedded.branch || DEFAULT_EDITION_CONFIG.branch),
      holderName: embedded.holderName || resolveEditionDefaultHolder(edType),
      allowGenerator: embedded.allowGenerator !== undefined ? Boolean(embedded.allowGenerator) : !isLocked && edType === 'developer',
      editionLocked: isLocked,
      autoLogin: true,
    };
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const hashParams = window.location.hash.includes('=')
      ? new URLSearchParams(window.location.hash.replace(/^#/, ''))
      : null;

    const getParam = (k) => params.get(k) || (hashParams ? hashParams.get(k) : null);

    const editionType = getParam('edition');
    const branch = getParam('branch');
    const title = getParam('title');
    const startTab = getParam('startTab');
    const lockBranch = getParam('lockBranch');
    const lockedParam = getParam('locked');
    const holderParam = getParam('holder');
    const cloudUrl = getParam('cloudUrl');
    const cloudNode = getParam('cloudNode');

    if (editionType || branch || cloudUrl) {
      const effectiveType = editionType || DEFAULT_EDITION_CONFIG.editionType;
      const isLocked =
        lockedParam !== null
          ? lockedParam === '1' || lockedParam === 'true'
          : effectiveType !== 'developer';
      const cfg = {
        ...DEFAULT_EDITION_CONFIG,
        editionType: effectiveType,
        branch: normalizeBranchName(branch || DEFAULT_EDITION_CONFIG.branch),
        title: title || resolveEditionDefaultTitle(effectiveType, branch),
        holderName: holderParam || resolveEditionDefaultHolder(effectiveType),
        autoLogin: true,
        autoCloud: true,
        lockBranch: lockBranch !== null ? lockBranch === '1' || lockBranch === 'true' : effectiveType === 'branch',
        allowGenerator: !isLocked && effectiveType === 'developer',
        editionLocked: isLocked,
        startTab: startTab || 'auto',
        cloudUrl: cloudUrl || '',
        cloudNode: cloudNode || '',
      };
      localStorage.setItem('casefile_edition_cfg', JSON.stringify(cfg));
      return cfg;
    }

    const saved = localStorage.getItem('casefile_edition_cfg');
    if (saved) {
      const parsed = JSON.parse(saved);
      const edType = parsed.editionType || DEFAULT_EDITION_CONFIG.editionType;
      return {
        ...DEFAULT_EDITION_CONFIG,
        ...parsed,
        editionType: edType,
        branch: normalizeBranchName(parsed.branch || DEFAULT_EDITION_CONFIG.branch),
        holderName: parsed.holderName || resolveEditionDefaultHolder(edType),
        allowGenerator: parsed.allowGenerator !== undefined ? Boolean(parsed.allowGenerator) : true,
        editionLocked: parsed.editionLocked !== undefined ? Boolean(parsed.editionLocked) : false,
        autoLogin: true,
      };
    }
  } catch {
    // تجاهل أي خطأ في قراءة الرابط
  }
  return { ...DEFAULT_EDITION_CONFIG };
}

// ===== إعدادات حسابات الفروع، المطور، وهوية الجهاز (إضافة متوافقة مع Firestore) =====
export const DEVELOPER_MASTER_PASSCODE = 'Ossama1977';
export const DEVELOPER_OWNER_EMAIL = 'ossamahassan2027@gmail.com';
export const DEVELOPER_DISPLAY_NAME = 'أسامة الصماد';

export const BRANCH_DIRECTORY_DEFAULTS = [
  {
    docId: 'branch_al_abaadia',
    branchKey: 'الابعاديه',
    displayName: 'الأبعادية',
    editionType: 'branch',
    holderName: 'إدارة فرع الأبعادية',
    username: 'abaadia_user',
    password: 'Kdr#Ab2026',
  },
  {
    docId: 'branch_itay_el_baroud',
    branchKey: 'ايتاى البارود',
    displayName: 'إيتاي البارود',
    editionType: 'branch',
    holderName: 'إدارة فرع إيتاي البارود',
    username: 'itay_user',
    password: 'Kdr#It2026',
  },
  {
    docId: 'branch_bireem',
    branchKey: 'بريم',
    displayName: 'بريم',
    editionType: 'branch',
    holderName: 'إدارة فرع بريم',
    username: 'bireem_user',
    password: 'Kdr#Br2026',
  },
  {
    docId: 'branch_rasheed',
    branchKey: 'رشيد',
    displayName: 'رشيد',
    editionType: 'branch',
    holderName: 'إدارة فرع رشيد',
    username: 'rasheed_user',
    password: 'Kdr#Rs2026',
  },
  {
    docId: 'branch_central_admin',
    branchKey: 'الإدارة المركزية',
    displayName: 'الإدارة المركزية (محمد صلاح - نسرين رياض)',
    editionType: 'central',
    holderName: 'محمد صلاح - نسرين رياض',
    username: 'central_admin',
    password: 'Kdr#Cn2026',
  },
];

export function sanitizeFirestoreDocId(rawName) {
  const norm = normalizeBranchName(rawName || '');
  const preset = BRANCH_DIRECTORY_DEFAULTS.find((b) => b.branchKey === norm || b.displayName === rawName);
  if (preset) return preset.docId;
  const ascii = norm.replace(/[^a-zA-Z0-9_-]/g, '');
  if (ascii.length >= 3) return `branch_${ascii.slice(0, 64)}`;
  let hex = '';
  for (let i = 0; i < norm.length; i++) {
    hex += norm.charCodeAt(i).toString(16);
  }
  return `branch_${(hex || 'custom').slice(0, 80)}`;
}

export function generateStrongBranchPassword(prefix = 'Kdr') {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let rand = '';
  for (let i = 0; i < 6; i++) {
    rand += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}#${rand}`;
}

export function buildDefaultBranchAccounts() {
  const nowMs = Date.now();
  return BRANCH_DIRECTORY_DEFAULTS.map((item) => ({
    ...item,
    activeDevices: [],
    revokedDeviceIds: [],
    lastBuildId: '',
    lastLaunchUrl: '',
    updatedBy: 'النظام',
    updatedAtMs: nowMs,
  }));
}

export function getOrCreateDeviceId() {
  const STORAGE_KEY = 'kadroon_device_id_v1';
  try {
    const existing = localStorage.getItem(STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) return existing;
  } catch {}
  const randomPart = Math.random().toString(36).slice(2, 8).toUpperCase();
  const timePart = Date.now().toString(36).toUpperCase();
  const nextId = `DEV-${timePart}-${randomPart}`;
  try {
    localStorage.setItem(STORAGE_KEY, nextId);
  } catch {}
  return nextId;
}

export function getCurrentDeviceLabel() {
  if (typeof navigator === 'undefined') return 'جهاز تشغيل';
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  if (/Android/i.test(ua)) return 'هاتف / تابلت Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'جهاز Apple iOS';
  if (/Windows/i.test(ua) || /Win/i.test(platform)) return 'كمبيوتر Windows';
  if (/Mac/i.test(ua) || /Mac/i.test(platform)) return 'كمبيوتر Mac';
  if (/Linux/i.test(ua)) return 'جهاز Linux';
  return 'متصفح ويب';
}

