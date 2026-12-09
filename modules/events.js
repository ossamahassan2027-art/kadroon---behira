import {
  APP_NAME,
  COPYRIGHT_TEXT,
  ORG_TITLE,
  getTodayISO,
  normalizeBranchName,
} from '../config/branches-and-cloud.js';
import { exportWorkbookXlsx, normalizeArabicDigits, safeCopyText } from '../core/arabic-utils.js';
import {
  getPaginatedSlice,
  observePaginationSentinels,
  registerPaginationRender,
  renderPaginationControlsHtml,
} from '../core/pagination.js';
import {
  configureModalActions,
  esc,
  filterByBranchAccess,
  getRestrictedBranch,
  getSpecialtiesList,
  notifyExported,
  notifySaved,
  openDirectWhatsApp,
  recordExportHistory,
  refreshAllViews,
  saveAll,
  showToast,
  state,
  trackDeletionTombstone,
} from '../core/state-and-storage.js';

export function showPrepPhase(p) {
  state.currentPrepPhase = p;
  ['btn-prep-before', 'btn-prep-during', 'btn-prep-after'].forEach((b) => {
    const btn = document.getElementById(b);
    if (btn) btn.classList.remove('active');
  });
  const active = document.getElementById(`btn-prep-${p}`);
  if (active) active.classList.add('active');
  renderEventPrep();
}

export function addEventCustom() {
  const nEl = document.getElementById('evCustomName');
  const vEl = document.getElementById('evCustomValue');
  const n = (nEl?.value || '').trim();
  const v = (vEl?.value || '').trim();
  if (!n) {
    showToast('⚠️ اكتب اسم الحقل أولاً');
    return;
  }
  state.currentEventCustom.push({ name: n, value: v });
  if (nEl) nEl.value = '';
  if (vEl) vEl.value = '';
  renderEventCustom();
}

export function addPresetEventCustom(n, v) {
  state.currentEventCustom.push({ name: n, value: v });
  renderEventCustom();
}

export function delEventCustom(i) {
  state.currentEventCustom.splice(i, 1);
  renderEventCustom();
}

export function renderEventCustom() {
  const el = document.getElementById('eventCustomList');
  if (!el) return;
  el.innerHTML = state.currentEventCustom
    .map(
      (f, i) =>
        `<div class="case-card"><b>${esc(f.name)}:</b> ${esc(f.value)} <button type="button" class="small red" onclick="delEventCustom(${i})">حذف</button></div>`
    )
    .join('');
}

