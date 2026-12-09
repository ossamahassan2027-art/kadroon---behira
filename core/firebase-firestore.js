import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  app,
  auth,
  CASES_COLLECTION,
  db,
  deleteCaseFromFirestore,
  ensureAutoAuth,
  firebaseConfig,
  getCaseFromFirestore,
  GoogleAuthProvider,
  loadCasesFromFirestore,
  onAuthStateChanged,
  registerWithEmail,
  saveCaseToFirestore,
  signInAnonymousSession,
  signInWithEmail,
  signInWithPopup,
  signOut,
  subscribeCasesFromFirestore,
  syncCasesCollectionToFirestore,
  verifyCloudCasesConnection,
} from '../firebase.js';
import {
  DEVELOPER_DISPLAY_NAME,
  DEVELOPER_OWNER_EMAIL,
  normalizeBranchName,
  sanitizeFirestoreDocId,
} from '../config/branches-and-cloud.js';
import { recordSystemError } from './idb-cache-and-queue.js';

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

export {
  app,
  auth,
  db,
  firebaseConfig,
  ensureAutoAuth,
  signInWithEmail,
  registerWithEmail,
  signInAnonymousSession,
  saveCaseToFirestore,
  syncCasesCollectionToFirestore,
  deleteCaseFromFirestore,
  loadCasesFromFirestore,
  getCaseFromFirestore,
  subscribeCasesFromFirestore,
  verifyCloudCasesConnection,
};

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

if (typeof window !== 'undefined') {
  window.__FIREBASE_CONFIG__ = firebaseConfig;
}

const firestoreRuntime = {
  configured: Boolean(firebaseConfig?.projectId),
  sdkReady: true,
  connectionChecked: false,
  serverReachable: false,
  offlineDetected: false,
  authReady: false,
  user: null,
  isAdminEmail: false,
  lastSyncAt: '',
  lastError: '',
  lastErrorAr: '',
  authRequiredForSync: false,
  listeners: new Set(),
};

function notifyRuntimeListeners() {
  if (typeof window !== 'undefined') {
    window.__FIRESTORE_STATUS__ = getFirestoreRuntimeSnapshot();
  }
  firestoreRuntime.listeners.forEach((fn) => {
    try {
      fn(getFirestoreRuntimeSnapshot());
    } catch {
      // تجاهل أخطاء المستمعين الجانبية
    }
  });
}

export function subscribeFirestoreRuntime(fn) {
  if (typeof fn !== 'function') return () => {};
  firestoreRuntime.listeners.add(fn);
  try {
    fn(getFirestoreRuntimeSnapshot());
  } catch {}
  return () => firestoreRuntime.listeners.delete(fn);
}

export function getFirestoreRuntimeSnapshot() {
  return {
    configured: firestoreRuntime.configured,
    sdkReady: firestoreRuntime.sdkReady,
    projectId: firebaseConfig?.projectId || '',
    databaseId: '(default)',
    connectionChecked: firestoreRuntime.connectionChecked,
    serverReachable: firestoreRuntime.serverReachable,
    offlineDetected: firestoreRuntime.offlineDetected,
    authReady: firestoreRuntime.authReady,
    signedIn: Boolean(firestoreRuntime.user),
    isAnonymous: Boolean(firestoreRuntime.user?.isAnonymous),
    uid: firestoreRuntime.user?.uid || '',
    email: firestoreRuntime.user?.email || '',
    displayName: firestoreRuntime.user?.displayName || '',
    isAdminEmail: firestoreRuntime.isAdminEmail,
    lastSyncAt: firestoreRuntime.lastSyncAt,
    lastError: firestoreRuntime.lastError,
    lastErrorAr: firestoreRuntime.lastErrorAr,
    authRequiredForSync: firestoreRuntime.authRequiredForSync,
  };
}

