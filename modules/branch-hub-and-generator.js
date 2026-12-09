import {
  APP_NAME,
  COPYRIGHT_TEXT,
  DEFAULT_EDITION_CONFIG,
  DEFAULT_WORK_HOURS_ENTRY,
  DEVELOPER_DISPLAY_NAME,
  DEVELOPER_MASTER_PASSCODE,
  OFFICIAL_BRANCHES,
  ORG_TITLE,
  WORK_DAYS_LIST,
  createDefaultWorkHoursConfig,
  generateStrongBranchPassword,
  getAllBranches,
  getCurrentDeviceLabel,
  getEditableBranches,
  getOrCreateDeviceId,
  getTodayISO,
  isOfficialBranch,
  normalizeBranchName,
  sanitizeFirestoreDocId,
} from '../config/branches-and-cloud.js';
import { exportWorkbookXlsx, normalizeArabicComparable, safeCopyText, triggerSafeBlobDownload } from '../core/arabic-utils.js';
import { renderErrorLogPanels, renderSparkQuotaPanels } from '../core/cloud-sync-engine.js';
import { updateCodeField } from '../core/national-id.js';
import {
  getPaginatedSlice,
  observePaginationSentinels,
  registerPaginationRender,
  renderPaginationControlsHtml,
} from '../core/pagination.js';
import {
  autoConnectCloudOnBoot,
  canAccessBranch,
  configureModalActions,
  dedupByKey,
  esc,
  filterByBranchAccess,
  getBranchDisplayName,
  getEffectiveWorkHours,
  getRestrictedBranch,
  getSaveLocationText,
  inspectFirebaseReadiness,
  isCurrentDeviceRevoked,
  notifyExported,
  notifySaved,
  openModal,
  recordExportHistory,
  renderFirebaseStatusPanels,
  saveAll,
  showToast,
  state,
  syncAllBranchesNow,
  syncBranchRecordNow,
  syncNowCloud,
} from '../core/state-and-storage.js';
import { applyThemeConfig, syncThemeControlsUI } from '../core/theme-engine.js';
import {
  dedupDatedSchedules,
  isValidActiveParentRule,
  isValidExistingCase,
  renderCaseAppointmentsTab,
} from '../core/smart-case-scheduler.js';
import { editCase, renderCases, renderSpecialtyBoxesAndAssignments, viewCase } from './cases.js';
import { renderAttendance, renderEventPrep, renderEvents, renderGiftsList, updateSelects, viewEventModal } from './events.js';
import { generateReport, renderArchiveModule } from './reports-and-export.js';
import {
  editStaff,
  previewScheduleConflictUI,
  renderSchedules,
  renderSpecialistWorkspace,
  renderStaff,
  renderStaffSpecialtiesCheckboxes,
  renderTodaySessions,
  viewScheduleModal,
  viewStaffModal,
} from './schedules-and-staff.js';

function getBranchStats(branchName) {
  const norm = normalizeBranchName(branchName);
  const bCases = state.cases.filter((c) => normalizeBranchName(c.branch) === norm);
  const bSch = dedupDatedSchedules(
    state.schedules.filter(
      (s) =>
        normalizeBranchName(s.branch) === norm &&
        (!s.ruleId || isValidActiveParentRule(s.ruleId)) &&
        (s.scope !== 'case' || !s.caseCode || isValidExistingCase(s.caseCode))
    )
  );
  const bStaff = state.staff.filter((s) => normalizeBranchName(s.branch) === norm);
  const bEvents = state.events.filter((e) => normalizeBranchName(e.branch) === norm);
  const bCodes = new Set(bCases.map((c) => c.code));
  const bGifts = state.gifts.filter((g) => bCodes.has(g.caseCode));

  return {
    branch: norm,
    bCases,
    bSch,
    bStaff,
    bEvents,
    total: bCases.length,
    active: bCases.filter((c) => c.status === 'نشطة').length,
    wait: bCases.filter((c) => c.status === 'انتظار').length,
    cut: bCases.filter((c) => c.status === 'منقطع').length,
    done: bCases.filter((c) => c.status === 'انهى برامجه').length,
    giftsCount: bGifts.filter((g) => (g.giftReceived || '').includes('استلم')).length,
    mealsCount: bGifts.filter((g) => (g.mealReceived || '').includes('استلم')).length,
  };
}

export function syncTopbarHeightVar() {
  if (typeof document === 'undefined') return;
  const bar = document.querySelector('.topbar');
  if (!bar) return;
  const h = Math.max(48, Math.ceil(bar.getBoundingClientRect().height || 56));
  document.documentElement.style.setProperty('--topbar-h', `${h}px`);
}

export function applyDesktopSidebarCollapsedState(collapsed) {
  if (typeof document === 'undefined') return;
  const shell = document.getElementById('appShell');
  const btn = document.getElementById('desktopSidebarToggleBtn');
  if (shell) shell.classList.toggle('sidebar-collapsed', Boolean(collapsed));
  if (btn) btn.textContent = collapsed ? '☰ إظهار القائمة' : '✕ طي القائمة';
}

export function toggleDesktopSidebarCollapse(forceState = null) {
  const shell = document.getElementById('appShell');
  const next =
    typeof forceState === 'boolean'
      ? forceState
      : !(shell ? shell.classList.contains('sidebar-collapsed') : false);
  applyDesktopSidebarCollapsedState(next);
  try {
    localStorage.setItem('kadroon_sidebar_collapsed', next ? '1' : '0');
  } catch {}
}

export function toggleSidebarIconOnlyMode(forceVal = null) {
  if (typeof document === 'undefined') return;
  const shell = document.getElementById('appShell');
  if (!shell) return;
  const next =
    typeof forceVal === 'boolean' ? forceVal : !shell.classList.contains('sidebar-icon-only');
  shell.classList.toggle('sidebar-icon-only', next);
  const btn = document.getElementById('sidebarIconOnlyBtn');
  if (btn) btn.textContent = next ? '↔️ عرض كامل' : '🗗 أيقونة فقط';
  try {
    localStorage.setItem('kadroon_sidebar_icon_only', next ? '1' : '0');
  } catch {}
}

const DEFAULT_OPEN_SIDEBAR_GROUPS = ['grp-home', 'grp-quick-add', 'grp-cases'];

export function toggleSidebarGroup(groupId, forceOpen = null) {
  if (typeof document === 'undefined') return;
  const grp = document.querySelector(`.sidebar-acc-group[data-group-id="${groupId}"]`);
  if (!grp) return;
  const isCurrentlyCollapsed = grp.getAttribute('data-collapsed') === 'true';
  const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : isCurrentlyCollapsed;
  grp.setAttribute('data-collapsed', nextOpen ? 'false' : 'true');
  const headBtn = grp.querySelector('.sidebar-acc-head');
  if (headBtn) headBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');

  try {
    const map = {};
    document.querySelectorAll('.sidebar-acc-group[data-group-id]').forEach((el) => {
      const id = el.getAttribute('data-group-id');
      if (id) map[id] = el.getAttribute('data-collapsed') !== 'true';
    });
    localStorage.setItem('kadroon_sidebar_groups_v1', JSON.stringify(map));
  } catch {}
}

export function initSidebarAccordionState() {
  if (typeof document === 'undefined') return;
  let savedMap = null;
  try {
    const raw = localStorage.getItem('kadroon_sidebar_groups_v1');
    if (raw) savedMap = JSON.parse(raw);
  } catch {}
  document.querySelectorAll('.sidebar-acc-group[data-group-id]').forEach((el) => {
    const id = el.getAttribute('data-group-id') || '';
    const shouldOpen =
      savedMap && typeof savedMap[id] === 'boolean'
        ? savedMap[id]
        : DEFAULT_OPEN_SIDEBAR_GROUPS.includes(id);
    el.setAttribute('data-collapsed', shouldOpen ? 'false' : 'true');
    const headBtn = el.querySelector('.sidebar-acc-head');
    if (headBtn) headBtn.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
  });
  try {
    const iconOnly = localStorage.getItem('kadroon_sidebar_icon_only') === '1';
    if (iconOnly) toggleSidebarIconOnlyMode(true);
  } catch {}
}

export function syncFullscreenButtonsUI() {
  if (typeof document === 'undefined') return;
  const active = Boolean(document.fullscreenElement);
  document.querySelectorAll('[data-fullscreen-btn]').forEach((btn) => {
    btn.textContent = active ? '🗗 إنهاء ملء الشاشة (F11)' : '⛶ ملء الشاشة (F11)';
  });
}

export async function toggleAppFullscreen() {
  if (typeof document === 'undefined') return;
  try {
    if (!document.fullscreenElement) {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      } else {
        showToast('💡 اضغط F11 من لوحة المفاتيح لتفعيل وضع ملء الشاشة');
      }
    } else if (document.exitFullscreen) {
      await document.exitFullscreen();
    }
  } catch {
    showToast('💡 يمكنك التبديل لوضع ملء الشاشة بالضغط على F11');
  }
  syncFullscreenButtonsUI();
}

export function cycleQuickFontSize() {
  const sizes = ['14.5px', '16px', '17.5px', '19px'];
  const labels = {
    '14.5px': 'خط مضغوط',
    '16px': 'خط قياسي',
    '17.5px': 'خط كبير',
    '19px': 'خط عريض',
  };
  const current = state.themeConfig?.fontSize || '16px';
  const idx = sizes.indexOf(current);
  const next = sizes[(idx + 1) % sizes.length];
  applyThemeConfig({ fontSize: next });
  try {
    localStorage.setItem('casefile_theme_cfg', JSON.stringify(state.themeConfig));
  } catch {}
  saveAll(false, ['themeConfig']);
  document.querySelectorAll('[data-quick-font-btn]').forEach((btn) => {
    btn.textContent = `T ${labels[next] || 'حجم الخط'}`;
  });
  showToast(`🔠 تم ضبط حجم الخط إلى: ${labels[next] || next}`);
}

export function toggleBranchDrawer(open) {
  const dr = document.getElementById('branchDrawer');
  const bd = document.getElementById('drawerBackdrop');
  if (!dr || !bd) return;
  if (open) {
    renderSidebarBranches();
    dr.classList.add('open');
    bd.classList.add('open');
  } else {
    dr.classList.remove('open');
    bd.classList.remove('open');
  }
}

export function renderSidebarBranches() {
  const el = document.getElementById('sidebarBranchesList');
  if (!el) return;
  const restricted = getRestrictedBranch();
  const branchesToShow = restricted ? [restricted] : getEditableBranches();

  el.innerHTML = branchesToShow
    .map((b) => {
      const s = getBranchStats(b);
      const disp = getBranchDisplayName(b);
      const activeCls = state.currentSelectedBranch === b ? 'active' : '';
      return `<div class="branch-item ${activeCls}" onclick="selectBranch('${esc(b)}')">
      <div>
        <div>🏢 فرع ${esc(disp)}</div>
        <div class="branch-meta">حالات: ${s.total} | مواعيد: ${s.bSch.length} | موظفون: ${s.bStaff.length}</div>
      </div>
      <span class="nav-tag">فتح</span>
    </div>`;
    })
    .join('');
}

