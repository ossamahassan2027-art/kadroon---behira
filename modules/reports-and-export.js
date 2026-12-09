import {
  APP_NAME,
  COPYRIGHT_TEXT,
  ORG_TITLE,
  getEditableBranches,
  getTodayISO,
  normalizeBranchName,
} from '../config/branches-and-cloud.js';
import {
  exportWorkbookXlsx,
  exportWordDocHtml,
  ltrSpanHtml,
  normalizeArabicDigits,
  normalizeDateInput,
  normalizeNationalIdInput,
  normalizePhoneInput,
  parseCsvText,
  safeCopyText,
  triggerSafeBlobDownload,
} from '../core/arabic-utils.js';
import { enqueueOperation } from '../core/idb-cache-and-queue.js';
import {
  getPaginatedSlice,
  observePaginationSentinels,
  registerPaginationRender,
  renderPaginationControlsHtml,
} from '../core/pagination.js';
import {
  buildOfficialStaffRecords,
  configureModalActions,
  esc,
  filterByBranchAccess,
  getRestrictedBranch,
  getSpecialtiesList,
  notifyExported,
  notifySaved,
  printHtmlContent,
  recordExportHistory,
  refreshAllViews,
  saveAll,
  showToast,
  state,
} from '../core/state-and-storage.js';
import { getFilteredCases } from './cases.js';
import { updateSelects } from './events.js';

const EXCEL_IMPORT_BATCH_SIZE = 50;

let currentReportPlainText = '';
let currentReportHtml = '';
let currentReportMeta = {
  type: 'summary',
  periodType: 'all',
  periodLabel: 'كل الفترات',
  branchLabel: 'جميع الفروع',
  title: 'تقرير ملخص شامل',
};

function downloadBlob(content, filename, mimeType) {
  return triggerSafeBlobDownload(content, filename, mimeType);
}