export function addEvent() {
  const name = (document.getElementById('evName')?.value || '').trim();
  const date = document.getElementById('evDate')?.value || '';
  const restricted = getRestrictedBranch();
  const branch = restricted || normalizeBranchName(document.getElementById('evBranch')?.value || 'الابعاديه');
  const type = document.getElementById('evType')?.value || 'احتفالية';
  const desc = (document.getElementById('evDesc')?.value || '').trim();
  const partners = (document.getElementById('evPartners')?.value || '').trim();
  const target = normalizeArabicDigits(document.getElementById('evTarget')?.value || '').trim();
  const t1 = document.getElementById('evTimeStart')?.value || '';
  const t2 = document.getElementById('evTimeEnd')?.value || '';
  const err = document.getElementById('evError');
  if (err) err.textContent = '';

  if (!name || !date) {
    if (err) err.textContent = '❌ لازم اسم المناسبة وتاريخها';
    return;
  }

  const ev = {
    id: `EV-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name,
    date,
    branch,
    type,
    desc,
    partners,
    target: target || '',
    timeStart: t1,
    timeEnd: t2,
    custom: [...state.currentEventCustom],
    prep: {
      before: [
        'تجهيز القاعة والكراسي',
        'تأكيد القافلة الطبية',
        'تأكيد الثقافة والمكتبة',
        'طباعة كشف الحضور',
        'تجهيز الهدايا والوجبات',
      ].map((t) => ({ text: t, done: false })),
      during: [
        'استقبال الحالات وتسجيل الحضور',
        'بدء القافلة الطبية',
        'بدء الفقرات الثقافية',
        'توزيع الهدايا والوجبات',
        'توثيق بالصور والفيديو',
      ].map((t) => ({ text: t, done: false })),
      after: [
        'حصر الحضور والغياب',
        'حصر الهدايا المتبقية',
        'كتابة تقرير المناسبة',
        'إرسال التقرير للمديرية',
        'تنظيف القاعة',
      ].map((t) => ({ text: t, done: false })),
    },
    created: new Date().toLocaleDateString('ar-EG'),
    isoDate: getTodayISO(),
    updatedAtMs: Date.now(),
  };

  state.events.unshift(ev);
  state.currentEventCustom = [];
  renderEventCustom();
  saveAll(true, ['events'], { force: true });
  updateSelects(ev.id);
  refreshAllViews();
  ['evName', 'evDesc', 'evPartners', 'evTarget'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  notifySaved(`المناسبة (${name})`);
}

export function viewEventModal(id) {
  const e = state.events.find((x) => x.id === id);
  if (!e) return;
  state.currentModalCase = null;
  const att = state.attendance.filter((a) => a.eventId === e.id);
  const giftList = state.gifts.filter((g) => g.eventId === e.id);
  const html = `
    <div class="fs-modal-tabs-stack" data-active-pv-tab="details">
      <div class="preview-section-card accent-purple" style="padding:10px 12px">
        <div class="preview-section-head" style="border-bottom:0;margin-bottom:4px;padding-bottom:0">
          <div>
            <h4 style="margin-bottom:4px">🎉 ${esc(e.name)} <span class="badge badge-purple">${esc(e.type)}</span></h4>
            <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
              <span class="badge badge-blue">📅 ${esc(e.date)}</span>
              <button type="button" class="link-chip" onclick="openBranchModal('${esc(e.branch)}')">🏢 ${esc(e.branch)}</button>
            </div>
          </div>
        </div>
        <div class="tabs-inner pv-tabs-bar" style="margin:10px 0 0">
          <button type="button" class="pv-tab-btn active" data-pv-tab="details" onclick="switchFullscreenModalTab(this,'details')">🎉 التفاصيل</button>
          <button type="button" class="pv-tab-btn" data-pv-tab="attendance" onclick="switchFullscreenModalTab(this,'attendance')">✅ الحضور (${att.length})</button>
          <button type="button" class="pv-tab-btn" data-pv-tab="gifts" onclick="switchFullscreenModalTab(this,'gifts')">🎁 الهدايا والوجبات (${giftList.length})</button>
        </div>
      </div>

      <div class="pv-tab-panel" data-pv-panel="details" style="display:block">
        <div class="preview-section-card accent-teal">
          <div class="preview-section-head"><h4>📋 بطاقة المناسبة</h4></div>
          <div class="preview-kv-grid">
            <div class="preview-kv-item"><b>التاريخ</b>${esc(e.date)}</div>
            <div class="preview-kv-item"><b>التوقيت</b>${esc(e.timeStart || '—')} — ${esc(e.timeEnd || '—')}</div>
            <div class="preview-kv-item"><b>المستهدف</b>${esc(e.target || '—')}</div>
            <div class="preview-kv-item"><b>الشركاء والجهات</b>${esc(e.partners || '—')}</div>
            <div class="preview-kv-item"><b>الوصف</b>${esc(e.desc || '—')}</div>
            <div class="preview-kv-item"><b>حقول مخصصة</b>${esc((e.custom || []).map((f) => `${f.name}: ${f.value}`).join(' | ') || 'لا يوجد')}</div>
          </div>
        </div>
      </div>

      <div class="pv-tab-panel" data-pv-panel="attendance" style="display:none">
        <div class="preview-section-card accent-blue">
          <div class="preview-section-head"><h4>✅ المسجلون في الحضور والموافقات (${att.length})</h4></div>
          ${
            att.length
              ? att
                  .map(
                    (a) =>
                      `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewCase('${esc(a.caseCode)}')">${esc(a.caseName)} (${esc(a.caseCode)})</button> <span class="badge badge-green">${esc(a.status)}</span></div>`
                  )
                  .join('')
              : '<p class="muted-text">لا توجد موافقات حضور مسجلة لهذه المناسبة حتى الآن.</p>'
          }
        </div>
      </div>

      <div class="pv-tab-panel" data-pv-panel="gifts" style="display:none">
        <div class="preview-section-card accent-pink">
          <div class="preview-section-head"><h4>🎁 توزيع الهدايا والوجبات (${giftList.length})</h4></div>
          ${
            giftList.length
              ? giftList
                  .map(
                    (g) =>
                      `<div class="case-card"><button type="button" class="link-name-btn" onclick="viewCase('${esc(g.caseCode)}')">${esc(g.caseName)}</button> <span class="badge badge-yellow">${esc(g.giftReceived)}</span><div class="meta">🎁 ${esc(g.giftType)} · 🍱 ${esc(g.mealType)} (${esc(g.mealReceived)})</div></div>`
                  )
                  .join('')
              : '<p class="muted-text">لا توجد عمليات توزيع هدايا أو وجبات مسجلة لهذه المناسبة.</p>'
          }
        </div>
      </div>
    </div>
  `;

  configureModalActions({
    title: `🎉 مناسبة: ${e.name}`,
    html,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><h3>🎉 ${esc(e.name)}</h3><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: false,
    onEdit: () => {
      if (typeof window.showMainTab === 'function') window.showMainTab('sec-events');
      selectEventForAttendance(e.id);
    },
  });
}

export function renderEvents() {
  registerPaginationRender('events', renderEvents);
  const visibleEvents = filterByBranchAccess(state.events);
  const countEl = document.getElementById('eventsCount');
  if (countEl) countEl.textContent = String(visibleEvents.length);

  const listEl = document.getElementById('eventsList');
  if (!listEl) return;

  const slice = getPaginatedSlice('events', visibleEvents, `events|${visibleEvents.length}`);

  const cardsHtml =
    slice.visibleItems
      .map((e) => {
        const att = state.attendance.filter((a) => a.eventId === e.id);
        const ok = att.filter((a) => (a.status || '').includes('موافق')).length;
        const giftC = state.gifts.filter((g) => g.eventId === e.id).length;
        let totalPrep = 0;
        let donePrep = 0;
        ['before', 'during', 'after'].forEach((ph) => {
          ((e.prep && e.prep[ph]) || []).forEach((x) => {
            totalPrep++;
            if (x.done) donePrep++;
          });
        });
        const prepPct = totalPrep ? Math.round((donePrep / totalPrep) * 100) : 0;

        return `<div class="case-card">
          <button type="button" class="link-name-btn" onclick="viewEventModal('${esc(e.id)}')">${esc(e.name)}</button> <span class="badge badge-purple">${esc(e.type)}</span><br>
          <span class="meta">📅 ${esc(e.date)} | 📍 <button type="button" class="link-chip" onclick="openBranchModal('${esc(e.branch)}')">${esc(e.branch)}</button> | 🕐 ${esc(e.timeStart || '')} - ${esc(e.timeEnd || '')} | 🎯 مستهدف ${esc(e.target || '—')} | ✅ موافق ${ok} من ${att.length} | 🎁 توزيع ${giftC} | 🛠️ تجهيز ${prepPct}%</span><br>
          <span class="meta">${esc(e.desc || '')} ${e.partners ? `| شركاء: ${esc(e.partners)}` : ''} ${e.custom && e.custom.length ? `| حقول مخصصة: ${esc(e.custom.map((f) => `${f.name}: ${f.value}`).join(' | '))}` : ''}</span>
          <div class="row-btns">
            <button type="button" class="small gray" onclick="viewEventModal('${esc(e.id)}')">👁️ تفاصيل</button>
            <button type="button" class="small blue" onclick="selectEventForAttendance('${esc(e.id)}')">✅ موافقات</button>
            <button type="button" class="small orange" onclick="selectEventForPrep('${esc(e.id)}')">🛠️ تجهيزات</button>
            <button type="button" class="small green" onclick="exportSingleEvent('${esc(e.id)}')">📦 تصدير</button>
            <button type="button" class="small red" onclick="deleteEvent('${esc(e.id)}')">حذف</button>
          </div>
        </div>`;
      })
      .join('') || '<p class="muted-text">لا توجد مناسبات - أضف أول مناسبة فوق</p>';

  listEl.innerHTML = cardsHtml + renderPaginationControlsHtml(slice);
  observePaginationSentinels();
}

export function deleteEvent(id) {
  if (!confirm('حذف المناسبة وموافقاتها وتوزيعها؟')) return;
  trackDeletionTombstone('events', id);
  state.events = state.events.filter((e) => e.id !== id);
  state.attendance = state.attendance.filter((a) => a.eventId !== id);
  state.gifts = state.gifts.filter((g) => g.eventId !== id);
  saveAll(true, ['events', 'attendance', 'gifts', 'tombstones'], { force: true });
  updateSelects();
  refreshAllViews();
  showToast('🗑️ تم حذف المناسبة');
}

export function selectEventForAttendance(id) {
  const el = document.getElementById('attEvent');
  if (el) el.value = id;
  if (typeof window.showMainTab === 'function') window.showMainTab('sec-events');
  if (typeof window.showSectionSubTab === 'function') window.showSectionSubTab('sec-events', 'sev-att');
  renderAttendance();
  showToast('✅ اخترت المناسبة للموافقات');
}

export function selectEventForPrep(id) {
  const el = document.getElementById('prepEvent');
  if (el) el.value = id;
  if (typeof window.showMainTab === 'function') window.showMainTab('sec-events');
  if (typeof window.showSectionSubTab === 'function') window.showSectionSubTab('sec-events', 'sev-prep');
  renderEventPrep();
  showToast('✅ اخترت المناسبة للتجهيزات');
}

export function selectEventForGift(id) {
  if (typeof window.showMainTab === 'function') window.showMainTab('sec-case');
  if (typeof window.showSectionSubTab === 'function') window.showSectionSubTab('sec-case', 'sc-form');
  if (typeof window.showCaseTab === 'function') window.showCaseTab('ct-follow');
  const el = document.getElementById('caseGiftEvent');
  if (el && id) el.value = id;
  showToast('🎁 إدارة الهدية أو الواجبة مدمجة داخل ملف الحالة');
}

export function updateSelects(preferredEventId = null) {
  const visibleEvents = filterByBranchAccess(state.events);
  const visibleCases = filterByBranchAccess(state.cases);
  const visibleStaff = filterByBranchAccess(state.staff);

  const attEl = document.getElementById('attEvent');
  const prevEv = preferredEventId || (attEl ? attEl.value : '');
  const evOpts = visibleEvents
    .map((e) => `<option value="${esc(e.id)}">${esc(e.name)} - ${esc(e.date)}</option>`)
    .join('');

  ['attEvent', 'prepEvent', 'reportEvent'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      const cur = id === 'attEvent' && prevEv ? prevEv : el.value;
      el.innerHTML = evOpts || '<option value="">لا توجد مناسبات</option>';
      if (cur && visibleEvents.some((e) => e.id === cur)) el.value = cur;
    }
  });

  const caseGiftEvEl = document.getElementById('caseGiftEvent');
  if (caseGiftEvEl) {
    const curG = caseGiftEvEl.value || 'CASE-DIRECT';
    caseGiftEvEl.innerHTML =
      `<option value="CASE-DIRECT">🎁 صرف مباشر بالمركز / بدون مناسبة</option>` + evOpts;
    if (curG === 'CASE-DIRECT' || visibleEvents.some((e) => e.id === curG)) {
      caseGiftEvEl.value = curG;
    }
  }

  const caseOpts = visibleCases
    .map((c) => `<option value="${esc(c.code)}">${esc(c.code)} - ${esc(c.name)}</option>`)
    .join('');
  ['attCase', 'reportCase', 'schCase'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      const cur = el.value;
      el.innerHTML = caseOpts || '<option value="">لا توجد حالات</option>';
      if (cur && visibleCases.some((c) => c.code === cur)) el.value = cur;
    }
  });

  const staffOpts =
    '<option value="">غير محدد</option>' +
    visibleStaff
      .map((st) => `<option value="${esc(st.name)}">${esc(st.name)} (${esc(st.role)})</option>`)
      .join('');
  const schStaffEl = document.getElementById('schStaff');
  if (schStaffEl) {
    const curS = schStaffEl.value;
    schStaffEl.innerHTML = staffOpts;
    if (curS) schStaffEl.value = curS;
  }

  const filterCaseStaffEl = document.getElementById('filterCaseStaff');
  if (filterCaseStaffEl) {
    const curF = filterCaseStaffEl.value;
    filterCaseStaffEl.innerHTML =
      '<option value="">كل الأخصائيين</option>' +
      visibleStaff.map((st) => `<option value="${esc(st.name)}">${esc(st.name)} (${esc(st.branch)})</option>`).join('');
    if (curF) filterCaseStaffEl.value = curF;
  }

  const focusSelEl = document.getElementById('specialistFocusSelect');
  if (focusSelEl) {
    const curFocus = state.focusedStaffId || focusSelEl.value;
    focusSelEl.innerHTML =
      '<option value="">— اختر أخصائياً لعرض حالاته وجلساته فقط —</option>' +
      visibleStaff.map((st) => `<option value="${esc(st.id)}">${esc(st.name)} · ${esc(st.role)} (${esc(st.branch)})</option>`).join('');
    if (curFocus && visibleStaff.some((st) => st.id === curFocus)) {
      focusSelEl.value = curFocus;
    }
  }

  const schSpecEl = document.getElementById('schSpecialty');
  if (schSpecEl) {
    const curSpec = schSpecEl.value;
    const specs = getSpecialtiesList();
    schSpecEl.innerHTML =
      '<option value="">— التخصص (اختياري) —</option>' +
      specs.map((sp) => `<option value="${esc(sp)}">${esc(sp)}</option>`).join('');
    if (curSpec && specs.includes(curSpec)) schSpecEl.value = curSpec;
  }
}

export function addAttendance() {
  const evId = document.getElementById('attEvent')?.value || '';
  const caseCode = document.getElementById('attCase')?.value || '';
  const status = document.getElementById('attStatus')?.value || 'موافق على الحضور ✅';
  const notes = (document.getElementById('attNotes')?.value || '').trim();
  if (!evId || !caseCode) {
    showToast('⚠️ اختر المناسبة والحالة');
    return;
  }
  const ev = state.events.find((e) => e.id === evId);
  const c = state.cases.find((x) => x.code === caseCode);
  if (!ev || !c) return;

  const existing = state.attendance.find((a) => a.eventId === evId && a.caseCode === caseCode);
  if (existing) {
    existing.status = status;
    existing.notes = notes;
    existing.isoDate = getTodayISO();
    existing.updatedAtMs = Date.now();
  } else {
    state.attendance.unshift({
      eventId: evId,
      eventName: ev.name,
      eventDate: ev.date,
      caseCode,
      caseName: c.name,
      casePhone: c.phone,
      status,
      notes,
      date: new Date().toLocaleDateString('ar-EG'),
      isoDate: getTodayISO(),
      updatedAtMs: Date.now(),
    });
  }
  const notesEl = document.getElementById('attNotes');
  if (notesEl) notesEl.value = '';
  saveAll(true, ['attendance']);
  refreshAllViews();
  notifySaved(`موافقة حضور (${c.name})`);
}

export function addAllActiveToEvent() {
  const evId = document.getElementById('attEvent')?.value || '';
  if (!evId) {
    showToast('⚠️ اختر المناسبة أولاً');
    return;
  }
  const ev = state.events.find((e) => e.id === evId);
  if (!ev) return;

  const active = filterByBranchAccess(state.cases).filter((c) => c.status === 'نشطة');
  let added = 0;
  active.forEach((c) => {
    if (!state.attendance.find((a) => a.eventId === evId && a.caseCode === c.code)) {
      state.attendance.push({
        eventId: evId,
        eventName: ev.name,
        eventDate: ev.date,
        caseCode: c.code,
        caseName: c.name,
        casePhone: c.phone,
        status: 'انتظار التأكيد ⏳',
        notes: 'أضيفت تلقائياً - كل النشطة',
        date: new Date().toLocaleDateString('ar-EG'),
        isoDate: getTodayISO(),
      });
      added++;
    }
  });
  saveAll();
  refreshAllViews();
  notifySaved(`إضافة ${added} حالة نشطة للمناسبة`);
}

export function renderAttendance() {
  const evId = document.getElementById('attEvent')?.value || '';
  const visibleCaseCodes = new Set(filterByBranchAccess(state.cases).map((c) => c.code));
  const list = state.attendance.filter((a) => (!evId || a.eventId === evId) && visibleCaseCodes.has(a.caseCode));
  const okCount = list.filter((a) => (a.status || '').includes('موافق')).length;
  const noCount = list.filter((a) => (a.status || '').includes('معتذر')).length;
  const el = document.getElementById('attendanceList');
  if (!el) return;

  el.innerHTML =
    `<b>موافقات المناسبة المختارة: ${list.length} حالة - موافق: ${okCount} - معتذر: ${noCount}</b>` +
    (list
      .map(
        (a) => `<div class="case-card">
      <button type="button" class="link-name-btn" onclick="viewAttendanceModal('${esc(a.eventId)}','${esc(a.caseCode)}')">${esc(a.caseName)}</button> - ${esc(a.status)}<br>
      <span class="meta">📞 ${a.casePhone ? `<a class="inline-tel" href="tel:${esc(a.casePhone)}">${esc(a.casePhone)}</a>` : '—'} ${a.notes ? `| ${esc(a.notes)}` : ''}</span>
      <div class="row-btns">
        <button type="button" class="small blue" onclick="viewAttendanceModal('${esc(a.eventId)}','${esc(a.caseCode)}')">👁️ تفاصيل</button>
        <button type="button" class="small green" onclick="callCase('${esc(a.casePhone || '')}')">📞 اتصال</button>
        <button type="button" class="small purple" onclick="whatsappCaseByCode('${esc(a.caseCode)}')">💬 واتساب</button>
        <button type="button" class="small red" onclick="delAttendance('${esc(a.eventId)}','${esc(a.caseCode)}')">حذف</button>
      </div>
    </div>`
      )
      .join('') || '<p class="muted-text">لا توجد موافقات لهذه المناسبة</p>');
}

export function viewAttendanceModal(evId, caseCode) {
  const a = state.attendance.find((x) => x.eventId === evId && x.caseCode === caseCode);
  if (!a) return;
  state.currentModalCase = null;
  const html = `
    <b>المناسبة:</b> <button type="button" class="link-chip" onclick="viewEventModal('${esc(a.eventId)}')">${esc(a.eventName)}</button><br>
    <b>التاريخ:</b> ${esc(a.eventDate || a.date || '—')}<br>
    <b>الحالة:</b> <button type="button" class="link-chip" onclick="viewCase('${esc(a.caseCode)}')">${esc(a.caseCode)} - ${esc(a.caseName)}</button><br>
    <b>حالة الموافقة:</b> <span class="badge badge-blue">${esc(a.status)}</span><br>
    <b>الهاتف:</b> ${a.casePhone ? `<a class="inline-tel" href="tel:${esc(a.casePhone)}">${esc(a.casePhone)}</a>` : '—'}<br>
    <b>الملاحظات:</b> ${esc(a.notes || '—')}<br>
    <b>تاريخ التسجيل:</b> ${esc(a.date || '—')}
  `;
  configureModalActions({
    title: `✅ تفاصيل موافقة الحضور: ${a.caseName}`,
    html,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><h3>✅ موافقة حضور</h3><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: Boolean(a.casePhone),
    waPhone: a.casePhone || '',
    waText: `تأكيد حضور (${a.caseName}) في مناسبة (${a.eventName}) - ${a.status}`,
    callPhone: a.casePhone || '',
    onEdit: () => window.viewCase?.(a.caseCode),
  });
}

export function delAttendance(evId, caseCode) {
  trackDeletionTombstone('attendance', `${evId}::${caseCode}`);
  state.attendance = state.attendance.filter((a) => !(a.eventId === evId && a.caseCode === caseCode));
  saveAll(true, ['attendance', 'tombstones']);
  refreshAllViews();
}

export function renderEventPrep() {
  const evId = document.getElementById('prepEvent')?.value || '';
  const ev = state.events.find((e) => e.id === evId);
  const listEl = document.getElementById('prepPhaseList');
  const pctEl = document.getElementById('prepPhasePercent');
  if (!listEl) return;

  if (!ev) {
    listEl.innerHTML = '<p class="muted-text">اختر مناسبة</p>';
    if (pctEl) pctEl.textContent = '0%';
    return;
  }

  const list = (ev.prep && ev.prep[state.currentPrepPhase]) || [];
  const done = list.filter((x) => x.done).length;
  const pct = list.length ? Math.round((done / list.length) * 100) : 0;
  if (pctEl) pctEl.textContent = `${pct}% - ${done}/${list.length}`;

  listEl.innerHTML =
    list
      .map(
        (x, i) => `<div class="check-item ${x.done ? 'done' : ''}">
      <input type="checkbox" ${x.done ? 'checked' : ''} onchange="togglePrepPhase(${i})" />
      <span style="flex:1">${esc(x.text)}</span>
      <button type="button" class="small red" onclick="delPrepPhase(${i})">حذف</button>
    </div>`
      )
      .join('') || '<p class="muted-text">لا توجد بنود في هذه المرحلة</p>';
}

export function togglePrepPhase(i) {
  const evId = document.getElementById('prepEvent')?.value || '';
  const ev = state.events.find((e) => e.id === evId);
  if (!ev || !ev.prep?.[state.currentPrepPhase]?.[i]) return;
  ev.prep[state.currentPrepPhase][i].done = !ev.prep[state.currentPrepPhase][i].done;
  saveAll();
  refreshAllViews();
  notifySaved(`تحديث تجهيز (${ev.name})`);
}

export function delPrepPhase(i) {
  const evId = document.getElementById('prepEvent')?.value || '';
  const ev = state.events.find((e) => e.id === evId);
  if (!ev || !ev.prep?.[state.currentPrepPhase]) return;
  ev.prep[state.currentPrepPhase].splice(i, 1);
  saveAll();
  refreshAllViews();
}

export function addPrepPhaseItem() {
  const input = document.getElementById('newPrepPhaseItem');
  const v = (input?.value || '').trim();
  if (!v) return;
  const evId = document.getElementById('prepEvent')?.value || '';
  const ev = state.events.find((e) => e.id === evId);
  if (!ev) {
    showToast('⚠️ اختر المناسبة أولاً');
    return;
  }
  ev.prep = ev.prep || { before: [], during: [], after: [] };
  ev.prep[state.currentPrepPhase] = ev.prep[state.currentPrepPhase] || [];
  ev.prep[state.currentPrepPhase].push({ text: v, done: false });
  if (input) input.value = '';
  saveAll();
  refreshAllViews();
  notifySaved(`بند تجهيز (${v})`);
}

export function exportEventPrep() {
  try {
    const evId = document.getElementById('prepEvent')?.value || '';
    const ev = state.events.find((e) => e.id === evId);
    if (!ev) {
      showToast('⚠️ اختر المناسبة أولاً');
      return;
    }
    const rows = [
      [`${APP_NAME} - تجهيزات المناسبة - ${ev.name}`],
      [`التاريخ: ${ev.date} - الفرع: ${ev.branch}`],
      [COPYRIGHT_TEXT],
      [],
    ];
    ['before', 'during', 'after'].forEach((ph) => {
      const label = ph === 'before' ? 'قبل المناسبة' : ph === 'during' ? 'أثناء المناسبة' : 'بعد المناسبة';
      rows.push([label]);
      ((ev.prep && ev.prep[ph]) || []).forEach((x) => rows.push([x.text, x.done ? 'تم ✅' : 'لم يتم ❌']));
      rows.push([]);
    });
    const { savedName, format } = exportWorkbookXlsx([{ name: 'تجهيزات', rows }], `تجهيزات_${ev.name}.xlsx`);
    recordExportHistory('تصدير تجهيزات مناسبة', format, savedName, rows.length);
    notifyExported(savedName, format);
  } catch (err) {
    showToast(`❌ تعذر تصدير التجهيزات: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function copyEventPrep() {
  const evId = document.getElementById('prepEvent')?.value || '';
  const ev = state.events.find((e) => e.id === evId);
  if (!ev) return;
  const txt =
    `تجهيزات ${ev.name} - ${ev.date}\n\n` +
    ['before', 'during', 'after']
      .map((ph) => {
        const label = ph === 'before' ? 'قبل' : ph === 'during' ? 'أثناء' : 'بعد';
        return (
          `${label}:\n` +
          ((ev.prep && ev.prep[ph]) || []).map((x) => `- ${x.text} - ${x.done ? 'تم ✅' : 'لم يتم ❌'}`).join('\n')
        );
      })
      .join('\n\n') +
    `\n\n${COPYRIGHT_TEXT}`;
  safeCopyText(txt, '✅ تم نسخ التجهيزات');
}

export function addGift(opts = null) {
  const evId = opts?.eventId || document.getElementById('caseGiftEvent')?.value || 'CASE-DIRECT';
  const caseCode = opts?.caseCode || state.editingCaseCode || '';
  if (!caseCode) {
    showToast('⚠️ احفظ ملف الحالة أو افتح حالة للتعديل أولاً لتسجيل الهدية أو الواجبة');
    return null;
  }
  const c = state.cases.find((x) => x.code === caseCode);
  if (!c) return null;
  const ev = evId === 'CASE-DIRECT' ? null : state.events.find((e) => e.id === evId);

  const rec = {
    eventId: ev ? ev.id : 'CASE-DIRECT',
    eventName: ev ? ev.name : 'صرف مباشر بالمركز / متابعة الحالة',
    eventDate: ev ? ev.date : getTodayISO(),
    caseCode,
    caseName: c.name,
    casePhone: c.phone,
    giftType: opts?.giftType ?? (document.getElementById('caseGiftType')?.value || 'هدية عامة - شنطة قادرون'),
    giftSize: opts?.giftSize ?? (document.getElementById('caseGiftSize')?.value || 'لا يوجد'),
    giftReceived: opts?.giftReceived ?? (document.getElementById('caseGiftReceived')?.value || 'نعم - استلم ✅'),
    mealType: opts?.mealType ?? (document.getElementById('caseMealType')?.value || 'لم يستلم'),
    mealReceived: opts?.mealReceived ?? (document.getElementById('caseMealReceived')?.value || 'لا - لم يستلم ❌'),
    signer: (opts?.signer ?? (document.getElementById('caseGiftSigner')?.value || '')).trim() || c.guardian || 'ولي الأمر',
    notes: (opts?.notes ?? (document.getElementById('caseGiftNotes')?.value || '')).trim(),
    time: `${new Date().toLocaleDateString('ar-EG')} ${new Date().toLocaleTimeString('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
    })}`,
    isoDate: getTodayISO(),
    updatedAtMs: Date.now(),
  };

  const matchKey = opts?.prevEventId || rec.eventId;
  const idx = state.gifts.findIndex((g) => g.eventId === matchKey && g.caseCode === caseCode);
  if (idx >= 0) state.gifts[idx] = rec;
  else state.gifts.unshift(rec);

  c.updatedAtMs = Date.now();
  saveAll(true, ['gifts', 'cases'], { force: true });
  refreshAllViews();
  notifySaved(`الهدية أو الواجبة (${c.name})`);
  return rec;
}

export function renderGiftsList() {
  const el = document.getElementById('caseGiftsList') || document.getElementById('giftsList');
  if (!el) return;
  const visibleCaseCodes = new Set(filterByBranchAccess(state.cases).map((c) => c.code));
  const baseList = getRestrictedBranch() ? state.gifts.filter((g) => visibleCaseCodes.has(g.caseCode)) : state.gifts;
  const activeCode = state.editingCaseCode || '';
  const list = activeCode ? baseList.filter((g) => g.caseCode === activeCode) : baseList.slice(0, 20);

  el.innerHTML =
    list
      .map(
        (g) => `<div class="case-card">
      <div class="section-head-row" style="margin-bottom:4px">
        <div>
          <button type="button" class="link-name-btn" onclick="viewGiftModal('${esc(g.eventId)}','${esc(g.caseCode)}')">${esc(g.caseName)}</button>
          <span class="badge badge-purple">${esc(g.eventName)}</span>
        </div>
        <span class="meta" style="margin:0">${esc(g.time || '')}</span>
      </div>
      <div class="meta">🎁 ${esc(g.giftType)} (${esc(g.giftSize)}) — <b>${esc(g.giftReceived)}</b> | 🍱 ${esc(g.mealType)} — <b>${esc(g.mealReceived)}</b> | ✍️ ${esc(g.signer)}${g.notes ? ` | 📝 ${esc(g.notes)}` : ''}</div>
      <div class="row-btns">
        <button type="button" class="small blue" onclick="viewCase('${esc(g.caseCode)}')">👁️ معاينة الحالة</button>
        <button type="button" class="small green" onclick="openDirectWhatsApp('${esc(g.casePhone || '')}', 'تأكيد استلام الهدية أو الواجبة في ${esc(g.eventName)}')">💬 واتساب</button>
        <button type="button" class="small red" onclick="confirmSafeDeleteGift(this,'${esc(g.eventId)}','${esc(g.caseCode)}')">🗑️ حذف</button>
      </div>
    </div>`
      )
      .join('') ||
    `<p class="muted-text">${activeCode ? 'لا توجد هدايا أو واجبات مسجلة لهذه الحالة حتى الآن — يمكنك إضافتها من النموذج أعلاه.' : 'لم يتم تسجيل هدايا أو واجبات للحالات بعد.'}</p>`;
}

export function viewGiftModal(evId, caseCode) {
  const g = state.gifts.find((x) => x.eventId === evId && x.caseCode === caseCode);
  if (!g) return;
  state.currentModalCase = null;
  const html = `
    <b>الحالة:</b> <button type="button" class="link-chip" onclick="viewCase('${esc(g.caseCode)}')">${esc(g.caseCode)} - ${esc(g.caseName)}</button><br>
    <b>المناسبة / المصدر:</b> ${g.eventId === 'CASE-DIRECT' ? esc(g.eventName) : `<button type="button" class="link-chip" onclick="viewEventModal('${esc(g.eventId)}')">${esc(g.eventName)}</button>`} (${esc(g.eventDate || '—')})<br>
    <b>الهدية / الواجبة:</b> ${esc(g.giftType)} · <b>المقاس:</b> ${esc(g.giftSize || 'لا يوجد')} · <b>حالة الاستلام:</b> ${esc(g.giftReceived)}<br>
    <b>الوجبة:</b> ${esc(g.mealType)} · <b>حالة الاستلام:</b> ${esc(g.mealReceived)}<br>
    <b>المستلم / التوقيع:</b> ${esc(g.signer || '—')}<br>
    ${g.notes ? `<b>ملاحظات:</b> ${esc(g.notes)}<br>` : ''}
    <b>وقت التوزيع:</b> ${esc(g.time || '—')}<br>
    <b>الهاتف:</b> ${g.casePhone ? `<a class="inline-tel" href="tel:${esc(g.casePhone)}">${esc(g.casePhone)}</a>` : '—'}
  `;
  configureModalActions({
    title: `🎁 إيصال الهدية أو الواجبة: ${g.caseName}`,
    html,
    printHtml: `<h2 style="text-align:center">${esc(ORG_TITLE)}</h2><h3>🎁 إيصال استلام الهدية أو الواجبة</h3><hr>${html}<hr><small>${esc(COPYRIGHT_TEXT)}</small>`,
    showWa: Boolean(g.casePhone),
    waPhone: g.casePhone || '',
    waText: `تأكيد استلام (${g.giftType} / ${g.mealType}) في (${g.eventName})`,
    callPhone: g.casePhone || '',
    onEdit: () => window.viewCase?.(g.caseCode),
  });
}

export function delGift(evId, caseCode) {
  trackDeletionTombstone('gifts', `${evId}::${caseCode}`);
  state.gifts = state.gifts.filter((g) => !(g.eventId === evId && g.caseCode === caseCode));
  saveAll(true, ['gifts', 'tombstones'], { force: true });
  refreshAllViews();
  showToast('🗑️ تم حذف سجل الهدية أو الواجبة');
}

export function exportGiftExcel() {
  try {
    const visibleCaseCodes = new Set(filterByBranchAccess(state.cases).map((c) => c.code));
    const list = getRestrictedBranch() ? state.gifts.filter((g) => visibleCaseCodes.has(g.caseCode)) : state.gifts;
    if (!list.length) {
      showToast('ℹ️ مفيش بيانات توزيع حالياً');
      return;
    }
    const data = [
      [`${APP_NAME} - كشف توزيع الهدايا والوجبات`],
      [COPYRIGHT_TEXT],
      [],
      ['الاسم', 'كود الحالة', 'المناسبة', 'التاريخ', 'نوع الهدية', 'المقاس', 'استلم هدية؟', 'نوع الوجبة', 'استلم وجبة؟', 'المستلم', 'وقت التوزيع'],
      ...list.map((g) => [
        g.caseName,
        g.caseCode,
        g.eventName,
        g.eventDate,
        g.giftType,
        g.giftSize,
        g.giftReceived,
        g.mealType,
        g.mealReceived,
        g.signer,
        g.time,
      ]),
    ];
    const { savedName, format } = exportWorkbookXlsx([{ name: 'التوزيع', rows: data }], 'كشف_توزيع_الهدايا_والوجبات.xlsx');
    recordExportHistory('تصدير كشف الهدايا والوجبات', format, savedName, list.length);
    notifyExported(savedName, format);
  } catch (err) {
    showToast(`❌ تعذر تصدير كشف التوزيع: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function copyGift() {
  const visibleCaseCodes = new Set(filterByBranchAccess(state.cases).map((c) => c.code));
  const list = getRestrictedBranch() ? state.gifts.filter((g) => visibleCaseCodes.has(g.caseCode)) : state.gifts;
  if (!list.length) {
    showToast('ℹ️ مفيش بيانات توزيع للنسخ');
    return;
  }
  const txt =
    `${APP_NAME} - كشف توزيع الهدايا والوجبات\n\n` +
    list
      .map(
        (g, idx) =>
          `${idx + 1}. ${g.caseName} (${g.caseCode}) - ${g.eventName} | هدية: ${g.giftType} (${g.giftReceived}) | وجبة: ${g.mealType} (${g.mealReceived}) | المستلم: ${g.signer}`
      )
      .join('\n') +
    `\n\n${COPYRIGHT_TEXT}`;
  safeCopyText(txt, '✅ تم نسخ كشف التوزيع');
}

export function exportSingleEvent(evId) {
  try {
    const ev = state.events.find((e) => e.id === evId);
    if (!ev) return;
    const att = state.attendance.filter((a) => a.eventId === evId);
    const giftRows = state.gifts.filter((g) => g.eventId === evId);
    const filename = `مناسبة_${ev.name}.xlsx`;

    const infoRows = [
      [`${APP_NAME} - ملف مناسبة`],
      [COPYRIGHT_TEXT],
      [],
      ['اسم المناسبة', ev.name],
      ['التاريخ', ev.date],
      ['الفرع', ev.branch],
      ['النوع', ev.type],
      ['الوقت', `${ev.timeStart || ''} - ${ev.timeEnd || ''}`],
      ['المستهدف', ev.target || '—'],
      ['الشركاء', ev.partners || '—'],
      ['الوصف', ev.desc || '—'],
    ];
    const attRows = [
      ['كود الحالة', 'الاسم', 'الهاتف', 'حالة الموافقة', 'ملاحظات'],
      ...att.map((a) => [a.caseCode, a.caseName, a.casePhone, a.status, a.notes]),
    ];
    const giftSheetRows = [
      ['كود الحالة', 'الاسم', 'الهدية', 'المقاس', 'استلم هدية؟', 'الوجبة', 'استلم وجبة؟', 'المستلم'],
      ...giftRows.map((g) => [g.caseCode, g.caseName, g.giftType, g.giftSize, g.giftReceived, g.mealType, g.mealReceived, g.signer]),
    ];

    const { savedName, format } = exportWorkbookXlsx(
      [
        { name: 'بيانات المناسبة', rows: infoRows },
        { name: 'الموافقات', rows: attRows },
        { name: 'التوزيع', rows: giftSheetRows },
      ],
      filename
    );
    recordExportHistory(`تصدير مناسبة (${ev.name})`, format, savedName, att.length + giftRows.length);
    notifyExported(savedName, format);
  } catch (err) {
    showToast(`❌ تعذر تصدير المناسبة: ${err?.message || 'خطأ غير متوقع'}`);
  }
}

export function registerEventsGlobals() {
  Object.assign(window, {
    showPrepPhase,
    addEventCustom,
    addPresetEventCustom,
    delEventCustom,
    addEvent,
    viewEventModal,
    deleteEvent,
    selectEventForAttendance,
    selectEventForPrep,
    selectEventForGift,
    addAttendance,
    addAllActiveToEvent,
    renderAttendance,
    viewAttendanceModal,
    delAttendance,
    renderEventPrep,
    togglePrepPhase,
    delPrepPhase,
    addPrepPhaseItem,
    exportEventPrep,
    copyEventPrep,
    addGift,
    viewGiftModal,
    delGift,
    exportGiftExcel,
    copyGift,
    exportSingleEvent,
  });
}