export function selectBranch(branchName) {
  const norm = normalizeBranchName(branchName);
  if (!canAccessBranch(norm)) {
    showToast(`🔒 هذه النسخة مخصصة ومؤمنة لفرع (${getRestrictedBranch()}) فقط`);
    return;
  }
  state.currentSelectedBranch = norm;
  toggleBranchDrawer(false);
  document.querySelectorAll('.sidebar-nav-btn').forEach((b) => b.classList.remove('active'));

  [
    'sec-today',
    'sec-case',
    'sec-central',
    'sec-events',
    'sec-schedules',
    'sec-staff',
    'sec-reports',
    'sec-archive',
    'sec-generator',
    'sec-developer',
    'sec-export',
  ].forEach((s) => {
    const e = document.getElementById(s);
    if (e) e.style.display = 'none';
  });

  const secBranch = document.getElementById('sec-branch');
  if (secBranch) secBranch.style.display = 'block';
  const titleEl = document.getElementById('branchPageTitle');
  if (titleEl) titleEl.textContent = `🏢 فرع: ${state.currentSelectedBranch}`;
  const heroScopeEl = document.getElementById('heroBranchScopeBadge');
  if (heroScopeEl) heroScopeEl.textContent = `🏢 فرع ${state.currentSelectedBranch}`;
  showBranchSubTab('bt-overview');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function showBranchSubTab(subTab) {
  registerPaginationRender('branchView', () => showBranchSubTab(state.currentBranchSubTab || 'bt-overview'));
  state.currentBranchSubTab = subTab;
  ['bt-overview', 'bt-cases', 'bt-schedules', 'bt-staff', 'bt-events', 'bt-reports'].forEach((t) => {
    const btn = document.getElementById(`btn-${t}`);
    if (btn) btn.classList.toggle('active', t === subTab);
  });

  const stats = getBranchStats(state.currentSelectedBranch);
  const wrap = document.getElementById('branchSubTabContent');
  if (!wrap) return;

  if (subTab === 'bt-overview') {
    const wh = getEffectiveWorkHours(stats.branch);
    wrap.innerHTML = `
      <div class="stat tabular-nums" style="margin-top:10px">
        <button type="button" class="stat-btn" onclick="openBranchMetricModal('${esc(stats.branch)}','total')"><b>${stats.total}</b>حالات الفرع</button>
        <button type="button" class="stat-btn" onclick="openBranchMetricModal('${esc(stats.branch)}','active')"><b>${stats.active}</b>نشطة</button>
        <button type="button" class="stat-btn" onclick="openBranchMetricModal('${esc(stats.branch)}','wait')"><b>${stats.wait}</b>انتظار</button>
        <button type="button" class="stat-btn" onclick="openBranchMetricModal('${esc(stats.branch)}','cut')"><b>${stats.cut}</b>منقطع</button>
        <button type="button" class="stat-btn" onclick="openBranchMetricModal('${esc(stats.branch)}','done')"><b>${stats.done}</b>أنهى برامجه</button>
        <button type="button" class="stat-btn" onclick="openBranchMetricModal('${esc(stats.branch)}','schedules')"><b>${stats.bSch.length}</b>مواعيد الفرع</button>
        <button type="button" class="stat-btn" onclick="openBranchMetricModal('${esc(stats.branch)}','staff')"><b>${stats.bStaff.length}</b>موظفو الفرع</button>
        <button type="button" class="stat-btn" onclick="openBranchMetricModal('${esc(stats.branch)}','events')"><b>${stats.bEvents.length}</b>مناسبات الفرع</button>
        <button type="button" class="stat-btn" onclick="openBranchMetricModal('${esc(stats.branch)}','gifts')"><b>${stats.giftsCount}</b>هدايا</button>
        <button type="button" class="stat-btn" onclick="openBranchMetricModal('${esc(stats.branch)}','meals')"><b>${stats.mealsCount}</b>وجبات</button>
      </div>
      <div class="info-box" style="margin-top:10px">
        <b>🕒 مواعيد العمل الرسمية لفرع ${esc(stats.branch)}:</b> ${esc(wh.shiftLabel || `${wh.startTime} - ${wh.endTime}`)} · الأيام: ${esc((wh.days || []).join('، '))} · مدة الجلسة: ${wh.slotMinutes || 45} د
      </div>
      <div class="row-btns" style="margin-top:12px">
        <button type="button" class="blue" onclick="openBranchModal('${esc(stats.branch)}')">🪟 عرض تفاصيل الفرع في نافذة منبثقة</button>
        <button type="button" class="green" onclick="openCentralReport('branch','${esc(stats.branch)}')">📊 إصدار تقرير الفرع</button>
      </div>`;
  } else if (subTab === 'bt-cases') {
    const slice = getPaginatedSlice('branchView', stats.bCases, `${stats.branch}|bt-cases|${stats.bCases.length}`);
    wrap.innerHTML =
      (slice.visibleItems
        .map(
          (c) => `<div class="case-card">
          <button type="button" class="link-name-btn" onclick="viewCase('${esc(c.code)}')">${esc(c.code)} - ${esc(c.name)}</button> <span class="badge badge-green">${esc(c.status)}</span>
          <div class="meta">🩺 ${esc(c.diag)} | 📞 ${c.phone ? `<a class="inline-tel" href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'} | التقدم: ${esc(c.progress || '—')}</div>
          <div class="row-btns">
            <button type="button" class="small blue" onclick="viewCase('${esc(c.code)}')">👁️ نافذة التفاصيل</button>
            <button type="button" class="small" onclick="editCase('${esc(c.code)}')">✏️ تعديل</button>
            <button type="button" class="small green" onclick="whatsappCaseByCode('${esc(c.code)}')">💬 واتساب</button>
          </div>
        </div>`
        )
        .join('') || '<p class="muted-text">لا توجد حالات مسجلة في هذا الفرع</p>') +
      renderPaginationControlsHtml(slice);
    observePaginationSentinels();
  } else if (subTab === 'bt-schedules') {
    const slice = getPaginatedSlice('branchView', stats.bSch, `${stats.branch}|bt-schedules|${stats.bSch.length}`);
    wrap.innerHTML =
      (slice.visibleItems
        .map(
          (s) => `<div class="case-card">
          <button type="button" class="link-name-btn" onclick="viewScheduleModal('${esc(s.id)}')">📅 ${esc(s.date)} - ${esc(s.time || '')} | ${esc(s.type)}</button> <span class="badge badge-blue">${esc(s.status)}</span>
          <div class="meta">${esc(s.title || '')} ${s.caseCode ? `| الحالة: <button type="button" class="link-chip" onclick="viewCase('${esc(s.caseCode)}')">${esc(s.caseName)}</button>` : ''} | المسؤول: ${esc(s.staffName || '—')}</div>
          <button type="button" class="small blue" onclick="viewScheduleModal('${esc(s.id)}')">👁️ تفاصيل الموعد</button>
        </div>`
        )
        .join('') || '<p class="muted-text">لا توجد مواعيد مسجلة لهذا الفرع</p>') +
      renderPaginationControlsHtml(slice);
    observePaginationSentinels();
  } else if (subTab === 'bt-staff') {
    const slice = getPaginatedSlice('branchView', stats.bStaff, `${stats.branch}|bt-staff|${stats.bStaff.length}`);
    wrap.innerHTML =
      (slice.visibleItems
        .map(
          (st) => `<div class="case-card">
          ${st.seq ? `<span class="badge badge-gray">#${esc(st.seq)}</span> ` : ''}
          <button type="button" class="link-name-btn" onclick="viewStaffModal('${esc(st.id)}')">👥 ${esc(st.name)}</button> <span class="badge badge-blue">${esc(st.role)}</span>
          ${st.isBranchManager ? '<span class="badge badge-yellow">⭐ مدير فرع</span>' : ''}
          <div class="meta">${st.center ? `🏢 ${esc(st.center)} | ` : ''}🪪 ${esc(st.national || '—')} | 📞 ${st.phone ? `<a class="inline-tel" href="tel:${esc(st.phone)}">${esc(st.phone)}</a>` : 'غير مسجل'} | 🕒 ${esc(st.shift || '—')} | ${esc(st.status || '')}</div>
          <div class="row-btns">
            <button type="button" class="small blue" onclick="viewStaffModal('${esc(st.id)}')">👁️ تفاصيل الموظف</button>
            <button type="button" class="small" onclick="editStaff('${esc(st.id)}')">✏️ استكمال / تعديل</button>
          </div>
        </div>`
        )
        .join('') || '<p class="muted-text">لا يوجد موظفون مسجلون لهذا الفرع</p>') +
      renderPaginationControlsHtml(slice);
    observePaginationSentinels();
  } else if (subTab === 'bt-events') {
    const slice = getPaginatedSlice('branchView', stats.bEvents, `${stats.branch}|bt-events|${stats.bEvents.length}`);
    wrap.innerHTML =
      (slice.visibleItems
        .map(
          (ev) => `<div class="case-card">
          <button type="button" class="link-name-btn" onclick="viewEventModal('${esc(ev.id)}')">🎉 ${esc(ev.name)}</button> <span class="badge badge-purple">${esc(ev.type)}</span>
          <div class="meta">📅 ${esc(ev.date)} | 🎯 مستهدف: ${esc(ev.target || '—')}</div>
          <button type="button" class="small purple" onclick="viewEventModal('${esc(ev.id)}')">👁️ تفاصيل المناسبة</button>
        </div>`
        )
        .join('') || '<p class="muted-text">لا توجد مناسبات مسجلة لهذا الفرع</p>') +
      renderPaginationControlsHtml(slice);
    observePaginationSentinels();
  } else if (subTab === 'bt-reports') {
    const diagCounts = {};
    stats.bCases.forEach((c) => {
      const d = c.diag || 'غير محدد';
      diagCounts[d] = (diagCounts[d] || 0) + 1;
    });
    const diagSummary = Object.entries(diagCounts)
      .map(([k, v]) => `${esc(k)}: ${v}`)
      .join(' | ');
    wrap.innerHTML = `
      <div class="preview-box" style="margin-top:8px">
        <h3 style="margin-top:0">📊 تقرير فرع ${esc(stats.branch)}</h3>
        <p><b>إجمالي الحالات:</b> ${stats.total} | <b>نشطة:</b> ${stats.active} | <b>انتظار:</b> ${stats.wait} | <b>منقطع:</b> ${stats.cut} | <b>أنهى برامجه:</b> ${stats.done}<br>
        <b>المواعيد:</b> ${stats.bSch.length} | <b>الموظفون:</b> ${stats.bStaff.length} | <b>المناسبات:</b> ${stats.bEvents.length} | <b>الهدايا:</b> ${stats.giftsCount} | <b>الوجبات:</b> ${stats.mealsCount}</p>
        <p><b>توزيع التشخيصات:</b> ${diagSummary || 'لا توجد بيانات تشخيص مسجلة'}</p>
        <hr><small><b>${esc(COPYRIGHT_TEXT)}</b></small>
      </div>
      <div class="row-btns">
        <button type="button" class="green" onclick="openCentralReport('branch','${esc(stats.branch)}')">📄 فتح التقرير التفصيلي والتصدير</button>
        <button type="button" class="blue" onclick="openBranchModal('${esc(stats.branch)}')">🪟 عرض ملخص الفرع في نافذة</button>
      </div>`;
  }
}

export function openBranchModal(branchName) {
  const target = normalizeBranchName(branchName || state.currentSelectedBranch || 'الابعاديه');
  if (!canAccessBranch(target)) {
    showToast(`🔒 لا يمكن عرض بيانات خارج فرع (${getRestrictedBranch()}) في نسخة الفرع المؤمنة`);
    return;
  }
  const s = getBranchStats(target);
  state.currentModalCase = null;
  const html = `
    <div class="fs-modal-tabs-stack" data-active-pv-tab="summary">
      <div class="preview-section-card accent-teal" style="padding:10px 12px">
        <div class="preview-section-head" style="border-bottom:0;margin-bottom:4px;padding-bottom:0">
          <div>
            <h4 style="margin-bottom:4px">🏢 فرع: ${esc(s.branch)}</h4>
            <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
              <span class="badge badge-green">نشطة: ${s.active}</span>
              <span class="badge badge-blue">إجمالي: ${s.total}</span>
              <span class="badge badge-purple">الموظفون: ${s.bStaff.length}</span>
            </div>
          </div>
          <button type="button" class="small teal" onclick="closeModal('modalCase');selectBranch('${esc(s.branch)}')">📂 فتح بيانات الفرع</button>
        </div>
        <div class="tabs-inner pv-tabs-bar" style="margin:10px 0 0">
          <button type="button" class="pv-tab-btn active" data-pv-tab="summary" onclick="switchFullscreenModalTab(this,'summary')">📊 الإحصائيات والملخص</button>
          <button type="button" class="pv-tab-btn" data-pv-tab="cases" onclick="switchFullscreenModalTab(this,'cases')">📁 الحالات (${s.bCases.length})</button>
          <button type="button" class="pv-tab-btn" data-pv-tab="staff" onclick="switchFullscreenModalTab(this,'staff')">👥 الموظفون (${s.bStaff.length})</button>
        </div>
      </div>

      <div class="pv-tab-panel" data-pv-panel="summary" style="display:block">
        <div class="preview-section-card accent-blue">
          <div class="preview-section-head"><h4>📊 مؤشرات الأداء بالفرع</h4></div>
          <div class="preview-kv-grid">
            <div class="preview-kv-item"><b>إجمالي الحالات</b>${s.total} (نشطة: ${s.active} · انتظار: ${s.wait} · منقطع: ${s.cut} · أنهى: ${s.done})</div>
            <div class="preview-kv-item"><b>إجمالي المواعيد</b>${s.bSch.length} موعد مسجل</div>
            <div class="preview-kv-item"><b>إجمالي الموظفين</b>${s.bStaff.length} أخصائي وموظف</div>
            <div class="preview-kv-item"><b>المناسبات</b>${s.bEvents.length} مناسبة</div>
            <div class="preview-kv-item"><b>الهدايا والوجبات</b>${s.giftsCount} هدية / ${s.mealsCount} وجبة</div>
          </div>
        </div>
      </div>

      <div class="pv-tab-panel" data-pv-panel="cases" style="display:none">
        <div class="preview-section-card accent-teal">
          <div class="preview-section-head"><h4>📁 حالات فرع ${esc(s.branch)} (${s.bCases.length})</h4></div>
          ${
            s.bCases.length
              ? s.bCases
                  .map(
                    (c) =>
                      `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewCase('${esc(c.code)}')">${esc(c.code)} — ${esc(c.name)}</button> <span class="badge badge-green">${esc(c.status)}</span><div class="meta">🩺 ${esc(c.diag || '—')} · 📞 ${esc(c.phone || '—')}</div></div>`
                  )
                  .join('')
              : '<p class="muted-text">لا توجد حالات مسجلة بهذا الفرع</p>'
          }
        </div>
      </div>

      <div class="pv-tab-panel" data-pv-panel="staff" style="display:none">
        <div class="preview-section-card accent-purple">
          <div class="preview-section-head"><h4>👥 موظفو فرع ${esc(s.branch)} (${s.bStaff.length})</h4></div>
          ${
            s.bStaff.length
              ? s.bStaff
                  .map(
                    (st) =>
                      `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewStaffModal('${esc(st.id)}')">${esc(st.name)}</button> <span class="badge badge-blue">${esc(st.role)}</span><div class="meta">🕒 ${esc(st.shift || '—')} · 📞 ${esc(st.phone || '—')}</div></div>`
                  )
                  .join('')
              : '<p class="muted-text">لا يوجد موظفون مسجلون بهذا الفرع</p>'
          }
        </div>
      </div>
    </div>
  `;
  configureModalActions({
    title: `🏢 تفاصيل فرع: ${s.branch}`,
    html,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><h3>🏢 فرع: ${esc(s.branch)}</h3><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: false,
    editLabel: '📂 فتح الفرع',
    onEdit: () => selectBranch(s.branch),
  });
}

export function openBranchMetricModal(branchName, metric) {
  const target = normalizeBranchName(branchName || state.currentSelectedBranch || 'الابعاديه');
  if (!canAccessBranch(target)) {
    showToast(`🔒 لا يمكن عرض بيانات خارج فرع (${getRestrictedBranch()})`);
    return;
  }
  const s = getBranchStats(target);
  const bCodes = new Set(s.bCases.map((c) => c.code));
  const bGifts = state.gifts.filter((g) => bCodes.has(g.caseCode));
  state.currentModalCase = null;

  const titles = {
    total: `حالات فرع ${target} (${s.total})`,
    active: `الحالات النشطة - ${target} (${s.active})`,
    wait: `حالات الانتظار - ${target} (${s.wait})`,
    cut: `الحالات المنقطعة - ${target} (${s.cut})`,
    done: `أنهى برامجه - ${target} (${s.done})`,
    schedules: `مواعيد وجلسات ${target} (${s.bSch.length})`,
    staff: `فريق عمل ${target} (${s.bStaff.length})`,
    events: `مناسبات ${target} (${s.bEvents.length})`,
    gifts: `الهدايا الموزعة - ${target}`,
    meals: `الوجبات الموزعة - ${target}`,
  };

  let html = '';
  if (['total', 'active', 'wait', 'cut', 'done'].includes(metric)) {
    const mapSt = { active: 'نشطة', wait: 'انتظار', cut: 'منقطع', done: 'انهى برامجه' };
    const list = metric === 'total' ? s.bCases : s.bCases.filter((c) => c.status === mapSt[metric]);
    html = list.length
      ? list.map((c) => `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewCase('${esc(c.code)}')">${esc(c.code)} - ${esc(c.name)}</button> <span class="badge badge-green">${esc(c.status)}</span><div class="meta">🩺 ${esc(c.diag)} | 📞 ${esc(c.phone || '—')}</div></div>`).join('')
      : '<p class="muted-text">لا توجد حالات مطابقة.</p>';
  } else if (metric === 'schedules') {
    html = s.bSch.length
      ? s.bSch.map((sch) => `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewScheduleModal('${esc(sch.id)}')">📅 ${esc(sch.date)} ${esc(sch.time || '')} - ${esc(sch.type)}</button><div class="meta">${esc(sch.caseName || 'عام')} · ${esc(sch.staffName || '—')} · ${esc(sch.status)}</div></div>`).join('')
      : '<p class="muted-text">لا توجد مواعيد مسجلة.</p>';
  } else if (metric === 'staff') {
    html = s.bStaff.length
      ? s.bStaff.map((st) => `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewStaffModal('${esc(st.id)}')">👥 ${esc(st.name)}</button> <span class="badge badge-blue">${esc(st.role)}</span><div class="meta">🕒 ${esc(st.shift || 'غير محدد')} | 📞 ${esc(st.phone || 'غير مسجل')}</div></div>`).join('')
      : '<p class="muted-text">لا يوجد موظفون مسجلون.</p>';
  } else if (metric === 'events') {
    html = s.bEvents.length
      ? s.bEvents.map((ev) => `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewEventModal('${esc(ev.id)}')">🎉 ${esc(ev.name)}</button><div class="meta">📅 ${esc(ev.date)} | ${esc(ev.type)}</div></div>`).join('')
      : '<p class="muted-text">لا توجد مناسبات مسجلة.</p>';
  } else {
    const gList = metric === 'meals' ? bGifts.filter((g) => (g.mealReceived || '').includes('استلم')) : bGifts.filter((g) => (g.giftReceived || '').includes('استلم'));
    html = gList.length
      ? gList.map((g) => `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewCase('${esc(g.caseCode)}')">${esc(g.caseName)}</button><div class="meta">🎁 ${esc(g.giftType)} | 🍱 ${esc(g.mealType)} | ${esc(g.eventName)}</div></div>`).join('')
      : '<p class="muted-text">لا توجد بيانات توزيع.</p>';
  }

  configureModalActions({
    title: `📊 ${titles[metric] || target}`,
    html,
    showWa: false,
    onEdit: () => selectBranch(target),
  });
}

// ===== الإدارة المركزية =====
export function renderCentralHub() {
  const grid = document.getElementById('centralBranchesGrid');
  const tbody = document.getElementById('centralComparisonBody');
  const noticeEl = document.getElementById('centralIsolationNotice');
  if (!grid || !tbody) return;

  const restricted = getRestrictedBranch();
  if (noticeEl) {
    noticeEl.style.display = restricted ? 'block' : 'none';
    if (restricted) {
      noticeEl.textContent = `🔒 وضع عزل الفرع مفعّل: تعرض هذه النسخة بيانات فرع (${restricted}) فقط وتحجب بيانات الفروع الأخرى.`;
    }
  }

  const branchNames = restricted ? [restricted] : getEditableBranches();
  const branchRows = branchNames.map((b) => getBranchStats(b));
  const centralDirect = getBranchStats('الإدارة المركزية');

  grid.innerHTML = branchRows
    .map(
      (r) => `<div class="branch-hub-card">
      <div class="branch-hub-head">
        <h3><button type="button" class="link-name-btn" onclick="openBranchModal('${esc(r.branch)}')">🏢 فرع ${esc(getBranchDisplayName(r.branch))}</button></h3>
        <span class="badge badge-green">${r.active} نشطة</span>
      </div>
      <div class="branch-kpi-row tabular-nums">
        <button type="button" class="branch-kpi-cell" onclick="openBranchMetricModal('${esc(r.branch)}','total')"><b>${r.total}</b>الحالات</button>
        <button type="button" class="branch-kpi-cell" onclick="openBranchMetricModal('${esc(r.branch)}','schedules')"><b>${r.bSch.length}</b>المواعيد</button>
        <button type="button" class="branch-kpi-cell" onclick="openBranchMetricModal('${esc(r.branch)}','staff')"><b>${r.bStaff.length}</b>الموظفون</button>
      </div>
      <div class="meta" style="font-size:12px;color:var(--text-muted);margin-bottom:8px;display:flex;flex-wrap:wrap;gap:6px">
        <button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','wait')">انتظار: ${r.wait}</button>
        <button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','cut')">منقطع: ${r.cut}</button>
        <button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','done')">أنهى: ${r.done}</button>
        <button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','events')">مناسبات: ${r.bEvents.length}</button>
      </div>
      <div class="row-btns">
        <button type="button" class="small" onclick="selectBranch('${esc(r.branch)}')">📂 فتح الفرع</button>
        <button type="button" class="small blue" onclick="openBranchModal('${esc(r.branch)}')">👁️ تفاصيل</button>
        <button type="button" class="small green" onclick="openCentralReport('branch','${esc(r.branch)}')">📊 تقرير</button>
      </div>
    </div>`
    )
    .join('');

  const allTableRows = restricted ? branchRows : [...branchRows, centralDirect];
  tbody.innerHTML = allTableRows
    .map(
      (r) => `<tr>
        <td><button type="button" class="link-chip" onclick="openBranchModal('${esc(r.branch)}')"><b>${esc(r.branch)}</b></button></td>
        <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','total')">${r.total}</button></td>
        <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','active')">${r.active}</button></td>
        <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','wait')">${r.wait}</button></td>
        <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','cut')">${r.cut}</button></td>
        <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','done')">${r.done}</button></td>
        <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','schedules')">${r.bSch.length}</button></td>
        <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','staff')">${r.bStaff.length}</button></td>
        <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','events')">${r.bEvents.length}</button></td>
        <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branch)}','gifts')">${r.giftsCount} / ${r.mealsCount}</button></td>
        <td>
          <div class="row-btns" style="flex-wrap:nowrap">
            <button type="button" class="small blue" onclick="openBranchModal('${esc(r.branch)}')">👁️</button>
            <button type="button" class="small green" onclick="openCentralReport('branch','${esc(r.branch)}')">📊</button>
          </div>
        </td>
      </tr>`
    )
    .join('');

  renderDirectivesPanel();
}

export function openCentralReport(scope, branchName = 'الابعاديه') {
  const typeEl = document.getElementById('reportType');
  const brEl = document.getElementById('reportBranch');
  if (scope === 'all' && typeEl) {
    typeEl.value = 'allBranchesConsolidated';
  } else if (scope === 'branch' && typeEl) {
    typeEl.value = 'branchSingle';
    if (brEl) brEl.value = normalizeBranchName(branchName);
  }
  showMainTab('sec-reports');
  generateReport();
}

export function exportCentralComparisonExcel() {
  try {
    const branches = getRestrictedBranch() ? [getRestrictedBranch()] : getEditableBranches();
    const rows = [
      [ORG_TITLE, 'تقرير الإدارة المركزية المقارن'],
      [COPYRIGHT_TEXT],
      [],
      ['الفرع', 'إجمالي الحالات', 'نشطة', 'انتظار', 'منقطع', 'أنهى برامجه', 'المواعيد', 'الموظفون', 'المناسبات', 'الهدايا', 'الوجبات'],
      ...branches.map((b) => {
        const r = getBranchStats(b);
        return [r.branch, r.total, r.active, r.wait, r.cut, r.done, r.bSch.length, r.bStaff.length, r.bEvents.length, r.giftsCount, r.mealsCount];
      }),
    ];
    const { savedName, format } = exportWorkbookXlsx([{ name: 'مقارنة الفروع', rows }], 'مقارنة_الفروع_kadroon_البحيره.xlsx');
    recordExportHistory('تصدير مقارنة الفروع', format, savedName, branches.length);
    notifyExported(savedName, format);
  } catch (err) {
    showToast(`❌ تعذر تصدير مقارنة الفروع: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

// ===== توجيهات وتنبيهات الإدارة المركزية للفروع =====
export function sendCentralDirective() {
  const target = document.getElementById('dirTargetBranch')?.value || 'الكل';
  const priority = document.getElementById('dirPriority')?.value || 'هام';
  const title = (document.getElementById('dirTitle')?.value || '').trim();
  const message = (document.getElementById('dirMessage')?.value || '').trim();

  if (!title || !message) {
    showToast('⚠️ اكتب عنوان التوجيه ونص التنبيه أولاً');
    return;
  }

  const item = {
    id: `DIR-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    targetBranch: target === 'الكل' ? 'الكل' : normalizeBranchName(target),
    priority,
    title,
    message,
    createdAt: `${new Date().toLocaleDateString('ar-EG')} ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}`,
    isoDate: getTodayISO(),
    acks: [],
  };

  state.directives.unshift(item);
  saveAll();
  const tEl = document.getElementById('dirTitle');
  const mEl = document.getElementById('dirMessage');
  if (tEl) tEl.value = '';
  if (mEl) mEl.value = '';
  renderDirectivesPanel();
  renderAlertsBadge();
  notifySaved(`توجيه الإدارة المركزية (${title})`);
}

export function acknowledgeDirective(id) {
  const d = state.directives.find((x) => x.id === id);
  if (!d) return;
  const branchTag = getRestrictedBranch() || state.currentSelectedBranch || state.editionConfig?.branch || 'الإدارة المركزية';
  d.acks = Array.isArray(d.acks) ? d.acks : [];
  if (!d.acks.some((a) => a.branch === branchTag)) {
    d.acks.push({
      branch: branchTag,
      at: `${new Date().toLocaleDateString('ar-EG')} ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}`,
    });
  }
  saveAll();
  renderDirectivesPanel();
  renderAlertsBadge();
  notifySaved(`تأكيد اطلاع (${branchTag}) على التوجيه`);
}

export function deleteDirective(id) {
  if (!confirm('حذف هذا التوجيه؟')) return;
  state.directives = state.directives.filter((x) => x.id !== id);
  saveAll();
  renderDirectivesPanel();
  renderAlertsBadge();
  showToast('🗑️ تم حذف التوجيه');
}

export function viewDirectiveModal(id) {
  const d = state.directives.find((x) => x.id === id);
  if (!d) return;
  state.currentModalCase = null;
  const ackHtml = (d.acks || []).map((a) => `${esc(a.branch)} (${esc(a.at)})`).join(' | ') || 'لم يتم التأكيد بعد';
  const html = `
    <div class="fs-modal-tabs-stack">
      <div class="preview-section-card accent-teal">
        <div class="preview-section-head">
          <h4>📢 ${esc(d.title)}</h4>
          <span class="badge ${d.priority === 'عاجل 🔴' ? 'badge-red' : d.priority === 'هام' ? 'badge-yellow' : 'badge-blue'}">${esc(d.priority)}</span>
        </div>
        <div class="preview-kv-grid">
          <div class="preview-kv-item"><b>الموجه إلى</b>${esc(d.targetBranch)}</div>
          <div class="preview-kv-item"><b>تاريخ الإصدار</b>${esc(d.createdAt)}</div>
          <div class="preview-kv-item"><b>تم الاطلاع من</b>${ackHtml}</div>
        </div>
      </div>
      <div class="preview-section-card accent-blue">
        <div class="preview-section-head"><h4>📝 نص التوجيه</h4></div>
        <p style="white-space:pre-wrap;line-height:1.8;margin:0">${esc(d.message)}</p>
      </div>
    </div>
  `;
  configureModalActions({
    title: `📢 توجيه مركزي: ${d.title}`,
    html,
    showWa: false,
  });
}

export function renderDirectivesPanel() {
  const restricted = getRestrictedBranch();
  const visibleDirs = state.directives.filter((d) => !restricted || d.targetBranch === 'الكل' || normalizeBranchName(d.targetBranch) === restricted);

  const buildHtml = (allowDelete = false) =>
    visibleDirs
      .map((d) => {
        const badgeCls = d.priority === 'عاجل 🔴' ? 'badge-red' : d.priority === 'هام' ? 'badge-yellow' : 'badge-blue';
        const myBranch = restricted || state.currentSelectedBranch || 'الإدارة المركزية';
        const ackedByMe = (d.acks || []).some((a) => a.branch === myBranch);
        return `<div class="case-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <button type="button" class="link-name-btn" onclick="viewDirectiveModal('${esc(d.id)}')">📢 ${esc(d.title)}</button>
            <span class="badge ${badgeCls}">${esc(d.priority)} · ${esc(d.targetBranch)}</span>
          </div>
          <div class="meta">${esc(d.message)}</div>
          <div class="meta">📅 ${esc(d.createdAt)} | ✅ مؤكد الاطلاع (${(d.acks || []).length}): ${esc((d.acks || []).map((a) => a.branch).join('، ') || 'لا يوجد')}</div>
          <div class="row-btns">
            ${!ackedByMe ? `<button type="button" class="small green" onclick="acknowledgeDirective('${esc(d.id)}')">✅ تأكيد الاطلاع</button>` : '<span class="badge badge-green">تم الاطلاع ✅</span>'}
            <button type="button" class="small blue" onclick="viewDirectiveModal('${esc(d.id)}')">👁️ عرض</button>
            ${allowDelete ? `<button type="button" class="small red" onclick="deleteDirective('${esc(d.id)}')">🗑️ حذف</button>` : ''}
          </div>
        </div>`;
      })
      .join('') || '<p class="muted-text">لا توجد تعليمات أو توجيهات مرسلة حالياً.</p>';

  const todayDirEl = document.getElementById('directivesList');
  if (todayDirEl) todayDirEl.innerHTML = buildHtml(false);
  const centralDirEl = document.getElementById('centralDirectivesList');
  if (centralDirEl) centralDirEl.innerHTML = buildHtml(true);
}

// ===== تنبيهات تلقائية لاستكمال البيانات الناقصة (دون تأليف أي بيانات) =====
export function getIncompleteAlerts() {
  const alerts = [];
  if (state.appSettings?.showIncompleteAlerts === false) return alerts;

  const visibleCases = filterByBranchAccess(state.cases);
  visibleCases.forEach((c) => {
    const missing = [];
    if (!c.national || String(c.national).length !== 14) missing.push('الرقم القومي (14 رقم)');
    if (!c.birth) missing.push('تاريخ الميلاد');
    if (!c.guardian) missing.push('اسم ولي الأمر');
    if (!c.address) missing.push('العنوان');
    if (!c.services) missing.push('الخدمات المطلوبة');
    if (missing.length) {
      alerts.push({
        kind: 'case',
        id: c.code,
        title: `${c.code} - ${c.name}`,
        branch: c.branch,
        missing,
        phone: c.phone || '',
      });
    }
  });

  const visibleStaff = filterByBranchAccess(state.staff);
  visibleStaff.forEach((st) => {
    const missing = [];
    if (!st.phone) missing.push('رقم الهاتف');
    if (!st.national || !/^[0-9]{14}$/.test(String(st.national))) missing.push('الرقم القومي (14 رقم صحيح)');
    if (!st.shift) missing.push('مواعيد العمل / الشفت');
    if (missing.length) {
      alerts.push({
        kind: 'staff',
        id: st.id,
        title: `${st.name} (${st.role})`,
        branch: st.branch,
        missing,
        phone: st.phone || '',
      });
    }
  });

  return dedupByKey(alerts, (a) => `${a.kind}::${a.id}`);
}

export function jumpToFixCase(code) {
  editCase(code);
}

export function jumpToFixStaff(id) {
  editStaff(id);
}

export function renderIncompleteAlerts() {
  const container = document.getElementById('incompleteAlertsList');
  const countBadge = document.getElementById('incompleteAlertsCount');
  const tabCountBadge = document.getElementById('incompleteAlertsTabCount');
  const alerts = getIncompleteAlerts();
  if (countBadge) countBadge.textContent = String(alerts.length);
  if (tabCountBadge) tabCountBadge.textContent = String(alerts.length);
  if (!container) return;

  container.innerHTML =
    alerts
      .map((al) => {
        const isCase = al.kind === 'case';
        return `<div class="case-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <button type="button" class="link-name-btn" onclick="${isCase ? `viewCase('${esc(al.id)}')` : `viewStaffModal('${esc(al.id)}')`}">
              ${isCase ? '📁 حالة:' : '👥 موظف:'} ${esc(al.title)}
            </button>
            <button type="button" class="link-chip" onclick="openBranchModal('${esc(al.branch)}')">📍 ${esc(al.branch)}</button>
          </div>
          <div class="meta">⚠️ <b>حقول ناقصة تحتاج استكمال:</b> ${esc(al.missing.join(' · '))}</div>
          <div class="row-btns">
            <button type="button" class="small orange" onclick="${isCase ? `jumpToFixCase('${esc(al.id)}')` : `jumpToFixStaff('${esc(al.id)}')`}">✏️ استكمال الآن</button>
            ${al.phone ? `<button type="button" class="small green" onclick="openDirectWhatsApp('${esc(al.phone)}', 'برجاء استكمال البيانات الناقصة بمركز قادرون باختلاف')">💬 واتساب</button>` : ''}
            ${al.phone ? `<button type="button" class="small blue" onclick="window.location.href='tel:${esc(al.phone)}'">📞 اتصال</button>` : ''}
          </div>
        </div>`;
      })
      .join('') || '<p class="muted-text">✅ جميع السجلات المسجلة مكتملة البيانات الأساسية حالياً.</p>';
}

export function renderAlertsBadge() {
  const badge = document.getElementById('navTodayAlertBadge');
  const topbarBadge = document.getElementById('topbarAlertBadgeCount');
  const today = getTodayISO();
  const schCount = filterByBranchAccess(state.schedules).filter((s) => s.date === today).length;
  const incompleteCount = getIncompleteAlerts().length;
  const restricted = getRestrictedBranch();
  const dirCount = state.directives.filter((d) => {
    if (restricted && d.targetBranch !== 'الكل' && normalizeBranchName(d.targetBranch) !== restricted) return false;
    const myBranch = restricted || state.currentSelectedBranch || 'الإدارة المركزية';
    return !(d.acks || []).some((a) => a.branch === myBranch);
  }).length;

  const total = schCount + incompleteCount + dirCount;
  if (badge) {
    badge.textContent = total > 0 ? String(total) : '';
    badge.style.display = total > 0 ? 'inline-block' : 'none';
  }
  if (topbarBadge) {
    topbarBadge.textContent = String(total);
  }
}

const dashboardCardTabsState = {
  cases: 'all',
  schedules: 'today',
  staff: 'all',
  branches: 'branches',
};

export function setDashboardCardTab(cardKey, tabKey) {
  dashboardCardTabsState[cardKey] = tabKey;
  renderDashboardCompactOverview();
}

export function renderDashboardCompactOverview() {
  const host = document.getElementById('dashboardCompactCardsGrid');
  if (!host) return;

  const today = getTodayISO();
  const vCases = dedupByKey(filterByBranchAccess(state.cases), (c) => c.code);
  const vSch = dedupDatedSchedules(
    filterByBranchAccess((state.schedules || []).filter((s) => !s.ruleId || isValidActiveParentRule(s.ruleId, s.date || '')))
  );
  const vStaff = dedupByKey(filterByBranchAccess(state.staff), (s) => s.id);
  const vEvents = dedupByKey(filterByBranchAccess(state.events), (e) => e.id);
  const alerts = getIncompleteAlerts();

  // 1. الحالات
  const cTab = dashboardCardTabsState.cases || 'all';
  const cFiltered =
    cTab === 'active'
      ? vCases.filter((c) => c.status === 'نشطة')
      : cTab === 'wait'
        ? vCases.filter((c) => c.status === 'انتظار')
        : cTab === 'cut'
          ? vCases.filter((c) => c.status === 'منقطع')
          : vCases;

  // 2. المواعيد
  const sTab = dashboardCardTabsState.schedules || 'today';
  const sFiltered =
    sTab === 'today'
      ? vSch.filter((s) => s.date === today)
      : sTab === 'upcoming'
        ? vSch.filter((s) => s.date && s.date > today && !(s.status || '').includes('ملغي'))
        : vSch.filter((s) => (s.status || '').includes('مجدول'));

  // 3. الأخصائيون
  const stTab = dashboardCardTabsState.staff || 'all';
  const stFiltered =
    stTab === 'working'
      ? vStaff.filter((s) => (s.status || '').includes('على رأس العمل'))
      : stTab === 'specialists'
        ? vStaff.filter((s) => Array.isArray(s.specialties) && s.specialties.length > 0)
        : vStaff;

  // 4. الفروع والمناسبات والتنبيهات
  const bTab = dashboardCardTabsState.branches || 'branches';
  const branchesList = getRestrictedBranch() ? [getRestrictedBranch()] : getEditableBranches();

  const renderCaseRows = () =>
    cFiltered.length
      ? cFiltered
          .slice(0, 3)
          .map(
            (c) => `<div class="dash-mini-row">
              <button type="button" class="link-name-btn" onclick="viewCase('${esc(c.code)}')">${esc(c.name)}</button>
              <span class="badge ${c.status === 'نشطة' ? 'badge-green' : c.status === 'منقطع' ? 'badge-red' : 'badge-yellow'}">${esc(c.status)}</span>
            </div>`
          )
          .join('')
      : '<div class="dash-mini-empty">لا توجد حالات مطابقة</div>';

  const renderScheduleRows = () =>
    sFiltered.length
      ? sFiltered
          .slice(0, 3)
          .map(
            (s) => `<div class="dash-mini-row">
              <button type="button" class="link-name-btn" onclick="viewScheduleModal('${esc(s.id)}')">${esc(s.time || s.date)} — ${esc(s.caseName || s.title || s.type)}</button>
              <span class="badge badge-blue">${esc(s.date)}</span>
            </div>`
          )
          .join('')
      : '<div class="dash-mini-empty">لا توجد مواعيد في هذا النطاق</div>';

  const renderStaffRows = () =>
    stFiltered.length
      ? stFiltered
          .slice(0, 3)
          .map(
            (st) => `<div class="dash-mini-row">
              <button type="button" class="link-name-btn" onclick="viewStaffModal('${esc(st.id)}')">${esc(st.name)}</button>
              <span class="badge badge-purple">${esc(normalizeBranchName(st.branch))}</span>
            </div>`
          )
          .join('')
      : '<div class="dash-mini-empty">لا يوجد أخصائيون مطابقون</div>';

  const renderBranchOrEventRows = () => {
    if (bTab === 'events') {
      return vEvents.length
        ? vEvents
            .slice(0, 3)
            .map(
              (ev) => `<div class="dash-mini-row">
                <button type="button" class="link-name-btn" onclick="viewEventModal('${esc(ev.id)}')">${esc(ev.name)}</button>
                <span class="badge badge-blue">${esc(ev.date || '—')}</span>
              </div>`
            )
            .join('')
        : '<div class="dash-mini-empty">لا توجد مناسبات مسجلة</div>';
    }
    if (bTab === 'alerts') {
      return alerts.length
        ? alerts
            .slice(0, 3)
            .map(
              (al) => `<div class="dash-mini-row">
                <button type="button" class="link-name-btn" onclick="${al.kind === 'case' ? `jumpToFixCase('${esc(al.id)}')` : `jumpToFixStaff('${esc(al.id)}')`}">${esc(al.title)}</button>
                <span class="badge badge-yellow">${al.missing.length} ناقص</span>
              </div>`
            )
            .join('')
        : '<div class="dash-mini-empty">✅ جميع البيانات مكتملة</div>';
    }
    return branchesList
      .slice(0, 4)
      .map((b) => {
        const st = getBranchStats(b);
        return `<div class="dash-mini-row">
          <button type="button" class="link-name-btn" onclick="openBranchModal('${esc(b)}')">🏢 ${esc(getBranchDisplayName(b))}</button>
          <span class="badge badge-green">${st.total} حالة · ${st.bSch.length} موعد</span>
        </div>`;
      })
      .join('');
  };

  host.innerHTML = `
    <div class="dash-compact-card accent-card-purple">
      <div class="dash-compact-head">
        <h4>📁 الحالات (${vCases.length})</h4>
        <button type="button" class="link-chip" onclick="showMainTab('sec-case');showSectionSubTab('sec-case','sc-list')">الكل ↗</button>
      </div>
      <div class="dash-mini-tabs">
        <button type="button" class="dash-mini-tab ${cTab === 'all' ? 'active' : ''}" onclick="setDashboardCardTab('cases','all')">الكل (${vCases.length})</button>
        <button type="button" class="dash-mini-tab ${cTab === 'active' ? 'active' : ''}" onclick="setDashboardCardTab('cases','active')">نشطة (${vCases.filter((c) => c.status === 'نشطة').length})</button>
        <button type="button" class="dash-mini-tab ${cTab === 'wait' ? 'active' : ''}" onclick="setDashboardCardTab('cases','wait')">انتظار (${vCases.filter((c) => c.status === 'انتظار').length})</button>
        <button type="button" class="dash-mini-tab ${cTab === 'cut' ? 'active' : ''}" onclick="setDashboardCardTab('cases','cut')">منقطع (${vCases.filter((c) => c.status === 'منقطع').length})</button>
      </div>
      <div class="dash-mini-list">${renderCaseRows()}</div>
    </div>

    <div class="dash-compact-card accent-card-blue">
      <div class="dash-compact-head">
        <h4>🗓️ المواعيد (${vSch.length})</h4>
        <button type="button" class="link-chip" onclick="showMainTab('sec-schedules');showSectionSubTab('sec-schedules','ssch-list')">الجدول ↗</button>
      </div>
      <div class="dash-mini-tabs">
        <button type="button" class="dash-mini-tab ${sTab === 'today' ? 'active' : ''}" onclick="setDashboardCardTab('schedules','today')">اليوم (${vSch.filter((s) => s.date === today).length})</button>
        <button type="button" class="dash-mini-tab ${sTab === 'upcoming' ? 'active' : ''}" onclick="setDashboardCardTab('schedules','upcoming')">القادمة (${vSch.filter((s) => s.date && s.date > today).length})</button>
        <button type="button" class="dash-mini-tab ${sTab === 'scheduled' ? 'active' : ''}" onclick="setDashboardCardTab('schedules','scheduled')">مجدولة</button>
      </div>
      <div class="dash-mini-list">${renderScheduleRows()}</div>
    </div>

    <div class="dash-compact-card accent-card-green">
      <div class="dash-compact-head">
        <h4>👥 الأخصائيون (${vStaff.length})</h4>
        <button type="button" class="link-chip" onclick="showMainTab('sec-staff');showSectionSubTab('sec-staff','sstf-list')">السجل ↗</button>
      </div>
      <div class="dash-mini-tabs">
        <button type="button" class="dash-mini-tab ${stTab === 'all' ? 'active' : ''}" onclick="setDashboardCardTab('staff','all')">الكل (${vStaff.length})</button>
        <button type="button" class="dash-mini-tab ${stTab === 'working' ? 'active' : ''}" onclick="setDashboardCardTab('staff','working')">على رأس العمل</button>
        <button type="button" class="dash-mini-tab ${stTab === 'specialists' ? 'active' : ''}" onclick="setDashboardCardTab('staff','specialists')">متخصصون</button>
      </div>
      <div class="dash-mini-list">${renderStaffRows()}</div>
    </div>

    <div class="dash-compact-card accent-card-orange">
      <div class="dash-compact-head">
        <h4>🏢 الفروع والتنبيهات</h4>
        <button type="button" class="link-chip" onclick="showMainTab('sec-central')">المركز ↗</button>
      </div>
      <div class="dash-mini-tabs">
        <button type="button" class="dash-mini-tab ${bTab === 'branches' ? 'active' : ''}" onclick="setDashboardCardTab('branches','branches')">الفروع (${branchesList.length})</button>
        <button type="button" class="dash-mini-tab ${bTab === 'events' ? 'active' : ''}" onclick="setDashboardCardTab('branches','events')">مناسبات (${vEvents.length})</button>
        <button type="button" class="dash-mini-tab ${bTab === 'alerts' ? 'active' : ''}" onclick="setDashboardCardTab('branches','alerts')">تنبيهات (${alerts.length})</button>
      </div>
      <div class="dash-mini-list">${renderBranchOrEventRows()}</div>
    </div>
  `;
}

// ===== البحث السريع الشامل والوصول المباشر في أي مكان =====
export function runGlobalQuickSearch(rawQuery) {
  const resBox = document.getElementById('globalQuickSearchResults');
  if (!resBox) return;
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) {
    resBox.innerHTML = '';
    resBox.style.display = 'none';
    return;
  }

  const hits = [];
  filterByBranchAccess(state.cases).forEach((c) => {
    if (
      (c.name || '').toLowerCase().includes(q) ||
      (c.code || '').toLowerCase().includes(q) ||
      (c.national || '').includes(q) ||
      (c.phone || '').includes(q)
    ) {
      hits.push({ kind: 'case', id: c.code, label: `📁 حالة: ${c.code} - ${c.name}`, meta: `${c.branch} · ${c.status}` });
    }
  });

  filterByBranchAccess(state.staff).forEach((st) => {
    if ((st.name || '').toLowerCase().includes(q) || (st.role || '').toLowerCase().includes(q) || (st.phone || '').includes(q)) {
      hits.push({ kind: 'staff', id: st.id, label: `👥 موظف: ${st.name}`, meta: `${st.role} · ${st.branch}` });
    }
  });

  filterByBranchAccess(state.schedules).forEach((s) => {
    if ((s.title || '').toLowerCase().includes(q) || (s.caseName || '').toLowerCase().includes(q) || (s.date || '').includes(q)) {
      hits.push({ kind: 'schedule', id: s.id, label: `📅 موعد: ${s.title || s.type}`, meta: `${s.date} ${s.time || ''} · ${s.branch}` });
    }
  });

  filterByBranchAccess(state.events).forEach((e) => {
    if ((e.name || '').toLowerCase().includes(q) || (e.branch || '').toLowerCase().includes(q)) {
      hits.push({ kind: 'event', id: e.id, label: `🎉 مناسبة: ${e.name}`, meta: `${e.date} · ${e.branch}` });
    }
  });

  const restricted = getRestrictedBranch();
  const branches = restricted ? [restricted] : getEditableBranches();
  branches.forEach((b) => {
    if (b.toLowerCase().includes(q)) {
      hits.push({ kind: 'branch', id: b, label: `🏢 فرع: ${b}`, meta: 'عرض تفاصيل وإحصائيات الفرع' });
    }
  });

  resBox.style.display = 'block';
  if (!hits.length) {
    resBox.innerHTML = '<div class="quick-hit-empty">لا توجد نتائج مطابقة لبحثك.</div>';
    return;
  }

  resBox.innerHTML = hits
    .slice(0, 14)
    .map(
      (h) => `<button type="button" class="quick-hit-item" onclick="selectQuickSearchItem('${esc(h.kind)}','${esc(h.id)}')">
      <span><b>${esc(h.label)}</b></span>
      <small>${esc(h.meta)}</small>
    </button>`
    )
    .join('');
}

export function selectQuickSearchItem(kind, id) {
  clearQuickSearch();
  if (kind === 'case') viewCase(id);
  else if (kind === 'staff') viewStaffModal(id);
  else if (kind === 'schedule') viewScheduleModal(id);
  else if (kind === 'event') viewEventModal(id);
  else if (kind === 'branch') openBranchModal(id);
}

export function clearQuickSearch() {
  const resBox = document.getElementById('globalQuickSearchResults');
  if (resBox) {
    resBox.innerHTML = '';
    resBox.style.display = 'none';
  }
}

// ===== الإعدادات الشاملة وإدارة الفروع =====
export function refreshBranchDropdowns() {
  const allBranches = getAllBranches();
  const editableBranches = getEditableBranches();
  const restricted = getRestrictedBranch();

  const populateSelect = (id, optionsList, includeAllLabel = '') => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prev = sel.value;
    let html = includeAllLabel ? `<option value="">${esc(includeAllLabel)}</option>` : '';
    const listToUse = restricted ? [restricted] : optionsList;
    html += listToUse.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
    sel.innerHTML = html;
    if (prev && listToUse.includes(prev)) sel.value = prev;
    else if (restricted) sel.value = restricted;
  };

  populateSelect('fBranch', allBranches);
  populateSelect('evBranch', allBranches);
  populateSelect('schBranch', allBranches);
  populateSelect('stfBranch', allBranches);
  populateSelect('filterBranch', allBranches, 'كل الفروع');
  populateSelect('filterSchBranch', allBranches, 'كل الفروع');
  populateSelect('filterStaffBranch', allBranches, 'كل الفروع');
  populateSelect('reportBranch', [...editableBranches, 'الإدارة المركزية']);
  populateSelect('genBranch', [...editableBranches, 'أخرى']);
  populateSelect('dirTargetBranch', editableBranches, 'الكل');

  const dirTarget = document.getElementById('dirTargetBranch');
  if (dirTarget && dirTarget.options.length > 0 && dirTarget.options[0].value === '') {
    dirTarget.options[0].value = 'الكل';
  }
}

export function renderSettingsBranchList() {
  const el = document.getElementById('settingsBranchesList');
  if (!el) return;
  const all = getEditableBranches();
  el.innerHTML = all
    .map((b) => {
      const s = getBranchStats(b);
      const isOff = isOfficialBranch(b);
      return `<div class="case-card">
        <button type="button" class="link-name-btn" onclick="openBranchModal('${esc(b)}')">🏢 فرع ${esc(b)}</button>
        <span class="badge ${isOff ? 'badge-green' : 'badge-purple'}">${isOff ? 'فرع رسمي أساسي' : 'فرع مضاف'}</span>
        <div class="meta">حالات: ${s.total} | موظفون: ${s.bStaff.length} | مواعيد: ${s.bSch.length}</div>
        <div class="row-btns">
          <button type="button" class="small blue" onclick="openBranchModal('${esc(b)}')">👁️ تفاصيل</button>
          <button type="button" class="small green" onclick="selectBranch('${esc(b)}')">📂 فتح</button>
          ${!isOff ? `<button type="button" class="small red" onclick="deleteCustomBranch('${esc(b)}')">🗑️ حذف</button>` : ''}
        </div>
      </div>`;
    })
    .join('');
}

export function addCustomBranch() {
  const input = document.getElementById('newBranchNameInput');
  const raw = (input?.value || '').trim();
  if (!raw) {
    showToast('⚠️ اكتب اسم الفرع الجديد أولاً');
    return;
  }
  const norm = normalizeBranchName(raw);
  if (getAllBranches().includes(norm)) {
    showToast('ℹ️ هذا الفرع موجود بالفعل في النظام');
    return;
  }
  state.customBranches.push(norm);
  ensureBranchAccountEntry(norm, raw);
  if (input) input.value = '';
  saveAll();
  syncBranchRecordNow(findBranchAccount(norm), state.editionConfig?.holderName || DEVELOPER_DISPLAY_NAME);
  refreshBranchDropdowns();
  renderSettingsBranchList();
  renderSidebarBranches();
  renderCentralHub();
  renderGeneratorBranchesTable();
  notifySaved(`إضافة فرع جديد (${norm})`);
}

export function deleteCustomBranch(name) {
  if (isOfficialBranch(name)) {
    showToast('⚠️ لا يمكن حذف الفروع الأربعة الرسمية');
    return;
  }
  if (!confirm(`حذف الفرع الإضافي (${name})؟`)) return;
  state.customBranches = state.customBranches.filter((b) => b !== name);
  saveAll();
  refreshBranchDropdowns();
  renderSettingsBranchList();
  renderSidebarBranches();
  renderCentralHub();
  showToast(`🗑️ تم حذف الفرع (${name})`);
}

export function loadWorkHoursUI() {
  const scopeSel = document.getElementById('whScopeBranch');
  if (scopeSel) {
    const prev = scopeSel.value || 'global';
    const branches = getRestrictedBranch() ? [getRestrictedBranch()] : [...getEditableBranches(), 'الإدارة المركزية'];
    scopeSel.innerHTML =
      (getRestrictedBranch() ? '' : '<option value="global">🌐 الإعداد العام الافتراضي (لجميع الفروع غير المخصصة)</option>') +
      branches.map((b) => `<option value="${esc(b)}">🏢 فرع / وحدة: ${esc(b)}</option>`).join('');
    if (prev && Array.from(scopeSel.options).some((o) => o.value === prev)) {
      scopeSel.value = prev;
    }
  }

  const scope = scopeSel?.value || (getRestrictedBranch() || 'global');
  const wh =
    scope === 'global'
      ? state.workHoursConfig?.global || DEFAULT_WORK_HOURS_ENTRY
      : getEffectiveWorkHours(scope);

  const daysBox = document.getElementById('whDaysBox');
  if (daysBox) {
    const activeDays = new Set(Array.isArray(wh.days) ? wh.days : DEFAULT_WORK_HOURS_ENTRY.days);
    daysBox.innerHTML = WORK_DAYS_LIST.map(
      (day) => `<label><input type="checkbox" class="wh-day-chk" value="${esc(day)}" ${activeDays.has(day) ? 'checked' : ''} /> ${esc(day)}</label>`
    ).join('');
  }

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  setVal('whStartTime', wh.startTime || '09:00');
  setVal('whEndTime', wh.endTime || '15:00');
  setVal('whSlotMinutes', String(wh.slotMinutes || 45));
  setVal('whShiftLabel', wh.shiftLabel || '');
}

export function saveWorkHoursConfig() {
  const scope = document.getElementById('whScopeBranch')?.value || (getRestrictedBranch() || 'global');
  const days = Array.from(document.querySelectorAll('.wh-day-chk:checked')).map((c) => c.value);
  const startTime = document.getElementById('whStartTime')?.value || '09:00';
  const endTime = document.getElementById('whEndTime')?.value || '15:00';
  const slotMinutes = Math.max(15, Math.min(180, parseInt(document.getElementById('whSlotMinutes')?.value || '45', 10) || 45));
  const shiftLabel = (document.getElementById('whShiftLabel')?.value || '').trim() || `${startTime} - ${endTime}`;

  const entry = {
    days: days.length ? days : [...DEFAULT_WORK_HOURS_ENTRY.days],
    startTime,
    endTime,
    slotMinutes,
    shiftLabel,
  };

  if (!state.workHoursConfig || typeof state.workHoursConfig !== 'object') {
    state.workHoursConfig = createDefaultWorkHoursConfig();
  }
  if (scope === 'global') {
    state.workHoursConfig.global = entry;
  } else {
    state.workHoursConfig.branches = state.workHoursConfig.branches || {};
    state.workHoursConfig.branches[normalizeBranchName(scope)] = entry;
  }

  saveAll();
  previewScheduleConflictUI();
  notifySaved(`مواعيد العمل الرسمية (${scope === 'global' ? 'الإعداد العام' : scope})`);
}

export function applyWorkHoursToUnsetStaff() {
  const scope = document.getElementById('whScopeBranch')?.value || (getRestrictedBranch() || 'global');
  let updated = 0;
  state.staff.forEach((st) => {
    if (!st.shift) {
      if (scope === 'global' || normalizeBranchName(st.branch) === normalizeBranchName(scope)) {
        const wh = scope === 'global' ? getEffectiveWorkHours(st.branch) : getEffectiveWorkHours(scope);
        st.shift = `${wh.days?.[0] || 'السبت'} - ${wh.days?.[wh.days.length - 1] || 'الخميس'} · ${wh.shiftLabel || `${wh.startTime}-${wh.endTime}`}`;
        updated++;
      }
    }
  });
  saveAll();
  renderStaff();
  renderIncompleteAlerts();
  notifySaved(`تطبيق مواعيد العمل على ${updated} موظف بدون مواعيد مسجلة`);
}

export function resetWorkHoursConfig() {
  state.workHoursConfig = createDefaultWorkHoursConfig();
  saveAll();
  loadWorkHoursUI();
  previewScheduleConflictUI();
  notifySaved('إعادة ضبط مواعيد العمل الرسمية للافتراضي');
}

export function loadSettingsUI() {
  const setChk = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.checked = !!val;
  };
  setChk('autoDedup', state.appSettings.autoDedup !== false);
  setChk('autoValidate', state.appSettings.autoValidate !== false);
  setChk('autoSaveCheck', state.appSettings.autoSave !== false);
  setChk('setBranchIsolation', state.appSettings.branchIsolation !== false);
  setChk('setShowIncomplete', state.appSettings.showIncompleteAlerts !== false);
  setChk('setNotifyOnSave', state.appSettings.notifyOnSave !== false);
  setChk('setEnforceConflicts', state.appSettings.enforceScheduleConflicts !== false);
  setChk('setWorkHoursWarn', state.appSettings.enforceWorkHoursWarning !== false);
  renderSettingsBranchList();
  loadWorkHoursUI();
  syncThemeControlsUI();
  renderFirebaseStatusPanels();
  renderSparkQuotaPanels();
  renderErrorLogPanels();
}

export function saveGeneralSettings() {
  const isChk = (id, def = true) => {
    const el = document.getElementById(id);
    return el ? !!el.checked : def;
  };
  state.appSettings = {
    ...state.appSettings,
    autoDedup: isChk('autoDedup', true),
    autoValidate: isChk('autoValidate', true),
    autoSave: isChk('autoSaveCheck', true),
    branchIsolation: isChk('setBranchIsolation', true),
    showIncompleteAlerts: isChk('setShowIncomplete', true),
    notifyOnSave: isChk('setNotifyOnSave', true),
    enforceScheduleConflicts: isChk('setEnforceConflicts', true),
    enforceWorkHoursWarning: isChk('setWorkHoursWarn', true),
  };
  saveAll();
  refreshAllModules();
  notifySaved('الإعدادات العامة للنظام');
}

// ===== بوابة الصلاحية الحصرية للمطور (أسامة الصماد فقط) + قفل منع إعادة الاستنساخ =====
const DEV_OWNER_HASH_KEY = 'kadroon_dev_owner_pin_hash_v1';
const DEV_OWNER_SESSION_KEY = 'kadroon_dev_owner_session_v1';
let devOwnerSessionUnlocked = false;

function isDeveloperIdentityMatch(rawName) {
  const norm = normalizeArabicComparable(rawName || '');
  if (!norm) return false;
  return (
    norm === normalizeArabicComparable('أسامة الصماد') ||
    norm === normalizeArabicComparable('اسامه الصماد') ||
    norm === normalizeArabicComparable('اسامه حسن الصماد')
  );
}

async function computeSaltedDevHash(passcode) {
  const payload = `kadroon_dev_salt_v1::${normalizeArabicComparable('أسامة الصماد')}::${String(passcode || '')}`;
  try {
    if (typeof crypto !== 'undefined' && crypto?.subtle?.digest && typeof TextEncoder !== 'undefined') {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // fallback below
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `fb-${h1.toString(16).padStart(8, '0')}-${h2.toString(16).padStart(8, '0')}`;
}

export function isCentralRestrictedEdition() {
  const cfg = state.editionConfig || {};
  if (cfg.editionType === 'central_mohamed_salah' || cfg.editionType === 'central_nesreen_riad') {
    return true;
  }
  if (cfg.editionType === 'central' && (cfg.editionLocked === true || cfg.allowGenerator === false)) {
    return true;
  }
  return false;
}

export function isGeneratorLockedEdition() {
  const cfg = state.editionConfig || {};
  if (isCentralRestrictedEdition()) return true;
  if (cfg.editionType === 'developer' && cfg.allowGenerator !== false) return false;
  return cfg.editionLocked === true || cfg.allowGenerator === false;
}

export function isAuthorizedDeveloperOwner() {
  if (isGeneratorLockedEdition()) return false;
  const cfg = state.editionConfig || {};
  // نسخة المطور المفعّلة تفتح تلقائياً للمطور أسامة الصماد
  if (cfg.editionType === 'developer' && cfg.allowGenerator !== false) {
    devOwnerSessionUnlocked = true;
    return true;
  }
  let hasSession = devOwnerSessionUnlocked;
  try {
    if (!hasSession && typeof sessionStorage !== 'undefined') {
      hasSession = sessionStorage.getItem(DEV_OWNER_SESSION_KEY) === '1';
      if (hasSession) devOwnerSessionUnlocked = true;
    }
  } catch {}
  return Boolean(hasSession);
}

export function isDeveloperSettingsAllowed() {
  if (isCentralRestrictedEdition() || isGeneratorLockedEdition()) return false;
  return isAuthorizedDeveloperOwner();
}

function assertDeveloperGeneratorAccess() {
  if (isCentralRestrictedEdition()) {
    showToast('🔒 صلاحية الإدارة المركزية (محمد صلاح - نسرين رياض) للمتابعة والتقارير فقط — إعدادات المطور والرمز السري محمية لأسامة الصماد');
    return false;
  }
  if (isGeneratorLockedEdition()) {
    showToast('🔒 هذه النسخة مغلقة ضد التوليد أو الاستنساخ — الصلاحية حصرية للمطور أسامة الصماد في نسخة المطور فقط');
    return false;
  }
  if (!isAuthorizedDeveloperOwner()) {
    showToast('🔐 مركز توليد النسخ محصور للمطور (أسامة الصماد) فقط — أدخل الاسم والرمز السري (Ossama1977) أولاً');
    return false;
  }
  return true;
}

export async function verifyDeveloperOwnerAccess() {
  const errEl = document.getElementById('devOwnerAuthError');
  if (errEl) errEl.textContent = '';

  if (isGeneratorLockedEdition()) {
    if (errEl) {
      errEl.textContent = '🔒 هذه نسخة مخصصة مغلقة ضد إعادة التوليد أو الاستنساخ.';
    }
    showToast('🔒 لا يمكن فتح مركز التوليد داخل نسخة مخصصة');
    return false;
  }

  const nameInput = (document.getElementById('devOwnerNameInput')?.value || '').trim();
  const passInput = (document.getElementById('devOwnerPassInput')?.value || '').trim();

  if (!isDeveloperIdentityMatch(nameInput)) {
    if (errEl) {
      errEl.textContent = '🚫 هذه الصلاحية حصرية للمطور (أسامة الصماد) فقط — لا يُسمح لأي مستخدم آخر بتوليد أو إرسال نسخ.';
    }
    showToast('🚫 الوصول مرفوض — حصري للمطور أسامة الصماد فقط');
    return false;
  }

  if (passInput.length < 4) {
    if (errEl) {
      errEl.textContent = '⚠️ أدخل الرمز السري الخاص بالمطور (4 أحرف أو أرقام على الأقل).';
    }
    return false;
  }

  const isMasterMatch = passInput === DEVELOPER_MASTER_PASSCODE;
  const digest = await computeSaltedDevHash(passInput);
  let storedHash = '';
  try {
    storedHash = localStorage.getItem(DEV_OWNER_HASH_KEY) || '';
  } catch {}

  if (isMasterMatch) {
    try {
      localStorage.setItem(DEV_OWNER_HASH_KEY, digest);
    } catch {}
    devOwnerSessionUnlocked = true;
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(DEV_OWNER_SESSION_KEY, '1');
    } catch {}
    const passEl = document.getElementById('devOwnerPassInput');
    if (passEl) passEl.value = '';
    renderGeneratorPermissionUI();
    renderGeneratorBranchesTable();
    refreshDeveloperPanel();
    showToast('✅ تم التحقق من صلاحية المطور أسامة الصماد وفتح مركز توليد النسخ');
    return true;
  }

  if (!storedHash) {
    try {
      localStorage.setItem(DEV_OWNER_HASH_KEY, digest);
    } catch {}
    devOwnerSessionUnlocked = true;
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(DEV_OWNER_SESSION_KEY, '1');
    } catch {}
    const passEl = document.getElementById('devOwnerPassInput');
    if (passEl) passEl.value = '';
    renderGeneratorPermissionUI();
    renderGeneratorBranchesTable();
    refreshDeveloperPanel();
    showToast('✅ تم تفعيل قفل المطور الحصري لـ أسامة الصماد وفتح مركز توليد النسخ');
    return true;
  }

  if (digest !== storedHash) {
    if (errEl) {
      errEl.textContent = '❌ الرمز السري غير صحيح — استخدم كلمة سر المطور المعتمدة لـ أسامة الصماد.';
    }
    showToast('❌ الرمز السري غير مطابق');
    return false;
  }

  devOwnerSessionUnlocked = true;
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(DEV_OWNER_SESSION_KEY, '1');
  } catch {}
  const passEl = document.getElementById('devOwnerPassInput');
  if (passEl) passEl.value = '';
  renderGeneratorPermissionUI();
  renderGeneratorBranchesTable();
  refreshDeveloperPanel();
  showToast('✅ تم التحقق من صلاحية المطور أسامة الصماد بنجاح');
  return true;
}