function formatArabicFirestoreError(error, operationType) {
  const code = String(error?.code || '').toLowerCase();
  const msg = String(error?.message || '');
  if (msg.includes('the client is offline') || code.includes('unavailable')) {
    return 'تعذر الوصول إلى خادم Firestore حالياً (الجهاز غير متصل بالإنترنت) — التطبيق يعمل بشكل كامل على التخزين المحلي.';
  }
  if (code.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
    if (!auth.currentUser) {
      return 'مزامنة Firestore تحتاج تسجيل الدخول بحساب Google المعتمد — التخزين المحلي والمزامنة التلقائية الأخرى يعملان بأمان.';
    }
    return 'لا توجد صلاحية كافية في Firestore لهذا الحساب — راجع صلاحيات المستخدم أو سجل بحساب المطور.';
  }
  if (code.includes('popup-closed-by-user')) {
    return 'تم إغلاق نافذة تسجيل الدخول قبل إتمام المصادقة.';
  }
  if (code.includes('unauthorized-domain')) {
    return 'النطاق الحالي غير مضاف في Authorized Domains بمشروع Firebase — يمكن المتابعة بالوضع المحلي أو إضافة النطاق.';
  }
  return `تعذر تنفيذ عملية Firestore (${operationType}): ${msg || code || 'خطأ اتصال غير متوقع'}`;
}

export function handleFirestoreError(error, operationType, path, { rethrow = false, silent = false } = {}) {
  const errMsg = error instanceof Error ? error.message : String(error || 'Unknown Firestore error');
  const errInfo = {
    error: errMsg,
    code: error?.code || '',
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: (auth.currentUser?.providerData || []).map((provider) => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL,
      })),
    },
  };

  console.error('Firestore Error:', JSON.stringify(errInfo));
  const arMsg = formatArabicFirestoreError(error, operationType);
  firestoreRuntime.lastError = errMsg;
  firestoreRuntime.lastErrorAr = arMsg;
  if (errMsg.includes('Missing or insufficient permissions') && !auth.currentUser) {
    firestoreRuntime.authRequiredForSync = true;
  }
  if (!silent) {
    recordSystemError('Firestore', arMsg, `${operationType} @ ${path}`);
  }
  notifyRuntimeListeners();

  if (rethrow) {
    throw new Error(JSON.stringify(errInfo));
  }
  return { ok: false, error: errMsg, messageAr: arMsg, errInfo };
}

export async function testFirestoreConnection() {
  if (typeof window === 'undefined') return getFirestoreRuntimeSnapshot();
  try {
    await ensureAutoAuth();
    await getDocs(query(collection(db, CASES_COLLECTION), limit(1)));
    firestoreRuntime.connectionChecked = true;
    firestoreRuntime.serverReachable = true;
    firestoreRuntime.offlineDetected = false;
    firestoreRuntime.authRequiredForSync = false;
    firestoreRuntime.lastError = '';
    firestoreRuntime.lastErrorAr = '';
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error || '');
    const code = String(error?.code || '').toLowerCase();
    firestoreRuntime.connectionChecked = true;
    if (msg.includes('the client is offline') || code.includes('unavailable')) {
      firestoreRuntime.serverReachable = false;
      firestoreRuntime.offlineDetected = true;
      firestoreRuntime.lastErrorAr =
        'الجهاز غير متصل بخادم Firestore حالياً — يعمل التطبيق بالبيانات المحلية والذاكرة المزدوجة تلقائياً.';
      handleFirestoreError(error, OperationType.LIST, CASES_COLLECTION, { silent: true });
    } else if (code.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
      firestoreRuntime.serverReachable = true;
      firestoreRuntime.offlineDetected = false;
      firestoreRuntime.authRequiredForSync = !auth.currentUser;
      firestoreRuntime.lastErrorAr = auth.currentUser
        ? 'تم الاتصال بخادم Firestore، تحقق من قواعد الأمان (Security Rules) لمجموعة cases في لوحة Firebase.'
        : 'خادم Firestore جاهز ومتصل — فعّل Anonymous / Email Auth في Firebase Console لإتمام المزامنة التلقائية.';
    } else {
      firestoreRuntime.serverReachable = false;
      handleFirestoreError(error, OperationType.LIST, CASES_COLLECTION, { silent: true });
    }
  }
  notifyRuntimeListeners();
  return getFirestoreRuntimeSnapshot();
}

