import {
  WORK_DAYS_LIST,
  getTodayISO,
  normalizeBranchName,
} from '../config/branches-and-cloud.js';
import { normalizeArabicComparable } from './arabic-utils.js';
import {
  dedupByKey,
  esc,
  filterByBranchAccess,
  getEffectiveWorkHours,
  getRestrictedBranch,
  getSpecialtiesList,
  notifySaved,
  refreshAllViews,
  saveAll,
  showToast,
  state,
  trackDeletionTombstone,
} from './state-and-storage.js';

export const DEFAULT_RULE_HORIZON_DAYS = 42; // 6 أسابيع مقدماً يتم مزامنتها تلقائياً في الجدول العام

// ===== أدوات الوقت والتاريخ والأيام =====
export function parseTimeToMins(hhmm) {
  const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const mins = parseInt(m[2], 10);
  if (h < 0 || h > 23 || mins < 0 || mins > 59) return null;
  return h * 60 + mins;
}

export function minsToTimeStr(totalMins) {
  const safe = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMins)));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function getArabicWeekdayFromISO(isoDate) {
  if (!isoDate) return '';
  const dt = new Date(`${isoDate}T12:00:00`);
  if (Number.isNaN(dt.getTime())) return '';
  const map = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  return map[dt.getDay()] || '';
}

export function addDaysToISO(isoDate, offsetDays) {
  const base = isoDate ? new Date(`${isoDate}T12:00:00`) : new Date();
  if (Number.isNaN(base.getTime())) return getTodayISO();
  base.setDate(base.getDate() + Number(offsetDays || 0));
  return `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}-${String(base.getDate()).padStart(2, '0')}`;
}

// تداخل زمني فعلي صارم (نهاية 09:30 وبداية 09:30 لا يعتبران تعارضاً)
export function intervalsOverlap(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}

function getRuleDurationMins(rule) {
  const s = parseTimeToMins(rule?.startTime);
  const e = parseTimeToMins(rule?.endTime);
  if (s !== null && e !== null && e > s) return e - s;
  return Math.max(15, parseInt(rule?.duration, 10) || 45);
}

function getDatedScheduleBounds(sch, defaultSlot = 45) {
  const start = parseTimeToMins(sch?.time);
  if (start === null) return null;
  const explicitEnd = parseTimeToMins(sch?.endTime);
  const dur = Math.max(15, parseInt(sch?.duration, 10) || defaultSlot || 45);
  const end = explicitEnd !== null && explicitEnd > start ? explicitEnd : start + dur;
  return { start, end, dur: end - start };
}

export function isPlaceholderStaffName(name) {
  const n = String(name || '').trim();
  return !n || n === 'غير محدد' || n === '—' || n.startsWith('—');
}

function isRuleSingleDateMode(rule) {
  if (!rule) return false;
  if (rule.mode === 'single' || rule.mode === 'eval_followup') return true;
  if (rule.mode === 'custom' && rule.customSpan !== 'date_range') return true;
  return false;
}

function isRuleDateRangeMode(rule) {
  if (!rule) return false;
  return rule.mode === 'custom_range' || (rule.mode === 'custom' && rule.customSpan === 'date_range');
}

export function isRuleActive(rule) {
  if (!rule || typeof rule !== 'object') return false;
  const st = String(rule.status || 'نشط 🔄');
  if (st.includes('موقوف') || st.includes('متوقف') || st.includes('⏸️') || st.includes('ملغي') || st.includes('مؤجل') || st.includes('منتهي')) {
    return false;
  }
  return true;
}

function isDatedScheduleActive(sch) {
  if (!sch || typeof sch !== 'object') return false;
  const st = String(sch.status || '');
  if (st.includes('ملغي') || st.includes('مؤجل') || st.includes('موقوف') || st.includes('متوقف') || st.includes('⏸️') || st.includes('منتهي')) {
    return false;
  }
  return true;
}

export function isValidExistingCase(caseCode) {
  if (!caseCode) return true;
  if (!Array.isArray(state.cases)) return false;
  return state.cases.some((c) => c.code === caseCode);
}

export function isCaseActiveForFutureConflict(caseCode) {
  if (!caseCode) return true;
  if (!Array.isArray(state.cases)) return false;
  const c = state.cases.find((x) => x.code === caseCode);
  if (!c) return false;
  const st = String(c.status || '').trim();
  if (st === 'منقطع' || st === 'انهى برامجه' || st === 'أنهى برامجه') return false;
  return true;
}

export function isValidActiveParentRule(ruleId, isoDate = '') {
  if (!ruleId) return true;
  const parent = (state.caseSchedules || []).find((r) => r.id === ruleId);
  if (!parent || !isRuleActive(parent)) return false;
  if (isoDate && Array.isArray(parent.excludedDates) && parent.excludedDates.includes(isoDate)) {
    return false;
  }
  return true;
}

function getRuleEffectiveDays(rule) {
  if (!rule) return [];
  if (isRuleSingleDateMode(rule)) {
    const d = getArabicWeekdayFromISO(rule.singleDate);
    return d ? [d] : [];
  }
  return Array.isArray(rule.daysOfWeek) ? rule.daysOfWeek : [];
}

function getRuleEffectiveBoundsISO(rule) {
  if (!rule) return { start: '0000-01-01', end: '9999-12-31' };
  if (isRuleSingleDateMode(rule)) {
    const d = rule.singleDate || getTodayISO();
    return { start: d, end: d };
  }
  return {
    start: rule.startDate || getTodayISO(),
    end: isRuleDateRangeMode(rule) && rule.endDate ? rule.endDate : rule.endDate || '9999-12-31',
  };
}

function staffMatches(aStaffId, aStaffName, bStaffId, bStaffName) {
  if (aStaffId && bStaffId && String(aStaffId) === String(bStaffId)) return true;
  const aNorm = normalizeArabicComparable(aStaffName);
  const bNorm = normalizeArabicComparable(bStaffName);
  if (!isPlaceholderStaffName(aStaffName) && !isPlaceholderStaffName(bStaffName) && aNorm && aNorm === bNorm) {
    return true;
  }
  return false;
}

// فحص تقاطع حقيقي للتواريخ الفعلية في التقويم (يمنع أي تعارضات وهمية بين فترات متداخلة أو تواريخ مستبعدة)
function findRealOverlappingCalendarDates(cand, other) {
  const today = getTodayISO();
  const candBounds = getRuleEffectiveBoundsISO(cand);
  const otherBounds = getRuleEffectiveBoundsISO(other);
  let overlapStart = candBounds.start > otherBounds.start ? candBounds.start : otherBounds.start;
  const overlapEnd = candBounds.end < otherBounds.end ? candBounds.end : otherBounds.end;
  if (overlapStart > overlapEnd) return [];

  // للخطط الجارية/المستقبلية: ابدأ الفحص من اليوم على الأقل حتى لا تظهر تواريخ ماضية كأنها تعارض حالي
  if (!isRuleSingleDateMode(cand) && !isRuleSingleDateMode(other) && overlapEnd >= today && overlapStart < today) {
    overlapStart = today;
  }

  const candDays = getRuleEffectiveDays(cand);
  const otherDays = getRuleEffectiveDays(other);
  const sharedDays = candDays.filter((d) => otherDays.includes(d));
  if (!sharedDays.length) return [];

  const candExcluded = new Set(Array.isArray(cand?.excludedDates) ? cand.excludedDates : []);
  const otherExcluded = new Set(Array.isArray(other?.excludedDates) ? other.excludedDates : []);

  // إذا كان أحد الموعدين لتاريخ محدد واحد فقط
  if (isRuleSingleDateMode(cand) || isRuleSingleDateMode(other)) {
    const exactDate = isRuleSingleDateMode(cand) ? cand.singleDate : other.singleDate;
    if (!exactDate || exactDate < overlapStart || exactDate > overlapEnd) return [];
    if (candExcluded.has(exactDate) || otherExcluded.has(exactDate)) return [];
    const wd = getArabicWeekdayFromISO(exactDate);
    return sharedDays.includes(wd) ? [exactDate] : [];
  }

  // للأفق الزمني المفتوح أو الفترات المحددة: ابحث عن أول تاريخ تقويمي حقيقي يقع فيه اليوم المشترك داخل التقاطع بدون استثناء
  const sharedSet = new Set(sharedDays);
  const scanLimitEnd = overlapEnd === '9999-12-31' ? addDaysToISO(overlapStart, DEFAULT_RULE_HORIZON_DAYS) : overlapEnd;
  const matchedDates = [];
  for (let i = 0; i <= 400; i++) {
    const d = addDaysToISO(overlapStart, i);
    if (d > scanLimitEnd) break;
    if (candExcluded.has(d) || otherExcluded.has(d)) continue;
    if (sharedSet.has(getArabicWeekdayFromISO(d))) {
      matchedDates.push(d);
      if (matchedDates.length >= 2) break;
    }
  }
  return matchedDates;
}

export function ruleMatchesDate(rule, isoDate) {
  if (!rule || !isoDate || !isRuleActive(rule)) return false;
  if (Array.isArray(rule.excludedDates) && rule.excludedDates.includes(isoDate)) return false;
  if (isRuleSingleDateMode(rule)) {
    return rule.singleDate === isoDate;
  }
  const { start, end } = getRuleEffectiveBoundsISO(rule);
  if (isoDate < start || isoDate > end) return false;
  const dayName = getArabicWeekdayFromISO(isoDate);
  const days = getRuleEffectiveDays(rule);
  return Boolean(dayName && days.includes(dayName));
}

// ===== إزالة التكرار الدلالي للخطط والمواعيد لمنع البطاقات المكررة نهائياً =====
export function getCaseRuleSemanticKey(rule) {
  if (!rule || typeof rule !== 'object') return '';
  const mode = rule.mode || 'recurring';
  const span = rule.customSpan || (mode === 'custom_range' ? 'date_range' : '');
  const evalKind = rule.evalKind || '';
  const days = isRuleSingleDateMode(rule)
    ? String(rule.singleDate || '')
    : [...new Set(Array.isArray(rule.daysOfWeek) ? rule.daysOfWeek : [])].sort().join(',');
  const staffKey = rule.staffId || rule.staffName || '';
  return [
    rule.caseCode || '',
    mode,
    span,
    evalKind,
    rule.specialty || '',
    staffKey,
    days,
    rule.startTime || '',
    rule.endTime || '',
    isRuleDateRangeMode(rule) ? `${rule.startDate || ''}..${rule.endDate || ''}` : '',
  ].join('|');
}

export function dedupCaseRules(list) {
  const byId = dedupByKey(Array.isArray(list) ? list : [], (x) => x?.id);
  const bySem = new Map();
  byId.forEach((r) => {
    if (!r || typeof r !== 'object') return;
    const sem = getCaseRuleSemanticKey(r);
    if (!sem) return;
    const existing = bySem.get(sem);
    if (!existing) {
      bySem.set(sem, r);
      return;
    }
    const rActive = isRuleActive(r) ? 1 : 0;
    const exActive = isRuleActive(existing) ? 1 : 0;
    if (rActive > exActive || (rActive === exActive && (r.updatedAtMs || 0) >= (existing.updatedAtMs || 0))) {
      bySem.set(sem, r);
    }
  });
  return [...bySem.values()];
}

export function getScheduleSemanticKey(s) {
  if (!s || typeof s !== 'object') return '';
  const staffKey = s.staffId || (!isPlaceholderStaffName(s.staffName) ? s.staffName : '');
  return [
    s.scope || 'case',
    s.caseCode || s.title || '',
    s.date || '',
    s.time || '',
    s.specialty || s.type || '',
    staffKey,
  ].join('|');
}

function schedulePriorityScore(s) {
  let score = 0;
  if (s.status && s.status !== 'مجدول 🕒') score += 1000;
  if (s.ruleId) score += 100;
  return score;
}

export function dedupDatedSchedules(list) {
  const byId = dedupByKey(Array.isArray(list) ? list : [], (x) => x?.id);
  const bySem = new Map();
  byId.forEach((s) => {
    if (!s || typeof s !== 'object') return;
    const sem = getScheduleSemanticKey(s);
    if (!sem) return;
    const existing = bySem.get(sem);
    if (!existing) {
      bySem.set(sem, s);
      return;
    }
    const sPrio = schedulePriorityScore(s);
    const ePrio = schedulePriorityScore(existing);
    if (sPrio > ePrio || (sPrio === ePrio && (s.updatedAtMs || 0) >= (existing.updatedAtMs || 0))) {
      bySem.set(sem, s);
    }
  });
  return [...bySem.values()];
}

export function deduplicateSchedulesAndRules() {
  state.caseSchedules = dedupCaseRules(state.caseSchedules || []);
  state.schedules = dedupDatedSchedules(state.schedules || []);
}

