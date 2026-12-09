import { COPYRIGHT_TEXT, normalizeBranchName } from '../config/branches-and-cloud.js';
import {
  clearAllDirtyCollections,
  clearCompletedOrAllSyncQueue,
  enqueueOfflineSyncMutation,
  enqueueOperation,
  getAllQueuedSyncMutations,
  getDirtyCollections,
  getOperationQueueStatus,
  loadDailyQuotaRecord,
  loadSystemErrorLog,
  markCollectionDirty,
  pruneSystemErrors,
  recordSystemError,
  saveDailyQuotaRecord,
  subscribeErrorLog,
  subscribeOperationQueue,
} from './idb-cache-and-queue.js';
import {
  esc,
  inspectFirebaseReadiness,
  notifySaved,
  openModal,
  refreshAllViews,
  saveAll,
  showToast,
  state,
  updateCloudUI,
} from './state-and-storage.js';

// ===== حدود الخطة المجانية لـ Firebase (Spark Plan) =====
export const SPARK_PLAN_LIMITS = {
  dailyReads: 50000,
  dailyWrites: 20000,
  dailyDeletes: 20000,
  storageBytes: 1024 * 1024 * 1024, // 1 GB RTDB Spark free tier
  dailyBandwidthBytes: 340 * 1024 * 1024, // ~10 GB / 30 days
};

export const SYNC_POLL_INTERVAL_MS = 10000; // 10 ثوانٍ كحد أقصى — ممنوع setInterval كل ثانية

// البيانات الأساسية المحمية من أي حذف في صيانة السحابة
export const PROTECTED_CORE_COLLECTIONS = [
  'cases',
  'staff',
  'activeSchedules',
  'caseSchedules',
  'customBranches',
  'customSpecialties',
  'workHoursConfig',
  'appSettings',
  'cloudConfig',
];

let realtimePollTimerId = null;
let lastPulledRevisionMs = 0;

function estimateCurrentDatasetBytes() {
  try {
    return (
      JSON.stringify(state.cases || []).length +
      JSON.stringify(state.events || []).length +
      JSON.stringify(state.attendance || []).length +
      JSON.stringify(state.gifts || []).length +
      JSON.stringify(state.schedules || []).length +
      JSON.stringify(state.caseSchedules || []).length +
      JSON.stringify(state.staff || []).length +
      JSON.stringify(state.directives || []).length +
      JSON.stringify(state.reportArchive || []).length +
      JSON.stringify(state.caseArchive || []).length +
      JSON.stringify(state.staffArchive || []).length +
      JSON.stringify(state.exportHistory || []).length +
      JSON.stringify(state.generatedBuilds || []).length
    );
  } catch {
    return 0;
  }
}

export function trackSparkUsage({ reads = 0, writes = 0, deletes = 0, bytes = 0 } = {}) {
  const rec = loadDailyQuotaRecord();
  rec.reads = Math.max(0, (rec.reads || 0) + reads);
  rec.writes = Math.max(0, (rec.writes || 0) + writes);
  rec.deletes = Math.max(0, (rec.deletes || 0) + deletes);
  rec.bytesTransferred = Math.max(0, (rec.bytesTransferred || 0) + bytes);
  rec.estimatedStorageBytes = estimateCurrentDatasetBytes();

  const summary = computeQuotaMetricsFromRecord(rec);

  if (summary.maxPct >= 100 && !rec.quotaExceededFallback) {
    rec.quotaExceededFallback = true;
    state.quotaFallbackActive = true;
    recordSystemError(
      'مراقبة الحصة المجانية (Spark Plan)',
      'تم الوصول للحد الأقصى للحصة المجانية (100%) — تم التحويل التلقائي للتخزين المحلي والـ Cache',
      `القراءات: ${rec.reads} | الكتابات: ${rec.writes}`
    );
    showToast('🛡️ تم الوصول لحد الخطة المجانية — تم التحويل التلقائي للحفظ المحلي والـ Cache لحماية البيانات', 5200);
  } else if (summary.maxPct >= 80 && !rec.warning80Triggered) {
    rec.warning80Triggered = true;
    showToast(`⚠️ تحذير استهلاك Firebase: وصلت إلى ${summary.maxPct}% من حد الخطة المجانية — افتح "صيانة السحابة"`, 5000);
  }

  saveDailyQuotaRecord(rec);
  renderSparkQuotaPanels();
  updateCloudUI();
  return summary;
}