export function lockDeveloperOwnerSession() {
  devOwnerSessionUnlocked = false;
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(DEV_OWNER_SESSION_KEY);
  } catch {}
  const nameEl = document.getElementById('devOwnerNameInput');
  const passEl = document.getElementById('devOwnerPassInput');
  if (nameEl) nameEl.value = '';
  if (passEl) passEl.value = '';
  renderGeneratorPermissionUI();
  refreshDeveloperPanel();
  showToast('🔒 تم قفل مركز توليد النسخ');
}

export function renderGeneratorPermissionUI() {
  if (typeof document === 'undefined') return;
  const lockedEdition = isGeneratorLockedEdition();
  const centralRestricted = isCentralRestrictedEdition();
  const devRestricted = lockedEdition || centralRestricted;
  const navBtn = document.querySelector('.sidebar-nav-btn[data-sec="sec-generator"]');
  if (navBtn) navBtn.style.display = devRestricted ? 'none' : '';

  const devNavBtn = document.querySelector('.sidebar-nav-btn[data-sec="sec-developer"]');
  if (devNavBtn) devNavBtn.style.display = devRestricted ? 'none' : '';

  document.querySelectorAll('button[onclick*="sec-generator"]').forEach((b) => {
    b.style.display = devRestricted ? 'none' : '';
  });
  document.querySelectorAll('button[onclick*="sec-developer"]').forEach((b) => {
    b.style.display = devRestricted ? 'none' : '';
  });

  const adminGenGroup = document.querySelector('.sidebar-acc-group[data-group-id="grp-admin-gen"]');
  if (adminGenGroup) {
    adminGenGroup.style.display = devRestricted ? 'none' : '';
  }

  const lockBanner = document.getElementById('generatorAccessLockNotice');
  const authPanel = document.getElementById('devOwnerAuthPanel');
  const workspaceWrap = document.getElementById('generatorWorkspaceWrap');
  const badge = document.getElementById('devOwnerAuthStatusBadge');
  const hint = document.getElementById('devOwnerAuthHint');
  const inputsWrap = document.getElementById('devOwnerAuthInputsWrap');
  const verifyBtn = document.getElementById('devOwnerVerifyBtn');
  const lockBtn = document.getElementById('devOwnerLockBtn');
  const errEl = document.getElementById('devOwnerAuthError');

  if (devRestricted) {
    if (lockBanner) {
      lockBanner.style.display = 'block';
      lockBanner.textContent = centralRestricted
        ? '🏛️ حساب الإدارة المركزية (محمد صلاح - نسرين رياض) مخصص لمتابعة جميع الفروع والتقارير فقط، مع حجب إعدادات المطور وحماية كلمة سر المطور بالكامل.'
        : '🔒 هذه النسخة مفعّلة مسبقاً ومحميّة ضد إعادة التوليد أو الاستنساخ — صلاحية توليد وإرسال النسخ متاحة حصرياً للمطور أسامة الصماد فقط من داخل نسخة المطور الأصلية.';
    }
    if (authPanel) authPanel.style.display = 'none';
    if (workspaceWrap) workspaceWrap.style.display = 'none';
    return;
  }

  if (lockBanner) lockBanner.style.display = 'none';
  if (authPanel) authPanel.style.display = 'block';

  const unlocked = isAuthorizedDeveloperOwner();
  let hasClaimed = false;
  try {
    hasClaimed = Boolean(localStorage.getItem(DEV_OWNER_HASH_KEY));
  } catch {}

  if (badge) {
    badge.textContent = unlocked ? '✅ مفعل للمطور: أسامة الصماد' : '🔒 مقفل (أسامة الصماد فقط)';
    badge.className = `badge ${unlocked ? 'badge-green' : 'badge-yellow'}`;
  }
  if (hint) {
    hint.textContent = unlocked
      ? 'تم التحقق من هوية المطور (أسامة الصماد) — يمكنك الآن إدارة حسابات الفروع (Firestore: branches)، وتوليد النسخ المفعّلة مسبقاً.'
      : hasClaimed
        ? 'أدخل اسم المطور (أسامة الصماد) وكلمة سر المطور (أو الرمز المسجل) لفتح مركز توليد وإرسال النسخ.'
        : 'أدخل (أسامة الصماد) وكلمة سر المطور المعتمدة لفتح مركز توليد النسخ وإدارة الفروع.';
  }
  if (inputsWrap) inputsWrap.style.display = unlocked ? 'none' : 'grid';
  if (verifyBtn) verifyBtn.style.display = unlocked ? 'none' : 'inline-flex';
  if (lockBtn) lockBtn.style.display = unlocked ? 'inline-flex' : 'none';
  if (errEl && unlocked) errEl.textContent = '';
  if (workspaceWrap) {
    workspaceWrap.style.display = unlocked ? 'block' : 'none';
    if (unlocked) {
      renderGeneratorBranchesTable();
    }
  }
}

