// Import the functions you need from the SDKs you need
import { initializeApp, getApp, getApps } from "firebase/app";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
  limit,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import {
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  GoogleAuthProvider,
  signInWithPopup,
} from "firebase/auth";

// Your web app's Firebase configuration
export const firebaseConfig = {
  apiKey: "AIzaSyAjiJ2RI_jim5jlv0TUguAFkK_wK8g-RgU",
  authDomain: "kadroon-behira.firebaseapp.com",
  projectId: "kadroon-behira",
  storageBucket: "kadroon-behira.firebasestorage.app",
  messagingSenderId: "446072637283",
  appId: "1:446072637283:web:2eb0996a82af686bd07556",
};

export const CASES_COLLECTION = "cases";

// Initialize Firebase (safe singleton)
export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);

let pendingAutoAuthPromise = null;
let initialAuthResolved = false;

function updateCasesCloudStatus(patch = {}) {
  if (typeof window === "undefined") return;
  const prev = window.__FIREBASE_CASES_STATUS__ || {};
  window.__FIREBASE_CASES_STATUS__ = {
    projectId: firebaseConfig.projectId,
    collection: CASES_COLLECTION,
    authReady: initialAuthResolved,
    signedIn: Boolean(auth.currentUser),
    uid: auth.currentUser?.uid || "",
    email: auth.currentUser?.email || "",
    isAnonymous: Boolean(auth.currentUser?.isAnonymous),
    ...prev,
    ...patch,
    updatedAtIso: new Date().toISOString(),
  };
}

/**
 * Wait briefly for Firebase Auth persistence to restore an existing user
 * (Email/Password or Google) before falling back to Anonymous auth.
 * @param {number} [timeoutMs]
 */
export function waitForInitialAuthState(timeoutMs = 1500) {
  if (auth.currentUser || initialAuthResolved) {
    initialAuthResolved = true;
    return Promise.resolve(auth.currentUser);
  }
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      initialAuthResolved = true;
      try {
        unsub();
      } catch {}
      resolve(auth.currentUser || null);
    }, timeoutMs);

    const unsub = onAuthStateChanged(auth, (user) => {
      if (settled) return;
      settled = true;
      initialAuthResolved = true;
      clearTimeout(timer);
      try {
        unsub();
      } catch {}
      resolve(user || null);
    });
  });
}

/**
 * Ensures any activated device/branch connects automatically on startup:
 * keeps existing Email/Password or Google session, otherwise signs in anonymously.
 */
export async function ensureAutoAuth() {
  if (auth.currentUser) {
    updateCasesCloudStatus({
      authReady: true,
      signedIn: true,
      uid: auth.currentUser.uid,
      email: auth.currentUser.email || "",
      isAnonymous: Boolean(auth.currentUser.isAnonymous),
    });
    return {
      ok: true,
      user: auth.currentUser,
      mode: auth.currentUser.isAnonymous ? "anonymous" : "authenticated",
    };
  }

  if (pendingAutoAuthPromise) {
    return pendingAutoAuthPromise;
  }

  pendingAutoAuthPromise = (async () => {
    try {
      const restored = await waitForInitialAuthState(1500);
      if (restored) {
        updateCasesCloudStatus({
          authReady: true,
          signedIn: true,
          uid: restored.uid,
          email: restored.email || "",
          isAnonymous: Boolean(restored.isAnonymous),
          authError: "",
        });
        return {
          ok: true,
          user: restored,
          mode: restored.isAnonymous ? "anonymous" : "authenticated",
        };
      }

      const cred = await signInAnonymously(auth);
      updateCasesCloudStatus({
        authReady: true,
        signedIn: true,
        uid: cred.user?.uid || "",
        email: cred.user?.email || "",
        isAnonymous: true,
        authError: "",
      });
      return { ok: true, user: cred.user, mode: "anonymous" };
    } catch (error) {
      const code = String(error?.code || "");
      const message = error instanceof Error ? error.message : String(error || "Auth failed");
      updateCasesCloudStatus({
        authReady: true,
        signedIn: Boolean(auth.currentUser),
        authError: message,
        authErrorCode: code,
      });
      return { ok: false, code, error: message };
    } finally {
      pendingAutoAuthPromise = null;
    }
  })();

  return pendingAutoAuthPromise;
}

