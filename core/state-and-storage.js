import {
  BRANCH_DIRECTORY_DEFAULTS,
  COPYRIGHT_TEXT,
  DEFAULT_APP_SETTINGS,
  DEFAULT_CLOUD_CONFIG,
  DEFAULT_THEME_CONFIG,
  OFFICIAL_DECISION_REF,
  OFFICIAL_SPECIALTIES,
  OFFICIAL_STAFF_ROSTER,
  buildDefaultBranchAccounts,
  createDefaultWorkHoursConfig,
  getOrCreateDeviceId,
  getStoredCustomBranches,
  getTodayISO,
  normalizeBranchName,
  parseEditionFromUrlOrStorage,
  sanitizeFirestoreDocId,
} from '../config/branches-and-cloud.js';
import {
  enqueueOfflineSyncMutation,
  enqueueOperation,
  fastContentHash,
  getAllQueuedSyncMutations,
  getCachedHash,
  idbGetAllCollections,
  idbPutCollection,
  markCollectionDirty,
  recordSystemError,
  setCachedHash,
} from './idb-cache-and-queue.js';

function safeJsonParse(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function safeSetStorage(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function migrateCaseBranches(list) {
  return (Array.isArray(list) ? list : []).map((item) => ({
    ...item,
    branch: normalizeBranchName(item.branch),
  }));
}

function migrateWorkHoursConfig(saved) {
  const def = createDefaultWorkHoursConfig();
  if (!saved || typeof saved !== 'object') return def;
  const mergedBranches = { ...def.branches };
  if (saved.branches && typeof saved.branches === 'object') {
    Object.keys(saved.branches).forEach((k) => {
      const norm = normalizeBranchName(k);
      mergedBranches[norm] = { ...def.global, ...saved.branches[k] };
    });
  }
  return {
    global: { ...def.global, ...(saved.global || {}) },
    branches: mergedBranches,
  };
}

export function getSpecialtiesList() {
  const custom = Array.isArray(state?.customSpecialties) ? state.customSpecialties : [];
  return [...new Set([...OFFICIAL_SPECIALTIES, ...custom])];
}

export function getEffectiveWorkHours(branchName = '') {
  const cfg = state?.workHoursConfig || createDefaultWorkHoursConfig();
  const norm = branchName ? normalizeBranchName(branchName) : '';
  if (norm && cfg.branches && cfg.branches[norm]) {
    return cfg.branches[norm];
  }
  return cfg.global;
}

export function buildOfficialStaffRecords() {
  const today = getTodayISO();
  return OFFICIAL_STAFF_ROSTER.map((item) => ({
    id: `STF-OFF-${item.seq}`,
    seq: item.seq,
    name: item.name,
    role: item.role,
    branch: normalizeBranchName(item.branch),
    center: item.center || '',
    isBranchManager: Boolean(item.isBranchManager),
    decisionRef: OFFICIAL_DECISION_REF,
    specialties: [],
    phone: item.phone || '',
    national: item.nationalId || '',
    shift: '',
    status: 'على رأس العمل ✅',
    notes: item.center ? `مقر العمل: ${item.center} — ${OFFICIAL_DECISION_REF}` : OFFICIAL_DECISION_REF,
    updatedAt: new Date().toLocaleDateString('ar-EG'),
    isoDate: today,
    updatedAtISO: today,
  }));
}

function loadInitialStaff() {
  const saved = migrateCaseBranches(safeJsonParse('casefile_staff', []));
  if (saved.length > 0) return saved;
  const seededFlag = localStorage.getItem('casefile_official_staff_seeded');
  if (seededFlag === 'cleared') return [];
  const seeded = buildOfficialStaffRecords();
  try {
    localStorage.setItem('casefile_staff', JSON.stringify(seeded));
    localStorage.setItem('casefile_official_staff_seeded', '1');
  } catch {
    // تجاهل امتلاء التخزين
  }
  return seeded;
}

function loadInitialBranchAccounts() {
  const defaults = buildDefaultBranchAccounts();
  const saved = safeJsonParse('casefile_branch_accounts', []);
  if (!Array.isArray(saved) || saved.length === 0) {
    safeSetStorage('casefile_branch_accounts', JSON.stringify(defaults));
    return defaults;
  }
  const byKey = new Map();
  defaults.forEach((d) => byKey.set(d.branchKey, { ...d }));
  saved.forEach((s) => {
    if (!s || typeof s !== 'object') return;
    const key = normalizeBranchName(s.branchKey || s.branch || s.displayName || '');
    if (!key) return;
    const prev = byKey.get(key) || {};
    byKey.set(key, {
      docId: s.docId || prev.docId || sanitizeFirestoreDocId(key),
      branchKey: key,
      displayName: String(s.displayName || prev.displayName || key).trim(),
      editionType: s.editionType || prev.editionType || (key === 'الإدارة المركزية' ? 'central' : 'branch'),
      holderName: s.holderName || prev.holderName || '',
      username: String(s.username || prev.username || 'branch_user').trim(),
      password: String(s.password || prev.password || 'Kdr#2026').trim(),
      activeDevices: Array.isArray(s.activeDevices) ? s.activeDevices : prev.activeDevices || [],
      revokedDeviceIds: Array.isArray(s.revokedDeviceIds) ? s.revokedDeviceIds : prev.revokedDeviceIds || [],
      lastBuildId: s.lastBuildId || prev.lastBuildId || '',
      lastLaunchUrl: s.lastLaunchUrl || prev.lastLaunchUrl || '',
      updatedBy: s.updatedBy || prev.updatedBy || 'النظام',
      updatedAtMs: Number(s.updatedAtMs) || prev.updatedAtMs || Date.now(),
    });
  });
  return [...byKey.values()];
}

export const state = {
  cases: migrateCaseBranches(safeJsonParse('casefile_cases', [])),
  events: migrateCaseBranches(safeJsonParse('casefile_events', [])),
  attendance: safeJsonParse('casefile_attendance', []),
  gifts: safeJsonParse('casefile_gifts', []),
  schedules: migrateCaseBranches(safeJsonParse('casefile_schedules', [])),
  caseSchedules: migrateCaseBranches(safeJsonParse('casefile_case_schedules', [])),
  staff: loadInitialStaff(),
  generatedBuilds: safeJsonParse('casefile_generated_builds', []),
  directives: safeJsonParse('casefile_directives', []),
  reportArchive: safeJsonParse('casefile_report_archive', []),
  caseArchive: safeJsonParse('casefile_case_archive', []),
  staffArchive: safeJsonParse('casefile_staff_archive', []),
  exportHistory: safeJsonParse('casefile_export_history', []),
  customBranches: getStoredCustomBranches(),
  customSpecialties: safeJsonParse('casefile_custom_specialties', []),
  workHoursConfig: migrateWorkHoursConfig(safeJsonParse('casefile_work_hours', null)),
  themeConfig: {
    ...DEFAULT_THEME_CONFIG,
    ...safeJsonParse('casefile_theme_cfg', DEFAULT_THEME_CONFIG),
  },
  appSettings: {
    ...DEFAULT_APP_SETTINGS,
    ...safeJsonParse('casefile_app_settings', DEFAULT_APP_SETTINGS),
  },
  pendingSync: parseInt(localStorage.getItem('casefile_pending_sync') || '0', 10) || 0,
  cloudConfig: {
    ...DEFAULT_CLOUD_CONFIG,
    ...safeJsonParse('casefile_cloud_cfg', DEFAULT_CLOUD_CONFIG),
  },
  firebaseStatus: {
    checked: false,
    configured: false,
    enabled: false,
    validUrl: false,
    sdkPresent: false,
    reachable: false,
    ready: false,
    httpStatus: null,
    checkedAt: '',
    reason: '',
  },
  editionConfig: parseEditionFromUrlOrStorage(),
  branchAccounts: loadInitialBranchAccounts(),
  deviceId: getOrCreateDeviceId(),
  deviceRevoked: false,
  tombstones: safeJsonParse('casefile_tombstones', {}),
  quotaFallbackActive: false,
  lastSyncState: 'idle',
  lastSyncAt: '',
  lastSyncError: '',
  currentCustom: [],
  currentEventCustom: [],
  currentPrepPhase: 'before',
  currentModalCase: null,
  currentModalPrintHtml: '',
  currentModalActions: {
    onEdit: null,
    callPhone: '',
    waPhone: '',
    waText: '',
  },
  editingCaseCode: null,
  editingStaffId: null,
  editingScheduleId: null,
  focusedStaffId: '',
  currentSelectedBranch: 'الابعاديه',
  currentBranchSubTab: 'bt-overview',
  currentArchiveSubTab: 'arch-reports',
  sectionSubTabs: {
    'sec-case': 'sc-form',
    'sec-today': 'st-sessions',
    'sec-central': 'cen-overview',
    'sec-events': 'sev-list',
    'sec-schedules': 'ssch-table',
    'sec-staff': 'sstf-list',
    'sec-reports': 'srep-builder',
    'sec-generator': 'sgen-builder',
    'sec-developer': 'sdev-cloud',
    'sec-export': 'sexp-io',
  },
};

let refreshCallback = null;
let cloudEngineBridge = null;
let firestoreBridge = null;
const syncedCasesHashMap = new Map();
let casesFirestoreSyncTimer = null;
let isMergingRemoteCases = false;

export function registerCloudEngineBridge(bridge) {
  cloudEngineBridge = bridge && typeof bridge === 'object' ? bridge : null;
}

export function registerFirestoreBridge(bridge) {
  firestoreBridge = bridge && typeof bridge === 'object' ? bridge : null;
}

function hashCaseObject(rec) {
  try {
    return fastContentHash(JSON.stringify(rec || {}));
  } catch {
    return String(Date.now());
  }
}

export function seedSyncedCasesHashes(casesList = []) {
  (Array.isArray(casesList) ? casesList : []).forEach((c) => {
    if (c?.code) syncedCasesHashMap.set(String(c.code), hashCaseObject(c));
  });
}

export function mergeCasesFromFirestoreCollection(remoteCases = []) {
  const incoming = Array.isArray(remoteCases) ? remoteCases : [];
  const tombstones = state.tombstones?.cases || {};
  const mergedMap = new Map();

  const localList = Array.isArray(state.cases) ? state.cases : [];
  localList.forEach((loc) => {
    if (!loc?.code) return;
    const code = String(loc.code);
    const delAt = Number(tombstones[code]) || 0;
    const locTs = Number(loc.updatedAtMs) || 0;
    if (delAt > 0 && delAt >= locTs) return;
    mergedMap.set(code, loc.branch ? { ...loc, branch: normalizeBranchName(loc.branch) } : { ...loc });
  });

  let changed = false;
  const remoteCodes = new Map();

  incoming.forEach((rem) => {
    if (!rem?.code) return;
    const code = String(rem.code);
    const remTs = Number(rem.updatedAtMs) || 0;
    const delAt = Number(tombstones[code]) || 0;
    if (delAt > 0 && delAt >= remTs) {
      if (firestoreBridge?.deleteCaseFromFirestore) {
        Promise.resolve(firestoreBridge.deleteCaseFromFirestore(code)).catch(() => {});
      }
      return;
    }
    const normalized = rem.branch ? { ...rem, branch: normalizeBranchName(rem.branch) } : { ...rem };
    remoteCodes.set(code, normalized);
    syncedCasesHashMap.set(code, hashCaseObject(normalized));

    const loc = mergedMap.get(code);
    if (!loc) {
      mergedMap.set(code, normalized);
      changed = true;
      return;
    }
    const locTs = Number(loc.updatedAtMs) || 0;
    if (remTs > locTs) {
      mergedMap.set(code, normalized);
      changed = true;
    }
  });

  let localOnlyOrNewerCount = 0;
  mergedMap.forEach((rec, code) => {
    const rem = remoteCodes.get(code);
    if (!rem) {
      localOnlyOrNewerCount += 1;
    } else if ((Number(rec.updatedAtMs) || 0) > (Number(rem.updatedAtMs) || 0)) {
      localOnlyOrNewerCount += 1;
    }
  });

  if (changed) {
    state.cases = [...mergedMap.values()].sort(
      (a, b) => (Number(b.updatedAtMs) || 0) - (Number(a.updatedAtMs) || 0)
    );
  }

  return { changed, localOnlyOrNewerCount, totalMerged: mergedMap.size };
}

export async function syncCasesDirectToFirestore(casesList = state.cases, { forceAll = false } = {}) {
  if (!firestoreBridge?.syncCasesCollectionToFirestore) {
    return { ok: false, reason: 'firestore_unready' };
  }
  const list = Array.isArray(casesList) ? casesList.filter((c) => c && c.code) : [];
  const toSync = forceAll
    ? list
    : list.filter((c) => syncedCasesHashMap.get(String(c.code)) !== hashCaseObject(c));

  if (!toSync.length) {
    return { ok: true, synced: 0, skippedUpToDate: true };
  }

  const res = await firestoreBridge.syncCasesCollectionToFirestore(toSync);
  if (res?.ok) {
    toSync.forEach((c) => syncedCasesHashMap.set(String(c.code), hashCaseObject(c)));
  }
  return res;
}

export function scheduleDirectCasesFirestoreSync(delayMs = 150) {
  if (typeof window === 'undefined' || !firestoreBridge?.syncCasesCollectionToFirestore) return;
  clearTimeout(casesFirestoreSyncTimer);
  casesFirestoreSyncTimer = setTimeout(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    syncCasesDirectToFirestore(state.cases, { forceAll: false }).catch(() => {});
  }, delayMs);
}

export async function loadCasesDirectFromFirestore({ merge = true } = {}) {
  if (!firestoreBridge?.loadCasesFromFirestore) {
    return { ok: false, reason: 'firestore_unready', cases: [] };
  }
  const res = await firestoreBridge.loadCasesFromFirestore();
  if (!res?.ok || !Array.isArray(res.cases)) {
    return res || { ok: false, cases: [] };
  }
  if (!merge) {
    return res;
  }

  const mergeRes = mergeCasesFromFirestoreCollection(res.cases);
  if (mergeRes.changed) {
    isMergingRemoteCases = true;
    try {
      saveAll(false, ['cases'], { force: true });
      refreshAllViews();
    } finally {
      isMergingRemoteCases = false;
    }
  }
  if (mergeRes.localOnlyOrNewerCount > 0) {
    syncCasesDirectToFirestore(state.cases, { forceAll: false }).catch(() => {});
  }
  return { ...res, ...mergeRes };
}

export function getBranchDisplayName(branchName) {
  const norm = normalizeBranchName(branchName || '');
  const list = Array.isArray(state?.branchAccounts) ? state.branchAccounts : [];
  const found = list.find((b) => normalizeBranchName(b.branchKey) === norm);
  return found?.displayName || norm;
}

export function mergeRemoteBranchAccounts(remoteList = []) {
  const incoming = Array.isArray(remoteList) ? remoteList : [];
  if (!incoming.length) return false;
  const defaults = buildDefaultBranchAccounts();
  const byKey = new Map();
  defaults.forEach((d) => byKey.set(d.branchKey, { ...d }));
  (Array.isArray(state.branchAccounts) ? state.branchAccounts : []).forEach((loc) => {
    const k = normalizeBranchName(loc.branchKey || '');
    if (k) byKey.set(k, { ...loc, branchKey: k });
  });
  let changed = false;
  incoming.forEach((rem) => {
    if (!rem || typeof rem !== 'object') return;
    const k = normalizeBranchName(rem.branchKey || '');
    if (!k) return;
    const loc = byKey.get(k);
    const remTs = Number(rem.updatedAtMs) || 0;
    const locTs = Number(loc?.updatedAtMs) || 0;
    if (!loc || remTs >= locTs) {
      byKey.set(k, {
        ...(loc || {}),
        ...rem,
        docId: rem.docId || loc?.docId || sanitizeFirestoreDocId(k),
        branchKey: k,
      });
      changed = true;
    }
  });
  if (changed) {
    state.branchAccounts = [...byKey.values()];
    safeSetStorage('casefile_branch_accounts', JSON.stringify(state.branchAccounts));
    idbPutCollection('branchAccounts', state.branchAccounts, Date.now());
  }
  return changed;
}

export function isCurrentDeviceRevoked() {
  const cfg = state.editionConfig || {};
  const devId = state.deviceId || getOrCreateDeviceId();
  if (cfg.editionType === 'developer' && cfg.allowGenerator && !cfg.editionLocked) return false;
  const accounts = Array.isArray(state.branchAccounts) ? state.branchAccounts : [];
  const normBranch = normalizeBranchName(cfg.branch || '');
  const matched = accounts.find((acc) => {
    if (cfg.editionType === 'central' || cfg.editionType === 'central_mohamed_salah' || cfg.editionType === 'central_nesreen_riad') {
      return acc.branchKey === 'الإدارة المركزية';
    }
    return acc.branchKey === normBranch;
  });
  const revokedList = Array.isArray(matched?.revokedDeviceIds) ? matched.revokedDeviceIds : [];
  const isRevoked = revokedList.includes(devId);
  state.deviceRevoked = isRevoked;
  return isRevoked;
}

export async function syncBranchRecordNow(branchRec, actorName = 'أسامة الصماد') {
  if (!branchRec) return { ok: false };
  safeSetStorage('casefile_branch_accounts', JSON.stringify(state.branchAccounts));
  idbPutCollection('branchAccounts', state.branchAccounts, Date.now());
  if (firestoreBridge?.syncBranchRecordToFirestore) {
    return firestoreBridge.syncBranchRecordToFirestore(branchRec, actorName);
  }
  return { ok: false, reason: 'firestore_unready' };
}

export async function syncAllBranchesNow(actorName = 'أسامة الصماد') {
  safeSetStorage('casefile_branch_accounts', JSON.stringify(state.branchAccounts));
  idbPutCollection('branchAccounts', state.branchAccounts, Date.now());
  if (firestoreBridge?.syncAllBranchesToFirestore) {
    return firestoreBridge.syncAllBranchesToFirestore(state.branchAccounts, actorName);
  }
  return { ok: false, reason: 'firestore_unready' };
}

export function trackDeletionTombstone(collection, recordKey) {
  if (!collection || !recordKey) return;
  if (!state.tombstones || typeof state.tombstones !== 'object') {
    state.tombstones = {};
  }
  state.tombstones[collection] = state.tombstones[collection] || {};
  const ts = Date.now();
  state.tombstones[collection][String(recordKey)] = ts;
  safeSetStorage('casefile_tombstones', JSON.stringify(state.tombstones));
  idbPutCollection('tombstones', state.tombstones, ts);
  markCollectionDirty(collection);
  if (collection === 'cases' && firestoreBridge?.deleteCaseFromFirestore) {
    syncedCasesHashMap.delete(String(recordKey));
    Promise.resolve(firestoreBridge.deleteCaseFromFirestore(String(recordKey))).catch(() => {});
  }
}

export function registerRefreshCallback(fn) {
  refreshCallback = fn;
}

export function refreshAllViews() {
  if (typeof refreshCallback === 'function') {
    refreshCallback();
  }
}

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function showToast(msg, duration = 3200) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    t.style.display = 'none';
  }, duration);
}

