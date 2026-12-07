// ===== طبقة التخزين المزدوج (IndexedDB + LocalStorage) + الكاش التفاضلي + طابور العمليات المتزامنة + سجل الأخطاء =====

const IDB_NAME = 'KadroonBeheiraDB';
const IDB_VERSION = 1;

const STORE_COLLECTIONS = 'collections';
const STORE_SYNC_QUEUE = 'syncQueue';
const STORE_ERROR_LOG = 'errorLog';
const STORE_QUOTA = 'quotaMetrics';

let dbPromise = null;
const collectionHashes = new Map();
const dirtyCollections = new Set();

// طابور العمليات المتتابع (FIFO Queue) لمعالجة عشرات الطلبات المتزامنة دون رفض أو فقدان أي عملية
const operationQueue = [];
let queueRunning = false;
let queueActiveLabel = '';
let queueProcessedTotal = 0;
const queueListeners = new Set();

export function fastContentHash(str) {
  const input = String(str ?? '');
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${input.length}:${(h >>> 0).toString(16)}`;
}

export function openAppDatabase() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_COLLECTIONS)) {
          db.createObjectStore(STORE_COLLECTIONS, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_SYNC_QUEUE)) {
          const qs = db.createObjectStore(STORE_SYNC_QUEUE, { keyPath: 'id' });
          qs.createIndex('timestampMs', 'timestampMs', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_ERROR_LOG)) {
          const es = db.createObjectStore(STORE_ERROR_LOG, { keyPath: 'id' });
          es.createIndex('timestampMs', 'timestampMs', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_QUOTA)) {
          db.createObjectStore(STORE_QUOTA, { keyPath: 'dayKey' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

async function idbRun(storeName, mode, fn) {
  const db = await openAppDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const result = fn(store, tx);
      tx.oncomplete = () => resolve(result?._resolvedValue !== undefined ? result._resolvedValue : true);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbGetCollection(key) {
  const db = await openAppDatabase();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_COLLECTIONS, 'readonly');
      const store = tx.objectStore(STORE_COLLECTIONS);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbGetAllCollections() {
  const db = await openAppDatabase();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_COLLECTIONS, 'readonly');
      const store = tx.objectStore(STORE_COLLECTIONS);
      const req = store.getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function idbPutCollection(key, data, updatedAtMs = Date.now(), hash = '') {
  return idbRun(STORE_COLLECTIONS, 'readwrite', (store) => {
    store.put({
      key,
      data,
      updatedAtMs,
      hash: hash || fastContentHash(JSON.stringify(data)),
    });
  });
}

export function getCachedHash(key) {
  return collectionHashes.get(key) || '';
}

export function setCachedHash(key, hash) {
  collectionHashes.set(key, hash);
}

export function markCollectionDirty(collectionName) {
  if (collectionName) dirtyCollections.add(collectionName);
}

export function clearCollectionDirty(collectionName) {
  if (collectionName) dirtyCollections.delete(collectionName);
}

export function clearAllDirtyCollections() {
  dirtyCollections.clear();
}

export function getDirtyCollections() {
  return [...dirtyCollections];
}

// ===== طابور المزامنة غير المتصلة في IndexedDB + LocalStorage =====
const LS_SYNC_QUEUE_KEY = 'casefile_sync_queue_v1';

export function loadLocalSyncQueueSync() {
  try {
    const raw = localStorage.getItem(LS_SYNC_QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalSyncQueueSync(list) {
  try {
    const safe = (Array.isArray(list) ? list : []).slice(-500);
    localStorage.setItem(LS_SYNC_QUEUE_KEY, JSON.stringify(safe));
  } catch {
    // تجاهل امتلاء الذاكرة المحلية مع بقاء IndexedDB
  }
}

export async function enqueueOfflineSyncMutation({
  collection,
  action = 'upsert',
  recordKey = '',
  payload = null,
  timestampMs = Date.now(),
}) {
  const item = {
    id: `SQ-${timestampMs}-${Math.floor(Math.random() * 100000)}`,
    collection,
    action,
    recordKey,
    payload,
    timestampMs,
    status: 'pending',
    retries: 0,
  };

  // دمج ذكي داخل الطابور لنفس السجل لمنع تكرار العمليات الزائدة على نفس العنصر
  const queue = loadLocalSyncQueueSync().filter(
    (q) => !(recordKey && q.collection === collection && q.recordKey === recordKey && q.status === 'pending')
  );
  queue.push(item);
  saveLocalSyncQueueSync(queue);

  await idbRun(STORE_SYNC_QUEUE, 'readwrite', (store) => {
    store.put(item);
  });

  return item;
}

export async function getAllQueuedSyncMutations() {
  const lsQueue = loadLocalSyncQueueSync();
  const db = await openAppDatabase();
  if (!db) return lsQueue;

  const idbList = await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_SYNC_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_SYNC_QUEUE).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });

  const mergedMap = new Map();
  [...lsQueue, ...idbList].forEach((entry) => {
    if (entry && entry.id) mergedMap.set(entry.id, entry);
  });
  return [...mergedMap.values()].sort((a, b) => (a.timestampMs || 0) - (b.timestampMs || 0));
}

export async function clearCompletedOrAllSyncQueue(idsToRemove = null) {
  if (!idsToRemove) {
    saveLocalSyncQueueSync([]);
    await idbRun(STORE_SYNC_QUEUE, 'readwrite', (store) => {
      store.clear();
    });
    return;
  }
  const removeSet = new Set(idsToRemove);
  const remaining = loadLocalSyncQueueSync().filter((q) => !removeSet.has(q.id));
  saveLocalSyncQueueSync(remaining);

  await idbRun(STORE_SYNC_QUEUE, 'readwrite', (store) => {
    idsToRemove.forEach((id) => store.delete(id));
  });
}

// ===== طابور تنفيذ العمليات المتزامنة (Sequential FIFO Operation Queue) =====
function emitQueueUpdate() {
  const status = getOperationQueueStatus();
  queueListeners.forEach((fn) => {
    try {
      fn(status);
    } catch {
      // تجاهل أخطاء المستمعين
    }
  });
}

export function subscribeOperationQueue(listener) {
  if (typeof listener !== 'function') return () => {};
  queueListeners.add(listener);
  return () => queueListeners.delete(listener);
}

export function getOperationQueueStatus() {
  return {
    pending: operationQueue.length + (queueRunning ? 1 : 0),
    waiting: operationQueue.length,
    running: queueRunning,
    activeLabel: queueActiveLabel,
    processedTotal: queueProcessedTotal,
  };
}

async function processOperationQueue() {
  if (queueRunning) return;
  queueRunning = true;
  emitQueueUpdate();

  while (operationQueue.length > 0) {
    const job = operationQueue.shift();
    if (!job) continue;
    queueActiveLabel = job.label || 'عملية نظام';
    emitQueueUpdate();
    try {
      const res = await job.fn();
      queueProcessedTotal += 1;
      job.resolve(res);
    } catch (err) {
      queueProcessedTotal += 1;
      recordSystemError(job.label || 'QueueTask', err?.message || 'فشل غير متوقع داخل طابور العمليات');
      job.resolve({ ok: false, error: err?.message || 'Queue error' });
    }
  }

  queueActiveLabel = '';
  queueRunning = false;
  emitQueueUpdate();
}

export function enqueueOperation(label, fn) {
  return new Promise((resolve) => {
    operationQueue.push({ label, fn, resolve, enqueuedAt: Date.now() });
    emitQueueUpdate();
    processOperationQueue();
  });
}

// ===== سجل الأخطاء المبسط (لا يعطل العمليات ولا يزعج المستخدم) =====
const LS_ERROR_LOG_KEY = 'casefile_error_log_v1';
let errorListeners = new Set();

export function loadSystemErrorLog() {
  try {
    const raw = localStorage.getItem(LS_ERROR_LOG_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function subscribeErrorLog(fn) {
  if (typeof fn !== 'function') return () => {};
  errorListeners.add(fn);
  return () => errorListeners.delete(fn);
}

export function recordSystemError(source = 'النظام', message = 'خطأ مؤقت', details = '') {
  const now = new Date();
  const entry = {
    id: `ERR-${now.getTime()}-${Math.floor(Math.random() * 1000)}`,
    timestampMs: now.getTime(),
    isoTime: now.toISOString(),
    timeLabel: `${now.toLocaleDateString('ar-EG')} ${now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`,
    source: String(source || 'النظام'),
    message: String(message || 'تعذر مؤقت في تنفيذ العملية'),
    details: String(details || ''),
  };

  const list = loadSystemErrorLog();
  list.unshift(entry);
  if (list.length > 100) list.length = 100;

  try {
    localStorage.setItem(LS_ERROR_LOG_KEY, JSON.stringify(list));
  } catch {
    // تجاهل امتلاء LocalStorage
  }

  idbRun(STORE_ERROR_LOG, 'readwrite', (store) => {
    store.put(entry);
  });

  errorListeners.forEach((fn) => {
    try {
      fn(list);
    } catch {
      // تجاهل
    }
  });
  return entry;
}

export function pruneSystemErrors(olderThanHours = 0) {
  const list = loadSystemErrorLog();
  const cutoff = olderThanHours > 0 ? Date.now() - olderThanHours * 3600 * 1000 : Infinity;
  const kept = olderThanHours > 0 ? list.filter((e) => (e.timestampMs || 0) > cutoff) : [];
  try {
    localStorage.setItem(LS_ERROR_LOG_KEY, JSON.stringify(kept));
  } catch {
    // تجاهل
  }
  if (olderThanHours <= 0) {
    idbRun(STORE_ERROR_LOG, 'readwrite', (store) => store.clear());
  }
  errorListeners.forEach((fn) => {
    try {
      fn(kept);
    } catch {
      // تجاهل
    }
  });
  return list.length - kept.length;
}

// ===== تتبع استهلاك الحصة اليومية (Spark Plan Metrics) في IndexedDB + LocalStorage =====
const LS_QUOTA_KEY = 'casefile_spark_quota_v1';

export function getTodayQuotaDayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function loadDailyQuotaRecord() {
  const dayKey = getTodayQuotaDayKey();
  const def = {
    dayKey,
    reads: 0,
    writes: 0,
    deletes: 0,
    bytesTransferred: 0,
    estimatedStorageBytes: 0,
    warning80Triggered: false,
    quotaExceededFallback: false,
    updatedAtMs: Date.now(),
  };
  try {
    const raw = localStorage.getItem(LS_QUOTA_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.dayKey !== dayKey) {
      // يوم جديد: إعادة ضبط عدادات القراءة/الكتابة اليومية مع الحفاظ على تقدير مساحة التخزين
      return {
        ...def,
        estimatedStorageBytes: Number(parsed?.estimatedStorageBytes || 0),
      };
    }
    return { ...def, ...parsed };
  } catch {
    return def;
  }
}

export function saveDailyQuotaRecord(record) {
  const next = { ...record, dayKey: getTodayQuotaDayKey(), updatedAtMs: Date.now() };
  try {
    localStorage.setItem(LS_QUOTA_KEY, JSON.stringify(next));
  } catch {
    // تجاهل
  }
  idbRun(STORE_QUOTA, 'readwrite', (store) => {
    store.put(next);
  });
  return next;
}