/**
 * Sign in with Email and Password.
 * @param {string} email
 * @param {string} password
 */
export async function signInWithEmail(email, password) {
  const cleanEmail = String(email || "").trim();
  const cleanPassword = String(password || "");
  if (!cleanEmail || !cleanPassword) {
    return { ok: false, code: "auth/invalid-input", error: "البريد الإلكتروني وكلمة المرور مطلوبان" };
  }
  try {
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, cleanPassword);
    updateCasesCloudStatus({
      authReady: true,
      signedIn: true,
      uid: cred.user?.uid || "",
      email: cred.user?.email || cleanEmail,
      isAnonymous: false,
      authError: "",
    });
    return { ok: true, user: cred.user };
  } catch (error) {
    const code = String(error?.code || "");
    const message = error instanceof Error ? error.message : String(error || "Sign in failed");
    return { ok: false, code, error: message };
  }
}

/**
 * Create a new account with Email and Password.
 * @param {string} email
 * @param {string} password
 */
export async function registerWithEmail(email, password) {
  const cleanEmail = String(email || "").trim();
  const cleanPassword = String(password || "");
  if (!cleanEmail || !cleanPassword) {
    return { ok: false, code: "auth/invalid-input", error: "البريد الإلكتروني وكلمة المرور مطلوبان" };
  }
  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, cleanPassword);
    updateCasesCloudStatus({
      authReady: true,
      signedIn: true,
      uid: cred.user?.uid || "",
      email: cred.user?.email || cleanEmail,
      isAnonymous: false,
      authError: "",
    });
    return { ok: true, user: cred.user };
  } catch (error) {
    const code = String(error?.code || "");
    const message = error instanceof Error ? error.message : String(error || "Registration failed");
    return { ok: false, code, error: message };
  }
}

/**
 * Explicit Anonymous sign-in helper.
 */
export async function signInAnonymousSession() {
  try {
    const cred = await signInAnonymously(auth);
    updateCasesCloudStatus({
      authReady: true,
      signedIn: true,
      uid: cred.user?.uid || "",
      email: "",
      isAnonymous: true,
      authError: "",
    });
    return { ok: true, user: cred.user };
  } catch (error) {
    const code = String(error?.code || "");
    const message = error instanceof Error ? error.message : String(error || "Anonymous auth failed");
    return { ok: false, code, error: message };
  }
}

export async function signOutFirebase() {
  try {
    await signOut(auth);
    updateCasesCloudStatus({ signedIn: false, uid: "", email: "", isAnonymous: false });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      code: String(error?.code || ""),
      error: error instanceof Error ? error.message : String(error || "Sign out failed"),
    };
  }
}

/**
 * Sanitizes a case code into a safe Firestore document ID.
 * @param {string} code
 */