// ===== توليد التواريخ المتوقعة للقاعدة ضمن الأفق الزمني =====
export function computeRuleOccurrenceDates(rule, horizonDays = DEFAULT_RULE_HORIZON_DAYS) {
  if (!rule || !isRuleActive(rule)) return [];
  const excludedSet = new Set(Array.isArray(rule.excludedDates) ? rule.excludedDates : []);
  if (isRuleSingleDateMode(rule)) {
    return rule.singleDate && !excludedSet.has(rule.singleDate) ? [rule.singleDate] : [];
  }
  const today = getTodayISO();
  const baseStart = rule.startDate && rule.startDate > today ? rule.startDate : today;
  const maxHorizonEnd = addDaysToISO(baseStart, horizonDays);
  const explicitEnd = rule.endDate || '';
  const finalEnd = explicitEnd && explicitEnd < maxHorizonEnd ? explicitEnd : maxHorizonEnd;

  const daysSet = new Set(Array.isArray(rule.daysOfWeek) ? rule.daysOfWeek : []);
  if (!daysSet.size || baseStart > finalEnd) return [];

  const dates = [];
  for (let i = 0; i <= horizonDays + 14; i++) {
    const d = addDaysToISO(baseStart, i);
    if (d > finalEnd) break;
    if (excludedSet.has(d)) continue;
    const dayName = getArabicWeekdayFromISO(d);
    if (daysSet.has(dayName)) {
      dates.push(d);
    }
  }
  return dates;
}

// ===== فحص التضارب الصارم للمواعيد اليدوية في قسم جداول المواعيد مقابل القواعد الدائمة =====
export function checkRecurringConflictsForDatedSlot({
  ignoreRuleId = null,
  ignoreScheduleId = null,
  scope = 'case',
  caseCode = '',
  staffId = '',
  staffName = '',
  date = '',
  startTime = '',
  duration = 45,
}) {
  const conflicts = [];
  const start = parseTimeToMins(startTime);
  if (!date || start === null) return conflicts;
  const dur = Math.max(15, parseInt(duration, 10) || 45);
  const end = start + dur;

  const linkedSch = ignoreScheduleId ? state.schedules.find((x) => x.id === ignoreScheduleId) : null;
  const effectiveIgnoreRuleId = ignoreRuleId || linkedSch?.ruleId || null;

  dedupCaseRules(state.caseSchedules || []).forEach((rule) => {
    if (effectiveIgnoreRuleId && rule.id === effectiveIgnoreRuleId) return;
    if (!isRuleActive(rule)) return;
    if (!isCaseActiveForFutureConflict(rule.caseCode)) return;
    if (!ruleMatchesDate(rule, date)) return;
    const rStart = parseTimeToMins(rule.startTime);
    const rEnd = parseTimeToMins(rule.endTime) ?? (rStart !== null ? rStart + getRuleDurationMins(rule) : null);
    if (rStart === null || rEnd === null) return;
    if (!intervalsOverlap(start, end, rStart, rEnd)) return;

    const rTimeLabel = `${rule.startTime}–${rule.endTime || minsToTimeStr(rEnd)}`;
    if ((staffId || !isPlaceholderStaffName(staffName)) && staffMatches(staffId, staffName, rule.staffId, rule.staffName)) {
      conflicts.push({
        kind: 'staff',
        rule,
        message: `تضارب فعلي للأخصائي (${rule.staffName}): محجوز لحالة (${rule.caseName || rule.caseCode}) بتاريخ ${date} (${rTimeLabel})`,
      });
    }
    if (scope === 'case' && caseCode && rule.caseCode === caseCode) {
      conflicts.push({
        kind: 'case',
        rule,
        message: `تضارب فعلي للحالة (${rule.caseName || caseCode}): خدمة (${rule.specialty}) محجوزة في نفس الوقت بتاريخ ${date} (${rTimeLabel})`,
      });
    }
  });

  return conflicts;
}

// ===== فحص التضارب والتكرار الصارم لقواعد مواعيد الحالة (بدقة تامة دون أي تعارض وهمي) =====
export function checkCaseScheduleConflict({
  ignoreRuleId = null,
  ignoreScheduleId = null,
  caseCode = '',
  branch = '',
  specialty = '',
  staffId = '',
  staffName = '',
  mode = 'recurring',
  customSpan = 'single_date',
  evalKind = 'تقييم أولي',
  daysOfWeek = [],
  singleDate = '',
  startDate = '',
  endDate = '',
  startTime = '',
  endTime = '',
}) {
  const conflicts = [];
  const warnings = [];
  const wh = getEffectiveWorkHours(branch);
  const startMins = parseTimeToMins(startTime);
  const endMins = parseTimeToMins(endTime);
  const today = getTodayISO();

  if (startMins === null || endMins === null || endMins <= startMins) {
    return { conflicts, warnings, wh, validTimeRange: false };
  }

  const editedExistingRule = ignoreRuleId ? (state.caseSchedules || []).find((r) => r.id === ignoreRuleId) : null;
  const normalizedMode = mode || 'recurring';
  const candidateRule = {
    id: ignoreRuleId || 'CANDIDATE',
    caseCode,
    specialty,
    staffId,
    staffName,
    mode: normalizedMode,
    customSpan: normalizedMode === 'custom' ? customSpan : normalizedMode === 'custom_range' ? 'date_range' : 'single_date',
    evalKind,
    daysOfWeek: isRuleSingleDateMode({ mode: normalizedMode, customSpan })
      ? [getArabicWeekdayFromISO(singleDate)].filter(Boolean)
      : daysOfWeek,
    singleDate,
    startDate: startDate || today,
    endDate: isRuleDateRangeMode({ mode: normalizedMode, customSpan }) ? endDate : endDate || '',
    startTime,
    endTime,
    excludedDates: Array.isArray(editedExistingRule?.excludedDates) ? [...editedExistingRule.excludedDates] : [],
    status: 'نشط 🔄',
  };

  const candDays = getRuleEffectiveDays(candidateRule);
  const candBounds = getRuleEffectiveBoundsISO(candidateRule);

  // تحذيرات مواعيد العمل الرسمية بالفرع
  const whStart = parseTimeToMins(wh.startTime);
  const whEnd = parseTimeToMins(wh.endTime);
  if (whStart !== null && whEnd !== null && (startMins < whStart || endMins > whEnd)) {
    warnings.push(`التوقيت (${startTime}–${endTime}) خارج ساعات العمل الرسمية لفرع ${branch} (${wh.startTime}–${wh.endTime})`);
  }
  const offDays = candDays.filter((d) => Array.isArray(wh.days) && wh.days.length && !wh.days.includes(d));
  if (offDays.length) {
    warnings.push(`أيام (${offDays.join('، ')}) خارج أيام العمل الرسمية المحددة للفرع (${wh.days.join('، ')})`);
  }

  const seenConflictKeys = new Set();
  const matchedRuleConflictIds = new Set();
  const pushUniqueConflict = (key, item) => {
    if (seenConflictKeys.has(key)) return;
    seenConflictKeys.add(key);
    conflicts.push(item);
  };

  // 1) فحص التضارب الفعلي مع قواعد مواعيد الحالات النشطة غير المنتهية وغير المستبعدة فقط
  dedupCaseRules(state.caseSchedules || []).forEach((other) => {
    if (ignoreRuleId && other.id === ignoreRuleId) return;
    if (!isRuleActive(other)) return;
    if (!isCaseActiveForFutureConflict(other.caseCode)) return;

    const otherBounds = getRuleEffectiveBoundsISO(other);
    if (otherBounds.end < today && candBounds.end >= today) return;

    const realOverlapDates = findRealOverlappingCalendarDates(candidateRule, other);
    if (!realOverlapDates.length) return;

    const oStart = parseTimeToMins(other.startTime);
    const oEnd = parseTimeToMins(other.endTime) ?? (oStart !== null ? oStart + getRuleDurationMins(other) : null);
    if (oStart === null || oEnd === null) return;

    if (!intervalsOverlap(startMins, endMins, oStart, oEnd)) return;

    const otherWindow = `${other.startTime}–${other.endTime || minsToTimeStr(oEnd)}`;
    const sharedDaysLabel = realOverlapDates
      .map((d) => `${getArabicWeekdayFromISO(d)} (${d})`)
      .slice(0, 2)
      .join('، ');

    if ((staffId || !isPlaceholderStaffName(staffName)) && staffMatches(staffId, staffName, other.staffId, other.staffName)) {
      matchedRuleConflictIds.add(`staff:${other.id}`);
      pushUniqueConflict(`rule-staff-${other.id}`, {
        kind: 'staff',
        rule: other,
        message: `تضارب فعلي للأخصائي (${other.staffName || staffName}): لديه حجز مؤكد مع (${other.caseName || other.caseCode}) في خدمة (${other.specialty}) يوم [${sharedDaysLabel}] الساعة ${otherWindow}`,
      });
    }

    if (caseCode && other.caseCode === caseCode) {
      const sameService = specialty && other.specialty === specialty && specialty !== '__SMART_CHECK__';
      matchedRuleConflictIds.add(`case:${other.id}`);
      pushUniqueConflict(`rule-case-${other.id}`, {
        kind: 'case',
        rule: other,
        message: sameService
          ? `تكرار لنفس الخدمة (${specialty}): الحالة لديها موعد مؤكد بالفعل يوم [${sharedDaysLabel}] الساعة ${otherWindow}`
          : `تضارب لنفس الطفل/الحالة: لديه خدمة أخرى (${other.specialty}) مع (${other.staffName || 'أخصائي'}) يوم [${sharedDaysLabel}] الساعة ${otherWindow}`,
      });
    }
  });

  // 2) فحص المواعيد الفردية الفعلية في الجدول العام state.schedules
  const candidateDates = isRuleSingleDateMode(candidateRule)
    ? singleDate && !(candidateRule.excludedDates || []).includes(singleDate)
      ? [singleDate]
      : []
    : computeRuleOccurrenceDates(candidateRule, DEFAULT_RULE_HORIZON_DAYS);
  const candidateDatesSet = new Set(candidateDates);

  dedupDatedSchedules(state.schedules || []).forEach((s) => {
    if (!isDatedScheduleActive(s)) return;
    if (ignoreScheduleId && s.id === ignoreScheduleId) return;
    if (ignoreRuleId && s.ruleId === ignoreRuleId) return;
    if (s.ruleId && !isValidActiveParentRule(s.ruleId, s.date)) return;
    if (s.scope === 'case' && s.caseCode && !isCaseActiveForFutureConflict(s.caseCode)) return;
    if (!s.date || !candidateDatesSet.has(s.date)) return;
    if (s.date < today && (!isRuleSingleDateMode(candidateRule) || singleDate >= today)) return;

    const bounds = getDatedScheduleBounds(s, wh.slotMinutes);
    if (!bounds) return;
    if (!intervalsOverlap(startMins, endMins, bounds.start, bounds.end)) return;

    const timeLabel = `${s.time}–${minsToTimeStr(bounds.end)}`;
    if ((staffId || !isPlaceholderStaffName(staffName)) && staffMatches(staffId, staffName, s.staffId, s.staffName)) {
      if (!s.ruleId || !matchedRuleConflictIds.has(`staff:${s.ruleId}`)) {
        pushUniqueConflict(`sch-staff-${s.id}`, {
          kind: 'staff',
          schedule: s,
          message: `تضارب فعلي للأخصائي (${s.staffName || staffName}): محجوز بتاريخ ${s.date} (${timeLabel}) مع (${s.caseName || s.title})`,
        });
      }
    }

    if (caseCode && s.caseCode === caseCode) {
      if (!s.ruleId || !matchedRuleConflictIds.has(`case:${s.ruleId}`)) {
        pushUniqueConflict(`sch-case-${s.id}`, {
          kind: 'case',
          schedule: s,
          message: `تضارب فعلي للحالة: لديها جلسة مؤكدة بتاريخ ${s.date} (${timeLabel}) — ${s.specialty || s.type}`,
        });
      }
    }
  });

  return { conflicts, warnings, wh, validTimeRange: true };
}

function formatRuleTitleForMaster(rule) {
  if (rule.mode === 'eval_followup') {
    const kind = rule.evalKind || 'تقييم أولي';
    return `${rule.specialty} (${kind} 📋)`;
  }
  if (rule.mode === 'recurring') return `${rule.specialty} (دائم أسبوعياً 🔄)`;
  if (isRuleDateRangeMode(rule)) return `${rule.specialty} (فترة محددة 📆)`;
  return `${rule.specialty} (موعد مخصص 📌)`;
}

function formatRuleTypeForMaster(rule) {
  if (rule.mode === 'eval_followup') {
    return rule.evalKind === 'متابعة دورية' ? 'متابعة دورية' : 'تقييم أولي';
  }
  return `جلسة ${rule.specialty}`;
}