// ===== إدارة حسابات الفروع جدول مركز التوليد ومزامنتها الفورية مع Firestore (branches) =====
export function findBranchAccount(branchKeyOrId) {
  const accounts = Array.isArray(state.branchAccounts) ? state.branchAccounts : [];
  const norm = normalizeBranchName(branchKeyOrId || '');
  return (
    accounts.find(
      (b) => b.branchKey === norm || b.docId === branchKeyOrId || b.displayName === branchKeyOrId
    ) || null
  );
}

export function ensureBranchAccountEntry(branchKey, displayName = '') {
  const norm = normalizeBranchName(branchKey || '');
  if (!norm || norm === 'أخرى') return null;
  let existing = findBranchAccount(norm);
  if (existing) return existing;
  const created = {
    docId: sanitizeFirestoreDocId(norm),
    branchKey: norm,
    displayName: String(displayName || norm).trim() || norm,
    editionType: norm === 'الإدارة المركزية' ? 'central' : 'branch',
    holderName: norm === 'الإدارة المركزية' ? 'محمد صلاح - نسرين رياض' : `إدارة فرع ${norm}`,
    username: `${sanitizeFirestoreDocId(norm)}_user`.slice(0, 32),
    password: generateStrongBranchPassword('Kdr'),
    activeDevices: [],
    revokedDeviceIds: [],
    lastBuildId: '',
    lastLaunchUrl: '',
    updatedBy: DEVELOPER_DISPLAY_NAME,
    updatedAtMs: Date.now(),
  };
  state.branchAccounts = [...(state.branchAccounts || []), created];
  return created;
}