export function isValidFirebaseDbUrl(url) {
  const clean = String(url || '').trim().replace(/\/+$/, '');
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:') return false;
    const host = (parsed.hostname || '').toLowerCase();
    if (!host || host.includes('your-project') || host.includes('example.com') || host.includes('placeholder') || host === 'localhost') {
      return false;
    }
    return host.endsWith('.firebaseio.com') || host.endsWith('.firebasedatabase.app') || host.includes('firebase');
  } catch {
    return false;
  }
}

export function inspectFirebaseReadiness() {
  const cfg = state.cloudConfig || {};
  const rawUrl = String(cfg.dbUrl || '').trim().replace(/\/+$/, '');
  const nodePath = String(cfg.nodePath || 'qaderoon_beheira_2026').trim().replace(/^\/+|\/+$/g, '');
  const apiKey = String(cfg.apiKey || '').trim();
  const enabled = Boolean(cfg.enabled);
  const validUrl = isValidFirebaseDbUrl(rawUrl);
  const configured = Boolean(rawUrl && validUrl);
  const fsStatus = typeof window !== 'undefined' ? window.__FIRESTORE_STATUS__ || null : null;
  const firestoreConfigured = Boolean(fsStatus?.configured);
  const sdkPresent = typeof window !== 'undefined' && Boolean(window.firebase || window.__FIREBASE_CONFIG__ || firestoreConfigured);
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const probe = state.firebaseStatus || {};

  let statusCode = 'unconfigured';
  let badgeClass = 'badge-orange';
  let badgeText = 'غير مفعل / غير مهيأ';
  let headline = '⚠️ Firebase غير مفعل / غير مهيأ حالياً';
  let explanation =
    'لا توجد إعدادات أو مفاتيح اتصال صالحة لـ Firebase حالياً. يعمل التطبيق بكفاءة كاملة عبر الحفظ التلقائي الفوري في ذاكرة الجهاز المحلية (LocalStorage) مع إمكانية التصدير والاستيراد للنسخ الاحتياطية.';

  if (firestoreConfigured && !online) {
    statusCode = 'offline';
    badgeClass = 'badge-orange';
    badgeText = 'أوفلاين (حفظ محلي)';
    headline = '📴 Firestore مهيأ — لا يوجد اتصال بالإنترنت حالياً';
    explanation =
      'تم الحفظ تلقائياً في ذاكرة الجهاز المحلية (LocalStorage + IndexedDB)، وستتم مزامنة Firestore فور استقرار الإنترنت.';
  } else if (firestoreConfigured && fsStatus?.signedIn) {
    statusCode = 'connected';
    badgeClass = 'badge-green';
    badgeText = 'Firestore متصل ومصادق ✓';
    headline = `✅ Firestore متصل ومفعل تلقائياً (${fsStatus.projectId || 'Firebase'})`;
    const identityLabel = fsStatus.email || (fsStatus.isAnonymous ? 'اتصال تلقائي (مجهول)' : 'Firebase');
    explanation = `تمت المصادقة (${identityLabel}) ومزامنة مجموعة الحالات (cases) والفروع مع التخزين المحلي المزدوج.`;
  } else if (firestoreConfigured) {
    statusCode = fsStatus?.serverReachable ? 'firestore_auth_pending' : 'firestore_ready';
    badgeClass = 'badge-blue';
    badgeText = fsStatus?.serverReachable ? 'Firestore متصل تلقائياً' : 'Firestore مهيأ تلقائياً';
    headline = fsStatus?.serverReachable
      ? '🟢 خادم Firestore متصل تلقائياً وجاهز'
      : '🟡 مشروع Firestore مهيأ تلقائياً';
    explanation =
      fsStatus?.lastErrorAr ||
      'مشروع Firebase Firestore (kadroon-behira) مربوط تلقائياً عبر firebase.js لمجموعة cases مع دعم المصادقة التلقائية.';
  } else if (rawUrl && !validUrl) {
    statusCode = 'invalid_url';
    badgeClass = 'badge-red';
    badgeText = 'رابط غير صالح';
    headline = '⚠️ رابط قاعدة بيانات Firebase غير صالح';
    explanation =
      'يجب أن يكون الرابط بصيغة HTTPS صحيحة لـ Firebase Realtime Database مثل: https://project-id-default-rtdb.firebaseio.com أو .firebasedatabase.app. الحفظ المحلي (LocalStorage) يعمل تلقائياً.';
  } else if (configured && !enabled) {
    statusCode = 'disabled';
    badgeClass = 'badge-orange';
    badgeText = 'معطل (حفظ محلي)';
    headline = '⚪ Firebase مضبوط لكنه غير مفعل حالياً';
    explanation =
      'رابط قاعدة البيانات مسجل لكن خيار تفعيل المزامنة السحابية غير مفعّل. البيانات تُحفظ تلقائياً في ذاكرة الجهاز المحلية (LocalStorage).';
  } else if (configured && enabled && !online) {
    statusCode = 'offline';
    badgeClass = 'badge-orange';
    badgeText = 'بدون إنترنت';
    headline = '📴 Firebase مهيأ ومفعل لكن لا يوجد اتصال بالإنترنت';
    explanation =
      'تم الحفظ محلياً في ذاكرة الجهاز (LocalStorage) وستتم المزامنة مع Firebase فور توفر اتصال بالإنترنت.';
  } else if (configured && enabled && probe.checked && probe.reachable) {
    statusCode = 'connected';
    badgeClass = 'badge-green';
    badgeText = 'مفعل ومتصل فعلياً';
    headline = '✅ Firebase مفعل ومهيأ ومتصل عملياً';
    explanation = `تم التحقق عملياً من الاتصال بقاعدة البيانات (HTTP ${probe.httpStatus || 200}) مع استمرار النسخ التلقائي المحلي (LocalStorage).`;
  } else if (configured && enabled && probe.checked && !probe.reachable) {
    statusCode = 'unreachable';
    badgeClass = 'badge-red';
    badgeText = 'تعذر الاتصال';
    headline = '❌ تعذر الاتصال بـ Firebase عملياً';
    explanation = `تم فحص الرابط عملياً وفشل الوصول (${probe.reason || 'خطأ شبكة أو صلاحيات قواعد الأمان'}). بياناتك محفوظة بأمان محلياً (LocalStorage).`;
  } else if (configured && enabled) {
    statusCode = 'configured_untested';
    badgeClass = 'badge-blue';
    badgeText = 'مهيأ (بانتظار الفحص)';
    headline = '🟡 إعدادات Firebase مفعلة — بانتظار الفحص العملي';
    explanation = 'اضغط «فحص جاهزية Firebase» للتحقق العملي المباشر من استجابة قاعدة البيانات.';
  }

  return {
    statusCode,
    badgeClass,
    badgeText,
    headline,
    explanation,
    configured: Boolean(configured || firestoreConfigured),
    firestoreConfigured,
    firestoreSignedIn: Boolean(fsStatus?.signedIn),
    firestoreEmail: fsStatus?.email || '',
    firestoreReachable: Boolean(fsStatus?.serverReachable),
    enabled: Boolean(enabled || firestoreConfigured),
    validUrl: Boolean(validUrl || firestoreConfigured),
    sdkPresent,
    online,
    rawUrl,
    nodePath,
    hasApiKey: Boolean(apiKey || firestoreConfigured),
    reachable: Boolean(probe.reachable || fsStatus?.serverReachable),
    checked: Boolean(probe.checked || fsStatus?.connectionChecked),
    checkedAt: probe.checkedAt || '',
    httpStatus: probe.httpStatus || null,
    reason: probe.reason || fsStatus?.lastErrorAr || '',
    ready: Boolean((configured && enabled && (!probe.checked || probe.reachable)) || firestoreConfigured),
  };
}