export async function signInFirestoreWithGoogle() {
  try {
    const res = await signInWithPopup(auth, googleProvider);
    firestoreRuntime.authRequiredForSync = false;
    firestoreRuntime.lastError = '';
    firestoreRuntime.lastErrorAr = '';
    notifyRuntimeListeners();
    return { ok: true, user: res.user };
  } catch (error) {
    return handleFirestoreError(error, OperationType.WRITE, 'auth/google-signin');
  }
}

export async function signOutFirestore() {
  try {
    await signOut(auth);
    notifyRuntimeListeners();
    return { ok: true };
  } catch (error) {
    return handleFirestoreError(error, OperationType.WRITE, 'auth/signout');
  }
}

export async function ensureFirestoreUserProfile(user, roleHint = 'branch', branchKey = '') {
  if (!user?.uid) return { ok: false, skipped: true };
  const isOwner =
    String(user.email || '').toLowerCase() === DEVELOPER_OWNER_EMAIL.toLowerCase() &&
    Boolean(user.emailVerified);
  try {
    if (isOwner) {
      await setDoc(
        doc(db, 'admins', user.uid),
        {
          uid: user.uid,
          email: user.email || DEVELOPER_OWNER_EMAIL,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
    const safeRole = isOwner ? 'developer' : roleHint === 'branch' ? 'branch' : 'branch';
    await setDoc(
      doc(db, 'users', user.uid),
      {
        uid: user.uid,
        email: user.email || 'user@kadroon.local',
        displayName: String(user.displayName || DEVELOPER_DISPLAY_NAME).slice(0, 120),
        role: safeRole,
        ...(branchKey ? { branchKey: normalizeBranchName(branchKey).slice(0, 100) } : {}),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return { ok: true };
  } catch (error) {
    return handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`, { silent: true });
  }
}

function buildValidBranchPayload(rec, actorName = DEVELOPER_DISPLAY_NAME) {
  const user = auth.currentUser;
  const branchKey = normalizeBranchName(rec?.branchKey || rec?.branch || 'الابعاديه').slice(0, 100);
  const displayName = String(rec?.displayName || branchKey).trim().slice(0, 120) || branchKey;
  const username = String(rec?.username || 'branch_user').trim().slice(0, 80) || 'branch_user';
  const password = String(rec?.password || 'Kdr#2026').trim().slice(0, 80) || 'Kdr#2026';
  const allowedTypes = [
    'branch',
    'central',
    'central_mohamed_salah',
    'central_nesreen_riad',
    'developer',
    'trial',
    'reports',
    'field',
  ];
  const editionType = allowedTypes.includes(rec?.editionType) ? rec.editionType : 'branch';
  const activeDevices = Array.isArray(rec?.activeDevices)
    ? rec.activeDevices.slice(0, 50).map((d) => ({
        deviceId: String(d?.deviceId || '').slice(0, 64),
        label: String(d?.label || 'جهاز مفعل').slice(0, 100),
        activatedAt: String(d?.activatedAt || new Date().toISOString()).slice(0, 64),
      }))
    : [];
  const revokedDeviceIds = Array.isArray(rec?.revokedDeviceIds)
    ? rec.revokedDeviceIds.slice(0, 100).map((id) => String(id || '').slice(0, 64)).filter(Boolean)
    : [];

  return {
    branchKey,
    displayName,
    username,
    password,
    editionType,
    holderName: String(rec?.holderName || '').slice(0, 120),
    activeDevices,
    revokedDeviceIds,
    ...(rec?.lastBuildId ? { lastBuildId: String(rec.lastBuildId).slice(0, 80) } : {}),
    ...(rec?.lastLaunchUrl ? { lastLaunchUrl: String(rec.lastLaunchUrl).slice(0, 1500) } : {}),
    ownerUid: user?.uid || '',
    ownerEmail: user?.email || '',
    updatedBy: String(actorName || user?.displayName || DEVELOPER_DISPLAY_NAME).slice(0, 100),
    updatedAt: serverTimestamp(),
  };
}

export async function syncBranchRecordToFirestore(branchRec, actorName = DEVELOPER_DISPLAY_NAME) {
  if (!auth.currentUser) {
    return { ok: false, reason: 'auth_required' };
  }
  const docId = sanitizeFirestoreDocId(branchRec?.docId || branchRec?.branchKey || branchRec?.displayName);
  const path = `branches/${docId}`;
  try {
    const payload = buildValidBranchPayload(branchRec, actorName);
    await setDoc(doc(db, 'branches', docId), payload, { merge: true });
    firestoreRuntime.lastSyncAt = new Date().toLocaleTimeString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    firestoreRuntime.serverReachable = true;
    firestoreRuntime.lastError = '';
    firestoreRuntime.lastErrorAr = '';
    notifyRuntimeListeners();
    return { ok: true, docId };
  } catch (error) {
    return handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncAllBranchesToFirestore(branchList, actorName = DEVELOPER_DISPLAY_NAME) {
  if (!auth.currentUser) {
    return { ok: false, reason: 'auth_required', synced: 0 };
  }
  const list = Array.isArray(branchList) ? branchList : [];
  let synced = 0;
  let lastFail = null;
  for (const b of list) {
    const res = await syncBranchRecordToFirestore(b, actorName);
    if (res.ok) synced += 1;
    else lastFail = res;
  }
  return { ok: synced === list.length && list.length > 0, synced, total: list.length, lastFail };
}

export async function loadBranchesFromFirestore() {
  if (!auth.currentUser) {
    return { ok: false, reason: 'auth_required', branches: [] };
  }
  try {
    const snap = await getDocs(query(collection(db, 'branches'), limit(50)));
    const branches = snap.docs.map((d) => {
      const data = d.data() || {};
      return {
        docId: d.id,
        branchKey: normalizeBranchName(data.branchKey || d.id),
        displayName: String(data.displayName || data.branchKey || d.id),
        username: String(data.username || ''),
        password: String(data.password || ''),
        editionType: String(data.editionType || 'branch'),
        holderName: String(data.holderName || ''),
        activeDevices: Array.isArray(data.activeDevices) ? data.activeDevices : [],
        revokedDeviceIds: Array.isArray(data.revokedDeviceIds) ? data.revokedDeviceIds : [],
        lastBuildId: String(data.lastBuildId || ''),
        lastLaunchUrl: String(data.lastLaunchUrl || ''),
        updatedBy: String(data.updatedBy || 'Firestore'),
        updatedAtMs: data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Date.now(),
      };
    });
    firestoreRuntime.serverReachable = true;
    notifyRuntimeListeners();
    return { ok: true, branches };
  } catch (error) {
    return handleFirestoreError(error, OperationType.LIST, 'branches');
  }
}

export async function syncGeneratedBuildToFirestore(buildRec) {
  if (!auth.currentUser || !buildRec?.id) {
    return { ok: false, reason: 'auth_required' };
  }
  const safeId = String(buildRec.id).replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 80);
  const path = `generatedBuilds/${safeId}`;
  try {
    await setDoc(
      doc(db, 'generatedBuilds', safeId),
      {
        id: safeId,
        editionType: String(buildRec.editionType || 'branch').slice(0, 60),
        branch: normalizeBranchName(buildRec.branch || 'الابعاديه').slice(0, 100),
        title: String(buildRec.title || 'نسخة مولدة').slice(0, 160),
        holderName: String(buildRec.holderName || '').slice(0, 120),
        issuedBy: String(buildRec.issuedBy || DEVELOPER_DISPLAY_NAME).slice(0, 100),
        startTab: String(buildRec.startTab || 'auto').slice(0, 60),
        autoCloud: Boolean(buildRec.autoCloud),
        lockBranch: Boolean(buildRec.lockBranch),
        editionLocked: Boolean(buildRec.editionLocked),
        launchUrl: String(buildRec.launchUrl || '').slice(0, 1500),
        ownerUid: auth.currentUser.uid,
        createdAt: String(buildRec.createdAt || '').slice(0, 60),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return { ok: true, id: safeId };
  } catch (error) {
    return handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncAppCollectionToFirestore(collectionName, value, actorName = DEVELOPER_DISPLAY_NAME) {
  if (!auth.currentUser) {
    return { ok: false, reason: 'auth_required' };
  }
  const safeName = String(collectionName || '').replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 80);
  if (!safeName) return { ok: false, reason: 'invalid_collection' };
  const path = `appData/${safeName}`;
  try {
    const payloadJson = JSON.stringify(value ?? []);
    if (payloadJson.length > 880000) {
      return { ok: false, reason: 'payload_too_large' };
    }
    const itemCount = Array.isArray(value) ? value.length : 1;
    await setDoc(
      doc(db, 'appData', safeName),
      {
        collectionName: safeName,
        payloadJson,
        itemCount,
        revisionMs: Date.now(),
        ownerUid: auth.currentUser.uid,
        updatedBy: String(actorName || auth.currentUser.displayName || DEVELOPER_DISPLAY_NAME).slice(0, 100),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    firestoreRuntime.lastSyncAt = new Date().toLocaleTimeString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    notifyRuntimeListeners();
    return { ok: true };
  } catch (error) {
    return handleFirestoreError(error, OperationType.WRITE, path, { silent: true });
  }
}

export async function loadAppCollectionsFromFirestore() {
  if (!auth.currentUser) {
    return { ok: false, reason: 'auth_required', collections: {} };
  }
  try {
    const snap = await getDocs(query(collection(db, 'appData'), limit(35)));
    const collections = {};
    snap.docs.forEach((d) => {
      const data = d.data() || {};
      if (data.collectionName && typeof data.payloadJson === 'string') {
        try {
          collections[data.collectionName] = {
            data: JSON.parse(data.payloadJson),
            revisionMs: Number(data.revisionMs) || 0,
          };
        } catch {
          // تجاهل JSON تالف
        }
      }
    });
    return { ok: true, collections };
  } catch (error) {
    return handleFirestoreError(error, OperationType.LIST, 'appData', { silent: true });
  }
}

/** @param {((user: any) => any) | null} [onAuthenticatedSyncCallback] */
export function initFirestoreAuthObserver(onAuthenticatedSyncCallback = null) {
  if (typeof window === 'undefined') return () => {};
  ensureAutoAuth().finally(() => {
    testFirestoreConnection();
  });
  return onAuthStateChanged(auth, async (user) => {
    firestoreRuntime.authReady = true;
    firestoreRuntime.user = user || null;
    firestoreRuntime.isAdminEmail = Boolean(
      user?.email &&
        user.email.toLowerCase() === DEVELOPER_OWNER_EMAIL.toLowerCase() &&
        user.emailVerified
    );
    if (user) {
      firestoreRuntime.authRequiredForSync = false;
      firestoreRuntime.lastError = '';
      firestoreRuntime.lastErrorAr = '';
      if (!user.isAnonymous) {
        await ensureFirestoreUserProfile(user);
      }
      if (typeof onAuthenticatedSyncCallback === 'function') {
        try {
          await onAuthenticatedSyncCallback(user);
        } catch {}
      }
    }
    notifyRuntimeListeners();
  });
}