export function renderGeneratorBranchesTable() {
  const tbody = document.getElementById('generatorBranchesTableBody');
  const statusEl = document.getElementById('generatorBranchesSyncHint');
  if (!tbody) return;

  const customList = Array.isArray(state.customBranches) ? state.customBranches : [];
  customList.forEach((cb) => ensureBranchAccountEntry(cb, cb));

  const accounts = Array.isArray(state.branchAccounts) ? state.branchAccounts : [];
  const fsStatus = typeof window !== 'undefined' ? window.__FIRESTORE_STATUS__ || null : null;
  if (statusEl) {
    if (fsStatus?.signedIn) {
      statusEl.innerHTML = `✅ مربوط فورياً مع مجموعة <code>branches</code> في Firestore (${esc(fsStatus.email || '')}) — أي تعديل أو توليد يُرفع فوراً.`;
    } else if (fsStatus?.configured) {
      statusEl.innerHTML = `🟡 مشروع Firestore مهيأ — يُحفظ التعديل محلياً فوراً، و<button type="button" class="link-chip" onclick="signInFirestoreGoogleUI()">سجّل دخول Google</button> لرفعه مباشرة لمجموعة <code>branches</code>.`;
    } else {
      statusEl.textContent = '💾 محفوظ محلياً في IndexedDB وLocalStorage.';
    }
  }

  tbody.innerHTML = accounts
    .map((b) => {
      const activeCount = Array.isArray(b.activeDevices) ? b.activeDevices.length : 0;
      const revokedCount = Array.isArray(b.revokedDeviceIds) ? b.revokedDeviceIds.length : 0;
      const isCentral = b.branchKey === 'الإدارة المركزية';
      return `<tr>
        <td>
          <strong>${esc(b.displayName || b.branchKey)}</strong>
          <div class="muted-text" style="margin:2px 0 0;font-size:11.5px">${isCentral ? '🏛️ صلاحية متابعة وتقارير جميع الفروع' : `🏢 فرع: ${esc(b.branchKey)}`}</div>
        </td>
        <td><code dir="ltr" class="cred-code-pill">${esc(b.username)}</code></td>
        <td><code dir="ltr" class="cred-code-pill">${esc(b.password)}</code></td>
        <td>
          <span class="badge badge-blue">📱 مفعلة: ${activeCount}</span>
          ${revokedCount ? `<span class="badge badge-red">🚫 ملغاة: ${revokedCount}</span>` : ''}
        </td>
        <td>
          <div class="row-btns" style="margin:0;flex-wrap:wrap">
            <button type="button" class="small orange" onclick="regenerateBranchCredentials('${esc(b.branchKey)}')">🔄 توليد جديد</button>
            <button type="button" class="small blue" onclick="copyBranchCredentials('${esc(b.branchKey)}')">📋 نسخ</button>
            <button type="button" class="small green" onclick="prepareEditionForBranchRow('${esc(b.branchKey)}')">🚀 تجهيز نسخة</button>
          </div>
        </td>
      </tr>`;
    })
    .join('');
}

export async function regenerateBranchCredentials(branchKey) {
  if (!assertDeveloperGeneratorAccess()) return;
  const acc = ensureBranchAccountEntry(branchKey);
  if (!acc) return;
  acc.password = generateStrongBranchPassword('Kdr');
  acc.updatedBy = DEVELOPER_DISPLAY_NAME;
  acc.updatedAtMs = Date.now();
  saveAll(false, ['branchAccounts'], { force: true });
  renderGeneratorBranchesTable();
  refreshDeveloperBranchesAdminPanel();
  const fsRes = await syncBranchRecordNow(acc, DEVELOPER_DISPLAY_NAME);
  if (fsRes?.ok) {
    showToast(`✅ تم توليد كلمة مرور جديدة لفرع (${acc.displayName}) ومزامنتها في Firestore`);
  } else {
    showToast(`✅ تم توليد كلمة مرور جديدة لفرع (${acc.displayName}) وحفظها محلياً (مجموعة branches)`);
  }
}

export function copyBranchCredentials(branchKey) {
  const acc = findBranchAccount(branchKey);
  if (!acc) return;
  const cfgPreview = {
    editionType: acc.branchKey === 'الإدارة المركزية' ? 'central' : 'branch',
    branch: acc.branchKey,
    title: acc.displayName,
    holderName: acc.holderName || acc.displayName,
    startTab: acc.branchKey === 'الإدارة المركزية' ? 'sec-central' : 'sec-case',
    lockBranch: acc.branchKey !== 'الإدارة المركزية',
    editionLocked: true,
    autoCloud: true,
    cloudUrl: state.cloudConfig?.dbUrl || '',
    cloudNode: state.cloudConfig?.nodePath || 'qaderoon_beheira_2026',
  };
  const launchUrl = acc.lastLaunchUrl || buildAutoLoginUrl(cfgPreview);
  const text = [
    `${APP_NAME} — بيانات دخول واستعادة الفرع`,
    `الجهة / الفرع: ${acc.displayName}`,
    `اسم المستخدم (Username): ${acc.username}`,
    `كلمة المرور (Password): ${acc.password}`,
    `رابط التشغيل المباشر: ${launchUrl}`,
  ].join('\n');
  safeCopyText(text, `📋 تم نسخ بيانات (${acc.displayName}) إلى الحافظة`);
}

export function prepareEditionForBranchRow(branchKey) {
  if (!assertDeveloperGeneratorAccess()) return;
  const acc = findBranchAccount(branchKey);
  if (!acc) return;
  if (acc.branchKey === 'الإدارة المركزية') {
    selectGeneratorPreset('central');
  } else {
    selectGeneratorPreset('branch', acc.branchKey);
  }
  const titleEl = document.getElementById('genTitle');
  if (titleEl && acc.displayName) {
    titleEl.value = acc.branchKey === 'الإدارة المركزية' ? acc.displayName : `نسخة فرع ${acc.displayName}`;
  }
  showSectionSubTab('sec-generator', 'sgen-builder');
}

// ===== مركز توليد النسخ (دخول تلقائي بدون باسورد + ربط سحابي تلقائي + منع إعادة الاستنساخ) =====
function getEditionMeta(editionType, branch = 'الابعاديه') {
  const normBranch = normalizeBranchName(branch || 'الابعاديه');
  const branchDisp = getBranchDisplayName(normBranch);
  switch (editionType) {
    case 'branch':
      return {
        icon: '🏢',
        typeLabel: `نسخة فرع ${branchDisp}`,
        shortLabel: `فرع ${branchDisp}`,
        defaultTitle: `نسخة فرع ${branchDisp}`,
        holderName: `إدارة فرع ${branchDisp}`,
        defaultStartTab: 'sec-case',
      };
    case 'trial':
      return {
        icon: '🧪',
        typeLabel: 'نسخة تجريبية',
        shortLabel: 'نسخة تجريبية',
        defaultTitle: 'نسخة تجريبية - kadroon البحيره',
        holderName: 'حساب معاينة تجريبي',
        defaultStartTab: 'sec-today',
      };
    case 'developer':
      return {
        icon: '🛠️',
        typeLabel: 'نسخة المطور الشاملة (أسامة الصماد)',
        shortLabel: 'نسخة المطور',
        defaultTitle: 'نسخة المطور الشاملة - أسامة الصماد',
        holderName: 'أسامة الصماد',
        defaultStartTab: 'sec-developer',
      };
    case 'central_mohamed_salah':
      return {
        icon: '🏛️',
        typeLabel: 'نسخة محمد صلاح من الإدارة المركزية',
        shortLabel: 'إدارة مركزية · محمد صلاح',
        defaultTitle: 'نسخة محمد صلاح من الإدارة المركزية',
        holderName: 'محمد صلاح متولي بكر',
        defaultStartTab: 'sec-central',
      };
    case 'central_nesreen_riad':
      return {
        icon: '🏛️',
        typeLabel: 'نسخة نسرين رياض من الإدارة المركزية',
        shortLabel: 'إدارة مركزية · نسرين رياض',
        defaultTitle: 'نسخة نسرين رياض من الإدارة المركزية',
        holderName: 'نسرين محمد رياض',
        defaultStartTab: 'sec-central',
      };
    case 'reports':
      return {
        icon: '📊',
        typeLabel: 'نسخة التقارير والبيانات',
        shortLabel: 'التقارير والبيانات',
        defaultTitle: 'نسخة التقارير والبيانات التحليلية',
        holderName: 'وحدة التقارير والبيانات',
        defaultStartTab: 'sec-reports',
      };
    case 'field':
      return {
        icon: '🎒',
        typeLabel: 'التشغيل الميداني',
        shortLabel: 'التشغيل الميداني',
        defaultTitle: 'نسخة التشغيل الميداني والمناسبات',
        holderName: 'فريق التشغيل الميداني',
        defaultStartTab: 'sec-events',
      };
    default:
      return {
        icon: '🏛️',
        typeLabel: 'الإدارة المركزية',
        shortLabel: 'الإدارة المركزية',
        defaultTitle: 'نسخة الإدارة المركزية (جميع الفروع)',
        holderName: 'الإدارة المركزية',
        defaultStartTab: 'sec-central',
      };
  }
}

export function updateGeneratorBranchVisibility() {
  const type = document.getElementById('genEditionType')?.value || 'branch';
  const wrap = document.getElementById('genBranchWrap');
  const branchVal = document.getElementById('genBranch')?.value || '';
  const customWrap = document.getElementById('genCustomBranchWrap');
  if (wrap) wrap.style.display = type === 'branch' ? 'block' : 'none';
  if (customWrap) {
    customWrap.style.display = type === 'branch' && branchVal === 'أخرى' ? 'block' : 'none';
  }
}

