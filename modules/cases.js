import {
  WORK_DAYS_LIST,
  CASE_PATHWAY_STAGES,
  COPYRIGHT_TEXT,
  ORG_TITLE,
  getTodayISO,
  normalizeBranchName,
} from '../config/branches-and-cloud.js';
import { ltrSpanHtml, normalizeNationalIdInput, normalizePhoneInput, safeCopyText } from '../core/arabic-utils.js';
import { genCode, updateCodeField } from '../core/national-id.js';
import {
  getPaginatedSlice,
  observePaginationSentinels,
  registerPaginationRender,
  renderPaginationControlsHtml,
} from '../core/pagination.js';
import {
  closeModal,
  configureModalActions,
  dedupByKey,
  esc,
  filterByBranchAccess,
  getRestrictedBranch,
  getSpecialtiesList,
  notifySaved,
  openDirectWhatsApp,
  openNestedFullscreenModal,
  printHtmlContent,
  recordCaseHistory,
  refreshAllViews,
  saveAll,
  showToast,
  state,
  trackDeletionTombstone,
} from '../core/state-and-storage.js';
import {
  armOrConfirmDelete,
  dedupCaseRules,
  dedupDatedSchedules,
  isRuleActive,
  isValidActiveParentRule,
  saveNestedCaseAppointmentRule,
  updateCaseScheduleRuleInline,
} from '../core/smart-case-scheduler.js';

export function showCaseTab(tab) {
  ['ct-data', 'ct-diag', 'ct-follow', 'ct-custom'].forEach((t) => {
    const e = document.getElementById(t);
    if (e) e.style.display = t === tab ? 'block' : 'none';
  });
  ['btn-ct-data', 'btn-ct-diag', 'btn-ct-follow', 'btn-ct-custom'].forEach((b) => {
    const btn = document.getElementById(b);
    if (btn) btn.classList.remove('active');
  });
  const activeBtn = document.getElementById(`btn-${tab}`);
  if (activeBtn) activeBtn.classList.add('active');
}

export function updateStatusNote() {
  const s = document.getElementById('fStatus')?.value || 'نشطة';
  const map = {
    'نشطة': 'نشطة: بيحضر بانتظام وبيكمل برنامجه',
    'انتظار': 'انتظار: مسجل لكن لسه مبدأش أو مستني مكان',
    'منقطع': 'منقطع: توقف عن الحضور - يحتاج متابعة تليفونية',
    'انهى برامجه': 'أنهى برامجه: خلص البرنامج بنجاح - متابعة دورية فقط',
  };
  const noteEl = document.getElementById('statusNote');
  if (noteEl) noteEl.textContent = map[s] || '';
}

export function getServicesChecked() {
  const a = [];
  document.querySelectorAll('#servicesBox input:checked').forEach((c) => a.push(c.value));
  return [...new Set(a)].join(' - ');
}