function computeQuotaMetricsFromRecord(rec) {
  const storageBytes = rec.estimatedStorageBytes || estimateCurrentDatasetBytes();
  const readsPct = Math.min(100, Math.round(((rec.reads || 0) / SPARK_PLAN_LIMITS.dailyReads) * 1000) / 10);
  const writesPct = Math.min(100, Math.round(((rec.writes || 0) / SPARK_PLAN_LIMITS.dailyWrites) * 1000) / 10);
  const deletesPct = Math.min(100, Math.round(((rec.deletes || 0) / SPARK_PLAN_LIMITS.dailyDeletes) * 1000) / 10);
  const storagePct = Math.min(100, Math.round((storageBytes / SPARK_PLAN_LIMITS.storageBytes) * 1000) / 10);
  const bandwidthPct = Math.min(100, Math.round(((rec.bytesTransferred || 0) / SPARK_PLAN_LIMITS.dailyBandwidthBytes) * 1000) / 10);
  const maxPct = Math.max(readsPct, writesPct, deletesPct, storagePct, bandwidthPct);

  return {
    dayKey: rec.dayKey,
    reads: rec.reads || 0,
    writes: rec.writes || 0,
    deletes: rec.deletes || 0,
    bytesTransferred: rec.bytesTransferred || 0,
    storageBytes,
    readsPct,
    writesPct,
    deletesPct,
    storagePct,
    bandwidthPct,
    maxPct: Math.min(100, Math.round(maxPct * 10) / 10),
    warning80: maxPct >= 80,
    fallbackActive: Boolean(rec.quotaExceededFallback || state.quotaFallbackActive || maxPct >= 100),
  };
}

export function getSparkQuotaSummary() {
  const rec = loadDailyQuotaRecord();
  if (!rec.estimatedStorageBytes) {
    rec.estimatedStorageBytes = estimateCurrentDatasetBytes();
  }
  return computeQuotaMetricsFromRecord(rec);
}

export function resetQuotaFallbackMode() {
  const rec = loadDailyQuotaRecord();
  rec.quotaExceededFallback = false;
  state.quotaFallbackActive = false;
  saveDailyQuotaRecord(rec);
  renderSparkQuotaPanels();
  updateCloudUI();
  showToast('🔄 تم إعادة تفعيل المزامنة السحابية ومراقبة الحصة');
}

export function renderSparkQuotaPanels() {
  const q = getSparkQuotaSummary();
  const storageKb = Math.round((q.storageBytes / 1024) * 10) / 10;
  const bwKb = Math.round((q.bytesTransferred / 1024) * 10) / 10;
  const barColor = q.fallbackActive ? '#dc2626' : q.warning80 ? '#f59e0b' : '#16a34a';
  const statusLabel = q.fallbackActive
    ? '🛑 الحد الأقصى — وضع التخزين المحلي والـ Cache مفعل تلقائياً'
    : q.warning80
      ? '⚠️ اقتراب من الحد الأقصى (80%+) — يوصى بصيانة السحابة'
      : '🟢 الاستهلاك ضمن النطاق الآمن للخطة المجانية (Spark Plan)';

  const html = `
    <div class="quota-monitor-box">
      <div class="section-head-row" style="margin-bottom:6px">
        <strong>📊 مراقبة استهلاك Firebase (الخطة المجانية Spark Plan — ${esc(q.dayKey)})</strong>
        <span class="badge ${q.fallbackActive ? 'badge-red' : q.warning80 ? 'badge-yellow' : 'badge-green'}">${q.maxPct}% مستهلك</span>
      </div>
      <div class="quota-progress-track" aria-label="نسبة استهلاك Firebase">
        <div class="quota-progress-fill" style="width:${Math.min(100, Math.max(2, q.maxPct))}%;background:${barColor}"></div>
      </div>
      <div class="muted-text" style="margin:6px 0 4px">${esc(statusLabel)}</div>
      <div class="quota-metrics-grid tabular-nums">
        <div><b>قراءة (Reads):</b> ${q.reads.toLocaleString('en-US')} / ${SPARK_PLAN_LIMITS.dailyReads.toLocaleString('en-US')} (${q.readsPct}%)</div>
        <div><b>كتابة (Writes):</b> ${q.writes.toLocaleString('en-US')} / ${SPARK_PLAN_LIMITS.dailyWrites.toLocaleString('en-US')} (${q.writesPct}%)</div>
        <div><b>حذف (Deletes):</b> ${q.deletes.toLocaleString('en-US')} / ${SPARK_PLAN_LIMITS.dailyDeletes.toLocaleString('en-US')} (${q.deletesPct}%)</div>
        <div><b>حجم البيانات / النقل اليومي:</b> ${storageKb} KB · نقل ${bwKb} KB</div>
      </div>
      <div class="row-btns" style="margin-top:8px">
        <button type="button" class="small orange" onclick="openCloudMaintenanceModal()">🛠️ صيانة السحابة</button>
        ${q.fallbackActive ? '<button type="button" class="small blue" onclick="resetQuotaFallbackMode()">🔄 إعادة تفعيل المحاولة السحابية</button>' : ''}
      </div>
    </div>
  `;

  ['cloudQuotaMonitorPanel', 'sysCloudQuotaPanel', 'devQuotaMonitorPanel'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = html;
  });

  const topMini = document.getElementById('topbarQuotaBadge');
  if (topMini) {
    topMini.textContent = q.fallbackActive ? '🛡️ محلي (حصة 100%)' : `📊 ${q.maxPct}%`;
    topMini.classList.toggle('quota-warn', q.warning80 && !q.fallbackActive);
    topMini.classList.toggle('quota-limit', q.fallbackActive);
  }
}