export function selectGeneratorPreset(editionType, branch = '') {
  if (!assertDeveloperGeneratorAccess()) return;
  const typeEl = document.getElementById('genEditionType');
  const branchEl = document.getElementById('genBranch');
  const customBranchEl = document.getElementById('genCustomBranchName');
  const titleEl = document.getElementById('genTitle');
  const startEl = document.getElementById('genStartTab');
  const lockEl = document.getElementById('genLockBranch');

  if (typeEl) typeEl.value = editionType;
  if (branch && branchEl) {
    if (branch === 'أخرى') {
      branchEl.value = 'أخرى';
      if (customBranchEl) customBranchEl.focus();
    } else {
      const norm = normalizeBranchName(branch);
      if (Array.from(branchEl.options).some((o) => o.value === norm)) {
        branchEl.value = norm;
      } else {
        branchEl.value = 'أخرى';
        if (customBranchEl) customBranchEl.value = norm;
      }
    }
  }
  updateGeneratorBranchVisibility();

  const resolvedBranch =
    branchEl?.value === 'أخرى'
      ? (customBranchEl?.value || '').trim() || 'فرع جديد'
      : branchEl?.value || branch || 'الابعاديه';

  const meta = getEditionMeta(editionType, resolvedBranch);
  if (titleEl) titleEl.value = meta.defaultTitle;
  if (startEl) startEl.value = 'auto';
  if (lockEl) lockEl.checked = editionType === 'branch';

  showToast(`🎯 تم تجهيز قالب: ${meta.typeLabel} (مفعّل مسبقاً ومؤمّن ضد الاستنساخ)`);
}

export function resetToDefaultEdition() {
  const def = { ...DEFAULT_EDITION_CONFIG };
  applyEditionConfig(def, true);
  refreshAllModules();
  notifySaved('استعادة الوضع الافتراضي (الإدارة المركزية)', 'ذاكرة الجهاز المحلية (LocalStorage)');
}

function buildEditionConfigFromForm() {
  const editionType = document.getElementById('genEditionType')?.value || 'branch';
  const rawBranchSelect = document.getElementById('genBranch')?.value || 'الابعاديه';
  const customBranchInput = (document.getElementById('genCustomBranchName')?.value || '').trim();
  let branch = 'الإدارة المركزية';
  if (editionType === 'branch') {
    if (rawBranchSelect === 'أخرى') {
      if (!customBranchInput) {
        throw new Error('اكتب اسم الفرع المخصص عند اختيار (أخرى)');
      }
      branch = normalizeBranchName(customBranchInput);
    } else {
      branch = normalizeBranchName(rawBranchSelect);
    }
  }

  const customTitle = (document.getElementById('genTitle')?.value || '').trim();
  const startTab = document.getElementById('genStartTab')?.value || 'auto';
  const cloudUrl = (document.getElementById('genCloudUrl')?.value || '').trim() || state.cloudConfig.dbUrl || '';
  const cloudNode = (document.getElementById('genCloudNode')?.value || '').trim() || state.cloudConfig.nodePath || 'qaderoon_beheira_2026';
  const autoCloud = !!document.getElementById('genAutoCloud')?.checked;
  const lockBranch = editionType === 'branch' ? !!document.getElementById('genLockBranch')?.checked : false;
  const meta = getEditionMeta(editionType, branch);
  const isDevEdition = editionType === 'developer';

  return {
    id: `BLD-${Date.now()}`,
    editionType,
    branch,
    title: customTitle || meta.defaultTitle,
    holderName: meta.holderName || '',
    issuedBy: 'أسامة الصماد',
    startTab: startTab === 'auto' ? meta.defaultStartTab : startTab,
    autoLogin: true,
    autoCloud,
    lockBranch,
    allowGenerator: isDevEdition,
    editionLocked: !isDevEdition,
    cloudUrl,
    cloudNode,
    createdAt: new Date().toLocaleDateString('ar-EG'),
    copyright: COPYRIGHT_TEXT,
  };
}

function buildAutoLoginUrl(cfg) {
  const url = new URL(window.location.href.split('#')[0].split('?')[0]);
  url.searchParams.set('edition', cfg.editionType);
  url.searchParams.set('branch', cfg.branch);
  url.searchParams.set('title', cfg.title);
  if (cfg.holderName) url.searchParams.set('holder', cfg.holderName);
  url.searchParams.set('startTab', cfg.startTab);
  url.searchParams.set('lockBranch', cfg.lockBranch ? '1' : '0');
  url.searchParams.set('locked', cfg.editionLocked ? '1' : '0');
  if (cfg.autoCloud && cfg.cloudUrl) {
    url.searchParams.set('cloudUrl', cfg.cloudUrl);
    url.searchParams.set('cloudNode', cfg.cloudNode);
  }
  return url.toString();
}