export function getSaveLocationText() {
  const info = inspectFirebaseReadiness();
  if (state.quotaFallbackActive) {
    return 'الوضع المحلي التلقائي (LocalStorage + IndexedDB) — تم تجاوز حد الحصة اليومية';
  }
  if (info.enabled && info.configured && info.online && (!info.checked || info.reachable)) {
    return 'ذاكرة الجهاز (LocalStorage + IndexedDB) + السحابة (Firebase)';
  }
  if (info.enabled && info.configured && !info.online) {
    return 'ذاكرة الجهاز (LocalStorage + IndexedDB) — بانتظار الإنترنت للمزامنة السحابية';
  }
  return 'ذاكرة الجهاز المحلية (LocalStorage + IndexedDB)';
}

export function notifySaved(itemLabel = 'البيانات', explicitLocation = null) {
  const loc = explicitLocation || getSaveLocationText();
  const timeStr = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  const msg = `✅ تم الحفظ بنجاح: ${itemLabel} | مكان الحفظ: ${loc}`;

  const lastSavedEl = document.getElementById('lastSaved');
  if (lastSavedEl) {
    lastSavedEl.textContent = `${timeStr} (${loc})`;
  }
  const statusSaveTime = document.getElementById('statusBarAutoSaveTime');
  if (statusSaveTime) {
    statusSaveTime.textContent = `✓ تم الحفظ تلقائياً - الساعة ${timeStr}`;
  }
  const bannerEl = document.getElementById('lastSaveStatusBanner');
  if (bannerEl) {
    bannerEl.textContent = `${msg} (${timeStr})`;
  }
  if (state.appSettings?.notifyOnSave !== false) {
    showToast(msg, 3800);
  }
  return msg;
}

export function notifyExported(filename, formatLabel = 'ملف') {
  const msg = `✅ تم الحفظ بنجاح (${formatLabel}) — اسم الملف: ${filename} | مكان الحفظ: مجلد التنزيلات على الجهاز (Downloads)`;
  const bannerEl = document.getElementById('lastSaveStatusBanner');
  if (bannerEl) {
    bannerEl.textContent = msg;
  }
  const importLog = document.getElementById('importLog');
  if (importLog) {
    importLog.textContent = msg;
  }
  showToast(msg, 4200);
  return msg;
}

export function recordExportHistory(action, format, filename, count = 0, location = 'مجلد التنزيلات على الجهاز (Downloads)') {
  const entry = {
    id: `EXP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    action,
    format,
    filename,
    count,
    location,
    branch: state.editionConfig?.editionType === 'branch' ? normalizeBranchName(state.editionConfig.branch) : 'الإدارة المركزية / الكل',
    createdAt: `${new Date().toLocaleDateString('ar-EG')} ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}`,
    isoDate: new Date().toISOString().slice(0, 10),
  };
  state.exportHistory.unshift(entry);
  if (state.exportHistory.length > 80) state.exportHistory.length = 80;
  safeSetStorage('casefile_export_history', JSON.stringify(state.exportHistory));
}

export function recordCaseHistory(action, caseObj) {
  if (!caseObj || !caseObj.code) return;
  const entry = {
    id: `CH-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    action,
    code: caseObj.code,
    name: caseObj.name || '',
    branch: normalizeBranchName(caseObj.branch),
    status: caseObj.status || '',
    phone: caseObj.phone || '',
    diag: caseObj.diag || '',
    location: getSaveLocationText(),
    savedAt: `${new Date().toLocaleDateString('ar-EG')} ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}`,
    isoDate: new Date().toISOString().slice(0, 10),
    snapshot: { ...caseObj },
  };
  state.caseArchive.unshift(entry);
  if (state.caseArchive.length > 150) state.caseArchive.length = 150;
  localStorage.setItem('casefile_case_archive', JSON.stringify(state.caseArchive));
}

