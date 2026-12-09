import {
  APP_NAME,
  COPYRIGHT_TEXT,
  ORG_TITLE,
  WORK_DAYS_LIST,
  getTodayISO,
  normalizeBranchName,
} from '../config/branches-and-cloud.js';
import {
  exportWorkbookXlsx,
  ltrSpanHtml,
  normalizeArabicComparable,
  normalizeArabicDigits,
  normalizeNationalIdInput,
  normalizePhoneInput,
} from '../core/arabic-utils.js';
import {
  getPaginatedSlice,
  observePaginationSentinels,
  registerPaginationRender,
  renderPaginationControlsHtml,
} from '../core/pagination.js';
import {
  buildOfficialStaffRecords,
  configureModalActions,
  dedupByKey,
  esc,
  filterByBranchAccess,
  getEffectiveWorkHours,
  getRestrictedBranch,
  getSpecialtiesList,
  notifyExported,
  notifySaved,
  openDirectWhatsApp,
  recordCaseHistory,
  recordExportHistory,
  recordStaffHistory,
  refreshAllViews,
  saveAll,
  showToast,
  state,
  trackDeletionTombstone,
} from '../core/state-and-storage.js';
import {
  armOrConfirmDelete,
  checkRecurringConflictsForDatedSlot,
  dedupCaseRules,
  dedupDatedSchedules,
  deleteCaseOccurrence,
  isCaseActiveForFutureConflict,
  isPlaceholderStaffName,
  isRuleActive,
  isValidActiveParentRule,
  isValidExistingCase,
} from '../core/smart-case-scheduler.js';

// ===== مساعدات مواعيد العمل ومنع التضارب =====
export function parseTimeToMinutes(hhmm) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

