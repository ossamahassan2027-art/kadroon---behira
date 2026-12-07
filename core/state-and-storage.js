import {
  COPYRIGHT_TEXT,
  DEFAULT_APP_SETTINGS,
  DEFAULT_CLOUD_CONFIG,
  DEFAULT_THEME_CONFIG,
  OFFICIAL_DECISION_REF,
  OFFICIAL_SPECIALTIES,
  OFFICIAL_STAFF_ROSTER,
  createDefaultWorkHoursConfig,
  getStoredCustomBranches,
  getTodayISO,
  normalizeBranchName,
  parseEditionFromUrlOrStorage,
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

export function registerCloudEngineBridge(bridge) {
  cloudEngineBridge = bridge && typeof bridge === 'object' ? bridge : null;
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
  const sdkPresent = typeof window !== 'undefined' && Boolean(window.firebase || window.__FIREBASE_CONFIG__);
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const probe = state.firebaseStatus || {};

  let statusCode = 'unconfigured';
  let badgeClass = 'badge-orange';
  let badgeText = 'غير مفعل / غير مهيأ';
  let headline = '⚠️ Firebase غير مفعل / غير مهيأ حالياً';
  let explanation =
    'لا توجد إعدادات أو مفاتيح اتصال صالحة لـ Firebase حالياً. يعمل التطبيق بكفاءة كاملة عبر الحفظ التلقائي الفوري في ذاكرة الجهاز المحلية (LocalStorage) مع إمكانية التصدير والاستيراد للنسخ الاحتياطية.';

  if (rawUrl && !validUrl) {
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
    configured,
    enabled,
    validUrl,
    sdkPresent,
    online,
    rawUrl,
    nodePath,
    hasApiKey: Boolean(apiKey),
    reachable: Boolean(probe.reachable),
    checked: Boolean(probe.checked),
    checkedAt: probe.checkedAt || '',
    httpStatus: probe.httpStatus || null,
    reason: probe.reason || '',
    ready: Boolean(configured && enabled && (!probe.checked || probe.reachable)),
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

export function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('open');
}

export function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('open');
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

export function configureModalActions({
  title,
  html,
  printHtml = '',
  showWa = false,
  waPhone = '',
  waText = '',
  callPhone = '',
  onEdit = null,
}) {
  state.currentModalPrintHtml =
    printHtml ||
    `<h2 style="text-align:center">${esc(title || 'تفاصيل')}</h2><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`;
  state.currentModalActions = {
    onEdit: typeof onEdit === 'function' ? onEdit : null,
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
  }
  const callBtn = document.getElementById('modalCallBtn');
  if (callBtn) {
    callBtn.style.display = state.currentModalActions.callPhone ? '' : 'none';
  }

  openModal('modalCase');
}

export function triggerModalEdit() {
  const fn = state.currentModalActions?.onEdit;
  closeModal('modalCase');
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
  if (!dot || !txt || !pend) return;

  if (state.quotaFallbackActive) {
    pend.textContent = state.pendingSync > 0 ? `(${state.pendingSync} محلي)` : '(وضع محلي)';
    dot.className = 'dot local';
    txt.textContent = 'وضع محلي — الحد المجاني';
    return;
  }

  pend.textContent = info.enabled && info.configured ? `(${state.pendingSync} معلق)` : '(حفظ محلي)';

  if (mode === 'syncing') {
    state.lastSyncState = 'syncing';
    dot.className = 'dot syncing';
    txt.textContent = 'جاري المزامنة...';
    return;
  }

  if (mode === 'completed' || mode === 'synced') {
    state.lastSyncState = 'completed';
    dot.className = 'dot online';
    txt.textContent = 'مكتمل ✓';
    return;
  }

  if (!info.online) {
    state.lastSyncState = 'offline';
    dot.className = 'dot offline';
    txt.textContent = 'أوفلاين (حفظ محلي)';
  } else if (info.enabled && info.configured) {
    if (info.checked && !info.reachable) {
      state.lastSyncState = 'offline';
      dot.className = 'dot offline';
      txt.textContent = 'أوفلاين — تعذر السحابة';
    } else if (state.pendingSync === 0 && (state.lastSyncAt || (info.checked && info.reachable))) {
      state.lastSyncState = 'completed';
      dot.className = 'dot online';
      txt.textContent = state.lastSyncAt ? 'مكتمل ✓' : 'متصل (Firebase)';
    } else if (info.checked && info.reachable) {
      state.lastSyncState = 'online';
      dot.className = 'dot online';
      txt.textContent = 'متصل (Firebase)';
    } else {
      state.lastSyncState = 'online';
      dot.className = 'dot online';
      txt.textContent = 'متصل (محلي + سحابي)';
    }
  } else {
    state.lastSyncState = 'local';
    dot.className = 'dot local';
    txt.textContent = 'محلي + IndexedDB';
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
  const summaryHtml = `
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:6px">
      <strong>${esc(info.headline)}</strong>
      <span class="badge ${esc(info.badgeClass)}">${esc(info.badgeText)}</span>
    </div>
    <div style="font-size:12.5px;line-height:1.65;margin-bottom:6px">${esc(info.explanation)}</div>
    <div style="font-size:12px;color:var(--muted)">
      <b>حالة التهيئة:</b> ${info.configured ? '✅ رابط صحيح مضبوط' : '❌ غير مهيأ (لا توجد بيانات اتصال)'} |
      <b>التفعيل:</b> ${info.enabled ? 'مفعل' : 'معطل'} |
      <b>مفتاح API:</b> ${info.hasApiKey ? 'موجود' : 'غير مدخل'} |
      <b>حزمة Firebase SDK:</b> ${info.sdkPresent ? 'محملة' : 'غير مثبتة (يعتمد على REST API عند الضبط)'}
      ${info.checkedAt ? `<br><b>آخر فحص عملي:</b> ${esc(info.checkedAt)} — ${esc(info.reason || (info.reachable ? 'ناجح' : 'غير متصل'))}` : ''}
    </div>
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
        <b>الرابط المسجل:</b> ${esc(info.rawUrl || 'غير مضبوط')} |
        <b>المسار:</b> ${esc(info.nodePath || '—')} |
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
  if (lastSavedEl) {
    lastSavedEl.textContent = `${new Date().toLocaleTimeString('ar-EG')} — ${getSaveLocationText()}`;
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

export function registerStorageGlobals() {
  Object.assign(window, {
    openModal,
    closeModal,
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
    triggerModalCall,
    openDirectWhatsApp,
  });
}