// ===== مزامنة القاعدة مع جدول المواعيد العام state.schedules ومواعيد الأخصائيين =====
export function syncRuleToMasterSchedules(rule, { removeOnly = false } = {}) {
  if (!rule || !rule.id) return { added: 0, updated: 0, removed: 0 };
  const today = getTodayISO();
  let removed = 0;
  let updated = 0;
  let added = 0;

  const existingLinked = (state.schedules || []).filter((s) => s.ruleId === rule.id);
  const activeRule = !removeOnly && isRuleActive(rule);
  const targetDates = activeRule ? computeRuleOccurrenceDates(rule, DEFAULT_RULE_HORIZON_DAYS) : [];
  const targetDatesSet = new Set(targetDates);
  const duration = getRuleDurationMins(rule);

  const keptSchedules = [];
  const existingByDate = new Map();

  (state.schedules || []).forEach((s) => {
    if (s.ruleId !== rule.id) {
      keptSchedules.push(s);
      return;
    }

    const isActioned = s.status && s.status !== 'مجدول 🕒';
    const isPast = s.date && s.date < today;
    if (isActioned || isPast) {
      keptSchedules.push(s);
      existingByDate.set(s.date, s);
      return;
    }

    if (activeRule && targetDatesSet.has(s.date)) {
      const updatedRec = {
        ...s,
        branch: normalizeBranchName(rule.branch),
        caseCode: rule.caseCode,
        caseName: rule.caseName,
        specialty: rule.specialty,
        type: formatRuleTypeForMaster(rule),
        staffId: rule.staffId || '',
        staffName: rule.staffName || '',
        time: rule.startTime,
        endTime: rule.endTime || minsToTimeStr((parseTimeToMins(rule.startTime) || 0) + duration),
        duration,
        title: formatRuleTitleForMaster(rule),
        ruleMode: rule.mode,
        evalKind: rule.evalKind || '',
        updatedAtMs: Date.now(),
      };
      keptSchedules.push(updatedRec);
      existingByDate.set(s.date, updatedRec);
      updated++;
    } else {
      trackDeletionTombstone('schedules', s.id);
      removed++;
    }
  });

  if (activeRule) {
    targetDates.forEach((d) => {
      if (existingByDate.has(d)) return;
      const newId = `SCHR-${rule.id}-${d}`;
      keptSchedules.push({
        id: newId,
        ruleId: rule.id,
        isRecurringInstance: !isRuleSingleDateMode(rule),
        ruleMode: rule.mode,
        evalKind: rule.evalKind || '',
        scope: 'case',
        branch: normalizeBranchName(rule.branch),
        caseCode: rule.caseCode,
        caseName: rule.caseName,
        specialty: rule.specialty,
        type: formatRuleTypeForMaster(rule),
        staffId: rule.staffId || '',
        staffName: rule.staffName || '',
        date: d,
        time: rule.startTime,
        endTime: rule.endTime || minsToTimeStr((parseTimeToMins(rule.startTime) || 0) + duration),
        duration,
        title: formatRuleTitleForMaster(rule),
        status: 'مجدول 🕒',
        created: new Date().toLocaleDateString('ar-EG'),
        isoDate: d,
        updatedAtMs: Date.now(),
      });
      added++;
    });
  }

  keptSchedules.sort((a, b) => {
    const da = `${a.date || ''} ${a.time || ''}`;
    const db = `${b.date || ''} ${b.time || ''}`;
    return db.localeCompare(da);
  });

  state.schedules = dedupDatedSchedules(keptSchedules);
  return { added, updated, removed, previousLinked: existingLinked.length };
}

export function ensureActiveCaseSchedulesHorizon() {
  deduplicateSchedulesAndRules();
  if (!Array.isArray(state.caseSchedules) || !state.caseSchedules.length) return false;
  let changed = false;
  state.caseSchedules.forEach((rule) => {
    if (!isRuleActive(rule)) return;
    const expectedDates = computeRuleOccurrenceDates(rule, DEFAULT_RULE_HORIZON_DAYS);
    const linkedDates = new Set(
      (state.schedules || []).filter((s) => s.ruleId === rule.id).map((s) => s.date)
    );
    const hasMissing = expectedDates.some((d) => !linkedDates.has(d));
    if (hasMissing) {
      const res = syncRuleToMasterSchedules(rule);
      if (res.added > 0 || res.updated > 0) changed = true;
    }
  });
  return changed;
}