export function triggerFileImport(inputId) {
  try {
    const input = document.getElementById(inputId);
    if (!input) {
      showToast('⚠️ أداة اختيار الملف غير متاحة في الصفحة الحالية');
      return;
    }
    input.value = '';
    input.click();
  } catch (err) {
    showToast(`❌ تعذر فتح نافذة اختيار الملف: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

function getReportOptions() {
  const isChecked = (id, fallback = true) => {
    const el = document.getElementById(id);
    return el ? !!el.checked : fallback;
  };
  return {
    services: isChecked('optServices', true),
    follow: isChecked('optFollow', true),
    events: isChecked('optEvents', true),
    gifts: isChecked('optGifts', true),
    custom: isChecked('optCustom', true),
    notes: isChecked('optNotes', true),
    colCode: isChecked('colCode', true),
    colName: isChecked('colName', true),
    colNational: isChecked('colNational', true),
    colBirth: isChecked('colBirth', false),
    colGender: isChecked('colGender', true),
    colAge: isChecked('colAge', true),
    colGuardian: isChecked('colGuardian', true),
    colPhone: isChecked('colPhone', true),
    colBranch: isChecked('colBranch', true),
    colStatus: isChecked('colStatus', true),
    colDiag: isChecked('colDiag', true),
  };
}

export function toggleAllReportColumns(checked) {
  [
    'colCode',
    'colName',
    'colNational',
    'colBirth',
    'colGender',
    'colAge',
    'colGuardian',
    'colPhone',
    'colBranch',
    'colStatus',
    'colDiag',
    'optServices',
    'optFollow',
    'optEvents',
    'optGifts',
    'optCustom',
    'optNotes',
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.checked = !!checked;
  });
  generateReport();
}

export function toggleReportPeriodInputs() {
  const pType = document.getElementById('reportPeriodType')?.value || 'all';
  const dateInput = document.getElementById('reportPeriodDate');
  const endWrap = document.getElementById('reportPeriodEndWrap');
  if (dateInput && !dateInput.value) {
    dateInput.value = getTodayISO();
  }
  if (endWrap) {
    endWrap.style.display = pType === 'custom' ? 'block' : 'none';
  }
  generateReport();
}

function normalizeToISO(raw) {
  return normalizeDateInput(raw);
}

function getRecordDateISO(rec) {
  return (
    normalizeToISO(rec.isoDate) ||
    normalizeToISO(rec.updatedAtISO) ||
    normalizeToISO(rec.createdAtISO) ||
    normalizeToISO(rec.date) ||
    normalizeToISO(rec.lastFollow) ||
    normalizeToISO(rec.startDate) ||
    normalizeToISO(rec.eventDate) ||
    ''
  );
}

function getPeriodRange() {
  const periodType = document.getElementById('reportPeriodType')?.value || 'all';
  const refDate = document.getElementById('reportPeriodDate')?.value || getTodayISO();
  const endDate = document.getElementById('reportPeriodEndDate')?.value || refDate;

  if (periodType === 'all') {
    return { periodType, start: '', end: '', label: 'جميع الفترات' };
  }
  if (periodType === 'daily') {
    return { periodType, start: refDate, end: refDate, label: `تقرير يومي (${refDate})` };
  }
  if (periodType === 'weekly') {
    const base = new Date(`${refDate}T12:00:00`);
    const startObj = new Date(base);
    startObj.setDate(base.getDate() - 6);
    const start = startObj.toISOString().slice(0, 10);
    return { periodType, start, end: refDate, label: `تقرير أسبوعي (${start} إلى ${refDate})` };
  }
  if (periodType === 'monthly') {
    const ym = refDate.slice(0, 7);
    return { periodType, start: `${ym}-01`, end: `${ym}-31`, label: `تقرير شهري (${ym})` };
  }
  if (periodType === 'yearly') {
    const yr = refDate.slice(0, 4);
    return { periodType, start: `${yr}-01-01`, end: `${yr}-12-31`, label: `تقرير سنوي (${yr})` };
  }
  const s = startOrder(refDate, endDate);
  return { periodType, start: s.min, end: s.max, label: `فترة مخصصة (${s.min} إلى ${s.max})` };
}

function startOrder(a, b) {
  if (!a || !b) return { min: a || b, max: b || a };
  return a <= b ? { min: a, max: b } : { min: b, max: a };
}

function matchesPeriod(rec, range) {
  if (!range || range.periodType === 'all') return true;
  const iso = getRecordDateISO(rec);
  if (!iso) return false;
  return iso >= range.start && iso <= range.end;
}

function getCaseColumnDefinitions(opts) {
  const cols = [];
  if (opts.colCode) cols.push({ key: 'code', label: 'الكود', get: (c) => c.code || '—' });
  if (opts.colName) cols.push({ key: 'name', label: 'الاسم', get: (c) => c.name || '—' });
  if (opts.colNational) cols.push({ key: 'national', label: 'الرقم القومي', get: (c) => c.national || '—' });
  if (opts.colBirth) cols.push({ key: 'birth', label: 'تاريخ الميلاد', get: (c) => c.birth || '—' });
  if (opts.colGender) cols.push({ key: 'gender', label: 'النوع', get: (c) => c.gender || '—' });
  if (opts.colAge) cols.push({ key: 'age', label: 'السن', get: (c) => c.age || '—' });
  if (opts.colGuardian) cols.push({ key: 'guardian', label: 'ولي الأمر', get: (c) => c.guardian || '—' });
  if (opts.colPhone) cols.push({ key: 'phone', label: 'الهاتف', get: (c) => c.phone || '—' });
  if (opts.colBranch) cols.push({ key: 'branch', label: 'الفرع', get: (c) => c.branch || '—' });
  if (opts.colStatus) cols.push({ key: 'status', label: 'طبيعة الحالة', get: (c) => c.status || '—' });
  if (opts.colDiag) cols.push({ key: 'diag', label: 'التشخيص', get: (c) => c.diag || '—' });
  if (opts.services) cols.push({ key: 'pathwayStage', label: 'مرحلة المسار', get: (c) => c.pathwayStage || '—' });
  if (opts.services) cols.push({ key: 'services', label: 'الخدمات والتخصصات', get: (c) => c.services || '—' });
  if (opts.services) {
    cols.push({
      key: 'assignments',
      label: 'توزيع الأخصائيين',
      get: (c) =>
        Array.isArray(c.assignments) && c.assignments.length
          ? c.assignments.map((a) => `${a.specialty}: ${a.staffName || 'غير معين'}`).join(' | ')
          : '—',
    });
  }
  if (opts.follow) cols.push({ key: 'progress', label: 'التقدم / المتابعة', get: (c) => `${c.progress || '—'}${c.nextFollow ? ` (القادمة: ${c.nextFollow})` : ''}` });
  if (opts.notes) cols.push({ key: 'notes', label: 'الملاحظات', get: (c) => c.followNotes || c.reason || '—' });
  if (opts.custom) cols.push({ key: 'custom', label: 'حقول مخصصة', get: (c) => (c.custom || []).map((f) => `${f.name}: ${f.value}`).join(' | ') || '—' });
  return cols;
}

function renderCasesTableHtml(casesList, opts) {
  const cols = getCaseColumnDefinitions(opts);
  if (!cols.length) return '<p class="muted-text">لم يتم تحديد أي أعمدة للعرض.</p>';
  if (!casesList.length) return '<p class="muted-text">لا توجد حالات مطابقة للفترة والفرع المحددين.</p>';

  return `<div class="table-wrap"><table><thead><tr>${cols.map((col) => `<th>${esc(col.label)}</th>`).join('')}</tr></thead><tbody>
    ${casesList
      .map((c) => {
        return `<tr>${cols
          .map((col) => {
            const val = col.get(c);
            if (col.key === 'code' || col.key === 'name') {
              return `<td><button type="button" class="link-chip" onclick="viewCase('${esc(c.code)}')">${esc(val)}</button></td>`;
            }
            if (col.key === 'branch') {
              return `<td><button type="button" class="link-chip" onclick="openBranchModal('${esc(c.branch)}')">${esc(val)}</button></td>`;
            }
            if (col.key === 'phone' && c.phone) {
              return `<td><a class="inline-tel" href="tel:${esc(c.phone)}">${esc(c.phone)}</a></td>`;
            }
            if (col.key === 'national' || col.key === 'birth') {
              return `<td><button type="button" class="link-chip" onclick="viewCase('${esc(c.code)}')">${ltrSpanHtml(val)}</button></td>`;
            }
            if (col.key === 'guardian' || col.key === 'status' || col.key === 'diag') {
              return `<td><button type="button" class="link-chip" onclick="viewCase('${esc(c.code)}')">${esc(val)}</button></td>`;
            }
            return `<td>${esc(val)}</td>`;
          })
          .join('')}</tr>`;
      })
      .join('')}
  </tbody></table></div>`;
}

function getScopedCollections(range, selectedBranchFilter) {
  const restricted = getRestrictedBranch();
  const branchTarget = restricted || (selectedBranchFilter && selectedBranchFilter !== 'الكل' ? normalizeBranchName(selectedBranchFilter) : '');

  const casesAll = filterByBranchAccess(state.cases).filter((c) => !branchTarget || normalizeBranchName(c.branch) === branchTarget);
  const schAll = filterByBranchAccess(state.schedules).filter((s) => !branchTarget || normalizeBranchName(s.branch) === branchTarget);
  const staffAll = filterByBranchAccess(state.staff).filter((st) => !branchTarget || normalizeBranchName(st.branch) === branchTarget);
  const eventsAll = filterByBranchAccess(state.events).filter((e) => !branchTarget || normalizeBranchName(e.branch) === branchTarget);

  const cases = casesAll.filter((c) => matchesPeriod(c, range));
  const schedules = schAll.filter((s) => matchesPeriod(s, range));
  const staff = staffAll.filter((st) => (range.periodType === 'all' ? true : !getRecordDateISO(st) || matchesPeriod(st, range)));
  const events = eventsAll.filter((e) => matchesPeriod(e, range));

  const allowedCaseCodes = new Set(casesAll.map((c) => c.code));
  const gifts = state.gifts.filter((g) => allowedCaseCodes.has(g.caseCode) && matchesPeriod(g, range));
  const attendance = state.attendance.filter((a) => allowedCaseCodes.has(a.caseCode) && matchesPeriod(a, range));

  return { cases, schedules, staff, events, gifts, attendance, branchTarget };
}

function buildBranchSummaryBlock(branchName, range = { periodType: 'all' }) {
  const norm = normalizeBranchName(branchName);
  const bCases = state.cases.filter((c) => normalizeBranchName(c.branch) === norm && matchesPeriod(c, range));
  const bSch = state.schedules.filter((s) => normalizeBranchName(s.branch) === norm && matchesPeriod(s, range));
  const bStaff = state.staff.filter((s) => normalizeBranchName(s.branch) === norm);
  const bEvents = state.events.filter((e) => normalizeBranchName(e.branch) === norm && matchesPeriod(e, range));
  const bCaseCodes = new Set(state.cases.filter((c) => normalizeBranchName(c.branch) === norm).map((c) => c.code));
  const bGifts = state.gifts.filter((g) => bCaseCodes.has(g.caseCode) && matchesPeriod(g, range));
  return {
    branchName: norm,
    total: bCases.length,
    active: bCases.filter((c) => c.status === 'نشطة').length,
    wait: bCases.filter((c) => c.status === 'انتظار').length,
    cut: bCases.filter((c) => c.status === 'منقطع').length,
    done: bCases.filter((c) => c.status === 'انهى برامجه').length,
    schedules: bSch.length,
    staff: bStaff.length,
    events: bEvents.length,
    gifts: bGifts.filter((g) => (g.giftReceived || '').includes('استلم')).length,
    meals: bGifts.filter((g) => (g.mealReceived || '').includes('استلم')).length,
    bCases,
    bSch,
    bStaff,
    bEvents,
  };
}

function computeScheduleStats(schedulesList) {
  let done = 0;
  let absent = 0;
  let cut = 0;
  let wait = 0;
  let scheduled = 0;

  (schedulesList || []).forEach((s) => {
    const st = String(s.status || '');
    if (st.includes('تم الحضور') || st.includes('حضر')) done++;
    else if (st.includes('غائب')) absent++;
    else if (st.includes('ملغي') || st.includes('منقطع')) cut++;
    else if (st.includes('مؤجل') || st.includes('انتظار')) wait++;
    else scheduled++;
  });

  return {
    total: (schedulesList || []).length,
    done,
    absent,
    cut,
    wait,
    scheduled,
  };
}

function buildSpecialistSessionRows(range, branchFilter) {
  const restricted = getRestrictedBranch();
  const branchTarget = restricted || (branchFilter && branchFilter !== 'الكل' ? normalizeBranchName(branchFilter) : '');
  const staffPool = filterByBranchAccess(state.staff).filter((st) => !branchTarget || normalizeBranchName(st.branch) === branchTarget);
  const visibleCases = filterByBranchAccess(state.cases);
  const periodSchedules = filterByBranchAccess(state.schedules).filter((s) => matchesPeriod(s, range));

  return staffPool.map((st) => {
    const assignedCases = visibleCases.filter((c) =>
      Array.isArray(c.assignments) && c.assignments.some((a) => a.staffId === st.id || a.staffName === st.name)
    );
    const stSchedules = periodSchedules.filter((s) => s.staffName === st.name);
    const stStats = computeScheduleStats(stSchedules);
    const caseCodesSet = new Set([...assignedCases.map((c) => c.code), ...stSchedules.filter((s) => s.caseCode).map((s) => s.caseCode)]);
    return {
      staff: st,
      assignedCasesCount: assignedCases.length,
      linkedCasesCount: caseCodesSet.size,
      ...stStats,
      schedules: stSchedules,
    };
  });
}

export function generateReport() {
  const preview = document.getElementById('reportPreview');
  if (!preview) return;

  const type = document.getElementById('reportType')?.value || 'summary';
  const branchSelectVal = document.getElementById('reportBranch')?.value || 'الابعاديه';
  const restricted = getRestrictedBranch();
  const branchParam = restricted || (branchSelectVal === 'الكل' ? 'الكل' : normalizeBranchName(branchSelectVal));
  const evId = document.getElementById('reportEvent')?.value || '';
  const caseCode = document.getElementById('reportCase')?.value || '';
  const opts = getReportOptions();
  const range = getPeriodRange();

  const scoped = getScopedCollections(range, type === 'branchSingle' ? branchParam : restricted || '');

  let reportTitle = 'تقرير شامل';
  let html = `<div style="border-bottom:2px solid #0f766e;padding-bottom:8px;margin-bottom:10px">
    <h3 style="margin:0;color:#0f766e">${esc(ORG_TITLE)}</h3>
    <div style="font-size:12px;color:#475569">تاريخ الإصدار: ${esc(new Date().toLocaleDateString('ar-EG'))} | الفترة: <b>${esc(range.label)}</b> | النطاق: <b>${esc(restricted || (type === 'branchSingle' ? branchParam : 'جميع الفروع المتاحة'))}</b></div>
  </div>`;

  if (type === 'summary') {
    reportTitle = `تقرير ملخص شامل - ${range.label}`;
    html += `<h4>📊 تقرير ملخص شامل (${esc(range.label)})</h4>
      <ul>
        <li>إجمالي الحالات في الفترة: <b>${scoped.cases.length}</b></li>
        <li>نشطة: <b>${scoped.cases.filter((c) => c.status === 'نشطة').length}</b> | انتظار: <b>${scoped.cases.filter((c) => c.status === 'انتظار').length}</b> | منقطع: <b>${scoped.cases.filter((c) => c.status === 'منقطع').length}</b> | أنهى برامجه: <b>${scoped.cases.filter((c) => c.status === 'انهى برامجه').length}</b></li>
        <li>المواعيد: <b>${scoped.schedules.length}</b> | الموظفون: <b>${scoped.staff.length}</b> | المناسبات: <b>${scoped.events.length}</b></li>
        <li>الهدايا الموزعة: <b>${scoped.gifts.filter((g) => (g.giftReceived || '').includes('استلم')).length}</b> | الوجبات: <b>${scoped.gifts.filter((g) => (g.mealReceived || '').includes('استلم')).length}</b></li>
      </ul>
      ${scoped.cases.length ? `<h5>📋 جدول الحالات المطابقة:</h5>${renderCasesTableHtml(scoped.cases, opts)}` : ''}`;
  } else if (type === 'detailedCases') {
    reportTitle = `تقرير تفصيلي للحالات (أعمدة مخصصة) - ${range.label}`;
    html += `<h4>📋 تقرير الحالات التفصيلي حسب الأعمدة المختارة (${scoped.cases.length} حالة)</h4>`;
    html += renderCasesTableHtml(scoped.cases, opts);
  } else if (type === 'allBranchesConsolidated') {
    reportTitle = `تقرير الإدارة المركزية المجمع - ${range.label}`;
    const branchesToList = restricted ? [restricted] : getEditableBranches();
    const rows = branchesToList.map((b) => buildBranchSummaryBlock(b, range));
    html += `<h4>🏛️ تقرير الإدارة المركزية المجمع (${esc(range.label)})</h4>
      <div class="table-wrap"><table><thead><tr><th>الفرع</th><th>الحالات</th><th>نشطة</th><th>انتظار</th><th>منقطع</th><th>أنهى</th><th>المواعيد</th><th>الموظفون</th><th>المناسبات</th><th>هدايا</th></tr></thead><tbody>
      ${rows
        .map(
          (r) =>
            `<tr><td><button type="button" class="link-chip" onclick="openBranchModal('${esc(r.branchName)}')"><b>${esc(r.branchName)}</b></button></td><td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branchName)}','total')">${r.total}</button></td><td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branchName)}','active')">${r.active}</button></td><td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branchName)}','wait')">${r.wait}</button></td><td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branchName)}','cut')">${r.cut}</button></td><td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branchName)}','done')">${r.done}</button></td><td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branchName)}','schedules')">${r.schedules}</button></td><td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branchName)}','staff')">${r.staff}</button></td><td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branchName)}','events')">${r.events}</button></td><td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(r.branchName)}','gifts')">${r.gifts}</button></td></tr>`
        )
        .join('')}
      </tbody></table></div>`;
  } else if (type === 'branchSingle') {
    const targetB = branchParam === 'الكل' ? (restricted || 'الابعاديه') : branchParam;
    const r = buildBranchSummaryBlock(targetB, range);
    reportTitle = `تقرير فرع ${targetB} - ${range.label}`;
    html += `<h4>🏢 تقرير خاص بفرع: <button type="button" class="link-chip" onclick="openBranchModal('${esc(targetB)}')">${esc(targetB)}</button> (${esc(range.label)})</h4>
      <p><b>إجمالي الحالات:</b> ${r.total} (نشطة: ${r.active} | انتظار: ${r.wait} | منقطع: ${r.cut} | أنهى برامجه: ${r.done})<br>
      <b>المواعيد:</b> ${r.schedules} | <b>الموظفون:</b> ${r.staff} | <b>المناسبات:</b> ${r.events} | <b>الهدايا:</b> ${r.gifts} | <b>الوجبات:</b> ${r.meals}</p>
      <h5>📁 حالات الفرع:</h5>
      ${renderCasesTableHtml(r.bCases, opts)}
      <h5>👥 موظفو الفرع:</h5>
      ${r.bStaff.map((s) => `<div>• <button type="button" class="link-chip" onclick="viewStaffModal('${esc(s.id)}')">${esc(s.name)}</button> - ${esc(s.role)} (${s.phone ? `<a class="inline-tel" href="tel:${esc(s.phone)}">${esc(s.phone)}</a>` : '—'})</div>`).join('') || '<p>لا يوجد موظفون</p>'}`;
  } else if (type === 'byStatus') {
    reportTitle = `تقرير حسب طبيعة الحالة - ${range.label}`;
    ['نشطة', 'انتظار', 'منقطع', 'انهى برامجه'].forEach((st) => {
      const grp = scoped.cases.filter((c) => c.status === st);
      html += `<h4>${esc(st)} (${grp.length})</h4>` + (grp.length ? renderCasesTableHtml(grp, opts) : '<div>لا يوجد</div>');
    });
  } else if (type === 'byBranch') {
    reportTitle = `تقرير حسب الفرع - ${range.label}`;
    const allBr = restricted
      ? [restricted]
      : [...new Set([...getEditableBranches(), ...scoped.cases.map((c) => normalizeBranchName(c.branch))])];
    allBr.forEach((br) => {
      const grp = scoped.cases.filter((c) => normalizeBranchName(c.branch) === br);
      html += `<h4>🏢 <button type="button" class="link-chip" onclick="openBranchModal('${esc(br)}')">${esc(br)}</button> (${grp.length})</h4>` + (grp.length ? renderCasesTableHtml(grp, opts) : '<div>لا يوجد</div>');
    });
  } else if (type === 'byDiag') {
    reportTitle = `تقرير حسب التشخيص - ${range.label}`;
    const diags = [...new Set(scoped.cases.map((c) => c.diag || 'غير محدد'))];
    html += `<h4>🩺 تقرير حسب التشخيص (${esc(range.label)})</h4>`;
    if (!diags.length) {
      html += '<p>لا توجد حالات مطابقة للفترة المحددة</p>';
    } else {
      diags.forEach((d) => {
        const grp = scoped.cases.filter((c) => (c.diag || 'غير محدد') === d);
        html += `<div><b>${esc(d)}:</b> ${grp.length} حالة (${grp.map((x) => `<button type="button" class="link-chip" onclick="viewCase('${esc(x.code)}')">${esc(x.name)}</button>`).join('، ')})</div>`;
      });
    }
  } else if (type === 'schedules') {
    reportTitle = `تقرير جدول المواعيد - ${range.label}`;
    html += `<h4>📅 تقرير جدول المواعيد (${scoped.schedules.length}) - ${esc(range.label)}</h4>`;
    html +=
      `<div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>الوقت</th><th>الفرع</th><th>الحالة/النطاق</th><th>النوع</th><th>المسؤول</th><th>حالة الموعد</th></tr></thead><tbody>` +
      (scoped.schedules
        .map((s) => {
          const stObj = state.staff.find((x) => x.name === s.staffName);
          return `<tr>
            <td><button type="button" class="link-chip" onclick="viewScheduleModal('${esc(s.id)}')">${esc(s.date)}</button></td>
            <td>${esc(s.time || '')}</td>
            <td><button type="button" class="link-chip" onclick="openBranchModal('${esc(s.branch)}')">${esc(s.branch)}</button></td>
            <td>${s.caseCode ? `<button type="button" class="link-chip" onclick="viewCase('${esc(s.caseCode)}')">${esc(s.caseName || s.caseCode)}</button>` : 'عام'}</td>
            <td>${esc(s.type)}</td>
            <td>${stObj ? `<button type="button" class="link-chip" onclick="viewStaffModal('${esc(stObj.id)}')">${esc(s.staffName)}</button>` : esc(s.staffName || '—')}</td>
            <td>${esc(s.status)}</td>
          </tr>`;
        })
        .join('') || '<tr><td colspan="7" style="text-align:center">لا توجد مواعيد مطابقة</td></tr>') +
      `</tbody></table></div>`;
  } else if (type === 'staff') {
    reportTitle = `تقرير موظفي المركز - ${range.label}`;
    html += `<h4>👥 تقرير موظفي المركز (${scoped.staff.length})</h4>`;
    html +=
      `<div class="table-wrap"><table><thead><tr><th>م</th><th>الاسم</th><th>التخصص</th><th>الفرع</th><th>مركز الشباب / المقر</th><th>الهاتف</th><th>الشفت</th><th>الحالة</th></tr></thead><tbody>` +
      (scoped.staff
        .map(
          (st, idx) =>
            `<tr><td>${esc(st.seq || idx + 1)}</td><td><button type="button" class="link-chip" onclick="viewStaffModal('${esc(st.id)}')">${esc(st.name)}</button>${st.isBranchManager ? ' ⭐' : ''}</td><td>${esc(st.role)}</td><td><button type="button" class="link-chip" onclick="openBranchModal('${esc(st.branch)}')">${esc(st.branch)}</button></td><td>${esc(st.center || '—')}</td><td>${st.phone ? `<a class="inline-tel" href="tel:${esc(st.phone)}">${esc(st.phone)}</a>` : 'غير مسجل'}</td><td>${esc(st.shift || '—')}</td><td>${esc(st.status || '')}</td></tr>`
        )
        .join('') || '<tr><td colspan="8" style="text-align:center">لا يوجد موظفون</td></tr>') +
      `</tbody></table></div>`;
  } else if (type === 'event') {
    const ev = state.events.find((e) => e.id === evId);
    if (!ev) {
      html += `<p>اختر مناسبة لعرض تقريرها.</p>`;
    } else {
      reportTitle = `تقرير مناسبة (${ev.name})`;
      const att = state.attendance.filter((a) => a.eventId === ev.id);
      const gs = state.gifts.filter((g) => g.eventId === ev.id);
      html += `<h4>🎉 تقرير مناسبة: <button type="button" class="link-chip" onclick="viewEventModal('${esc(ev.id)}')">${esc(ev.name)}</button></h4>
        <p><b>التاريخ:</b> ${esc(ev.date)} | <b>الفرع:</b> <button type="button" class="link-chip" onclick="openBranchModal('${esc(ev.branch)}')">${esc(ev.branch)}</button> | <b>النوع:</b> ${esc(ev.type)}<br>
        <b>الشركاء:</b> ${esc(ev.partners || '—')} | <b>المستهدف:</b> ${esc(ev.target || '—')}</p>`;
      if (opts.events) {
        html += `<h5>✅ الموافقات والحضور (${att.length}):</h5>` + (att.map((a) => `<div>• <button type="button" class="link-chip" onclick="viewCase('${esc(a.caseCode)}')">${esc(a.caseName)}</button> - ${esc(a.status)}</div>`).join('') || '<div>لا يوجد</div>');
      }
      if (opts.gifts) {
        html += `<h5>🎁 الهدايا والوجبات (${gs.length}):</h5>` + (gs.map((g) => `<div>• <button type="button" class="link-chip" onclick="viewCase('${esc(g.caseCode)}')">${esc(g.caseName)}</button> - ${esc(g.giftType)} (${esc(g.giftReceived)}) - ${esc(g.mealReceived)}</div>`).join('') || '<div>لا يوجد</div>');
      }
    }
  } else if (type === 'case') {
    const c = state.cases.find((x) => x.code === caseCode);
    if (!c) {
      html += `<p>اختر حالة لعرض تقريرها.</p>`;
    } else {
      reportTitle = `تقرير الحالة (${c.name})`;
      html += `<h4>📁 تقرير الحالة: <button type="button" class="link-chip" onclick="viewCase('${esc(c.code)}')">${esc(c.name)} (${esc(c.code)})</button></h4>
        <p>${opts.colNational ? `<b>الرقم القومي:</b> ${esc(c.national || '—')} | ` : ''}${opts.colAge ? `<b>السن:</b> ${esc(c.age || '—')} | ` : ''}${opts.colGender ? `<b>النوع:</b> ${esc(c.gender || '—')}<br>` : ''}
        ${opts.colGuardian ? `<b>ولي الأمر:</b> ${esc(c.guardian || '—')} | ` : ''}${opts.colPhone ? `<b>الهاتف:</b> ${esc(c.phone || '—')} | ` : ''}${opts.colBranch ? `<b>الفرع:</b> ${esc(c.branch)}<br>` : ''}
        ${opts.colStatus ? `<b>طبيعة الحالة:</b> ${esc(c.status)} | ` : ''}${opts.colDiag ? `<b>التشخيص:</b> ${esc(c.diag)}` : ''}</p>`;
      if (opts.services) html += `<p><b>الخدمات المطلوبة:</b> ${esc(c.services || '—')}<br><b>الخطة:</b> ${esc(c.plan || '—')}</p>`;
      if (opts.follow) html += `<p><b>التقدم:</b> ${esc(c.progress || '—')} | <b>آخر متابعة:</b> ${esc(c.lastFollow || '—')} | <b>القادمة:</b> ${esc(c.nextFollow || '—')}</p>`;
      if (opts.notes) html += `<p><b>ملاحظات المتابعة:</b> ${esc(c.followNotes || '—')}<br><b>سبب الزيارة:</b> ${esc(c.reason || '—')}</p>`;
      if (opts.custom) html += `<p><b>حقول مخصصة:</b> ${esc((c.custom || []).map((f) => `${f.name}: ${f.value}`).join(' | ') || 'لا يوجد')}</p>`;
      if (opts.events) {
        const att = state.attendance.filter((a) => a.caseCode === c.code);
        html += `<p><b>المناسبات:</b> ${esc(att.map((a) => `${a.eventName} (${a.status})`).join(' | ') || 'لا يوجد')}</p>`;
      }
      if (opts.gifts) {
        const gs = state.gifts.filter((g) => g.caseCode === c.code);
        html += `<p><b>الهدايا والوجبات:</b> ${esc(gs.map((g) => `${g.giftType} - ${g.giftReceived}`).join(' | ') || 'لا يوجد')}</p>`;
      }
    }
  } else if (type === 'sessionsBySpecialist') {
    reportTitle = `تقرير عدد الجلسات والحالات لكل أخصائي - ${range.label}`;
    const spRows = buildSpecialistSessionRows(range, '');
    const totalAllSessions = spRows.reduce((sum, r) => sum + r.total, 0);
    const totalAllDone = spRows.reduce((sum, r) => sum + r.done, 0);
    html += `<h4>🧑‍⚕️ تقرير الجلسات والحالات لكل أخصائي (${esc(range.label)})</h4>
      <p><b>عدد الأخصائيين/الموظفين:</b> ${spRows.length} | <b>إجمالي الجلسات في الفترة:</b> ${totalAllSessions} | <b>تم الحضور:</b> ${totalAllDone}</p>
      <div class="table-wrap"><table class="tabular-nums"><thead>
        <tr><th>الأخصائي</th><th>التخصص</th><th>الفرع</th><th>الحالات المعينة</th><th>المرتبطة بالجلسات</th><th>إجمالي الجلسات</th><th>تم ✅</th><th>غائب ⚠️</th><th>ملغي/منقطع 🔴</th><th>مؤجل ⏸️</th><th>مجدول 🕒</th></tr>
      </thead><tbody>
      ${
        spRows
          .map(
            (r) => `<tr>
              <td><button type="button" class="link-chip" onclick="openSpecialistCasesModal('${esc(r.staff.id)}')"><b>${esc(r.staff.name)}</b></button></td>
              <td>${esc(r.staff.role)}</td>
              <td><button type="button" class="link-chip" onclick="openBranchModal('${esc(r.staff.branch)}')">${esc(r.staff.branch)}</button></td>
              <td><button type="button" class="link-chip" onclick="openSpecialistCasesModal('${esc(r.staff.id)}')">${r.assignedCasesCount}</button></td>
              <td><button type="button" class="link-chip" onclick="openSpecialistCasesModal('${esc(r.staff.id)}')">${r.linkedCasesCount}</button></td>
              <td><button type="button" class="link-chip" onclick="openSpecialistCasesModal('${esc(r.staff.id)}')"><b>${r.total}</b></button></td>
              <td><button type="button" class="link-chip" onclick="openSpecialistCasesModal('${esc(r.staff.id)}')">${r.done}</button></td>
              <td><button type="button" class="link-chip" onclick="openSpecialistCasesModal('${esc(r.staff.id)}')">${r.absent}</button></td>
              <td><button type="button" class="link-chip" onclick="openSpecialistCasesModal('${esc(r.staff.id)}')">${r.cut}</button></td>
              <td><button type="button" class="link-chip" onclick="openSpecialistCasesModal('${esc(r.staff.id)}')">${r.wait}</button></td>
              <td><button type="button" class="link-chip" onclick="openSpecialistCasesModal('${esc(r.staff.id)}')">${r.scheduled}</button></td>
            </tr>`
          )
          .join('') || '<tr><td colspan="11" style="text-align:center">لا يوجد أخصائيون مسجلون حالياً</td></tr>'
      }
      </tbody></table></div>`;
  } else if (type === 'sessionsByBranch') {
    reportTitle = `تقرير عدد الجلسات والحالات لكل فرع - ${range.label}`;
    const branchesToList = restricted ? [restricted] : [...getEditableBranches(), 'الإدارة المركزية'];
    html += `<h4>🏢 تقرير عدد الجلسات والحالات لكل فرع (${esc(range.label)})</h4>
      <div class="table-wrap"><table class="tabular-nums"><thead>
        <tr><th>الفرع / الوحدة</th><th>إجمالي الحالات</th><th>حالات موزعة على تخصص</th><th>نشطة</th><th>إجمالي الجلسات</th><th>تم ✅</th><th>غائب ⚠️</th><th>ملغي/منقطع 🔴</th><th>مؤجل ⏸️</th><th>مجدول 🕒</th><th>الموظفون</th></tr>
      </thead><tbody>
      ${branchesToList
        .map((br) => {
          const bStats = buildBranchSummaryBlock(br, range);
          const sStats = computeScheduleStats(bStats.bSch);
          const assignedCount = bStats.bCases.filter((c) => Array.isArray(c.assignments) && c.assignments.length > 0).length;
          return `<tr>
            <td><button type="button" class="link-chip" onclick="openBranchModal('${esc(br)}')"><b>${esc(br)}</b></button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','total')">${bStats.total}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','total')">${assignedCount}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','active')">${bStats.active}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')"><b>${sStats.total}</b></button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')">${sStats.done}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')">${sStats.absent}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')">${sStats.cut}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')">${sStats.wait}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')">${sStats.scheduled}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','staff')">${bStats.staff}</button></td>
          </tr>`;
        })
        .join('')}
      </tbody></table></div>`;
  } else if (type === 'sessionsAllBranchesTotal') {
    reportTitle = `التقرير الإجمالي للجلسات والحالات (كل الفروع) - ${range.label}`;
    const branchesToList = restricted ? [restricted] : [...getEditableBranches(), 'الإدارة المركزية'];
    const allCasesScoped = scoped.cases;
    const allSchStats = computeScheduleStats(scoped.schedules);
    const specs = getSpecialtiesList();

    html += `<h4>🏛️ التقرير الإجمالي للجلسات والحالات على مستوى كافة الفروع (${esc(range.label)})</h4>
      <ul>
        <li><b>إجمالي الحالات المسجلة في الفترة:</b> ${allCasesScoped.length} (نشطة: ${allCasesScoped.filter((c) => c.status === 'نشطة').length} | انتظار: ${allCasesScoped.filter((c) => c.status === 'انتظار').length} | منقطع: ${allCasesScoped.filter((c) => c.status === 'منقطع').length} | أنهى برامجه: ${allCasesScoped.filter((c) => c.status === 'انهى برامجه').length})</li>
        <li><b>إجمالي الجلسات والمواعيد في الفترة:</b> ${allSchStats.total} (تم الحضور: ${allSchStats.done} | غائب: ${allSchStats.absent} | ملغي: ${allSchStats.cut} | مؤجل: ${allSchStats.wait} | مجدول: ${allSchStats.scheduled})</li>
        <li><b>إجمالي الموظفين والأخصائيين المتاحين:</b> ${scoped.staff.length}</li>
      </ul>
      <h5>📊 تفصيل الجلسات والحالات حسب الفرع:</h5>
      <div class="table-wrap"><table class="tabular-nums"><thead>
        <tr><th>الفرع</th><th>الحالات</th><th>الجلسات</th><th>تم ✅</th><th>غائب ⚠️</th><th>ملغي 🔴</th><th>مؤجل ⏸️</th><th>مجدول 🕒</th></tr>
      </thead><tbody>
      ${branchesToList
        .map((br) => {
          const bStats = buildBranchSummaryBlock(br, range);
          const sStats = computeScheduleStats(bStats.bSch);
          return `<tr>
            <td><button type="button" class="link-chip" onclick="openBranchModal('${esc(br)}')"><b>${esc(br)}</b></button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','total')">${bStats.total}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')"><b>${sStats.total}</b></button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')">${sStats.done}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')">${sStats.absent}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')">${sStats.cut}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')">${sStats.wait}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchMetricModal('${esc(br)}','schedules')">${sStats.scheduled}</button></td>
          </tr>`;
        })
        .join('')}
      </tbody></table></div>
      <h5>🩺 التوزيع على التخصصات الأساسية:</h5>
      <div class="table-wrap"><table class="tabular-nums"><thead><tr><th>التخصص</th><th>حالات موزعة على التخصص</th><th>جلسات مسجلة بالتخصص</th></tr></thead><tbody>
      ${specs
        .map((sp) => {
          const spCases = allCasesScoped.filter(
            (c) => (Array.isArray(c.assignments) && c.assignments.some((a) => a.specialty === sp)) || (c.services || '').includes(sp)
          ).length;
          const spSch = scoped.schedules.filter((s) => s.specialty === sp || (s.type || '').includes(sp)).length;
          return `<tr><td><button type="button" class="link-chip" onclick="openSpecialtyModal('${esc(sp)}')"><b>${esc(sp)}</b></button></td><td><button type="button" class="link-chip" onclick="openSpecialtyModal('${esc(sp)}')">${spCases}</button></td><td><button type="button" class="link-chip" onclick="openSpecialtyModal('${esc(sp)}')">${spSch}</button></td></tr>`;
        })
        .join('')}
      </tbody></table></div>`;
  }

  html += `<hr style="margin-top:14px"><div style="font-size:12px;text-align:center;color:#334155"><b>${esc(COPYRIGHT_TEXT)}</b></div>`;
  preview.innerHTML = html;
  currentReportHtml = html;
  currentReportPlainText = preview.innerText;
  currentReportMeta = {
    type,
    periodType: range.periodType,
    periodLabel: range.label,
    branchLabel: restricted || (type === 'branchSingle' ? branchParam : 'جميع الفروع المتاحة'),
    title: reportTitle,
  };
}

export function saveCurrentReportToArchive() {
  generateReport();
  const entry = {
    id: `REP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    title: currentReportMeta.title,
    type: currentReportMeta.type,
    periodType: currentReportMeta.periodType,
    periodLabel: currentReportMeta.periodLabel,
    branchLabel: currentReportMeta.branchLabel,
    html: currentReportHtml,
    plainText: currentReportPlainText,
    createdAt: `${new Date().toLocaleDateString('ar-EG')} ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}`,
    isoDate: getTodayISO(),
  };
  state.reportArchive.unshift(entry);
  if (state.reportArchive.length > 100) state.reportArchive.length = 100;
  saveAll();
  renderArchiveModule();
  notifySaved(`حفظ التقرير في السجل (${entry.title})`);
}

export function exportReportExcel() {
  try {
    generateReport();
    const type = document.getElementById('reportType')?.value || 'summary';
    const branchParam = normalizeBranchName(document.getElementById('reportBranch')?.value || 'الابعاديه');
    const opts = getReportOptions();
    const range = getPeriodRange();
    const cols = getCaseColumnDefinitions(opts);

    const rows = [
      [ORG_TITLE],
      [COPYRIGHT_TEXT],
      [`نوع التقرير: ${currentReportMeta.title}`, `الفترة: ${range.label}`, `تاريخ الإصدار: ${new Date().toLocaleDateString('ar-EG')}`],
      [],
    ];

    if (type === 'allBranchesConsolidated') {
      const branches = getRestrictedBranch() ? [getRestrictedBranch()] : getEditableBranches();
      rows.push(['الفرع', 'إجمالي الحالات', 'نشطة', 'انتظار', 'منقطع', 'أنهى برامجه', 'المواعيد', 'الموظفون', 'المناسبات', 'الهدايا', 'الوجبات']);
      branches.forEach((b) => {
        const r = buildBranchSummaryBlock(b, range);
        rows.push([r.branchName, r.total, r.active, r.wait, r.cut, r.done, r.schedules, r.staff, r.events, r.gifts, r.meals]);
      });
    } else if (type === 'sessionsBySpecialist') {
      rows.push(['الأخصائي', 'التخصص', 'الفرع', 'الحالات المعينة', 'المرتبطة بالجلسات', 'إجمالي الجلسات', 'تم الحضور', 'غائب', 'ملغي/منقطع', 'مؤجل', 'مجدول']);
      buildSpecialistSessionRows(range, '').forEach((r) => {
        rows.push([r.staff.name, r.staff.role, r.staff.branch, r.assignedCasesCount, r.linkedCasesCount, r.total, r.done, r.absent, r.cut, r.wait, r.scheduled]);
      });
    } else if (type === 'sessionsByBranch' || type === 'sessionsAllBranchesTotal') {
      const branches = getRestrictedBranch() ? [getRestrictedBranch()] : [...getEditableBranches(), 'الإدارة المركزية'];
      rows.push(['الفرع / الوحدة', 'إجمالي الحالات', 'حالات موزعة', 'نشطة', 'إجمالي الجلسات', 'تم الحضور', 'غائب', 'ملغي/منقطع', 'مؤجل', 'مجدول', 'الموظفون']);
      branches.forEach((b) => {
        const bStats = buildBranchSummaryBlock(b, range);
        const sStats = computeScheduleStats(bStats.bSch);
        const assignedCount = bStats.bCases.filter((c) => Array.isArray(c.assignments) && c.assignments.length > 0).length;
        rows.push([b, bStats.total, assignedCount, bStats.active, sStats.total, sStats.done, sStats.absent, sStats.cut, sStats.wait, sStats.scheduled, bStats.staff]);
      });
      if (type === 'sessionsAllBranchesTotal') {
        rows.push([]);
        rows.push(['التوزيع حسب التخصصات', 'عدد الحالات', 'عدد الجلسات']);
        const scoped = getScopedCollections(range, '');
        getSpecialtiesList().forEach((sp) => {
          const spCases = scoped.cases.filter(
            (c) => (Array.isArray(c.assignments) && c.assignments.some((a) => a.specialty === sp)) || (c.services || '').includes(sp)
          ).length;
          const spSch = scoped.schedules.filter((s) => s.specialty === sp || (s.type || '').includes(sp)).length;
          rows.push([sp, spCases, spSch]);
        });
      }
    } else if (type === 'branchSingle' || type === 'detailedCases' || type === 'byStatus' || type === 'byBranch') {
      const scoped = getScopedCollections(range, type === 'branchSingle' ? branchParam : '');
      rows.push(cols.map((col) => col.label));
      scoped.cases.forEach((c) => rows.push(cols.map((col) => col.get(c))));
    } else {
      rows.push(['محتوى التقرير']);
      currentReportPlainText.split('\n').forEach((line) => {
        if (line.trim()) rows.push([line.trim()]);
      });
    }

    const filename = `تقرير_kadroon_البحيره_${type}_${range.periodType}.xlsx`;
    const { savedName, format } = exportWorkbookXlsx([{ name: 'التقرير', rows }], filename);
    recordExportHistory(`تصدير تقرير (${currentReportMeta.title})`, format, savedName, rows.length);
    notifyExported(savedName, format);
  } catch (err) {
    showToast(`❌ تعذر تصدير التقرير: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function exportReportWord() {
  try {
    generateReport();
    const filename = `تقرير_kadroon_البحيره_${currentReportMeta.periodType}.doc`;
    const savedName = exportWordDocHtml(`${APP_NAME} - ${currentReportMeta.title}`, currentReportHtml, filename);
    recordExportHistory(`تصدير تقرير (${currentReportMeta.title})`, 'Word', savedName, 1);
    notifyExported(savedName, 'Word');
  } catch (err) {
    showToast(`❌ تعذر تصدير التقرير Word: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function printReport() {
  try {
    generateReport();
    printHtmlContent(currentReportHtml);
  } catch (err) {
    showToast(`❌ تعذر طباعة التقرير: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function copyReport() {
  try {
    generateReport();
    safeCopyText(currentReportPlainText, '✅ تم نسخ التقرير بنجاح');
  } catch (err) {
    showToast(`❌ تعذر نسخ التقرير: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function openCurrentReportFullscreen() {
  try {
    generateReport();
    state.currentModalCase = null;
    const html = `
      <div class="fs-modal-tabs-stack">
        <div class="preview-section-card accent-teal">
          <div class="preview-section-head">
            <h4>📊 ${esc(currentReportMeta.title || 'التقرير الشامل')}</h4>
            <div style="display:flex;flex-wrap:wrap;gap:6px">
              <span class="badge badge-blue">${esc(currentReportMeta.branchLabel || 'جميع الفروع')}</span>
              <span class="badge badge-purple">${esc(currentReportMeta.periodLabel || 'كل الفترات')}</span>
            </div>
          </div>
          <div style="overflow-x:auto">${currentReportHtml || '<p class="muted-text">لا توجد بيانات في التقرير المحدد.</p>'}</div>
        </div>
      </div>
    `;
    configureModalActions({
      title: `📊 ${currentReportMeta.title || 'معاينة التقرير'}`,
      html,
      printHtml: currentReportHtml,
      showWa: false,
      saveLabel: '💾 حفظ للأرشيف',
      onSave: () => saveCurrentReportToArchive(),
    });
  } catch (err) {
    showToast(`❌ تعذر فتح التقرير بملء الشاشة: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function exportCasesExcel() {
  try {
    const list = getFilteredCases();
    if (!list.length) {
      showToast('ℹ️ لا توجد حالات معروضة للتصدير');
      return;
    }
    const opts = getReportOptions();
    const cols = getCaseColumnDefinitions(opts);
    const rows = [
      [ORG_TITLE],
      [COPYRIGHT_TEXT],
      [],
      cols.map((col) => col.label),
      ...list.map((c) => cols.map((col) => col.get(c))),
    ];
    const { savedName, format } = exportWorkbookXlsx([{ name: 'الحالات', rows }], 'ملفات_الحالات_kadroon_البحيره.xlsx');
    recordExportHistory('تصدير ملفات الحالات', format, savedName, list.length);
    notifyExported(savedName, format);
  } catch (err) {
    showToast(`❌ تعذر تصدير الحالات Excel: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function exportCasesWord() {
  try {
    const list = getFilteredCases();
    if (!list.length) {
      showToast('ℹ️ لا توجد حالات للتصدير');
      return;
    }
    const rowsHtml = list
      .map(
        (c) =>
          `<tr><td>${ltrSpanHtml(c.code)}</td><td>${esc(c.name)}</td><td>${ltrSpanHtml(c.national || '—')}</td><td>${esc(c.branch)}</td><td>${esc(c.status)}</td><td>${esc(c.diag)}</td><td>${ltrSpanHtml(c.phone || '—')}</td></tr>`
      )
      .join('');
    const filename = 'ملفات_الحالات_kadroon_البحيره.doc';
    const bodyHtml = `<h2>${esc(ORG_TITLE)}</h2><table><thead><tr><th>الكود</th><th>الاسم</th><th>القومي</th><th>الفرع</th><th>الحالة</th><th>التشخيص</th><th>الهاتف</th></tr></thead><tbody>${rowsHtml}</tbody></table><p><b>${esc(COPYRIGHT_TEXT)}</b></p>`;
    const savedName = exportWordDocHtml(`${APP_NAME} - ملفات الحالات`, bodyHtml, filename);
    recordExportHistory('تصدير ملفات الحالات', 'Word', savedName, list.length);
    notifyExported(savedName, 'Word');
  } catch (err) {
    showToast(`❌ تعذر تصدير الحالات Word: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function exportSectionData(section, format = 'excel') {
  try {
    const visibleCases = filterByBranchAccess(state.cases);
    const visibleStaff = filterByBranchAccess(state.staff);
    const visibleSchedules = filterByBranchAccess(state.schedules);
    const visibleEvents = filterByBranchAccess(state.events);

    if (format === 'json') {
      const map = {
        cases: visibleCases,
        staff: visibleStaff,
        schedules: visibleSchedules,
        events: visibleEvents,
        archive: {
          reports: state.reportArchive,
          casesHistory: state.caseArchive,
          staffHistory: state.staffArchive,
        },
      };
      const data = map[section] || visibleCases;
      const filename = `قسم_${section}_kadroon_البحيره.json`;
      const savedName = downloadBlob(
        JSON.stringify({ exportedAt: new Date().toISOString(), copyright: COPYRIGHT_TEXT, section, data }, null, 2),
        filename,
        'application/json;charset=utf-8'
      );
      if (savedName) {
        recordExportHistory(`تصدير قسم (${section})`, 'JSON', savedName, Array.isArray(data) ? data.length : 1);
        notifyExported(savedName, 'JSON');
      }
      return;
    }

    let headers = [];
    let rowsData = [];
    let label = 'قسم';
    if (section === 'cases') {
      label = 'الحالات';
      headers = ['الكود', 'الاسم', 'القومي', 'السن', 'النوع', 'ولي الأمر', 'الهاتف', 'الفرع', 'الحالة', 'التشخيص'];
      rowsData = visibleCases.map((c) => [c.code, c.name, c.national, c.age, c.gender, c.guardian, c.phone, c.branch, c.status, c.diag]);
    } else if (section === 'staff') {
      label = 'الموظفين';
      headers = ['م', 'الاسم', 'التخصص', 'مدير فرع؟', 'الفرع', 'مركز الشباب / مقر العمل', 'الهاتف', 'الرقم القومي', 'الشفت', 'الحالة'];
      rowsData = visibleStaff.map((s, idx) => [
        s.seq || idx + 1,
        s.name,
        s.role,
        s.isBranchManager ? 'نعم' : 'لا',
        s.branch,
        s.center || '—',
        s.phone || '—',
        s.national || '—',
        s.shift || '—',
        s.status,
      ]);
    } else if (section === 'schedules') {
      label = 'المواعيد';
      headers = ['التاريخ', 'الوقت', 'النطاق', 'الفرع', 'الحالة', 'النوع', 'المسؤول', 'حالة الموعد'];
      rowsData = visibleSchedules.map((s) => [s.date, s.time, s.scope, s.branch, s.caseName || 'عام', s.type, s.staffName || '—', s.status]);
    } else if (section === 'events') {
      label = 'المناسبات';
      headers = ['الاسم', 'التاريخ', 'الفرع', 'النوع', 'المستهدف', 'الشركاء'];
      rowsData = visibleEvents.map((e) => [e.name, e.date, e.branch, e.type, e.target || '—', e.partners || '—']);
    }

    if (!rowsData.length) {
      showToast(`ℹ️ لا توجد بيانات في قسم ${label} للتصدير`);
      return;
    }

    if (format === 'word') {
      const filename = `كشف_${label}_kadroon_البحيره.doc`;
      const bodyRows = rowsData.map((r) => `<tr>${r.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('');
      const bodyHtml = `<h2>${esc(ORG_TITLE)}</h2><h3>${esc(label)}</h3><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${bodyRows}</tbody></table><p><b>${esc(COPYRIGHT_TEXT)}</b></p>`;
      const savedName = exportWordDocHtml(`${APP_NAME} - ${label}`, bodyHtml, filename);
      recordExportHistory(`تصدير قسم (${label})`, 'Word', savedName, rowsData.length);
      notifyExported(savedName, 'Word');
      return;
    }

    const aoa = [[ORG_TITLE], [COPYRIGHT_TEXT], [], headers, ...rowsData];
    const { savedName, format: outFmt } = exportWorkbookXlsx([{ name: label, rows: aoa }], `كشف_${label}_kadroon_البحيره.xlsx`);
    recordExportHistory(`تصدير قسم (${label})`, outFmt, savedName, rowsData.length);
    notifyExported(savedName, outFmt);
  } catch (err) {
    showToast(`❌ تعذر تصدير القسم: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function exportAllExcel() {
  try {
    const visibleCases = filterByBranchAccess(state.cases);
    const visibleSchedules = filterByBranchAccess(state.schedules);
    const visibleStaff = filterByBranchAccess(state.staff);
    const visibleEvents = filterByBranchAccess(state.events);
    const branches = getRestrictedBranch() ? [getRestrictedBranch()] : getEditableBranches();

    const casesRows = [
      [ORG_TITLE],
      [COPYRIGHT_TEXT],
      ['الكود', 'الاسم', 'القومي', 'الميلاد', 'النوع', 'السن', 'ولي الأمر', 'الهاتف', 'الفرع', 'الحالة', 'المسار', 'التشخيص', 'الخدمات', 'توزيع الأخصائيين'],
      ...visibleCases.map((c) => [
        c.code,
        c.name,
        c.national,
        c.birth,
        c.gender,
        c.age,
        c.guardian,
        c.phone,
        c.branch,
        c.status,
        c.pathwayStage || '—',
        c.diag,
        c.services,
        Array.isArray(c.assignments) ? c.assignments.map((a) => `${a.specialty}: ${a.staffName || 'غير معين'}`).join(' | ') : '—',
      ]),
    ];
    const branchesRows = [
      [`${APP_NAME} - مقارنة الفروع - الإدارة المركزية`, COPYRIGHT_TEXT],
      ['الفرع', 'الحالات', 'نشطة', 'انتظار', 'منقطع', 'أنهى برامجه', 'المواعيد', 'الموظفون', 'المناسبات'],
      ...branches.map((b) => {
        const r = buildBranchSummaryBlock(b);
        return [r.branchName, r.total, r.active, r.wait, r.cut, r.done, r.schedules, r.staff, r.events];
      }),
    ];
    const schRows = [
      ['التاريخ', 'الوقت', 'النطاق', 'الفرع', 'الحالة', 'النوع', 'التخصص', 'المدة (دقيقة)', 'التفاصيل', 'المسؤول', 'حالة الموعد'],
      ...visibleSchedules.map((s) => [s.date, s.time, s.scope, s.branch, s.caseName || '—', s.type, s.specialty || '—', s.duration || s.durationMinutes || 45, s.title, s.staffName || '—', s.status]),
    ];
    const staffRows = [
      ['م', 'الاسم', 'التخصص', 'مدير فرع؟', 'الفرع', 'مركز الشباب / مقر العمل', 'الهاتف', 'الرقم القومي', 'الشفت', 'الحالة'],
      ...visibleStaff.map((st, idx) => [
        st.seq || idx + 1,
        st.name,
        st.role,
        st.isBranchManager ? 'نعم' : 'لا',
        st.branch,
        st.center || '—',
        st.phone || '—',
        st.national || '—',
        st.shift || '—',
        st.status,
      ]),
    ];
    const eventsRows = [
      ['الاسم', 'التاريخ', 'الفرع', 'النوع', 'المستهدف', 'الشركاء'],
      ...visibleEvents.map((e) => [e.name, e.date, e.branch, e.type, e.target, e.partners]),
    ];

    const filename = 'النظام_الكامل_kadroon_البحيره.xlsx';
    const { savedName, format } = exportWorkbookXlsx(
      [
        { name: 'الحالات', rows: casesRows },
        { name: 'الإدارة المركزية', rows: branchesRows },
        { name: 'المواعيد', rows: schRows },
        { name: 'الموظفون', rows: staffRows },
        { name: 'المناسبات', rows: eventsRows },
      ],
      filename
    );
    recordExportHistory('تصدير النظام الشامل', format, savedName, visibleCases.length + visibleSchedules.length + visibleStaff.length);
    notifyExported(savedName, format);
  } catch (err) {
    showToast(`❌ تعذر تصدير النظام Excel: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function exportAllWord() {
  try {
    const branches = getRestrictedBranch() ? [getRestrictedBranch()] : getEditableBranches();
    const visibleCases = filterByBranchAccess(state.cases);
    const branchesHtml = branches
      .map((b) => {
        const r = buildBranchSummaryBlock(b);
        return `<tr><td>${esc(r.branchName)}</td><td>${r.total}</td><td>${r.active}</td><td>${r.schedules}</td><td>${r.staff}</td><td>${r.events}</td></tr>`;
      })
      .join('');
    const casesHtml = visibleCases
      .map((c) => `<tr><td>${ltrSpanHtml(c.code)}</td><td>${esc(c.name)}</td><td>${esc(c.branch)}</td><td>${esc(c.status)}</td><td>${esc(c.diag)}</td><td>${ltrSpanHtml(c.phone || '—')}</td></tr>`)
      .join('');

    const filename = 'السجل_الشامل_kadroon_البحيره.doc';
    const bodyHtml = `
      <h2>${esc(ORG_TITLE)}</h2>
      <h3>ملخص الفروع</h3>
      <table><thead><tr><th>الفرع</th><th>الحالات</th><th>نشطة</th><th>المواعيد</th><th>الموظفون</th><th>المناسبات</th></tr></thead><tbody>${branchesHtml}</tbody></table>
      <h3>سجل الحالات (${visibleCases.length})</h3>
      <table><thead><tr><th>الكود</th><th>الاسم</th><th>الفرع</th><th>طبيعة الحالة</th><th>التشخيص</th><th>الهاتف</th></tr></thead><tbody>${casesHtml}</tbody></table>
      <p><b>${esc(COPYRIGHT_TEXT)}</b></p>
    `;
    const savedName = exportWordDocHtml(`${APP_NAME} - السجل الشامل`, bodyHtml, filename);
    recordExportHistory('تصدير السجل الشامل', 'Word', savedName, visibleCases.length);
    notifyExported(savedName, 'Word');
  } catch (err) {
    showToast(`❌ تعذر تصدير Word: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function exportAllJSON() {
  try {
    const payload = {
      exportedAt: new Date().toISOString(),
      appName: APP_NAME,
      organization: ORG_TITLE,
      copyright: COPYRIGHT_TEXT,
      editionConfig: state.editionConfig,
      customBranches: state.customBranches,
      appSettings: state.appSettings,
      cases: state.cases,
      events: state.events,
      attendance: state.attendance,
      gifts: state.gifts,
      schedules: state.schedules,
      caseSchedules: state.caseSchedules,
      staff: state.staff,
      directives: state.directives,
      reportArchive: state.reportArchive,
      caseArchive: state.caseArchive,
      staffArchive: state.staffArchive,
      generatedBuilds: state.generatedBuilds,
    };
    const filename = 'backup_kadroon_beheira.json';
    const savedName = downloadBlob(JSON.stringify(payload, null, 2), filename, 'application/json;charset=utf-8');
    if (savedName) {
      recordExportHistory('نسخة احتياطية كاملة', 'JSON', savedName, state.cases.length + state.staff.length + state.schedules.length);
      notifyExported(savedName, 'JSON');
    }
  } catch (err) {
    showToast(`❌ تعذر تصدير JSON: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function printAll() {
  try {
    const branches = getRestrictedBranch() ? [getRestrictedBranch()] : getEditableBranches();
    const visibleCases = filterByBranchAccess(state.cases);
    const branchesHtml = branches
      .map((b) => {
        const r = buildBranchSummaryBlock(b);
        return `<tr><td>${esc(r.branchName)}</td><td>${r.total}</td><td>${r.active}</td><td>${r.schedules}</td><td>${r.staff}</td><td>${r.events}</td></tr>`;
      })
      .join('');
    const casesHtml = visibleCases
      .map((c) => `<tr><td>${esc(c.code)}</td><td>${esc(c.name)}</td><td>${esc(c.branch)}</td><td>${esc(c.status)}</td><td>${esc(c.diag)}</td><td>${esc(c.phone || '—')}</td></tr>`)
      .join('');

    printHtmlContent(`
      <h2 style="text-align:center">${esc(ORG_TITLE)}</h2>
      <h3>مؤشرات الفروع</h3>
      <table border="1" cellspacing="0" cellpadding="6" style="width:100%;border-collapse:collapse">
        <tr><th>الفرع</th><th>الحالات</th><th>نشطة</th><th>المواعيد</th><th>الموظفون</th><th>المناسبات</th></tr>
        ${branchesHtml}
      </table>
      <h3>قائمة الحالات (${visibleCases.length})</h3>
      <table border="1" cellspacing="0" cellpadding="6" style="width:100%;border-collapse:collapse">
        <tr><th>الكود</th><th>الاسم</th><th>الفرع</th><th>الحالة</th><th>التشخيص</th><th>الهاتف</th></tr>
        ${casesHtml}
      </table>
      <hr><div style="text-align:center"><b>${esc(COPYRIGHT_TEXT)}</b></div>
    `);
  } catch (err) {
    showToast(`❌ تعذر فتح الطباعة: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

function updateExcelImportProgressUI({ visible = true, pct = 0, processed = 0, total = 0, added = 0, skipped = 0, label = '' }) {
  const wrap = document.getElementById('excelImportProgressWrap');
  const bar = document.getElementById('excelImportProgressBar');
  const pctEl = document.getElementById('excelImportProgressPct');
  const detailsEl = document.getElementById('excelImportProgressDetails');
  if (!wrap) return;

  wrap.style.display = visible ? 'block' : 'none';
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  if (bar) bar.style.width = `${clamped}%`;
  if (pctEl) pctEl.textContent = `${clamped}%`;
  if (detailsEl) {
    detailsEl.textContent =
      label ||
      `معالجة الخلفية (دفعات 50): ${processed} من ${total} صف · مضاف: ${added} · متخطى: ${skipped}`;
  }
}

export function importJSON(event) {
  const inputEl = event?.target || null;
  const file = inputEl?.files?.[0];
  if (!file) return;

  enqueueOperation(`استيراد JSON (${file.name})`, () => {
    return new Promise((resolve) => {
      try {
        const reader = new FileReader();
        reader.onerror = () => {
          showToast('❌ تعذر قراءة ملف JSON من الجهاز');
          if (inputEl) inputEl.value = '';
          resolve({ ok: false });
        };
        reader.onload = (e) => {
          try {
            const rawText = String(e.target?.result || '').trim();
            if (!rawText) throw new Error('الملف فارغ');
            const data = JSON.parse(rawText);
            if (!data || typeof data !== 'object') throw new Error('صيغة JSON غير صالحة');
            const nowMs = Date.now();

            // دعم استيراد ملف قسم مفرد مصدر من النظام أو نسخة احتياطية كاملة
            if (typeof data.section === 'string' && data.data !== undefined) {
              const sec = data.section;
              if (sec === 'cases' && Array.isArray(data.data)) {
                state.cases = data.data.map((c) => ({ ...c, branch: normalizeBranchName(c.branch), updatedAtMs: c.updatedAtMs || nowMs }));
              } else if (sec === 'staff' && Array.isArray(data.data)) {
                state.staff = data.data.map((st) => ({ ...st, branch: normalizeBranchName(st.branch), updatedAtMs: st.updatedAtMs || nowMs }));
              } else if (sec === 'schedules' && Array.isArray(data.data)) {
                state.schedules = data.data.map((s) => ({ ...s, branch: normalizeBranchName(s.branch), updatedAtMs: s.updatedAtMs || nowMs }));
              } else if (sec === 'events' && Array.isArray(data.data)) {
                state.events = data.data.map((ev) => ({ ...ev, branch: normalizeBranchName(ev.branch), updatedAtMs: ev.updatedAtMs || nowMs }));
              } else if (sec === 'archive' && data.data && typeof data.data === 'object') {
                if (Array.isArray(data.data.reports)) state.reportArchive = data.data.reports;
                if (Array.isArray(data.data.casesHistory)) state.caseArchive = data.data.casesHistory;
                if (Array.isArray(data.data.staffHistory)) state.staffArchive = data.data.staffHistory;
              }
            } else {
              if (Array.isArray(data.cases)) state.cases = data.cases.map((c) => ({ ...c, branch: normalizeBranchName(c.branch), updatedAtMs: c.updatedAtMs || nowMs }));
              if (Array.isArray(data.events)) state.events = data.events.map((ev) => ({ ...ev, branch: normalizeBranchName(ev.branch), updatedAtMs: ev.updatedAtMs || nowMs }));
              if (Array.isArray(data.attendance)) state.attendance = data.attendance;
              if (Array.isArray(data.gifts)) state.gifts = data.gifts;
              if (Array.isArray(data.schedules)) state.schedules = data.schedules.map((s) => ({ ...s, branch: normalizeBranchName(s.branch), updatedAtMs: s.updatedAtMs || nowMs }));
              if (Array.isArray(data.caseSchedules)) state.caseSchedules = data.caseSchedules.map((r) => ({ ...r, branch: normalizeBranchName(r.branch), updatedAtMs: r.updatedAtMs || nowMs }));
              if (Array.isArray(data.staff)) state.staff = data.staff.map((st) => ({ ...st, branch: normalizeBranchName(st.branch), updatedAtMs: st.updatedAtMs || nowMs }));
              if (Array.isArray(data.directives)) state.directives = data.directives;
              if (Array.isArray(data.customBranches)) state.customBranches = data.customBranches;
              if (Array.isArray(data.customSpecialties)) state.customSpecialties = data.customSpecialties;
              if (data.workHoursConfig && typeof data.workHoursConfig === 'object') state.workHoursConfig = data.workHoursConfig;
              if (data.appSettings && typeof data.appSettings === 'object') state.appSettings = { ...state.appSettings, ...data.appSettings };
              if (data.themeConfig && typeof data.themeConfig === 'object') {
                state.themeConfig = { ...state.themeConfig, ...data.themeConfig };
                if (typeof window.applyThemeConfig === 'function') window.applyThemeConfig(state.themeConfig, false);
              }
              if (Array.isArray(data.reportArchive)) state.reportArchive = data.reportArchive;
              if (Array.isArray(data.caseArchive)) state.caseArchive = data.caseArchive;
              if (Array.isArray(data.staffArchive)) state.staffArchive = data.staffArchive;
              if (Array.isArray(data.generatedBuilds)) state.generatedBuilds = data.generatedBuilds;
              if (Array.isArray(data.exportHistory)) state.exportHistory = data.exportHistory;
            }

            recordExportHistory('استيراد نسخة JSON', 'JSON', file.name, state.cases.length, 'LocalStorage + IndexedDB');
            saveAll();
            updateSelects();
            refreshAllViews();
            const logEl = document.getElementById('importLog');
            const msg = `✅ تم الحفظ بنجاح واستيراد (${file.name}): ${state.cases.length} حالة، ${state.events.length} مناسبة، ${state.schedules.length} موعد، ${state.staff.length} موظف | مكان الحفظ: LocalStorage + IndexedDB.`;
            if (logEl) logEl.textContent = msg;
            notifySaved(`استيراد JSON (${file.name})`, 'LocalStorage + IndexedDB');
            resolve({ ok: true });
          } catch (err) {
            const logEl = document.getElementById('importLog');
            if (logEl) logEl.textContent = `❌ تعذر استيراد ملف JSON (${file.name}): ${err?.message || 'صيغة غير صالحة'}`;
            showToast(`❌ ملف JSON غير صالح: ${err?.message || 'خطأ في الصيغة'}`);
            resolve({ ok: false });
          } finally {
            if (inputEl) inputEl.value = '';
          }
        };
        reader.readAsText(file, 'utf-8');
      } catch (err) {
        if (inputEl) inputEl.value = '';
        showToast(`❌ فشل قراءة الملف: ${err?.message || 'خطأ غير متوقع'}`);
        resolve({ ok: false });
      }
    });
  });
}

function mapAoaToObjects(aoa) {
  if (!Array.isArray(aoa) || !aoa.length) return [];

  let headerRowIdx = 0;
  const maxScan = Math.min(aoa.length, 15);
  for (let i = 0; i < maxScan; i++) {
    const cells = (aoa[i] || []).map((c) => String(c ?? '').trim());
    const hasHeaderMarker = cells.some((c) =>
      ['الاسم', 'اسم الطفل', 'الكود', 'الرقم القومي', 'القومي', 'name', 'code'].includes(c)
    );
    if (hasHeaderMarker && cells.filter(Boolean).length >= 2) {
      headerRowIdx = i;
      break;
    }
  }

  const headers = (aoa[headerRowIdx] || []).map((h, idx) => String(h ?? '').trim() || `col_${idx}`);
  const result = [];
  for (let r = headerRowIdx + 1; r < aoa.length; r++) {
    const arr = aoa[r];
    if (!Array.isArray(arr) || !arr.some((v) => String(v ?? '').trim() !== '')) continue;
    const obj = {};
    headers.forEach((h, cIdx) => {
      obj[h] = arr[cIdx] !== undefined ? arr[cIdx] : '';
    });
    result.push(obj);
  }
  return result;
}

function extractSheetRowsWithSmartHeaders(sheet) {
  const aoa = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  return mapAoaToObjects(aoa);
}

async function processImportedCaseRows(rows, filename, sourceLabel = 'Excel') {
  const total = Array.isArray(rows) ? rows.length : 0;
  let added = 0;
  let skipped = 0;
  const restricted = getRestrictedBranch();
  const todayIso = getTodayISO();
  const existingCodes = new Set(state.cases.map((c) => c.code));
  const staffByName = new Map(state.staff.map((st) => [st.name, st]));
  const importedRecords = [];

  updateExcelImportProgressUI({
    visible: true,
    pct: total === 0 ? 100 : 0,
    processed: 0,
    total,
    added: 0,
    skipped: 0,
    label: `⏳ بدء المعالجة في الخلفية لـ (${total}) صف في دفعات من ${EXCEL_IMPORT_BATCH_SIZE}...`,
  });

  // معالجة متدرجة في الخلفية كل 50 صف مع إتاحة الفرصة للمتصفح لتحديث الواجهة ومنع التجمد
  for (let offset = 0; offset < total; offset += EXCEL_IMPORT_BATCH_SIZE) {
    const chunk = rows.slice(offset, offset + EXCEL_IMPORT_BATCH_SIZE);
    const batchNowMs = Date.now();

    for (let j = 0; j < chunk.length; j++) {
      const row = chunk[j];
      const name = String(row['الاسم'] || row['اسم الطفل'] || row.name || '').trim();
      const phone = normalizePhoneInput(row['الهاتف'] || row['رقم الهاتف'] || row['الموبايل'] || row.phone || '');
      if (!name) {
        skipped++;
        continue;
      }
      const code = normalizeArabicDigits(
        row['الكود'] || row.code || `CASE-${new Date().getFullYear()}-${String(state.cases.length + added + 1).padStart(3, '0')}`
      ).trim();
      if (existingCodes.has(code)) {
        skipped++;
        continue;
      }
      existingCodes.add(code);

      const parsedBirth = normalizeDateInput(row['تاريخ الميلاد'] || row['الميلاد'] || row.birth || '');
      const assignRaw = String(row['توزيع الأخصائيين'] || '').trim();
      const parsedAssignments =
        assignRaw && assignRaw !== '—'
          ? assignRaw
              .split('|')
              .map((part) => {
                const [spPart, stPart] = part.split(':').map((x) => String(x || '').trim());
                if (!spPart) return null;
                const staffObj = stPart && stPart !== 'غير معين' ? staffByName.get(stPart) : null;
                return {
                  specialty: spPart,
                  staffId: staffObj?.id || '',
                  staffName: staffObj?.name || (stPart && stPart !== 'غير معين' ? stPart : ''),
                };
              })
              .filter(Boolean)
          : [];

      importedRecords.push({
        code,
        national: normalizeNationalIdInput(row['الرقم القومي'] || row['القومي'] || row.national || ''),
        name,
        birth: parsedBirth,
        gender: String(row['النوع'] || 'غير محدد').trim(),
        age: normalizeArabicDigits(row['السن'] || row.age || '').trim(),
        guardian: String(row['ولي الأمر'] || row.guardian || '').trim(),
        phone,
        phone2: normalizePhoneInput(row['هاتف إضافي'] || row.phone2 || ''),
        address: String(row['العنوان'] || row.address || '').trim(),
        branch: restricted || normalizeBranchName(row['الفرع'] || row.branch || 'الابعاديه'),
        status: String(row['طبيعة الحالة'] || row['الحالة'] || row.status || 'نشطة').trim(),
        pathwayStage: String(row['مرحلة المسار'] || row['مسار الحالة'] || row['المسار'] || 'حجز كشف وتقيم').trim(),
        assignments: parsedAssignments,
        reason: String(row['سبب الزيارة'] || '').trim(),
        diag: String(row['التشخيص'] || row.diag || 'اضطراب طيف التوحد').trim(),
        referral: 'حضور مباشر دون طبيب محوّل',
        doctor: '',
        services: String(row['الخدمات'] || row['الخدمات والتخصصات'] || row.services || '').trim(),
        plan: String(row['خطة البرنامج'] || '').trim(),
        startDate: normalizeDateInput(row['تاريخ البدء'] || ''),
        endDate: normalizeDateInput(row['تاريخ الانتهاء'] || ''),
        lastFollow: normalizeDateInput(row['آخر متابعة'] || ''),
        progress: String(row['نسبة التقدم'] || row['التقدم'] || 'لم يبدأ بعد').trim(),
        followNotes: String(row['الملاحظات'] || '').trim(),
        nextFollow: normalizeDateInput(row['المتابعة القادمة'] || ''),
        companion: 'لا',
        need: 'لا يوجد',
        custom: [],
        date: new Date().toLocaleDateString('ar-EG'),
        createdAtISO: todayIso,
        updatedAtISO: todayIso,
        updatedAtMs: batchNowMs,
      });
      added++;
    }

    const processed = Math.min(total, offset + chunk.length);
    const pct = total > 0 ? Math.round((processed / total) * 100) : 100;
    updateExcelImportProgressUI({
      visible: true,
      pct,
      processed,
      total,
      added,
      skipped,
    });

    // التنازل عن الخيط الرئيسي بعد كل 50 صف للحفاظ على سلاسة الواجهة 100%
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  if (importedRecords.length > 0) {
    state.cases = [...importedRecords.reverse(), ...state.cases];
  }

  recordExportHistory(`استيراد حالات من ${sourceLabel}`, sourceLabel, filename, added, 'LocalStorage + IndexedDB');
  saveAll(true, ['cases', 'exportHistory']);
  updateSelects();
  refreshAllViews();

  updateExcelImportProgressUI({
    visible: true,
    pct: 100,
    processed: total,
    total,
    added,
    skipped,
    label: `✅ اكتمل الاستيراد في الخلفية: ${added} حالة مضافة من أصل ${total} صف${skipped ? ` (تخطي ${skipped})` : ''}`,
  });

  const logEl = document.getElementById('importLog');
  if (logEl) {
    logEl.textContent = `✅ تم الحفظ بنجاح: استيراد ${added} حالة من (${filename}) على دفعات 50${skipped ? ` (تم تخطي ${skipped} صف مكرر/فارغ)` : ''} | مكان الحفظ: LocalStorage + IndexedDB.`;
  }
  notifySaved(`استيراد ${added} حالة من ${sourceLabel} (${filename})`, 'LocalStorage + IndexedDB');
  return { added, skipped, total };
}

export function importExcel(event) {
  const inputEl = event?.target || null;
  const file = inputEl?.files?.[0];
  if (!file) return;

  const isCsv = /\.csv$/i.test(file.name);
  if (typeof window.XLSX === 'undefined' && !isCsv) {
    if (inputEl) inputEl.value = '';
    const msg = '⚠️ مكتبة Excel غير متاحة بدون اتصال بالإنترنت — يمكنك استيراد ملفات CSV أو JSON محلياً دون الحاجة للإنترنت';
    const logEl = document.getElementById('importLog');
    if (logEl) logEl.textContent = msg;
    showToast(msg, 4500);
    return;
  }

  enqueueOperation(`استيراد جدول (${file.name})`, () => {
    return new Promise((resolve) => {
      try {
        const reader = new FileReader();
        reader.onerror = () => {
          showToast('❌ تعذر قراءة ملف الجداول من الجهاز');
          if (inputEl) inputEl.value = '';
          resolve({ ok: false });
        };
        reader.onload = async (e) => {
          try {
            if (isCsv || typeof window.XLSX === 'undefined') {
              const text = String(e.target?.result || '');
              const aoa = parseCsvText(text);
              const rows = mapAoaToObjects(aoa);
              const res = await processImportedCaseRows(rows, file.name, 'CSV');
              resolve({ ok: true, ...res });
            } else {
              const wb = window.XLSX.read(e.target?.result, { type: 'array' });
              const preferredSheetName = wb.SheetNames.find((n) => n.includes('الحالات')) || wb.SheetNames[0];
              const sheet = wb.Sheets[preferredSheetName];
              const rows = extractSheetRowsWithSmartHeaders(sheet);
              const res = await processImportedCaseRows(rows, file.name, 'Excel');
              resolve({ ok: true, ...res });
            }
          } catch (err) {
            const logEl = document.getElementById('importLog');
            if (logEl) logEl.textContent = `❌ تعذر قراءة الملف (${file.name}): ${err?.message || 'صيغة غير مدعومة'}`;
            showToast(`❌ تعذر قراءة ملف Excel: ${err?.message || 'خطأ غير متوقع'}`);
            resolve({ ok: false, error: err?.message });
          } finally {
            if (inputEl) inputEl.value = '';
          }
        };

        if (isCsv || typeof window.XLSX === 'undefined') {
          reader.readAsText(file, 'utf-8');
        } else {
          reader.readAsArrayBuffer(file);
        }
      } catch (err) {
        if (inputEl) inputEl.value = '';
        showToast(`❌ تعذر فتح الملف: ${err?.message || 'خطأ غير متوقع'}`);
        resolve({ ok: false });
      }
    });
  });
}

// ===== سجل الحفظ المتكامل (التقارير + الحالات + الموظفين + سجل التصدير والاستيراد) =====
export function showArchiveSubTab(tab) {
  state.currentArchiveSubTab = tab;
  ['arch-reports', 'arch-cases', 'arch-staff', 'arch-exports'].forEach((id) => {
    const btn = document.getElementById(`btn-${id}`);
    if (btn) btn.classList.toggle('active', id === tab);
  });
  renderArchiveModule();
}

export function openArchivedReportModal(id) {
  const rep = state.reportArchive.find((r) => r.id === id);
  if (!rep) return;
  state.currentModalCase = null;
  configureModalActions({
    title: `📄 تقرير محفوظ: ${rep.title}`,
    html: `<div class="muted-text">📅 تاريخ الحفظ: ${esc(rep.createdAt)} | الفترة: ${esc(rep.periodLabel)} | النطاق: ${esc(rep.branchLabel)}</div><hr>${rep.html}`,
    printHtml: rep.html,
    showWa: false,
  });
}

export function exportArchivedReportWord(id) {
  try {
    const rep = state.reportArchive.find((r) => r.id === id);
    if (!rep) return;
    const filename = `تقرير_محفوظ_${rep.id}.doc`;
    const savedName = exportWordDocHtml(`${APP_NAME} - ${rep.title}`, rep.html, filename);
    recordExportHistory(`إعادة تصدير تقرير محفوظ (${rep.title})`, 'Word', savedName, 1);
    notifyExported(savedName, 'Word');
  } catch (err) {
    showToast(`❌ تعذر تصدير التقرير: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function printArchivedReport(id) {
  const rep = state.reportArchive.find((r) => r.id === id);
  if (rep) printHtmlContent(rep.html);
}

export function deleteArchivedReport(id) {
  state.reportArchive = state.reportArchive.filter((r) => r.id !== id);
  saveAll();
  renderArchiveModule();
  showToast('🗑️ تم حذف التقرير من السجل');
}

export function openArchivedCaseModal(id) {
  const entry = state.caseArchive.find((x) => x.id === id);
  if (!entry) return;
  const snap = entry.snapshot || {};
  state.currentModalCase = null;
  const html = `
    <b>نوع العملية:</b> ${esc(entry.action)}<br>
    <b>وقت الحفظ:</b> ${esc(entry.savedAt)}<br>
    <b>مكان الحفظ:</b> ${esc(entry.location)}<hr>
    <b>الكود:</b> ${esc(entry.code)} | <b>الاسم:</b> ${esc(entry.name)}<br>
    <b>الفرع:</b> <button type="button" class="link-chip" onclick="openBranchModal('${esc(entry.branch)}')">${esc(entry.branch)}</button> | <b>الحالة:</b> ${esc(entry.status)}<br>
    <b>التشخيص:</b> ${esc(entry.diag || '—')} | <b>الهاتف:</b> ${entry.phone ? `<a class="inline-tel" href="tel:${esc(entry.phone)}">${esc(entry.phone)}</a>` : '—'}<br>
    <b>الخدمات:</b> ${esc(snap.services || '—')} | <b>ملاحظات:</b> ${esc(snap.followNotes || '—')}
  `;
  const liveCase = state.cases.find((c) => c.code === entry.code);
  configureModalActions({
    title: `📁 سجل حفظ الحالة: ${entry.name}`,
    html,
    showWa: Boolean(entry.phone),
    waPhone: entry.phone || '',
    waText: `ملف الحالة: ${entry.name} (${entry.code}) - ${entry.status}`,
    callPhone: entry.phone || '',
    onEdit: liveCase ? () => window.editCase?.(liveCase.code) : null,
  });
}

export function openArchivedStaffModal(id) {
  const entry = state.staffArchive.find((x) => x.id === id);
  if (!entry) return;
  state.currentModalCase = null;
  const html = `
    <b>نوع العملية:</b> ${esc(entry.action)}<br>
    <b>وقت الحفظ:</b> ${esc(entry.savedAt)}<br>
    <b>مكان الحفظ:</b> ${esc(entry.location)}<hr>
    <b>الاسم:</b> ${esc(entry.name)} | <b>التخصص:</b> ${esc(entry.role)}<br>
    <b>الفرع:</b> <button type="button" class="link-chip" onclick="openBranchModal('${esc(entry.branch)}')">${esc(entry.branch)}</button> | <b>الحالة:</b> ${esc(entry.status)}<br>
    <b>الهاتف:</b> ${entry.phone ? `<a class="inline-tel" href="tel:${esc(entry.phone)}">${esc(entry.phone)}</a>` : '—'}
  `;
  const liveStaff = state.staff.find((s) => s.id === entry.staffId);
  configureModalActions({
    title: `👥 سجل حفظ الموظف: ${entry.name}`,
    html,
    showWa: Boolean(entry.phone),
    waPhone: entry.phone || '',
    waText: `مرحباً أ/ ${entry.name}`,
    callPhone: entry.phone || '',
    onEdit: liveStaff ? () => window.editStaff?.(liveStaff.id) : null,
  });
}

export function clearArchiveSection(kind) {
  if (!confirm('هل تريد مسح هذا السجل؟')) return;
  if (kind === 'reports') state.reportArchive = [];
  if (kind === 'cases') state.caseArchive = [];
  if (kind === 'staff') state.staffArchive = [];
  if (kind === 'exports') state.exportHistory = [];
  saveAll();
  renderArchiveModule();
  showToast('🗑️ تم تفريغ السجل المحدد');
}

export function openExportHistoryModal(id) {
  const item = state.exportHistory.find((x) => x.id === id);
  if (!item) return;
  state.currentModalCase = null;
  const html = `
    <b>العملية:</b> ${esc(item.action)}<br>
    <b>الصيغة:</b> <span class="badge badge-green">${esc(item.format)}</span><br>
    <b>اسم الملف:</b> <span class="bidi-ltr" dir="ltr">${esc(item.filename)}</span><br>
    <b>عدد السجلات:</b> ${esc(item.count)}<br>
    <b>النطاق / الفرع:</b> ${esc(item.branch || '—')}<br>
    <b>تاريخ العملية:</b> ${esc(item.createdAt)}<br>
    <b>مكان الحفظ:</b> ${esc(item.location)}
  `;
  configureModalActions({
    title: `📦 تفاصيل حركة التصدير/الاستيراد`,
    html,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><h3>📦 تفاصيل حركة التصدير/الاستيراد</h3><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: false,
  });
}

export function renderArchiveModule() {
  registerPaginationRender('archive', renderArchiveModule);
  const wrap = document.getElementById('archiveContentArea');
  if (!wrap) return;
  const tab = state.currentArchiveSubTab || 'arch-reports';
  const q = (document.getElementById('searchArchive')?.value || '').trim().toLowerCase();

  const setCnt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  const visibleReports = filterByBranchAccess(state.reportArchive, (r) => r.branchLabel === 'جميع الفروع المتاحة' ? getRestrictedBranch() || 'الابعاديه' : r.branchLabel);
  const visibleCasesLog = filterByBranchAccess(state.caseArchive);
  const visibleStaffLog = filterByBranchAccess(state.staffArchive);

  setCnt('archReportsCount', visibleReports.length);
  setCnt('archCasesCount', visibleCasesLog.length);
  setCnt('archStaffCount', visibleStaffLog.length);
  setCnt('archExportsCount', state.exportHistory.length);

  if (tab === 'arch-reports') {
    const list = visibleReports.filter((r) => !q || (r.title || '').toLowerCase().includes(q) || (r.periodLabel || '').toLowerCase().includes(q));
    const slice = getPaginatedSlice('archive', list, `arch-reports|${q}|${list.length}`);
    const cardsHtml =
      slice.visibleItems
        .map(
          (r) => `<div class="case-card">
          <button type="button" class="link-name-btn" onclick="openArchivedReportModal('${esc(r.id)}')">📄 ${esc(r.title)}</button>
          <span class="badge badge-green">${esc(r.periodLabel)}</span>
          <div class="meta">📅 ${esc(r.createdAt)} | 🏢 ${esc(r.branchLabel)} | 💾 ذاكرة الجهاز المحلية</div>
          <div class="row-btns">
            <button type="button" class="small blue" onclick="openArchivedReportModal('${esc(r.id)}')">👁️ معاينة</button>
            <button type="button" class="small orange" onclick="printArchivedReport('${esc(r.id)}')">🖨️ طباعة / PDF</button>
            <button type="button" class="small green" onclick="exportArchivedReportWord('${esc(r.id)}')">📄 تصدير Word</button>
            <button type="button" class="small red" onclick="deleteArchivedReport('${esc(r.id)}')">🗑️ حذف</button>
          </div>
        </div>`
        )
        .join('') || '<p class="muted-text">لا توجد تقارير محفوظة في السجل بعد — من قسم التقارير اضغط "💾 حفظ التقرير في السجل".</p>';
    wrap.innerHTML = cardsHtml + renderPaginationControlsHtml(slice);
    observePaginationSentinels();
  } else if (tab === 'arch-cases') {
    const list = visibleCasesLog.filter((x) => !q || (x.name || '').toLowerCase().includes(q) || (x.code || '').toLowerCase().includes(q) || (x.action || '').toLowerCase().includes(q));
    const slice = getPaginatedSlice('archive', list, `arch-cases|${q}|${list.length}`);
    const cardsHtml =
      slice.visibleItems
        .map(
          (x) => `<div class="case-card">
          <button type="button" class="link-name-btn" onclick="openArchivedCaseModal('${esc(x.id)}')">${esc(x.code)} - ${esc(x.name)}</button>
          <span class="badge badge-blue">${esc(x.action)}</span> <span class="badge badge-gray">${esc(x.status)}</span>
          <div class="meta">📅 ${esc(x.savedAt)} | 🏢 <button type="button" class="link-chip" onclick="openBranchModal('${esc(x.branch)}')">${esc(x.branch)}</button> | 💾 مكان الحفظ: ${esc(x.location)}</div>
          <div class="row-btns">
            <button type="button" class="small blue" onclick="openArchivedCaseModal('${esc(x.id)}')">👁️ تفاصيل اللقطة</button>
            <button type="button" class="small green" onclick="viewCase('${esc(x.code)}')">📁 فتح الملف الحالي</button>
          </div>
        </div>`
        )
        .join('') || '<p class="muted-text">لا توجد حركات حفظ للحالات مسجلة بعد.</p>';
    wrap.innerHTML = cardsHtml + renderPaginationControlsHtml(slice);
    observePaginationSentinels();
  } else if (tab === 'arch-staff') {
    const list = visibleStaffLog.filter((x) => !q || (x.name || '').toLowerCase().includes(q) || (x.role || '').toLowerCase().includes(q));
    const slice = getPaginatedSlice('archive', list, `arch-staff|${q}|${list.length}`);
    const cardsHtml =
      slice.visibleItems
        .map(
          (x) => `<div class="case-card">
          <button type="button" class="link-name-btn" onclick="openArchivedStaffModal('${esc(x.id)}')">👥 ${esc(x.name)}</button>
          <span class="badge badge-purple">${esc(x.action)}</span> <span class="badge badge-blue">${esc(x.role)}</span>
          <div class="meta">📅 ${esc(x.savedAt)} | 🏢 ${esc(x.branch)} | 💾 مكان الحفظ: ${esc(x.location)}</div>
          <div class="row-btns">
            <button type="button" class="small blue" onclick="openArchivedStaffModal('${esc(x.id)}')">👁️ تفاصيل</button>
            <button type="button" class="small green" onclick="viewStaffModal('${esc(x.staffId)}')">👥 فتح ملف الموظف</button>
          </div>
        </div>`
        )
        .join('') || '<p class="muted-text">لا توجد حركات حفظ للموظفين مسجلة بعد.</p>';
    wrap.innerHTML = cardsHtml + renderPaginationControlsHtml(slice);
    observePaginationSentinels();
  } else {
    const list = state.exportHistory.filter((x) => !q || (x.filename || '').toLowerCase().includes(q) || (x.action || '').toLowerCase().includes(q));
    const slice = getPaginatedSlice('archive', list, `arch-exports|${q}|${list.length}`);
    const cardsHtml =
      slice.visibleItems
        .map(
          (x) => `<div class="case-card">
          <button type="button" class="link-name-btn" onclick="openExportHistoryModal('${esc(x.id)}')">📦 ${esc(x.action)}</button> <span class="badge badge-green">${esc(x.format)}</span>
          <div class="meta">📄 الملف: <b>${ltrSpanHtml(x.filename)}</b> | عدد السجلات: ${x.count} | 📅 ${esc(x.createdAt)}</div>
          <div class="meta">📍 مكان الحفظ: ${esc(x.location)}</div>
          <div class="row-btns">
            <button type="button" class="small blue" onclick="openExportHistoryModal('${esc(x.id)}')">👁️ تفاصيل الحركة</button>
          </div>
        </div>`
        )
        .join('') || '<p class="muted-text">لا توجد عمليات تصدير أو استيراد مسجلة بعد.</p>';
    wrap.innerHTML = cardsHtml + renderPaginationControlsHtml(slice);
    observePaginationSentinels();
  }
}

export function loadDemo() {
  const yr = new Date().getFullYear();
  const today = getTodayISO();
  state.cases = [
    {
      code: `CASE-${yr}-001`,
      national: '31605121801234',
      name: 'يوسف أحمد محمد إبراهيم',
      birth: '2016-05-12',
      gender: 'ذكر',
      age: '10',
      guardian: 'أحمد محمد إبراهيم',
      phone: '01012345678',
      phone2: '01122334455',
      address: 'الابعاديه - مركز دمنهور - البحيرة',
      branch: 'الابعاديه',
      status: 'نشطة',
      reason: 'تنمية مهارات التخاطب والتواصل',
      diag: 'اضطراب طيف التوحد',
      referral: 'محوّل من طبيب أطفال',
      doctor: 'د. طارق محمود',
      services: 'تخاطب - تكامل حسي - دعم نفسي',
      plan: '3 جلسات أسبوعياً لمدة 3 أشهر',
      startDate: '2026-01-10',
      endDate: '2026-06-10',
      lastFollow: '2026-12-01',
      progress: 'تقدم جيد - 75%',
      followNotes: 'تحسن ملحوظ في التواصل البصري والنطق',
      nextFollow: today,
      companion: 'نعم - مرافق واحد',
      need: 'مكان هادئ',
      custom: [{ name: 'فصيلة الدم', value: 'O+' }],
      date: '2026-01-10',
      createdAtISO: today,
      updatedAtISO: today,
    },
    {
      code: `CASE-${yr}-002`,
      national: '31708201802348',
      name: 'مريم خالد سعيد علي',
      birth: '2017-08-20',
      gender: 'أنثى',
      age: '9',
      guardian: 'خالد سعيد علي',
      phone: '01234567890',
      phone2: '',
      address: 'ايتاى البارود - البحيرة',
      branch: 'ايتاى البارود',
      status: 'نشطة',
      reason: 'تأهيل حركي وعلاج طبيعي',
      diag: 'إعاقة حركية',
      referral: 'حضور مباشر دون طبيب محوّل',
      doctor: '',
      services: 'علاج طبيعي - علاج وظيفي',
      plan: 'جلستان علاج طبيعي أسبوعياً',
      startDate: '2026-02-01',
      endDate: '2026-08-01',
      lastFollow: '2026-12-02',
      progress: 'تقدم متوسط - 50%',
      followNotes: 'استجابة جيدة للتمارين الحركية',
      nextFollow: '2026-12-12',
      companion: 'نعم - مرافق واحد',
      need: 'كرسي متحرك',
      custom: [],
      date: '2026-02-01',
      createdAtISO: today,
      updatedAtISO: today,
    },
    {
      code: `CASE-${yr}-003`,
      national: '31503111803456',
      name: 'عمر محمود حسن',
      birth: '2015-03-11',
      gender: 'ذكر',
      age: '11',
      guardian: 'محمود حسن',
      phone: '01198765432',
      phone2: '',
      address: 'بريم - مركز كوم حمادة - البحيرة',
      branch: 'بريم',
      status: 'انتظار',
      reason: 'تقييم صعوبات التعلم',
      diag: 'صعوبات تعلم',
      referral: 'محوّل من مدرسة',
      doctor: '',
      services: 'دعم نفسي - نشاط ثقافي',
      plan: 'في انتظار تحديد موعد التقييم',
      startDate: '',
      endDate: '',
      lastFollow: '',
      progress: 'لم يبدأ بعد',
      followNotes: '',
      nextFollow: '2026-12-15',
      companion: 'لا',
      need: 'لا يوجد',
      custom: [],
      date: '2026-11-20',
      createdAtISO: today,
      updatedAtISO: today,
    },
    {
      code: `CASE-${yr}-004`,
      national: '31409051804562',
      name: 'سلمى إبراهيم عبد الرحمن',
      birth: '2014-09-05',
      gender: 'أنثى',
      age: '12',
      guardian: 'إبراهيم عبد الرحمن',
      phone: '01555667788',
      phone2: '',
      address: 'رشيد - البحيرة',
      branch: 'رشيد',
      status: 'انهى برامجه',
      reason: 'متابعة دورية بعد إنهاء برنامج التخاطب',
      diag: 'تأخر لغوي',
      referral: 'حضور مباشر دون طبيب محوّل',
      doctor: '',
      services: 'تخاطب - نشاط مكتبة',
      plan: 'متابعة شهرية',
      startDate: '2025-09-01',
      endDate: '2026-09-01',
      lastFollow: '2026-11-28',
      progress: 'تقدم ممتاز - 100%',
      followNotes: 'أتمت البرنامج بنجاح تام',
      nextFollow: '2026-12-28',
      companion: 'لا',
      need: 'لا يوجد',
      custom: [],
      date: '2025-09-01',
      createdAtISO: today,
      updatedAtISO: today,
    },
  ];

  if (!Array.isArray(state.staff) || state.staff.length === 0) {
    state.staff = buildOfficialStaffRecords();
    localStorage.setItem('casefile_official_staff_seeded', '1');
  }

  state.events = [
    {
      id: 'EV-DEMO-1',
      name: 'احتفالية اليوم العالمي لقادرون باختلاف - البحيرة',
      date: '2026-12-15',
      branch: 'الابعاديه',
      type: 'احتفالية',
      desc: 'احتفالية كبرى بمشاركة الفروع الأربعة والإدارة المركزية',
      partners: 'مديرية الشباب والرياضة - مديرية الصحة - قصر ثقافة دمنهور',
      target: '150',
      timeStart: '10:00',
      timeEnd: '14:00',
      custom: [{ name: 'عدد الهدايا', value: '150' }],
      prep: {
        before: [{ text: 'تجهيز القاعة والكراسي', done: true }, { text: 'طباعة كشف الحضور', done: false }],
        during: [{ text: 'استقبال الحالات وتسجيل الحضور', done: false }],
        after: [{ text: 'حصر الحضور والغياب', done: false }],
      },
      created: '2026-12-01',
      isoDate: today,
    },
  ];

  state.attendance = [
    { eventId: 'EV-DEMO-1', eventName: state.events[0].name, eventDate: '2026-12-15', caseCode: `CASE-${yr}-001`, caseName: 'يوسف أحمد محمد إبراهيم', casePhone: '01012345678', status: 'موافق على الحضور ✅', notes: 'أكد الحضور', date: '2026-12-03', isoDate: today },
    { eventId: 'EV-DEMO-1', eventName: state.events[0].name, eventDate: '2026-12-15', caseCode: `CASE-${yr}-002`, caseName: 'مريم خالد سعيد علي', casePhone: '01234567890', status: 'سيحضر مع مرافق 👨‍👩‍👦', notes: 'بكرسي متحرك', date: '2026-12-03', isoDate: today },
  ];

  state.gifts = [
    { eventId: 'EV-DEMO-1', eventName: state.events[0].name, eventDate: '2026-12-15', caseCode: `CASE-${yr}-001`, caseName: 'يوسف أحمد محمد إبراهيم', casePhone: '01012345678', giftType: 'هدية عامة - شنطة قادرون', giftSize: 'M', giftReceived: 'نعم - استلم ✅', mealType: 'وجبة كاملة', mealReceived: 'نعم - استلم ✅', signer: 'أحمد محمد', time: '2026-12-05', isoDate: today },
  ];

  state.schedules = [
    { id: 'SCH-1', scope: 'case', branch: 'الابعاديه', caseCode: `CASE-${yr}-001`, caseName: 'يوسف أحمد محمد إبراهيم', type: 'جلسة تأهيل / تخاطب', staffName: 'اسامه حسن الصماد', date: today, time: '10:30', title: 'جلسة تخاطب وتواصل', status: 'مجدول 🕒', isoDate: today },
    { id: 'SCH-2', scope: 'case', branch: 'ايتاى البارود', caseCode: `CASE-${yr}-002`, caseName: 'مريم خالد سعيد علي', type: 'متابعة دورية', staffName: 'انتصار احمد إبراهيم خليفه', date: today, time: '11:00', title: 'جلسة علاج طبيعي', status: 'مجدول 🕒', isoDate: today },
    { id: 'SCH-3', scope: 'center', branch: 'الإدارة المركزية', caseCode: '', caseName: '', type: 'اجتماع فريق العمل', staffName: 'محمد صلاح متولي بكر', date: '2026-12-10', time: '12:00', title: 'تنسيق الفروع الأربعة للاحتفالية', status: 'مجدول 🕒', isoDate: today },
  ];

  saveAll();
  updateSelects();
  refreshAllViews();
  notifySaved('البيانات التجريبية الكاملة للفروع الأربعة');
}

export function registerReportsAndExportGlobals() {
  Object.assign(window, {
    generateReport,
    toggleAllReportColumns,
    toggleReportPeriodInputs,
    saveCurrentReportToArchive,
    exportReportExcel,
    exportReportWord,
    printReport,
    copyReport,
    openCurrentReportFullscreen,
    exportCasesExcel,
    exportCasesWord,
    exportSectionData,
    exportAllExcel,
    exportAllWord,
    exportAllJSON,
    printAll,
    triggerFileImport,
    importJSON,
    importExcel,
    showArchiveSubTab,
    openArchivedReportModal,
    exportArchivedReportWord,
    printArchivedReport,
    deleteArchivedReport,
    openArchivedCaseModal,
    openArchivedStaffModal,
    openExportHistoryModal,
    clearArchiveSection,
    renderArchiveModule,
    loadDemo,
  });
}
