import { getTodayISO } from '../config/branches-and-cloud.js';
import {
  initCloudSyncEngine,
  registerCloudSyncEngineGlobals,
  renderSparkQuotaPanels,
  runIncrementalCloudPull,
  runIncrementalCloudSync,
  trackSparkUsage,
} from '../core/cloud-sync-engine.js';
import {
  deleteCaseFromFirestore,
  ensureAutoAuth,
  getFirestoreRuntimeSnapshot,
  initFirestoreAuthObserver,
  loadAppCollectionsFromFirestore,
  loadBranchesFromFirestore,
  loadCasesFromFirestore,
  registerWithEmail,
  saveCaseToFirestore,
  signInAnonymousSession,
  signInFirestoreWithGoogle,
  signInWithEmail,
  signOutFirestore,
  subscribeCasesFromFirestore,
  subscribeFirestoreRuntime,
  syncAllBranchesToFirestore,
  syncAppCollectionToFirestore,
  syncBranchRecordToFirestore,
  syncCasesCollectionToFirestore,
  syncGeneratedBuildToFirestore,
  verifyCloudCasesConnection,
} from '../core/firebase-firestore.js';
import { registerPaginationGlobals } from '../core/pagination.js';
import {
  autoConnectCloudOnBoot,
  closeTopMostModal,
  hydrateDualStorageBoot,
  loadCasesDirectFromFirestore,
  mergeCasesFromFirestoreCollection,
  mergeRemoteBranchAccounts,
  registerCloudEngineBridge,
  registerFirestoreBridge,
  registerRefreshCallback,
  registerStorageGlobals,
  renderFirebaseStatusPanels,
  saveAll,
  state,
  syncNowCloud,
  updateCloudUI,
} from '../core/state-and-storage.js';
import { applyThemeConfig, registerThemeGlobals } from '../core/theme-engine.js';
import {
  ensureActiveCaseSchedulesHorizon,
  registerCaseAppointmentsGlobals,
} from '../core/smart-case-scheduler.js';
import { registerNationalIdGlobals, updateCodeField } from '../core/national-id.js';
import {
  registerCasesGlobals,
  renderCustomFields,
  renderSpecialtyBoxesAndAssignments,
  updateStatusNote,
} from '../modules/cases.js';
import { registerEventsGlobals, renderEventCustom, updateSelects } from '../modules/events.js';
import {
  previewScheduleConflictUI,
  registerSchedulesAndStaffGlobals,
  renderStaffSpecialtiesCheckboxes,
  toggleScheduleCaseField,
} from '../modules/schedules-and-staff.js';
import { registerReportsAndExportGlobals } from '../modules/reports-and-export.js';
import { registerArabicUtilsGlobals } from '../core/arabic-utils.js';
import {
  applyEditionConfig,
  clearQuickSearch,
  loadWorkHoursUI,
  refreshAllModules,
  registerBranchHubGlobals,
  renderSystemBannerStatus,
  showSectionSubTab,
  syncFullscreenButtonsUI,
  syncTopbarHeightVar,
  updateGeneratorBranchVisibility,
} from '../modules/branch-hub-and-generator.js';

function renderStartupErrorFallback(err: unknown) {
  const banner = document.getElementById('firestoreSystemBanner');
  if (banner) {
    banner.style.display = 'block';
    banner.className = 'card warning-box';
    const msg = err instanceof Error ? err.message : String(err || 'خطأ غير متوقع أثناء التهيئة');
    banner.innerHTML = `<b>⚠️ تعذر إكمال بعض خطوات التهيئة التلقائية:</b> ${msg} — تم تفعيل الوضع المحلي الآمن تلقائياً.`;
  }
}