export function recordStaffHistory(action, staffObj) {
  if (!staffObj || !staffObj.id) return;
  const entry = {
    id: `SH-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    action,
    staffId: staffObj.id,
    name: staffObj.name || '',
    role: staffObj.role || '',
    branch: normalizeBranchName(staffObj.branch),
    phone: staffObj.phone || '',
    status: staffObj.status || '',
    location: getSaveLocationText(),
    savedAt: `${new Date().toLocaleDateString('ar-EG')} ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}`,
    isoDate: new Date().toISOString().slice(0, 10),
    snapshot: { ...staffObj },
  };
  state.staffArchive.unshift(entry);
  if (state.staffArchive.length > 150) state.staffArchive.length = 150;
  localStorage.setItem('casefile_staff_archive', JSON.stringify(state.staffArchive));
}

// ===== عزل البيانات لكل فرع في نسخة الفرع =====
export function isBranchIsolated() {
  return Boolean(
    state.editionConfig?.editionType === 'branch' &&
      (state.editionConfig?.lockBranch || state.appSettings?.branchIsolation !== false)
  );
}

export function getRestrictedBranch() {
  if (!isBranchIsolated()) return null;
  return normalizeBranchName(state.editionConfig.branch || 'الابعاديه');
}

export function canAccessBranch(branchName) {
  const restricted = getRestrictedBranch();
  if (!restricted) return true;
  return normalizeBranchName(branchName) === restricted;
}

export function filterByBranchAccess(list, getBranch = (item) => item?.branch) {
  const restricted = getRestrictedBranch();
  if (!restricted) return Array.isArray(list) ? list : [];
  return (Array.isArray(list) ? list : []).filter((item) => normalizeBranchName(getBranch(item)) === restricted);
}

const modalStack = [];
const nestedLayerActionsMap = new Map();

function syncModalBodyScrollLockAndZIndex() {
  if (typeof document === 'undefined') return;
  const openSet = new Set();
  for (let i = modalStack.length - 1; i >= 0; i--) {
    const id = modalStack[i];
    const el = document.getElementById(id);
    if (!el || !el.classList.contains('open')) {
      modalStack.splice(i, 1);
    } else {
      openSet.add(id);
    }
  }
  document.querySelectorAll('.modal.open').forEach((el) => {
    if (el.id && !openSet.has(el.id)) {
      modalStack.push(el.id);
      openSet.add(el.id);
    }
  });
  modalStack.forEach((id, idx) => {
    const el = document.getElementById(id);
    if (el) el.style.zIndex = String(600 + idx * 10);
  });
  document.body.classList.toggle('modal-scroll-locked', modalStack.length > 0);
}

export function openModal(id) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(id);
  if (!el) return;
  const prevIdx = modalStack.indexOf(id);
  if (prevIdx >= 0) modalStack.splice(prevIdx, 1);
  modalStack.push(id);
  el.classList.add('open');
  const bodyArea = el.querySelector('.modal-body-content');
  if (bodyArea) bodyArea.scrollTop = 0;
  syncModalBodyScrollLockAndZIndex();
}

export function closeModal(id) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(id);
  if (el) {
    el.classList.remove('open');
    if (el.dataset?.dynamicNested === 'true') {
      el.remove();
    }
  }
  const idx = modalStack.indexOf(id);
  if (idx >= 0) modalStack.splice(idx, 1);
  nestedLayerActionsMap.delete(id);
  syncModalBodyScrollLockAndZIndex();
}

export function closeTopMostModal() {
  syncModalBodyScrollLockAndZIndex();
  if (!modalStack.length) return false;
  const topId = modalStack[modalStack.length - 1];
  closeModal(topId);
  return true;
}

export function switchFullscreenModalTab(btn, tabKey) {
  const stack = btn?.closest('.fs-modal-tabs-stack, .case-preview-stack');
  if (!stack) return;
  stack.setAttribute('data-active-pv-tab', tabKey);
  stack.querySelectorAll('.pv-tab-btn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-pv-tab') === tabKey);
  });
  stack.querySelectorAll('.pv-tab-panel').forEach((p) => {
    p.style.display = p.getAttribute('data-pv-panel') === tabKey ? 'block' : 'none';
  });
}

export function openNestedFullscreenModal({
  id = '',
  title = '📁 تفاصيل إضافية',
  html = '',
  printHtml = '',
  showWa = false,
  waPhone = '',
  waText = '',
  callPhone = '',
  onEdit = null,
  onSave = null,
  editLabel = '✏️ تعديل',
  saveLabel = '💾 حفظ',
} = {}) {
  if (typeof document === 'undefined') return '';
  const root = document.getElementById('nestedModalStackRoot') || document.body;
  const layerId = id || `nestedModal_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  const existing = document.getElementById(layerId);
  if (existing) existing.remove();

  const resolvedPrintHtml =
    printHtml || `<h2 style="text-align:center">${esc(title)}</h2><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`;
  nestedLayerActionsMap.set(layerId, {
    onEdit: typeof onEdit === 'function' ? onEdit : null,
    onSave: typeof onSave === 'function' ? onSave : null,
    callPhone: String(callPhone || '').trim(),
    waPhone: String(waPhone || '').trim(),
    waText: String(waText || ''),
    printHtml: resolvedPrintHtml,
  });

  const layerEl = document.createElement('div');
  layerEl.className = 'modal modal-nested';
  layerEl.id = layerId;
  layerEl.dataset.dynamicNested = 'true';
  layerEl.setAttribute('role', 'dialog');
  layerEl.setAttribute('aria-modal', 'true');
  layerEl.addEventListener('click', (e) => {
    if (e.target === layerEl) closeModal(layerId);
  });

  layerEl.innerHTML = `
    <div class="modal-box">
      <div class="modal-header">
        <div class="modal-header-title-wrap">
          <span class="modal-layer-badge">نافذة فرعية</span>
          <h2>${esc(title)}</h2>
        </div>
        <div class="modal-header-actions">
          ${typeof onEdit === 'function' ? `<button class="small teal" type="button" onclick="triggerNestedModalEdit('${esc(layerId)}')">${esc(editLabel)}</button>` : ''}
          ${typeof onSave === 'function' ? `<button class="small green" type="button" onclick="triggerNestedModalSave('${esc(layerId)}')">${esc(saveLabel)}</button>` : ''}
          <button class="small blue" type="button" onclick="printNestedModal('${esc(layerId)}')">🖨️ طباعة</button>
          <button class="small red modal-close-hero-btn" type="button" onclick="closeModal('${esc(layerId)}')">✕ إغلاق / رجوع</button>
        </div>
      </div>
      <div class="modal-body-content">${html}</div>
      <div class="row-btns modal-footer-actions">
        ${typeof onEdit === 'function' ? `<button class="small" type="button" onclick="triggerNestedModalEdit('${esc(layerId)}')">${esc(editLabel)}</button>` : ''}
        ${callPhone ? `<button class="small teal" type="button" onclick="triggerNestedModalCall('${esc(layerId)}')">📞 اتصال</button>` : ''}
        ${showWa && waPhone ? `<button class="small green" type="button" onclick="triggerNestedModalWa('${esc(layerId)}')">💬 واتساب</button>` : ''}
        <button class="small blue" type="button" onclick="printNestedModal('${esc(layerId)}')">🖨️ طباعة</button>
        <button class="small orange" type="button" onclick="copyNestedModal('${esc(layerId)}')">📋 نسخ</button>
        <button class="small gray" type="button" onclick="closeModal('${esc(layerId)}')">← رجوع للنافذة السابقة</button>
      </div>
    </div>
  `;

  root.appendChild(layerEl);
  openModal(layerId);
  return layerId;
}

export function triggerNestedModalEdit(layerId) {
  const act = nestedLayerActionsMap.get(layerId);
  if (act?.onEdit) act.onEdit(layerId);
}

export function triggerNestedModalSave(layerId) {
  const act = nestedLayerActionsMap.get(layerId);
  if (act?.onSave) act.onSave(layerId);
}

export function triggerNestedModalCall(layerId) {
  const act = nestedLayerActionsMap.get(layerId);
  if (act?.callPhone) window.location.href = `tel:${act.callPhone}`;
}

export function triggerNestedModalWa(layerId) {
  const act = nestedLayerActionsMap.get(layerId);
  if (act?.waPhone) openDirectWhatsApp(act.waPhone, act.waText || '');
}

export function printNestedModal(layerId) {
  const act = nestedLayerActionsMap.get(layerId);
  if (act?.printHtml) printHtmlContent(act.printHtml);
}

export function copyNestedModal(layerId) {
  const txt = document.querySelector(`#${layerId} .modal-body-content`)?.innerText || '';
  if (txt) safeCopyText(txt, '✅ تم نسخ التفاصيل');
}