// ===== محرك الترشيح الذكي للأوقات المتاحة بدون أي تعارض =====
export function findSmartAvailableSlots({
  ignoreRuleId = null,
  caseCode = '',
  branch = '',
  staffId = '',
  staffName = '',
  mode = 'recurring',
  customSpan = 'single_date',
  daysOfWeek = [],
  singleDate = '',
  startDate = '',
  endDate = '',
  durationMinutes = 30,
  limit = 10,
}) {
  const wh = getEffectiveWorkHours(branch);
  const startBound = parseTimeToMins(wh.startTime) ?? 9 * 60;
  const endBound = parseTimeToMins(wh.endTime) ?? 15 * 60;
  const duration = Math.max(15, parseInt(durationMinutes, 10) || 30);
  const step = duration % 30 === 0 ? 30 : 15;

  const isSingle = isRuleSingleDateMode({ mode, customSpan });
  const effectiveDays = isSingle
    ? [getArabicWeekdayFromISO(singleDate)].filter(Boolean)
    : Array.isArray(daysOfWeek)
      ? daysOfWeek
      : [];
  if (!effectiveDays.length || startBound + duration > endBound) return [];

  const today = getTodayISO();
  const specialistBusyEnds = new Set();
  dedupCaseRules(state.caseSchedules || []).forEach((r) => {
    if (ignoreRuleId && r.id === ignoreRuleId) return;
    if (!isRuleActive(r)) return;
    const b = getRuleEffectiveBoundsISO(r);
    if (b.end < today) return;
    if (staffMatches(staffId, staffName, r.staffId, r.staffName)) {
      const e = parseTimeToMins(r.endTime);
      if (e !== null) specialistBusyEnds.add(e);
    }
  });

  const candidates = [];
  for (let t = startBound; t + duration <= endBound; t += step) {
    const startTime = minsToTimeStr(t);
    const endTime = minsToTimeStr(t + duration);
    const res = checkCaseScheduleConflict({
      ignoreRuleId,
      caseCode,
      branch,
      specialty: '__SMART_CHECK__',
      staffId,
      staffName,
      mode,
      customSpan,
      daysOfWeek: effectiveDays,
      singleDate,
      startDate,
      endDate,
      startTime,
      endTime,
    });

    if (res.conflicts.length === 0) {
      let score = 0;
      let tag = 'متاح تماماً';
      if (specialistBusyEnds.has(t)) {
        score += 30;
        tag = 'ممتاز (تلي جلسة مباشرة)';
      } else if (t < 12 * 60) {
        score += 15;
        tag = 'فترة صباحية مثالية';
      }
      if (res.warnings.length === 0) score += 20;
      candidates.push({
        startTime,
        endTime,
        duration,
        score,
        tag,
        daysCount: effectiveDays.length,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score || parseTimeToMins(a.startTime) - parseTimeToMins(b.startTime));
  return candidates.slice(0, limit);
}

// ===== حالة واجهة تبويب مواعيد الحالة =====
const uiState = {
  mode: 'recurring', // recurring | custom | eval_followup
  customSpan: 'single_date', // single_date | date_range
  evalKind: 'تقييم أولي', // تقييم أولي | متابعة دورية
  editingRuleId: null,
  selectedDays: ['الأحد', 'الثلاثاء'],
  activePanel: 'form', // form | avail | records
};

export function showCaseApptPanel(panelKey = 'form') {
  const valid = ['form', 'avail', 'records'].includes(panelKey) ? panelKey : 'form';
  uiState.activePanel = valid;
  if (typeof document === 'undefined') return;
  ['form', 'avail', 'records'].forEach((k) => {
    const panel = document.getElementById(`cs-panel-${k}`);
    const btn = document.getElementById(`btn-cs-tab-${k}`);
    if (panel) panel.style.display = k === valid ? 'block' : 'none';
    if (btn) btn.classList.toggle('active', k === valid);
  });
}

function getSelectedCaseObj() {
  const code = document.getElementById('csCaseSelect')?.value || '';
  return state.cases.find((c) => c.code === code) || null;
}

function getSelectedStaffObj() {
  const staffId = document.getElementById('csStaffSelect')?.value || '';
  return state.staff.find((s) => s.id === staffId) || null;
}

function getAllServicesForCase(caseObj) {
  const set = new Set();
  if (caseObj) {
    (caseObj.assignments || []).forEach((a) => {
      if (a?.specialty) set.add(a.specialty);
    });
    String(caseObj.services || '')
      .split(/\s*-\s*|[،,+|]+/)
      .map((x) => x.trim())
      .filter(Boolean)
      .forEach((s) => set.add(s));
    (state.caseSchedules || [])
      .filter((r) => r.caseCode === caseObj.code)
      .forEach((r) => {
        if (r?.specialty) set.add(r.specialty);
      });
  }
  return [...set];
}

function populateCaseSelector(preferredCode = '') {
  const sel = document.getElementById('csCaseSelect');
  if (!sel) return '';
  const visibleCases = dedupByKey(filterByBranchAccess(state.cases), (c) => c.code);
  const prev = preferredCode || sel.value || state.editingCaseCode || '';

  sel.innerHTML = visibleCases.length
    ? visibleCases
        .map(
          (c) =>
            `<option value="${esc(c.code)}">${esc(c.name)} (${esc(c.code)}) — ${esc(c.branch || '')}</option>`
        )
        .join('')
    : '<option value="">— لا توجد حالات مسجلة —</option>';

  if (prev && visibleCases.some((c) => c.code === prev)) {
    sel.value = prev;
  } else if (visibleCases.length) {
    sel.value = visibleCases[0].code;
  }
  return sel.value || '';
}

function populateSpecialtyAndStaffSelectors(caseObj, preferredSpecialty = '', preferredStaffId = '') {
  const spSel = document.getElementById('csSpecialtySelect');
  const stSel = document.getElementById('csStaffSelect');
  const extraServices = ['علاج طبيعي', 'تأهيل مهني', 'علاج وظيفي', 'كشف باطنة', 'كشف أنف وأذن', 'نشاط ثقافي', 'نشاط مكتبة'];
  const caseServices = getAllServicesForCase(caseObj);
  const specialties = [...new Set([...caseServices, ...getSpecialtiesList(), ...extraServices])];

  if (spSel) {
    const prevSp = preferredSpecialty || spSel.value;
    spSel.innerHTML = specialties.map((sp) => `<option value="${esc(sp)}">${esc(sp)}</option>`).join('');
    if (prevSp && specialties.includes(prevSp)) {
      spSel.value = prevSp;
    } else if (caseServices.length) {
      spSel.value = caseServices[0];
    } else if (specialties.length) {
      spSel.value = specialties[0];
    }
  }

  if (stSel) {
    const prevSt = preferredStaffId || stSel.value;
    const activeBranch = caseObj?.branch ? normalizeBranchName(caseObj.branch) : getRestrictedBranch() || '';
    const visibleStaff = dedupByKey(filterByBranchAccess(state.staff), (s) => s.id);
    const selectedSp = spSel?.value || '';
    const sortedStaff = [...visibleStaff].sort((a, b) => {
      const aMatchBranch = activeBranch && normalizeBranchName(a.branch) === activeBranch ? 1 : 0;
      const bMatchBranch = activeBranch && normalizeBranchName(b.branch) === activeBranch ? 1 : 0;
      const aMatchSp = selectedSp && (a.specialties || []).includes(selectedSp) ? 1 : 0;
      const bMatchSp = selectedSp && (b.specialties || []).includes(selectedSp) ? 1 : 0;
      return bMatchBranch * 2 + bMatchSp - (aMatchBranch * 2 + aMatchSp);
    });

    stSel.innerHTML =
      `<option value="">— اختر الأخصائي المسؤول —</option>` +
      sortedStaff
        .map(
          (st) =>
            `<option value="${esc(st.id)}">${esc(st.name)} (${esc(st.branch)} · ${esc(st.role)}${(st.specialties || []).length ? ` · ${esc(st.specialties.slice(0, 2).join('، '))}` : ''})</option>`
        )
        .join('');

    if (prevSt && sortedStaff.some((s) => s.id === prevSt)) {
      stSel.value = prevSt;
    } else if (caseObj && selectedSp) {
      const matchAssign = (caseObj.assignments || []).find((a) => a.specialty === selectedSp && a.staffId);
      if (matchAssign && sortedStaff.some((s) => s.id === matchAssign.staffId)) {
        stSel.value = matchAssign.staffId;
      }
    }
  }
}

function getRuleTypeDisplayLabel(r) {
  if (r.mode === 'eval_followup') {
    return `${r.evalKind || 'تقييم أولي'} 📋`;
  }
  if (r.mode === 'recurring') return 'مواعيد دائمة 🔄';
  if (isRuleDateRangeMode(r)) return 'موعد مخصص (فترة) 📆';
  return 'موعد مخصص (محدد) 📌';
}

// بطاقات الخدمات الموحدة في ملف الحالة (التخصص -> الأخصائي + الإتاحة -> الموعد -> تحديد/إضافة)
function renderCaseServicesQuickBar(caseObj) {
  const box = document.getElementById('csCaseSummaryBox');
  const cardsGrid = document.getElementById('csServicesCardsGrid');
  if (!box) return;
  if (!caseObj) {
    box.innerHTML = '<p class="muted-text">أضف حالة أولاً من تبويب "➕ إضافة / تعديل حالة" لتبدأ جدولة مواعيدها الدائمة والمخصصة والتقييم.</p>';
    if (cardsGrid) cardsGrid.innerHTML = '';
    return;
  }

  const caseRules = dedupCaseRules((state.caseSchedules || []).filter((r) => r.caseCode === caseObj.code));
  const activeRules = caseRules.filter(isRuleActive);
  const requestedSpecs = getAllServicesForCase(caseObj);
  const currentSelectedSp = document.getElementById('csSpecialtySelect')?.value || '';

  box.innerHTML = `
    <div class="case-appt-summary-head">
      <div>
        <strong style="font-size:15px">👤 ${esc(caseObj.name)}</strong>
        <span class="badge badge-blue" dir="ltr">${esc(caseObj.code)}</span>
        <span class="badge badge-purple">${esc(caseObj.branch || '—')}</span>
        <span class="badge ${caseObj.status === 'نشطة' ? 'badge-green' : 'badge-yellow'}">${esc(caseObj.status)}</span>
      </div>
      <div class="row-btns compact-row">
        <button type="button" class="small blue" onclick="viewCase('${esc(caseObj.code)}')">👁️ عرض الملف</button>
        <button type="button" class="small" onclick="editCase('${esc(caseObj.code)}')">✏️ تعديل الملف</button>
      </div>
    </div>
    <div class="meta" style="margin:6px 0 0">🩺 التشخيص: ${esc(caseObj.diag || '—')} · الخدمات المختارة: <b>${requestedSpecs.length}</b> · خطط نشطة: <b>${activeRules.length}</b></div>
  `;

  if (!cardsGrid) return;
  if (!requestedSpecs.length) {
    cardsGrid.innerHTML = `
      <div class="info-box">
        ℹ️ لم يتم تحديد خدمات في قسم التشخيص لهذه الحالة بعد — يمكنك اختيار أي تخصص من النموذج أدناه مباشرة أو الضغط على "✏️ تعديل الملف" لتحديد الخدمات.
      </div>`;
    return;
  }

  cardsGrid.innerHTML = requestedSpecs
    .map((sp) => {
      const assign = (caseObj.assignments || []).find((a) => a.specialty === sp);
      const spRules = caseRules.filter((r) => r.specialty === sp);
      const activeSpRules = spRules.filter(isRuleActive);
      const isSelected = currentSelectedSp === sp;
      const staffObj =
        (assign?.staffId ? state.staff.find((s) => s.id === assign.staffId) : null) ||
        (spRules[0]?.staffId ? state.staff.find((s) => s.id === spRules[0].staffId) : null);

      const apptSummaryHtml = activeSpRules.length
        ? activeSpRules
            .map(
              (r) =>
                `<div class="service-appt-line">
                  <span class="badge badge-teal">${esc(getRuleTypeDisplayLabel(r))}</span>
                  <span>${isRuleSingleDateMode(r) ? esc(r.singleDate) : esc((r.daysOfWeek || []).join('، '))}</span>
                  <b dir="ltr">${esc(r.startTime)}–${esc(r.endTime)}</b>
                </div>`
            )
            .join('')
        : '<span class="muted-text">⏳ لم يتم جدولة موعد لهذه الخدمة بعد</span>';

      return `<div class="service-flow-card ${isSelected ? 'active' : ''}">
        <div class="service-flow-row"><b>1. التخصص / الخدمة:</b> <span class="badge badge-purple">${esc(sp)}</span></div>
        <div class="service-flow-row"><b>2. الأخصائي:</b> ${staffObj ? `${esc(staffObj.name)} <span class="badge badge-green">متاح للجدولة</span>` : '<span class="muted-text">لم يُحدد بعد</span>'}</div>
        <div class="service-flow-row"><b>3. الموعد:</b> ${apptSummaryHtml}</div>
        <div class="row-btns" style="margin-top:6px">
          <button type="button" class="small ${isSelected ? 'teal' : 'blue'}" onclick="selectCaseServiceForSchedule('${esc(sp)}','${esc(staffObj?.id || assign?.staffId || '')}')">
            ${activeSpRules.length ? '🗓️ تعديل / إضافة موعد للخدمة' : '🗓️ تحديد الموعد الآن'}
          </button>
        </div>
      </div>`;
    })
    .join('');
}

function syncWeekdayChipsUI() {
  const wrap = document.getElementById('csWeekdaysWrap');
  if (!wrap) return;
  const set = new Set(uiState.selectedDays || []);
  wrap.querySelectorAll('button[data-day]').forEach((btn) => {
    const day = btn.getAttribute('data-day');
    const active = set.has(day);
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function syncModeUI() {
  const modes = {
    recurring: document.getElementById('csModeRecurring'),
    custom: document.getElementById('csModeCustom'),
    eval_followup: document.getElementById('csModeEval'),
  };
  Object.entries(modes).forEach(([k, btn]) => {
    if (btn) btn.classList.toggle('active', uiState.mode === k);
  });

  const customSubRow = document.getElementById('csCustomSubRow');
  const evalSubRow = document.getElementById('csEvalSubRow');
  const weekdaysRow = document.getElementById('csWeekdaysRow');
  const rangeRow = document.getElementById('csDateRangeRow');
  const endDateWrap = document.getElementById('csEndDateWrap');
  const singleRow = document.getElementById('csSingleDateRow');

  if (customSubRow) customSubRow.style.display = uiState.mode === 'custom' ? 'flex' : 'none';
  if (evalSubRow) evalSubRow.style.display = uiState.mode === 'eval_followup' ? 'flex' : 'none';

  const btnCustomSingle = document.getElementById('csCustomSpanSingle');
  const btnCustomRange = document.getElementById('csCustomSpanRange');
  if (btnCustomSingle) btnCustomSingle.classList.toggle('active', uiState.customSpan === 'single_date');
  if (btnCustomRange) btnCustomRange.classList.toggle('active', uiState.customSpan === 'date_range');

  const btnEvalInit = document.getElementById('csEvalKindInitial');
  const btnEvalFollow = document.getElementById('csEvalKindFollow');
  if (btnEvalInit) btnEvalInit.classList.toggle('active', uiState.evalKind === 'تقييم أولي');
  if (btnEvalFollow) btnEvalFollow.classList.toggle('active', uiState.evalKind === 'متابعة دورية');

  const showSingleDate = uiState.mode === 'eval_followup' || (uiState.mode === 'custom' && uiState.customSpan === 'single_date');
  const showWeekdays = !showSingleDate;
  const showDateRange = !showSingleDate;
  const showEndDate = uiState.mode === 'custom' && uiState.customSpan === 'date_range';

  if (weekdaysRow) weekdaysRow.style.display = showWeekdays ? 'block' : 'none';
  if (rangeRow) rangeRow.style.display = showDateRange ? 'grid' : 'none';
  if (endDateWrap) endDateWrap.style.display = showEndDate ? 'block' : 'none';
  if (singleRow) singleRow.style.display = showSingleDate ? 'block' : 'none';

  const startEl = document.getElementById('csStartDate');
  if (startEl && !startEl.value) startEl.value = getTodayISO();
  const singleEl = document.getElementById('csSingleDate');
  if (singleEl && !singleEl.value) singleEl.value = getTodayISO();
}

export function renderSpecialistAvailabilityPreview() {
  const panel = document.getElementById('csSpecialistPreviewPanel');
  if (!panel) return;
  const st = getSelectedStaffObj();
  const caseObj = getSelectedCaseObj();
  const branch = caseObj?.branch ? normalizeBranchName(caseObj.branch) : st?.branch || 'الابعاديه';
  const wh = getEffectiveWorkHours(branch);

  if (!st) {
    panel.innerHTML = `<div class="muted-text">اختر <b>الأخصائي</b> لعرض جدوله الأسبوعي المباشر والفترات المحجوزة والمتاحة له قبل الحفظ.</div>`;
    return;
  }

  const today = getTodayISO();
  const stRules = dedupCaseRules(state.caseSchedules || []).filter((r) => {
    if (uiState.editingRuleId && r.id === uiState.editingRuleId) return false;
    if (!isRuleActive(r)) return false;
    if (!isCaseActiveForFutureConflict(r.caseCode)) return false;
    const b = getRuleEffectiveBoundsISO(r);
    if (b.end < today) return false;
    return staffMatches(st.id, st.name, r.staffId, r.staffName);
  });

  const stDated = dedupDatedSchedules(state.schedules || []).filter((s) => {
    if (uiState.editingRuleId && s.ruleId === uiState.editingRuleId) return false;
    if (!isDatedScheduleActive(s)) return false;
    if (s.ruleId && !isValidActiveParentRule(s.ruleId, s.date)) return false;
    if (s.scope === 'case' && s.caseCode && !isCaseActiveForFutureConflict(s.caseCode)) return false;
    if (!s.date || s.date < today) return false;
    return staffMatches(st.id, st.name, s.staffId, s.staffName);
  });

  const isSingle = isRuleSingleDateMode({ mode: uiState.mode, customSpan: uiState.customSpan });
  const selectedDaysSet = new Set(
    isSingle
      ? [getArabicWeekdayFromISO(document.getElementById('csSingleDate')?.value || '')].filter(Boolean)
      : uiState.selectedDays || []
  );

  const dayColumnsHtml = WORK_DAYS_LIST.map((day) => {
    const isTarget = selectedDaysSet.has(day);
    const dayRules = stRules.filter((r) => getRuleEffectiveDays(r).includes(day));
    const dayManualDated = stDated.filter((s) => !s.ruleId && getArabicWeekdayFromISO(s.date) === day);

    const rawItems = [
      ...dayRules.map((r) => ({
        start: r.startTime,
        end: r.endTime || minsToTimeStr((parseTimeToMins(r.startTime) || 0) + getRuleDurationMins(r)),
        label: `${r.caseName || r.caseCode} (${r.specialty})`,
        kind: getRuleTypeDisplayLabel(r),
      })),
      ...dayManualDated.map((s) => {
        const b = getDatedScheduleBounds(s, wh.slotMinutes);
        return {
          start: s.time,
          end: b ? minsToTimeStr(b.end) : s.time,
          label: `${s.caseName || s.title} (${s.date})`,
          kind: 'موعد تاريخي',
        };
      }),
    ];

    // منع تكرار نفس الوقت ونفس الحالة داخل عمود اليوم الواحد
    const seenSlots = new Set();
    const items = rawItems
      .filter((it) => {
        const k = `${it.start}|${it.end}|${it.label}`;
        if (seenSlots.has(k)) return false;
        seenSlots.add(k);
        return true;
      })
      .sort((a, b) => (a.start || '').localeCompare(b.start || ''));

    return `<div class="spec-day-col ${isTarget ? 'target-day' : ''}">
      <div class="spec-day-head">
        <span>${esc(day)}</span>
        <span class="badge ${items.length ? 'badge-blue' : 'badge-green'}">${items.length ? `${items.length} محجوز` : 'متاح بالكامل'}</span>
      </div>
      <div class="spec-day-slots">
        ${
          items.length
            ? items
                .map(
                  (it) => `<div class="spec-busy-slot">
                  <div class="slot-time" dir="ltr">${esc(it.start)} – ${esc(it.end)}</div>
                  <div class="slot-meta">${esc(it.label)} · <small>${esc(it.kind)}</small></div>
                </div>`
                )
                .join('')
            : '<div class="spec-free-slot">✅ متاح من ' + esc(wh.startTime) + ' إلى ' + esc(wh.endTime) + '</div>'
        }
      </div>
    </div>`;
  }).join('');

  panel.innerHTML = `
    <div class="section-head-row" style="margin-bottom:6px">
      <div>
        <strong>🗓️ معاينة جدول الأخصائي المباشر: أ/ ${esc(st.name)}</strong>
        <div class="muted-text" style="margin:2px 0 0">الفرع: ${esc(st.branch)} · مواعيد العمل: ${esc(wh.startTime)}–${esc(wh.endTime)} · التزامات نشطة: <b>${stRules.length}</b></div>
      </div>
      <button type="button" class="small teal" onclick="openSpecialistWorkspace('${esc(st.id)}')">📋 فتح ملف وجلسات الأخصائي</button>
    </div>
    <div class="specialist-preview-grid">${dayColumnsHtml}</div>
  `;
}

export function renderSmartSlotRecommendations(autoScroll = false) {
  const box = document.getElementById('csSmartSlotsPanel');
  if (!box) return;
  const caseObj = getSelectedCaseObj();
  const st = getSelectedStaffObj();
  const branch = caseObj?.branch ? normalizeBranchName(caseObj.branch) : st?.branch || 'الابعاديه';
  const startMins = parseTimeToMins(document.getElementById('csStartTime')?.value || '09:00');
  const endMins = parseTimeToMins(document.getElementById('csEndTime')?.value || '09:30');
  const durPreset = parseInt(document.getElementById('csDurationPreset')?.value || '30', 10);
  const duration =
    startMins !== null && endMins !== null && endMins > startMins ? endMins - startMins : durPreset || 30;

  const singleDate = document.getElementById('csSingleDate')?.value || getTodayISO();
  const startDate = document.getElementById('csStartDate')?.value || getTodayISO();
  const endDate = document.getElementById('csEndDate')?.value || '';

  if (!caseObj || !st) {
    box.innerHTML = `<div class="muted-text">اختر <b>الحالة</b> و<b>الأخصائي</b> وحدد الأيام أو التاريخ، ثم سيعرض النظام تلقائياً أنسب الأوقات المتاحة الخالية تماماً من أي تعارض.</div>`;
    return;
  }

  const isSingle = isRuleSingleDateMode({ mode: uiState.mode, customSpan: uiState.customSpan });
  const effectiveDays = isSingle ? [getArabicWeekdayFromISO(singleDate)].filter(Boolean) : uiState.selectedDays;
  if (!effectiveDays.length) {
    box.innerHTML = `<div class="warning-box">⚠️ اختر يوماً واحداً على الأقل من أيام الأسبوع لكي يرشح النظام أوقاتاً متوافقة مع كل الأيام المختارة.</div>`;
    return;
  }

  const slots = findSmartAvailableSlots({
    ignoreRuleId: uiState.editingRuleId,
    caseCode: caseObj.code,
    branch,
    staffId: st.id,
    staffName: st.name,
    mode: uiState.mode,
    customSpan: uiState.customSpan,
    daysOfWeek: effectiveDays,
    singleDate,
    startDate,
    endDate,
    durationMinutes: duration,
    limit: 10,
  });

  if (!slots.length) {
    box.innerHTML = `<div class="warning-box">⚠️ لا توجد فترات (${duration} دقيقة) متاحة بدون تضارب في جميع الأيام المختارة (${esc(effectiveDays.join('، '))}) معاً — جرّب تقليل المدة أو تغيير الأيام أو الأخصائي.</div>`;
    return;
  }

  box.innerHTML = `
    <div style="margin-bottom:6px">
      <b>⚡ أوقات ذكية متاحة بدون أي تضارب</b>
      <small class="muted-text"> (صالحة للأخصائي والحالة معاً في: ${esc(effectiveDays.join('، '))} — مدة ${duration} دقيقة):</small>
    </div>
    <div class="smart-slots-wrap">
      ${slots
        .map(
          (sl) => `<button type="button" class="smart-slot-btn" onclick="applySmartSlotChoice('${esc(sl.startTime)}','${esc(sl.endTime)}')">
          <span class="slot-clock" dir="ltr">🕒 ${esc(sl.startTime)} – ${esc(sl.endTime)}</span>
          <small>${esc(sl.tag)}</small>
        </button>`
        )
        .join('')}
    </div>
  `;
  if (autoScroll) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

export function previewCaseScheduleValidation() {
  const banner = document.getElementById('csConflictBanner');
  const availBadge = document.getElementById('csStaffAvailabilityBadge');
  const caseObj = getSelectedCaseObj();
  const st = getSelectedStaffObj();
  const specialty = document.getElementById('csSpecialtySelect')?.value || '';
  const startTime = document.getElementById('csStartTime')?.value || '';
  const endTime = document.getElementById('csEndTime')?.value || '';
  const singleDate = document.getElementById('csSingleDate')?.value || '';
  const startDate = document.getElementById('csStartDate')?.value || getTodayISO();
  const endDate = document.getElementById('csEndDate')?.value || '';
  const branch = caseObj?.branch ? normalizeBranchName(caseObj.branch) : st?.branch || 'الابعاديه';

  renderSpecialistAvailabilityPreview();
  renderSmartSlotRecommendations(false);

  if (availBadge) {
    if (!st) {
      availBadge.className = 'staff-avail-badge neutral';
      availBadge.textContent = 'ℹ️ اختر الأخصائي لعرض حالة الإتاحة الفعلية';
    } else {
      availBadge.className = 'staff-avail-badge ok';
      availBadge.textContent = `🟢 أ/ ${st.name}: متاح في التوقيت المختار`;
    }
  }

  if (!banner) return;

  if (!caseObj || !st) {
    banner.style.display = 'none';
    banner.innerHTML = '';
    return;
  }

  const startMins = parseTimeToMins(startTime);
  const endMins = parseTimeToMins(endTime);
  if (startMins === null || endMins === null) {
    banner.style.display = 'none';
    return;
  }
  if (endMins <= startMins) {
    banner.style.display = 'block';
    banner.className = 'warning-box';
    banner.innerHTML = '🚫 وقت النهاية يجب أن يكون بعد وقت البداية.';
    return;
  }

  const isSingle = isRuleSingleDateMode({ mode: uiState.mode, customSpan: uiState.customSpan });
  if (!isSingle && (!uiState.selectedDays || !uiState.selectedDays.length)) {
    banner.style.display = 'block';
    banner.className = 'warning-box';
    banner.innerHTML = '⚠️ حدد أيام الأسبوع المطلوبة أولاً (مثلاً الأحد والخميس).';
    return;
  }

  const check = checkCaseScheduleConflict({
    ignoreRuleId: uiState.editingRuleId,
    caseCode: caseObj.code,
    branch,
    specialty,
    staffId: st.id,
    staffName: st.name,
    mode: uiState.mode,
    customSpan: uiState.customSpan,
    evalKind: uiState.evalKind,
    daysOfWeek: uiState.selectedDays,
    singleDate,
    startDate,
    endDate,
    startTime,
    endTime,
  });

  if (availBadge) {
    const staffConflict = check.conflicts.find((c) => c.kind === 'staff');
    if (staffConflict) {
      availBadge.className = 'staff-avail-badge busy';
      availBadge.textContent = `🔴 أ/ ${st.name}: مشغول فعلياً في هذا التوقيت (${startTime}–${endTime})`;
    } else {
      availBadge.className = 'staff-avail-badge ok';
      availBadge.textContent = `🟢 أ/ ${st.name}: متاح بالكامل (${startTime}–${endTime})`;
    }
  }

  const errEl = document.getElementById('csFormError');
  if (errEl && check.conflicts.length === 0) {
    errEl.textContent = '';
  }

  if (check.conflicts.length === 0 && check.warnings.length === 0) {
    banner.style.display = 'block';
    banner.className = 'info-box';
    const dur = endMins - startMins;
    const daysLabel = isSingle
      ? `${singleDate} (${getArabicWeekdayFromISO(singleDate)})`
      : uiState.selectedDays.join('، ');
    banner.innerHTML = `✅ التوقيت متاح بالكامل وبدون أي تضارب (${esc(startTime)} – ${esc(endTime)} · ${dur} دقيقة) للأخصائي أ/ ${esc(st.name)} وللحالة (${esc(caseObj.name)}) في [${esc(daysLabel)}].`;
    return;
  }

  banner.style.display = 'block';
  banner.className = 'warning-box';
  banner.innerHTML = `
    ${check.conflicts.map((c) => `<div>🚫 <b>${esc(c.message)}</b></div>`).join('')}
    ${check.warnings.map((w) => `<div>⚠️ ${esc(w)}</div>`).join('')}
  `;
}

function renderRuleCardHtml(r) {
  const active = isRuleActive(r);
  const modeBadge =
    r.mode === 'recurring'
      ? '<span class="badge badge-green">مواعيد دائمة 🔄</span>'
      : r.mode === 'eval_followup'
        ? `<span class="badge badge-yellow">${esc(r.evalKind || 'تقييم أولي')} 📋 (${esc(r.singleDate)})</span>`
        : isRuleDateRangeMode(r)
          ? `<span class="badge badge-purple">موعد مخصص — فترة 📆 (${esc(r.startDate)} → ${esc(r.endDate)})</span>`
          : `<span class="badge badge-blue">موعد مخصص — محدد 📌 (${esc(r.singleDate)})</span>`;
  const daysBadge = isRuleSingleDateMode(r)
    ? `${esc(getArabicWeekdayFromISO(r.singleDate))} (${esc(r.singleDate)})`
    : esc((r.daysOfWeek || []).join('، '));
  const stObj = state.staff.find((s) => s.id === r.staffId || s.name === r.staffName);
  const dur = getRuleDurationMins(r);

  return `<div class="schedule-rule-card ${r.mode === 'eval_followup' ? 'eval-rule-card' : ''} ${active ? '' : 'paused'}">
    <div class="section-head-row" style="margin-bottom:4px">
      <div>
        ${modeBadge}
        <span class="badge ${active ? 'badge-blue' : 'badge-gray'}">${esc(r.status || 'نشط 🔄')}</span>
        <strong style="margin-inline-start:6px">${daysBadge}</strong>
      </div>
      <span class="badge badge-teal" dir="ltr">🕒 ${esc(r.startTime)} – ${esc(r.endTime)} (${dur}د)</span>
    </div>
    <div class="meta">
      🎯 الخدمة: <b>${esc(r.specialty)}</b> ·
      👥 الأخصائي: ${stObj ? `<button type="button" class="link-chip" onclick="viewStaffModal('${esc(stObj.id)}')">${esc(r.staffName)}</button>` : esc(r.staffName || '—')}
      ${r.mode === 'recurring' ? ` · يبدأ من: ${esc(r.startDate || 'اليوم')} (مستمر أسبوعياً)` : ''}
      ${r.notes ? ` · 📝 ${esc(r.notes)}` : ''}
    </div>
    <div class="row-btns" style="margin-top:6px">
      <button type="button" class="small teal" data-open-fullscreen onclick="openNestedCaseAppointmentModal('${esc(r.caseCode)}','${esc(r.id)}')">🪟 عرض / تعديل بملء الشاشة</button>
      <button type="button" class="small" onclick="editCaseScheduleRule('${esc(r.id)}')">✏️ تعديل</button>
      <button type="button" class="small ${active ? 'orange' : 'green'}" onclick="toggleCaseScheduleRuleStatus('${esc(r.id)}')">${active ? '⏸️ إيقاف مؤقت' : '▶️ تفعيل واستئناف'}</button>
      <button type="button" class="small red" onclick="confirmSafeDeleteRule(this,'${esc(r.id)}')">🗑️ حذف</button>
    </div>
  </div>`;
}

function renderCaseScheduleRulesAndOccurrences(caseObj) {
  const rulesWrap = document.getElementById('csRulesList');
  const evalWrap = document.getElementById('csEvalFollowupList');
  const syncedWrap = document.getElementById('csSyncedList');
  if (!rulesWrap || !syncedWrap) return;

  const allCaseRules = caseObj
    ? dedupCaseRules((state.caseSchedules || []).filter((r) => r.caseCode === caseObj.code))
    : [];
  const rulesTabBadge = document.getElementById('csTabRecordsCount');
  if (rulesTabBadge) rulesTabBadge.textContent = String(allCaseRules.length);

  if (!caseObj) {
    rulesWrap.innerHTML = '<p class="muted-text">اختر حالة لعرض خطط مواعيدها الدائمة والمخصصة.</p>';
    if (evalWrap) evalWrap.innerHTML = '<p class="muted-text">لا توجد مواعيد تقييم أو متابعة مسجلة.</p>';
    syncedWrap.innerHTML = '<p class="muted-text">لا توجد جلسات متزامنة للعرض.</p>';
    return;
  }

  const regularRules = allCaseRules.filter((r) => r.mode !== 'eval_followup');
  const evalRules = allCaseRules.filter((r) => r.mode === 'eval_followup');

  if (!regularRules.length) {
    rulesWrap.innerHTML = `<p class="muted-text">لا توجد مواعيد دائمة أو مخصصة للحالة (${esc(caseObj.name)}) حتى الآن — أضف أول موعد من النموذج.</p>`;
  } else {
    const grouped = new Map();
    regularRules.forEach((r) => {
      const k = r.specialty || 'خدمة عامة';
      if (!grouped.has(k)) grouped.set(k, []);
      grouped.get(k).push(r);
    });

    rulesWrap.innerHTML = [...grouped.entries()]
      .map(([spec, list]) => {
        return `<div class="service-group-block">
          <div class="service-group-title">🎯 تخصص / خدمة: ${esc(spec)} <span class="badge badge-gray">${list.length}</span></div>
          ${list.map(renderRuleCardHtml).join('')}
        </div>`;
      })
      .join('');
  }

  if (evalWrap) {
    evalWrap.innerHTML = evalRules.length
      ? evalRules.map(renderRuleCardHtml).join('')
      : `<p class="muted-text">لا توجد جلسات تقييم أولي أو متابعة دورية منفصلة مسجلة لهذه الحالة بعد.</p>`;
  }

  const today = getTodayISO();
  const syncedInstances = dedupDatedSchedules(
    (state.schedules || []).filter(
      (s) =>
        s.caseCode === caseObj.code &&
        (!s.ruleId || isValidActiveParentRule(s.ruleId, s.date)) &&
        (!s.date || s.date >= today || s.status !== 'مجدول 🕒')
    )
  )
    .sort((a, b) => `${a.date || ''} ${a.time || ''}`.localeCompare(`${b.date || ''} ${b.time || ''}`))
    .slice(0, 30);

  syncedWrap.innerHTML = syncedInstances.length
    ? `<div class="table-wrap"><table>
        <thead><tr><th>التاريخ واليوم</th><th>الوقت</th><th>التخصص / النوع</th><th>الأخصائي</th><th>الحالة</th><th>إجراء سريع</th></tr></thead>
        <tbody>
          ${syncedInstances
            .map(
              (s) => `<tr>
              <td><button type="button" class="link-chip" onclick="viewScheduleModal('${esc(s.id)}')"><b>${esc(s.date)}</b><br><small>${esc(getArabicWeekdayFromISO(s.date))}</small></button></td>
              <td dir="ltr">${esc(s.time || '—')}${s.endTime ? ` – ${esc(s.endTime)}` : ''}</td>
              <td>${esc(s.specialty || s.type)}<br><small>${s.ruleId ? 'مزامن تلقائياً 🔄' : 'موعد مسجل'}</small></td>
              <td>${esc(s.staffName || '—')}</td>
              <td><span class="badge ${(s.status || '').includes('تم الحضور') ? 'badge-green' : (s.status || '').includes('غائب') || (s.status || '').includes('ملغي') ? 'badge-red' : 'badge-blue'}">${esc(s.status)}</span></td>
              <td>
                <div class="row-btns" style="flex-wrap:nowrap">
                  <button type="button" class="small green" onclick="applyTodaySessionAction('${esc(s.id)}','done')" title="تم الحضور">✅</button>
                  <button type="button" class="small orange" onclick="applyTodaySessionAction('${esc(s.id)}','absent')" title="غائب">⚠️</button>
                  <button type="button" class="small" onclick="${s.ruleId ? `editCaseScheduleRule('${esc(s.ruleId)}')` : `editSchedule('${esc(s.id)}')`}" title="تعديل الموعد">✏️</button>
                  <button type="button" class="small red" onclick="confirmSafeDeleteOccurrence(this,'${esc(s.id)}')" title="حذف هذه الجلسة">🗑️</button>
                </div>
              </td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table></div>`
    : '<p class="muted-text">لا توجد جلسات قادمة مسجلة لهذه الحالة في جدول المركز.</p>';
}

// ===== دوال التفاعل الخاصة بتبويب مواعيد الحالة =====
export function renderCaseAppointmentsTab(preferredCaseCode = '', preferredSpecialty = '', preferredStaffId = '') {
  deduplicateSchedulesAndRules();
  const activeCode = populateCaseSelector(preferredCaseCode);
  const caseObj = state.cases.find((c) => c.code === activeCode) || null;
  populateSpecialtyAndStaffSelectors(caseObj, preferredSpecialty, preferredStaffId);
  renderCaseServicesQuickBar(caseObj);
  syncWeekdayChipsUI();
  syncModeUI();
  previewCaseScheduleValidation();
  renderCaseScheduleRulesAndOccurrences(caseObj);
  showCaseApptPanel(uiState.activePanel || 'form');
}

export function openCaseAppointmentsTab(caseCode = '', editRuleId = '', preferredSpecialty = '', preferredStaffId = '') {
  uiState.activePanel = 'form';
  if (typeof window.showMainTab === 'function') window.showMainTab('sec-case');
  if (typeof window.showSectionSubTab === 'function') window.showSectionSubTab('sec-case', 'sc-appointments');
  renderCaseAppointmentsTab(caseCode, preferredSpecialty, preferredStaffId);
  if (editRuleId) {
    editCaseScheduleRule(editRuleId);
  }
  const sec = document.getElementById('sec-case');
  if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function onCaseAppointmentCaseChange() {
  const code = document.getElementById('csCaseSelect')?.value || '';
  clearCaseScheduleForm(false);
  renderCaseAppointmentsTab(code);
}

export function setCaseScheduleMode(mode) {
  if (mode === 'single') {
    uiState.mode = 'custom';
    uiState.customSpan = 'single_date';
  } else if (mode === 'custom_range') {
    uiState.mode = 'custom';
    uiState.customSpan = 'date_range';
  } else {
    uiState.mode = ['recurring', 'custom', 'eval_followup'].includes(mode) ? mode : 'recurring';
  }
  syncModeUI();
  previewCaseScheduleValidation();
}

export function setCaseCustomSpan(span) {
  uiState.mode = 'custom';
  uiState.customSpan = span === 'date_range' ? 'date_range' : 'single_date';
  syncModeUI();
  previewCaseScheduleValidation();
}

export function setCaseEvalKind(kind) {
  uiState.mode = 'eval_followup';
  uiState.evalKind = kind === 'متابعة دورية' ? 'متابعة دورية' : 'تقييم أولي';
  syncModeUI();
  previewCaseScheduleValidation();
}

export function toggleCaseScheduleWeekday(dayName) {
  const set = new Set(uiState.selectedDays || []);
  if (set.has(dayName)) {
    set.delete(dayName);
  } else {
    set.add(dayName);
  }
  uiState.selectedDays = WORK_DAYS_LIST.filter((d) => set.has(d));
  syncWeekdayChipsUI();
  previewCaseScheduleValidation();
}

export function setCaseScheduleDurationPreset(mins) {
  const dur = Math.max(15, parseInt(mins, 10) || 30);
  const presetEl = document.getElementById('csDurationPreset');
  if (presetEl) presetEl.value = String(dur);
  const startEl = document.getElementById('csStartTime');
  const endEl = document.getElementById('csEndTime');
  const sMins = parseTimeToMins(startEl?.value || '09:00');
  if (sMins !== null && endEl) {
    endEl.value = minsToTimeStr(sMins + dur);
  }
  previewCaseScheduleValidation();
}

export function onCaseStartTimeChanged() {
  const startEl = document.getElementById('csStartTime');
  const endEl = document.getElementById('csEndTime');
  const dur = parseInt(document.getElementById('csDurationPreset')?.value || '30', 10) || 30;
  const sMins = parseTimeToMins(startEl?.value || '');
  if (sMins !== null && endEl) {
    endEl.value = minsToTimeStr(sMins + dur);
  }
  previewCaseScheduleValidation();
}

export function selectCaseServiceForSchedule(specialty, preferredStaffId = '') {
  const spSel = document.getElementById('csSpecialtySelect');
  if (spSel && specialty && [...spSel.options].some((o) => o.value === specialty)) {
    spSel.value = specialty;
  }
  const caseObj = getSelectedCaseObj();
  populateSpecialtyAndStaffSelectors(caseObj, specialty, preferredStaffId);
  renderCaseServicesQuickBar(caseObj);
  previewCaseScheduleValidation();
  showToast(`🎯 تم اختيار خدمة (${specialty})`);
}

export function prepareAnotherServiceForCase() {
  const caseObj = getSelectedCaseObj();
  if (!caseObj) {
    showToast('⚠️ اختر الحالة أولاً');
    return;
  }
  clearCaseScheduleForm(false);
  const requested = getAllServicesForCase(caseObj);
  const scheduledSet = new Set(
    (state.caseSchedules || [])
      .filter((r) => r.caseCode === caseObj.code && isRuleActive(r))
      .map((r) => r.specialty)
  );
  const currentSp = document.getElementById('csSpecialtySelect')?.value || '';
  const allSps = getSpecialtiesList();
  const nextUnscheduled =
    requested.find((sp) => sp !== currentSp && !scheduledSet.has(sp)) ||
    allSps.find((sp) => sp !== currentSp && !scheduledSet.has(sp)) ||
    allSps.find((sp) => sp !== currentSp) ||
    currentSp;

  const assign = (caseObj.assignments || []).find((a) => a.specialty === nextUnscheduled);
  populateSpecialtyAndStaffSelectors(caseObj, nextUnscheduled, assign?.staffId || '');
  renderCaseServicesQuickBar(caseObj);
  previewCaseScheduleValidation();
  showCaseApptPanel('form');

  const card = document.getElementById('csRuleFormCard');
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  showToast(`➕ جاهز لإضافة خدمة أخرى للحالة: ${nextUnscheduled}`);
}

export function applySmartSlotChoice(startTime, endTime) {
  const startEl = document.getElementById('csStartTime');
  const endEl = document.getElementById('csEndTime');
  if (startEl) startEl.value = startTime;
  if (endEl) endEl.value = endTime;
  previewCaseScheduleValidation();
  showToast(`⚡ تم تطبيق التوقيت المتاح (${startTime} – ${endTime})`);
}

export function clearCaseScheduleForm(resetDays = true) {
  uiState.editingRuleId = null;
  if (resetDays) {
    uiState.mode = 'recurring';
    uiState.customSpan = 'single_date';
    uiState.evalKind = 'تقييم أولي';
    uiState.selectedDays = ['الأحد', 'الثلاثاء'];
  }
  const titleEl = document.getElementById('csRuleFormTitle');
  if (titleEl) titleEl.textContent = '🗓️ تحديد موعد الخدمة للحالة';
  const notesEl = document.getElementById('csNotes');
  if (notesEl) notesEl.value = '';
  const statusEl = document.getElementById('csStatusSelect');
  if (statusEl) statusEl.value = 'نشط 🔄';
  const errEl = document.getElementById('csFormError');
  if (errEl) errEl.textContent = '';
  const startEl = document.getElementById('csStartTime');
  if (startEl && !startEl.value) startEl.value = '09:00';
  const endEl = document.getElementById('csEndTime');
  if (endEl && !endEl.value) endEl.value = '09:30';
  syncWeekdayChipsUI();
  syncModeUI();
  previewCaseScheduleValidation();
}

export function saveCaseScheduleRule() {
  const errEl = document.getElementById('csFormError');
  if (errEl) errEl.textContent = '';

  const caseObj = getSelectedCaseObj();
  const st = getSelectedStaffObj();
  const specialty = document.getElementById('csSpecialtySelect')?.value || '';
  const startTime = document.getElementById('csStartTime')?.value || '';
  const endTime = document.getElementById('csEndTime')?.value || '';
  const singleDate = document.getElementById('csSingleDate')?.value || '';
  const startDate = document.getElementById('csStartDate')?.value || getTodayISO();
  const endDate = document.getElementById('csEndDate')?.value || '';
  const status = document.getElementById('csStatusSelect')?.value || 'نشط 🔄';
  const notes = (document.getElementById('csNotes')?.value || '').trim();

  if (!caseObj) {
    if (errEl) errEl.textContent = '❌ اختر الحالة أولاً.';
    return;
  }
  if (!specialty) {
    if (errEl) errEl.textContent = '❌ اختر الخدمة / التخصص المطلوب.';
    return;
  }
  if (!st) {
    if (errEl) errEl.textContent = '❌ اختر الأخصائي المسؤول عن هذه الخدمة.';
    return;
  }

  const startMins = parseTimeToMins(startTime);
  const endMins = parseTimeToMins(endTime);
  if (startMins === null || endMins === null || endMins <= startMins) {
    if (errEl) errEl.textContent = '❌ يجب تحديد وقت بداية ووقت نهاية صحيحين (وقت النهاية بعد البداية).';
    return;
  }

  const isSingle = isRuleSingleDateMode({ mode: uiState.mode, customSpan: uiState.customSpan });
  const isRange = isRuleDateRangeMode({ mode: uiState.mode, customSpan: uiState.customSpan });

  if (isSingle) {
    if (!singleDate) {
      if (errEl) errEl.textContent = '❌ اختر تاريخ الموعد المحدد.';
      return;
    }
  } else {
    if (!uiState.selectedDays || !uiState.selectedDays.length) {
      if (errEl) errEl.textContent = '❌ اختر يوماً واحداً على الأقل من أيام الأسبوع.';
      return;
    }
    if (isRange && (!endDate || endDate < startDate)) {
      if (errEl) errEl.textContent = '❌ في الفترة المحددة يجب أن يكون تاريخ الانتهاء بعد أو يساوي تاريخ البداية.';
      return;
    }
  }

  const branch = normalizeBranchName(caseObj.branch || st.branch || 'الابعاديه');
  const check = checkCaseScheduleConflict({
    ignoreRuleId: uiState.editingRuleId,
    caseCode: caseObj.code,
    branch,
    specialty,
    staffId: st.id,
    staffName: st.name,
    mode: uiState.mode,
    customSpan: uiState.customSpan,
    evalKind: uiState.evalKind,
    daysOfWeek: uiState.selectedDays,
    singleDate,
    startDate,
    endDate,
    startTime,
    endTime,
  });

  if (isRuleActive({ status }) && check.conflicts.length > 0) {
    if (errEl) errEl.textContent = `🚫 ${check.conflicts[0].message}`;
    previewCaseScheduleValidation();
    showToast('🚫 تم المنع: يوجد تضارب فعلي في الموعد — اختر وقتاً من الترشيحات الذكية', 4500);
    return;
  }

  state.caseSchedules = Array.isArray(state.caseSchedules) ? state.caseSchedules : [];
  const existingIdx = uiState.editingRuleId
    ? state.caseSchedules.findIndex((r) => r.id === uiState.editingRuleId)
    : -1;
  const oldRule = existingIdx >= 0 ? state.caseSchedules[existingIdx] : null;
  const rule = {
    id: oldRule?.id || `CSR-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    caseCode: caseObj.code,
    caseName: caseObj.name,
    branch,
    specialty,
    staffId: st.id,
    staffName: st.name,
    mode: uiState.mode,
    customSpan: uiState.mode === 'custom' ? uiState.customSpan : '',
    evalKind: uiState.mode === 'eval_followup' ? uiState.evalKind : '',
    daysOfWeek: isSingle ? [getArabicWeekdayFromISO(singleDate)].filter(Boolean) : [...uiState.selectedDays],
    singleDate: isSingle ? singleDate : '',
    startDate: isSingle ? singleDate : startDate,
    endDate: isRange ? endDate : '',
    startTime,
    endTime,
    duration: endMins - startMins,
    excludedDates: Array.isArray(oldRule?.excludedDates) ? [...oldRule.excludedDates] : [],
    status,
    notes,
    createdAtISO: oldRule?.createdAtISO || getTodayISO(),
    updatedAtMs: Date.now(),
  };

  if (existingIdx >= 0) {
    state.caseSchedules[existingIdx] = rule;
  } else {
    state.caseSchedules.unshift(rule);
  }

  // تأكد من تحديث الخدمات والتوزيع على ملف الحالة بشكل فعلي (بما في ذلك تحديث الأخصائي عند التعديل)
  if (!caseObj.assignments) caseObj.assignments = [];
  const existingAssign = caseObj.assignments.find((a) => a.specialty === specialty);
  if (!existingAssign) {
    caseObj.assignments.push({ specialty, staffId: st.id, staffName: st.name });
  } else {
    existingAssign.staffId = st.id;
    existingAssign.staffName = st.name;
  }
  const existingServices = String(caseObj.services || '')
    .split(/\s*-\s*|[،,+|]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!existingServices.includes(specialty)) {
    caseObj.services = [...existingServices, specialty].join(' - ');
  }
  caseObj.updatedAtMs = Date.now();

  deduplicateSchedulesAndRules();
  const syncRes = syncRuleToMasterSchedules(rule);

  clearCaseScheduleForm(false);
  const saveRes = saveAll(true, ['caseSchedules', 'schedules', 'cases', 'tombstones'], { force: true });
  refreshAllViews();
  if (typeof window.refreshOpenCasePreview === 'function') {
    window.refreshOpenCasePreview(caseObj.code);
  }
  if (saveRes && saveRes.storageOk === false) {
    showToast('⚠️ تم التحديث في الذاكرة المؤقتة لكن مساحة التخزين المحلي ممتلئة — يرجى التصدير JSON');
    return;
  }
  notifySaved(
    `${existingIdx >= 0 ? 'تعديل خطة مواعيد' : 'مواعيد'} (${caseObj.name} · ${specialty}) ومزامنة ${syncRes.added + syncRes.updated} جلسة`
  );
}

export function editCaseScheduleRule(ruleId) {
  const rule = (state.caseSchedules || []).find((r) => r.id === ruleId);
  if (!rule) return;

  showCaseApptPanel('form');
  uiState.editingRuleId = rule.id;
  if (rule.mode === 'single') {
    uiState.mode = 'custom';
    uiState.customSpan = 'single_date';
  } else if (rule.mode === 'custom_range') {
    uiState.mode = 'custom';
    uiState.customSpan = 'date_range';
  } else {
    uiState.mode = ['recurring', 'custom', 'eval_followup'].includes(rule.mode) ? rule.mode : 'recurring';
    uiState.customSpan = rule.customSpan || 'single_date';
    uiState.evalKind = rule.evalKind || 'تقييم أولي';
  }
  uiState.selectedDays = Array.isArray(rule.daysOfWeek) ? [...rule.daysOfWeek] : [];

  populateCaseSelector(rule.caseCode);
  const caseObj = state.cases.find((c) => c.code === rule.caseCode) || null;
  const resolvedStaffId =
    rule.staffId ||
    state.staff.find((s) => !isPlaceholderStaffName(rule.staffName) && normalizeArabicComparable(s.name) === normalizeArabicComparable(rule.staffName))?.id ||
    '';
  populateSpecialtyAndStaffSelectors(caseObj, rule.specialty || '', resolvedStaffId);

  const dur = getRuleDurationMins(rule);
  const startVal = rule.startTime || '09:00';
  const startM = parseTimeToMins(startVal) ?? 9 * 60;
  const endVal = rule.endTime || minsToTimeStr(startM + dur);

  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
  };
  setVal('csCaseSelect', rule.caseCode);
  setVal('csSpecialtySelect', rule.specialty || '');
  setVal('csStaffSelect', resolvedStaffId);
  setVal('csStartTime', startVal);
  setVal('csEndTime', endVal);
  setVal('csSingleDate', rule.singleDate || getTodayISO());
  setVal('csStartDate', rule.startDate || getTodayISO());
  setVal('csEndDate', rule.endDate || '');
  setVal('csStatusSelect', rule.status || 'نشط 🔄');
  setVal('csNotes', rule.notes || '');

  const durSel = document.getElementById('csDurationPreset');
  if (durSel && [...durSel.options].some((o) => o.value === String(dur))) {
    durSel.value = String(dur);
  }

  const titleEl = document.getElementById('csRuleFormTitle');
  if (titleEl) titleEl.textContent = `✏️ تعديل موعد (${rule.caseName} — ${rule.specialty})`;

  renderCaseServicesQuickBar(caseObj);
  syncWeekdayChipsUI();
  syncModeUI();
  previewCaseScheduleValidation();
  renderCaseScheduleRulesAndOccurrences(caseObj);

  const sec = document.getElementById('csRuleFormCard');
  if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  showToast('✏️ عدّل بيانات الموعد واضغط حفظ لتحديث جدول المركز والأخصائي تلقائياً');
}

export function updateCaseScheduleRuleInline(ruleId, patch = {}) {
  const idx = (state.caseSchedules || []).findIndex((r) => r.id === ruleId);
  if (idx < 0) return { ok: false, error: 'الخطة غير موجودة' };
  const oldRule = state.caseSchedules[idx];

  const mode = patch.mode || oldRule.mode || 'recurring';
  const customSpan =
    patch.customSpan ||
    (mode === 'custom' ? oldRule.customSpan || 'single_date' : mode === 'custom_range' ? 'date_range' : '');
  const evalKind = patch.evalKind || (mode === 'eval_followup' ? oldRule.evalKind || 'تقييم أولي' : '');
  const singleDate = patch.singleDate !== undefined ? patch.singleDate : oldRule.singleDate || getTodayISO();
  const startDate = patch.startDate !== undefined ? patch.startDate : oldRule.startDate || getTodayISO();
  const endDate = patch.endDate !== undefined ? patch.endDate : oldRule.endDate || '';
  const startTime = patch.startTime || oldRule.startTime || '09:00';
  const startMins = parseTimeToMins(startTime);
  const fallbackEndTime =
    startMins !== null ? minsToTimeStr(startMins + getRuleDurationMins(oldRule)) : oldRule.endTime || '09:30';
  const endTime =
    patch.endTime ||
    (!patch.startTime || patch.startTime === oldRule.startTime ? oldRule.endTime || fallbackEndTime : fallbackEndTime);
  const specialty = patch.specialty || oldRule.specialty || '';
  const status = patch.status || oldRule.status || 'نشط 🔄';
  const notes = patch.notes !== undefined ? String(patch.notes).trim() : oldRule.notes || '';
  const staffId = patch.staffId !== undefined ? patch.staffId : oldRule.staffId || '';
  const stObj = staffId
    ? state.staff.find((s) => s.id === staffId)
    : state.staff.find((s) => normalizeArabicComparable(s.name) === normalizeArabicComparable(patch.staffName || oldRule.staffName));
  const staffName = stObj?.name || patch.staffName || oldRule.staffName || '';

  const isSingle = isRuleSingleDateMode({ mode, customSpan });
  const isRange = isRuleDateRangeMode({ mode, customSpan });
  const daysOfWeek = isSingle
    ? [getArabicWeekdayFromISO(singleDate)].filter(Boolean)
    : Array.isArray(patch.daysOfWeek)
      ? WORK_DAYS_LIST.filter((d) => patch.daysOfWeek.includes(d))
      : [...(oldRule.daysOfWeek || [])];

  const endMins = parseTimeToMins(endTime);
  if (startMins === null || endMins === null || endMins <= startMins) {
    return { ok: false, error: 'وقت البداية والنهاية غير صحيحين (يجب أن يكون النهاية بعد البداية).' };
  }
  if (isSingle && !singleDate) {
    return { ok: false, error: 'يجب تحديد تاريخ الموعد.' };
  }
  if (!isSingle && !daysOfWeek.length) {
    return { ok: false, error: 'يجب اختيار يوم واحد على الأقل.' };
  }
  if (isRange && (!endDate || endDate < startDate)) {
    return { ok: false, error: 'تاريخ نهاية الفترة يجب أن يكون مساوياً أو بعد البداية.' };
  }

  const branch = normalizeBranchName(oldRule.branch || stObj?.branch || 'الابعاديه');
  const check = checkCaseScheduleConflict({
    ignoreRuleId: ruleId,
    caseCode: oldRule.caseCode,
    branch,
    specialty,
    staffId: stObj?.id || staffId,
    staffName,
    mode,
    customSpan,
    evalKind,
    daysOfWeek,
    singleDate,
    startDate,
    endDate,
    startTime,
    endTime,
  });

  if (isRuleActive({ status }) && check.conflicts.length > 0) {
    return { ok: false, error: check.conflicts[0].message };
  }

  const updatedRule = {
    ...oldRule,
    branch,
    specialty,
    staffId: stObj?.id || staffId,
    staffName,
    mode,
    customSpan: mode === 'custom' ? customSpan : '',
    evalKind: mode === 'eval_followup' ? evalKind : '',
    daysOfWeek,
    singleDate: isSingle ? singleDate : '',
    startDate: isSingle ? singleDate : startDate,
    endDate: isRange ? endDate : '',
    startTime,
    endTime,
    duration: endMins - startMins,
    excludedDates: Array.isArray(oldRule.excludedDates) ? [...oldRule.excludedDates] : [],
    status,
    notes,
    updatedAtMs: Date.now(),
  };

  state.caseSchedules[idx] = updatedRule;

  // مزامنة التخصص والأخصائي داخل سجل الحالة أيضاً لتجنب أي تعديل شكلي
  const caseObj = (state.cases || []).find((c) => c.code === updatedRule.caseCode);
  if (caseObj) {
    if (!caseObj.assignments) caseObj.assignments = [];
    const existingAssign = caseObj.assignments.find((a) => a.specialty === specialty);
    if (!existingAssign) {
      caseObj.assignments.push({ specialty, staffId: updatedRule.staffId, staffName: updatedRule.staffName });
    } else {
      existingAssign.staffId = updatedRule.staffId;
      existingAssign.staffName = updatedRule.staffName;
    }
    caseObj.updatedAtMs = Date.now();
  }

  deduplicateSchedulesAndRules();
  syncRuleToMasterSchedules(updatedRule);
  const saveRes = saveAll(true, ['caseSchedules', 'schedules', 'cases', 'tombstones'], { force: true });
  refreshAllViews();
  if (typeof window.refreshOpenCasePreview === 'function') {
    window.refreshOpenCasePreview(updatedRule.caseCode);
  }
  if (saveRes && saveRes.storageOk === false) {
    return { ok: false, error: 'تعذر الحفظ الكامل في الذاكرة المحلية — يرجى تفريغ المساحة أو التصدير.' };
  }
  notifySaved(`تحديث موعد (${updatedRule.specialty})`);
  return { ok: true, rule: updatedRule };
}

/**
 * حفظ أو تعديل موعد حالة من داخل النافذة الفرعية بملء الشاشة بنفس التحقق الصارم والمزامنة الفورية
 */
export function saveNestedCaseAppointmentRule(payload = {}) {
  const caseCode = String(payload.caseCode || '').trim();
  const ruleId = String(payload.ruleId || '').trim();
  const caseObj = (state.cases || []).find((c) => c.code === caseCode) || null;
  if (!caseObj) return { ok: false, error: 'الحالة غير موجودة في السجلات.' };

  const specialty = String(payload.specialty || '').trim();
  if (!specialty) return { ok: false, error: 'اختر الخدمة / التخصص المطلوب.' };

  const staffId = String(payload.staffId || '').trim();
  const st =
    (staffId ? (state.staff || []).find((s) => s.id === staffId) : null) ||
    (payload.staffName
      ? (state.staff || []).find((s) => normalizeArabicComparable(s.name) === normalizeArabicComparable(payload.staffName))
      : null);
  if (!st) return { ok: false, error: 'اختر الأخصائي المسؤول عن هذه الجلسة.' };

  const modeRaw = String(payload.mode || 'recurring');
  const mode = modeRaw === 'custom_range' ? 'custom' : modeRaw;
  const customSpan =
    modeRaw === 'custom_range'
      ? 'date_range'
      : mode === 'custom'
        ? payload.customSpan || 'single_date'
        : '';
  const evalKind = mode === 'eval_followup' ? payload.evalKind || 'تقييم أولي' : '';

  const startTime = String(payload.startTime || '09:00').trim();
  const endTime = String(payload.endTime || '09:45').trim();
  const startMins = parseTimeToMins(startTime);
  const endMins = parseTimeToMins(endTime);
  if (startMins === null || endMins === null || endMins <= startMins) {
    return { ok: false, error: 'يجب تحديد وقت بداية ونهاية صحيحين (وقت النهاية بعد البداية).' };
  }

  const today = getTodayISO();
  const singleDate = String(payload.singleDate || today).trim();
  const startDate = String(payload.startDate || today).trim();
  const endDate = String(payload.endDate || '').trim();
  const status = String(payload.status || 'نشط 🔄').trim();
  const notes = String(payload.notes || '').trim();

  const isSingle = isRuleSingleDateMode({ mode, customSpan });
  const isRange = isRuleDateRangeMode({ mode, customSpan });
  const daysOfWeek = isSingle
    ? [getArabicWeekdayFromISO(singleDate)].filter(Boolean)
    : WORK_DAYS_LIST.filter((d) => Array.isArray(payload.daysOfWeek) && payload.daysOfWeek.includes(d));

  if (isSingle && !singleDate) {
    return { ok: false, error: 'اختر تاريخ الموعد المحدد.' };
  }
  if (!isSingle && !daysOfWeek.length) {
    return { ok: false, error: 'اختر يوماً واحداً على الأقل من أيام الأسبوع.' };
  }
  if (isRange && (!endDate || endDate < startDate)) {
    return { ok: false, error: 'في الفترة المحددة يجب أن يكون تاريخ الانتهاء بعد أو يساوي تاريخ البداية.' };
  }

  const branch = normalizeBranchName(caseObj.branch || st.branch || 'الابعاديه');
  const check = checkCaseScheduleConflict({
    ignoreRuleId: ruleId || null,
    caseCode: caseObj.code,
    branch,
    specialty,
    staffId: st.id,
    staffName: st.name,
    mode,
    customSpan,
    evalKind,
    daysOfWeek,
    singleDate,
    startDate,
    endDate,
    startTime,
    endTime,
  });

  if (isRuleActive({ status }) && check.conflicts.length > 0) {
    return {
      ok: false,
      error: check.conflicts[0].message,
      conflicts: check.conflicts,
      warnings: check.warnings,
    };
  }

  state.caseSchedules = Array.isArray(state.caseSchedules) ? state.caseSchedules : [];
  const existingIdx = ruleId ? state.caseSchedules.findIndex((r) => r.id === ruleId) : -1;
  const oldRule = existingIdx >= 0 ? state.caseSchedules[existingIdx] : null;

  const rule = {
    id: oldRule?.id || `CSR-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    caseCode: caseObj.code,
    caseName: caseObj.name,
    branch,
    specialty,
    staffId: st.id,
    staffName: st.name,
    mode,
    customSpan: mode === 'custom' ? customSpan : '',
    evalKind: mode === 'eval_followup' ? evalKind : '',
    daysOfWeek,
    singleDate: isSingle ? singleDate : '',
    startDate: isSingle ? singleDate : startDate,
    endDate: isRange ? endDate : '',
    startTime,
    endTime,
    duration: endMins - startMins,
    excludedDates: Array.isArray(oldRule?.excludedDates) ? [...oldRule.excludedDates] : [],
    status,
    notes,
    createdAtISO: oldRule?.createdAtISO || today,
    updatedAtMs: Date.now(),
  };

  if (existingIdx >= 0) {
    state.caseSchedules[existingIdx] = rule;
  } else {
    state.caseSchedules.unshift(rule);
  }

  if (!caseObj.assignments) caseObj.assignments = [];
  const existingAssign = caseObj.assignments.find((a) => a.specialty === specialty);
  if (!existingAssign) {
    caseObj.assignments.push({ specialty, staffId: st.id, staffName: st.name });
  } else {
    existingAssign.staffId = st.id;
    existingAssign.staffName = st.name;
  }
  const existingServices = String(caseObj.services || '')
    .split(/\s*-\s*|[،,+|]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (!existingServices.includes(specialty)) {
    caseObj.services = [...existingServices, specialty].join(' - ');
  }
  caseObj.updatedAtMs = Date.now();

  deduplicateSchedulesAndRules();
  const syncRes = syncRuleToMasterSchedules(rule);
  const saveRes = saveAll(true, ['caseSchedules', 'schedules', 'cases', 'tombstones'], { force: true });
  refreshAllViews();
  if (typeof window.refreshOpenCasePreview === 'function') {
    window.refreshOpenCasePreview(caseObj.code);
  }
  if (saveRes && saveRes.storageOk === false) {
    showToast('⚠️ تم التحديث في الذاكرة المؤقتة لكن مساحة التخزين المحلي ممتلئة — يرجى التصدير JSON');
    return { ok: true, rule, syncRes, storageOk: false };
  }
  notifySaved(
    `${existingIdx >= 0 ? 'تعديل خطة مواعيد' : 'مواعيد'} (${caseObj.name} · ${specialty}) ومزامنة ${syncRes.added + syncRes.updated} جلسة`
  );
  return { ok: true, rule, syncRes, warnings: check.warnings };
}

export function armOrConfirmDelete(btn, onConfirm, armedLabel = '⚠️ تأكيد الحذف؟') {
  if (!btn || typeof btn.getAttribute !== 'function') {
    onConfirm();
    return true;
  }
  if (btn.getAttribute('data-confirm-armed') === 'true') {
    btn.removeAttribute('data-confirm-armed');
    btn.classList.remove('confirm-armed-btn');
    onConfirm();
    return true;
  }
  const origHtml = btn.innerHTML;
  btn.setAttribute('data-confirm-armed', 'true');
  btn.classList.add('confirm-armed-btn');
  btn.innerHTML = armedLabel;
  showToast('⚠️ اضغط نفس الزر مرة أخرى لتأكيد الحذف النهائي');
  setTimeout(() => {
    if (btn && btn.isConnected && btn.getAttribute('data-confirm-armed') === 'true') {
      btn.removeAttribute('data-confirm-armed');
      btn.classList.remove('confirm-armed-btn');
      btn.innerHTML = origHtml;
    }
  }, 5000);
  return false;
}

export function toggleCaseScheduleRuleStatus(ruleId) {
  const rule = (state.caseSchedules || []).find((r) => r.id === ruleId);
  if (!rule) return;
  const currentlyActive = isRuleActive(rule);

  if (!currentlyActive) {
    const check = checkCaseScheduleConflict({
      ignoreRuleId: rule.id,
      caseCode: rule.caseCode,
      branch: rule.branch,
      specialty: rule.specialty,
      staffId: rule.staffId,
      staffName: rule.staffName,
      mode: rule.mode,
      customSpan: rule.customSpan,
      evalKind: rule.evalKind,
      daysOfWeek: rule.daysOfWeek,
      singleDate: rule.singleDate,
      startDate: getTodayISO(),
      endDate: rule.endDate,
      startTime: rule.startTime,
      endTime: rule.endTime,
    });
    if (check.conflicts.length > 0) {
      showToast(`🚫 تعذر الاستئناف لوجود تضارب فعلي حالياً: ${check.conflicts[0].message}`, 5000);
      return;
    }
    rule.status = 'نشط 🔄';
  } else {
    rule.status = 'موقوف ⏸️';
  }

  rule.updatedAtMs = Date.now();
  syncRuleToMasterSchedules(rule, { removeOnly: !isRuleActive(rule) });
  saveAll(true, ['caseSchedules', 'schedules', 'tombstones'], { force: true });
  refreshAllViews();
  notifySaved(isRuleActive(rule) ? `تفعيل ومزامنة (${rule.specialty})` : `إيقاف مؤقت (${rule.specialty})`);
}

export function deleteCaseScheduleRule(ruleId, skipConfirm = false) {
  const rule = (state.caseSchedules || []).find((r) => r.id === ruleId);
  if (!rule) return false;
  if (!skipConfirm && typeof window !== 'undefined' && typeof window.confirm === 'function') {
    if (!window.confirm(`حذف خطة موعد (${rule.specialty}) للحالة (${rule.caseName}) وإزالة الجلسات المستقبلية المرتبطة بها؟`)) {
      return false;
    }
  }

  syncRuleToMasterSchedules(rule, { removeOnly: true });
  trackDeletionTombstone('caseSchedules', rule.id);
  state.caseSchedules = (state.caseSchedules || []).filter((r) => r.id !== ruleId);
  if (uiState.editingRuleId === ruleId) clearCaseScheduleForm(true);

  saveAll(true, ['caseSchedules', 'schedules', 'tombstones'], { force: true });
  refreshAllViews();
  showToast('🗑️ تم حذف خطة الموعد وإلغاء المواعيد المتزامنة وإتاحة الوقت');
  return true;
}

export function confirmSafeDeleteRule(btn, ruleId) {
  return armOrConfirmDelete(btn, () => deleteCaseScheduleRule(ruleId, true));
}

export function deleteCaseOccurrence(scheduleId, skipConfirm = false) {
  const sch = (state.schedules || []).find((s) => s.id === scheduleId);
  if (!sch) return false;
  if (!skipConfirm && typeof window !== 'undefined' && typeof window.confirm === 'function') {
    if (!window.confirm(`حذف الجلسة بتاريخ ${sch.date || ''}؟`)) return false;
  }

  if (sch.ruleId && sch.date) {
    const parentRule = (state.caseSchedules || []).find((r) => r.id === sch.ruleId);
    if (parentRule) {
      if (isRuleSingleDateMode(parentRule)) {
        trackDeletionTombstone('caseSchedules', parentRule.id);
        state.caseSchedules = (state.caseSchedules || []).filter((r) => r.id !== parentRule.id);
      } else {
        parentRule.excludedDates = [...new Set([...(parentRule.excludedDates || []), sch.date])];
        parentRule.updatedAtMs = Date.now();
      }
    }
  }

  trackDeletionTombstone('schedules', scheduleId);
  state.schedules = (state.schedules || []).filter((s) => s.id !== scheduleId);
  if (state.editingScheduleId === scheduleId) state.editingScheduleId = null;

  saveAll(true, ['schedules', 'caseSchedules', 'tombstones'], { force: true });
  refreshAllViews();
  showToast('🗑️ تم حذف الموعد بنجاح وإتاحة الوقت للأخصائي والحالة');
  return true;
}

export function confirmSafeDeleteOccurrence(btn, scheduleId) {
  return armOrConfirmDelete(btn, () => deleteCaseOccurrence(scheduleId, true));
}

export function confirmSafeDeleteGift(btn, evId, caseCode) {
  return armOrConfirmDelete(btn, () => window.delGift?.(evId, caseCode));
}

export function registerCaseAppointmentsGlobals() {
  Object.assign(window, {
    openCaseAppointmentsTab,
    showCaseApptPanel,
    renderCaseAppointmentsTab,
    onCaseAppointmentCaseChange,
    setCaseScheduleMode,
    setCaseCustomSpan,
    setCaseEvalKind,
    toggleCaseScheduleWeekday,
    setCaseScheduleDurationPreset,
    onCaseStartTimeChanged,
    selectCaseServiceForSchedule,
    prepareAnotherServiceForCase,
    applySmartSlotChoice,
    clearCaseScheduleForm,
    saveCaseScheduleRule,
    saveNestedCaseAppointmentRule,
    editCaseScheduleRule,
    updateCaseScheduleRuleInline,
    toggleCaseScheduleRuleStatus,
    deleteCaseScheduleRule,
    confirmSafeDeleteRule,
    deleteCaseOccurrence,
    confirmSafeDeleteOccurrence,
    confirmSafeDeleteGift,
    armOrConfirmDelete,
    previewCaseScheduleValidation,
    renderSmartSlotRecommendations,
  });
}