// ===== حل التعارضات بالاعتماد على أحدث طابع زمني والدمج الآمن =====
export function getRecordKeyForCollection(collectionName, rec) {
  if (!rec || typeof rec !== 'object') return '';
  if (collectionName === 'cases') return String(rec.code || '');
  if (['staff', 'schedules', 'caseSchedules', 'events', 'directives', 'reportArchive', 'generatedBuilds', 'caseArchive', 'staffArchive', 'exportHistory'].includes(collectionName)) {
    return String(rec.id || '');
  }
  if (collectionName === 'attendance' || collectionName === 'gifts') {
    return rec.eventId && rec.caseCode ? `${rec.eventId}::${rec.caseCode}` : '';
  }
  return '';
}

function getTimestampMs(rec) {
  if (!rec || typeof rec !== 'object') return 0;
  if (typeof rec.updatedAtMs === 'number' && Number.isFinite(rec.updatedAtMs)) return rec.updatedAtMs;
  if (rec.updatedAtISO) {
    const parsed = Date.parse(rec.updatedAtISO);
    if (!Number.isNaN(parsed)) return parsed;
  }
  if (rec.isoDate) {
    const parsed = Date.parse(rec.isoDate);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

export function mergeArraysByTimestamp(collectionName, localArr, remoteArr, tombstones = {}) {
  const localList = Array.isArray(localArr) ? localArr : [];
  const remoteList = Array.isArray(remoteArr) ? remoteArr : [];
  const merged = new Map();
  const colTombstones = tombstones[collectionName] || {};

  const insertOrResolve = (rec, isLocal) => {
    if (!rec || typeof rec !== 'object') return;
    const key = getRecordKeyForCollection(collectionName, rec);
    if (!key) return;
    const deletedAt = colTombstones[key] || 0;
    const recTs = getTimestampMs(rec);
    if (deletedAt > 0 && deletedAt >= recTs) {
      return; // السجل محذوف بطابع أحدث
    }
    const normalized = rec.branch ? { ...rec, branch: normalizeBranchName(rec.branch) } : rec;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, normalized);
      return;
    }
    const existingTs = getTimestampMs(existing);
    if (recTs > existingTs || (recTs === existingTs && isLocal)) {
      merged.set(key, normalized);
    }
  };

  remoteList.forEach((r) => insertOrResolve(r, false));
  localList.forEach((l) => insertOrResolve(l, true));

  return [...merged.values()];
}

// ===== المزامنة التفاضلية والسحابية المنظمة عبر الطابور =====
const SYNCABLE_ARRAY_KEYS = [
  'cases',
  'events',
  'attendance',
  'gifts',
  'schedules',
  'caseSchedules',
  'staff',
  'directives',
  'reportArchive',
];

const SYNCABLE_CONFIG_KEYS = [
  'customBranches',
  'customSpecialties',
  'workHoursConfig',
  'themeConfig',
  'editionConfig',
];

function buildDeltaPayloadFromState(dirtyList) {
  const nowMs = Date.now();
  const payload = {
    _meta: {
      lastRevisionMs: nowMs,
      updatedAt: new Date(nowMs).toISOString(),
      developer: COPYRIGHT_TEXT,
    },
  };

  const targetKeys = dirtyList.length
    ? dirtyList
    : [...SYNCABLE_ARRAY_KEYS, ...SYNCABLE_CONFIG_KEYS];

  targetKeys.forEach((k) => {
    if (k === 'editionConfig') {
      payload.edition = state.editionConfig;
    } else if (Object.prototype.hasOwnProperty.call(state, k)) {
      payload[k] = state[k];
    }
  });
  return { payload, nowMs, syncedKeys: targetKeys };
}