function buildStandalonePortableHtml(cfg, launchUrl) {
  const isBranchScoped = cfg.editionType === 'branch';
  const snapshot = {
    editionConfig: cfg,
    cloudConfig: {
      enabled: cfg.autoCloud && !!cfg.cloudUrl,
      dbUrl: cfg.cloudUrl,
      nodePath: cfg.cloudNode,
      apiKey: state.cloudConfig.apiKey || '',
      autoConnect: true,
    },
    cases: isBranchScoped ? state.cases.filter((c) => normalizeBranchName(c.branch) === cfg.branch) : state.cases,
    schedules: isBranchScoped ? state.schedules.filter((s) => normalizeBranchName(s.branch) === cfg.branch) : state.schedules,
    staff: isBranchScoped ? state.staff.filter((st) => normalizeBranchName(st.branch) === cfg.branch) : state.staff,
    events: isBranchScoped ? state.events.filter((e) => normalizeBranchName(e.branch) === cfg.branch) : state.events,
  };
  const meta = getEditionMeta(cfg.editionType, cfg.branch);
  const diagMap = {};
  snapshot.cases.forEach((c) => {
    const k = c.diag || 'غير محدد';
    diagMap[k] = (diagMap[k] || 0) + 1;
  });
  const diagSummary = Object.entries(diagMap)
    .map(([k, v]) => `${esc(k)}: ${v}`)
    .join(' | ');

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0" />
<title>${esc(APP_NAME)} | ${esc(cfg.title)}</title>
<style>
*{box-sizing:border-box;font-family:'Cairo','Segoe UI',Tahoma,Arial,sans-serif}
html,body{direction:rtl;text-align:right;margin:0;background:#f1f5f9;color:#0f172a;padding:16px;font-size:16px;line-height:1.7}
.box{max-width:1100px;margin:20px auto;background:#ffffff;border-radius:14px;padding:22px;border:1px solid #cbd5e1;box-shadow:0 4px 16px rgba(15,23,42,.06)}
h1,h2,h3{margin:0 0 10px;color:#1e3a8a;text-align:center}
.meta{background:#f8fafc;border:1px solid #cbd5e1;padding:14px;border-radius:12px;margin:14px 0;font-size:15px;line-height:1.8}
.btn{display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;padding:11px 18px;border-radius:10px;font-weight:700;margin:4px 4px;border:0;cursor:pointer;font-size:15px}
.btn.blue{background:#2563eb}
.btn.orange{background:#ea580c}
table{width:100%;border-collapse:collapse;margin-top:12px;font-size:14px;direction:rtl}
td,th{border:1px solid #cbd5e1;padding:9px 10px;text-align:right}
th{background:#1e3a8a;color:#ffffff}
.copyright-box{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;text-align:center;line-height:1.45;font-size:clamp(11px,2.9vw,13px);padding:6px 10px;white-space:normal;overflow:visible;margin-top:18px;background:#0f172a;color:#e2e8f0;border-radius:10px}
</style>
</head>
<body>
<div class="box">
  <h1>${meta.icon} ${esc(cfg.title)}</h1>
  <p>${esc(ORG_TITLE)}</p>
  <div class="meta">
    <b>نوع النسخة:</b> ${esc(meta.typeLabel)}<br>
    ${cfg.holderName ? `<b>صاحب النسخة / الجهة:</b> ${esc(cfg.holderName)}<br>` : ''}
    <b>التفعيل التلقائي:</b> مفعّلة مسبقاً (دخول مباشر دون كلمة مرور)<br>
    <b>حماية الاستنساخ:</b> ${cfg.editionLocked ? 'مغلقة ضد إعادة التوليد أو الاستنساخ 🔒' : 'نسخة مطور كاملة (أسامة الصماد)'}<br>
    <b>عزل بيانات الفرع:</b> ${cfg.lockBranch ? 'مفعل (بيانات الفرع فقط)' : 'غير مقيد (متاح حسب الصلاحية)'}<br>
    <b>الربط السحابي:</b> ${cfg.autoCloud && cfg.cloudUrl ? `مفعل (${esc(cfg.cloudUrl)})` : 'حفظ محلي فوري (LocalStorage)'}<br>
    <b>إحصائيات النسخة المضمنة:</b> الحالات: ${snapshot.cases.length} | المواعيد: ${snapshot.schedules.length} | الموظفون: ${snapshot.staff.length} | المناسبات: ${snapshot.events.length}
    ${diagSummary ? `<br><b>توزيع التشخيصات:</b> ${diagSummary}` : ''}
  </div>
  <a class="btn" href="${esc(launchUrl)}">🚀 فتح النظام مباشرة بالدخول التلقائي</a>
  <button class="btn blue" onclick="downloadJson()">💾 تحميل بيانات النسخة JSON</button>
  <h3>📋 الحالات المضمنة في هذه النسخة (${snapshot.cases.length})</h3>
  <table>
    <thead><tr><th>الكود</th><th>الاسم</th><th>الفرع</th><th>الحالة</th><th>التشخيص</th><th>الهاتف</th></tr></thead>
    <tbody>
      ${snapshot.cases.map((c) => `<tr><td>${esc(c.code)}</td><td>${esc(c.name)}</td><td>${esc(c.branch)}</td><td>${esc(c.status)}</td><td>${esc(c.diag)}</td><td>${esc(c.phone || '—')}</td></tr>`).join('') || '<tr><td colspan="6">لا توجد حالات</td></tr>'}
    </tbody>
  </table>
  <footer class="copyright-box"><div>${esc(APP_NAME)}</div><div>تصميم وتطوير أسامه الصماد 01069579757</div></footer>
</div>
<script>
window.__EMBEDDED_EDITION__ = ${JSON.stringify(cfg)};
localStorage.setItem('casefile_edition_cfg', JSON.stringify(${JSON.stringify(cfg)}));
function downloadJson(){
  var b = new Blob([JSON.stringify(${JSON.stringify(snapshot)}, null, 2)], {type:'application/json;charset=utf-8'});
  var u = URL.createObjectURL(b);
  var a = document.createElement('a');
  a.href = u;
  a.download = 'edition_${esc(cfg.editionType)}_${esc(cfg.branch)}.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(u); }, 800);
}
</script>
</body>
</html>`;
}

export function applyEditionConfig(cfg, openStartTab = false) {
  const edType = cfg.editionType || DEFAULT_EDITION_CONFIG.editionType;
  const isLocked = cfg.editionLocked !== undefined ? Boolean(cfg.editionLocked) : false;
  state.editionConfig = {
    ...DEFAULT_EDITION_CONFIG,
    ...cfg,
    editionType: edType,
    branch: normalizeBranchName(cfg.branch || 'الابعاديه'),
    allowGenerator: cfg.allowGenerator !== undefined ? Boolean(cfg.allowGenerator) : !isLocked,
    editionLocked: isLocked,
    autoLogin: true,
  };
  localStorage.setItem('casefile_edition_cfg', JSON.stringify(state.editionConfig));

  if (edType === 'developer' && state.editionConfig.allowGenerator !== false) {
    devOwnerSessionUnlocked = true;
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(DEV_OWNER_SESSION_KEY, '1');
    } catch {}
  }

  // تسجيل الجهاز الحالي في قائمة الأجهزة المفعّلة للفرع إن لم يكن ملغياً
  if (edType === 'branch' || isCentralRestrictedEdition()) {
    const devId = state.deviceId || getOrCreateDeviceId();
    const targetKey = isCentralRestrictedEdition() ? 'الإدارة المركزية' : state.editionConfig.branch;
    const acc = ensureBranchAccountEntry(targetKey);
    if (acc && !(acc.revokedDeviceIds || []).includes(devId)) {
      acc.activeDevices = Array.isArray(acc.activeDevices) ? acc.activeDevices : [];
      if (!acc.activeDevices.some((d) => d.deviceId === devId)) {
        acc.activeDevices.push({
          deviceId: devId,
          label: getCurrentDeviceLabel(),
          activatedAt: new Date().toISOString(),
        });
        acc.updatedAtMs = Date.now();
        saveAll(false, ['branchAccounts'], { force: true });
        syncBranchRecordNow(acc, state.editionConfig.holderName || acc.holderName || 'تفعيل جهاز');
      }
    }
  }

  if (state.editionConfig.autoCloud && state.editionConfig.cloudUrl) {
    state.cloudConfig.dbUrl = state.editionConfig.cloudUrl.replace(/\/+$/, '');
    state.cloudConfig.nodePath = state.editionConfig.cloudNode || 'qaderoon_beheira_2026';
    state.cloudConfig.enabled = true;
    localStorage.setItem('casefile_cloud_cfg', JSON.stringify(state.cloudConfig));
  }

  refreshBranchDropdowns();
  renderGeneratorPermissionUI();

  const restricted = getRestrictedBranch();
  const meta = getEditionMeta(state.editionConfig.editionType, state.editionConfig.branch);
  const labelEl = document.getElementById('activeEditionLabel');
  if (labelEl) {
    const scopeShort = restricted ? `فرع ${getBranchDisplayName(restricted)}` : meta.shortLabel;
    labelEl.textContent = `${meta.icon} ${scopeShort}`;
  }
  const heroScopeEl = document.getElementById('heroBranchScopeBadge');
  if (heroScopeEl) {
    heroScopeEl.textContent = restricted ? `🔒 فرع ${getBranchDisplayName(restricted)}` : `${meta.icon} ${meta.shortLabel}`;
  }

  if (state.editionConfig.editionType === 'branch') {
    state.currentSelectedBranch = state.editionConfig.branch;
    const fBranch = document.getElementById('fBranch');
    const schBranch = document.getElementById('schBranch');
    const evBranch = document.getElementById('evBranch');
    const stfBranch = document.getElementById('stfBranch');
    [fBranch, schBranch, evBranch, stfBranch].forEach((sel) => {
      if (sel) sel.value = state.editionConfig.branch;
    });
  }

  autoConnectCloudOnBoot();
  const effectiveStartTab =
    state.editionConfig.startTab && state.editionConfig.startTab !== 'auto'
      ? state.editionConfig.startTab
      : meta.defaultStartTab;
  if (openStartTab && effectiveStartTab) {
    showMainTab(effectiveStartTab);
  }
}

export function sendGeneratedEditionDirect(buildOrId) {
  if (!assertDeveloperGeneratorAccess()) return;
  const b =
    typeof buildOrId === 'string'
      ? state.generatedBuilds.find((x) => x.id === buildOrId)
      : buildOrId;
  if (!b) return;
  const meta = getEditionMeta(b.editionType, b.branch);
  const shareUrl = b.launchUrl || buildAutoLoginUrl(b);
  const msg = [
    `${APP_NAME} — ${b.title}`,
    `النوع: ${meta.typeLabel}`,
    b.holderName ? `الجهة / المستلم: ${b.holderName}` : '',
    `الحالة: نسخة مفعّلة مسبقاً وتفتح مباشرة دون كلمة مرور 🔒 (مغلقة ضد إعادة الاستنساخ)`,
    `رابط التشغيل المباشر:`,
    shareUrl,
    '',
    COPYRIGHT_TEXT,
  ]
    .filter(Boolean)
    .join('\n');

  safeCopyText(msg, '✅ تم نسخ رسالة ورابط النسخة الجاهز للإرسال');

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    navigator.share({ title: b.title, text: msg, url: shareUrl }).catch(() => {
      const a = document.createElement('a');
      a.href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    });
    return;
  }

  const a = document.createElement('a');
  a.href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  showToast('📤 تم فتح واتساب بنص ورابط النسخة المباشر ونسخها للحافظة');
}

export function generateEditionBuild(action) {
  if (!assertDeveloperGeneratorAccess()) return;
  try {
    const cfg = buildEditionConfigFromForm();
    const launchUrl = buildAutoLoginUrl(cfg);
    const meta = getEditionMeta(cfg.editionType, cfg.branch);
    const buildRecord = { ...cfg, launchUrl };

    state.generatedBuilds.unshift(buildRecord);
    if (state.generatedBuilds.length > 25) state.generatedBuilds.length = 25;

    // أي تعديل أو توليد في مركز التوليد يتحفظ فوراً في collection "branches" على Firestore
    const targetBranchKey =
      cfg.editionType === 'central' ||
      cfg.editionType === 'central_mohamed_salah' ||
      cfg.editionType === 'central_nesreen_riad'
        ? 'الإدارة المركزية'
        : cfg.editionType === 'branch'
          ? cfg.branch
          : '';
    if (targetBranchKey) {
      const bAcc = ensureBranchAccountEntry(targetBranchKey);
      if (bAcc) {
        bAcc.lastBuildId = buildRecord.id;
        bAcc.lastLaunchUrl = launchUrl;
        bAcc.updatedBy = DEVELOPER_DISPLAY_NAME;
        bAcc.updatedAtMs = Date.now();
        syncBranchRecordNow(bAcc, DEVELOPER_DISPLAY_NAME);
      }
    }
    if (typeof window !== 'undefined' && typeof window.__syncGeneratedBuildToFirestore === 'function') {
      window.__syncGeneratedBuildToFirestore(buildRecord);
    }

    saveAll(false, null, { force: true });
    renderGeneratedBuilds();
    renderGeneratorBranchesTable();

    let saveLoc = getSaveLocationText();
    if (action === 'downloadHtml' || action === 'downloadJson') {
      saveLoc = 'مجلد التنزيلات على الجهاز (Downloads) + سجل النسخ المحفوظة (LocalStorage)';
    }

    const resBox = document.getElementById('generatorResultBox');
    if (resBox) {
      resBox.style.display = 'block';
      resBox.innerHTML = `
        <div>✅ <b>تم توليد النسخة المفعّلة مسبقاً:</b> ${esc(cfg.title)} (${esc(meta.typeLabel)})</div>
        <div style="margin-top:4px;font-size:12.5px"><b>حالة الاستنساخ:</b> ${cfg.editionLocked ? '🔒 مغلقة تماماً ضد إعادة التوليد أو الاستنساخ' : '🛠️ نسخة مطور كاملة (أسامة الصماد)'}</div>
        <div style="margin-top:4px;font-size:12.5px"><b>مكان الحفظ:</b> ${esc(saveLoc)}</div>
        <div style="margin-top:6px"><b>رابط التشغيل المباشر:</b></div>
        <input readonly value="${esc(launchUrl)}" onclick="this.select()" style="margin-top:4px;direction:ltr;font-size:12px;min-height:40px" />
        <div class="row-btns" style="margin-top:8px">
          <button type="button" class="small green" onclick="launchSavedBuild('${esc(cfg.id)}')">🚀 فتح وتشغيل هذه النسخة الآن</button>
          <button type="button" class="small teal" onclick="sendGeneratedEditionDirect('${esc(cfg.id)}')">📤 إرسال مباشر (واتساب / مشاركة)</button>
          <button type="button" class="small blue" onclick="safeCopyText('${esc(launchUrl)}', '🔗 تم نسخ رابط الدخول التلقائي')">🔗 نسخ الرابط</button>
        </div>
      `;
    }

    if (action === 'launch') {
      applyEditionConfig(cfg, true);
      refreshAllModules();
      notifySaved(`توليد وتشغيل ${cfg.title}`);
    } else if (action === 'copyLink') {
      safeCopyText(launchUrl, '🔗 تم نسخ رابط الدخول التلقائي');
      notifySaved(`توليد رابط ${cfg.title}`, 'الحافظة + ذاكرة الجهاز المحلية (LocalStorage)');
    } else if (action === 'whatsapp') {
      sendGeneratedEditionDirect(buildRecord);
      notifySaved(`توليد وتجهيز إرسال ${cfg.title}`, 'واتساب + الحافظة + ذاكرة الجهاز');
    } else if (action === 'downloadHtml') {
      const safeBranch = cfg.branch.replace(/\s+/g, '_');
      const filename = `نسخة_${cfg.editionType}_${safeBranch}.html`;
      const html = buildStandalonePortableHtml(cfg, launchUrl);
      const savedName = triggerSafeBlobDownload(html, filename, 'text/html;charset=utf-8');
      if (savedName) {
        recordExportHistory(`تصدير نسخة مستقلة (${cfg.title})`, 'HTML', savedName, 1);
        notifyExported(savedName, 'HTML');
      }
    } else if (action === 'downloadJson') {
      const safeBranch = cfg.branch.replace(/\s+/g, '_');
      const filename = `تهيئة_نسخة_${cfg.editionType}_${safeBranch}.json`;
      const savedName = triggerSafeBlobDownload(
        JSON.stringify({ ...cfg, launchUrl }, null, 2),
        filename,
        'application/json;charset=utf-8'
      );
      if (savedName) {
        recordExportHistory(`تصدير تهيئة نسخة (${cfg.title})`, 'JSON', savedName, 1);
        notifyExported(savedName, 'JSON');
      }
    }
  } catch (err) {
    showToast(`❌ تعذر توليد أو تصدير النسخة: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function launchSavedBuild(id) {
  if (!assertDeveloperGeneratorAccess()) return;
  const b = state.generatedBuilds.find((x) => x.id === id);
  if (!b) return;
  applyEditionConfig(b, true);
  refreshAllModules();
  notifySaved(`تشغيل ${b.title} تلقائياً دون كلمة مرور`);
}

export function deleteSavedBuild(id) {
  if (!assertDeveloperGeneratorAccess()) return;
  state.generatedBuilds = state.generatedBuilds.filter((x) => x.id !== id);
  saveAll(false, null, { force: true });
  renderGeneratedBuilds();
  showToast('🗑️ تم حذف النسخة المحفوظة');
}

export function viewGeneratedBuildModal(id) {
  const b = state.generatedBuilds.find((x) => x.id === id);
  if (!b) return;
  const meta = getEditionMeta(b.editionType, b.branch);
  state.currentModalCase = null;
  const html = `
    <div class="fs-modal-tabs-stack">
      <div class="preview-section-card accent-purple">
        <div class="preview-section-head">
          <h4>🏭 ${esc(b.title)}</h4>
          <span class="badge badge-purple">${esc(meta.typeLabel)}</span>
        </div>
        <div class="preview-kv-grid">
          ${b.holderName ? `<div class="preview-kv-item"><b>المستلم / الجهة</b>${esc(b.holderName)}</div>` : ''}
          <div class="preview-kv-item"><b>تاريخ الإنشاء</b>${esc(b.createdAt || '—')}</div>
          <div class="preview-kv-item"><b>قفل منع الاستنساخ</b>${b.editionLocked !== false && b.editionType !== 'developer' ? '🔒 مغلقة ضد إعادة التوليد' : '🛠️ نسخة مطور'}</div>
          <div class="preview-kv-item"><b>عزل بيانات الفرع</b>${b.lockBranch ? '🔒 مفعل (بيانات الفرع فقط)' : '🌐 مفتوح لكل الفروع'}</div>
          <div class="preview-kv-item"><b>الربط السحابي</b>${b.autoCloud && b.cloudUrl ? `☁️ مفعل (${esc(b.cloudUrl)})` : '💾 حفظ محلي على الجهاز (LocalStorage)'}</div>
          <div class="preview-kv-item"><b>شاشة البدء</b>${esc(b.startTab || 'تلقائي')}</div>
        </div>
      </div>
      <div class="preview-section-card accent-teal">
        <div class="preview-section-head"><h4>🔗 رابط الدخول التلقائي</h4></div>
        <div class="info-box" style="direction:ltr;text-align:left;font-size:12px;word-break:break-all">${esc(b.launchUrl || '')}</div>
      </div>
    </div>
  `;
  configureModalActions({
    title: `🏭 تفاصيل النسخة: ${b.title}`,
    html,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><h3>🏭 ${esc(b.title)}</h3><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: false,
    editLabel: '🚀 تشغيل النسخة',
    onEdit: () => launchSavedBuild(b.id),
  });
}

export function renderGeneratedBuilds() {
  const cnt = document.getElementById('generatedBuildsCount');
  const el = document.getElementById('generatedBuildsList');
  if (cnt) cnt.textContent = String(state.generatedBuilds.length);
  if (!el) return;

  el.innerHTML =
    state.generatedBuilds
      .map((b) => {
        const meta = getEditionMeta(b.editionType, b.branch);
        return `<div class="case-card">
        <button type="button" class="link-name-btn" onclick="viewGeneratedBuildModal('${esc(b.id)}')">${meta.icon} ${esc(b.title)}</button> <span class="badge badge-purple">${esc(meta.shortLabel)}</span>
        <div class="meta">🔓 مفعّلة مسبقاً دون باسورد | ${b.editionLocked !== false && b.editionType !== 'developer' ? '🔒 ضد الاستنساخ' : '🛠️ مطور'} | ${b.lockBranch ? '🔒 عزل الفرع' : '🌐 جميع الفروع'} | 📅 ${esc(b.createdAt)}</div>
        <div class="row-btns">
          <button type="button" class="small purple" onclick="viewGeneratedBuildModal('${esc(b.id)}')">👁️ تفاصيل</button>
          <button type="button" class="small green" onclick="launchSavedBuild('${esc(b.id)}')">🚀 تشغيل</button>
          <button type="button" class="small teal" onclick="sendGeneratedEditionDirect('${esc(b.id)}')">📤 إرسال</button>
          <button type="button" class="small blue" onclick="safeCopyText('${esc(b.launchUrl)}', '🔗 تم نسخ الرابط')">🔗 نسخ</button>
          <button type="button" class="small red" onclick="deleteSavedBuild('${esc(b.id)}')">🗑️ حذف</button>
        </div>
      </div>`;
      })
      .join('') || '<p class="muted-text">لم يتم توليد نسخ مخصصة بعد — اختر أحد القوالب أعلاه لتوليد نسخة مفعّلة مسبقاً.</p>';
}

// ===== نسخة المطور =====
export function normalizeLegacyBranches() {
  state.cases.forEach((c) => {
    c.branch = normalizeBranchName(c.branch);
  });
  state.events.forEach((e) => {
    e.branch = normalizeBranchName(e.branch);
  });
  state.schedules.forEach((s) => {
    s.branch = normalizeBranchName(s.branch);
  });
  (state.caseSchedules || []).forEach((r) => {
    r.branch = normalizeBranchName(r.branch);
  });
  state.staff.forEach((st) => {
    st.branch = normalizeBranchName(st.branch);
  });
  saveAll();
  refreshAllModules();
  notifySaved('توحيد أسماء الفروع الأربعة');
}

export function refreshDeveloperPanel() {
  const statsEl = document.getElementById('devSystemStats');
  const cloudEl = document.getElementById('devCloudSummary');
  const intEl = document.getElementById('devIntegrityReport');
  const preEl = document.getElementById('devJsonPreview');
  if (!statsEl) return;

  let approxKb = 0;
  try {
    approxKb = Math.round(
      (JSON.stringify(state.cases).length +
        JSON.stringify(state.events).length +
        JSON.stringify(state.schedules).length +
        JSON.stringify(state.staff).length +
        JSON.stringify(state.reportArchive).length) /
        1024
    );
  } catch {
    approxKb = 0;
  }

  statsEl.innerHTML = `
    <button type="button" class="stat-btn" onclick="openStatModal('total')"><b>${state.cases.length}</b>الحالات</button>
    <button type="button" class="stat-btn" onclick="openStatModal('schedules')"><b>${state.schedules.length}</b>المواعيد</button>
    <button type="button" class="stat-btn" onclick="openStatModal('staff')"><b>${state.staff.length}</b>الموظفون</button>
    <button type="button" class="stat-btn" onclick="openStatModal('events')"><b>${state.events.length}</b>المناسبات</button>
    <button type="button" class="stat-btn" onclick="showSectionSubTab('sec-developer','sdev-json')"><b>${approxKb} KB</b>حجم البيانات</button>
  `;

  if (cloudEl) {
    renderFirebaseStatusPanels();
  }
  renderSparkQuotaPanels();
  renderErrorLogPanels();

  const natCounts = {};
  state.cases.forEach((c) => {
    if (c.national) natCounts[c.national] = (natCounts[c.national] || 0) + 1;
  });
  const dupNats = Object.keys(natCounts).filter((k) => natCounts[k] > 1);
  const nonOfficialCases = state.cases.filter((c) => !OFFICIAL_BRANCHES.includes(c.branch) && c.branch !== 'الإدارة المركزية');

  if (intEl) {
    intEl.innerHTML = `
      <b>أرقام قومية مكررة:</b> ${dupNats.length ? `⚠️ ${dupNats.length} (${esc(dupNats.join('، '))})` : '✅ لا يوجد تكرار'}<br>
      <b>سجلات بفروع غير أساسية:</b> ${nonOfficialCases.length ? `⚠️ ${nonOfficialCases.length} سجل` : '✅ جميع السجلات متوافقة'}<br>
      <b>عزل الفرع:</b> ${getRestrictedBranch() ? `🔒 مفعل على فرع ${esc(getRestrictedBranch())}` : '🌐 وضع الإدارة الكاملة / المطور'}<br>
      <b>النسخة النشطة:</b> ${esc(state.editionConfig.title)} (دخول تلقائي: ${state.editionConfig.autoLogin ? 'نعم' : 'لا'})
    `;
  }

  if (preEl) {
    const fbInfo = inspectFirebaseReadiness();
    preEl.textContent = JSON.stringify(
      {
        copyright: COPYRIGHT_TEXT,
        editionConfig: state.editionConfig,
        appSettings: state.appSettings,
        firebaseReadiness: fbInfo,
        counts: {
          cases: state.cases.length,
          events: state.events.length,
          attendance: state.attendance.length,
          gifts: state.gifts.length,
          schedules: state.schedules.length,
          caseSchedules: (state.caseSchedules || []).length,
          staff: state.staff.length,
          directives: state.directives.length,
          reportArchive: state.reportArchive.length,
          caseArchive: state.caseArchive.length,
          staffArchive: state.staffArchive.length,
          generatedBuilds: state.generatedBuilds.length,
          branchAccounts: (state.branchAccounts || []).length,
        },
        branches: getEditableBranches(),
      },
      null,
      2
    );
  }
  refreshDeveloperBranchesAdminPanel();
}

export function refreshDeveloperBranchesAdminPanel() {
  const container = document.getElementById('devBranchDeviceAdminPanel');
  if (!container) return;

  if (isCentralRestrictedEdition() || isGeneratorLockedEdition()) {
    container.innerHTML =
      '<div class="warning-box">🔒 إعدادات المطور وإدارة بيانات الفروع وإلغاء تفعيل الأجهزة متاحة حصرياً للمطور <b>أسامة الصماد</b> في نسخة المطور فقط — لا يمكن لحساب الإدارة المركزية أو أي فرع تعديل كلمة سر المطور أو هذه الإعدادات.</div>';
    return;
  }

  if (!isAuthorizedDeveloperOwner()) {
    container.innerHTML = `
      <div class="info-box">
        <b>🔐 تأكيد هوية المطور (أسامة الصماد) لفتح تعديل حسابات الفروع وإلغاء الأجهزة:</b>
        <div class="grid" style="margin-top:8px">
          <div>
            <label for="devQuickUnlockPass">كلمة سر المطور (أسامة الصماد) *</label>
            <input id="devQuickUnlockPass" type="password" placeholder="أدخل كلمة سر المطور..." autocomplete="current-password" />
          </div>
          <div style="display:flex;align-items:flex-end">
            <button type="button" class="purple" onclick="quickUnlockDeveloperFromSettings()">🔓 فتح إعدادات المطور</button>
          </div>
        </div>
      </div>`;
    return;
  }

  const accounts = Array.isArray(state.branchAccounts) ? state.branchAccounts : [];
  const currentDevId = state.deviceId || getOrCreateDeviceId();

  container.innerHTML = `
    <div class="info-box" style="margin-bottom:10px">
      <b>🛠️ إعدادات المطور الحصرية (أسامة الصماد):</b>
      معرف هذا الجهاز: <code dir="ltr">${esc(currentDevId)}</code> |
      مجموع الفروع في Firestore (<code>branches</code>): <b>${accounts.length}</b> |
      <button type="button" class="small green" style="margin-inline-start:8px" onclick="syncAllBranchesToFirestoreNow()">☁️ مزامنة جميع الفروع لـ Firestore</button>
    </div>
    <div class="cards-grid-compact">
      ${accounts
        .map((acc) => {
          const safeId = esc(acc.docId || sanitizeFirestoreDocId(acc.branchKey));
          const activeDevices = Array.isArray(acc.activeDevices) ? acc.activeDevices : [];
          const revokedIds = Array.isArray(acc.revokedDeviceIds) ? acc.revokedDeviceIds : [];
          return `<div class="case-card">
            <div class="section-head-row" style="margin-bottom:6px">
              <strong>🏢 ${esc(acc.displayName || acc.branchKey)}</strong>
              <span class="badge badge-purple">${esc(acc.branchKey)}</span>
            </div>
            <div class="grid">
              <div>
                <label>اسم عرض الفرع</label>
                <input id="devBrName_${safeId}" value="${esc(acc.displayName || acc.branchKey)}" />
              </div>
              <div>
                <label>اسم المستخدم (Username)</label>
                <input id="devBrUser_${safeId}" dir="ltr" value="${esc(acc.username)}" />
              </div>
              <div>
                <label>كلمة المرور (Password)</label>
                <input id="devBrPass_${safeId}" dir="ltr" value="${esc(acc.password)}" />
              </div>
            </div>
            <div class="row-btns" style="margin-top:8px">
              <button type="button" class="small green" onclick="saveDeveloperBranchChanges('${esc(acc.branchKey)}','${safeId}')">💾 حفظ وتحديث في Firestore</button>
              <button type="button" class="small orange" onclick="regenerateBranchCredentials('${esc(acc.branchKey)}')">🔄 توليد باسورد جديد</button>
              <button type="button" class="small blue" onclick="copyBranchCredentials('${esc(acc.branchKey)}')">📋 نسخ البيانات</button>
            </div>
            <div style="margin-top:10px;padding-top:8px;border-top:1px dashed var(--border-hairline);font-size:12.5px">
              <b>📱 الأجهزة المفعّلة (${activeDevices.length}):</b>
              ${
                activeDevices.length
                  ? activeDevices
                      .map(
                        (d) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:4px;flex-wrap:wrap">
                          <span><code dir="ltr">${esc(d.deviceId)}</code> (${esc(d.label || 'جهاز')})${d.deviceId === currentDevId ? ' <b>[هذا الجهاز]</b>' : ''}</span>
                          <button type="button" class="small red" onclick="revokeDeviceForBranch('${esc(acc.branchKey)}','${esc(d.deviceId)}')">🚫 إلغاء تفعيل الجهاز</button>
                        </div>`
                      )
                      .join('')
                  : '<div class="muted-text" style="margin:4px 0 0">لا توجد أجهزة مسجلة لهذا الفرع بعد.</div>'
              }
              ${
                revokedIds.length
                  ? `<div style="margin-top:6px"><b>🚫 الأجهزة الملغاة (${revokedIds.length}):</b>
                      ${revokedIds
                        .map(
                          (rid) => `<span style="display:inline-flex;align-items:center;gap:4px;margin:2px"><code dir="ltr">${esc(rid)}</code> <button type="button" class="small gray" onclick="unrevokeDeviceForBranch('${esc(acc.branchKey)}','${esc(rid)}')">♻️ إعادة السماح</button></span>`
                        )
                        .join('')}
                    </div>`
                  : ''
              }
            </div>
          </div>`;
        })
        .join('')}
    </div>`;
}

export async function quickUnlockDeveloperFromSettings() {
  if (isCentralRestrictedEdition() || isGeneratorLockedEdition()) {
    showToast('🔒 غير متاح في النسخ المقيدة');
    return false;
  }
  const pass = (document.getElementById('devQuickUnlockPass')?.value || '').trim();
  if (!pass) {
    showToast('⚠️ أدخل كلمة سر المطور أولاً');
    return false;
  }
  const nameInput = document.getElementById('devOwnerNameInput');
  const passInput = document.getElementById('devOwnerPassInput');
  if (nameInput) nameInput.value = DEVELOPER_DISPLAY_NAME;
  if (passInput) passInput.value = pass;
  return verifyDeveloperOwnerAccess();
}

export async function saveDeveloperBranchChanges(branchKey, safeId) {
  if (!assertDeveloperGeneratorAccess()) return false;
  const acc = ensureBranchAccountEntry(branchKey);
  if (!acc) return false;
  const newDisp = (document.getElementById(`devBrName_${safeId}`)?.value || '').trim();
  const newUser = (document.getElementById(`devBrUser_${safeId}`)?.value || '').trim();
  const newPass = (document.getElementById(`devBrPass_${safeId}`)?.value || '').trim();

  if (!newDisp || newUser.length < 2 || newPass.length < 3) {
    showToast('⚠️ أدخل اسماً صالحاً للفرع مع Username (حرفين+) وPassword (3 أحرف+)');
    return false;
  }
  acc.displayName = newDisp;
  acc.username = newUser;
  acc.password = newPass;
  acc.updatedBy = DEVELOPER_DISPLAY_NAME;
  acc.updatedAtMs = Date.now();
  saveAll(false, ['branchAccounts'], { force: true });
  const fsRes = await syncBranchRecordNow(acc, DEVELOPER_DISPLAY_NAME);
  refreshAllModules();
  refreshDeveloperBranchesAdminPanel();
  showToast(
    fsRes?.ok
      ? `✅ تم حفظ تعديلات (${newDisp}) ومزامنتها فوراً في Firestore (branches)`
      : `✅ تم حفظ تعديلات (${newDisp}) محلياً (branches)`
  );
  return true;
}

export async function revokeDeviceForBranch(branchKey, targetDeviceId) {
  if (!assertDeveloperGeneratorAccess()) return false;
  const acc = findBranchAccount(branchKey);
  if (!acc || !targetDeviceId) return false;
  acc.revokedDeviceIds = [...new Set([...(acc.revokedDeviceIds || []), targetDeviceId])];
  acc.activeDevices = (acc.activeDevices || []).filter((d) => d.deviceId !== targetDeviceId);
  acc.updatedBy = DEVELOPER_DISPLAY_NAME;
  acc.updatedAtMs = Date.now();
  saveAll(false, ['branchAccounts'], { force: true });
  await syncBranchRecordNow(acc, DEVELOPER_DISPLAY_NAME);
  renderGeneratorBranchesTable();
  refreshDeveloperBranchesAdminPanel();
  showToast(`🚫 تم إلغاء تفعيل الجهاز (${targetDeviceId}) للفرع (${acc.displayName})`);
  return true;
}

export async function unrevokeDeviceForBranch(branchKey, targetDeviceId) {
  if (!assertDeveloperGeneratorAccess()) return false;
  const acc = findBranchAccount(branchKey);
  if (!acc || !targetDeviceId) return false;
  acc.revokedDeviceIds = (acc.revokedDeviceIds || []).filter((id) => id !== targetDeviceId);
  acc.updatedBy = DEVELOPER_DISPLAY_NAME;
  acc.updatedAtMs = Date.now();
  saveAll(false, ['branchAccounts'], { force: true });
  await syncBranchRecordNow(acc, DEVELOPER_DISPLAY_NAME);
  renderGeneratorBranchesTable();
  refreshDeveloperBranchesAdminPanel();
  showToast(`♻️ تم إعادة السماح للجهاز (${targetDeviceId})`);
  return true;
}

export async function syncAllBranchesToFirestoreNow() {
  const res = await syncAllBranchesNow(DEVELOPER_DISPLAY_NAME);
  if (res?.ok) {
    showToast(`✅ تمت مزامنة ${res.synced} فروع مع Firestore (branches) بنجاح`);
  } else if (res?.reason === 'auth_required') {
    showToast('🔐 سجل الدخول بحساب Google أولاً لرفع جدول الفروع إلى Firestore');
  } else {
    showToast('⚠️ تعذر رفع جدول الفروع حالياً — تم الحفظ محلياً');
  }
  renderGeneratorBranchesTable();
  return res;
}

export function openDeviceRecoveryModal(defaultTab = 'branch') {
  const errEl = document.getElementById('deviceRecoveryError');
  if (errEl) errEl.textContent = '';
  const brBtn = document.getElementById('recTabBranchBtn');
  const devBtn = document.getElementById('recTabDevBtn');
  const brPane = document.getElementById('recPaneBranch');
  const devPane = document.getElementById('recPaneDev');
  const showDev = defaultTab === 'developer';
  if (brBtn) brBtn.classList.toggle('active', !showDev);
  if (devBtn) devBtn.classList.toggle('active', showDev);
  if (brPane) brPane.style.display = showDev ? 'none' : 'block';
  if (devPane) devPane.style.display = showDev ? 'block' : 'none';
  openModal('modalDeviceRecovery');
}

export async function recoverBranchDeviceWithCredentials() {
  const userIn = (document.getElementById('recBranchUsername')?.value || '').trim();
  const passIn = (document.getElementById('recBranchPassword')?.value || '').trim();
  const errEl = document.getElementById('deviceRecoveryError');
  if (errEl) errEl.textContent = '';

  if (!userIn || !passIn) {
    if (errEl) errEl.textContent = '⚠️ أدخل اسم المستخدم (Username) وكلمة المرور (Password) للفرع.';
    return false;
  }

  if (typeof window !== 'undefined' && typeof window.pullFirestoreNow === 'function') {
    try {
      await window.pullFirestoreNow(false);
    } catch {}
  }

  const accounts = Array.isArray(state.branchAccounts) ? state.branchAccounts : [];
  const matched = accounts.find(
    (b) => b.username.toLowerCase() === userIn.toLowerCase() && b.password === passIn
  );
  if (!matched) {
    if (errEl) errEl.textContent = '❌ بيانات الدخول غير صحيحة — راجع Username وPassword من مركز التوليد أو المطور.';
    return false;
  }

  const devId = state.deviceId || getOrCreateDeviceId();
  if (Array.isArray(matched.revokedDeviceIds) && matched.revokedDeviceIds.includes(devId)) {
    if (errEl) {
      errEl.textContent = '🚫 هذا الجهاز تم إلغاء تفعيله من إعدادات المطور ولا يمكن تفعيله إلا بعد إعادة السماح له.';
    }
    return false;
  }

  matched.activeDevices = Array.isArray(matched.activeDevices) ? matched.activeDevices : [];
  if (!matched.activeDevices.some((d) => d.deviceId === devId)) {
    matched.activeDevices.push({
      deviceId: devId,
      label: getCurrentDeviceLabel(),
      activatedAt: new Date().toISOString(),
    });
    matched.updatedAtMs = Date.now();
    saveAll(false, ['branchAccounts'], { force: true });
    syncBranchRecordNow(matched, matched.holderName || matched.displayName);
  }

  const isCentral = matched.branchKey === 'الإدارة المركزية';
  const cfg = {
    ...DEFAULT_EDITION_CONFIG,
    editionType: isCentral ? 'central' : 'branch',
    branch: matched.branchKey,
    title: isCentral ? matched.displayName : `نسخة فرع ${matched.displayName}`,
    holderName: matched.holderName || matched.displayName,
    autoLogin: true,
    autoCloud: true,
    lockBranch: !isCentral,
    allowGenerator: false,
    editionLocked: true,
    startTab: isCentral ? 'sec-central' : 'sec-case',
  };

  state.deviceRevoked = false;
  applyEditionConfig(cfg, true);
  refreshAllModules();
  renderSystemBannerStatus();
  const modal = document.getElementById('modalDeviceRecovery');
  if (modal) modal.classList.remove('open');
  showToast(`✅ تم تفعيل (${matched.displayName}) على هذا الجهاز والدخول مباشرة!`);
  return true;
}

export async function loginDeveloperFromModal() {
  const nameIn = (document.getElementById('recDevNameInput')?.value || DEVELOPER_DISPLAY_NAME).trim();
  const passIn = (document.getElementById('recDevPassInput')?.value || '').trim();
  const errEl = document.getElementById('deviceRecoveryError');
  if (errEl) errEl.textContent = '';

  if (!isDeveloperIdentityMatch(nameIn)) {
    if (errEl) errEl.textContent = '🚫 الحساب مخصص للمطور (أسامة الصماد) فقط.';
    return false;
  }

  const digest = await computeSaltedDevHash(passIn);
  let storedHash = '';
  try {
    storedHash = localStorage.getItem(DEV_OWNER_HASH_KEY) || '';
  } catch {}

  if (passIn !== DEVELOPER_MASTER_PASSCODE && (!storedHash || digest !== storedHash)) {
    if (errEl) errEl.textContent = '❌ كلمة سر المطور غير صحيحة.';
    return false;
  }

  devOwnerSessionUnlocked = true;
  try {
    localStorage.setItem(DEV_OWNER_HASH_KEY, digest);
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(DEV_OWNER_SESSION_KEY, '1');
  } catch {}

  const devCfg = {
    ...DEFAULT_EDITION_CONFIG,
    editionType: 'developer',
    branch: 'الابعاديه',
    title: 'نسخة المطور الشاملة - أسامة الصماد',
    holderName: DEVELOPER_DISPLAY_NAME,
    issuedBy: DEVELOPER_DISPLAY_NAME,
    autoLogin: true,
    autoCloud: true,
    lockBranch: false,
    allowGenerator: true,
    editionLocked: false,
    startTab: 'sec-developer',
  };

  state.deviceRevoked = false;
  applyEditionConfig(devCfg, true);
  refreshAllModules();
  renderSystemBannerStatus();
  const modal = document.getElementById('modalDeviceRecovery');
  if (modal) modal.classList.remove('open');
  showToast('🛠️ أهلاً بك يا أسامة الصماد — تم فتح نسخة المطور الكاملة بنجاح!');
  return true;
}

export function renderSystemBannerStatus() {
  const banner = document.getElementById('firestoreSystemBanner');
  if (!banner) return;
  const revoked = isCurrentDeviceRevoked();
  const fsStatus = typeof window !== 'undefined' ? window.__FIRESTORE_STATUS__ || null : null;

  if (revoked) {
    banner.style.display = 'block';
    banner.className = 'card warning-box';
    banner.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div>
          <b>🚫 تم إلغاء تفعيل هذا الجهاز من إعدادات المطور</b>
          <div style="font-size:13px;margin-top:2px">تواصل مع المطور (أسامة الصماد) أو أعد التفعيل ببيانات فرعك أو ادخل كنسخة مطور.</div>
        </div>
        <div class="row-btns" style="margin:0">
          <button type="button" class="small blue" onclick="openDeviceRecoveryModal('branch')">🔐 إعادة تفعيل فرع</button>
          <button type="button" class="small purple" onclick="openDeviceRecoveryModal('developer')">🛠️ دخول المطور</button>
        </div>
      </div>`;
    return;
  }

  if (fsStatus?.configured && fsStatus?.offlineDetected) {
    banner.style.display = 'block';
    banner.className = 'card info-box';
    banner.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
        <span>📴 <b>وضع العمل المحلي المفعل تلقائياً:</b> تعذر الاتصال بـ Firestore (لا يوجد إنترنت حالياً) — كافة بياناتك محفوظة بأمان على الجهاز.</span>
        <button type="button" class="small blue" onclick="openCloudModal()">☁️ فحص السحابة</button>
      </div>`;
    return;
  }

  banner.style.display = 'none';
}

export function showSectionSubTab(sectionId, subTabId) {
  const sec = document.getElementById(sectionId);
  if (!sec) return;
  const panels = [...sec.querySelectorAll('.section-subpanel')];
  if (!panels.length) return;

  const targetId = panels.some((p) => p.getAttribute('data-subtab') === subTabId)
    ? subTabId
    : panels[0].getAttribute('data-subtab');

  state.sectionSubTabs = state.sectionSubTabs || {};
  state.sectionSubTabs[sectionId] = targetId;

  panels.forEach((p) => {
    const isMatch = p.getAttribute('data-subtab') === targetId;
    p.setAttribute('data-active', isMatch ? 'true' : 'false');
  });

  sec.querySelectorAll('.subtab-bar button[data-subtab]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-subtab') === targetId);
  });

  if (sectionId === 'sec-today') {
    if (targetId === 'st-sessions' || targetId === 'st-upcoming') renderTodaySessions();
    if (targetId === 'st-alerts') renderIncompleteAlerts();
    if (targetId === 'st-directives') renderDirectivesPanel();
  }
  if (sectionId === 'sec-case' && targetId === 'sc-appointments') {
    renderCaseAppointmentsTab();
  }
  if (sectionId === 'sec-reports' && targetId === 'srep-builder') {
    generateReport();
  }
  if (sectionId === 'sec-staff' && targetId === 'sstf-workspace') {
    renderSpecialistWorkspace(state.focusedStaffId || '');
  }
  if (sectionId === 'sec-generator' && targetId === 'sgen-branches') {
    renderGeneratorBranchesTable();
  }
  if (sectionId === 'sec-export' && targetId === 'sexp-theme') {
    syncThemeControlsUI();
  }
}

export function showMainTab(id) {
  if (id === 'sec-generator' && isGeneratorLockedEdition()) {
    showToast('🔒 مركز توليد النسخ مغلق داخل النسخ المخصصة ومحمي ضد إعادة الاستنساخ');
    return;
  }
  if (id === 'sec-developer' && (isCentralRestrictedEdition() || isGeneratorLockedEdition())) {
    showToast('🔒 إعدادات المطور محصورة للمطور أسامة الصماد فقط ولا يمكن فتحها من حساب الإدارة المركزية أو الفروع');
    return;
  }

  const secBranch = document.getElementById('sec-branch');
  if (secBranch) secBranch.style.display = 'none';

  const sections = [
    'sec-today',
    'sec-case',
    'sec-central',
    'sec-events',
    'sec-schedules',
    'sec-staff',
    'sec-reports',
    'sec-archive',
    'sec-generator',
    'sec-developer',
    'sec-export',
  ];
  sections.forEach((s) => {
    const e = document.getElementById(s);
    if (e) e.style.display = s === id ? 'block' : 'none';
  });

  document.querySelectorAll('.sidebar-nav-btn').forEach((btn) => {
    const isMatch = btn.getAttribute('data-sec') === id;
    btn.classList.toggle('active', isMatch);
    if (isMatch) {
      const parentGroup = btn.closest('.sidebar-acc-group');
      const gId = parentGroup?.getAttribute('data-group-id');
      if (gId) toggleSidebarGroup(gId, true);
    }
  });

  const savedSub = state.sectionSubTabs?.[id];
  if (savedSub) {
    showSectionSubTab(id, savedSub);
  }

  const heroScopeEl = document.getElementById('heroBranchScopeBadge');
  if (heroScopeEl) {
    const restricted = getRestrictedBranch();
    const cfg = state.editionConfig || {};
    const meta = getEditionMeta(cfg.editionType, cfg.branch);
    heroScopeEl.textContent = restricted ? `🔒 فرع ${restricted}` : `${meta.icon} ${meta.shortLabel}`;
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (id === 'sec-today') {
    renderDashboardCompactOverview();
    renderTodaySessions();
    renderIncompleteAlerts();
    renderDirectivesPanel();
  }
  if (id === 'sec-reports') generateReport();
  if (id === 'sec-archive') renderArchiveModule();
  if (id === 'sec-schedules') renderSchedules();
  if (id === 'sec-staff') renderStaff();
  if (id === 'sec-central') renderCentralHub();
  if (id === 'sec-generator') {
    renderGeneratorPermissionUI();
    renderGeneratorBranchesTable();
    renderGeneratedBuilds();
  }
  if (id === 'sec-developer') refreshDeveloperPanel();
  if (id === 'sec-export') loadSettingsUI();
}

export function refreshAllModules() {
  syncTopbarHeightVar();
  try {
    applyDesktopSidebarCollapsedState(localStorage.getItem('kadroon_sidebar_collapsed') === '1');
  } catch {}
  initSidebarAccordionState();
  syncFullscreenButtonsUI();
  refreshBranchDropdowns();
  renderGeneratorPermissionUI();
  renderGeneratorBranchesTable();
  renderSystemBannerStatus();
  renderCases();
  renderEvents();
  renderAttendance();
  renderEventPrep();
  renderGiftsList();
  renderSchedules();
  renderCaseAppointmentsTab();
  renderTodaySessions();
  renderStaff();
  renderCentralHub();
  renderDirectivesPanel();
  renderIncompleteAlerts();
  renderAlertsBadge();
  renderDashboardCompactOverview();
  renderArchiveModule();
  renderGeneratedBuilds();
  renderSidebarBranches();
  loadSettingsUI();
  updateSelects();
  updateCodeField();

  if (typeof window.refreshOpenCasePreview === 'function') {
    window.refreshOpenCasePreview();
  }

  if (document.getElementById('caseAssignmentsBox') && !document.getElementById('caseAssignmentsBox').children.length) {
    renderSpecialtyBoxesAndAssignments(state.editingCode ? state.cases.find((c) => c.code === state.editingCode)?.assignments || [] : []);
  }
  if (document.getElementById('stfSpecialtiesBox') && !document.getElementById('stfSpecialtiesBox').children.length) {
    renderStaffSpecialtiesCheckboxes([]);
  }
  if (state.focusedStaffId) {
    renderSpecialistWorkspace(state.focusedStaffId);
  }
  previewScheduleConflictUI();

  const secBranch = document.getElementById('sec-branch');
  if (secBranch && secBranch.style.display !== 'none') {
    showBranchSubTab(state.currentBranchSubTab || 'bt-overview');
  }
  const secReports = document.getElementById('sec-reports');
  if (secReports && secReports.style.display !== 'none') {
    generateReport();
  }
  const secDev = document.getElementById('sec-developer');
  if (secDev && secDev.style.display !== 'none') {
    refreshDeveloperPanel();
  }
}

export function registerBranchHubGlobals() {
  Object.assign(window, {
    toggleBranchDrawer,
    toggleDesktopSidebarCollapse,
    syncTopbarHeightVar,
    renderSidebarBranches,
    selectBranch,
    showBranchSubTab,
    openBranchModal,
    openBranchMetricModal,
    showSectionSubTab,
    showMainTab,
    renderCentralHub,
    openCentralReport,
    exportCentralComparisonExcel,
    sendCentralDirective,
    acknowledgeDirective,
    deleteDirective,
    viewDirectiveModal,
    jumpToFixCase,
    jumpToFixStaff,
    runGlobalQuickSearch,
    selectQuickSearchItem,
    clearQuickSearch,
    addCustomBranch,
    deleteCustomBranch,
    loadWorkHoursUI,
    saveWorkHoursConfig,
    applyWorkHoursToUnsetStaff,
    resetWorkHoursConfig,
    saveGeneralSettings,
    updateGeneratorBranchVisibility,
    selectGeneratorPreset,
    resetToDefaultEdition,
    generateEditionBuild,
    sendGeneratedEditionDirect,
    launchSavedBuild,
    viewGeneratedBuildModal,
    deleteSavedBuild,
    verifyDeveloperOwnerAccess,
    lockDeveloperOwnerSession,
    isAuthorizedDeveloperOwner,
    isGeneratorLockedEdition,
    isCentralRestrictedEdition,
    isDeveloperSettingsAllowed,
    renderGeneratorPermissionUI,
    renderGeneratorBranchesTable,
    regenerateBranchCredentials,
    copyBranchCredentials,
    prepareEditionForBranchRow,
    refreshDeveloperBranchesAdminPanel,
    quickUnlockDeveloperFromSettings,
    saveDeveloperBranchChanges,
    revokeDeviceForBranch,
    unrevokeDeviceForBranch,
    syncAllBranchesToFirestoreNow,
    openDeviceRecoveryModal,
    recoverBranchDeviceWithCredentials,
    loginDeveloperFromModal,
    renderSystemBannerStatus,
    normalizeLegacyBranches,
    refreshDeveloperPanel,
    toggleSidebarGroup,
    toggleSidebarIconOnlyMode,
    toggleAppFullscreen,
    syncFullscreenButtonsUI,
    cycleQuickFontSize,
    renderDashboardCompactOverview,
    setDashboardCardTab,
  });
}

// إعادة تصدير دوال الاستدعاء المرجعي المستخدمة في القوالب النصية
export { viewCase, viewScheduleModal, viewStaffModal, viewEventModal, syncNowCloud };