export function sanitizeCaseDocId(code) {
  const cleaned = String(code || "")
    .trim()
    .replace(/[\/#?\[\]]+/g, "_")
    .replace(/^\.+$/, "case_doc");
  return cleaned.slice(0, 180);
}

/**
 * Prepares a plain JSON-safe Firestore payload for a case record.
 * @param {Record<string, any>} caseObj
 */
export function buildFirestoreCasePayload(caseObj) {
  const clone = JSON.parse(JSON.stringify(caseObj || {}));
  const code = String(clone.code || "").trim();
  const updatedAtMs = Number(clone.updatedAtMs) || Date.now();
  return {
    ...clone,
    code,
    updatedAtDisplay: typeof clone.updatedAt === "string" ? clone.updatedAt : "",
    updatedAtMs,
    cloudProjectId: firebaseConfig.projectId,
    syncedUid: auth.currentUser?.uid || "",
    updatedAt: serverTimestamp(),
  };
}

/**
 * Saves a single case document into Firestore `cases` collection (`cases/{code}`).
 * @param {Record<string, any>} caseObj
 */
export async function saveCaseToFirestore(caseObj) {
  if (!caseObj || !caseObj.code) {
    return { ok: false, reason: "missing_case_code" };
  }
  const docId = sanitizeCaseDocId(caseObj.code);
  if (!docId) {
    return { ok: false, reason: "invalid_case_doc_id" };
  }
  try {
    await ensureAutoAuth();
    const payload = buildFirestoreCasePayload(caseObj);
    await setDoc(doc(db, CASES_COLLECTION, docId), payload, { merge: true });
    updateCasesCloudStatus({
      connected: true,
      lastWriteAt: new Date().toLocaleTimeString("ar-EG"),
      lastError: "",
    });
    return { ok: true, docId, code: caseObj.code };
  } catch (error) {
    const code = String(error?.code || "");
    const message = error instanceof Error ? error.message : String(error || "Failed to save case");
    updateCasesCloudStatus({ lastError: message, lastErrorCode: code });
    return { ok: false, code, error: message };
  }
}

/**
 * Writes multiple cases into Firestore `cases` collection using batches (up to 400 per batch).
 * @param {Array<Record<string, any>>} casesList
 */
export async function syncCasesCollectionToFirestore(casesList) {
  const list = Array.isArray(casesList) ? casesList.filter((c) => c && c.code) : [];
  if (!list.length) {
    return { ok: true, synced: 0, total: 0 };
  }
  try {
    await ensureAutoAuth();
    let synced = 0;
    const CHUNK_SIZE = 400;
    for (let i = 0; i < list.length; i += CHUNK_SIZE) {
      const chunk = list.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      chunk.forEach((c) => {
        const docId = sanitizeCaseDocId(c.code);
        if (!docId) return;
        batch.set(doc(db, CASES_COLLECTION, docId), buildFirestoreCasePayload(c), { merge: true });
        synced += 1;
      });
      await batch.commit();
    }
    updateCasesCloudStatus({
      connected: true,
      casesCount: synced,
      lastWriteAt: new Date().toLocaleTimeString("ar-EG"),
      lastError: "",
    });
    return { ok: true, synced, total: list.length };
  } catch (error) {
    const code = String(error?.code || "");
    const message = error instanceof Error ? error.message : String(error || "Batch case sync failed");
    updateCasesCloudStatus({ lastError: message, lastErrorCode: code });
    return { ok: false, code, error: message, synced: 0, total: list.length };
  }
}

/**
 * Deletes a case document from Firestore `cases` collection.
 * @param {string} caseCode
 */
export async function deleteCaseFromFirestore(caseCode) {
  const docId = sanitizeCaseDocId(caseCode);
  if (!docId) return { ok: false, reason: "invalid_case_doc_id" };
  try {
    await ensureAutoAuth();
    await deleteDoc(doc(db, CASES_COLLECTION, docId));
    updateCasesCloudStatus({
      connected: true,
      lastWriteAt: new Date().toLocaleTimeString("ar-EG"),
      lastError: "",
    });
    return { ok: true, docId };
  } catch (error) {
    const code = String(error?.code || "");
    const message = error instanceof Error ? error.message : String(error || "Delete case failed");
    updateCasesCloudStatus({ lastError: message, lastErrorCode: code });
    return { ok: false, code, error: message };
  }
}

/**
 * Normalizes a Firestore document snapshot into the app's case record shape.
 * @param {any} docSnap
 */
function normalizeCaseDocSnapshot(docSnap) {
  const data = docSnap.data() || {};
  const { updatedAt, cloudProjectId, syncedUid, ...rest } = data;
  let updatedAtMs = Number(rest.updatedAtMs) || 0;
  if (!updatedAtMs && updatedAt && typeof updatedAt.toMillis === "function") {
    updatedAtMs = updatedAt.toMillis();
  }
  const updatedAtDisplay =
    typeof updatedAt === "string"
      ? updatedAt
      : updatedAt && typeof updatedAt.toDate === "function"
        ? updatedAt.toDate().toLocaleDateString("ar-EG")
        : rest.updatedAtDisplay || "";
  return {
    ...rest,
    code: String(rest.code || docSnap.id),
    updatedAt: typeof rest.updatedAt === "string" ? rest.updatedAt : updatedAtDisplay,
    updatedAtMs,
  };
}

/**
 * Reads all cases (bounded) from Firestore `cases` collection.
 * @param {number} [maxDocs]
 */
export async function loadCasesFromFirestore(maxDocs = 500) {
  try {
    await ensureAutoAuth();
    const snap = await getDocs(query(collection(db, CASES_COLLECTION), limit(maxDocs)));
    const cases = snap.docs
      .map((d) => normalizeCaseDocSnapshot(d))
      .filter((c) => Boolean(c.code))
      .sort((a, b) => (Number(b.updatedAtMs) || 0) - (Number(a.updatedAtMs) || 0));

    updateCasesCloudStatus({
      connected: true,
      casesCount: cases.length,
      lastReadAt: new Date().toLocaleTimeString("ar-EG"),
      lastError: "",
    });
    return { ok: true, cases };
  } catch (error) {
    const code = String(error?.code || "");
    const message = error instanceof Error ? error.message : String(error || "Load cases failed");
    updateCasesCloudStatus({
      connected: false,
      lastError: message,
      lastErrorCode: code,
    });
    return { ok: false, code, error: message, cases: [] };
  }
}

/**
 * Subscribes to real-time updates on Firestore `cases` collection.
 * @param {(cases: Array<Record<string, any>>) => void} onCasesUpdate
 * @param {{ maxDocs?: number; onError?: (err: any) => void }} [options]
 */
export function subscribeCasesFromFirestore(onCasesUpdate, options = {}) {
  const maxDocs = Number(options?.maxDocs) || 500;
  const onError = typeof options?.onError === "function" ? options.onError : null;
  if (typeof onCasesUpdate !== "function") return () => {};

  const q = query(collection(db, CASES_COLLECTION), limit(maxDocs));
  return onSnapshot(
    q,
    (snap) => {
      const cases = snap.docs
        .map((d) => normalizeCaseDocSnapshot(d))
        .filter((c) => Boolean(c.code))
        .sort((a, b) => (Number(b.updatedAtMs) || 0) - (Number(a.updatedAtMs) || 0));
      updateCasesCloudStatus({
        connected: true,
        casesCount: cases.length,
        lastReadAt: new Date().toLocaleTimeString("ar-EG"),
        lastError: "",
      });
      onCasesUpdate(cases);
    },
    (error) => {
      const code = String(error?.code || "");
      const message = error instanceof Error ? error.message : String(error || "Snapshot error");
      updateCasesCloudStatus({ lastError: message, lastErrorCode: code });
      if (onError) onError(error);
    }
  );
}

/**
 * Reads a single case document from Firestore `cases` collection by case code.
 * @param {string} caseCode
 */
export async function getCaseFromFirestore(caseCode) {
  const docId = sanitizeCaseDocId(caseCode);
  if (!docId) return { ok: false, reason: "invalid_case_doc_id", caseData: null };
  try {
    await ensureAutoAuth();
    const snap = await getDoc(doc(db, CASES_COLLECTION, docId));
    if (!snap.exists()) return { ok: true, exists: false, caseData: null };
    return { ok: true, exists: true, caseData: normalizeCaseDocSnapshot(snap) };
  } catch (error) {
    return {
      ok: false,
      code: String(error?.code || ""),
      error: error instanceof Error ? error.message : String(error || "Get case failed"),
      caseData: null,
    };
  }
}

/**
 * Verifies cloud connection (Auto Auth + Firestore `cases` collection read).
 */
export async function verifyCloudCasesConnection() {
  const authRes = await ensureAutoAuth();
  const readRes = await loadCasesFromFirestore(50);
  const status = {
    ok: Boolean(readRes.ok),
    projectId: firebaseConfig.projectId,
    authOk: Boolean(authRes.ok || auth.currentUser),
    authMode: auth.currentUser ? (auth.currentUser.isAnonymous ? "anonymous" : "email_or_oauth") : "none",
    uid: auth.currentUser?.uid || "",
    email: auth.currentUser?.email || "",
    casesCount: readRes.cases?.length || 0,
    authError: authRes.error || "",
    firestoreError: readRes.error || "",
    firestoreErrorCode: readRes.code || "",
  };
  updateCasesCloudStatus(status);
  return status;
}

if (typeof window !== "undefined") {
  updateCasesCloudStatus({});
  window.__KADROON_FIREBASE__ = {
    app,
    db,
    auth,
    firebaseConfig,
    CASES_COLLECTION,
    ensureAutoAuth,
    signInWithEmail,
    registerWithEmail,
    signInAnonymousSession,
    signOutFirebase,
    saveCaseToFirestore,
    syncCasesCollectionToFirestore,
    deleteCaseFromFirestore,
    loadCasesFromFirestore,
    getCaseFromFirestore,
    subscribeCasesFromFirestore,
    verifyCloudCasesConnection,
  };
}

export {
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signInAnonymously,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
};