export function openDirectWhatsApp(phone, msg = '') {
  const clean = String(phone || '')
    .replace(/[^0-9]/g, '')
    .replace(/^0/, '20');
  if (!clean) {
    showToast('⚠️ لا يوجد رقم واتساب مسجل لهذا السجل');
    return;
  }
  const url = `https://wa.me/${clean}${msg ? `?text=${encodeURIComponent(msg)}` : ''}`;
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * @param {{
 *   title?: string;
 *   html?: string;
 *   printHtml?: string;
 *   showWa?: boolean;
 *   waPhone?: string;
 *   waText?: string;
 *   callPhone?: string;
 *   onEdit?: (() => any) | null;
 *   onSave?: (() => any) | null;
 *   editLabel?: string;
 *   saveLabel?: string;
 *   forceNested?: boolean;
 *   keepOpenOnEdit?: boolean;
 * }} opts
 */
export function configureModalActions({
  title,
  html,
  printHtml = '',
  showWa = false,
  waPhone = '',
  waText = '',
  callPhone = '',
  onEdit = null,
  onSave = null,
  editLabel = '✏️ تعديل مباشر',
  saveLabel = '💾 حفظ',
  forceNested = false,
  keepOpenOnEdit = false,
}) {
  const modalCaseEl = typeof document !== 'undefined' ? document.getElementById('modalCase') : null;
  if (forceNested || (modalCaseEl && modalCaseEl.classList.contains('open'))) {
    return openNestedFullscreenModal({
      title: title || '📁 التفاصيل الكاملة',
      html: html || '',
      printHtml,
      showWa,
      waPhone,
      waText,
      callPhone,
      onEdit,
      onSave,
      editLabel,
      saveLabel,
    });
  }

  state.currentModalPrintHtml =
    printHtml ||
    `<h2 style="text-align:center">${esc(title || 'تفاصيل')}</h2><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`;
  state.currentModalActions = {
    onEdit: typeof onEdit === 'function' ? onEdit : null,
    onSave: typeof onSave === 'function' ? onSave : null,
    keepOpenOnEdit: Boolean(keepOpenOnEdit),
    callPhone: String(callPhone || '').trim(),
    waPhone: String(waPhone || '').trim(),
    waText: String(waText || ''),
  };

  const titleEl = document.getElementById('modalDetailTitle');
  const contentEl = document.getElementById('modalCaseContent');
  if (titleEl) titleEl.textContent = title || '📁 التفاصيل الكاملة';
  if (contentEl) contentEl.innerHTML = html || '';

  const waBtn = document.querySelector('#modalCaseActions button.green');
  if (waBtn) {
    waBtn.style.display = showWa && state.currentModalActions.waPhone ? '' : 'none';
  }
  const editBtn = document.getElementById('modalEditBtn');
  if (editBtn) {
    editBtn.style.display = state.currentModalActions.onEdit ? '' : 'none';
    editBtn.textContent = editLabel || '✏️ تعديل';
  }
  const headerEditBtn = document.getElementById('modalHeaderEditBtn');
  if (headerEditBtn) {
    headerEditBtn.style.display = state.currentModalActions.onEdit ? '' : 'none';
    headerEditBtn.textContent = editLabel || '✏️ تعديل مباشر';
  }
  const headerSaveBtn = document.getElementById('modalHeaderSaveBtn');
  if (headerSaveBtn) {
    headerSaveBtn.style.display = state.currentModalActions.onSave ? '' : 'none';
    headerSaveBtn.textContent = saveLabel || '💾 حفظ';
  }
  const callBtn = document.getElementById('modalCallBtn');
  if (callBtn) {
    callBtn.style.display = state.currentModalActions.callPhone ? '' : 'none';
  }

  openModal('modalCase');
  return 'modalCase';
}

export function triggerModalEdit() {
  const fn = state.currentModalActions?.onEdit;
  if (!state.currentModalActions?.keepOpenOnEdit) {
    closeModal('modalCase');
  }
  if (typeof fn === 'function') fn();
}

export function triggerModalSave() {
  const fn = state.currentModalActions?.onSave;
  if (typeof fn === 'function') fn();
}

export function triggerModalCall() {
  const phone = state.currentModalActions?.callPhone;
  if (phone) window.location.href = `tel:${phone}`;
}

export function printHtmlContent(html) {
  const printArea = document.getElementById('printArea');
  if (!printArea) {
    window.print();
    return;
  }
  printArea.classList.remove('empty-print');
  printArea.innerHTML = html;
  window.print();
  setTimeout(() => {
    printArea.innerHTML = '';
    printArea.classList.add('empty-print');
  }, 400);
}

export function updateCloudUI(mode = null) {
  const info = inspectFirebaseReadiness();
  const dot = document.getElementById('cloudDot');
  const txt = document.getElementById('cloudStatusText');
  const pend = document.getElementById('pendingSyncCount');
  const stripDot = document.getElementById('statusBarSyncDot');
  const stripTxt = document.getElementById('statusBarSyncText');

  const syncVisual = (dotCls, statusText, pendText) => {
    if (dot) dot.className = dotCls;
    if (txt) txt.textContent = statusText;
    if (pend && pendText !== undefined) pend.textContent = pendText;
    if (stripDot) stripDot.className = dotCls;
    if (stripTxt) stripTxt.textContent = statusText;
  };

  if (state.quotaFallbackActive) {
    const pText = state.pendingSync > 0 ? `(${state.pendingSync} محلي)` : '(وضع محلي)';
    syncVisual('dot local', 'وضع محلي — الحد المجاني', pText);
    return;
  }

  const nextPendText = info.enabled && info.configured ? `(${state.pendingSync} معلق)` : '(حفظ محلي)';

  if (mode === 'syncing') {
    state.lastSyncState = 'syncing';
    syncVisual('dot syncing', 'جاري المزامنة...', nextPendText);
    return;
  }

  if (mode === 'completed' || mode === 'synced') {
    state.lastSyncState = 'completed';
    syncVisual('dot online', 'متصل • البيانات متزامنة ✓', nextPendText);
    return;
  }

  if (!info.online) {
    state.lastSyncState = 'offline';
    syncVisual('dot offline', 'أوفلاين (حفظ محلي)', nextPendText);
  } else if (info.firestoreConfigured) {
    if (info.firestoreSignedIn) {
      state.lastSyncState = 'completed';
      syncVisual('dot online', 'Firestore متصل ومُزامن ✓', nextPendText);
    } else if (info.checked && !info.reachable && !info.rawUrl) {
      state.lastSyncState = 'local';
      syncVisual('dot local', 'محلي + Firestore جاهز', nextPendText);
    } else {
      state.lastSyncState = 'online';
      syncVisual('dot online', 'Firestore متصل تلقائياً ✓', nextPendText);
    }
  } else if (info.enabled && info.configured) {
    if (info.checked && !info.reachable) {
      state.lastSyncState = 'offline';
      syncVisual('dot offline', 'أوفلاين — تعذر السحابة', nextPendText);
    } else if (state.pendingSync === 0 && (state.lastSyncAt || (info.checked && info.reachable))) {
      state.lastSyncState = 'completed';
      syncVisual('dot online', state.lastSyncAt ? 'متصل • البيانات متزامنة ✓' : 'متصل (Firebase)', nextPendText);
    } else if (info.checked && info.reachable) {
      state.lastSyncState = 'online';
      syncVisual('dot online', 'متصل (Firebase)', nextPendText);
    } else {
      state.lastSyncState = 'online';
      syncVisual('dot online', 'متصل (محلي + سحابي)', nextPendText);
    }
  } else {
    state.lastSyncState = 'local';
    syncVisual('dot local', 'محلي + IndexedDB ✓', nextPendText);
  }
}

export function syncCloudInputsToUI() {
  const pairs = [
    ['cloudEnabled', 'sysCloudEnabled', 'checked', !!state.cloudConfig.enabled],
    ['fbDbUrl', 'sysFbDbUrl', 'value', state.cloudConfig.dbUrl || ''],
    ['fbNodePath', 'sysFbNodePath', 'value', state.cloudConfig.nodePath || 'qaderoon_beheira_2026'],
    ['fbApiKey', 'sysFbApiKey', 'value', state.cloudConfig.apiKey || ''],
  ];
  pairs.forEach(([idA, idB, prop, val]) => {
    const a = document.getElementById(idA);
    const b = document.getElementById(idB);
    if (a) a[prop] = val;
    if (b) b[prop] = val;
  });
}

export function renderFirebaseStatusPanels() {
  const info = inspectFirebaseReadiness();
  const fsStatus = typeof window !== 'undefined' ? window.__FIRESTORE_STATUS__ || null : null;
  const fsAuthControls = fsStatus?.configured
    ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--border-hairline);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div style="font-size:12px">
          <b>🔥 Firestore (${esc(fsStatus.projectId || '')}):</b>
          ${fsStatus.signedIn ? `✅ مسجل (${esc(fsStatus.email || (fsStatus.isAnonymous ? 'اتصال تلقائي' : 'Firebase'))})` : fsStatus.serverReachable ? '🟢 متصل تلقائياً (cases)' : '⚠️ وضع محلي تلقائي'}
          ${fsStatus.lastSyncAt ? ` · آخر مزامنة: ${esc(fsStatus.lastSyncAt)}` : ''}
        </div>
        <div class="row-btns" style="margin:0">
          ${
            fsStatus.signedIn
              ? `<button type="button" class="small green" onclick="syncFirestoreNow(true)">🔥 مزامنة Firestore الآن</button>
                 <button type="button" class="small orange" onclick="pullFirestoreNow(true)">⬇️ سحب Firestore</button>
                 <button type="button" class="small gray" onclick="signOutFirestoreUI()">🚪 خروج Google</button>`
              : `<button type="button" class="small blue" onclick="signInFirestoreGoogleUI()">🔐 تسجيل الدخول بجوجل (Firestore)</button>`
          }
        </div>
      </div>`
    : '';

  const summaryHtml = `
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:6px">
      <strong>${esc(info.headline)}</strong>
      <span class="badge ${esc(info.badgeClass)}">${esc(info.badgeText)}</span>
    </div>
    <div style="font-size:12.5px;line-height:1.65;margin-bottom:6px">${esc(info.explanation)}</div>
    <div style="font-size:12px;color:var(--muted)">
      <b>حالة التهيئة:</b> ${info.configured ? '✅ مهيأ ومتصل تلقائياً' : '❌ غير مهيأ'} |
      <b>التفعيل:</b> ${info.enabled ? 'مفعل' : 'معطل'} |
      <b>مفتاح API:</b> ${info.hasApiKey ? 'موجود' : 'غير مدخل'} |
      <b>حزمة Firebase SDK:</b> ${info.sdkPresent ? '✅ محملة (Firestore + Auth)' : 'غير مثبتة'}
      ${info.checkedAt ? `<br><b>آخر فحص عملي:</b> ${esc(info.checkedAt)} — ${esc(info.reason || (info.reachable ? 'ناجح' : 'غير متصل'))}` : ''}
    </div>
    ${fsAuthControls}
  `;

  ['firebaseReadinessPanel', 'cloudReadinessBox'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = summaryHtml;
  });

  const devEl = document.getElementById('devCloudSummary');
  if (devEl) {
    devEl.innerHTML = `${summaryHtml}
      <div style="margin-top:6px;font-size:12px">
        <b>الإنترنت:</b> ${info.online ? '🟢 متصل' : '🔴 غير متصل'} |
        <b>معرف الجهاز الحالي:</b> <code dir="ltr">${esc(state.deviceId)}</code> |
        <b>الرابط المسجل:</b> ${esc(info.rawUrl || 'Firestore SDK مفعّل')} |
        <b>العناصر المعلقة للمزامنة:</b> ${state.pendingSync}
      </div>`;
  }
}

export async function checkFirebaseReadiness(showMsg = true) {
  const info = inspectFirebaseReadiness();
  const nowStr = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  if (!info.configured) {
    state.firebaseStatus = {
      checked: true,
      configured: false,
      enabled: info.enabled,
      validUrl: false,
      sdkPresent: info.sdkPresent,
      reachable: false,
      ready: false,
      httpStatus: null,
      checkedAt: nowStr,
      reason: info.rawUrl ? 'رابط Firebase غير صالح' : 'غير مهيأ (لا توجد إعدادات أو مفاتيح Firebase)',
    };
    updateCloudUI();
    renderFirebaseStatusPanels();
    const logEl = document.getElementById('cloudLog');
    if (logEl) logEl.textContent = `${info.headline} — يعمل الحفظ التلقائي محلياً في LocalStorage.`;
    if (showMsg) showToast('⚠️ Firebase غير مفعل / غير مهيأ حالياً — الحفظ المحلي (LocalStorage) يعمل تلقائياً', 4200);
    return inspectFirebaseReadiness();
  }

  if (!info.enabled) {
    state.firebaseStatus = {
      checked: true,
      configured: true,
      enabled: false,
      validUrl: true,
      sdkPresent: info.sdkPresent,
      reachable: false,
      ready: false,
      httpStatus: null,
      checkedAt: nowStr,
      reason: 'الإعدادات مسجلة لكن المزامنة السحابية معطلة',
    };
    updateCloudUI();
    renderFirebaseStatusPanels();
    if (showMsg) showToast('⚪ Firebase معطل حالياً — فعّل خيار المزامنة السحابية لاختبار الاتصال', 3800);
    return inspectFirebaseReadiness();
  }

  if (!info.online) {
    state.firebaseStatus = {
      checked: true,
      configured: true,
      enabled: true,
      validUrl: true,
      sdkPresent: info.sdkPresent,
      reachable: false,
      ready: false,
      httpStatus: null,
      checkedAt: nowStr,
      reason: 'الجهاز غير متصل بالإنترنت',
    };
    updateCloudUI();
    renderFirebaseStatusPanels();
    if (showMsg) showToast('📴 لا يوجد اتصال بالإنترنت لفحص Firebase — البيانات محفوظة محلياً', 3800);
    return inspectFirebaseReadiness();
  }

  updateCloudUI('syncing');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const authPart = state.cloudConfig.apiKey ? `&auth=${encodeURIComponent(state.cloudConfig.apiKey)}` : '';
    const probeUrl = `${info.rawUrl}/${info.nodePath}.json?shallow=true${authPart}`;
    const res = await fetch(probeUrl, { method: 'GET', signal: controller.signal });
    clearTimeout(timer);

    state.firebaseStatus = {
      checked: true,
      configured: true,
      enabled: true,
      validUrl: true,
      sdkPresent: info.sdkPresent,
      reachable: res.ok,
      ready: res.ok,
      httpStatus: res.status,
      checkedAt: nowStr,
      reason: res.ok ? `اتصال سحابي فعلي ناجح (HTTP ${res.status})` : `رفض الخادم الاستجابة (HTTP ${res.status})`,
    };
    updateCloudUI();
    renderFirebaseStatusPanels();

    const logEl = document.getElementById('cloudLog');
    if (logEl) {
      logEl.textContent = res.ok
        ? `✅ Firebase جاهز ومتصل عملياً (${nowStr}) — HTTP ${res.status}`
        : `❌ فشل فحص Firebase (HTTP ${res.status}) — تأكد من رابط القاعدة وقواعد الأمان`;
    }
    if (showMsg) {
      showToast(
        res.ok
          ? '✅ تم فحص Firebase عملياً: متصل وجاهز للمزامنة'
          : `❌ تعذر الاتصال بـ Firebase (HTTP ${res.status}) — الحفظ المحلي مستمر`,
        4000
      );
    }
  } catch (err) {
    clearTimeout(timer);
    const reason = err?.name === 'AbortError' ? 'انتهت مهلة الاتصال بالخادم (Timeout)' : err?.message || 'فشل الاتصال الشبكي';
    state.firebaseStatus = {
      checked: true,
      configured: true,
      enabled: true,
      validUrl: true,
      sdkPresent: info.sdkPresent,
      reachable: false,
      ready: false,
      httpStatus: null,
      checkedAt: nowStr,
      reason,
    };
    updateCloudUI();
    renderFirebaseStatusPanels();
    const logEl = document.getElementById('cloudLog');
    if (logEl) logEl.textContent = `❌ تعذر الوصول إلى Firebase: ${reason}`;
    if (showMsg) showToast(`❌ تعذر الوصول إلى Firebase (${reason}) — الحفظ المحلي يعمل`, 4200);
  }
  return inspectFirebaseReadiness();
}

export function dedupByKey(list, getKey) {
  const seen = new Set();
  const out = [];
  (Array.isArray(list) ? list : []).forEach((item) => {
    const k = getKey(item);
    if (!k) {
      out.push(item);
      return;
    }
    if (!seen.has(k)) {
      seen.add(k);
      out.push(item);
    }
  });
  return out;
}

/**
 * @param {boolean} [triggerSync]
 * @param {string[] | null} [touchedCollections]
 * @param {{ force?: boolean }} [options]
 */
export function saveAll(triggerSync = true, touchedCollections = null, options = {}) {
  const force = Boolean(options?.force);
  const autoSaveEl = typeof document !== 'undefined' ? document.getElementById('autoSaveCheck') : null;
  if (!force && autoSaveEl && !autoSaveEl.checked) {
    return { ok: false, skipped: true, storageOk: true, changedCount: 0 };
  }

  state.cases = dedupByKey(state.cases, (x) => x?.code);
  state.staff = dedupByKey(state.staff, (x) => x?.id);
  state.schedules = dedupByKey(state.schedules, (x) => x?.id);
  state.caseSchedules = dedupByKey(state.caseSchedules, (x) => x?.id);
  state.events = dedupByKey(state.events, (x) => x?.id);

  // حفظ تفاضلي ذكي: لا يتم إعادة كتابة أو مزامنة إلا المجموعات التي تغير محتواها فعلياً
  const collectionStorageMap = [
    ['cases', 'casefile_cases', state.cases],
    ['events', 'casefile_events', state.events],
    ['attendance', 'casefile_attendance', state.attendance],
    ['gifts', 'casefile_gifts', state.gifts],
    ['schedules', 'casefile_schedules', state.schedules],
    ['caseSchedules', 'casefile_case_schedules', state.caseSchedules],
    ['staff', 'casefile_staff', state.staff],
    ['generatedBuilds', 'casefile_generated_builds', state.generatedBuilds],
    ['directives', 'casefile_directives', state.directives],
    ['reportArchive', 'casefile_report_archive', state.reportArchive],
    ['caseArchive', 'casefile_case_archive', state.caseArchive],
    ['staffArchive', 'casefile_staff_archive', state.staffArchive],
    ['exportHistory', 'casefile_export_history', state.exportHistory],
    ['customBranches', 'casefile_custom_branches', state.customBranches],
    ['customSpecialties', 'casefile_custom_specialties', state.customSpecialties],
    ['workHoursConfig', 'casefile_work_hours', state.workHoursConfig],
    ['editionConfig', 'casefile_edition_cfg', state.editionConfig],
    ['branchAccounts', 'casefile_branch_accounts', state.branchAccounts],
    ['themeConfig', 'casefile_theme_cfg', state.themeConfig],
    ['appSettings', 'casefile_app_settings', state.appSettings],
    ['tombstones', 'casefile_tombstones', state.tombstones],
  ];

  const touchedSet = Array.isArray(touchedCollections) && touchedCollections.length ? new Set(touchedCollections) : null;
  let storageOk = true;
  const changedNames = [];
  const nowMs = Date.now();

  collectionStorageMap.forEach(([colName, lsKey, val]) => {
    if (touchedSet && !touchedSet.has(colName) && getCachedHash(colName)) return;
    try {
      const serialized = JSON.stringify(val);
      const nextHash = fastContentHash(serialized);
      const prevHash = getCachedHash(colName);
      if (nextHash !== prevHash || force) {
        setCachedHash(colName, nextHash);
        if (nextHash !== prevHash) changedNames.push(colName);
        if (!safeSetStorage(lsKey, serialized)) storageOk = false;
        // كتابة غير متزامنة في IndexedDB دون حجب واجهة المستخدم
        idbPutCollection(colName, val, nowMs, nextHash);
        if (triggerSync && nextHash !== prevHash) {
          markCollectionDirty(colName);
        }
      }
    } catch (err) {
      storageOk = false;
      recordSystemError('التخزين المحلي', err?.message || `تعذر حفظ مجموعة ${colName}`);
    }
  });

  if (!storageOk) {
    showToast('⚠️ مساحة LocalStorage ممتلئة — البيانات مستمرة بأمان في IndexedDB، يوصى بتصدير JSON');
  }

  const lastSavedEl = typeof document !== 'undefined' ? document.getElementById('lastSaved') : null;
  const savedTimeFormatted = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  if (lastSavedEl) {
    lastSavedEl.textContent = `${savedTimeFormatted} — ${getSaveLocationText()}`;
  }
  const statusSaveTimeEl = typeof document !== 'undefined' ? document.getElementById('statusBarAutoSaveTime') : null;
  if (statusSaveTimeEl) {
    statusSaveTimeEl.textContent = `✓ تم الحفظ تلقائياً - الساعة ${savedTimeFormatted}`;
  }

  if (cloudEngineBridge?.renderSparkQuotaPanels) {
    cloudEngineBridge.renderSparkQuotaPanels();
  }

  if (triggerSync) {
    state.pendingSync += 1;
    safeSetStorage('casefile_pending_sync', String(state.pendingSync));
    changedNames.forEach((colName) => {
      enqueueOfflineSyncMutation({
        collection: colName,
        action: 'sync',
        recordKey: colName,
        timestampMs: nowMs,
      });
    });
    updateCloudUI();

    if (!isMergingRemoteCases && (changedNames.includes('cases') || (touchedSet?.has('cases') && force))) {
      scheduleDirectCasesFirestoreSync(150);
    }

    const info = inspectFirebaseReadiness();
    if (info.enabled && info.configured && navigator.onLine && !state.quotaFallbackActive) {
      clearTimeout(window._autoSyncTimer);
      window._autoSyncTimer = setTimeout(() => syncNowCloud(false), 1200);
    }
  }

  return {
    ok: true,
    skipped: false,
    storageOk,
    changedCount: changedNames.length,
    changedNames,
  };
}

export async function hydrateDualStorageBoot() {
  try {
    const [storedCollections, queuedMutations] = await Promise.all([
      idbGetAllCollections(),
      getAllQueuedSyncMutations(),
    ]);

    let updatedFromIdb = false;
    const arrayMap = new Map((Array.isArray(storedCollections) ? storedCollections : []).map((x) => [x.key, x]));

    const keysToHydrate = [
      'cases',
      'events',
      'attendance',
      'gifts',
      'schedules',
      'caseSchedules',
      'staff',
      'directives',
      'reportArchive',
      'caseArchive',
      'staffArchive',
      'exportHistory',
      'customBranches',
      'customSpecialties',
      'branchAccounts',
    ];

    keysToHydrate.forEach((key) => {
      const idbRec = arrayMap.get(key);
      if (!idbRec || !Array.isArray(idbRec.data)) return;
      const localArr = Array.isArray(state[key]) ? state[key] : [];
      if (localArr.length === 0 && idbRec.data.length > 0) {
        state[key] = idbRec.data;
        updatedFromIdb = true;
      } else if (idbRec.hash) {
        setCachedHash(key, fastContentHash(JSON.stringify(localArr)));
      }
    });

    const idbTombstones = arrayMap.get('tombstones');
    if (idbTombstones?.data && typeof idbTombstones.data === 'object') {
      state.tombstones = { ...idbTombstones.data, ...(state.tombstones || {}) };
    }

    if (Array.isArray(queuedMutations) && queuedMutations.length > state.pendingSync) {
      state.pendingSync = queuedMutations.length;
      safeSetStorage('casefile_pending_sync', String(state.pendingSync));
    }

    updateCloudUI();
    if (updatedFromIdb) {
      refreshAllViews();
    }
  } catch (err) {
    recordSystemError('استرجاع IndexedDB', err?.message || 'تعذر قراءة الكاش المحلي عند البدء');
  }
}

export function openCloudModal() {
  syncCloudInputsToUI();
  renderFirebaseStatusPanels();
  openModal('modalCloud');
}

function applyCloudConfigObject({ enabled, url, node, apiKey }) {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  const cleanNode = String(node || 'qaderoon_beheira_2026').trim().replace(/^\/+|\/+$/g, '') || 'qaderoon_beheira_2026';
  const cleanKey = String(apiKey || '').trim();
  const isEnabled = Boolean(enabled);

  if (isEnabled && cleanUrl && !isValidFirebaseDbUrl(cleanUrl)) {
    showToast('⚠️ رابط قاعدة بيانات Firebase غير صالح (يجب أن يكون HTTPS وينتهي بـ .firebaseio.com أو .firebasedatabase.app)', 4200);
  }

  state.cloudConfig = {
    enabled: isEnabled,
    dbUrl: cleanUrl,
    nodePath: cleanNode,
    apiKey: cleanKey,
    autoConnect: true,
  };
  state.firebaseStatus = {
    checked: false,
    configured: isValidFirebaseDbUrl(cleanUrl),
    enabled: isEnabled,
    validUrl: isValidFirebaseDbUrl(cleanUrl),
    sdkPresent: typeof window !== 'undefined' && Boolean(window.firebase || window.__FIREBASE_CONFIG__),
    reachable: false,
    ready: false,
    httpStatus: null,
    checkedAt: '',
    reason: '',
  };

  localStorage.setItem('casefile_cloud_cfg', JSON.stringify(state.cloudConfig));
  syncCloudInputsToUI();
  updateCloudUI();
  renderFirebaseStatusPanels();

  const logEl = document.getElementById('cloudLog');
  if (logEl) {
    logEl.textContent =
      isEnabled && isValidFirebaseDbUrl(cleanUrl)
        ? '✅ تم الحفظ بنجاح لإعدادات Firebase في ذاكرة الجهاز المحلية (LocalStorage) — جاري الفحص...'
        : '✅ تم الحفظ بنجاح في ذاكرة الجهاز المحلية (LocalStorage) — Firebase غير مفعل حالياً والحفظ المحلي يعمل تلقائياً.';
  }
  notifySaved('إعدادات السحابة Firebase', 'ذاكرة الجهاز المحلية (LocalStorage)');

  if (isEnabled && isValidFirebaseDbUrl(cleanUrl) && navigator.onLine) {
    checkFirebaseReadiness(false).then((res) => {
      if (res?.reachable) syncNowCloud(false);
    });
  }
}

export function saveCloudConfig() {
  applyCloudConfigObject({
    enabled: !!document.getElementById('cloudEnabled')?.checked,
    url: document.getElementById('fbDbUrl')?.value || '',
    node: document.getElementById('fbNodePath')?.value || 'qaderoon_beheira_2026',
    apiKey: document.getElementById('fbApiKey')?.value || '',
  });
}

export function saveCloudConfigFromPanel() {
  applyCloudConfigObject({
    enabled: !!document.getElementById('sysCloudEnabled')?.checked,
    url: document.getElementById('sysFbDbUrl')?.value || '',
    node: document.getElementById('sysFbNodePath')?.value || 'qaderoon_beheira_2026',
    apiKey: document.getElementById('sysFbApiKey')?.value || '',
  });
}

export async function syncNowCloud(showMsg = true) {
  if (cloudEngineBridge?.runIncrementalCloudSync) {
    return cloudEngineBridge.runIncrementalCloudSync(showMsg);
  }
  return enqueueOperation('مزامنة سحابية', async () => {
    updateCloudUI('syncing');
    if (!navigator.onLine) {
      updateCloudUI();
      if (showMsg) showToast('📴 أوفلاين — البيانات محفوظة في LocalStorage + IndexedDB');
      return { ok: false };
    }
    if (!state.cloudConfig.enabled || !state.cloudConfig.dbUrl) {
      state.pendingSync = 0;
      safeSetStorage('casefile_pending_sync', '0');
      updateCloudUI();
      if (showMsg) notifySaved('كافة السجلات', 'LocalStorage + IndexedDB');
      return { ok: true };
    }

    try {
      const baseUrl = state.cloudConfig.dbUrl.replace(/\/+$/, '');
      const path = state.cloudConfig.nodePath || 'qaderoon_beheira_2026';
      const authPart = state.cloudConfig.apiKey ? `?auth=${encodeURIComponent(state.cloudConfig.apiKey)}` : '';
      const payload = {
        updatedAt: new Date().toISOString(),
        developer: COPYRIGHT_TEXT,
        edition: state.editionConfig,
        cases: state.cases,
        events: state.events,
        attendance: state.attendance,
        gifts: state.gifts,
        schedules: state.schedules,
        caseSchedules: state.caseSchedules,
        staff: state.staff,
        directives: state.directives,
        customBranches: state.customBranches,
        customSpecialties: state.customSpecialties,
        workHoursConfig: state.workHoursConfig,
        themeConfig: state.themeConfig,
        reportArchive: state.reportArchive,
      };
      const res = await fetch(`${baseUrl}/${path}.json${authPart}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      state.pendingSync = 0;
      state.lastSyncAt = new Date().toLocaleTimeString('ar-EG');
      safeSetStorage('casefile_pending_sync', '0');
      updateCloudUI('completed');
      const logEl = document.getElementById('cloudLog');
      if (logEl) {
        logEl.textContent = `✅ تم الحفظ بنجاح والمزامنة إلى السحابة (Firebase) في: ${state.lastSyncAt}`;
      }
      if (showMsg) notifySaved('المزامنة السحابية', 'Firebase + LocalStorage + IndexedDB');
      return { ok: true };
    } catch (err) {
      recordSystemError('المزامنة السحابية', err?.message || 'تعذر الاتصال بالسحابة');
      updateCloudUI();
      const logEl = document.getElementById('cloudLog');
      if (logEl) logEl.textContent = `⚠️ تعذر الاتصال بالسحابة حالياً (البيانات محفوظة محلياً): ${err.message}`;
      if (showMsg) showToast('⚠️ تعذر المزامنة السحابية - البيانات محفوظة في الجهاز');
      return { ok: false, error: err?.message };
    }
  });
}

