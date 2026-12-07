import { GOVS, getTodayISO } from '../config/branches-and-cloud.js';
import { normalizeNationalIdInput } from './arabic-utils.js';
import { esc, showToast, state } from './state-and-storage.js';

export function genCode() {
  const yr = new Date().getFullYear();
  let maxNum = 0;
  state.cases.forEach((c) => {
    const m = String(c.code || '').match(/(\d+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return `CASE-${yr}-${String(maxNum + 1).padStart(3, '0')}`;
}

export function updateCodeField() {
  const codeEl = document.getElementById('caseCode');
  const titleEl = document.getElementById('caseFormTitle');
  if (!codeEl || !titleEl) return;

  if (!state.editingCaseCode) {
    codeEl.value = genCode();
    titleEl.textContent = '➕ إضافة حالة جديدة';
  } else {
    codeEl.value = state.editingCaseCode;
    titleEl.textContent = `✏️ تعديل ملف الحالة: ${state.editingCaseCode}`;
  }
}

export function calcAgeFromBirth() {
  const birthEl = document.getElementById('fBirth');
  const ageEl = document.getElementById('fAge');
  if (!birthEl || !ageEl) return;

  const b = birthEl.value;
  if (!b) {
    ageEl.value = '';
    return;
  }
  const parts = b.split('-');
  if (parts.length !== 3) return;
  const yr = parseInt(parts[0], 10);
  const mo = parseInt(parts[1], 10) - 1;
  const dy = parseInt(parts[2], 10);
  const birth = new Date(yr, mo, dy);
  const today = new Date();

  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  ageEl.value = age >= 0 ? String(age) : '0';
}

export function suggestNextFollowDate(days = 7) {
  const el = document.getElementById('fNextFollow');
  if (!el) return;
  const d = new Date();
  d.setDate(d.getDate() + Number(days || 0));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  el.value = `${y}-${m}-${day}`;
  showToast(`📅 تم تحديد موعد المتابعة بعد ${days} أيام (${el.value})`);
}

export function fillTodayDate(inputId) {
  const el = document.getElementById(inputId);
  if (!el) return;
  el.value = getTodayISO();
  showToast(`📅 تم تعيين تاريخ اليوم (${el.value})`);
}

export function parseNational() {
  const natEl = document.getElementById('fNational');
  const box = document.getElementById('nationalParsed');
  if (!natEl || !box) return;

  const raw = natEl.value;
  const nat = normalizeNationalIdInput(raw);
  if (raw !== nat) {
    natEl.value = nat;
  }
  if (!nat) {
    box.textContent = 'اكتب الرقم القومي وهيتحلل هنا تلقائياً: تاريخ الميلاد + النوع + السن + المحافظة';
    return;
  }
  if (!/^[0-9]+$/.test(nat)) {
    box.textContent = '❌ الرقم القومي يجب أن يحتوي على أرقام فقط';
    return;
  }
  if (nat.length !== 14) {
    box.textContent = `اكتب 14 رقم كاملين عشان التحليل يشتغل (${nat.length}/14)`;
    return;
  }

  const century = parseInt(nat[0], 10);
  if (![2, 3, 4].includes(century)) {
    box.textContent = '❌ خانة القرن في الرقم القومي غير صحيحة (يجب أن تبدأ بـ 2 أو 3)';
    return;
  }

  const yy = nat.substring(1, 3);
  const mm = nat.substring(3, 5);
  const dd = nat.substring(5, 7);
  const baseYear = century === 2 ? 1900 : century === 3 ? 2000 : 2100;
  const year = baseYear + parseInt(yy, 10);
  const monthNum = parseInt(mm, 10);
  const dayNum = parseInt(dd, 10);

  const testDate = new Date(year, monthNum - 1, dayNum);
  const validDate =
    monthNum >= 1 &&
    monthNum <= 12 &&
    dayNum >= 1 &&
    dayNum <= 31 &&
    testDate.getFullYear() === year &&
    testDate.getMonth() === monthNum - 1 &&
    testDate.getDate() === dayNum;

  if (!validDate) {
    box.textContent = '❌ تاريخ الميلاد داخل الرقم القومي غير صالح';
    return;
  }

  const govCode = nat.substring(7, 9);
  const gov = GOVS[govCode] || 'غير معروف';
  const genderDigit = parseInt(nat[12], 10);
  const gender = genderDigit % 2 === 1 ? 'ذكر' : 'أنثى';
  const birthStr = `${year}-${mm}-${dd}`;

  const birthEl = document.getElementById('fBirth');
  const genderEl = document.getElementById('fGender');
  if (birthEl) birthEl.value = birthStr;
  if (genderEl) genderEl.value = gender;
  calcAgeFromBirth();

  const ageVal = document.getElementById('fAge')?.value || '—';
  box.innerHTML =
    `✅ تم التحليل تلقائياً:<br>` +
    `📅 تاريخ الميلاد: <b>${esc(dd)} / ${esc(mm)} / ${esc(year)}</b><br>` +
    `👤 النوع: <b>${esc(gender)}</b><br>` +
    `📍 المحافظة: <b>${esc(gov)}</b> (كود ${esc(govCode)})<br>` +
    `🎂 السن: <b>${esc(ageVal)}</b> سنة`;
}

export function registerNationalIdGlobals() {
  Object.assign(window, {
    genCode,
    updateCodeField,
    parseNational,
    calcAgeFromBirth,
    suggestNextFollowDate,
    fillTodayDate,
  });
}