export async function runIncrementalCloudSync(showMsg = true) {
  return enqueueOperation('مزامنة سحابية (Cloud Sync)', async () => {
    const info = inspectFirebaseReadiness();
    const quota = getSparkQuotaSummary();

    if (quota.fallbackActive) {
      state.quotaFallbackActive = true;
      updateCloudUI();
      renderSparkQuotaPanels();
      if (showMsg) {
        showToast('🛡️ المزامنة السحابية متوقفة مؤقتاً لحماية الحصة المجانية — البيانات محفوظة بأمان محلياً');
      }
      return { ok: false, reason: 'quota_fallback' };
    }

    if (!navigator.onLine) {
      updateCloudUI();
      if (showMsg) showToast('📴 أوفلاين: تم الحفظ في IndexedDB وLocalStorage وسيتم الرفع تلقائياً فور عودة الإنترنت');
      return { ok: false, reason: 'offline' };
    }

    const hasRtdbUrl = Boolean(state.cloudConfig?.enabled && state.cloudConfig?.dbUrl);
    if (!hasRtdbUrl && info.firestoreConfigured) {
      updateCloudUI('syncing');
      if (typeof window !== 'undefined' && typeof window.syncFirestoreNow === 'function') {
        const fsRes = await window.syncFirestoreNow(showMsg);
        if (fsRes?.ok) {
          state.pendingSync = 0;
          try {
            localStorage.setItem('casefile_pending_sync', '0');
          } catch {}
          clearAllDirtyCollections();
          updateCloudUI('synced');
          return { ok: true, firestore: true };
        }
      }
      updateCloudUI();
      return { ok: false, firestoreAuthPending: !info.firestoreSignedIn };
    }

    if (!info.enabled || !info.configured || !hasRtdbUrl) {
      state.pendingSync = 0;
      try {
        localStorage.setItem('casefile_pending_sync', '0');
      } catch {
        // تجاهل
      }
      updateCloudUI();
      if (showMsg) notifySaved('كافة السجلات', 'ذاكرة الجهاز المحلية (IndexedDB + LocalStorage)');
      return { ok: true, localOnly: true };
    }

    updateCloudUI('syncing');
    const baseUrl = state.cloudConfig.dbUrl.replace(/\/+$/, '');
    const path = state.cloudConfig.nodePath || 'qaderoon_beheira_2026';
    const authPart = state.cloudConfig.apiKey ? `?auth=${encodeURIComponent(state.cloudConfig.apiKey)}` : '';

    try {
      const queuedMutations = await getAllQueuedSyncMutations();
      const dirty = getDirtyCollections();

      // إذا لم يكن هناك تغييرات معلقة وكان المطلب فحصاً صامتاً، نتحقق أولاً من التغييرات عن بُعد فقط
      if (!showMsg && dirty.length === 0 && queuedMutations.length === 0 && state.pendingSync === 0) {
        await runIncrementalCloudPullInternal({ showMsg: false });
        updateCloudUI('synced');
        return { ok: true, skippedEmpty: true };
      }

      // دمج آمن مع النسخة السحابية الحالية عند وجود طابور أوفلاين معلق لتفادي الكتابة فوق تعديلات أجهزة أخرى
      if (queuedMutations.length > 0) {
        const metaRes = await fetch(`${baseUrl}/${path}/_meta.json${authPart}`);
        trackSparkUsage({ reads: 1, bytes: 180 });
        if (metaRes.ok) {
          const remoteMeta = await metaRes.json().catch(() => null);
          if (remoteMeta?.lastRevisionMs && remoteMeta.lastRevisionMs > lastPulledRevisionMs) {
            await runIncrementalCloudPullInternal({ showMsg: false, silentMergeOnly: true });
          }
        }
      }

      const { payload, nowMs } = buildDeltaPayloadFromState(dirty);
      const bodyStr = JSON.stringify(payload);

      const res = await fetch(`${baseUrl}/${path}.json${authPart}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: bodyStr,
      });

      trackSparkUsage({ writes: 1, bytes: bodyStr.length });

      if (res.status === 402 || res.status === 429) {
        const rec = loadDailyQuotaRecord();
        rec.quotaExceededFallback = true;
        saveDailyQuotaRecord(rec);
        state.quotaFallbackActive = true;
        throw new Error(`تجاوز حدود الحصة السحابية (HTTP ${res.status})`);
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      lastPulledRevisionMs = nowMs;
      state.lastSyncAt = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      state.lastSyncState = 'synced';
      state.pendingSync = 0;
      try {
        localStorage.setItem('casefile_pending_sync', '0');
      } catch {
        // تجاهل
      }

      clearAllDirtyCollections();
      if (queuedMutations.length > 0) {
        await clearCompletedOrAllSyncQueue(queuedMutations.map((q) => q.id));
      }

      updateCloudUI('synced');
      renderFirebaseStatusPanelsSafe();

      const logEl = document.getElementById('cloudLog');
      if (logEl) {
        logEl.textContent = `✅ تمت المزامنة التفاضلية بنجاح مع Firebase في: ${state.lastSyncAt}`;
      }
      if (showMsg) {
        notifySaved('المزامنة السحابية التفاضلية', 'السحابة (Firebase) + IndexedDB + LocalStorage');
      }
      return { ok: true };
    } catch (err) {
      recordSystemError('المزامنة السحابية (Firebase)', err?.message || 'تعذر الاتصال بالسحابة', 'تم الإبقاء على البيانات في طابور المزامنة المحلي');
      state.lastSyncState = navigator.onLine ? 'connected' : 'offline';
      updateCloudUI();
      renderErrorLogPanels();
      const logEl = document.getElementById('cloudLog');
      if (logEl) logEl.textContent = `⚠️ تعذر المزامنة مؤقتاً (محفوظ في الطابور المحلي): ${err.message}`;
      if (showMsg) showToast(`⚠️ تعذر المزامنة السحابية (${err.message}) — تم الحفظ في الطابور المحلي`);
      return { ok: false, error: err.message };
    }
  });
}

async function runIncrementalCloudPullInternal({ showMsg = false, silentMergeOnly = false } = {}) {
  const info = inspectFirebaseReadiness();
  const quota = getSparkQuotaSummary();
  const hasRtdbUrl = Boolean(state.cloudConfig?.dbUrl && state.cloudConfig?.enabled);

  if (!hasRtdbUrl && info.firestoreConfigured) {
    if (!navigator.onLine || quota.fallbackActive) return false;
    if (!info.firestoreSignedIn) {
      if (showMsg && typeof window.pullFirestoreNow === 'function') {
        return window.pullFirestoreNow(true);
      }
      return false;
    }
    if (typeof window.pullFirestoreNow === 'function') {
      return window.pullFirestoreNow(showMsg);
    }
    return false;
  }

  if (!navigator.onLine || !info.configured || (!info.enabled && !showMsg) || quota.fallbackActive || !state.cloudConfig?.dbUrl) {
    if (showMsg && quota.fallbackActive) {
      showToast('🛡️ الوضع المحلي مفعل تلقائياً لبلوغ الحد المجاني — قم بصيانة السحابة أو انتظر تجدد الحصة');
    } else if (showMsg) {
      showToast('⚠️ تأكد من الاتصال بالإنترنت وإدخال رابط قاعدة بيانات Firebase');
    }
    return false;
  }

  const baseUrl = state.cloudConfig.dbUrl.replace(/\/+$/, '');
  const path = state.cloudConfig.nodePath || 'qaderoon_beheira_2026';
  const authPart = state.cloudConfig.apiKey ? `?auth=${encodeURIComponent(state.cloudConfig.apiKey)}` : '';

  try {
    // فحص المراجعة السحابية أولاً لمنع إعادة تحميل كامل البيانات عند عدم وجود تغييرات
    const metaRes = await fetch(`${baseUrl}/${path}/_meta.json${authPart}`);
    trackSparkUsage({ reads: 1, bytes: 160 });

    if (metaRes.ok) {
      const meta = await metaRes.json().catch(() => null);
      if (meta?.lastRevisionMs && meta.lastRevisionMs <= lastPulledRevisionMs && !showMsg) {
        return false; // لا توجد تغييرات جديدة على السحابة
      }
    }

    const res = await fetch(`${baseUrl}/${path}.json${authPart}`);
    const data = await res.json();
    const approxBytes = data ? JSON.stringify(data).length : 0;
    trackSparkUsage({ reads: 1, bytes: approxBytes });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    if (data && typeof data === 'object') {
      const tombstones = state.tombstones || {};
      SYNCABLE_ARRAY_KEYS.forEach((key) => {
        if (Array.isArray(data[key])) {
          state[key] = mergeArraysByTimestamp(key, state[key], data[key], tombstones);
        }
      });
      if (Array.isArray(data.customBranches)) {
        state.customBranches = [...new Set([...(state.customBranches || []), ...data.customBranches])];
      }
      if (Array.isArray(data.customSpecialties)) {
        state.customSpecialties = [...new Set([...(state.customSpecialties || []), ...data.customSpecialties])];
      }
      if (data.workHoursConfig && typeof data.workHoursConfig === 'object') {
        state.workHoursConfig = data.workHoursConfig;
      }
      if (data?._meta?.lastRevisionMs) {
        lastPulledRevisionMs = Math.max(lastPulledRevisionMs, Number(data._meta.lastRevisionMs) || 0);
      } else {
        lastPulledRevisionMs = Date.now();
      }

      if (!silentMergeOnly) {
        saveAll(false);
        refreshAllViews();
        const logEl = document.getElementById('cloudLog');
        if (logEl) {
          logEl.textContent = '⬇️ تم دمج وتحديث أحدث التغييرات من السحابة وحفظها في IndexedDB وLocalStorage.';
        }
        if (showMsg) notifySaved('البيانات المدمجة من السحابة', 'IndexedDB + LocalStorage');
      }
      return true;
    }

    if (showMsg) showToast('ℹ️ السحابة فارغة حالياً');
    return false;
  } catch (err) {
    recordSystemError('السحب التدريجي من Firebase', err?.message || 'فشل الجلب');
    renderErrorLogPanels();
    if (showMsg) showToast(`❌ فشل السحب من السحابة: ${err?.message || 'خطأ شبكة'}`);
    return false;
  }
}

export async function runIncrementalCloudPull(arg = true) {
  const showMsg = typeof arg === 'object' && arg !== null ? Boolean(arg.showMsg) : Boolean(arg);
  return enqueueOperation('سحب ومزامنة من السحابة', async () => {
    updateCloudUI('syncing');
    const ok = await runIncrementalCloudPullInternal({ showMsg });
    updateCloudUI(ok ? 'synced' : undefined);
    return { ok };
  });
}

function renderFirebaseStatusPanelsSafe() {
  if (typeof window.renderFirebaseStatusPanels === 'function') {
    window.renderFirebaseStatusPanels();
  }
}

// ===== التحديث الفوري عند التغيير أو كل 10 ثوانٍ كحد أقصى (ممنوع 1 ثانية) =====
export function startRealtimeSyncScheduler() {
  if (realtimePollTimerId) {
    clearInterval(realtimePollTimerId);
  }
  realtimePollTimerId = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (!navigator.onLine) {
      updateCloudUI();
      return;
    }
    const info = inspectFirebaseReadiness();
    const quota = getSparkQuotaSummary();
    const hasRtdbUrl = Boolean(state.cloudConfig?.enabled && state.cloudConfig?.dbUrl);
    if (quota.fallbackActive || (!hasRtdbUrl && !info.firestoreSignedIn)) return;
    if (!hasRtdbUrl && info.firestoreSignedIn) {
      if (state.pendingSync > 0 || getDirtyCollections().length > 0) {
        runIncrementalCloudSync(false);
      }
      return;
    }
    if (!info.enabled || !info.configured) return;

    if (state.pendingSync > 0 || getDirtyCollections().length > 0) {
      runIncrementalCloudSync(false);
    } else {
      runIncrementalCloudPullInternal({ showMsg: false }).then((changed) => {
        if (changed) updateCloudUI('synced');
      });
    }
  }, SYNC_POLL_INTERVAL_MS);
}

// ===== عرض سجل الأخطاء المبسط =====
export function renderErrorLogPanels() {
  const logs = loadSystemErrorLog();
  const qStatus = getOperationQueueStatus();
  const html = logs.length
    ? logs
        .slice(0, 25)
        .map(
          (e) => `<div class="error-log-row">
            <div class="error-log-head">
              <b>⚠️ ${esc(e.source)}</b>
              <span class="badge badge-gray">${esc(e.timeLabel)}</span>
            </div>
            <div class="error-log-msg">${esc(e.message)}</div>
            ${e.details ? `<div class="muted-text" style="margin:2px 0 0;font-size:11.5px">${esc(e.details)}</div>` : ''}
          </div>`
        )
        .join('')
    : '<p class="muted-text">✅ لا توجد أخطاء مسجلة — جميع عمليات المزامنة والتخزين تعمل بسلاسة.</p>';

  const queueMeta = `<div class="info-box" style="margin-bottom:8px;font-size:12px">
    <b>⚙️ حالة طابور العمليات المتزامنة (Queue):</b>
    ${qStatus.running ? `🔄 جاري تنفيذ (${esc(qStatus.activeLabel)})` : '✅ خامل وجاهز'} |
    <b>في الانتظار:</b> ${qStatus.pending} |
    <b>عمليات منجزة في الجلسة:</b> ${qStatus.processedTotal}
  </div>`;

  ['cloudErrorLogPanel', 'devErrorLogPanel'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = queueMeta + html;
  });
}

export function clearErrorLogUI() {
  const removed = pruneSystemErrors(0);
  renderErrorLogPanels();
  showToast(`🧹 تم مسح ${removed} سجل من سجل الأخطاء المبسط`);
}

// ===== مركز صيانة السحابة وحذف البيانات غير الأساسية حسب الأولوية =====
function isOlderThanDays(rec, days) {
  const cutoff = Date.now() - days * 86400000;
  const ts = getTimestampMs(rec);
  return ts > 0 ? ts < cutoff : false;
}

export function renderCloudMaintenancePreview() {
  const box = document.getElementById('maintenancePreviewSummary');
  if (!box) return;
  const q = getSparkQuotaSummary();
  const errCount = loadSystemErrorLog().length;
  const completedQueueCount = 0;

  box.innerHTML = `
    <div class="info-box">
      <b>📊 الوضع الحالي للسحابة والتخزين:</b>
      نسبة الاستهلاك: <b>${q.maxPct}%</b> | حجم البيانات: <b>${Math.round((q.storageBytes / 1024) * 10) / 10} KB</b>
    </div>
    <div class="warning-box">
      <b>🛡️ حماية صارمة للبيانات الأساسية (ممنوع الحذف تحت أي ظرف):</b><br>
      ملفات الحالات المسجلة (<b>${state.cases.length}</b>) · طاقم العمل والموظفون (<b>${state.staff.length}</b>) · المواعيد النشطة · الفروع والإعدادات الأساسية <b>محمية ومقفلة بالكامل</b>.
    </div>
    <div class="quota-metrics-grid" style="margin-top:6px">
      <div><b>أولوية 1 (مؤقت/سجلات):</b> أخطاء (${errCount}) · سجل تصدير (${state.exportHistory.length}) · كاش/طابور (${completedQueueCount})</div>
      <div><b>أولوية 2 (أرشيف):</b> تقارير (${state.reportArchive.length}) · سجل حالات (${state.caseArchive.length}) · سجل موظفين (${state.staffArchive.length})</div>
      <div><b>أولوية 3 (قديمة منتهية):</b> نسخ مولدة (${state.generatedBuilds.length}) · مواعيد ومناسبات منتهية قديمة</div>
    </div>
  `;
}

export function openCloudMaintenanceModal() {
  renderCloudMaintenancePreview();
  openModal('modalCloudMaintenance');
}

export async function executeCloudMaintenance() {
  const p1Logs = !!document.getElementById('maintP1Logs')?.checked;
  const p1Exports = !!document.getElementById('maintP1Exports')?.checked;
  const p2Reports = !!document.getElementById('maintP2Reports')?.checked;
  const p2Snapshots = !!document.getElementById('maintP2Snapshots')?.checked;
  const p3OldEnded = !!document.getElementById('maintP3OldEnded')?.checked;
  const ageDays = Math.max(7, parseInt(document.getElementById('maintAgeDays')?.value || '30', 10) || 30);
  const ack = !!document.getElementById('maintConfirmAck')?.checked;

  if (!p1Logs && !p1Exports && !p2Reports && !p2Snapshots && !p3OldEnded) {
    showToast('⚠️ اختر أولوية تنظيف واحدة على الأقل');
    return;
  }
  if (!ack) {
    showToast('⚠️ يرجى تحديد خانة التأكيد قبل تنفيذ صيانة السحابة');
    return;
  }
  if (!confirm('تأكيد تنفيذ صيانة السحابة وحذف العناصر غير الأساسية المختارة؟ (البيانات الأساسية للحالات والموظفين محمية بالكامل)')) {
    return;
  }

  await enqueueOperation('صيانة السحابة حسب الأولوية', async () => {
    let removedTotal = 0;
    let cloudDeletesCount = 0;

    // أولوية 1: السجلات المؤقتة والـ Cache وسجل الأخطاء القديم وسجل التصدير
    if (p1Logs) {
      removedTotal += pruneSystemErrors(0);
      await clearCompletedOrAllSyncQueue(null);
    }
    if (p1Exports) {
      removedTotal += state.exportHistory.length;
      state.exportHistory = [];
    }

    // أولوية 2: البيانات الأرشيفية والتاريخية (دون المساس بالحالات أو الموظفين)
    if (p2Reports) {
      const before = state.reportArchive.length;
      const keptReports = state.reportArchive.filter((r) => !isOlderThanDays(r, ageDays));
      // عند عدم وجود تقارير أقدم من المدة المحددة، نحتفظ بآخر 5 تقارير حديثة فقط لتخفيف الاستهلاك
      state.reportArchive = keptReports.length === before && before > 5 ? keptReports.slice(0, 5) : keptReports;
      removedTotal += Math.max(0, before - state.reportArchive.length);
      markCollectionDirty('reportArchive');
      cloudDeletesCount++;
    }
    if (p2Snapshots) {
      const cBefore = state.caseArchive.length;
      const sBefore = state.staffArchive.length;
      state.caseArchive = state.caseArchive.filter((x) => !isOlderThanDays(x, ageDays)).slice(0, 25);
      state.staffArchive = state.staffArchive.filter((x) => !isOlderThanDays(x, ageDays)).slice(0, 25);
      removedTotal += Math.max(0, cBefore - state.caseArchive.length) + Math.max(0, sBefore - state.staffArchive.length);
    }

    // أولوية 3: المواعيد والمناسبات المنتهية/الملغاة القديمة فقط (مع حماية الحالات والموظفين والمواعيد النشطة)
    if (p3OldEnded) {
      const schBefore = state.schedules.length;
      state.schedules = state.schedules.filter((s) => {
        const ended = String(s.status || '').includes('ملغي') || String(s.status || '').includes('تم الحضور');
        return !(ended && isOlderThanDays(s, ageDays));
      });
      const deletedSch = schBefore - state.schedules.length;
      removedTotal += deletedSch;
      if (deletedSch > 0) {
        markCollectionDirty('schedules');
        cloudDeletesCount += deletedSch;
      }

      const bBefore = state.generatedBuilds.length;
      state.generatedBuilds = state.generatedBuilds.slice(0, 5);
      removedTotal += Math.max(0, bBefore - state.generatedBuilds.length);
    }

    // تحديث مساحة التخزين وتقليل حصة الصيانة إن أمكن
    const rec = loadDailyQuotaRecord();
    rec.deletes = (rec.deletes || 0) + cloudDeletesCount;
    rec.estimatedStorageBytes = estimateCurrentDatasetBytes();
    if (removedTotal > 0 && rec.quotaExceededFallback) {
      rec.quotaExceededFallback = false;
      state.quotaFallbackActive = false;
    }
    saveDailyQuotaRecord(rec);

    saveAll(false);

    // مزامنة التنظيف مع السحابة إن كان الاتصال متاحاً وغير متجاوز للحد
    const info = inspectFirebaseReadiness();
    if (info.enabled && info.configured && navigator.onLine && !state.quotaFallbackActive) {
      try {
        const baseUrl = state.cloudConfig.dbUrl.replace(/\/+$/, '');
        const path = state.cloudConfig.nodePath || 'qaderoon_beheira_2026';
        const authPart = state.cloudConfig.apiKey ? `?auth=${encodeURIComponent(state.cloudConfig.apiKey)}` : '';
        await fetch(`${baseUrl}/${path}.json${authPart}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reportArchive: state.reportArchive,
            schedules: state.schedules,
            _meta: { lastRevisionMs: Date.now(), updatedAt: new Date().toISOString() },
          }),
        });
        trackSparkUsage({ writes: 1, deletes: cloudDeletesCount });
      } catch (err) {
        recordSystemError('صيانة السحابة', err?.message || 'تم التنظيف محلياً وسيتم التحديث بالسحابة عند الاستقرار');
      }
    }

    refreshAllViews();
    renderCloudMaintenancePreview();
    renderSparkQuotaPanels();
    renderErrorLogPanels();

    const ackEl = document.getElementById('maintConfirmAck');
    if (ackEl) ackEl.checked = false;

    notifySaved(`صيانة السحابة (تم تنظيف ${removedTotal} عنصر مع حماية 100% للبيانات الأساسية)`);
  });
}

// تهيئة مستمعي الطابور وسجل الأخطاء
export function initCloudSyncEngine() {
  subscribeOperationQueue(() => {
    renderErrorLogPanels();
  });
  subscribeErrorLog(() => {
    renderErrorLogPanels();
  });
  renderSparkQuotaPanels();
  renderErrorLogPanels();
  startRealtimeSyncScheduler();
}

export function registerCloudSyncEngineGlobals() {
  Object.assign(window, {
    openCloudMaintenanceModal,
    executeCloudMaintenance,
    renderCloudMaintenancePreview,
    resetQuotaFallbackMode,
    clearErrorLogUI,
    renderSparkQuotaPanels,
    renderErrorLogPanels,
    enqueueOfflineSyncMutation,
  });
}