export function minutesToTimeStr(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function getArabicDayName(isoDate) {
  if (!isoDate) return '';
  const dt = new Date(`${isoDate}T12:00:00`);
  if (Number.isNaN(dt.getTime())) return '';
  // 0=الأحد .. 6=السبت -> ترتيب WORK_DAYS_LIST يبدأ من السبت
  const map = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  return map[dt.getDay()] || '';
}

function isScheduleActiveForConflict(sch) {
  if (!sch || typeof sch !== 'object') return false;
  const st = String(sch.status || '');
  if (st.includes('ملغي') || st.includes('مؤجل') || st.includes('موقوف') || st.includes('متوقف') || st.includes('⏸️') || st.includes('منتهي')) {
    return false;
  }
  if (sch.ruleId && !isValidActiveParentRule(sch.ruleId, sch.date || '')) return false;
  if (sch.scope === 'case' && sch.caseCode && !isCaseActiveForFutureConflict(sch.caseCode)) return false;
  return true;
}

function timesOverlap(startA, durA, startB, durB) {
  const endA = startA + Math.max(15, durA || 45);
  const endB = startB + Math.max(15, durB || 45);
  return startA < endB && startB < endA;
}

export function checkScheduleConflict({ id = null, scope = 'center', branch = '', caseCode = '', staffId = '', staffName = '', date = '', time = '', duration = 45 }) {
  const conflicts = [];
  const warnings = [];
  const startMins = parseTimeToMinutes(time);
  const dur = Math.max(15, parseInt(duration, 10) || 45);
  const wh = getEffectiveWorkHours(branch);

  if (date && startMins !== null) {
    const dayName = getArabicDayName(date);
    if (dayName && Array.isArray(wh.days) && wh.days.length && !wh.days.includes(dayName)) {
      warnings.push(`يوم (${dayName}) خارج أيام العمل الرسمية المحددة (${wh.days.join(' - ')})`);
    }
    const whStart = parseTimeToMinutes(wh.startTime);
    const whEnd = parseTimeToMinutes(wh.endTime);
    if (whStart !== null && whEnd !== null && (startMins < whStart || startMins + dur > whEnd)) {
      warnings.push(`التوقيت (${time}) خارج مواعيد العمل الرسمية (${wh.startTime} - ${wh.endTime})`);
    }
  }

  if (!date || startMins === null) return { conflicts, warnings, wh };

  const normStaffName = normalizeArabicComparable(staffName);
  const stObj =
    !staffId && !isPlaceholderStaffName(staffName)
      ? state.staff.find((x) => normalizeArabicComparable(x.name) === normStaffName)
      : null;
  const resolvedStaffId = staffId || stObj?.id || '';
  const editingSch = id ? state.schedules.find((x) => x.id === id) : null;

  dedupDatedSchedules(state.schedules || []).forEach((s) => {
    if (id && s.id === id) return;
    if (editingSch?.ruleId && s.ruleId && s.ruleId === editingSch.ruleId && s.date === date) return;
    if (s.date !== date) return;
    if (!isScheduleActiveForConflict(s)) return;
    const otherStart = parseTimeToMinutes(s.time);
    if (otherStart === null) return;
    const otherDur = Math.max(15, parseInt(s.duration, 10) || wh.slotMinutes || 45);
    if (!timesOverlap(startMins, dur, otherStart, otherDur)) return;

    const sStaffNorm = normalizeArabicComparable(s.staffName);
    const staffHit =
      (resolvedStaffId && s.staffId && String(resolvedStaffId) === String(s.staffId)) ||
      (!isPlaceholderStaffName(staffName) && !isPlaceholderStaffName(s.staffName) && normStaffName && normStaffName === sStaffNorm);

    if (staffHit) {
      conflicts.push({
        kind: 'staff',
        schedule: s,
        message: `تضارب فعلي للأخصائي (${s.staffName || staffName}): لديه موعد بالفعل في نفس التوقيت (${s.time}) مع (${s.caseName || s.title})`,
      });
    }
    if (scope === 'case' && caseCode && s.caseCode && s.caseCode === caseCode) {
      conflicts.push({
        kind: 'case',
        schedule: s,
        message: `تضارب فعلي للطفل/الحالة (${s.caseName || caseCode}): لديه جلسة أخرى في نفس التوقيت (${s.time}) مع (${s.staffName || 'أخصائي'})`,
      });
    }
  });

  const recurringConflicts = checkRecurringConflictsForDatedSlot({
    ignoreScheduleId: id,
    ignoreRuleId: editingSch?.ruleId || null,
    scope,
    caseCode,
    staffId: resolvedStaffId,
    staffName,
    date,
    startTime: time,
    duration: dur,
  });
  recurringConflicts.forEach((rc) => conflicts.push(rc));

  return { conflicts, warnings, wh };
}

export function suggestAvailableSlots(date, staffName, caseCode, branch, duration = 45, ignoreId = null) {
  if (!date) return [];
  const wh = getEffectiveWorkHours(branch);
  const start = parseTimeToMinutes(wh.startTime) ?? 9 * 60;
  const end = parseTimeToMinutes(wh.endTime) ?? 15 * 60;
  const step = Math.max(15, parseInt(duration, 10) || parseInt(wh.slotMinutes, 10) || 45);
  const free = [];
  for (let t = start; t + step <= end && free.length < 8; t += step) {
    const slotStr = minutesToTimeStr(t);
    const res = checkScheduleConflict({
      id: ignoreId,
      scope: caseCode ? 'case' : 'center',
      branch,
      caseCode,
      staffName,
      date,
      time: slotStr,
      duration: step,
    });
    if (res.conflicts.length === 0) {
      free.push(slotStr);
    }
  }
  return free;
}

export function applySuggestedSlot(timeStr) {
  const el = document.getElementById('schTime');
  if (el) el.value = timeStr;
  previewScheduleConflictUI();
  showToast(`🕒 تم اختيار التوقيت المتاح (${timeStr})`);
}

export function previewScheduleConflictUI() {
  const branch = getRestrictedBranch() || normalizeBranchName(document.getElementById('schBranch')?.value || 'الابعاديه');
  const scope = document.getElementById('schScope')?.value || 'case';
  const caseCode = scope === 'case' ? document.getElementById('schCase')?.value || '' : '';
  const staffName = document.getElementById('schStaff')?.value || '';
  const date = document.getElementById('schDate')?.value || '';
  const time = document.getElementById('schTime')?.value || '';
  const durInput = document.getElementById('schDuration');
  const wh = getEffectiveWorkHours(branch);
  if (durInput && !durInput.value) {
    durInput.value = String(wh.slotMinutes || 45);
  }
  const duration = parseInt(durInput?.value || wh.slotMinutes || '45', 10) || 45;

  const whHint = document.getElementById('schWorkHoursHint');
  if (whHint) {
    whHint.innerHTML = `🕒 <b>مواعيد العمل الرسمية (${esc(branch)}):</b> أيام (${esc((wh.days || WORK_DAYS_LIST.slice(0, 5)).join('، '))}) · من <b>${esc(wh.startTime)}</b> إلى <b>${esc(wh.endTime)}</b> · مدة الجلسة الافتراضية <b>${esc(wh.slotMinutes || 45)} دقيقة</b>`;
  }

  const conflictBox = document.getElementById('schConflictHint');
  if (!conflictBox) return;

  if (!date || !time) {
    conflictBox.style.display = 'none';
    conflictBox.innerHTML = '';
    return;
  }

  const check = checkScheduleConflict({
    id: state.editingScheduleId,
    scope,
    branch,
    caseCode,
    staffName,
    date,
    time,
    duration,
  });

  if (check.conflicts.length === 0 && check.warnings.length === 0) {
    conflictBox.style.display = 'block';
    conflictBox.className = 'info-box';
    conflictBox.innerHTML = `✅ التوقيت متاح وخالٍ من أي تضارب مع الأخصائي أو الطفل وداخل ساعات العمل الرسمية.`;
    return;
  }

  const freeSlots = suggestAvailableSlots(date, staffName, caseCode, branch, duration, state.editingScheduleId);
  const slotsHtml = freeSlots.length
    ? `<div style="margin-top:6px"><b>أوقات متاحة مقترحة بدون تضارب:</b> ${freeSlots
        .map((sl) => `<button type="button" class="link-chip" onclick="applySuggestedSlot('${esc(sl)}')">🕒 ${esc(sl)}</button>`)
        .join(' ')}</div>`
    : '';

  conflictBox.style.display = 'block';
  conflictBox.className = 'warning-box';
  conflictBox.innerHTML = `
    ${check.conflicts.map((c) => `<div>🚫 <b>${esc(c.message)}</b></div>`).join('')}
    ${check.warnings.map((w) => `<div>⚠️ ${esc(w)}</div>`).join('')}
    ${slotsHtml}
  `;
}

export function toggleScheduleCaseField() {
  const scope = document.getElementById('schScope')?.value || 'center';
  const wrap = document.getElementById('schCaseWrap');
  if (wrap) wrap.style.display = scope === 'case' ? 'block' : 'none';
  previewScheduleConflictUI();
}

export function clearScheduleForm() {
  state.editingScheduleId = null;
  const scopeEl = document.getElementById('schScope');
  if (scopeEl) scopeEl.value = 'center';
  toggleScheduleCaseField();
  const titleIn = document.getElementById('schTitle');
  if (titleIn) titleIn.value = '';
  const formHeading = document.getElementById('schFormTitle');
  if (formHeading) formHeading.textContent = '📅 إضافة موعد عام للمركز / الفرع — مع فحص التضارب التلقائي';
  const err = document.getElementById('schError');
  if (err) err.textContent = '';
  previewScheduleConflictUI();
}

export function editSchedule(id) {
  const s = state.schedules.find((x) => x.id === id);
  if (!s) return;

  // قصر تعديل خطط مواعيد الحالات المزامنة داخل تبويب "مواعيد الحالة" في ملف الحالة
  const hasParentRule = Boolean(s.ruleId && (state.caseSchedules || []).some((r) => r.id === s.ruleId));
  if (s.scope === 'case' && s.caseCode && hasParentRule) {
    if (typeof window.openCaseAppointmentsTab === 'function') {
      window.openCaseAppointmentsTab(s.caseCode, s.ruleId);
      showToast('🗓️ يتم تعديل خطة موعد الحالة من داخل ملف الحالة > مواعيد الحالة');
      return;
    }
  }

  state.editingScheduleId = s.id;
  const scopeEl = document.getElementById('schScope');
  if (scopeEl) {
    if (s.scope === 'case' && ![...scopeEl.options].some((o) => o.value === 'case')) {
      const opt = document.createElement('option');
      opt.value = 'case';
      opt.textContent = 'موعد حالة (تعديل سجل)';
      scopeEl.appendChild(opt);
    }
    scopeEl.value = s.scope || 'center';
  }
  toggleScheduleCaseField();
  const setVal = (elId, val) => {
    const el = document.getElementById(elId);
    if (el) el.value = val;
  };
  setVal('schBranch', normalizeBranchName(s.branch || 'الابعاديه'));
  setVal('schCase', s.caseCode || '');
  setVal('schType', s.type || 'اجتماع فريق العمل');
  setVal('schSpecialty', s.specialty || '');
  setVal('schStaff', s.staffName || '');
  setVal('schDate', s.date || '');
  setVal('schTime', s.time || '');
  setVal('schDuration', String(s.duration || 45));
  setVal('schTitle', s.title || '');
  setVal('schStatus', s.status || 'مجدول 🕒');
  const formHeading = document.getElementById('schFormTitle');
  if (formHeading) {
    formHeading.textContent =
      s.scope === 'case'
        ? `✏️ تعديل موعد حالة مسجل: ${s.caseName || s.title || s.type} (${s.date})`
        : `✏️ تعديل موعد المركز/الفرع: ${s.title || s.type} (${s.date})`;
  }
  if (typeof window.showMainTab === 'function') window.showMainTab('sec-schedules');
  if (typeof window.showSectionSubTab === 'function') window.showSectionSubTab('sec-schedules', 'ssch-form');
  previewScheduleConflictUI();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  showToast('✏️ عدّل بيانات الموعد واضغط حفظ');
}

export function setScheduleDateShortcut(daysOffset = 0) {
  const el = document.getElementById('schDate');
  if (!el) return;
  const d = new Date();
  d.setDate(d.getDate() + Number(daysOffset || 0));
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  el.value = iso;
  previewScheduleConflictUI();
  showToast(`📅 تم ضبط تاريخ الموعد: ${iso}`);
}

export function setScheduleDurationShortcut(mins = 45) {
  const el = document.getElementById('schDuration');
  if (!el) return;
  el.value = String(mins);
  previewScheduleConflictUI();
  showToast(`⏱️ تم ضبط مدة الجلسة: ${mins} دقيقة`);
}

export function setScheduleSpecialtyShortcut(sp) {
  const el = document.getElementById('schSpecialty');
  if (!el) return;
  if ([...el.options].some((o) => o.value === sp)) {
    el.value = sp;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    showToast(`🎯 تم اختيار التخصص: ${sp}`);
  }
}

export function setScheduleStatusShortcut(statusVal) {
  const el = document.getElementById('schStatus');
  if (!el) return;
  if ([...el.options].some((o) => o.value === statusVal || o.text === statusVal)) {
    el.value = statusVal;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    showToast(`📌 تم ضبط حالة الموعد: ${statusVal}`);
  }
}

export function applyScheduleTitleFromSpecialty() {
  const type = document.getElementById('schType')?.value || 'جلسة';
  const sp = document.getElementById('schSpecialty')?.value || '';
  const titleEl = document.getElementById('schTitle');
  if (!titleEl) return;
  titleEl.value = sp ? `${type} — ${sp}` : type;
  showToast(`⌨️ تم إدراج عنوان الموعد: ${titleEl.value}`);
}

export function addSchedule() {
  const scope = document.getElementById('schScope')?.value || 'center';
  const restricted = getRestrictedBranch();
  const branch = restricted || normalizeBranchName(document.getElementById('schBranch')?.value || 'الابعاديه');
  const caseCode = scope === 'case' ? document.getElementById('schCase')?.value || '' : '';
  const type = document.getElementById('schType')?.value || 'اجتماع فريق العمل';
  const specialty = document.getElementById('schSpecialty')?.value || '';
  const staffName = document.getElementById('schStaff')?.value || '';
  const date = document.getElementById('schDate')?.value || '';
  const time = document.getElementById('schTime')?.value || '';
  const wh = getEffectiveWorkHours(branch);
  const rawDur = normalizeArabicDigits(document.getElementById('schDuration')?.value || wh.slotMinutes || '45');
  const duration = Math.max(15, parseInt(rawDur, 10) || 45);
  const title = (document.getElementById('schTitle')?.value || '').trim();
  const status = document.getElementById('schStatus')?.value || 'مجدول 🕒';
  const err = document.getElementById('schError');
  if (err) err.textContent = '';

  if (scope === 'case' && !state.editingScheduleId) {
    if (err) err.textContent = 'ℹ️ لإضافة أو تعديل مواعيد الحالات، استخدم تبويب "مواعيد الحالة" داخل ملف الحالة.';
    if (typeof window.openCaseAppointmentsTab === 'function') {
      window.openCaseAppointmentsTab(caseCode);
    }
    return;
  }

  if (!date || !time) {
    if (err) err.textContent = '❌ لازم تحديد التاريخ والوقت للموعد';
    return;
  }

  const stObj = !isPlaceholderStaffName(staffName) ? state.staff.find((x) => normalizeArabicComparable(x.name) === normalizeArabicComparable(staffName)) : null;
  const check = checkScheduleConflict({
    id: state.editingScheduleId,
    scope,
    branch,
    caseCode,
    staffId: stObj?.id || '',
    staffName,
    date,
    time,
    duration,
  });

  if (state.appSettings?.enforceScheduleConflicts !== false && check.conflicts.length > 0 && !status.includes('ملغي') && !status.includes('مؤجل')) {
    if (err) err.textContent = `🚫 ${check.conflicts[0].message} — اختر توقيتاً آخر من المقترحات أعلاه.`;
    previewScheduleConflictUI();
    showToast('🚫 ممنوع جدولة موعدين متعارضين مع نفس الأخصائي أو الحالة!');
    return;
  }

  const c = caseCode ? state.cases.find((x) => x.code === caseCode) : null;
  const existingIdx = state.editingScheduleId ? state.schedules.findIndex((x) => x.id === state.editingScheduleId) : -1;
  const existingSch = existingIdx >= 0 ? state.schedules[existingIdx] : null;
  const startM = parseTimeToMinutes(time);
  const rec = {
    ...(existingSch || {}),
    id: state.editingScheduleId || `SCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    scope,
    branch,
    caseCode: c ? c.code : existingSch?.caseCode || '',
    caseName: c ? c.name : existingSch?.caseName || '',
    specialty,
    type,
    staffId: stObj ? stObj.id : existingSch?.staffId || '',
    staffName,
    date,
    time,
    endTime: startM !== null ? minutesToTimeStr(startM + duration) : existingSch?.endTime || '',
    duration,
    title: title || (specialty ? `${type} - ${specialty}` : type),
    status,
    created: existingIdx >= 0 ? state.schedules[existingIdx].created : new Date().toLocaleDateString('ar-EG'),
    isoDate: date || getTodayISO(),
    updatedAtMs: Date.now(),
  };

  if (existingIdx >= 0) {
    state.schedules[existingIdx] = rec;
  } else {
    state.schedules.unshift(rec);
  }

  clearScheduleForm();
  saveAll(true, ['schedules'], { force: true });
  refreshAllViews();
  notifySaved(`${existingIdx >= 0 ? 'تعديل الموعد' : 'الموعد'} (${rec.title})`);
}

export function renderSchedules() {
  registerPaginationRender('schedules', renderSchedules);
  const tbody = document.getElementById('schedulesTableBody');
  if (!tbody) return;

  const fScope = document.getElementById('filterSchScope')?.value || '';
  const fBranch = document.getElementById('filterSchBranch')?.value || '';
  const q = (document.getElementById('searchSch')?.value || '').trim().toLowerCase();

  const validOnly = (state.schedules || []).filter(
    (s) =>
      (!s.ruleId || isValidActiveParentRule(s.ruleId, s.date || '')) &&
      (s.scope !== 'case' || !s.caseCode || isValidExistingCase(s.caseCode))
  );
  const visible = dedupDatedSchedules(filterByBranchAccess(validOnly));
  const list = visible.filter((s) => {
    if (fScope && s.scope !== fScope) return false;
    if (fBranch && normalizeBranchName(s.branch) !== normalizeBranchName(fBranch)) return false;
    if (
      q &&
      !(
        (s.caseName || '').toLowerCase().includes(q) ||
        (s.staffName || '').toLowerCase().includes(q) ||
        (s.specialty || '').toLowerCase().includes(q) ||
        (s.title || '').toLowerCase().includes(q) ||
        (s.branch || '').toLowerCase().includes(q)
      )
    ) {
      return false;
    }
    return true;
  });

  const slice = getPaginatedSlice('schedules', list, `${fScope}|${fBranch}|${q}|${list.length}`);

  tbody.innerHTML =
    slice.visibleItems
      .map((s) => {
        const scopeLabel = s.scope === 'case' ? 'موعد حالة' : 'موعد مركز/فرع';
        const stObj = state.staff.find((st) => st.id === s.staffId || st.name === s.staffName);
        const targetHtml =
          s.scope === 'case' && s.caseCode
            ? `<button type="button" class="link-chip" onclick="viewCase('${esc(s.caseCode)}')">${esc(s.caseName || s.caseCode)}</button> (<button type="button" class="link-chip" onclick="openBranchModal('${esc(s.branch)}')">${esc(s.branch)}</button>)`
            : `فرع: <button type="button" class="link-chip" onclick="openBranchModal('${esc(s.branch)}')">${esc(s.branch)}</button>`;
        const staffHtml = stObj
          ? `<button type="button" class="link-chip" onclick="viewStaffModal('${esc(stObj.id)}')">${esc(s.staffName)}</button>`
          : esc(s.staffName || 'غير محدد');

        return `<tr>
          <td><button type="button" class="link-chip" onclick="viewScheduleModal('${esc(s.id)}')"><b>${esc(s.date)}</b><br><small>${esc(s.time || '—')} (${esc(s.duration || 45)}د)</small></button></td>
          <td><span class="badge ${s.scope === 'case' ? 'badge-blue' : 'badge-purple'}">${scopeLabel}</span></td>
          <td>${targetHtml}</td>
          <td><button type="button" class="link-chip" onclick="viewScheduleModal('${esc(s.id)}')"><b>${esc(s.type)}</b></button>${s.specialty ? `<br><small>🎯 ${esc(s.specialty)}</small>` : ''}<br><small>${esc(s.title || '')}</small></td>
          <td>${staffHtml}</td>
          <td>
            <select aria-label="تحديث حالة الموعد" onchange="updateScheduleStatus('${esc(s.id)}', this.value)" style="min-height:38px;padding:4px 8px;font-size:12px">
              <option ${s.status === 'مجدول 🕒' ? 'selected' : ''}>مجدول 🕒</option>
              <option ${s.status === 'تم الحضور ✅' ? 'selected' : ''}>تم الحضور ✅</option>
              <option ${s.status === 'غائب ⚠️' ? 'selected' : ''}>غائب ⚠️</option>
              <option ${s.status === 'مؤجل ⏸️' ? 'selected' : ''}>مؤجل ⏸️</option>
              <option ${s.status === 'ملغي ❌' ? 'selected' : ''}>ملغي ❌</option>
            </select>
          </td>
          <td>
            <div class="row-btns" style="flex-wrap:nowrap">
              <button type="button" class="small blue" onclick="viewScheduleModal('${esc(s.id)}')">👁️</button>
              <button type="button" class="small" onclick="editSchedule('${esc(s.id)}')">✏️</button>
              <button type="button" class="small red" onclick="confirmSafeDeleteSchedule(this,'${esc(s.id)}')">🗑️</button>
            </div>
          </td>
        </tr>`;
      })
      .join('') || '<tr><td colspan="7" style="text-align:center;color:var(--text-muted)">لا توجد مواعيد مسجلة</td></tr>';

  const pagWrap = document.getElementById('schedulesPaginationWrap');
  if (pagWrap) {
    pagWrap.innerHTML = renderPaginationControlsHtml(slice);
    observePaginationSentinels();
  }

  previewScheduleConflictUI();
}

export function updateScheduleStatus(id, newStatus) {
  const s = state.schedules.find((x) => x.id === id);
  if (!s) return;
  s.status = newStatus;
  s.updatedAtMs = Date.now();
  saveAll(true, ['schedules'], { force: true });
  refreshAllViews();
  notifySaved(`تحديث حالة الموعد (${s.title})`);
}

export function deleteSchedule(id, skipConfirm = false) {
  const sch = state.schedules.find((x) => x.id === id);
  if (!sch) return false;
  if (sch.ruleId) {
    return deleteCaseOccurrence(id, skipConfirm);
  }
  if (!skipConfirm && typeof window !== 'undefined' && typeof window.confirm === 'function') {
    if (!window.confirm('حذف هذا الموعد؟')) return false;
  }
  trackDeletionTombstone('schedules', id);
  state.schedules = state.schedules.filter((s) => s.id !== id);
  if (state.editingScheduleId === id) clearScheduleForm();
  saveAll(true, ['schedules', 'tombstones'], { force: true });
  refreshAllViews();
  showToast('🗑️ تم حذف الموعد');
  return true;
}

export function confirmSafeDeleteSchedule(btn, id) {
  return armOrConfirmDelete(btn, () => deleteSchedule(id, true));
}

export function applyScheduleModalStatus(scheduleId, actionOrStatus, triggerBtn) {
  const s = (state.schedules || []).find((x) => x.id === scheduleId);
  if (!s) return;
  if (actionOrStatus === 'done' || actionOrStatus === 'absent') {
    applyTodaySessionAction(scheduleId, actionOrStatus);
  } else {
    s.status = actionOrStatus;
    s.updatedAtMs = Date.now();
    saveAll(true, ['schedules', 'cases', 'caseArchive'], { force: true });
    refreshAllViews();
    notifySaved(`تحديث حالة الموعد إلى (${actionOrStatus})`);
  }
  const updated = (state.schedules || []).find((x) => x.id === scheduleId);
  const modalBox = triggerBtn?.closest('.modal-box') || document.getElementById('modalCase');
  const badgeEl = modalBox?.querySelector('[data-sch-status-badge]');
  if (badgeEl && updated) {
    badgeEl.textContent = updated.status;
  }
}

export function viewScheduleModal(id) {
  const s = state.schedules.find((x) => x.id === id);
  if (!s) return;
  state.currentModalCase = null;
  const linkedCase = s.caseCode ? state.cases.find((c) => c.code === s.caseCode) : null;
  const linkedStaff = s.staffName || s.staffId ? state.staff.find((st) => st.id === s.staffId || st.name === s.staffName) : null;
  const phone = linkedCase?.phone || linkedStaff?.phone || '';

  const html = `
    <div class="fs-modal-tabs-stack" data-active-pv-tab="info">
      <div class="preview-section-card accent-blue">
        <div class="preview-section-head">
          <h4>📅 تفاصيل الموعد: ${esc(s.title || s.type)}</h4>
          <span class="badge badge-teal" data-sch-status-badge>${esc(s.status)}</span>
        </div>
        <div class="preview-kv-grid">
          <div class="preview-kv-item"><b>النطاق</b>${s.scope === 'case' ? 'موعد حالة' : 'موعد عام للمركز / الفرع'}</div>
          <div class="preview-kv-item"><b>الفرع</b><button type="button" class="link-chip" onclick="openBranchModal('${esc(s.branch)}')">🏢 ${esc(s.branch)}</button></div>
          <div class="preview-kv-item"><b>التاريخ والوقت</b>${esc(s.date)} — ${esc(s.time || '—')} (${esc(s.duration || 45)} دقيقة)</div>
          <div class="preview-kv-item"><b>نوع الجلسة</b>${esc(s.type)}</div>
          ${s.caseName ? `<div class="preview-kv-item"><b>الحالة</b><button type="button" class="link-chip" onclick="viewCase('${esc(s.caseCode)}')">📁 ${esc(s.caseName)} (${esc(s.caseCode)})</button></div>` : ''}
          ${s.specialty ? `<div class="preview-kv-item"><b>التخصص</b>${esc(s.specialty)}</div>` : ''}
          <div class="preview-kv-item"><b>المسؤول / الأخصائي</b>${linkedStaff ? `<button type="button" class="link-chip" onclick="viewStaffModal('${esc(linkedStaff.id)}')">👤 ${esc(s.staffName)}</button>` : esc(s.staffName || 'غير محدد')}</div>
          <div class="preview-kv-item"><b>الهاتف للتواصل</b>${phone ? `<a class="inline-tel" href="tel:${esc(phone)}">${esc(phone)}</a>` : '—'}</div>
        </div>
      </div>

      <div class="preview-section-card accent-teal">
        <div class="preview-section-head">
          <h4>⚡ تحديث حالة الجلسة فورياً</h4>
        </div>
        <div class="row-btns">
          <button type="button" class="small green" onclick="applyScheduleModalStatus('${esc(s.id)}','done',this)">✅ تم الحضور</button>
          <button type="button" class="small orange" onclick="applyScheduleModalStatus('${esc(s.id)}','absent',this)">⚠️ غائب</button>
          <button type="button" class="small purple" onclick="applyScheduleModalStatus('${esc(s.id)}','مؤجل ⏸️',this)">⏸️ مؤجل</button>
          <button type="button" class="small blue" onclick="applyScheduleModalStatus('${esc(s.id)}','مجدول 🕒',this)">🕒 مجدول</button>
        </div>
      </div>
    </div>
  `;

  configureModalActions({
    title: `📅 تفاصيل الموعد: ${s.title || s.type}`,
    html,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><h3>📅 تفاصيل الموعد</h3><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: Boolean(phone),
    waPhone: phone,
    waText: `تذكير بموعد: ${s.title || s.type}\nالتاريخ: ${s.date} الساعة ${s.time || ''}\nالفرع: ${s.branch}\n${COPYRIGHT_TEXT}`,
    callPhone: phone,
    onEdit: () => editSchedule(s.id),
  });
}

export function exportSchedulesExcel() {
  try {
    const list = filterByBranchAccess(state.schedules);
    if (!list.length) {
      showToast('ℹ️ لا توجد مواعيد للتصدير');
      return;
    }
    const rows = [
      [`${APP_NAME} - جدول مواعيد قادرون باختلاف - البحيرة`],
      [COPYRIGHT_TEXT],
      [],
      ['التاريخ', 'الوقت', 'المدة (د)', 'النطاق', 'الفرع', 'كود الحالة', 'اسم الحالة', 'التخصص', 'النوع', 'التفاصيل', 'المسؤول', 'الحالة'],
      ...list.map((s) => [
        s.date,
        s.time,
        s.duration || 45,
        s.scope === 'case' ? 'موعد حالة' : 'موعد مركز',
        s.branch,
        s.caseCode || '—',
        s.caseName || '—',
        s.specialty || '—',
        s.type,
        s.title,
        s.staffName || 'غير محدد',
        s.status,
      ]),
    ];
    const { savedName, format } = exportWorkbookXlsx([{ name: 'المواعيد', rows }], 'جدول_المواعيد_kadroon_البحيره.xlsx');
    recordExportHistory('تصدير جدول المواعيد', format, savedName, list.length);
    notifyExported(savedName, format);
  } catch (err) {
    showToast(`❌ تعذر تصدير المواعيد: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

// ===== حالات وجلسات اليوم + إجراءات فورية (تم / غائب / منقطع / تحويله انتظار) =====
export function applyTodaySessionAction(schId, action) {
  const s = state.schedules.find((x) => x.id === schId);
  if (!s) return;
  const todayIso = getTodayISO();
  const c = s.caseCode ? state.cases.find((x) => x.code === s.caseCode) : null;

  if (action === 'done') {
    s.status = 'تم الحضور ✅';
    if (c) {
      c.status = 'نشطة';
      c.lastFollow = todayIso;
      c.updatedAt = new Date().toLocaleDateString('ar-EG');
      c.updatedAtISO = todayIso;
      recordCaseHistory('تسجيل حضور جلسة اليوم (تم)', c);
    }
    notifySaved(`تسجيل حضور (${s.caseName || s.title}) كـ تم ✅`);
  } else if (action === 'absent') {
    s.status = 'غائب ⚠️';
    if (c) {
      c.followNotes = `${c.followNotes ? c.followNotes + ' | ' : ''}غياب عن جلسة ${todayIso}`;
      c.updatedAt = new Date().toLocaleDateString('ar-EG');
      c.updatedAtISO = todayIso;
      recordCaseHistory('تسجيل غياب عن جلسة اليوم', c);
    }
    notifySaved(`تسجيل (${s.caseName || s.title}) كـ غائب ⚠️`);
  } else if (action === 'cut') {
    s.status = 'ملغي ❌';
    if (c) {
      c.status = 'منقطع';
      c.updatedAt = new Date().toLocaleDateString('ar-EG');
      c.updatedAtISO = todayIso;
      recordCaseHistory('تحويل الحالة إلى منقطع من جلسات اليوم', c);
    }
    notifySaved(`تحويل (${s.caseName || s.title}) إلى منقطع 🔴`);
  } else if (action === 'wait') {
    s.status = 'مؤجل ⏸️';
    if (c) {
      c.status = 'انتظار';
      c.updatedAt = new Date().toLocaleDateString('ar-EG');
      c.updatedAtISO = todayIso;
      recordCaseHistory('تحويل الحالة إلى انتظار من جلسات اليوم', c);
    }
    notifySaved(`تحويل (${s.caseName || s.title}) إلى انتظار 🟡`);
  }

  saveAll(true, ['schedules', 'cases', 'caseArchive'], { force: true });
  refreshAllViews();
}

export function applyTodayCaseAction(caseCode, action) {
  const c = state.cases.find((x) => x.code === caseCode);
  if (!c) return;
  const todayIso = getTodayISO();

  if (action === 'done') {
    c.status = 'نشطة';
    c.lastFollow = todayIso;
    c.updatedAt = new Date().toLocaleDateString('ar-EG');
    c.updatedAtISO = todayIso;
    recordCaseHistory('إتمام متابعة اليوم', c);
    notifySaved(`متابعة الحالة (${c.name}) كـ تم ✅`);
  } else if (action === 'absent') {
    c.followNotes = `${c.followNotes ? c.followNotes + ' | ' : ''}لم يحضر في متابعة ${todayIso}`;
    c.updatedAt = new Date().toLocaleDateString('ar-EG');
    c.updatedAtISO = todayIso;
    recordCaseHistory('تسجيل غياب متابعة اليوم', c);
    notifySaved(`تسجيل (${c.name}) كـ غائب ⚠️`);
  } else if (action === 'cut') {
    c.status = 'منقطع';
    c.updatedAt = new Date().toLocaleDateString('ar-EG');
    c.updatedAtISO = todayIso;
    recordCaseHistory('تحويل الحالة إلى منقطع', c);
    notifySaved(`تحويل (${c.name}) إلى منقطع 🔴`);
  } else if (action === 'wait') {
    c.status = 'انتظار';
    c.updatedAt = new Date().toLocaleDateString('ar-EG');
    c.updatedAtISO = todayIso;
    recordCaseHistory('تحويل الحالة إلى انتظار', c);
    notifySaved(`تحويل (${c.name}) إلى انتظار 🟡`);
  }

  saveAll(true, ['cases', 'caseArchive'], { force: true });
  refreshAllViews();
}

export function renderTodaySessions() {
  const container = document.getElementById('todaySessionsList');
  const followContainer = document.getElementById('todayFollowCasesList');
  const countBadge = document.getElementById('todaySessionsCountBadge');
  const dateLabel = document.getElementById('todayDateLabel');

  const today = getTodayISO();
  if (dateLabel) dateLabel.textContent = today;

  const validTodaySch = (state.schedules || []).filter(
    (s) =>
      (!s.ruleId || isValidActiveParentRule(s.ruleId, s.date || '')) &&
      (s.scope !== 'case' || !s.caseCode || isValidExistingCase(s.caseCode))
  );
  const visibleSch = dedupDatedSchedules(filterByBranchAccess(validTodaySch));
  const todaySchedules = visibleSch.filter((s) => s.date === today);

  const visibleCases = dedupByKey(filterByBranchAccess(state.cases), (c) => c.code);
  const todayFollowCases = visibleCases.filter((c) => c.nextFollow === today || c.lastFollow === today);

  const totalToday = todaySchedules.length + todayFollowCases.length;
  if (countBadge) countBadge.textContent = String(totalToday);

  if (container) {
    container.innerHTML =
      todaySchedules
        .map((s) => {
          const c = s.caseCode ? state.cases.find((x) => x.code === s.caseCode) : null;
          const stObj = s.staffName || s.staffId ? state.staff.find((x) => x.id === s.staffId || x.name === s.staffName) : null;
          const badgeCls =
            (s.status || '').includes('تم الحضور')
              ? 'badge-green'
              : (s.status || '').includes('غائب') || (s.status || '').includes('ملغي')
                ? 'badge-red'
                : 'badge-blue';
          return `<div class="case-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <div>
                <button type="button" class="link-name-btn" onclick="viewScheduleModal('${esc(s.id)}')">📅 ${esc(s.time || 'اليوم')} - ${esc(s.title || s.type)}</button>
                <span class="badge ${badgeCls}">${esc(s.status)}</span>
              </div>
              <button type="button" class="link-chip" onclick="openBranchModal('${esc(s.branch)}')">📍 ${esc(s.branch)}</button>
            </div>
            <div class="meta">
              ${c ? `👤 الحالة: <button type="button" class="link-chip" onclick="viewCase('${esc(c.code)}')">${esc(c.name)} (${esc(c.status)})</button>` : '🏢 موعد عام للمركز / الفرع'}
              ${s.staffName ? ` · 👥 الأخصائي: ${stObj ? `<button type="button" class="link-chip" onclick="viewStaffModal('${esc(stObj.id)}')">${esc(s.staffName)}</button>` : esc(s.staffName)}` : ''}
              ${c?.phone ? ` · 📞 <a class="inline-tel" href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : ''}
            </div>
            <div class="row-btns">
              <button type="button" class="small green" onclick="applyTodaySessionAction('${esc(s.id)}','done')">✅ تم</button>
              <button type="button" class="small orange" onclick="applyTodaySessionAction('${esc(s.id)}','absent')">⚠️ غائب</button>
              <button type="button" class="small red" onclick="applyTodaySessionAction('${esc(s.id)}','cut')">🔴 منقطع</button>
              <button type="button" class="small gray" onclick="applyTodaySessionAction('${esc(s.id)}','wait')">🟡 تحويله انتظار</button>
              ${c?.phone ? `<button type="button" class="small blue" onclick="whatsappCaseByCode('${esc(c.code)}')">💬 واتساب</button>` : ''}
            </div>
          </div>`;
        })
        .join('') ||
      '<p class="muted-text">لا توجد جلسات مجدولة بتاريخ اليوم (' +
        esc(today) +
        '). يمكنك إضافة موعد لتاريخ اليوم من قسم "جداول المواعيد".</p>';
  }

  if (followContainer) {
    followContainer.innerHTML =
      todayFollowCases
        .map((c) => {
          return `<div class="case-card">
            <button type="button" class="link-name-btn" onclick="viewCase('${esc(c.code)}')">${esc(c.code)} - ${esc(c.name)}</button>
            <span class="badge badge-blue">${esc(c.status)}</span>
            <div class="meta">📍 <button type="button" class="link-chip" onclick="openBranchModal('${esc(c.branch)}')">${esc(c.branch)}</button> · 📅 متابعة قادمة: ${esc(c.nextFollow || '—')} · 📞 ${c.phone ? `<a class="inline-tel" href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'}</div>
            <div class="row-btns">
              <button type="button" class="small green" onclick="applyTodayCaseAction('${esc(c.code)}','done')">✅ تم</button>
              <button type="button" class="small orange" onclick="applyTodayCaseAction('${esc(c.code)}','absent')">⚠️ غائب</button>
              <button type="button" class="small red" onclick="applyTodayCaseAction('${esc(c.code)}','cut')">🔴 منقطع</button>
              <button type="button" class="small gray" onclick="applyTodayCaseAction('${esc(c.code)}','wait')">🟡 تحويله انتظار</button>
              <button type="button" class="small blue" onclick="whatsappCaseByCode('${esc(c.code)}')">💬 واتساب</button>
            </div>
          </div>`;
        })
        .join('') || '<p class="muted-text">لا توجد حالات بموعد متابعة مسجل لتاريخ اليوم (' + esc(today) + ').</p>';
  }

  const upcomingContainer = document.getElementById('todayUpcomingTasksList');
  const upcomingCountEl = document.getElementById('upcomingTasksCountBadge');
  if (upcomingContainer || upcomingCountEl) {
    const plus7Date = new Date();
    plus7Date.setDate(plus7Date.getDate() + 7);
    const maxIso = `${plus7Date.getFullYear()}-${String(plus7Date.getMonth() + 1).padStart(2, '0')}-${String(plus7Date.getDate()).padStart(2, '0')}`;

    const upcomingSch = visibleSch
      .filter((s) => s.date && s.date > today && s.date <= maxIso && !(s.status || '').includes('ملغي'))
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.time || '').localeCompare(String(b.time || '')))
      .slice(0, 12);

    const upcomingFollows = visibleCases
      .filter((c) => c.nextFollow && c.nextFollow > today && c.nextFollow <= maxIso)
      .sort((a, b) => String(a.nextFollow || '').localeCompare(String(b.nextFollow || '')))
      .slice(0, 12);

    const totalUpcoming = upcomingSch.length + upcomingFollows.length;
    if (upcomingCountEl) upcomingCountEl.textContent = String(totalUpcoming);

    if (upcomingContainer) {
      const schCards = upcomingSch.map((s) => {
        const c = s.caseCode ? state.cases.find((x) => x.code === s.caseCode) : null;
        return `<div class="case-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <button type="button" class="link-name-btn" onclick="viewScheduleModal('${esc(s.id)}')">🗓️ ${esc(s.date)} ${s.time ? `(${esc(s.time)})` : ''} — ${esc(s.title || s.type)}</button>
            <span class="badge badge-blue">${esc(s.status || 'مجدول 🕒')}</span>
          </div>
          <div class="meta">
            📍 <button type="button" class="link-chip" onclick="openBranchModal('${esc(s.branch)}')">${esc(s.branch)}</button>
            ${c ? ` · 👤 <button type="button" class="link-chip" onclick="viewCase('${esc(c.code)}')">${esc(c.name)}</button>` : ''}
            ${s.staffName ? ` · 🧑‍⚕️ ${esc(s.staffName)}` : ''}
          </div>
          <div class="row-btns">
            <button type="button" class="small blue" onclick="viewScheduleModal('${esc(s.id)}')">👁️ تفاصيل الموعد</button>
            ${c ? `<button type="button" class="small teal" onclick="viewCase('${esc(c.code)}')">📁 ملف الحالة</button>` : ''}
          </div>
        </div>`;
      });

      const caseCards = upcomingFollows.map((c) => {
        return `<div class="case-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <button type="button" class="link-name-btn" onclick="viewCase('${esc(c.code)}')">🔄 متابعة: ${esc(c.name)} (${esc(c.code)})</button>
            <span class="badge badge-yellow">📅 ${esc(c.nextFollow)}</span>
          </div>
          <div class="meta">
            📍 <button type="button" class="link-chip" onclick="openBranchModal('${esc(c.branch)}')">${esc(c.branch)}</button>
            · الحالة: ${esc(c.status || '—')}
            ${c.phone ? ` · 📞 <a class="inline-tel" href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : ''}
          </div>
          <div class="row-btns">
            <button type="button" class="small green" onclick="applyTodayCaseAction('${esc(c.code)}','done')">✅ إتمام الآن</button>
            <button type="button" class="small blue" onclick="viewCase('${esc(c.code)}')">👁️ عرض الملف</button>
          </div>
        </div>`;
      });

      upcomingContainer.innerHTML =
        [...schCards, ...caseCards].join('') ||
        '<p class="muted-text">لا توجد مواعيد أو متابعات مجدولة خلال الأيام السبعة القادمة.</p>';
    }
  }
}

// ===== ربط كل أخصائي بحالاته التي يعمل معها فقط =====
export function getSpecialistAssignedCases(staffObj) {
  if (!staffObj) return [];
  const visibleCases = dedupByKey(filterByBranchAccess(state.cases), (c) => c.code);
  return visibleCases.filter((c) =>
    (c.assignments || []).some((a) => (a.staffId && a.staffId === staffObj.id) || (a.staffName && a.staffName === staffObj.name))
  );
}

export function renderSpecialistWorkspace(staffId = '') {
  const focusId = staffId || document.getElementById('specialistFocusSelect')?.value || state.focusedStaffId || '';
  state.focusedStaffId = focusId;
  const wrap = document.getElementById('specialistWorkspaceContent');
  const sel = document.getElementById('specialistFocusSelect');
  if (sel && focusId && sel.value !== focusId) sel.value = focusId;
  if (!wrap) return;

  if (!focusId) {
    wrap.innerHTML = '<p class="muted-text">اختر أخصائياً من القائمة أعلاه (أو اضغط "📋 حالاته وجلساته" على بطاقة أي أخصائي) لعرض الحالات الموزعة عليه فقط دون تشتيت بحالات الآخرين.</p>';
    return;
  }

  const st = state.staff.find((x) => x.id === focusId);
  if (!st) {
    wrap.innerHTML = '<p class="muted-text">لم يتم العثور على بيانات الأخصائي المختار.</p>';
    return;
  }

  const assignedCases = getSpecialistAssignedCases(st);
  const validSchedules = (state.schedules || []).filter(
    (s) =>
      (!s.ruleId || isValidActiveParentRule(s.ruleId)) &&
      (s.scope !== 'case' || !s.caseCode || isValidExistingCase(s.caseCode))
  );
  const mySchedules = dedupDatedSchedules(filterByBranchAccess(validSchedules)).filter(
    (s) => s.staffId === st.id || (!isPlaceholderStaffName(s.staffName) && s.staffName === st.name)
  );
  const doneCount = mySchedules.filter((s) => (s.status || '').includes('تم الحضور')).length;
  const absentCount = mySchedules.filter((s) => (s.status || '').includes('غائب')).length;

  const myRecurringRules = dedupCaseRules(state.caseSchedules || []).filter(
    (r) =>
      isRuleActive(r) &&
      isValidExistingCase(r.caseCode) &&
      ((r.staffId && r.staffId === st.id) || (!isPlaceholderStaffName(r.staffName) && r.staffName === st.name))
  );

  wrap.innerHTML = `
    <div class="stat tabular-nums" style="margin-bottom:10px">
      <button type="button" class="stat-btn" onclick="openSpecialistCasesModal('${esc(st.id)}')"><b>${assignedCases.length}</b>حالاته الموزعة</button>
      <button type="button" class="stat-btn" onclick="openSpecialistCasesModal('${esc(st.id)}')"><b>${myRecurringRules.length}</b>خطط أسبوعية</button>
      <button type="button" class="stat-btn" onclick="openSpecialistCasesModal('${esc(st.id)}')"><b>${mySchedules.length}</b>إجمالي جلساته</button>
      <button type="button" class="stat-btn" onclick="openSpecialistCasesModal('${esc(st.id)}')"><b>${doneCount}</b>تم حضورها</button>
      <button type="button" class="stat-btn" onclick="openSpecialistCasesModal('${esc(st.id)}')"><b>${absentCount}</b>غائب</button>
      <button type="button" class="stat-btn" onclick="openBranchModal('${esc(st.branch)}')"><b>${esc(st.branch)}</b>الفرع</button>
    </div>
    <h4>🔄 جدول المواعيد الأسبوعية الدائمة والمخصصة لـ أ/ ${esc(st.name)} (${myRecurringRules.length})</h4>
    ${
      myRecurringRules.length
        ? myRecurringRules
            .map(
              (r) => `<div class="case-card">
                <button type="button" class="link-name-btn" onclick="openCaseAppointmentsTab('${esc(r.caseCode)}','${esc(r.id)}')">🗓️ ${esc(r.caseName || r.caseCode)} — ${esc(r.specialty)}</button>
                <span class="badge badge-green">${r.mode === 'recurring' ? 'دائم أسبوعياً 🔄' : r.mode === 'eval_followup' ? `${esc(r.evalKind || 'تقييم أولي')} 📋` : r.mode === 'custom_range' || r.customSpan === 'date_range' ? 'فترة محددة 📆' : 'موعد مخصص 📌'}</span>
                <div class="meta">📆 ${r.singleDate ? esc(r.singleDate) : esc((r.daysOfWeek || []).join('، '))} · <span dir="ltr">🕒 ${esc(r.startTime)} – ${esc(r.endTime)}</span></div>
              </div>`
            )
            .join('')
        : '<p class="muted-text">لا توجد مواعيد أسبوعية دائمة مرتبطة بهذا الأخصائي بعد.</p>'
    }
    <h4>📁 الحالات الموزعة على أ/ ${esc(st.name)} فقط (${assignedCases.length})</h4>
    ${
      assignedCases.length
        ? assignedCases
            .map((c) => {
              const mySpecs = (c.assignments || [])
                .filter((a) => a.staffId === st.id || a.staffName === st.name)
                .map((a) => a.specialty);
              return `<div class="case-card">
                <button type="button" class="link-name-btn" onclick="viewCase('${esc(c.code)}')">${esc(c.code)} - ${esc(c.name)}</button>
                <span class="badge badge-green">${esc(c.status)}</span>
                <span class="badge badge-purple">${esc(mySpecs.join(' + ') || 'تخصص مسجل')}</span>
                <div class="meta">🩺 ${esc(c.diag)} · 📈 ${esc(c.progress || '—')} · 📞 ${c.phone ? `<a class="inline-tel" href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'}</div>
                <div class="row-btns">
                  <button type="button" class="small blue" onclick="viewCase('${esc(c.code)}')">👁️ ملف الحالة</button>
                  <button type="button" class="small" onclick="editCase('${esc(c.code)}')">✏️ تعديل</button>
                  <button type="button" class="small green" onclick="whatsappCaseByCode('${esc(c.code)}')">💬 واتساب</button>
                </div>
              </div>`;
            })
            .join('')
        : '<p class="muted-text">لا توجد حالات موزعة على هذا الأخصائي حتى الآن — وزّع الحالات من تبويب "ملفات الحالات > تشخيص وتوزيع التخصصات".</p>'
    }
    <h4>📅 جدول جلسات أ/ ${esc(st.name)} (${mySchedules.length})</h4>
    ${
      mySchedules.length
        ? mySchedules
            .map(
              (s) => `<div class="case-card">
              <button type="button" class="link-name-btn" onclick="viewScheduleModal('${esc(s.id)}')">📅 ${esc(s.date)} ${esc(s.time || '')} - ${esc(s.caseName || s.title)}</button>
              <span class="badge badge-blue">${esc(s.status)}</span>
              <div class="row-btns">
                <button type="button" class="small green" onclick="applyTodaySessionAction('${esc(s.id)}','done')">✅ تم</button>
                <button type="button" class="small orange" onclick="applyTodaySessionAction('${esc(s.id)}','absent')">⚠️ غائب</button>
                <button type="button" class="small red" onclick="applyTodaySessionAction('${esc(s.id)}','cut')">🔴 منقطع</button>
                <button type="button" class="small gray" onclick="applyTodaySessionAction('${esc(s.id)}','wait')">🟡 تحويله انتظار</button>
              </div>
            </div>`
            )
            .join('')
        : '<p class="muted-text">لا توجد جلسات مجدولة لهذا الأخصائي حتى الآن.</p>'
    }
  `;
}

export function openSpecialistWorkspace(staffId) {
  state.focusedStaffId = staffId;
  if (typeof window.showMainTab === 'function') window.showMainTab('sec-staff');
  if (typeof window.showSectionSubTab === 'function') window.showSectionSubTab('sec-staff', 'sstf-workspace');
  renderSpecialistWorkspace(staffId);
  const el = document.getElementById('specialistWorkspaceCard');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function openSpecialistCasesModal(staffId) {
  const st = state.staff.find((x) => x.id === staffId);
  if (!st) return;
  const assignedCases = getSpecialistAssignedCases(st);
  const mySchedules = dedupDatedSchedules(
    filterByBranchAccess(
      (state.schedules || []).filter(
        (s) =>
          (!s.ruleId || isValidActiveParentRule(s.ruleId)) &&
          (s.scope !== 'case' || !s.caseCode || isValidExistingCase(s.caseCode))
      )
    )
  ).filter((s) => s.staffId === st.id || (!isPlaceholderStaffName(s.staffName) && s.staffName === st.name));
  state.currentModalCase = null;
  const html = `
    <b>الأخصائي / الموظف:</b> ${esc(st.name)} (${esc(st.role)}) · <b>الفرع:</b> <button type="button" class="link-chip" onclick="openBranchModal('${esc(st.branch)}')">${esc(st.branch)}</button><br>
    <b>إجمالي الحالات الموزعة عليه:</b> ${assignedCases.length} | <b>إجمالي الجلسات:</b> ${mySchedules.length}<hr>
    <b>حالاته فقط:</b><br>
    ${
      assignedCases.length
        ? assignedCases
            .map((c) => {
              const sps = (c.assignments || [])
                .filter((a) => a.staffId === st.id || a.staffName === st.name)
                .map((a) => a.specialty)
                .join(' + ');
              return `<div>• <button type="button" class="link-chip" onclick="viewCase('${esc(c.code)}')">${esc(c.code)} - ${esc(c.name)}</button> (${esc(sps)}) · ${esc(c.status)}</div>`;
            })
            .join('')
        : '<p class="muted-text">لا توجد حالات موزعة على هذا الأخصائي بعد.</p>'
    }
    <hr><b>جلساته المسجلة:</b><br>
    ${
      mySchedules.length
        ? mySchedules
            .map(
              (s) =>
                `<div>• <button type="button" class="link-chip" onclick="viewScheduleModal('${esc(s.id)}')">${esc(s.date)} ${esc(s.time || '')}</button> — ${esc(s.caseName || s.title)} (${esc(s.status)})</div>`
            )
            .join('')
        : '<p class="muted-text">لا توجد جلسات مسجلة لهذا الأخصائي بعد.</p>'
    }
  `;
  configureModalActions({
    title: `🎯 حالات وجلسات: ${st.name}`,
    html,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><h3>🎯 حالات وجلسات: ${esc(st.name)}</h3><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: Boolean(st.phone),
    waPhone: st.phone || '',
    callPhone: st.phone || '',
    onEdit: () => editStaff(st.id),
  });
}

// ===== موظفو المركز =====
export function renderStaffSpecialtiesCheckboxes(selected = []) {
  const box = document.getElementById('stfSpecialtiesBox');
  if (!box) return;
  const set = new Set(Array.isArray(selected) ? selected : []);
  box.innerHTML = getSpecialtiesList()
    .map(
      (sp) =>
        `<label><input type="checkbox" value="${esc(sp)}" ${set.has(sp) ? 'checked' : ''} /> ${esc(sp)}</label>`
    )
    .join('');
}

export function toggleAllStaffSpecialties(checked = true) {
  document.querySelectorAll('#stfSpecialtiesBox input[type="checkbox"]').forEach((chk) => {
    chk.checked = Boolean(checked);
  });
  showToast(checked ? '☑️ تم تحديد التخصصات الرسمية للأخصائي' : '☐ تم إلغاء تحديد التخصصات');
}

export function clearStaffForm() {
  state.editingStaffId = null;
  ['stfName', 'stfRole', 'stfCenter', 'stfPhone', 'stfNational', 'stfShift', 'stfNotes'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const mgrEl = document.getElementById('stfIsManager');
  if (mgrEl) mgrEl.checked = false;
  const stEl = document.getElementById('stfStatus');
  if (stEl) stEl.value = 'على رأس العمل ✅';
  const brEl = document.getElementById('stfBranch');
  if (brEl && state.editionConfig?.editionType === 'branch' && state.editionConfig?.branch) {
    brEl.value = normalizeBranchName(state.editionConfig.branch);
  }
  renderStaffSpecialtiesCheckboxes([]);
  const err = document.getElementById('stfError');
  if (err) err.textContent = '';
  const titleEl = document.getElementById('staffFormTitle');
  if (titleEl) titleEl.textContent = '👥 إضافة / تحديث بيانات موظف بالمركز';
}

export function applyStaffRoleShortcut(roleText) {
  const roleEl = document.getElementById('stfRole');
  const mgrEl = document.getElementById('stfIsManager');
  if (roleEl) roleEl.value = roleText;
  if (mgrEl) mgrEl.checked = String(roleText || '').includes('مدير فرع');
  showToast(`👤 تم اختيار المسمى الوظيفي: ${roleText}`);
}

export function applyOfficialShiftToStaffForm() {
  const branch = getRestrictedBranch() || normalizeBranchName(document.getElementById('stfBranch')?.value || 'الابعاديه');
  const wh = getEffectiveWorkHours(branch);
  const shiftEl = document.getElementById('stfShift');
  if (!shiftEl) return;
  const daysRange = `${wh.days?.[0] || 'السبت'} - ${wh.days?.[wh.days.length - 1] || 'الأربعاء'}`;
  shiftEl.value = `${daysRange} · ${wh.shiftLabel || `${wh.startTime}-${wh.endTime}`}`;
  showToast(`🕒 تم نسخ مواعيد عمل فرع ${branch} في الشفت`);
}

export function saveStaff() {
  const name = (document.getElementById('stfName')?.value || '').trim();
  const role = (document.getElementById('stfRole')?.value || '').trim();
  const center = (document.getElementById('stfCenter')?.value || '').trim();
  const isBranchManager = Boolean(document.getElementById('stfIsManager')?.checked);
  const restricted = getRestrictedBranch();
  const branch = restricted || normalizeBranchName(document.getElementById('stfBranch')?.value || 'الابعاديه');
  const phone = normalizePhoneInput(document.getElementById('stfPhone')?.value || '');
  const national = normalizeNationalIdInput(document.getElementById('stfNational')?.value || '');
  const shift = (document.getElementById('stfShift')?.value || '').trim();
  const status = document.getElementById('stfStatus')?.value || 'على رأس العمل ✅';
  const notes = (document.getElementById('stfNotes')?.value || '').trim();
  const specialties = [...document.querySelectorAll('#stfSpecialtiesBox input:checked')].map((x) => x.value);
  const err = document.getElementById('stfError');
  if (err) err.textContent = '';

  if (!name || !role) {
    if (err) err.textContent = '❌ لازم اسم الموظف والمسمى الوظيفي / التخصص';
    return;
  }
  if (document.getElementById('autoValidate')?.checked) {
    if (national && !/^[0-9]{14}$/.test(national)) {
      if (err) err.textContent = '❌ الرقم القومي للموظف يجب أن يكون 14 رقم صحيح';
      return;
    }
    if (phone && !/^01[0-9]{9}$/.test(phone)) {
      if (err) err.textContent = '❌ رقم هاتف الموظف لازم 11 رقم ويبدأ بـ 01';
      return;
    }
  }

  const isEdit = Boolean(state.editingStaffId);
  const id = state.editingStaffId || `STF-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const todayIso = getTodayISO();
  const oldStaff = isEdit ? state.staff.find((s) => s.id === id) : null;
  const rec = {
    id,
    seq: oldStaff?.seq || null,
    name,
    role,
    branch,
    center,
    isBranchManager,
    decisionRef: oldStaff?.decisionRef || '',
    specialties,
    phone,
    national,
    shift,
    status,
    notes,
    updatedAt: new Date().toLocaleDateString('ar-EG'),
    isoDate: oldStaff?.isoDate || todayIso,
    updatedAtISO: todayIso,
    updatedAtMs: Date.now(),
  };

  const idx = state.staff.findIndex((s) => s.id === id);
  if (idx >= 0) state.staff[idx] = rec;
  else state.staff.unshift(rec);

  recordStaffHistory(idx >= 0 ? 'تعديل بيانات موظف' : 'إضافة موظف جديد', rec);

  clearStaffForm();
  saveAll(true, ['staff', 'staffArchive'], { force: true });
  if (typeof window.updateSelects === 'function') window.updateSelects();
  refreshAllViews();
  notifySaved(`بيانات الموظف (${name})`);
}

export function editStaff(id) {
  const st = state.staff.find((s) => s.id === id);
  if (!st) return;
  state.editingStaffId = st.id;
  const setVal = (elId, val) => {
    const el = document.getElementById(elId);
    if (el) el.value = val;
  };
  setVal('stfName', st.name || '');
  setVal('stfRole', st.role || '');
  setVal('stfBranch', normalizeBranchName(st.branch || 'الابعاديه'));
  setVal('stfCenter', st.center || '');
  const mgrEl = document.getElementById('stfIsManager');
  if (mgrEl) mgrEl.checked = Boolean(st.isBranchManager);
  setVal('stfPhone', st.phone || '');
  setVal('stfNational', st.national || '');
  setVal('stfShift', st.shift || '');
  setVal('stfStatus', st.status || 'على رأس العمل ✅');
  setVal('stfNotes', st.notes || '');
  renderStaffSpecialtiesCheckboxes(Array.isArray(st.specialties) ? st.specialties : []);
  const titleEl = document.getElementById('staffFormTitle');
  if (titleEl) titleEl.textContent = `✏️ تعديل بيانات الموظف: ${st.name}`;
  if (typeof window.showMainTab === 'function') window.showMainTab('sec-staff');
  if (typeof window.showSectionSubTab === 'function') window.showSectionSubTab('sec-staff', 'sstf-form');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  showToast(`✏️ عدّل بيانات (${st.name}) واضغط حفظ`);
}

export function deleteStaff(id) {
  const st = state.staff.find((s) => s.id === id);
  if (!st || !confirm(`حذف بيانات الموظف (${st.name})؟`)) return;
  recordStaffHistory('حذف موظف', st);
  trackDeletionTombstone('staff', id);
  state.staff = state.staff.filter((s) => s.id !== id);
  saveAll(true, ['staff', 'tombstones', 'staffArchive'], { force: true });
  if (typeof window.updateSelects === 'function') window.updateSelects();
  refreshAllViews();
  showToast('🗑️ تم حذف الموظف وتسجيل الحركة في السجل');
}

export function restoreOfficialStaffRoster() {
  const official = buildOfficialStaffRecords();
  let added = 0;
  official.forEach((rec) => {
    const exists = state.staff.some(
      (s) => s.id === rec.id || (s.name === rec.name && normalizeBranchName(s.branch) === rec.branch)
    );
    if (!exists) {
      state.staff.push(rec);
      added++;
    }
  });
  localStorage.setItem('casefile_official_staff_seeded', '1');
  saveAll(true, ['staff'], { force: true });
  if (typeof window.updateSelects === 'function') window.updateSelects();
  refreshAllViews();
  notifySaved(`استعادة فريق العمل الرسمي (${added} موظف مضاف — الإجمالي ${state.staff.length})`);
}

export function viewStaffModal(id) {
  const st = state.staff.find((s) => s.id === id);
  if (!st) return;
  const assignedCases = getSpecialistAssignedCases(st);
  const assignedSch = dedupDatedSchedules(
    (state.schedules || []).filter(
      (s) =>
        (!s.ruleId || isValidActiveParentRule(s.ruleId)) &&
        (s.scope !== 'case' || !s.caseCode || isValidExistingCase(s.caseCode)) &&
        (s.staffId === st.id || (!isPlaceholderStaffName(s.staffName) && s.staffName === st.name))
    )
  );
  const myRules = dedupCaseRules(state.caseSchedules || []).filter(
    (r) =>
      isRuleActive(r) &&
      isValidExistingCase(r.caseCode) &&
      ((r.staffId && r.staffId === st.id) || (!isPlaceholderStaffName(r.staffName) && r.staffName === st.name))
  );
  state.currentModalCase = null;
  const html = `
    <div class="fs-modal-tabs-stack" data-active-pv-tab="basic">
      <div class="preview-section-card accent-teal" style="padding:10px 12px">
        <div class="preview-section-head" style="border-bottom:0;margin-bottom:4px;padding-bottom:0">
          <div>
            <h4 style="margin-bottom:4px">👤 ${esc(st.name)} ${st.seq ? `<span class="badge badge-gray">#${esc(st.seq)}</span>` : ''}</h4>
            <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
              <span class="badge badge-blue">${esc(st.role)}</span>
              ${st.isBranchManager ? '<span class="badge badge-yellow">⭐ مدير فرع</span>' : ''}
              <span class="badge badge-green">${esc(st.status || 'على رأس العمل ✅')}</span>
              <button type="button" class="link-chip" onclick="openBranchModal('${esc(st.branch)}')">🏢 ${esc(st.branch)}</button>
            </div>
          </div>
        </div>
        <div class="tabs-inner pv-tabs-bar" style="margin:10px 0 0">
          <button type="button" class="pv-tab-btn active" data-pv-tab="basic" onclick="switchFullscreenModalTab(this,'basic')">👤 البيانات الأساسية</button>
          <button type="button" class="pv-tab-btn" data-pv-tab="cases" onclick="switchFullscreenModalTab(this,'cases')">📁 الحالات الموزعة (${assignedCases.length})</button>
          <button type="button" class="pv-tab-btn" data-pv-tab="schedules" onclick="switchFullscreenModalTab(this,'schedules')">🗓️ الخطط والمواعيد (${myRules.length + assignedSch.length})</button>
        </div>
      </div>

      <div class="pv-tab-panel" data-pv-panel="basic" style="display:block">
        <div class="preview-section-card accent-teal">
          <div class="preview-section-head"><h4>👤 البطاقة الوظيفية</h4></div>
          <div class="preview-kv-grid">
            <div class="preview-kv-item"><b>المسمى الوظيفي</b>${esc(st.role)}</div>
            <div class="preview-kv-item"><b>التخصصات المعتمدة</b>${esc((st.specialties || []).join(' · ') || '—')}</div>
            <div class="preview-kv-item"><b>مركز الشباب / مقر العمل</b>${esc(st.center || '—')}</div>
            <div class="preview-kv-item"><b>الهاتف</b>${st.phone ? `<a class="inline-tel" href="tel:${esc(st.phone)}">${esc(st.phone)}</a>` : 'غير مسجل بعد'}</div>
            <div class="preview-kv-item"><b>الرقم القومي</b>${esc(st.national || '—')}</div>
            <div class="preview-kv-item"><b>مواعيد العمل / الشفت</b>${esc(st.shift || '—')}</div>
            <div class="preview-kv-item"><b>ملاحظات</b>${esc(st.notes || '—')}</div>
          </div>
        </div>
      </div>

      <div class="pv-tab-panel" data-pv-panel="cases" style="display:none">
        <div class="preview-section-card accent-purple">
          <div class="preview-section-head"><h4>📁 الحالات الموزعة على الأخصائي (${assignedCases.length})</h4></div>
          ${
            assignedCases.length
              ? assignedCases
                  .map(
                    (c) =>
                      `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewCase('${esc(c.code)}')">${esc(c.code)} — ${esc(c.name)}</button> <span class="badge badge-green">${esc(c.status)}</span><div class="meta">🏢 ${esc(c.branch)} · 🩺 ${esc(c.diag || '—')}</div></div>`
                  )
                  .join('')
              : '<p class="muted-text">لا توجد حالات موزعة عليه بعد</p>'
          }
        </div>
      </div>

      <div class="pv-tab-panel" data-pv-panel="schedules" style="display:none">
        <div class="preview-section-card accent-blue">
          <div class="preview-section-head"><h4>🔄 الخطط الأسبوعية المعتمدة (${myRules.length})</h4></div>
          ${
            myRules.length
              ? myRules
                  .map(
                    (r) =>
                      `<div class="schedule-rule-card"><button type="button" class="link-name-btn" onclick="viewCase('${esc(r.caseCode)}')">${esc(r.caseName)} (${esc(r.specialty)})</button><div class="meta">📅 ${r.mode === 'single' ? esc(r.singleDate) : esc((r.daysOfWeek || []).join('، '))} · 🕒 ${esc(r.startTime)}–${esc(r.endTime)}</div></div>`
                  )
                  .join('')
              : '<p class="muted-text">لا توجد خطط أسبوعية بعد</p>'
          }
        </div>
        <div class="preview-section-card">
          <div class="preview-section-head"><h4>📅 الجلسات والمواعيد المرتبطة (${assignedSch.length})</h4></div>
          ${
            assignedSch.length
              ? assignedSch
                  .map(
                    (s) =>
                      `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewScheduleModal('${esc(s.id)}')">📅 ${esc(s.date)} ${esc(s.time || '')}</button> <span class="badge badge-teal">${esc(s.status)}</span><div class="meta">${esc(s.caseName || s.title)}</div></div>`
                  )
                  .join('')
              : '<p class="muted-text">لا توجد مواعيد مرتبطة مسجلة</p>'
          }
        </div>
      </div>
    </div>
  `;

  configureModalActions({
    title: `👥 موظف: ${st.name}`,
    html,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><h3>👥 بطاقة موظف</h3><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: Boolean(st.phone),
    waPhone: st.phone || '',
    waText: `مرحباً أ/ ${st.name} (${st.role} - فرع ${st.branch})\n${COPYRIGHT_TEXT}`,
    callPhone: st.phone || '',
    onEdit: () => editStaff(st.id),
  });
}

export function renderStaff() {
  registerPaginationRender('staff', renderStaff);
  const countEl = document.getElementById('staffCount');
  const listEl = document.getElementById('staffList');
  if (!listEl) return;

  const q = (document.getElementById('searchStaff')?.value || '').trim().toLowerCase();
  const fb = document.getElementById('filterStaffBranch')?.value || '';

  const visible = dedupByKey(filterByBranchAccess(state.staff), (st) => st.id);
  const list = visible.filter((st) => {
    if (fb && normalizeBranchName(st.branch) !== normalizeBranchName(fb)) return false;
    if (
      q &&
      !(
        (st.name || '').toLowerCase().includes(q) ||
        (st.role || '').toLowerCase().includes(q) ||
        (st.center || '').toLowerCase().includes(q) ||
        (st.specialties || []).some((sp) => sp.toLowerCase().includes(q)) ||
        (st.national || '').includes(q) ||
        (st.phone || '').includes(q)
      )
    ) {
      return false;
    }
    return true;
  });

  if (countEl) countEl.textContent = String(list.length);

  const slice = getPaginatedSlice('staff', list, `${q}|${fb}|${list.length}`);

  const cardsHtml =
    slice.visibleItems
      .map((st) => {
        const schCount = dedupDatedSchedules(
          (state.schedules || []).filter(
            (s) =>
              (!s.ruleId || isValidActiveParentRule(s.ruleId)) &&
              (s.staffId === st.id || (!isPlaceholderStaffName(s.staffName) && s.staffName === st.name))
          )
        ).length;
        const casesCount = getSpecialistAssignedCases(st).length;
        return `<div class="case-card">
          ${st.seq ? `<span class="badge badge-gray">#${esc(st.seq)}</span> ` : ''}
          <button type="button" class="link-name-btn" onclick="viewStaffModal('${esc(st.id)}')">${esc(st.name)}</button>
          <span class="badge badge-blue">${esc(st.role)}</span>
          ${st.isBranchManager ? '<span class="badge badge-yellow">⭐ مدير فرع</span>' : ''}
          <span class="badge badge-green">${esc(st.status || '')}</span>
          <div class="meta">🏢 الفرع: <button type="button" class="link-chip" onclick="openBranchModal('${esc(st.branch)}')">${esc(st.branch)}</button>${st.center ? ` (${esc(st.center)})` : ''} · 🪪 ${ltrSpanHtml(st.national || '—')} · 📞 ${st.phone ? `<a class="inline-tel" href="tel:${esc(st.phone)}">${esc(st.phone)}</a>` : 'غير مسجل'} · 🕒 ${esc(st.shift || '—')}</div>
          <div class="meta">📁 حالات موزعة: <button type="button" class="link-chip" onclick="openSpecialistCasesModal('${esc(st.id)}')">${casesCount} حالة</button> · 📅 مواعيد: ${schCount}${(st.specialties || []).length ? ` · 🎯 ${esc(st.specialties.join(' / '))}` : ''}</div>
          ${st.notes ? `<div class="meta">📝 ${esc(st.notes)}</div>` : ''}
          <div class="row-btns">
            <button type="button" class="small blue" onclick="viewStaffModal('${esc(st.id)}')">👁️ تفاصيل</button>
            <button type="button" class="small purple" onclick="openSpecialistWorkspace('${esc(st.id)}')">📋 حالاته وجلساته</button>
            <button type="button" class="small" onclick="editStaff('${esc(st.id)}')">✏️ تعديل</button>
            ${st.phone ? `<button type="button" class="small green" onclick="openDirectWhatsApp('${esc(st.phone)}', 'مرحباً أ/ ${esc(st.name)}')">💬 واتساب</button>` : ''}
            ${st.phone ? `<button type="button" class="small" onclick="window.location.href='tel:${esc(st.phone)}'">📞 اتصال</button>` : ''}
            <button type="button" class="small red" onclick="deleteStaff('${esc(st.id)}')">🗑️ حذف</button>
          </div>
        </div>`;
      })
      .join('') || '<p class="muted-text">لا يوجد موظفون مسجلون حالياً</p>';

  listEl.innerHTML = cardsHtml + renderPaginationControlsHtml(slice);
  observePaginationSentinels();

  renderSpecialistWorkspace();
}

export function exportStaffExcel() {
  try {
    const list = filterByBranchAccess(state.staff);
    if (!list.length) {
      showToast('ℹ️ لا يوجد موظفون للتصدير');
      return;
    }
    const rows = [
      [`${APP_NAME} - قائمة موظفي مركز قادرون باختلاف - البحيرة`],
      [COPYRIGHT_TEXT],
      [],
      ['م', 'الاسم', 'المسمى الوظيفي', 'مدير فرع؟', 'الفرع', 'مركز الشباب / مقر العمل', 'التخصصات', 'الهاتف', 'الرقم القومي', 'مواعيد العمل', 'الحالة', 'ملاحظات'],
      ...list.map((st, idx) => [
        st.seq || idx + 1,
        st.name,
        st.role,
        st.isBranchManager ? 'نعم' : 'لا',
        st.branch,
        st.center || '—',
        (st.specialties || []).join(' - ') || '—',
        st.phone || '—',
        st.national || '—',
        st.shift || '—',
        st.status,
        st.notes || '—',
      ]),
    ];
    const { savedName, format } = exportWorkbookXlsx([{ name: 'الموظفون', rows }], 'موظفو_kadroon_البحيره.xlsx');
    recordExportHistory('تصدير قائمة الموظفين', format, savedName, list.length);
    notifyExported(savedName, format);
  } catch (err) {
    showToast(`❌ تعذر تصدير قائمة الموظفين: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function registerSchedulesAndStaffGlobals() {
  Object.assign(window, {
    toggleScheduleCaseField,
    previewScheduleConflictUI,
    applySuggestedSlot,
    setScheduleDateShortcut,
    setScheduleDurationShortcut,
    setScheduleSpecialtyShortcut,
    setScheduleStatusShortcut,
    applyScheduleTitleFromSpecialty,
    clearScheduleForm,
    editSchedule,
    addSchedule,
    renderSchedules,
    updateScheduleStatus,
    deleteSchedule,
    confirmSafeDeleteSchedule,
    viewScheduleModal,
    applyScheduleModalStatus,
    exportSchedulesExcel,
    renderTodaySessions,
    applyTodaySessionAction,
    applyTodayCaseAction,
    getSpecialistAssignedCases,
    renderSpecialistWorkspace,
    openSpecialistWorkspace,
    openSpecialistCasesModal,
    renderStaffSpecialtiesCheckboxes,
    toggleAllStaffSpecialties,
    applyStaffRoleShortcut,
    applyOfficialShiftToStaffForm,
    clearStaffForm,
    saveStaff,
    editStaff,
    deleteStaff,
    restoreOfficialStaffRoster,
    viewStaffModal,
    renderStaff,
    exportStaffExcel,
  });
}