function bootstrapApp() {
  if ((window as unknown as { __APP_BOOTSTRAPPED__?: boolean }).__APP_BOOTSTRAPPED__) return;
  (window as unknown as { __APP_BOOTSTRAPPED__?: boolean }).__APP_BOOTSTRAPPED__ = true;

  try {
    // ربط محرك المزامنة التفاضلية ومراقب الحصة بنواة التخزين المزدوج
    registerCloudEngineBridge({
      runIncrementalCloudSync,
      runIncrementalCloudPull,
      trackSparkUsage,
      renderSparkQuotaPanels,
    });

    // ربط عميل Firebase Firestore والمصادقة الحقيقي بنواة التخزين وإدارة الفروع ومجموعة الحالات
    registerFirestoreBridge({
      syncBranchRecordToFirestore,
      syncAllBranchesToFirestore,
      loadBranchesFromFirestore,
      syncGeneratedBuildToFirestore,
      syncAppCollectionToFirestore,
      loadAppCollectionsFromFirestore,
      saveCaseToFirestore,
      syncCasesCollectionToFirestore,
      deleteCaseFromFirestore,
      loadCasesFromFirestore,
      subscribeCasesFromFirestore,
      ensureAutoAuth,
      signInWithEmail,
      registerWithEmail,
      signInAnonymousSession,
      verifyCloudCasesConnection,
      signInFirestoreWithGoogle,
      signOutFirestore,
      getFirestoreRuntimeSnapshot,
    });
    (window as unknown as { __syncGeneratedBuildToFirestore?: typeof syncGeneratedBuildToFirestore }).__syncGeneratedBuildToFirestore =
      syncGeneratedBuildToFirestore;

    // تطبيق محرك المظهر والتصميم فوراً قبل الرسم الأول
    applyThemeConfig();

    // تسجيل كافة الدوال العامة في النطاق العام لضمان عمل جميع الأزرار والتفاعلات دون أي ReferenceError
    registerArabicUtilsGlobals();
    registerThemeGlobals();
    registerStorageGlobals();
    registerPaginationGlobals();
    registerCloudSyncEngineGlobals();
    registerNationalIdGlobals();
    registerCasesGlobals();
    registerCaseAppointmentsGlobals();
    registerEventsGlobals();
    registerSchedulesAndStaffGlobals();
    registerReportsAndExportGlobals();
    registerBranchHubGlobals();

    registerRefreshCallback(refreshAllModules);

    // تهيئة الحقول الأولية وتاريخ التقرير الافتراضي
    const repDate = document.getElementById('reportPeriodDate') as HTMLInputElement | null;
    if (repDate && !repDate.value) repDate.value = getTodayISO();

    updateCodeField();
    updateStatusNote();
    renderCustomFields();
    renderEventCustom();
    renderSpecialtyBoxesAndAssignments([]);
    renderStaffSpecialtiesCheckboxes([]);
    toggleScheduleCaseField();
    updateGeneratorBranchVisibility();
    loadWorkHoursUI();
    updateSelects();

    // التشغيل المباشر الفوري للنسخة المفعّلة (فرع -> حالات الفرع، مطور -> نسخة المطور، مركزية -> الإدارة المركزية)
    const hasExplicitUrlEdition =
      window.location.search.includes('edition=') || window.location.hash.includes('edition=');
    const savedEdType = state.editionConfig?.editionType || 'central';
    const shouldAutoOpenStartTab =
      hasExplicitUrlEdition ||
      savedEdType === 'branch' ||
      savedEdType === 'developer' ||
      savedEdType === 'central_mohamed_salah' ||
      savedEdType === 'central_nesreen_riad';
    applyEditionConfig(state.editionConfig, shouldAutoOpenStartTab);

    // عرض كافة البيانات واللوحات وتهيئة التبويبات الفرعية للأقسام
    refreshAllModules();
    syncTopbarHeightVar();
    window.addEventListener('resize', syncTopbarHeightVar);
    document.addEventListener('fullscreenchange', syncFullscreenButtonsUI);
    previewScheduleConflictUI();
    if (!shouldAutoOpenStartTab) {
      Object.entries(state.sectionSubTabs || {}).forEach(([secId, subId]) => {
        showSectionSubTab(secId, subId);
      });
    }

    // إغلاق نتائج البحث السريع عند الضغط خارجها + تفعيل الفتح بملء الشاشة عند الضغط على أي بطاقة أو تقرير
    document.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const wrap = document.querySelector('.quick-search-wrap');
      if (wrap && target && !wrap.contains(target)) {
        clearQuickSearch();
      }
      if (!target) return;

      const selectedText = window.getSelection?.()?.toString().trim();
      if (selectedText) return;

      if (
        target.closest(
          'button, a, input, select, textarea, label, .row-btns, .inline-edit-panel, .pv-tabs-bar, .weekday-chips, [data-no-card-open]'
        )
      ) {
        return;
      }

      const reportBox = target.closest('#reportPreview') as HTMLElement | null;
      if (reportBox && reportBox.innerHTML.trim()) {
        const win = window as unknown as { openCurrentReportFullscreen?: () => void };
        if (typeof win.openCurrentReportFullscreen === 'function') {
          win.openCurrentReportFullscreen();
          return;
        }
      }

      const card = target.closest('.case-card, .schedule-rule-card, .service-flow-card, .branch-hub-card');
      if (card) {
        const primaryTrigger = card.querySelector(
          '[data-open-fullscreen], .link-name-btn, button[onclick*="view"], button[onclick*="openBranchModal"], button[onclick*="openArchived"], button[onclick*="openExportHistoryModal"], button[onclick*="selectCaseServiceForSchedule"]'
        ) as HTMLButtonElement | null;
        if (primaryTrigger) {
          primaryTrigger.click();
        }
      }
    });

    // مراقبة الاتصال بالإنترنت للمزامنة التلقائية الفورية ودمج الطابور المحلي دون فقد أو تكرار
    window.addEventListener('online', () => {
      updateCloudUI();
      renderSystemBannerStatus();
      if (state.cloudConfig.enabled && state.cloudConfig.dbUrl && !state.quotaFallbackActive) {
        syncNowCloud(false);
      }
    });
    window.addEventListener('offline', () => {
      updateCloudUI();
      renderSystemBannerStatus();
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        clearQuickSearch();
        if (closeTopMostModal()) return;
        document.getElementById('branchDrawer')?.classList.remove('open');
        document.getElementById('drawerBackdrop')?.classList.remove('open');
      }
    });

    // تشغيل الاتصال التلقائي بـ Firestore & Firebase عند البدء بدون حجب واجهة المستخدم
    subscribeFirestoreRuntime(() => {
      updateCloudUI();
      renderFirebaseStatusPanels();
      renderSystemBannerStatus();
    });

    initFirestoreAuthObserver(async () => {
      await loadCasesDirectFromFirestore({ merge: true });

      const winRef = window as unknown as { __unsubscribeCasesSnapshot?: () => void };
      if (!winRef.__unsubscribeCasesSnapshot) {
        winRef.__unsubscribeCasesSnapshot = subscribeCasesFromFirestore(
          (remoteCases) => {
            const mergeRes = mergeCasesFromFirestoreCollection(remoteCases);
            if (mergeRes.changed) {
              saveAll(false, ['cases'], { force: true });
              refreshAllModules();
            }
          },
          { maxDocs: 500 }
        );
      }

      const brRes = (await loadBranchesFromFirestore()) as {
        ok?: boolean;
        branches?: Array<Record<string, unknown>>;
      };
      if (brRes?.ok && Array.isArray(brRes.branches) && brRes.branches.length > 0) {
        if (mergeRemoteBranchAccounts(brRes.branches)) {
          saveAll(false, ['branchAccounts'], { force: true });
          refreshAllModules();
        }
      } else if (brRes?.ok && Array.isArray(brRes.branches) && brRes.branches.length === 0) {
        await syncAllBranchesToFirestore(state.branchAccounts, state.editionConfig?.holderName || 'أسامة الصماد');
      }
    });

    autoConnectCloudOnBoot();
    hydrateDualStorageBoot()
      .then(() => {
        if (ensureActiveCaseSchedulesHorizon()) {
          refreshAllModules();
        }
        loadCasesDirectFromFirestore({ merge: true }).catch(() => {});
        initCloudSyncEngine();
      })
      .catch((err) => {
        renderStartupErrorFallback(err);
      });
  } catch (err) {
    renderStartupErrorFallback(err);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapApp);
} else {
  bootstrapApp();
}
