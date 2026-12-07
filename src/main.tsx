import { getTodayISO } from '../config/branches-and-cloud.js';
import {
  initCloudSyncEngine,
  registerCloudSyncEngineGlobals,
  renderSparkQuotaPanels,
  runIncrementalCloudPull,
  runIncrementalCloudSync,
  trackSparkUsage,
} from '../core/cloud-sync-engine.js';
import { registerPaginationGlobals } from '../core/pagination.js';
import {
  autoConnectCloudOnBoot,
  hydrateDualStorageBoot,
  registerCloudEngineBridge,
  registerRefreshCallback,
  registerStorageGlobals,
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
  showSectionSubTab,
  syncTopbarHeightVar,
  updateGeneratorBranchVisibility,
} from '../modules/branch-hub-and-generator.js';

function bootstrapApp() {
  if ((window as unknown as { __APP_BOOTSTRAPPED__?: boolean }).__APP_BOOTSTRAPPED__) return;
  (window as unknown as { __APP_BOOTSTRAPPED__?: boolean }).__APP_BOOTSTRAPPED__ = true;

  // ربط محرك المزامنة التفاضلية ومراقب الحصة بنواة التخزين المزدوج
  registerCloudEngineBridge({
    runIncrementalCloudSync,
    runIncrementalCloudPull,
    trackSparkUsage,
    renderSparkQuotaPanels,
  });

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

  // تطبيق إعدادات النسخة المولدة (دخول تلقائي دون باسورد + ربط سحابي تلقائي)
  const shouldAutoOpenStartTab =
    window.location.search.includes('edition=') || window.location.hash.includes('edition=');
  applyEditionConfig(state.editionConfig, shouldAutoOpenStartTab);

  // عرض كافة البيانات واللوحات وتهيئة التبويبات الفرعية للأقسام
  refreshAllModules();
  syncTopbarHeightVar();
  window.addEventListener('resize', syncTopbarHeightVar);
  previewScheduleConflictUI();
  Object.entries(state.sectionSubTabs || {}).forEach(([secId, subId]) => {
    showSectionSubTab(secId, subId);
  });

  // إغلاق نتائج البحث السريع عند الضغط خارجها
  document.addEventListener('click', (e) => {
    const wrap = document.querySelector('.quick-search-wrap');
    if (wrap && !wrap.contains(e.target as Node)) {
      clearQuickSearch();
    }
  });

  // مراقبة الاتصال بالإنترنت للمزامنة التلقائية الفورية ودمج الطابور المحلي دون فقد أو تكرار
  window.addEventListener('online', () => {
    updateCloudUI();
    if (state.cloudConfig.enabled && state.cloudConfig.dbUrl && !state.quotaFallbackActive) {
      syncNowCloud(false);
    }
  });
  window.addEventListener('offline', () => {
    updateCloudUI();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      clearQuickSearch();
      document.getElementById('modalCase')?.classList.remove('open');
      document.getElementById('modalCloud')?.classList.remove('open');
      document.getElementById('modalCloudMaintenance')?.classList.remove('open');
      document.getElementById('branchDrawer')?.classList.remove('open');
      document.getElementById('drawerBackdrop')?.classList.remove('open');
    }
  });

  autoConnectCloudOnBoot();
  hydrateDualStorageBoot().then(() => {
    if (ensureActiveCaseSchedulesHorizon()) {
      refreshAllModules();
    }
    initCloudSyncEngine();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapApp);
} else {
  bootstrapApp();
}