export async function pullFromCloud(showMsg = true) {
  if (cloudEngineBridge?.runIncrementalCloudPull) {
    return cloudEngineBridge.runIncrementalCloudPull({ showMsg });
  }
  if (!navigator.onLine || !state.cloudConfig.dbUrl) {
    if (showMsg) showToast('⚠️ تأكد من الاتصال بالإنترنت وإدخال رابط قاعدة بيانات Firebase');
    return false;
  }
  updateCloudUI('syncing');
  try {
    const baseUrl = state.cloudConfig.dbUrl.replace(/\/+$/, '');
    const path = state.cloudConfig.nodePath || 'qaderoon_beheira_2026';
    const authPart = state.cloudConfig.apiKey ? `?auth=${encodeURIComponent(state.cloudConfig.apiKey)}` : '';
    const res = await fetch(`${baseUrl}/${path}.json${authPart}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && typeof data === 'object') {
      if (Array.isArray(data.cases)) state.cases = migrateCaseBranches(data.cases);
      if (Array.isArray(data.events)) state.events = migrateCaseBranches(data.events);
      if (Array.isArray(data.attendance)) state.attendance = data.attendance;
      if (Array.isArray(data.gifts)) state.gifts = data.gifts;
      if (Array.isArray(data.schedules)) state.schedules = migrateCaseBranches(data.schedules);
      if (Array.isArray(data.caseSchedules)) state.caseSchedules = migrateCaseBranches(data.caseSchedules);
      if (Array.isArray(data.staff)) state.staff = migrateCaseBranches(data.staff);
      if (Array.isArray(data.directives)) state.directives = data.directives;
      if (Array.isArray(data.customBranches)) state.customBranches = data.customBranches;
      if (Array.isArray(data.customSpecialties)) state.customSpecialties = data.customSpecialties;
      if (data.workHoursConfig && typeof data.workHoursConfig === 'object') {
        state.workHoursConfig = migrateWorkHoursConfig(data.workHoursConfig);
      }
      if (Array.isArray(data.reportArchive)) state.reportArchive = data.reportArchive;
      state.pendingSync = 0;
      state.lastSyncAt = new Date().toLocaleTimeString('ar-EG');
      safeSetStorage('casefile_pending_sync', '0');
      saveAll(false);
      refreshAllViews();
      const logEl = document.getElementById('cloudLog');
      if (logEl) logEl.textContent = '⬇️ تم سحب وتحديث البيانات من السحابة وحفظها بنجاح في LocalStorage + IndexedDB.';
      if (showMsg) notifySaved('البيانات المسحوبة من السحابة', 'LocalStorage + IndexedDB');
      return true;
    } else {
      if (showMsg) showToast('ℹ️ السحابة فارغة حالياً');
      return false;
    }
  } catch (err) {
    recordSystemError('سحب السحابة', err?.message || 'فشل السحب');
    const logEl = document.getElementById('cloudLog');
    if (logEl) logEl.textContent = `❌ فشل السحب من السحابة: ${err.message}`;
    if (showMsg) showToast('❌ فشل السحب من السحابة');
    return false;
  } finally {
    updateCloudUI();
  }
}

export function autoConnectCloudOnBoot() {
  if (state.editionConfig.cloudUrl && isValidFirebaseDbUrl(state.editionConfig.cloudUrl)) {
    state.cloudConfig.dbUrl = state.editionConfig.cloudUrl.replace(/\/+$/, '');
    state.cloudConfig.enabled = true;
    if (state.editionConfig.cloudNode) {
      state.cloudConfig.nodePath = state.editionConfig.cloudNode;
    }
    localStorage.setItem('casefile_cloud_cfg', JSON.stringify(state.cloudConfig));
  }
  syncCloudInputsToUI();
  updateCloudUI();
  renderFirebaseStatusPanels();

  if (state.cloudConfig.enabled && isValidFirebaseDbUrl(state.cloudConfig.dbUrl) && navigator.onLine) {
    checkFirebaseReadiness(false).then((res) => {
      if (res?.reachable && state.pendingSync > 0) {
        syncNowCloud(false);
      }
    });
  }
}

export function resetPendingSync() {
  state.pendingSync = 0;
  localStorage.setItem('casefile_pending_sync', '0');
  updateCloudUI();
  showToast('🧹 تم تصفير عداد المزامنة المعلق');
}

export function clearAllData() {
  if (!confirm('هل أنت متأكد من مسح كل البيانات المحلية؟')) return;
  state.cases = [];
  state.events = [];
  state.attendance = [];
  state.gifts = [];
  state.schedules = [];
  state.caseSchedules = [];
  state.staff = [];
  state.directives = [];
  state.reportArchive = [];
  state.caseArchive = [];
  state.staffArchive = [];
  state.exportHistory = [];
  state.pendingSync = 0;
  localStorage.setItem('casefile_pending_sync', '0');
  localStorage.setItem('casefile_official_staff_seeded', 'cleared');
  saveAll(false);
  refreshAllViews();
  showToast('🗑️ تم مسح كل البيانات المحلية');
}

export async function signInFirestoreGoogleUI() {
  if (!firestoreBridge?.signInFirestoreWithGoogle) {
    showToast('⚠️ حزمة المصادقة قيد التهيئة');
    return;
  }
  const res = await firestoreBridge.signInFirestoreWithGoogle();
  if (res?.ok) {
    showToast(`✅ تم تسجيل الدخول: ${res.user?.email || 'Google'}`);
    await syncFirestoreNow(false);
    renderFirebaseStatusPanels();
    updateCloudUI();
  } else {
    showToast(`⚠️ ${res?.messageAr || 'تعذر تسجيل الدخول بجوجل'}`);
  }
}

export async function signOutFirestoreUI() {
  if (!firestoreBridge?.signOutFirestore) return;
  await firestoreBridge.signOutFirestore();
  renderFirebaseStatusPanels();
  updateCloudUI();
  showToast('🚪 تم تسجيل الخروج من حساب Google');
}

export async function syncFirestoreNow(showMsg = true) {
  const casesRes = await syncCasesDirectToFirestore(state.cases, { forceAll: true });
  const branchRes = firestoreBridge?.syncAllBranchesToFirestore
    ? await firestoreBridge.syncAllBranchesToFirestore(state.branchAccounts, state.editionConfig?.holderName || 'أسامة الصماد')
    : { ok: false };
  let appOk = true;
  if (firestoreBridge?.syncAppCollectionToFirestore) {
    const colKeys = ['cases', 'staff', 'schedules', 'caseSchedules', 'events', 'directives', 'reportArchive', 'customBranches', 'generatedBuilds'];
    for (const k of colKeys) {
      const r = await firestoreBridge.syncAppCollectionToFirestore(k, state[k]);
      if (!r?.ok && r?.reason !== 'payload_too_large') appOk = false;
    }
  }
  renderFirebaseStatusPanels();
  const anyOk = Boolean(casesRes?.ok || (branchRes?.ok && appOk));
  if (showMsg) {
    if (anyOk) {
      notifySaved('مزامنة Firestore ومجموعة الحالات (cases)', 'Firestore + LocalStorage + IndexedDB');
    } else if (branchRes?.reason === 'auth_required') {
      showToast('🔐 فعّل المصادقة التلقائية (Anonymous / Email) أو سجل بجوجل لمزامنة Firestore — الحفظ المحلي يعمل بالكامل', 4200);
    } else {
      showToast('⚠️ تعذر إتمام المزامنة السحابية لـ Firestore — البيانات محفوظة محلياً', 4200);
    }
  }
  return { ok: anyOk, casesOk: Boolean(casesRes?.ok), branchesOk: Boolean(branchRes?.ok) };
}

export async function pullFirestoreNow(showMsg = true) {
  const casesPullRes = await loadCasesDirectFromFirestore({ merge: true });
  const brRes = firestoreBridge?.loadBranchesFromFirestore
    ? await firestoreBridge.loadBranchesFromFirestore()
    : { ok: false };
  let updated = Boolean(casesPullRes?.changed);
  if (brRes?.ok && Array.isArray(brRes.branches)) {
    if (mergeRemoteBranchAccounts(brRes.branches)) updated = true;
  }
  if (firestoreBridge?.loadAppCollectionsFromFirestore) {
    const colRes = await firestoreBridge.loadAppCollectionsFromFirestore();
    if (colRes?.ok && colRes.collections) {
      const cols = colRes.collections;
      ['staff', 'schedules', 'caseSchedules', 'events', 'directives', 'reportArchive', 'customBranches', 'generatedBuilds'].forEach((k) => {
        if (Array.isArray(cols[k]?.data) && cols[k].data.length > 0 && (state[k]?.length === 0 || cols[k].revisionMs > 0)) {
          if (state[k].length === 0) {
            state[k] = cols[k].data;
            updated = true;
          }
        }
      });
    }
  }
  if (updated) {
    saveAll(false);
    refreshAllViews();
  }
  renderFirebaseStatusPanels();
  const anyOk = Boolean(casesPullRes?.ok || brRes?.ok);
  if (showMsg) {
    if (anyOk) showToast('⬇️ تم جلب وتحديث الحالات (cases) وبيانات النظام من Firestore');
    else if (brRes?.reason === 'auth_required') showToast('🔐 فعّل المصادقة التلقائية أو سجل بجوجل لسحب البيانات من Firestore');
    else showToast(`⚠️ ${casesPullRes?.error || brRes?.messageAr || 'تعذر السحب من Firestore'}`);
  }
  return anyOk;
}

export function registerStorageGlobals() {
  Object.assign(window, {
    openModal,
    closeModal,
    closeTopMostModal,
    openNestedFullscreenModal,
    switchFullscreenModalTab,
    triggerNestedModalEdit,
    triggerNestedModalSave,
    triggerNestedModalCall,
    triggerNestedModalWa,
    printNestedModal,
    copyNestedModal,
    openCloudModal,
    saveCloudConfig,
    saveCloudConfigFromPanel,
    checkFirebaseReadiness,
    renderFirebaseStatusPanels,
    syncNowCloud,
    pullFromCloud,
    resetPendingSync,
    clearAllData,
    showToast,
    triggerModalEdit,
    triggerModalSave,
    triggerModalCall,
    openDirectWhatsApp,
    signInFirestoreGoogleUI,
    signOutFirestoreUI,
    syncFirestoreNow,
    pullFirestoreNow,
    syncCasesDirectToFirestore,
    loadCasesDirectFromFirestore,
    getBranchDisplayName,
    firebaseAuthHelpers: {
      ensureAutoAuth: () => firestoreBridge?.ensureAutoAuth?.(),
      signInWithEmail: (email, pass) => firestoreBridge?.signInWithEmail?.(email, pass),
      registerWithEmail: (email, pass) => firestoreBridge?.registerWithEmail?.(email, pass),
      signInAnonymousSession: () => firestoreBridge?.signInAnonymousSession?.(),
      loadCasesFromCloud: () => loadCasesDirectFromFirestore({ merge: true }),
      syncCasesToCloud: (forceAll = true) => syncCasesDirectToFirestore(state.cases, { forceAll }),
      verifyConnection: () => firestoreBridge?.verifyCloudCasesConnection?.(),
    },
  });
}