export function setServicesChecked(str) {
  const set = new Set(
    String(str || '')
      .split(' - ')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  document.querySelectorAll('#servicesBox input').forEach((c) => {
    c.checked = set.has(c.value);
  });
}

// ===== مسار الحالة وتوزيعها على التخصصات الخمسة وأخصائييها =====
export function renderSpecialtyBoxesAndAssignments(selectedAssignments = []) {
  const box = document.getElementById('servicesBox');
  const assignBox = document.getElementById('caseAssignmentsBox');
  const specialties = getSpecialtiesList();

  if (box) {
    const prevChecked = new Set(
      [...box.querySelectorAll('input:checked')].map((el) => el.value)
    );
    selectedAssignments.forEach((a) => {
      if (a?.specialty) prevChecked.add(a.specialty);
    });
    const extraServices = ['علاج طبيعي', 'تأهيل مهني', 'علاج وظيفي', 'كشف باطنة', 'كشف أنف وأذن', 'نشاط ثقافي', 'نشاط مكتبة'];
    const allServiceOptions = [...new Set([...specialties, ...extraServices])];
    box.innerHTML = allServiceOptions
      .map(
        (sp) =>
          `<label><input type="checkbox" value="${esc(sp)}" ${prevChecked.has(sp) ? 'checked' : ''} onchange="syncServiceToAssignmentRow('${esc(sp)}', this.checked)" /> ${esc(sp)}</label>`
      )
      .join('');
  }

  if (assignBox) {
    const restricted = getRestrictedBranch();
    const caseBranch = restricted || normalizeBranchName(document.getElementById('fBranch')?.value || 'الابعاديه');
    const allStaff = filterByBranchAccess(state.staff);
    const branchStaff = allStaff.filter((st) => normalizeBranchName(st.branch) === caseBranch);
    const otherStaff = allStaff.filter((st) => normalizeBranchName(st.branch) !== caseBranch);
    const orderedStaff = [...branchStaff, ...otherStaff];

    const staffOptionsHtml = (selectedId, selectedName) => {
      let opts = '<option value="">— اختر الأخصائي (اختياري) —</option>';
      if (branchStaff.length) {
        opts += `<optgroup label="طاقم فرع ${esc(caseBranch)}">`;
        branchStaff.forEach((st) => {
          const sel = (selectedId && st.id === selectedId) || (selectedName && st.name === selectedName) ? 'selected' : '';
          opts += `<option value="${esc(st.id)}" ${sel}>${esc(st.name)} (${esc(st.role)})</option>`;
        });
        opts += '</optgroup>';
      }
      if (otherStaff.length) {
        opts += '<optgroup label="فروع أخرى / الإدارة المركزية">';
        otherStaff.forEach((st) => {
          const sel = (selectedId && st.id === selectedId) || (selectedName && st.name === selectedName) ? 'selected' : '';
          opts += `<option value="${esc(st.id)}" ${sel}>${esc(st.name)} - ${esc(st.branch)} (${esc(st.role)})</option>`;
        });
        opts += '</optgroup>';
      }
      return opts;
    };

    const assignMap = new Map();
    selectedAssignments.forEach((a) => {
      if (a?.specialty) assignMap.set(a.specialty, a);
    });

    assignBox.innerHTML = specialties
      .map((sp, idx) => {
        const hit = assignMap.get(sp);
        const checked = Boolean(hit);
        return `<div class="assignment-row" data-specialty="${esc(sp)}">
          <label class="inline-check" style="margin:0">
            <input type="checkbox" class="assign-sp-check" data-sp-index="${idx}" value="${esc(sp)}" ${checked ? 'checked' : ''} onchange="syncAssignmentRowToServices()" />
            <span><b>${esc(sp)}</b></span>
          </label>
          <select class="assign-sp-staff" data-sp="${esc(sp)}" aria-label="الأخصائي المسؤول عن ${esc(sp)}" onchange="renderInlineCaseServiceCards()">
            ${staffOptionsHtml(hit?.staffId || '', hit?.staffName || '')}
          </select>
        </div>`;
      })
      .join('');
    void orderedStaff;
  }
  renderInlineCaseServiceCards();
}

export function renderInlineCaseServiceCards() {
  const box = document.getElementById('caseInlineServicesScheduleBox');
  if (!box) return;

  const checkedServices = [...document.querySelectorAll('#servicesBox input:checked')].map((el) => el.value);
  const assigns = getCaseAssignmentsFromUI();
  const assignMap = new Map(assigns.map((a) => [a.specialty, a]));
  const allSelected = [...new Set([...checkedServices, ...assigns.map((a) => a.specialty)])];

  if (!allSelected.length) {
    box.innerHTML = `<div class="info-box" style="margin:0">
      ℹ️ اختر الخدمة أو التخصص أعلاه ليظهر لك مسارها المنظم مباشرة: <b>1. التخصص/الخدمة ← 2. الأخصائي ← 3. الموعد ← 4. الحفظ وجدولة خدمات أخرى</b>.
    </div>`;
    return;
  }

  const editingCode = state.editingCaseCode || '';
  const existingRules = editingCode
    ? dedupCaseRules((state.caseSchedules || []).filter((r) => r.caseCode === editingCode && isRuleActive(r)))
    : [];

  box.innerHTML = `
    <div class="section-head-row" style="margin-bottom:8px">
      <strong>🗓️ مسار الخدمات المحددة وجاهزيتها للجدولة (${allSelected.length})</strong>
      <button type="button" class="small teal" onclick="saveCase('appointments')">🗓️ حفظ الحالة والانتقال لمواعيد الحالة</button>
    </div>
    <div class="services-cards-grid">
      ${allSelected
        .map((sp) => {
          const assign = assignMap.get(sp);
          const stObj = assign?.staffId ? state.staff.find((s) => s.id === assign.staffId) : null;
          const spRules = existingRules.filter((r) => r.specialty === sp);

          let staffStatusHtml = '<span class="staff-avail-badge neutral">لم يُعيّن أخصائي بعد</span>';
          if (stObj) {
            const activeLoad = dedupCaseRules(
              (state.caseSchedules || []).filter(
                (r) =>
                  isRuleActive(r) &&
                  ((r.staffId && r.staffId === stObj.id) || (r.staffName && r.staffName === stObj.name))
              )
            ).length;
            staffStatusHtml = `${esc(stObj.name)} <span class="staff-avail-badge ok">${activeLoad ? `📅 ${activeLoad} خطط نشطة — متاح لتحديد وقت خالٍ` : '🟢 متاح بالكامل'}</span>`;
          }

          const apptHtml = spRules.length
            ? spRules
                .map(
                  (r) =>
                    `<div class="service-appt-line"><span class="badge badge-teal">${r.mode === 'recurring' ? 'دائم 🔄' : r.mode === 'eval_followup' ? esc(r.evalKind || 'تقييم') : 'مخصص 📌'}</span> <span>${r.singleDate ? esc(r.singleDate) : esc((r.daysOfWeek || []).join('، '))}</span> <b dir="ltr">${esc(r.startTime)}–${esc(r.endTime)}</b></div>`
                )
                .join('')
            : '<span class="muted-text">جاهز لتحديد الموعد (دائم / مخصص / تقييم أو متابعة)</span>';

          return `<div class="service-flow-card">
            <div class="service-flow-row"><b>1. التخصص / الخدمة:</b> <span class="badge badge-purple">${esc(sp)}</span></div>
            <div class="service-flow-row"><b>2. الأخصائي:</b> ${staffStatusHtml}</div>
            <div class="service-flow-row"><b>3. الموعد:</b> ${apptHtml}</div>
            <div class="row-btns" style="margin-top:6px">
              <button type="button" class="small teal" onclick="saveCaseAndScheduleService('${esc(sp)}','${esc(stObj?.id || '')}')">💾 حفظ وتحديد موعد الخدمة</button>
            </div>
          </div>`;
        })
        .join('')}
    </div>
  `;
}

export function syncServiceToAssignmentRow(specialty, isChecked) {
  const row = [...document.querySelectorAll('#caseAssignmentsBox .assignment-row')].find(
    (r) => r.getAttribute('data-specialty') === specialty
  );
  if (row) {
    const chk = row.querySelector('.assign-sp-check');
    if (chk) chk.checked = Boolean(isChecked);
  }
  renderInlineCaseServiceCards();
}

export function syncAssignmentRowToServices() {
  const checkedSps = new Set(
    [...document.querySelectorAll('#caseAssignmentsBox .assign-sp-check:checked')].map((el) => el.value)
  );
  document.querySelectorAll('#servicesBox input').forEach((chk) => {
    if (checkedSps.has(chk.value)) chk.checked = true;
    else if (getSpecialtiesList().includes(chk.value)) chk.checked = false;
  });
  renderInlineCaseServiceCards();
}

export function getCaseAssignmentsFromUI() {
  const assignments = [];
  document.querySelectorAll('#caseAssignmentsBox .assignment-row').forEach((row) => {
    const chk = row.querySelector('.assign-sp-check');
    const sel = row.querySelector('.assign-sp-staff');
    const specialty = row.getAttribute('data-specialty') || chk?.value || '';
    const staffId = sel?.value || '';
    if (chk?.checked || staffId) {
      const st = staffId ? state.staff.find((x) => x.id === staffId) : null;
      assignments.push({
        specialty,
        staffId: st?.id || '',
        staffName: st?.name || '',
      });
    }
  });
  return dedupByKey(assignments, (a) => a.specialty);
}

export function addCustomSpecialty() {
  const inp = document.getElementById('newSpecialtyInput');
  const val = (inp?.value || '').trim();
  if (!val) {
    showToast('⚠️ اكتب اسم التخصص الإضافي أولاً');
    return;
  }
  const existing = getSpecialtiesList();
  if (existing.includes(val)) {
    showToast('ℹ️ هذا التخصص موجود بالفعل');
    return;
  }
  state.customSpecialties.push(val);
  if (inp) inp.value = '';
  const currentAssigns = getCaseAssignmentsFromUI();
  saveAll();
  renderSpecialtyBoxesAndAssignments(currentAssigns);
  notifySaved(`إضافة تخصص جديد (${val})`);
}

export function toggleCaseSpecialtyChip(specialtyName) {
  const row = [...document.querySelectorAll('#caseAssignmentsBox .assignment-row')].find(
    (r) => r.getAttribute('data-specialty') === specialtyName
  );
  if (row) {
    const chk = row.querySelector('.assign-sp-check');
    if (chk) {
      chk.checked = !chk.checked;
      syncAssignmentRowToServices();
      showToast(`${chk.checked ? '☑️ تم تحديد' : '☐ تم إلغاء'}: ${specialtyName}`);
      return;
    }
  }
  const boxChk = [...document.querySelectorAll('#servicesBox input')].find((el) => el.value === specialtyName);
  if (boxChk) {
    boxChk.checked = !boxChk.checked;
    syncServiceToAssignmentRow(specialtyName, boxChk.checked);
    showToast(`${boxChk.checked ? '☑️ تم تحديد' : '☐ تم إلغاء'}: ${specialtyName}`);
  }
}

export function selectAllOfficialSpecialties(checked = true) {
  document.querySelectorAll('#caseAssignmentsBox .assign-sp-check').forEach((chk) => {
    chk.checked = Boolean(checked);
  });
  syncAssignmentRowToServices();
  showToast(checked ? '☑️ تم تحديد التخصصات الرسمية الخمسة' : '☐ تم إلغاء تحديد التخصصات');
}

export function openSpecialtyModal(specialtyName) {
  const sp = String(specialtyName || '').trim();
  if (!sp) return;
  const visibleCases = dedupByKey(filterByBranchAccess(state.cases), (c) => c.code).filter(
    (c) => (Array.isArray(c.assignments) && c.assignments.some((a) => a.specialty === sp)) || (c.services || '').includes(sp)
  );
  const visibleSchedules = dedupDatedSchedules(filterByBranchAccess(state.schedules)).filter(
    (s) => (!s.ruleId || isValidActiveParentRule(s.ruleId)) && (s.specialty === sp || (s.type || '').includes(sp))
  );
  state.currentModalCase = null;
  const html = `
    <div class="fs-modal-tabs-stack" data-active-pv-tab="cases">
      <div class="preview-section-card accent-purple" style="padding:10px 12px">
        <div class="preview-kv-grid">
          <div class="preview-kv-item"><b>التخصص / الخدمة</b>${esc(sp)}</div>
          <div class="preview-kv-item"><b>الحالات الموزعة</b>${visibleCases.length} حالة</div>
          <div class="preview-kv-item"><b>الجلسات المسجلة</b>${visibleSchedules.length} جلسة</div>
        </div>
        <div class="tabs-inner pv-tabs-bar" style="margin:10px 0 0">
          <button type="button" class="pv-tab-btn active" data-pv-tab="cases" onclick="switchFullscreenModalTab(this,'cases')">📁 الحالات (${visibleCases.length})</button>
          <button type="button" class="pv-tab-btn" data-pv-tab="schedules" onclick="switchFullscreenModalTab(this,'schedules')">🗓️ الجلسات والمواعيد (${visibleSchedules.length})</button>
        </div>
      </div>

      <div class="pv-tab-panel" data-pv-panel="cases" style="display:block">
        <div class="preview-section-card accent-teal">
          <div class="preview-section-head"><h4>📁 الحالات المستفيدة من تخصص (${esc(sp)})</h4></div>
          ${
            visibleCases.length
              ? visibleCases
                  .map(
                    (c) =>
                      `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewCase('${esc(c.code)}')">${esc(c.code)} — ${esc(c.name)}</button> <span class="badge badge-green">${esc(c.status)}</span><div class="meta">🏢 ${esc(c.branch)} · 🩺 ${esc(c.diag || '—')}</div></div>`
                  )
                  .join('')
              : '<p class="muted-text">لا توجد حالات مسجلة في هذا التخصص.</p>'
          }
        </div>
      </div>

      <div class="pv-tab-panel" data-pv-panel="schedules" style="display:none">
        <div class="preview-section-card accent-blue">
          <div class="preview-section-head"><h4>🗓️ الجلسات والمواعيد (${visibleSchedules.length})</h4></div>
          ${
            visibleSchedules.length
              ? visibleSchedules
                  .map(
                    (s) =>
                      `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewScheduleModal('${esc(s.id)}')">📅 ${esc(s.date)} ${esc(s.time || '')}</button> <span class="badge badge-teal">${esc(s.status)}</span><div class="meta">📁 ${esc(s.caseName || s.title || 'عام')} · 👤 ${esc(s.staffName || 'غير محدد')}</div></div>`
                  )
                  .join('')
              : '<p class="muted-text">لا توجد جلسات مسجلة لهذا التخصص.</p>'
          }
        </div>
      </div>
    </div>
  `;
  configureModalActions({
    title: `🎯 تفاصيل التخصص: ${sp}`,
    html,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><h3>🎯 تخصص: ${esc(sp)}</h3><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: false,
  });
}

export function addCustomField() {
  const nEl = document.getElementById('customFieldName');
  const vEl = document.getElementById('customFieldValue');
  const n = (nEl?.value || '').trim();
  const v = (vEl?.value || '').trim();
  if (!n) {
    showToast('⚠️ اكتب اسم الحقل المخصص أولاً');
    return;
  }
  state.currentCustom.push({ name: n, value: v });
  if (nEl) nEl.value = '';
  if (vEl) vEl.value = '';
  renderCustomFields();
}

export function addPresetCustom(n, v) {
  state.currentCustom.push({ name: n, value: v });
  renderCustomFields();
}

export function delCustom(i) {
  state.currentCustom.splice(i, 1);
  renderCustomFields();
}

export function renderCustomFields() {
  const el = document.getElementById('customFieldsList');
  if (!el) return;
  el.innerHTML =
    state.currentCustom
      .map(
        (f, i) =>
          `<div class="case-card"><b>${esc(f.name)}:</b> ${esc(f.value)} <button type="button" class="small red" onclick="delCustom(${i})">حذف</button></div>`
      )
      .join('') || '<p class="muted-text">لسه مفيش حقول مخصصة</p>';
}

export function clearCaseForm(resetEdit = false) {
  if (resetEdit) state.editingCaseCode = null;
  [
    'fNational',
    'fName',
    'fBirth',
    'fAge',
    'fGuardian',
    'fPhone',
    'fPhone2',
    'fAddress',
    'fReason',
    'fDoctor',
    'fPlan',
    'fStartDate',
    'fEndDate',
    'fLastFollow',
    'fFollowNotes',
    'fNextFollow',
  ].forEach((id) => {
    const e = document.getElementById(id);
    if (e) e.value = '';
  });

  const gEl = document.getElementById('fGender');
  if (gEl) gEl.value = 'غير محدد';

  const stEl = document.getElementById('fStatus');
  if (stEl) stEl.value = 'نشطة';

  const pwEl = document.getElementById('fPathwayStage');
  if (pwEl) pwEl.value = CASE_PATHWAY_STAGES[0];

  const brEl = document.getElementById('fBranch');
  if (brEl && state.editionConfig?.editionType === 'branch' && state.editionConfig?.branch) {
    brEl.value = normalizeBranchName(state.editionConfig.branch);
  }

  const titleEl = document.getElementById('caseFormTitle');
  if (titleEl) titleEl.textContent = '➕ إضافة حالة جديدة';

  updateStatusNote();
  const parsedEl = document.getElementById('nationalParsed');
  if (parsedEl) {
    parsedEl.textContent = 'اكتب الرقم القومي وهيتحلل هنا تلقائياً: تاريخ الميلاد + النوع + السن + المحافظة';
  }
  const errEl = document.getElementById('formError');
  if (errEl) errEl.textContent = '';

  setServicesChecked('');
  renderSpecialtyBoxesAndAssignments([]);
  state.currentCustom = [];
  state.pendingCaseGifts = [];
  renderCustomFields();
  if (typeof window.renderGiftsList === 'function') window.renderGiftsList();
  updateCodeField();
  if (resetEdit && typeof window.showSectionSubTab === 'function') {
    window.showSectionSubTab('sec-case', 'sc-form');
  }
}

export function setPathwayStageShortcut(stage) {
  const el = document.getElementById('fPathwayStage');
  if (!el) return;
  el.value = stage;
  showToast(`🧭 تم ضبط مسار الحالة: ${stage}`);
}

export function saveCaseAndScheduleService(specialty = '', staffId = '') {
  saveCase('appointments', { specialty, staffId });
}

export function saveCase(mode = 'new', opts = {}) {
  const code = state.editingCaseCode || genCode();
  const nat = normalizeNationalIdInput(document.getElementById('fNational')?.value || '');
  const name = (document.getElementById('fName')?.value || '').trim();
  const birth = document.getElementById('fBirth')?.value || '';
  const gender = document.getElementById('fGender')?.value || 'غير محدد';
  const age = document.getElementById('fAge')?.value || '';
  const guardian = (document.getElementById('fGuardian')?.value || '').trim();
  const phone = normalizePhoneInput(document.getElementById('fPhone')?.value || '');
  const phone2 = normalizePhoneInput(document.getElementById('fPhone2')?.value || '');
  const address = (document.getElementById('fAddress')?.value || '').trim();
  const restricted = getRestrictedBranch();
  const branch = restricted || normalizeBranchName(document.getElementById('fBranch')?.value || 'الابعاديه');
  const status = document.getElementById('fStatus')?.value || 'نشطة';
  const reason = (document.getElementById('fReason')?.value || '').trim();
  const diag = document.getElementById('fDiag')?.value || 'اضطراب طيف التوحد';
  const referral = document.getElementById('fReferral')?.value || 'حضور مباشر دون طبيب محوّل';
  const doctor = (document.getElementById('fDoctor')?.value || '').trim();
  const assignments = getCaseAssignmentsFromUI();
  const rawServices = getServicesChecked();
  const combinedServices = [
    ...new Set([
      ...rawServices.split(' - ').map((x) => x.trim()).filter(Boolean),
      ...assignments.map((a) => a.specialty),
    ]),
  ].join(' - ');
  let pathwayStage = document.getElementById('fPathwayStage')?.value || CASE_PATHWAY_STAGES[0];
  if (assignments.length > 0 && pathwayStage === 'حجز كشف وتقيم') {
    pathwayStage = 'موزع على التخصصات';
  }
  if (status === 'انهى برامجه') {
    pathwayStage = 'أنهى البرنامج';
  }

  const plan = (document.getElementById('fPlan')?.value || '').trim();
  const startDate = document.getElementById('fStartDate')?.value || '';
  const endDate = document.getElementById('fEndDate')?.value || '';
  const lastFollow = document.getElementById('fLastFollow')?.value || '';
  const progress = document.getElementById('fProgress')?.value || 'لم يبدأ بعد';
  const followNotes = (document.getElementById('fFollowNotes')?.value || '').trim();
  const nextFollow = document.getElementById('fNextFollow')?.value || '';
  const companion = document.getElementById('fCompanion')?.value || 'لا';
  const need = document.getElementById('fNeed')?.value || 'لا يوجد';
  const err = document.getElementById('formError');
  if (err) err.textContent = '';

  if (!name || !phone) {
    if (err) err.textContent = '❌ لازم تملى اسم الطفل ورقم الواتساب';
    showCaseTab('ct-data');
    return;
  }

  if (document.getElementById('autoValidate')?.checked) {
    if (nat && !/^[0-9]{14}$/.test(nat)) {
      if (err) err.textContent = '❌ الرقم القومي لازم 14 رقم';
      showCaseTab('ct-data');
      return;
    }
    if (!/^01[0-9]{9}$/.test(phone)) {
      if (err) err.textContent = '❌ رقم الواتساب لازم 11 رقم ويبدأ بـ 01';
      showCaseTab('ct-data');
      return;
    }
  }

  if (document.getElementById('autoDedup')?.checked && nat) {
    const ex = state.cases.find((c) => c.national === nat && c.code !== code);
    if (ex) {
      if (err) err.textContent = `⚠️ الرقم القومي ده موجود قبل كده: ${ex.name} - كود ${ex.code}`;
      showCaseTab('ct-data');
      return;
    }
  }

  const existingIndex = state.cases.findIndex((c) => c.code === code);
  const oldCase = existingIndex >= 0 ? state.cases[existingIndex] : null;
  const todayIso = getTodayISO();
  const oldDate = oldCase
    ? oldCase.date
    : `${new Date().toLocaleDateString('ar-EG')} ${new Date().toLocaleTimeString('ar-EG', {
        hour: '2-digit',
        minute: '2-digit',
      })}`;

  const rec = {
    code,
    national: nat,
    name,
    birth,
    gender,
    age,
    guardian,
    phone,
    phone2,
    address,
    branch,
    status,
    pathwayStage,
    assignments,
    reason,
    diag,
    referral,
    doctor,
    services: combinedServices,
    plan,
    startDate,
    endDate,
    lastFollow,
    progress,
    followNotes,
    nextFollow,
    companion,
    need,
    custom: [...state.currentCustom],
    isDraft: mode === 'draft',
    date: oldDate,
    createdAtISO: oldCase?.createdAtISO || todayIso,
    updatedAt: new Date().toLocaleDateString('ar-EG'),
    updatedAtISO: todayIso,
    updatedAtMs: Date.now(),
  };

  if (existingIndex >= 0) {
    state.cases[existingIndex] = rec;
    state.attendance.forEach((a) => {
      if (a.caseCode === code) {
        a.caseName = name;
        a.casePhone = phone;
      }
    });
    state.gifts.forEach((g) => {
      if (g.caseCode === code) {
        g.caseName = name;
        g.casePhone = phone;
      }
    });
    state.schedules.forEach((s) => {
      if (s.caseCode === code) {
        s.caseName = name;
        s.branch = branch;
      }
    });
    (state.caseSchedules || []).forEach((r) => {
      if (r.caseCode === code) {
        r.caseName = name;
        r.branch = branch;
        r.updatedAtMs = Date.now();
      }
    });
  } else {
    state.cases.unshift(rec);
  }

  if (Array.isArray(state.pendingCaseGifts) && state.pendingCaseGifts.length) {
    state.pendingCaseGifts.forEach((pg) => {
      const gRec = {
        ...pg,
        caseCode: rec.code,
        caseName: rec.name,
        casePhone: rec.phone,
        updatedAtMs: Date.now(),
      };
      const gIdx = state.gifts.findIndex((g) => g.eventId === gRec.eventId && g.caseCode === rec.code);
      if (gIdx >= 0) state.gifts[gIdx] = gRec;
      else state.gifts.unshift(gRec);
    });
    state.pendingCaseGifts = [];
  }

  recordCaseHistory(
    existingIndex >= 0 ? 'تعديل ملف حالة' : mode === 'draft' ? 'حفظ مسودة حالة' : 'إضافة حالة جديدة',
    rec
  );

  state.editingCaseCode = null;
  saveAll(true, ['cases', 'attendance', 'gifts', 'schedules', 'caseSchedules', 'caseArchive'], { force: true });
  refreshAllViews();

  if (mode === 'appointments') {
    notifySaved(`ملف الحالة (${name}) — حدد مواعيد الخدمات الآن`);
    clearCaseForm(false);
    if (typeof window.openCaseAppointmentsTab === 'function') {
      window.openCaseAppointmentsTab(rec.code, '', opts?.specialty || '', opts?.staffId || '');
    }
    if (navigator.vibrate) navigator.vibrate(80);
    return;
  } else if (mode === 'draft') {
    notifySaved(`مسودة الحالة (${name})`);
  } else if (mode === 'addnew') {
    notifySaved(`ملف الحالة (${name}) — أضف حالة جديدة`);
  } else if (mode === 'print') {
    notifySaved(`ملف الحالة (${name}) — جاري الطباعة`);
    printSingleCase(rec);
  } else if (mode === 'whatsapp') {
    notifySaved(`ملف الحالة (${name}) — جاري فتح واتساب`);
    whatsappCase(rec);
  } else {
    notifySaved(`ملف الحالة (${name})`);
  }

  clearCaseForm(true);
  if (navigator.vibrate) navigator.vibrate(80);
}

export function getFilteredCases() {
  const q = (document.getElementById('searchCase')?.value || '').trim().toLowerCase();
  const fs = document.getElementById('filterStatus')?.value || '';
  const fb = document.getElementById('filterBranch')?.value || '';
  const fd = document.getElementById('filterDiag')?.value || '';
  const fp = document.getElementById('filterPathway')?.value || '';
  const fStaff = document.getElementById('filterCaseStaff')?.value || '';
  const sort = document.getElementById('sortCases')?.value || 'new';

  const visibleCases = dedupByKey(filterByBranchAccess(state.cases), (c) => c.code);
  const list = visibleCases.filter((c) => {
    if (fs && c.status !== fs) return false;
    if (fb && normalizeBranchName(c.branch) !== normalizeBranchName(fb)) return false;
    if (fd && c.diag !== fd) return false;
    if (fp && (c.pathwayStage || 'حجز كشف وتقيم') !== fp) return false;
    if (fStaff) {
      const assignedMatch = (c.assignments || []).some(
        (a) => a.staffId === fStaff || a.staffName === fStaff
      );
      if (!assignedMatch) return false;
    }
    if (
      q &&
      !(
        (c.name || '').toLowerCase().includes(q) ||
        (c.code || '').toLowerCase().includes(q) ||
        (c.national || '').includes(q) ||
        (c.phone || '').includes(q) ||
        (c.guardian || '').toLowerCase().includes(q) ||
        (c.assignments || []).some((a) => (a.staffName || '').toLowerCase().includes(q) || (a.specialty || '').toLowerCase().includes(q))
      )
    ) {
      return false;
    }
    return true;
  });

  if (sort === 'name') list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
  if (sort === 'age') list.sort((a, b) => (parseInt(a.age, 10) || 0) - (parseInt(b.age, 10) || 0));
  if (sort === 'status') list.sort((a, b) => (a.status || '').localeCompare(b.status || '', 'ar'));
  return list;
}

export function updateDashboardCounters() {
  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  const vCases = dedupByKey(filterByBranchAccess(state.cases), (c) => c.code);
  const vCodes = new Set(vCases.map((c) => c.code));
  const vSchedules = dedupDatedSchedules(
    filterByBranchAccess((state.schedules || []).filter((s) => !s.ruleId || isValidActiveParentRule(s.ruleId, s.date || '')))
  );
  const vStaff = dedupByKey(filterByBranchAccess(state.staff), (s) => s.id);
  const vEvents = dedupByKey(filterByBranchAccess(state.events), (e) => e.id);
  const vGifts = getRestrictedBranch() ? state.gifts.filter((g) => vCodes.has(g.caseCode)) : state.gifts;

  const activeCount = vCases.filter((c) => c.status === 'نشطة').length;
  const waitCount = vCases.filter((c) => c.status === 'انتظار').length;
  const cutCount = vCases.filter((c) => c.status === 'منقطع').length;
  const doneCount = vCases.filter((c) => c.status === 'انهى برامجه').length;

  setText('stTotal', vCases.length);
  setText('stActive', activeCount);
  setText('stWait', waitCount);
  setText('stCut', cutCount);
  setText('stDone', doneCount);
  setText('stSchedules', vSchedules.length);
  setText('stStaff', vStaff.length);
  setText('stEvents', vEvents.length);
  setText('stGift', vGifts.filter((g) => (g.giftReceived || '').includes('استلم')).length);
  setText('stMeal', vGifts.filter((g) => (g.mealReceived || '').includes('استلم')).length);

  setText('topbarCntActive', activeCount);
  setText('topbarCntWait', waitCount);
  setText('topbarCntCut', cutCount);
  setText('topbarCntSch', vSchedules.length);
  setText('heroBadgeCasesCount', vCases.length);
  setText('heroBadgeStaffCount', vStaff.length);
  setText('heroBadgeSchCount', vSchedules.length);

  if (typeof window !== 'undefined' && typeof window.renderDashboardCompactOverview === 'function') {
    window.renderDashboardCompactOverview();
  }
}

// ===== نافذة منبثقة فورية لكل رقم إحصائي أو بيان في النظام =====
export function openStatModal(statKey) {
  const vCases = dedupByKey(filterByBranchAccess(state.cases), (c) => c.code);
  const vCodes = new Set(vCases.map((c) => c.code));
  const vSchedules = dedupDatedSchedules(
    filterByBranchAccess((state.schedules || []).filter((s) => !s.ruleId || isValidActiveParentRule(s.ruleId)))
  );
  const vStaff = dedupByKey(filterByBranchAccess(state.staff), (s) => s.id);
  const vEvents = dedupByKey(filterByBranchAccess(state.events), (e) => e.id);
  const vGifts = getRestrictedBranch() ? state.gifts.filter((g) => vCodes.has(g.caseCode)) : state.gifts;

  state.currentModalCase = null;
  let title = 'تفاصيل البيان';
  let html = '';

  const renderCasesMiniList = (arr, emptyMsg) =>
    arr.length
      ? `<div class="table-wrap"><table><thead><tr><th>الكود</th><th>الاسم</th><th>الفرع</th><th>التشخيص / المسار</th><th>الحالة</th><th>الهاتف</th></tr></thead><tbody>
        ${arr
          .map(
            (c) => `<tr>
            <td><button type="button" class="link-chip" onclick="viewCase('${esc(c.code)}')">${esc(c.code)}</button></td>
            <td><button type="button" class="link-name-btn" onclick="viewCase('${esc(c.code)}')">${esc(c.name)}</button></td>
            <td><button type="button" class="link-chip" onclick="openBranchModal('${esc(c.branch)}')">${esc(c.branch)}</button></td>
            <td>${esc(c.diag || '—')} · <small>${esc(c.pathwayStage || 'حجز كشف وتقيم')}</small></td>
            <td>${esc(c.status)}</td>
            <td>${c.phone ? `<a class="inline-tel" href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'}</td>
          </tr>`
          )
          .join('')}
        </tbody></table></div>`
      : `<p class="muted-text">${emptyMsg}</p>`;

  if (statKey === 'total') {
    title = `📁 إجمالي الحالات (${vCases.length})`;
    html = renderCasesMiniList(vCases, 'لا توجد حالات مسجلة حالياً.');
  } else if (statKey === 'active') {
    const arr = vCases.filter((c) => c.status === 'نشطة');
    title = `🟢 الحالات النشطة (${arr.length})`;
    html = renderCasesMiniList(arr, 'لا توجد حالات نشطة حالياً.');
  } else if (statKey === 'wait') {
    const arr = vCases.filter((c) => c.status === 'انتظار');
    title = `🟡 حالات الانتظار (${arr.length})`;
    html = renderCasesMiniList(arr, 'لا توجد حالات في قائمة الانتظار حالياً.');
  } else if (statKey === 'cut') {
    const arr = vCases.filter((c) => c.status === 'منقطع');
    title = `🔴 الحالات المنقطعة (${arr.length})`;
    html = renderCasesMiniList(arr, 'لا توجد حالات منقطعة حالياً.');
  } else if (statKey === 'done') {
    const arr = vCases.filter((c) => c.status === 'انهى برامجه');
    title = `✅ الحالات التي أنهت برامجها (${arr.length})`;
    html = renderCasesMiniList(arr, 'لا توجد حالات أنهت برامجها بعد.');
  } else if (statKey === 'schedules') {
    title = `📅 جدول المواعيد المسجلة (${vSchedules.length})`;
    html = vSchedules.length
      ? `<div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>الوقت</th><th>الحالة / النطاق</th><th>الأخصائي</th><th>الفرع</th><th>الحالة</th></tr></thead><tbody>
        ${vSchedules
          .map(
            (s) => `<tr>
            <td><button type="button" class="link-chip" onclick="viewScheduleModal('${esc(s.id)}')">${esc(s.date)}</button></td>
            <td>${esc(s.time || '—')}</td>
            <td>${s.caseCode ? `<button type="button" class="link-chip" onclick="viewCase('${esc(s.caseCode)}')">${esc(s.caseName || s.caseCode)}</button>` : esc(s.title || s.type)}</td>
            <td>${esc(s.staffName || '—')}</td>
            <td><button type="button" class="link-chip" onclick="openBranchModal('${esc(s.branch)}')">${esc(s.branch)}</button></td>
            <td>${esc(s.status)}</td>
          </tr>`
          )
          .join('')}
        </tbody></table></div>`
      : '<p class="muted-text">لا توجد مواعيد مجدولة حالياً.</p>';
  } else if (statKey === 'staff') {
    title = `👥 فريق العمل بالمركز (${vStaff.length})`;
    html = vStaff.length
      ? `<div class="table-wrap"><table><thead><tr><th>م</th><th>الاسم</th><th>الدور الوظيفي</th><th>الفرع</th><th>الهاتف</th></tr></thead><tbody>
        ${vStaff
          .map(
            (st, idx) => `<tr>
            <td>${esc(st.seq || idx + 1)}</td>
            <td><button type="button" class="link-name-btn" onclick="viewStaffModal('${esc(st.id)}')">${esc(st.name)}</button>${st.isBranchManager ? ' ⭐' : ''}</td>
            <td>${esc(st.role)}</td>
            <td><button type="button" class="link-chip" onclick="openBranchModal('${esc(st.branch)}')">${esc(st.branch)}</button></td>
            <td>${st.phone ? `<a class="inline-tel" href="tel:${esc(st.phone)}">${esc(st.phone)}</a>` : 'غير مسجل'}</td>
          </tr>`
          )
          .join('')}
        </tbody></table></div>`
      : '<p class="muted-text">لا يوجد موظفون مسجلون حالياً.</p>';
  } else if (statKey === 'events') {
    title = `🎉 المناسبات المسجلة (${vEvents.length})`;
    html = vEvents.length
      ? vEvents
          .map(
            (e) =>
              `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewEventModal('${esc(e.id)}')">🎉 ${esc(e.name)}</button> <span class="badge badge-purple">${esc(e.type)}</span><div class="meta">📅 ${esc(e.date)} · 🏢 ${esc(e.branch)}</div></div>`
          )
          .join('')
      : '<p class="muted-text">لا توجد مناسبات مسجلة حالياً.</p>';
  } else if (statKey === 'gifts' || statKey === 'meals') {
    const filtered =
      statKey === 'gifts'
        ? vGifts.filter((g) => (g.giftReceived || '').includes('استلم'))
        : vGifts.filter((g) => (g.mealReceived || '').includes('استلم'));
    title = statKey === 'gifts' ? `🎁 الهدايا المسلمة (${filtered.length})` : `🍱 الوجبات المسلمة (${filtered.length})`;
    html = filtered.length
      ? filtered
          .map(
            (g) =>
              `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewCase('${esc(g.caseCode)}')">${esc(g.caseName)}</button> · <button type="button" class="link-chip" onclick="viewEventModal('${esc(g.eventId)}')">${esc(g.eventName)}</button><div class="meta">🎁 ${esc(g.giftType)} (${esc(g.giftReceived)}) · 🍱 ${esc(g.mealType)} (${esc(g.mealReceived)})</div></div>`
          )
          .join('')
      : '<p class="muted-text">لا توجد سجلات تسليم مطابقة حالياً.</p>';
  }

  configureModalActions({
    title,
    html,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><h3>${esc(title)}</h3><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: false,
  });
}

export function renderCases() {
  registerPaginationRender('cases', renderCases);
  const list = getFilteredCases();
  const countEl = document.getElementById('casesCount');
  if (countEl) countEl.textContent = String(list.length);

  const q = (document.getElementById('searchCase')?.value || '').trim();
  const fs = document.getElementById('filterStatus')?.value || '';
  const fb = document.getElementById('filterBranch')?.value || '';
  const fd = document.getElementById('filterDiag')?.value || '';
  const fp = document.getElementById('filterPathway')?.value || '';
  const fStaff = document.getElementById('filterCaseStaff')?.value || '';
  const sort = document.getElementById('sortCases')?.value || 'new';
  const filterSignature = `${q}|${fs}|${fb}|${fd}|${fp}|${fStaff}|${sort}|${list.length}`;
  const slice = getPaginatedSlice('cases', list, filterSignature);

  const listEl = document.getElementById('casesList');
  if (listEl) {
    const cardsHtml =
      slice.visibleItems
        .map((c) => {
          const badge =
            c.status === 'نشطة'
              ? 'badge-green'
              : c.status === 'انتظار'
                ? 'badge-yellow'
                : c.status === 'منقطع'
                  ? 'badge-red'
                  : 'badge-blue';
          const evCount = state.attendance.filter((a) => a.caseCode === c.code).length;
          const giftCount = state.gifts.filter((g) => g.caseCode === c.code).length;
          const schCount = dedupDatedSchedules(
            state.schedules.filter((s) => s.caseCode === c.code && (!s.ruleId || isValidActiveParentRule(s.ruleId)))
          ).length;
          const ruleCount = dedupCaseRules(
            (state.caseSchedules || []).filter((r) => r.caseCode === c.code && isRuleActive(r))
          ).length;
          const assignChips = (c.assignments || [])
            .map((a) => {
              if (a.staffId) {
                return `<button type="button" class="link-chip" onclick="viewStaffModal('${esc(a.staffId)}')">${esc(a.specialty)}: ${esc(a.staffName)}</button>`;
              }
              return `<span class="badge badge-gray">${esc(a.specialty)}</span>`;
            })
            .join(' ');

          return `<div class="case-card">
            <button type="button" class="link-name-btn" onclick="viewCase('${esc(c.code)}')" title="عرض ملف الحالة الكامل"><span class="bidi-ltr" dir="ltr">${esc(c.code)}</span> - ${esc(c.name)}</button>
            <span class="badge ${badge}">${esc(c.status)}</span>
            <span class="badge badge-purple">${esc(c.pathwayStage || 'حجز كشف وتقيم')}</span>
            ${ruleCount ? `<span class="badge badge-teal">🗓️ ${ruleCount} خطة دائمة</span>` : ''}
            ${c.isDraft ? '<span class="badge badge-gray">مسودة</span>' : ''}
            <div class="meta">🪪 ${ltrSpanHtml(c.national || '—')} · 🎂 ${esc(c.age || '—')} سنة · ${esc(c.gender || '')} · 📅 ميلاد ${ltrSpanHtml(c.birth || '—')}</div>
            <div class="meta">👨‍👩‍👦 ولي الأمر: ${esc(c.guardian || '—')} · 📞 ${c.phone ? `<a class="inline-tel" href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'} · 📍 <button type="button" class="link-chip" onclick="openBranchModal('${esc(c.branch)}')">${esc(c.branch || '—')}</button> ${c.address ? `- ${esc(c.address)}` : ''}</div>
            <div class="meta">🩺 ${esc(c.diag || '—')} · 🛠️ ${esc(c.services || '—')} · 📅 مواعيد: ${schCount} · 🎉 مناسبات: ${evCount} · 🎁 هدايا: ${giftCount}</div>
            ${assignChips ? `<div class="meta">🎯 توزيع التخصصات: ${assignChips}</div>` : ''}
            <div class="row-btns">
              <button type="button" class="small blue" onclick="viewCase('${esc(c.code)}')">👁️ عرض كامل</button>
              <button type="button" class="small teal" onclick="openCaseAppointmentsTab('${esc(c.code)}')">🗓️ مواعيد الحالة</button>
              <button type="button" class="small" onclick="editCase('${esc(c.code)}')">✏️ تعديل</button>
              <button type="button" class="small green" onclick="whatsappCaseByCode('${esc(c.code)}')">💬 واتساب</button>
              <button type="button" class="small" onclick="callCase('${esc(c.phone || '')}')">📞 اتصال</button>
              <button type="button" class="small red" onclick="confirmSafeDeleteCase(this,'${esc(c.code)}')">🗑️ حذف</button>
            </div>
          </div>`;
        })
        .join('') || '<p class="muted-text" style="text-align:center">لا توجد حالات مسجلة - أضف أول حالة من النموذج أعلاه أو استورد من Excel / JSON</p>';
    listEl.innerHTML = cardsHtml + renderPaginationControlsHtml(slice);
    observePaginationSentinels();
  }

  updateDashboardCounters();
}

export function callCase(phone) {
  if (phone) {
    window.location.href = `tel:${phone}`;
  } else {
    showToast('⚠️ لا يوجد رقم هاتف مسجل');
  }
}

export function deleteCase(code, skipConfirm = false) {
  const c = state.cases.find((x) => x.code === code);
  if (!c) return false;
  if (!skipConfirm && typeof window !== 'undefined' && typeof window.confirm === 'function') {
    if (!window.confirm(`حذف ملف الحالة ${code} (${c.name})؟`)) return false;
  }
  recordCaseHistory('حذف حالة', c);
  trackDeletionTombstone('cases', code);
  state.schedules.filter((s) => s.caseCode === code).forEach((s) => trackDeletionTombstone('schedules', s.id));
  (state.caseSchedules || []).filter((r) => r.caseCode === code).forEach((r) => trackDeletionTombstone('caseSchedules', r.id));
  state.cases = state.cases.filter((x) => x.code !== code);
  state.attendance = state.attendance.filter((a) => a.caseCode !== code);
  state.gifts = state.gifts.filter((g) => g.caseCode !== code);
  state.schedules = state.schedules.filter((s) => s.caseCode !== code);
  state.caseSchedules = (state.caseSchedules || []).filter((r) => r.caseCode !== code);
  if (state.editingCaseCode === code) state.editingCaseCode = null;
  if (state.currentModalCase?.code === code) state.currentModalCase = null;
  saveAll(true, ['cases', 'attendance', 'gifts', 'schedules', 'caseSchedules', 'tombstones', 'caseArchive'], { force: true });
  refreshAllViews();
  showToast('🗑️ تم حذف الحالة وتسجيل الحركة في السجل');
  return true;
}

export function confirmSafeDeleteCase(btn, code) {
  return armOrConfirmDelete(btn, () => deleteCase(code, true));
}

export function deleteFilteredCases() {
  const list = getFilteredCases();
  if (!list.length) {
    showToast('ℹ️ مفيش حالات معروضة للحذف');
    return;
  }
  if (!confirm(`حذف ${list.length} حالة معروضة؟`)) return;
  const codes = new Set(list.map((c) => c.code));
  list.forEach((c) => {
    recordCaseHistory('حذف جماعي للحالات', c);
    trackDeletionTombstone('cases', c.code);
  });
  state.schedules.filter((s) => codes.has(s.caseCode)).forEach((s) => trackDeletionTombstone('schedules', s.id));
  (state.caseSchedules || []).filter((r) => codes.has(r.caseCode)).forEach((r) => trackDeletionTombstone('caseSchedules', r.id));
  state.cases = state.cases.filter((c) => !codes.has(c.code));
  state.attendance = state.attendance.filter((a) => !codes.has(a.caseCode));
  state.gifts = state.gifts.filter((g) => !codes.has(g.caseCode));
  state.schedules = state.schedules.filter((s) => !codes.has(s.caseCode));
  state.caseSchedules = (state.caseSchedules || []).filter((r) => !codes.has(r.caseCode));
  saveAll(true, ['cases', 'attendance', 'gifts', 'schedules', 'caseSchedules', 'tombstones', 'caseArchive'], { force: true });
  refreshAllViews();
  showToast('🗑️ تم حذف المعروض');
}

export function editCase(code) {
  const c = state.cases.find((x) => x.code === code);
  if (!c) return;
  state.editingCaseCode = c.code;
  updateCodeField();

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  };
  setVal('fNational', c.national || '');
  setVal('fName', c.name || '');
  setVal('fBirth', c.birth || '');
  setVal('fGender', c.gender || 'غير محدد');
  setVal('fAge', c.age || '');
  setVal('fGuardian', c.guardian || '');
  setVal('fPhone', c.phone || '');
  setVal('fPhone2', c.phone2 || '');
  setVal('fAddress', c.address || '');
  setVal('fBranch', normalizeBranchName(c.branch || 'الابعاديه'));
  setVal('fStatus', c.status || 'نشطة');
  setVal('fPathwayStage', c.pathwayStage || CASE_PATHWAY_STAGES[0]);
  updateStatusNote();
  setVal('fReason', c.reason || '');
  setVal('fDiag', c.diag || 'اضطراب طيف التوحد');
  setVal('fReferral', c.referral || 'حضور مباشر دون طبيب محوّل');
  setVal('fDoctor', c.doctor || '');
  setServicesChecked(c.services || '');
  renderSpecialtyBoxesAndAssignments(Array.isArray(c.assignments) ? c.assignments : []);
  setVal('fPlan', c.plan || '');
  setVal('fStartDate', c.startDate || '');
  setVal('fEndDate', c.endDate || '');
  setVal('fLastFollow', c.lastFollow || '');
  setVal('fProgress', c.progress || 'لم يبدأ بعد');
  setVal('fFollowNotes', c.followNotes || '');
  setVal('fNextFollow', c.nextFollow || '');
  setVal('fCompanion', c.companion || 'لا');
  setVal('fNeed', c.need || 'لا يوجد');

  const titleEl = document.getElementById('caseFormTitle');
  if (titleEl) titleEl.textContent = `✏️ تعديل ملف الحالة: ${c.name} (${c.code})`;

  state.currentCustom = [...(c.custom || [])];
  renderCustomFields();
  if (typeof window.renderGiftsList === 'function') window.renderGiftsList();
  showCaseTab('ct-data');
  if (typeof window.showMainTab === 'function') window.showMainTab('sec-case');
  if (typeof window.showSectionSubTab === 'function') window.showSectionSubTab('sec-case', 'sc-form');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  showToast(`✏️ عدّل بيانات (${c.name}) واضغط حفظ`);
}

function buildRuleInlineEditFormHtml(r, caseObj) {
  const specs = [...new Set([...getSpecialtiesList(), ...(r.specialty ? [r.specialty] : [])])];
  const staffList = dedupByKey(filterByBranchAccess(state.staff), (s) => s.id);
  const modeVal =
    r.mode === 'custom' && r.customSpan === 'date_range'
      ? 'custom_range'
      : r.mode === 'single'
        ? 'custom'
        : r.mode || 'recurring';
  const daysSet = new Set(Array.isArray(r.daysOfWeek) ? r.daysOfWeek : []);
  const isSingle = modeVal === 'custom' || modeVal === 'eval_followup';

  return `<div class="inline-edit-panel pv-rule-edit-panel" data-rule-id="${esc(r.id)}" style="display:none">
    <div class="grid">
      <div>
        <label>نوع الموعد</label>
        <select class="pv-rule-mode" onchange="onPreviewRuleModeChange(this)">
          <option value="recurring" ${modeVal === 'recurring' ? 'selected' : ''}>🔄 مواعيد دائمة (أسبوعياً)</option>
          <option value="custom" ${modeVal === 'custom' ? 'selected' : ''}>📌 موعد مخصص (تاريخ محدد)</option>
          <option value="custom_range" ${modeVal === 'custom_range' ? 'selected' : ''}>📆 موعد مخصص (فترة زمنية)</option>
          <option value="eval_followup" ${modeVal === 'eval_followup' ? 'selected' : ''}>🩺 تقييم أو متابعة</option>
        </select>
      </div>
      <div>
        <label>التخصص / الخدمة</label>
        <select class="pv-rule-specialty">
          ${specs.map((sp) => `<option value="${esc(sp)}" ${r.specialty === sp ? 'selected' : ''}>${esc(sp)}</option>`).join('')}
        </select>
      </div>
      <div>
        <label>الأخصائي المسؤول</label>
        <select class="pv-rule-staff">
          ${staffList
            .map(
              (st) =>
                `<option value="${esc(st.id)}" ${st.id === r.staffId || st.name === r.staffName ? 'selected' : ''}>${esc(st.name)} (${esc(st.branch)})</option>`
            )
            .join('')}
        </select>
      </div>
      <div>
        <label>الحالة</label>
        <select class="pv-rule-status">
          <option value="نشط 🔄" ${isRuleActive(r) ? 'selected' : ''}>نشط 🔄</option>
          <option value="موقوف ⏸️" ${!isRuleActive(r) ? 'selected' : ''}>موقوف مؤقتاً ⏸️</option>
        </select>
      </div>
    </div>

    <div class="pv-rule-days-wrap" style="margin-top:6px;display:${isSingle ? 'none' : 'block'}">
      <label style="margin-top:4px">أيام الأسبوع:</label>
      <div class="checkbox-row">
        ${WORK_DAYS_LIST.map(
          (d) =>
            `<label><input type="checkbox" class="pv-rule-day" value="${esc(d)}" ${daysSet.has(d) ? 'checked' : ''} /> ${esc(d)}</label>`
        ).join('')}
      </div>
    </div>

    <div class="grid" style="margin-top:6px">
      <div class="pv-rule-single-wrap" style="display:${isSingle ? 'block' : 'none'}">
        <label>التاريخ المحدد</label>
        <input type="date" class="pv-rule-single-date" value="${esc(r.singleDate || getTodayISO())}" />
      </div>
      <div class="pv-rule-range-start" style="display:${isSingle ? 'none' : 'block'}">
        <label>تاريخ البدء</label>
        <input type="date" class="pv-rule-start-date" value="${esc(r.startDate || getTodayISO())}" />
      </div>
      <div class="pv-rule-range-end" style="display:${modeVal === 'custom_range' ? 'block' : 'none'}">
        <label>تاريخ الانتهاء</label>
        <input type="date" class="pv-rule-end-date" value="${esc(r.endDate || '')}" />
      </div>
      <div>
        <label>وقت البداية</label>
        <input type="time" class="pv-rule-start-time" value="${esc(r.startTime || '09:00')}" />
      </div>
      <div>
        <label>وقت النهاية</label>
        <input type="time" class="pv-rule-end-time" value="${esc(r.endTime || '09:30')}" />
      </div>
    </div>

    <label>ملاحظات</label>
    <input class="pv-rule-notes" value="${esc(r.notes || '')}" placeholder="ملاحظات الموعد..." />
    <div class="error-text pv-rule-error" style="margin:4px 0"></div>
    <div class="row-btns" style="margin-top:6px">
      <button type="button" class="small green" onclick="savePreviewRuleInlineEdit(this,'${esc(r.id)}','${esc(caseObj.code)}')">💾 حفظ تعديل الموعد</button>
      <button type="button" class="small gray" onclick="togglePreviewPanel(this,'.pv-rule-edit-panel')">إلغاء</button>
    </div>
  </div>`;
}

export function buildCasePrintHtml(c) {
  const evs = state.attendance.filter((a) => a.caseCode === c.code);
  const gs = state.gifts.filter((g) => g.caseCode === c.code);
  const schs = dedupDatedSchedules(
    state.schedules.filter((s) => s.caseCode === c.code && (!s.ruleId || isValidActiveParentRule(s.ruleId, s.date || '')))
  );
  const rules = dedupCaseRules((state.caseSchedules || []).filter((r) => r.caseCode === c.code));
  const assignHtml = (c.assignments || []).length
    ? (c.assignments || []).map((a) => `${esc(a.specialty)}${a.staffName ? ` (${esc(a.staffName)})` : ''}`).join(' | ')
    : 'لم يتم التوزيع على التخصصات بعد';

  return `
    <b>كود الحالة:</b> ${esc(c.code)} | <b>مسار الحالة:</b> ${esc(c.pathwayStage || 'حجز كشف وتقيم')}<br>
    <b>الاسم:</b> ${esc(c.name)} | <b>الرقم القومي:</b> ${esc(c.national || '—')}<br>
    <b>الميلاد:</b> ${esc(c.birth || '—')} - السن ${esc(c.age || '—')} - ${esc(c.gender || '')}<br>
    <b>ولي الأمر:</b> ${esc(c.guardian || '—')} - ${esc(c.phone || '—')} ${c.phone2 ? `- ${esc(c.phone2)}` : ''}<br>
    <b>العنوان:</b> ${esc(c.address || '—')} - الفرع: ${esc(c.branch || '—')}<br>
    <b>طبيعة الحالة:</b> ${esc(c.status)} | <b>التشخيص:</b> ${esc(c.diag)}<br>
    <b>التخصصات والأخصائيون:</b> ${assignHtml}<br>
    <b>الخدمات:</b> ${esc(c.services || '—')} | <b>الخطة:</b> ${esc(c.plan || '—')}<br>
    <b>التقدم:</b> ${esc(c.progress || '')} - آخر متابعة ${esc(c.lastFollow || '—')} - القادمة ${esc(c.nextFollow || '—')}<br>
    <b>ملاحظات المتابعة:</b> ${esc(c.followNotes || '—')}<br>
    <b>مواعيد الحالة المعتمدة (${rules.length}):</b> ${rules.length ? rules.map((r) => `${esc(r.specialty)}: ${r.singleDate ? esc(r.singleDate) : esc((r.daysOfWeek || []).join('، '))} (${esc(r.startTime)}–${esc(r.endTime)}) [${esc(r.staffName)}]`).join(' | ') : 'لا يوجد'}<br>
    <b>الجلسات المسجلة (${schs.length}):</b> ${schs.length ? schs.slice(0, 12).map((s) => `${esc(s.date)} ${esc(s.time || '')} (${esc(s.status)})`).join(' | ') : 'لا يوجد'}<br>
    <b>المناسبات (${evs.length}):</b> ${evs.length ? evs.map((e) => `${esc(e.eventName)} (${esc(e.status)})`).join(' | ') : 'لا يوجد'}<br>
    <b>الهدية أو الواجبة (${gs.length}):</b> ${gs.length ? gs.map((g) => `${esc(g.giftType)} (${esc(g.giftReceived)}) - ${esc(g.mealType)} (${esc(g.mealReceived)})`).join(' | ') : 'لا يوجد'}
  `;
}

export function switchCasePreviewTab(btn, tabKey) {
  const stack = btn?.closest('.case-preview-stack');
  if (!stack) return;
  const target = ['basic', 'services', 'appts', 'gifts', 'events'].includes(tabKey) ? tabKey : 'basic';
  stack.setAttribute('data-active-pv-tab', target);
  stack.querySelectorAll('.pv-tab-btn[data-pv-tab]').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-pv-tab') === target);
  });
  stack.querySelectorAll('.pv-tab-panel[data-pv-panel]').forEach((p) => {
    const isMatch = p.getAttribute('data-pv-panel') === target;
    p.style.display = isMatch ? 'block' : 'none';
  });
}

export function buildCaseHtml(c, activeTab = 'basic') {
  const evs = state.attendance.filter((a) => a.caseCode === c.code);
  const gs = state.gifts.filter((g) => g.caseCode === c.code);
  const schs = dedupDatedSchedules(
    state.schedules.filter((s) => s.caseCode === c.code && (!s.ruleId || isValidActiveParentRule(s.ruleId, s.date || '')))
  );
  const rules = dedupCaseRules((state.caseSchedules || []).filter((r) => r.caseCode === c.code));
  const selectedTab = ['basic', 'services', 'appts', 'gifts', 'events'].includes(activeTab) ? activeTab : 'basic';
  const visibleEvents = filterByBranchAccess(state.events);
  const branchOptions = ['الابعاديه', 'ايتاى البارود', 'بريم', 'رشيد', 'الإدارة المركزية', 'أخرى'];
  const statusOptions = ['نشطة', 'انتظار', 'منقطع', 'انهى برامجه'];
  const progressOptions = ['لم يبدأ بعد', 'تقدم بسيط - 25%', 'تقدم متوسط - 50%', 'تقدم جيد - 75%', 'تقدم ممتاز - 100%'];
  const diagOptions = [
    'اضطراب طيف التوحد',
    'إعاقة ذهنية',
    'إعاقة حركية',
    'إعاقة سمعية',
    'إعاقة بصرية',
    'صعوبات تعلم',
    'تأخر لغوي',
    'فرط حركة وتشتت',
    'متلازمة داون',
    'أخرى',
  ];
  const statusBadgeCls =
    c.status === 'نشطة'
      ? 'badge-green'
      : c.status === 'انتظار'
        ? 'badge-yellow'
        : c.status === 'منقطع'
          ? 'badge-red'
          : 'badge-blue';

  const assignHtml = (c.assignments || []).length
    ? (c.assignments || [])
        .map((a) =>
          a.staffId
            ? `<button type="button" class="link-chip" onclick="viewStaffModal('${esc(a.staffId)}')">${esc(a.specialty)} ← ${esc(a.staffName)}</button>`
            : `<span class="badge badge-gray">${esc(a.specialty)}</span>`
        )
        .join(' ')
    : '<span class="muted-text">لم يتم التوزيع على التخصصات بعد</span>';

  const rulesSectionHtml = rules.length
    ? rules
        .map((r) => {
          const active = isRuleActive(r);
          const daysTxt = r.singleDate
            ? `${esc(r.singleDate)}`
            : `${esc((r.daysOfWeek || []).join('، '))}`;
          return `<div class="schedule-rule-card ${active ? '' : 'paused'}" style="margin-bottom:8px">
            <div class="section-head-row" style="margin-bottom:4px">
              <div>
                <span class="badge badge-purple">${esc(r.specialty)}</span>
                <span class="badge ${active ? 'badge-green' : 'badge-gray'}">${esc(r.status || 'نشط 🔄')}</span>
                <strong style="margin-inline-start:6px">${daysTxt}</strong>
              </div>
              <span class="badge badge-teal" dir="ltr">🕒 ${esc(r.startTime)}–${esc(r.endTime)}</span>
            </div>
            <div class="meta">👥 الأخصائي: <b>${esc(r.staffName || 'غير محدد')}</b> · النوع: ${r.mode === 'eval_followup' ? esc(r.evalKind || 'تقييم') : r.mode === 'recurring' ? 'دائم أسبوعياً 🔄' : 'مخصص 📌'}${r.notes ? ` · 📝 ${esc(r.notes)}` : ''}</div>
            <div class="row-btns" style="margin-top:6px">
              <button type="button" class="small" onclick="togglePreviewPanel(this,'.pv-rule-edit-panel')">✏️ تعديل مباشر</button>
              <button type="button" class="small blue" data-open-fullscreen onclick="openNestedCaseAppointmentModal('${esc(c.code)}','${esc(r.id)}')">🪟 تعديل بنافذة كاملة</button>
              <button type="button" class="small ${active ? 'orange' : 'green'}" onclick="toggleCaseScheduleRuleStatus('${esc(r.id)}')">${active ? '⏸️ إيقاف مؤقت' : '▶️ تفعيل'}</button>
              <button type="button" class="small red" onclick="confirmSafeDeleteRule(this,'${esc(r.id)}')">🗑️ حذف</button>
            </div>
            ${buildRuleInlineEditFormHtml(r, c)}
          </div>`;
        })
        .join('')
    : '<p class="muted-text">لا توجد خطط مواعيد معتمدة لهذه الحالة بعد.</p>';

  const schsSectionHtml = schs.length
    ? `<div style="margin-top:8px">
        <b style="font-size:13px">📅 الجلسات المسجلة / المزامنة (${schs.length}):</b>
        <div style="display:flex;flex-direction:column;gap:5px;margin-top:6px">
          ${schs
            .slice(0, 12)
            .map(
              (s) => `<div class="service-appt-line" style="justify-content:space-between;width:100%;padding:6px 9px">
                <div>
                  <button type="button" class="link-chip" onclick="viewScheduleModal('${esc(s.id)}')">${esc(s.date)} ${esc(s.time || '')}</button>
                  <span>${esc(s.specialty || s.type)} — <b>${esc(s.status)}</b></span>
                </div>
                <div class="row-btns compact-row" style="flex-wrap:nowrap">
                  <button type="button" class="small green" onclick="applyTodaySessionAction('${esc(s.id)}','done')" title="تم الحضور" style="min-height:30px;padding:3px 8px">✅</button>
                  <button type="button" class="small orange" onclick="applyTodaySessionAction('${esc(s.id)}','absent')" title="غائب" style="min-height:30px;padding:3px 8px">⚠️</button>
                  <button type="button" class="small red" onclick="confirmSafeDeleteOccurrence(this,'${esc(s.id)}')" title="حذف الجلسة" style="min-height:30px;padding:3px 8px">🗑️</button>
                </div>
              </div>`
            )
            .join('')}
        </div>
      </div>`
    : '';

  const giftsListHtml = gs.length
    ? gs
        .map(
          (g) => `<div class="case-card" style="margin:6px 0">
            <div class="section-head-row" style="margin-bottom:4px">
              <div>
                <b>🎁 ${esc(g.giftType)}</b> (${esc(g.giftSize || 'لا يوجد')}) — <span class="badge ${(g.giftReceived || '').includes('استلم') ? 'badge-green' : 'badge-yellow'}">${esc(g.giftReceived)}</span>
              </div>
              <span class="badge badge-purple">${esc(g.eventName)}</span>
            </div>
            <div class="meta">🍱 ${esc(g.mealType)} — <b>${esc(g.mealReceived)}</b> · ✍️ ${esc(g.signer || '—')} · ${esc(g.time || '')}${g.notes ? ` · 📝 ${esc(g.notes)}` : ''}</div>
            <div class="row-btns" style="margin-top:6px">
              <button type="button" class="small" onclick="prefillPreviewGiftEdit(this,'${esc(g.eventId)}','${esc(g.caseCode)}')">✏️ تعديل مباشر</button>
              <button type="button" class="small red" onclick="confirmSafeDeleteGift(this,'${esc(g.eventId)}','${esc(g.caseCode)}')">🗑️ حذف</button>
            </div>
          </div>`
        )
        .join('')
    : '<p class="muted-text">لا توجد هدايا أو واجبات مسجلة لهذه الحالة حتى الآن.</p>';

  return `<div class="case-preview-stack" data-case-code="${esc(c.code)}" data-active-pv-tab="${esc(selectedTab)}">
    <div class="preview-section-card accent-teal" style="padding:10px 12px">
      <div class="preview-section-head" style="border-bottom:0;margin-bottom:4px;padding-bottom:0">
        <div>
          <h4 style="margin-bottom:4px">📁 ${esc(c.name)} <span class="badge badge-blue" dir="ltr">${esc(c.code)}</span></h4>
          <div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center">
            <span class="badge ${statusBadgeCls}">${esc(c.status)}</span>
            <span class="badge badge-purple">${esc(c.pathwayStage || 'حجز كشف وتقيم')}</span>
            <button type="button" class="link-chip" onclick="openBranchModal('${esc(c.branch)}')">🏢 ${esc(c.branch || '—')}</button>
          </div>
        </div>
        <button type="button" class="small teal" onclick="switchCasePreviewTab(this,'basic');togglePreviewPanel(this.closest('.case-preview-stack').querySelector('.pv-tab-panel[data-pv-panel=basic]'),'.pv-case-edit-panel')">✏️ تعديل مباشر</button>
      </div>
      <div class="tabs-inner pv-tabs-bar" style="margin:8px 0 0">
        <button type="button" class="pv-tab-btn ${selectedTab === 'basic' ? 'active' : ''}" data-pv-tab="basic" onclick="switchCasePreviewTab(this,'basic')">📋 البيانات</button>
        <button type="button" class="pv-tab-btn ${selectedTab === 'services' ? 'active' : ''}" data-pv-tab="services" onclick="switchCasePreviewTab(this,'services')">🎯 التخصصات (${(c.assignments || []).length})</button>
        <button type="button" class="pv-tab-btn ${selectedTab === 'appts' ? 'active' : ''}" data-pv-tab="appts" onclick="switchCasePreviewTab(this,'appts')">🗓️ المواعيد (${rules.length})</button>
        <button type="button" class="pv-tab-btn ${selectedTab === 'gifts' ? 'active' : ''}" data-pv-tab="gifts" onclick="switchCasePreviewTab(this,'gifts')">🎁 الهدية/الواجبة (${gs.length})</button>
        <button type="button" class="pv-tab-btn ${selectedTab === 'events' ? 'active' : ''}" data-pv-tab="events" onclick="switchCasePreviewTab(this,'events')">🎉 المناسبات (${evs.length})</button>
      </div>
    </div>

    <div class="pv-tab-panel" data-pv-panel="basic" style="display:${selectedTab === 'basic' ? 'block' : 'none'}">
      <div class="preview-section-card accent-teal">
        <div class="preview-section-head">
          <h4>📋 البيانات الأساسية والمتابعة</h4>
          <button type="button" class="small teal" onclick="togglePreviewPanel(this,'.pv-case-edit-panel')">✏️ تعديل مباشر للملف</button>
        </div>

        <div class="preview-kv-grid">
          <div class="preview-kv-item"><b>الرقم القومي</b>${esc(c.national || '—')}</div>
          <div class="preview-kv-item"><b>الميلاد والسن والنوع</b>${esc(c.birth || '—')} · ${esc(c.age || '—')} سنة · ${esc(c.gender || '—')}</div>
          <div class="preview-kv-item"><b>ولي الأمر والهاتف</b>${esc(c.guardian || '—')} · ${c.phone ? `<a class="inline-tel" href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'}${c.phone2 ? ` / <a class="inline-tel" href="tel:${esc(c.phone2)}">${esc(c.phone2)}</a>` : ''}</div>
          <div class="preview-kv-item"><b>العنوان</b>${esc(c.address || '—')}</div>
          <div class="preview-kv-item"><b>التشخيص والإحالة</b>${esc(c.diag || '—')} (${esc(c.referral || 'حضور مباشر')} ${c.doctor ? `- د/ ${esc(c.doctor)}` : ''})</div>
          <div class="preview-kv-item"><b>التقدم والمتابعة</b>${esc(c.progress || 'لم يبدأ بعد')} · آخر: ${esc(c.lastFollow || '—')} · القادم: ${esc(c.nextFollow || '—')}</div>
          <div class="preview-kv-item"><b>خطة البرنامج</b>${esc(c.plan || '—')}</div>
          <div class="preview-kv-item"><b>ملاحظات المتابعة</b>${esc(c.followNotes || '—')}</div>
          <div class="preview-kv-item"><b>سبب الزيارة والمرافق</b>${esc(c.reason || '—')} | مرافق: ${esc(c.companion || 'لا')} | احتياج: ${esc(c.need || 'لا يوجد')}</div>
          <div class="preview-kv-item"><b>حقول مخصصة</b>${esc((c.custom || []).map((f) => `${f.name}: ${f.value}`).join(' | ') || 'لا يوجد')}</div>
        </div>

        <div class="inline-edit-panel pv-case-edit-panel" style="display:none">
          <h4 style="margin:0 0 8px">✏️ التعديل المباشر لبيانات الحالة (${esc(c.code)})</h4>
          <div class="grid">
            <div><label>الاسم</label><input class="pv-c-name" value="${esc(c.name)}" /></div>
            <div><label>الهاتف</label><input class="pv-c-phone" value="${esc(c.phone || '')}" maxlength="11" /></div>
            <div><label>الفرع</label><select class="pv-c-branch">${branchOptions.map((b) => `<option value="${esc(b)}" ${normalizeBranchName(c.branch) === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div>
            <div><label>طبيعة الحالة</label><select class="pv-c-status">${statusOptions.map((s) => `<option value="${esc(s)}" ${c.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>
            <div><label>مسار الحالة</label><select class="pv-c-pathway">${CASE_PATHWAY_STAGES.map((p) => `<option value="${esc(p)}" ${(c.pathwayStage || CASE_PATHWAY_STAGES[0]) === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
            <div><label>التشخيص</label><select class="pv-c-diag">${diagOptions.map((d) => `<option value="${esc(d)}" ${c.diag === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
            <div><label>نسبة التقدم</label><select class="pv-c-progress">${progressOptions.map((p) => `<option value="${esc(p)}" ${c.progress === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
            <div><label>موعد المتابعة القادمة</label><input type="date" class="pv-c-nextfollow" value="${esc(c.nextFollow || '')}" /></div>
          </div>
          <label>خطة البرنامج</label>
          <input class="pv-c-plan" value="${esc(c.plan || '')}" />
          <label>ملاحظات المتابعة</label>
          <textarea class="pv-c-notes" rows="2">${esc(c.followNotes || '')}</textarea>
          <div class="row-btns" style="margin-top:8px">
            <button type="button" class="small green" onclick="saveInlineCasePreviewData(this,'${esc(c.code)}')">💾 حفظ التعديل المباشر</button>
            <button type="button" class="small gray" onclick="togglePreviewPanel(this,'.pv-case-edit-panel')">إلغاء</button>
          </div>
        </div>
      </div>
    </div>

    <div class="pv-tab-panel" data-pv-panel="services" style="display:${selectedTab === 'services' ? 'block' : 'none'}">
      <div class="preview-section-card accent-purple">
        <div class="preview-section-head">
          <h4>🎯 الخدمات والتخصصات والأخصائيون</h4>
          <div class="row-btns compact-row">
            <button type="button" class="small teal" onclick="openNestedCaseServiceModal('${esc(c.code)}')">✏️ تعديل التوزيع هنا</button>
            <button type="button" class="small gray" onclick="closeModal('modalCase');editCase('${esc(c.code)}')">📝 النموذج الكامل</button>
          </div>
        </div>
        <div class="meta" style="margin-bottom:6px"><b>الخدمات المسجلة:</b> ${esc(c.services || '—')}</div>
        <div>${assignHtml}</div>
      </div>
    </div>

    <div class="pv-tab-panel" data-pv-panel="appts" style="display:${selectedTab === 'appts' ? 'block' : 'none'}">
      <div class="preview-section-card accent-blue">
        <div class="preview-section-head">
          <h4>🗓️ مواعيد الحالة المعتمدة (${rules.length})</h4>
          <div class="row-btns compact-row">
            <button type="button" class="small teal" onclick="openNestedCaseAppointmentModal('${esc(c.code)}','')">➕ إضافة موعد هنا</button>
            <button type="button" class="small gray" onclick="closeModal('modalCase');openCaseAppointmentsTab('${esc(c.code)}')">🗓️ صفحة الجدولة</button>
          </div>
        </div>
        ${rulesSectionHtml}
        ${schsSectionHtml}
      </div>
    </div>

    <div class="pv-tab-panel" data-pv-panel="gifts" style="display:${selectedTab === 'gifts' ? 'block' : 'none'}">
      <div class="preview-section-card accent-pink">
        <div class="preview-section-head">
          <h4>🎁 الهدية أو الواجبة للحالة (${gs.length})</h4>
          <button type="button" class="small pink" onclick="togglePreviewPanel(this,'.pv-gift-form-panel')">➕ إضافة / تعديل هدية أو واجبة</button>
        </div>
        ${giftsListHtml}
        <div class="inline-edit-panel pv-gift-form-panel" style="display:none">
          <input type="hidden" class="pv-g-prev-event" value="" />
          <div class="grid">
            <div>
              <label>المناسبة / مصدر الصرف</label>
              <select class="pv-g-event">
                <option value="CASE-DIRECT">🎁 صرف مباشر بالمركز / بدون مناسبة</option>
                ${visibleEvents.map((e) => `<option value="${esc(e.id)}">${esc(e.name)} (${esc(e.date)})</option>`).join('')}
              </select>
            </div>
            <div>
              <label>نوع الهدية / الواجبة</label>
              <select class="pv-g-type">
                <option>هدية عامة - شنطة قادرون</option>
                <option>لعبة تعليمية</option>
                <option>تيشيرت + كاب</option>
                <option>أدوات ثقافية</option>
                <option>شهادة تقدير + هدية</option>
                <option>واجبة / مستحق شهري</option>
                <option>أخرى</option>
              </select>
            </div>
            <div>
              <label>المقاس</label>
              <select class="pv-g-size">
                <option>لا يوجد</option><option>S</option><option>M</option><option>L</option><option>XL</option><option>XXL</option><option>أطفال</option>
              </select>
            </div>
            <div>
              <label>حالة استلام الهدية / الواجبة</label>
              <select class="pv-g-received">
                <option>نعم - استلم ✅</option>
                <option>لا - لم يستلم ❌</option>
              </select>
            </div>
            <div>
              <label>نوع الوجبة</label>
              <select class="pv-g-meal">
                <option>وجبة كاملة</option>
                <option>وجبة خفيفة</option>
                <option>وجبة خاصة</option>
                <option>لم يستلم</option>
              </select>
            </div>
            <div>
              <label>استلم وجبة؟</label>
              <select class="pv-g-meal-rec">
                <option>نعم - استلم ✅</option>
                <option>لا - لم يستلم ❌</option>
              </select>
            </div>
            <div><label>المستلم / التوقيع</label><input class="pv-g-signer" value="${esc(c.guardian || '')}" placeholder="ولي الأمر" /></div>
            <div><label>ملاحظات</label><input class="pv-g-notes" placeholder="تفاصيل إضافية..." /></div>
          </div>
          <div class="row-btns" style="margin-top:8px">
            <button type="button" class="small green" onclick="saveInlineCaseGift(this,'${esc(c.code)}')">💾 حفظ الهدية / الواجبة</button>
            <button type="button" class="small gray" onclick="togglePreviewPanel(this,'.pv-gift-form-panel')">إلغاء</button>
          </div>
        </div>
      </div>
    </div>

    <div class="pv-tab-panel" data-pv-panel="events" style="display:${selectedTab === 'events' ? 'block' : 'none'}">
      <div class="preview-section-card">
        <div class="preview-section-head">
          <h4>🎉 مشاركات المناسبات (${evs.length})</h4>
        </div>
        <div>${evs.length ? evs.map((e) => `<button type="button" class="link-chip" onclick="viewEventModal('${esc(e.eventId)}')">${esc(e.eventName)} (${esc(e.status)})</button>`).join(' ') : '<span class="muted-text">لا توجد مشاركات مناسبات مسجلة</span>'}</div>
      </div>
    </div>
  </div>`;
}

export function togglePreviewPanel(triggerEl, selector) {
  const scope = triggerEl?.closest('.preview-section-card, .schedule-rule-card') || document;
  const panel = scope.querySelector(selector);
  if (!panel) return;
  panel.style.display = panel.style.display === 'none' || !panel.style.display ? 'block' : 'none';
}

export function onPreviewRuleModeChange(selectEl) {
  const panel = selectEl?.closest('.pv-rule-edit-panel');
  if (!panel) return;
  const modeVal = selectEl.value;
  const isSingle = modeVal === 'custom' || modeVal === 'eval_followup';
  const daysWrap = panel.querySelector('.pv-rule-days-wrap');
  const singleWrap = panel.querySelector('.pv-rule-single-wrap');
  const startWrap = panel.querySelector('.pv-rule-range-start');
  const endWrap = panel.querySelector('.pv-rule-range-end');
  if (daysWrap) daysWrap.style.display = isSingle ? 'none' : 'block';
  if (singleWrap) singleWrap.style.display = isSingle ? 'block' : 'none';
  if (startWrap) startWrap.style.display = isSingle ? 'none' : 'block';
  if (endWrap) endWrap.style.display = modeVal === 'custom_range' ? 'block' : 'none';
}

export function savePreviewRuleInlineEdit(btn, ruleId, caseCode) {
  const panel = btn?.closest('.pv-rule-edit-panel');
  if (!panel) return;
  const errEl = panel.querySelector('.pv-rule-error');
  if (errEl) errEl.textContent = '';

  const modeRaw = panel.querySelector('.pv-rule-mode')?.value || 'recurring';
  const mode = modeRaw === 'custom_range' ? 'custom' : modeRaw;
  const customSpan = modeRaw === 'custom_range' ? 'date_range' : modeRaw === 'custom' ? 'single_date' : '';
  const daysOfWeek = [...panel.querySelectorAll('.pv-rule-day:checked')].map((el) => el.value);

  const res = updateCaseScheduleRuleInline(ruleId, {
    mode,
    customSpan,
    specialty: panel.querySelector('.pv-rule-specialty')?.value || '',
    staffId: panel.querySelector('.pv-rule-staff')?.value || '',
    status: panel.querySelector('.pv-rule-status')?.value || 'نشط 🔄',
    daysOfWeek,
    singleDate: panel.querySelector('.pv-rule-single-date')?.value || '',
    startDate: panel.querySelector('.pv-rule-start-date')?.value || '',
    endDate: panel.querySelector('.pv-rule-end-date')?.value || '',
    startTime: panel.querySelector('.pv-rule-start-time')?.value || '',
    endTime: panel.querySelector('.pv-rule-end-time')?.value || '',
    notes: panel.querySelector('.pv-rule-notes')?.value || '',
  });

  if (!res.ok) {
    if (errEl) errEl.textContent = `🚫 ${res.error}`;
    showToast(`🚫 ${res.error}`);
    return;
  }
  refreshOpenCasePreview(caseCode);
}

export function saveInlineCasePreviewData(btn, caseCode) {
  const panel = btn?.closest('.pv-case-edit-panel');
  const idx = state.cases.findIndex((c) => c.code === caseCode);
  if (!panel || idx < 0) return;

  const c = state.cases[idx];
  const name = (panel.querySelector('.pv-c-name')?.value || '').trim();
  const rawPhone = (panel.querySelector('.pv-c-phone')?.value || '').trim();
  const phone = normalizePhoneInput(rawPhone);
  const branch = normalizeBranchName(panel.querySelector('.pv-c-branch')?.value || c.branch);
  const status = panel.querySelector('.pv-c-status')?.value || c.status;
  let pathwayStage = panel.querySelector('.pv-c-pathway')?.value || c.pathwayStage;
  if (status === 'انهى برامجه') pathwayStage = 'أنهى البرنامج';

  if (!name) {
    showToast('⚠️ اكتب اسم الحالة أولاً');
    return;
  }
  if (rawPhone && state.appSettings?.autoValidate !== false && !/^01[0-9]{9}$/.test(phone)) {
    showToast('❌ رقم الهاتف يجب أن يكون 11 رقم ويبدأ بـ 01');
    return;
  }

  const todayIso = getTodayISO();
  const updated = {
    ...c,
    name,
    phone: phone || c.phone,
    branch,
    status,
    pathwayStage,
    diag: panel.querySelector('.pv-c-diag')?.value || c.diag,
    progress: panel.querySelector('.pv-c-progress')?.value || c.progress,
    nextFollow: panel.querySelector('.pv-c-nextfollow')?.value || '',
    plan: (panel.querySelector('.pv-c-plan')?.value || '').trim(),
    followNotes: (panel.querySelector('.pv-c-notes')?.value || '').trim(),
    updatedAt: new Date().toLocaleDateString('ar-EG'),
    updatedAtISO: todayIso,
    updatedAtMs: Date.now(),
  };

  state.cases[idx] = updated;
  state.attendance.forEach((a) => {
    if (a.caseCode === caseCode) {
      a.caseName = updated.name;
      a.casePhone = updated.phone;
    }
  });
  state.gifts.forEach((g) => {
    if (g.caseCode === caseCode) {
      g.caseName = updated.name;
      g.casePhone = updated.phone;
    }
  });
  state.schedules.forEach((s) => {
    if (s.caseCode === caseCode) {
      s.caseName = updated.name;
      s.branch = updated.branch;
    }
  });
  (state.caseSchedules || []).forEach((r) => {
    if (r.caseCode === caseCode) {
      r.caseName = updated.name;
      r.branch = updated.branch;
      r.updatedAtMs = Date.now();
    }
  });

  recordCaseHistory('تعديل مباشر من معاينة الحالة', updated);
  const saveRes = saveAll(true, ['cases', 'attendance', 'gifts', 'schedules', 'caseSchedules', 'caseArchive'], { force: true });
  refreshAllViews();
  refreshOpenCasePreview(caseCode);
  if (saveRes && saveRes.storageOk === false) {
    showToast('⚠️ تم التحديث في الذاكرة لكن التخزين المحلي ممتلئ — يوصى بتصدير JSON');
    return;
  }
  notifySaved(`التعديل المباشر للحالة (${updated.name})`);
}

export function prefillPreviewGiftEdit(btn, eventId, caseCode) {
  const card = btn?.closest('.preview-section-card');
  const panel = card?.querySelector('.pv-gift-form-panel');
  const g = state.gifts.find((x) => x.eventId === eventId && x.caseCode === caseCode);
  if (!panel || !g) return;
  panel.style.display = 'block';
  const set = (cls, val) => {
    const el = panel.querySelector(cls);
    if (el) el.value = val;
  };
  set('.pv-g-prev-event', g.eventId || 'CASE-DIRECT');
  set('.pv-g-event', g.eventId || 'CASE-DIRECT');
  set('.pv-g-type', g.giftType || 'هدية عامة - شنطة قادرون');
  set('.pv-g-size', g.giftSize || 'لا يوجد');
  set('.pv-g-received', g.giftReceived || 'نعم - استلم ✅');
  set('.pv-g-meal', g.mealType || 'لم يستلم');
  set('.pv-g-meal-rec', g.mealReceived || 'لا - لم يستلم ❌');
  set('.pv-g-signer', g.signer || '');
  set('.pv-g-notes', g.notes || '');
}

export function saveInlineCaseGift(btn, caseCode) {
  const panel = btn?.closest('.pv-gift-form-panel');
  if (!panel || !caseCode) return;
  const payload = {
    prevEventId: panel.querySelector('.pv-g-prev-event')?.value || '',
    eventId: panel.querySelector('.pv-g-event')?.value || 'CASE-DIRECT',
    caseCode,
    giftType: panel.querySelector('.pv-g-type')?.value || 'هدية عامة - شنطة قادرون',
    giftSize: panel.querySelector('.pv-g-size')?.value || 'لا يوجد',
    giftReceived: panel.querySelector('.pv-g-received')?.value || 'نعم - استلم ✅',
    mealType: panel.querySelector('.pv-g-meal')?.value || 'لم يستلم',
    mealReceived: panel.querySelector('.pv-g-meal-rec')?.value || 'لا - لم يستلم ❌',
    signer: panel.querySelector('.pv-g-signer')?.value || '',
    notes: panel.querySelector('.pv-g-notes')?.value || '',
  };
  if (typeof window.addGift === 'function') {
    window.addGift(payload);
  }
  refreshOpenCasePreview(caseCode);
}

export function saveCaseFormGift() {
  const activeCode = state.editingCaseCode || '';
  if (activeCode) {
    if (typeof window.addGift === 'function') {
      window.addGift({ caseCode: activeCode });
    }
    return;
  }

  const evId = document.getElementById('caseGiftEvent')?.value || 'CASE-DIRECT';
  const ev = evId === 'CASE-DIRECT' ? null : state.events.find((e) => e.id === evId);
  const pendingRec = {
    eventId: ev ? ev.id : 'CASE-DIRECT',
    eventName: ev ? ev.name : 'صرف مباشر بالمركز / متابعة الحالة',
    eventDate: ev ? ev.date : getTodayISO(),
    giftType: document.getElementById('caseGiftType')?.value || 'هدية عامة - شنطة قادرون',
    giftSize: document.getElementById('caseGiftSize')?.value || 'لا يوجد',
    giftReceived: document.getElementById('caseGiftReceived')?.value || 'نعم - استلم ✅',
    mealType: document.getElementById('caseMealType')?.value || 'لم يستلم',
    mealReceived: document.getElementById('caseMealReceived')?.value || 'لا - لم يستلم ❌',
    signer: (document.getElementById('caseGiftSigner')?.value || '').trim() || 'ولي الأمر',
    notes: (document.getElementById('caseGiftNotes')?.value || '').trim(),
    time: `${new Date().toLocaleDateString('ar-EG')} ${new Date().toLocaleTimeString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
    })}`,
    isoDate: getTodayISO(),
  };

  state.pendingCaseGifts = Array.isArray(state.pendingCaseGifts) ? state.pendingCaseGifts : [];
  const pIdx = state.pendingCaseGifts.findIndex((g) => g.eventId === pendingRec.eventId);
  if (pIdx >= 0) state.pendingCaseGifts[pIdx] = pendingRec;
  else state.pendingCaseGifts.unshift(pendingRec);

  const listEl = document.getElementById('caseGiftsList');
  if (listEl) {
    listEl.innerHTML = state.pendingCaseGifts
      .map(
        (g) => `<div class="case-card"><span class="badge badge-yellow">قيد الحفظ مع الحالة</span> <b>${esc(g.giftType)}</b> (${esc(g.giftReceived)}) · 🍱 ${esc(g.mealType)} (${esc(g.mealReceived)})</div>`
      )
      .join('');
  }
  showToast('🎁 تم تجهيز الهدية أو الواجبة وستُحفظ تلقائياً عند حفظ ملف الحالة');
}

export function refreshOpenCasePreview(targetCode = null) {
  const modalEl = document.getElementById('modalCase');
  const modalOpen = modalEl?.classList.contains('open');
  const activeCode = targetCode || state.currentModalCase?.code || '';
  if (!activeCode) return;
  const c = state.cases.find((x) => x.code === activeCode);
  if (!c) return;

  const previewBox = document.getElementById('casePreviewBox');
  const contentEl = document.getElementById('modalCaseContent');
  const prevModalTab = contentEl?.querySelector('.case-preview-stack')?.getAttribute('data-active-pv-tab') || 'basic';
  const prevBoxTab = previewBox?.querySelector('.case-preview-stack')?.getAttribute('data-active-pv-tab') || prevModalTab || 'basic';

  if (previewBox && (targetCode || previewBox.querySelector('.case-preview-stack'))) {
    previewBox.innerHTML = buildCaseHtml(c, prevBoxTab);
  }
  if (modalOpen && state.currentModalCase?.code === activeCode) {
    state.currentModalCase = c;
    if (contentEl) contentEl.innerHTML = buildCaseHtml(c, prevModalTab);
    const titleEl = document.getElementById('modalDetailTitle');
    if (titleEl) titleEl.textContent = `📁 ملف الحالة: ${c.name}`;
  }
}

export function buildCaseWhatsappText(c) {
  return (
    `ملف الحالة - قادرون باختلاف\n` +
    `كود: ${c.code}\n` +
    `الاسم: ${c.name}\n` +
    `القومي: ${c.national || ''}\n` +
    `ولي الأمر: ${c.guardian || ''}\n` +
    `الفرع: ${c.branch || ''}\n` +
    `المسار: ${c.pathwayStage || 'حجز كشف وتقيم'}\n` +
    `طبيعة الحالة: ${c.status}\n` +
    `التشخيص: ${c.diag}\n` +
    `الخدمات: ${c.services || ''}\n` +
    `${COPYRIGHT_TEXT}`
  );
}

export function openNestedCaseServiceModal(caseCode) {
  const c = (state.cases || []).find((x) => x.code === caseCode);
  if (!c) return;
  const specialties = getSpecialtiesList();
  const visibleStaff = dedupByKey(filterByBranchAccess(state.staff), (s) => s.id);
  const currentServices = new Set(
    String(c.services || '')
      .split(/\s*-\s*|[،,+|]+/)
      .map((x) => x.trim())
      .filter(Boolean)
  );
  const assignMap = new Map((c.assignments || []).map((a) => [a.specialty, a]));
  const layerId = `nestedServiceModal_${Date.now()}`;

  const rowsHtml = specialties
    .map((sp) => {
      const assign = assignMap.get(sp);
      const isChecked = currentServices.has(sp) || Boolean(assign);
      const selectedStaffId = assign?.staffId || '';
      return `<div class="case-card" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:8px;margin:0;cursor:pointer;font-weight:700">
          <input type="checkbox" class="nested-sp-chk" value="${esc(sp)}" ${isChecked ? 'checked' : ''} />
          <span>🎯 ${esc(sp)}</span>
        </label>
        <div style="min-width:220px;flex:1;max-width:340px">
          <select class="nested-sp-staff" data-sp="${esc(sp)}">
            <option value="">— اختر الأخصائي المسؤول —</option>
            ${visibleStaff
              .map(
                (st) =>
                  `<option value="${esc(st.id)}" ${selectedStaffId === st.id ? 'selected' : ''}>${esc(st.name)} (${esc(st.role)} · ${esc(st.branch)})</option>`
              )
              .join('')}
          </select>
        </div>
      </div>`;
    })
    .join('');

  const html = `
    <div id="${esc(layerId)}_body" class="fs-modal-tabs-stack">
      <div class="preview-section-card accent-purple">
        <div class="preview-section-head">
          <h4>🎯 تعديل توزيع الخدمات والأخصائيين — ${esc(c.name)} (${esc(c.code)})</h4>
        </div>
        <div class="grid" style="margin-bottom:10px">
          <div>
            <label>مسار الحالة الحالي</label>
            <select id="${esc(layerId)}_pathway">
              ${CASE_PATHWAY_STAGES.map((p) => `<option value="${esc(p)}" ${(c.pathwayStage || CASE_PATHWAY_STAGES[0]) === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label>الفرع</label>
            <input value="${esc(c.branch || '')}" disabled />
          </div>
        </div>
        ${rowsHtml}
        <div class="row-btns" style="margin-top:12px">
          <button type="button" class="small green" onclick="submitNestedCaseServices('${esc(layerId)}','${esc(c.code)}')">💾 حفظ التوزيع والأخصائيين</button>
          <button type="button" class="small gray" onclick="closeModal('${esc(layerId)}')">✕ إلغاء</button>
        </div>
      </div>
    </div>
  `;

  openNestedFullscreenModal({
    id: layerId,
    title: `🎯 تعديل خدمات وأخصائيي: ${c.name}`,
    html,
    showWa: false,
    onSave: () => submitNestedCaseServices(layerId, c.code),
    saveLabel: '💾 حفظ التوزيع',
  });
}

export function submitNestedCaseServices(layerId, caseCode) {
  const wrap = document.getElementById(`${layerId}_body`);
  const idx = (state.cases || []).findIndex((c) => c.code === caseCode);
  if (!wrap || idx < 0) return;

  const assignments = [];
  const servicesList = [];
  wrap.querySelectorAll('.nested-sp-chk').forEach((chk) => {
    const sp = chk.value;
    const sel = [...wrap.querySelectorAll('.nested-sp-staff')].find((s) => s.getAttribute('data-sp') === sp);
    const staffId = sel?.value || '';
    if (chk.checked || staffId) {
      servicesList.push(sp);
      const st = staffId ? state.staff.find((x) => x.id === staffId) : null;
      assignments.push({
        specialty: sp,
        staffId: st?.id || '',
        staffName: st?.name || '',
      });
    }
  });

  const c = state.cases[idx];
  const pathwayVal = document.getElementById(`${layerId}_pathway`)?.value || c.pathwayStage || CASE_PATHWAY_STAGES[0];
  const updated = {
    ...c,
    pathwayStage: pathwayVal,
    services: [...new Set(servicesList)].join(' - '),
    assignments: dedupByKey(assignments, (a) => a.specialty),
    updatedAt: new Date().toLocaleDateString('ar-EG'),
    updatedAtISO: getTodayISO(),
    updatedAtMs: Date.now(),
  };
  state.cases[idx] = updated;
  recordCaseHistory('تعديل التوزيع والتخصصات من النافذة الفرعية', updated);
  saveAll(true, ['cases', 'caseArchive'], { force: true });
  refreshAllViews();
  refreshOpenCasePreview(caseCode);
  closeModal(layerId);
  notifySaved(`توزيع خدمات الحالة (${updated.name})`);
}

export function toggleNestedApptMode(layerId) {
  const wrap = document.getElementById(`${layerId}_body`);
  if (!wrap) return;
  const modeVal = wrap.querySelector('.nested-appt-mode')?.value || 'recurring';
  const isSingle = modeVal === 'custom' || modeVal === 'eval_followup';
  const isRange = modeVal === 'custom_range';
  const isEval = modeVal === 'eval_followup';

  const daysWrap = wrap.querySelector('.nested-appt-days-wrap');
  const singleWrap = wrap.querySelector('.nested-appt-single-wrap');
  const startWrap = wrap.querySelector('.nested-appt-start-wrap');
  const endWrap = wrap.querySelector('.nested-appt-end-wrap');
  const evalWrap = wrap.querySelector('.nested-appt-eval-wrap');

  if (daysWrap) daysWrap.style.display = isSingle ? 'none' : 'block';
  if (singleWrap) singleWrap.style.display = isSingle ? 'block' : 'none';
  if (startWrap) startWrap.style.display = isSingle ? 'none' : 'block';
  if (endWrap) endWrap.style.display = isRange ? 'block' : 'none';
  if (evalWrap) evalWrap.style.display = isEval ? 'block' : 'none';
}

export function openNestedCaseAppointmentModal(caseCode, ruleId = '') {
  const c = (state.cases || []).find((x) => x.code === caseCode);
  if (!c) return;
  const existingRule = ruleId ? (state.caseSchedules || []).find((r) => r.id === ruleId) : null;
  const layerId = `nestedApptModal_${Date.now()}`;
  const specialties = getSpecialtiesList();
  const visibleStaff = dedupByKey(filterByBranchAccess(state.staff), (s) => s.id);
  const today = getTodayISO();

  let modeValue = 'recurring';
  if (existingRule) {
    if (existingRule.mode === 'custom' && existingRule.customSpan === 'date_range') modeValue = 'custom_range';
    else if (existingRule.mode === 'custom_range') modeValue = 'custom_range';
    else if (existingRule.mode === 'single') modeValue = 'custom';
    else modeValue = existingRule.mode || 'recurring';
  }
  const defaultSp = existingRule?.specialty || c.assignments?.[0]?.specialty || specialties[0] || '';
  const defaultStaffId =
    existingRule?.staffId ||
    c.assignments?.find((a) => a.specialty === defaultSp)?.staffId ||
    c.assignments?.[0]?.staffId ||
    '';
  const selectedDays = new Set(existingRule?.daysOfWeek || []);

  const html = `
    <div id="${esc(layerId)}_body" class="fs-modal-tabs-stack">
      <div class="preview-section-card accent-blue">
        <div class="preview-section-head">
          <h4>${existingRule ? '✏️ تعديل خطة موعد' : '➕ إضافة / جدولة موعد جديد'} — ${esc(c.name)} (${esc(c.code)})</h4>
        </div>
        <div class="grid">
          <div>
            <label>الخدمة / التخصص</label>
            <select class="nested-appt-specialty">
              ${specialties.map((sp) => `<option value="${esc(sp)}" ${sp === defaultSp ? 'selected' : ''}>${esc(sp)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label>الأخصائي المسؤول</label>
            <select class="nested-appt-staff">
              <option value="">— اختر الأخصائي —</option>
              ${visibleStaff
                .map(
                  (st) =>
                    `<option value="${esc(st.id)}" ${st.id === defaultStaffId ? 'selected' : ''}>${esc(st.name)} (${esc(st.branch)})</option>`
                )
                .join('')}
            </select>
          </div>
          <div>
            <label>نوع الجدولة</label>
            <select class="nested-appt-mode" onchange="toggleNestedApptMode('${esc(layerId)}')">
              <option value="recurring" ${modeValue === 'recurring' ? 'selected' : ''}>دائم أسبوعياً 🔄</option>
              <option value="custom" ${modeValue === 'custom' ? 'selected' : ''}>موعد يوم مخصص 📌</option>
              <option value="custom_range" ${modeValue === 'custom_range' ? 'selected' : ''}>فترة محددة 📆</option>
              <option value="eval_followup" ${modeValue === 'eval_followup' ? 'selected' : ''}>تقييم / متابعة 📋</option>
            </select>
          </div>
          <div class="nested-appt-eval-wrap" style="display:${modeValue === 'eval_followup' ? 'block' : 'none'}">
            <label>نوع التقييم</label>
            <select class="nested-appt-evalkind">
              <option value="تقييم أولي" ${(existingRule?.evalKind || 'تقييم أولي') === 'تقييم أولي' ? 'selected' : ''}>تقييم أولي</option>
              <option value="متابعة دورية" ${existingRule?.evalKind === 'متابعة دورية' ? 'selected' : ''}>متابعة دورية</option>
            </select>
          </div>
          <div>
            <label>الحالة</label>
            <select class="nested-appt-status">
              <option value="نشط 🔄" ${(existingRule?.status || 'نشط 🔄') === 'نشط 🔄' ? 'selected' : ''}>نشط 🔄</option>
              <option value="موقوف مؤقتاً ⏸️" ${existingRule?.status === 'موقوف مؤقتاً ⏸️' ? 'selected' : ''}>موقوف مؤقتاً ⏸️</option>
            </select>
          </div>
          <div>
            <label>من الساعة</label>
            <input type="time" class="nested-appt-start" value="${esc(existingRule?.startTime || '10:00')}" />
          </div>
          <div>
            <label>إلى الساعة</label>
            <input type="time" class="nested-appt-end" value="${esc(existingRule?.endTime || '10:45')}" />
          </div>
          <div class="nested-appt-single-wrap" style="display:${modeValue === 'custom' || modeValue === 'eval_followup' ? 'block' : 'none'}">
            <label>تاريخ الموعد</label>
            <input type="date" class="nested-appt-single-date" value="${esc(existingRule?.singleDate || today)}" />
          </div>
          <div class="nested-appt-start-wrap" style="display:${modeValue === 'custom' || modeValue === 'eval_followup' ? 'none' : 'block'}">
            <label>تاريخ البداية</label>
            <input type="date" class="nested-appt-start-date" value="${esc(existingRule?.startDate || today)}" />
          </div>
          <div class="nested-appt-end-wrap" style="display:${modeValue === 'custom_range' ? 'block' : 'none'}">
            <label>تاريخ النهاية</label>
            <input type="date" class="nested-appt-end-date" value="${esc(existingRule?.endDate || '')}" />
          </div>
        </div>

        <div class="nested-appt-days-wrap" style="margin-top:10px;display:${modeValue === 'custom' || modeValue === 'eval_followup' ? 'none' : 'block'}">
          <label>أيام الأسبوع المعتمدة</label>
          <div class="weekday-chips">
            ${WORK_DAYS_LIST.map(
              (d) =>
                `<label class="weekday-chip"><input type="checkbox" class="nested-appt-day" value="${esc(d)}" ${selectedDays.has(d) ? 'checked' : ''} /><span>${esc(d)}</span></label>`
            ).join('')}
          </div>
        </div>

        <label style="margin-top:8px">ملاحظات الموعد</label>
        <input class="nested-appt-notes" value="${esc(existingRule?.notes || '')}" placeholder="تفاصيل إضافية أو تعليمات للأخصائي..." />

        <div id="${esc(layerId)}_err" class="muted-text" style="color:var(--accent-red,#dc2626);font-weight:700;margin-top:8px"></div>

        <div class="row-btns" style="margin-top:12px">
          <button type="button" class="small green" onclick="submitNestedCaseAppointment('${esc(layerId)}','${esc(c.code)}','${esc(existingRule?.id || '')}')">💾 حفظ الموعد والمزامنة الفورية</button>
          <button type="button" class="small gray" onclick="closeModal('${esc(layerId)}')">✕ إلغاء</button>
        </div>
      </div>
    </div>
  `;

  openNestedFullscreenModal({
    id: layerId,
    title: existingRule ? `✏️ تعديل موعد (${c.name})` : `🗓️ إضافة موعد (${c.name})`,
    html,
    showWa: false,
    onSave: () => submitNestedCaseAppointment(layerId, c.code, existingRule?.id || ''),
    saveLabel: '💾 حفظ الموعد',
  });
}

export function submitNestedCaseAppointment(layerId, caseCode, ruleId = '') {
  const wrap = document.getElementById(`${layerId}_body`);
  const errEl = document.getElementById(`${layerId}_err`);
  if (!wrap) return;
  if (errEl) errEl.textContent = '';

  const modeRaw = wrap.querySelector('.nested-appt-mode')?.value || 'recurring';
  const mode = modeRaw === 'custom_range' ? 'custom' : modeRaw;
  const customSpan = modeRaw === 'custom_range' ? 'date_range' : modeRaw === 'custom' ? 'single_date' : '';
  const daysOfWeek = [...wrap.querySelectorAll('.nested-appt-day:checked')].map((el) => el.value);

  const res = saveNestedCaseAppointmentRule({
    caseCode,
    ruleId,
    specialty: wrap.querySelector('.nested-appt-specialty')?.value || '',
    staffId: wrap.querySelector('.nested-appt-staff')?.value || '',
    mode,
    customSpan,
    evalKind: wrap.querySelector('.nested-appt-evalkind')?.value || 'تقييم أولي',
    status: wrap.querySelector('.nested-appt-status')?.value || 'نشط 🔄',
    daysOfWeek,
    singleDate: wrap.querySelector('.nested-appt-single-date')?.value || '',
    startDate: wrap.querySelector('.nested-appt-start-date')?.value || '',
    endDate: wrap.querySelector('.nested-appt-end-date')?.value || '',
    startTime: wrap.querySelector('.nested-appt-start')?.value || '',
    endTime: wrap.querySelector('.nested-appt-end')?.value || '',
    notes: wrap.querySelector('.nested-appt-notes')?.value || '',
  });

  if (!res.ok) {
    if (errEl) errEl.textContent = `🚫 ${res.error}`;
    showToast(`🚫 ${res.error}`, 4000);
    return;
  }

  refreshOpenCasePreview(caseCode);
  closeModal(layerId);
}

export function viewCase(code) {
  const c = state.cases.find((x) => x.code === code);
  if (!c) return;
  state.currentModalCase = c;
  const txt = buildCaseHtml(c);
  const printBody = buildCasePrintHtml(c);
  const previewEl = document.getElementById('casePreviewBox');
  if (previewEl) previewEl.innerHTML = txt;

  configureModalActions({
    title: `📁 ملف الحالة: ${c.name}`,
    html: txt,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><hr>${printBody}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: Boolean(c.phone),
    waPhone: c.phone || '',
    waText: buildCaseWhatsappText(c),
    callPhone: c.phone || '',
    editLabel: '✏️ تعديل مباشر',
    saveLabel: '💾 حفظ',
    keepOpenOnEdit: true,
    onEdit: () => {
      const contentEl = document.getElementById('modalCaseContent');
      const stack = contentEl?.querySelector('.case-preview-stack');
      if (stack) {
        const basicBtn = stack.querySelector('.pv-tab-btn[data-pv-tab="basic"]');
        if (basicBtn) switchCasePreviewTab(basicBtn, 'basic');
        const panel = stack.querySelector('.pv-case-edit-panel');
        if (panel) {
          panel.style.display = 'block';
          panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          return;
        }
      }
      closeModal('modalCase');
      editCase(c.code);
    },
    onSave: () => {
      const contentEl = document.getElementById('modalCaseContent');
      const panel = contentEl?.querySelector('.pv-case-edit-panel');
      if (panel && panel.style.display !== 'none') {
        const saveBtn = panel.querySelector('button.green');
        if (saveBtn) {
          saveInlineCasePreviewData(saveBtn, c.code);
          return;
        }
      }
      const basicBtn = contentEl?.querySelector('.pv-tab-btn[data-pv-tab="basic"]');
      if (basicBtn) switchCasePreviewTab(basicBtn, 'basic');
      if (panel) {
        panel.style.display = 'block';
        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        showToast('✏️ عدّل البيانات في النموذج المباشر ثم اضغط حفظ');
      }
    },
  });
}

export function printSingleCase(c) {
  const html = `
    <div style="text-align:center;border-bottom:2px solid #0f766e;padding-bottom:10px;margin-bottom:14px">
      <h2 style="margin:0;color:#0f766e">${esc(ORG_TITLE)}</h2>
      <p style="margin:4px 0">ملف الحالة الكامل</p>
    </div>
    <div style="line-height:1.9">${buildCasePrintHtml(c)}</div>
    <hr style="margin-top:20px">
    <div style="text-align:center;font-size:12px;color:#334155"><b>${esc(COPYRIGHT_TEXT)}</b></div>
  `;
  printHtmlContent(html);
}

export function printModalCase() {
  if (state.currentModalCase) {
    printSingleCase(state.currentModalCase);
  } else if (state.currentModalPrintHtml) {
    printHtmlContent(state.currentModalPrintHtml);
  } else if (typeof window.printReport === 'function') {
    window.printReport();
  }
}

export function copyModalCase() {
  const txt = document.getElementById('modalCaseContent')?.innerText || '';
  if (!txt) return;
  safeCopyText(txt, '✅ تم نسخ التفاصيل');
}

export function whatsappCase(c) {
  openDirectWhatsApp(c.phone || '', buildCaseWhatsappText(c));
}

export function whatsappModalCase() {
  if (state.currentModalCase) {
    whatsappCase(state.currentModalCase);
  } else if (state.currentModalActions?.waPhone) {
    openDirectWhatsApp(state.currentModalActions.waPhone, state.currentModalActions.waText || '');
  } else {
    showToast('ℹ️ هذا السجل غير مرتبط برقم واتساب مباشر');
  }
}

export function whatsappCaseByCode(code) {
  const c = state.cases.find((x) => x.code === code);
  if (c) whatsappCase(c);
}

export function printCasePreview() {
  const activeCode =
    document.querySelector('#casePreviewBox .case-preview-stack')?.getAttribute('data-case-code') ||
    state.currentModalCase?.code ||
    '';
  const c = activeCode ? state.cases.find((x) => x.code === activeCode) : null;
  if (c) {
    printSingleCase(c);
    return;
  }
  const content = document.getElementById('casePreviewBox')?.innerHTML || '';
  printHtmlContent(
    `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><hr>${content}<hr><div style="text-align:center"><b>${esc(COPYRIGHT_TEXT)}</b></div>`
  );
}

export function registerCasesGlobals() {
  Object.assign(window, {
    showCaseTab,
    updateStatusNote,
    renderSpecialtyBoxesAndAssignments,
    renderInlineCaseServiceCards,
    getCaseAssignmentsFromUI,
    syncServiceToAssignmentRow,
    syncAssignmentRowToServices,
    addCustomSpecialty,
    toggleCaseSpecialtyChip,
    selectAllOfficialSpecialties,
    openSpecialtyModal,
    addCustomField,
    addPresetCustom,
    delCustom,
    clearCaseForm,
    setPathwayStageShortcut,
    saveCase,
    saveCaseAndScheduleService,
    renderCases,
    openStatModal,
    callCase,
    deleteCase,
    confirmSafeDeleteCase,
    deleteFilteredCases,
    editCase,
    viewCase,
    openNestedCaseServiceModal,
    submitNestedCaseServices,
    toggleNestedApptMode,
    openNestedCaseAppointmentModal,
    submitNestedCaseAppointment,
    switchCasePreviewTab,
    togglePreviewPanel,
    onPreviewRuleModeChange,
    savePreviewRuleInlineEdit,
    saveInlineCasePreviewData,
    prefillPreviewGiftEdit,
    saveInlineCaseGift,
    saveCaseFormGift,
    refreshOpenCasePreview,
    printModalCase,
    copyModalCase,
    whatsappModalCase,
    whatsappCaseByCode,
    printCasePreview,
  });
}
