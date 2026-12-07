import { esc, showToast } from './state-and-storage.js';

const ARABIC_INDIC_OFFSET = 0x0660;
const EXT_ARABIC_INDIC_OFFSET = 0x06f0;

/**
 * تحويل الأرقام العربية/الهندية والفارسية إلى أرقام إنجليزية ASCII قياسية (0-9)
 * وتنظيف المحارف غير المرئية الخاصة بالاتجاه
 */
export function normalizeArabicDigits(raw) {
  return String(raw ?? '')
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - ARABIC_INDIC_OFFSET))
    .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - EXT_ARABIC_INDIC_OFFSET));
}

/**
 * توحيد النصوص والأسماء العربية للمقارنة الدقيقة (الهمزات، التاء المربوطة، الياء، التشكيل، المسافات)
 */
export function normalizeArabicComparable(raw) {
  return normalizeArabicDigits(raw)
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * توحيد صيغة رقم الهاتف المصري (+20 / 0020 / أرقام عربية -> 01xxxxxxxxx)
 */
export function normalizePhoneInput(raw) {
  let digits = normalizeArabicDigits(raw).replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0020')) digits = `0${digits.slice(4)}`;
  else if (digits.startsWith('20') && digits.length >= 11 && digits[2] === '1') {
    digits = `0${digits.slice(2)}`;
  }
  return digits;
}

/**
 * توحيد الرقم القومي من الأرقام العربية وإزالة المسافات والشرطات
 */
export function normalizeNationalIdInput(raw) {
  return normalizeArabicDigits(raw).replace(/[^0-9]/g, '');
}

/**
 * توحيد التاريخ إلى صيغة ISO (YYYY-MM-DD) مع دعم أرقام Excel التسلسلية و DD/MM/YYYY
 */
export function normalizeDateInput(raw) {
  if (raw === null || raw === undefined || raw === '') return '';

  // Excel serial number (e.g. 46000)
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 90000) {
    const excelEpoch = new Date(Date.UTC(1899, 11, 30));
    const dt = new Date(excelEpoch.getTime() + Math.round(raw) * 86400000);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toISOString().slice(0, 10);
    }
  }

  const s = normalizeArabicDigits(raw).trim();
  if (!s) return '';

  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(s)) {
    const [y, m, d] = s.slice(0, 10).split('-');
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  const slashOrDash = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (slashOrDash) {
    const p1 = parseInt(slashOrDash[1], 10);
    const p2 = parseInt(slashOrDash[2], 10);
    const yr = slashOrDash[3];
    const month = p2 <= 12 ? p2 : p1;
    const day = p2 <= 12 ? p1 : p2;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${yr}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return '';
}

/**
 * تنسيق القيم الرقمية والأكواد والتواريخ داخل واجهات RTL لمنع انعكاس الشرطة المائلة أو الأرقام
 */
export function ltrSpanHtml(value) {
  const s = String(value ?? '').trim();
  if (!s || s === '—') return '—';
  return `<span class="bidi-ltr" dir="ltr">${esc(s)}</span>`;
}

/**
 * تنظيف اسم ورقة العمل ليطابق قيود Excel (بحد أقصى 31 حرفاً بدون : \ / ? * [ ])
 */
function sanitizeSheetName(name, fallback = 'ورقة') {
  const cleaned = String(name || fallback)
    .replace(/[:\\/?*\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || fallback).slice(0, 31);
}

/**
 * حساب عرض الأعمدة تلقائياً مع الحفاظ على مقروئية النصوص العربية في Excel
 */
function computeAutoColumnWidths(aoaRows) {
  const widths = [];
  (aoaRows || []).forEach((row) => {
    if (!Array.isArray(row)) return;
    row.forEach((cell, idx) => {
      const len = String(cell ?? '').length;
      const desired = Math.min(54, Math.max(12, Math.ceil(len * 1.25) + 4));
      widths[idx] = Math.max(widths[idx] || 14, desired);
    });
  });
  return widths.map((wch) => ({ wch }));
}

/**
 * الحفاظ على النصوص الرقمية الطويلة (الرقم القومي 14 رقم، الموبايل يبدأ بـ 01) كنص صريح
 * لمنع Excel من تحويلها إلى صيغة علمية 2.86E+13 أو حذف الصفر البادئ
 */
function forceSensitiveStringsAsText(ws, aoaRows) {
  if (!ws || typeof window.XLSX === 'undefined') return;
  (aoaRows || []).forEach((row, rIdx) => {
    if (!Array.isArray(row)) return;
    row.forEach((val, cIdx) => {
      if (typeof val !== 'string') return;
      const trimmed = val.trim();
      const looksLikeZeroLedPhoneOrLongId = /^0\d{7,}$/.test(trimmed) || /^\d{11,}$/.test(trimmed);
      if (looksLikeZeroLedPhoneOrLongId) {
        const ref = window.XLSX.utils.encode_cell({ r: rIdx, c: cIdx });
        ws[ref] = { t: 's', v: trimmed, z: '@' };
      }
    });
  });
}

/**
 * تنظيف أسماء الملفات من الرموز غير المسموحة في أنظمة الملفات
 */
export function sanitizeFilename(name, fallback = 'export_file') {
  const cleaned = String(name || fallback)
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, '_')
    .trim();
  return cleaned || fallback;
}

/**
 * تنزيل آمن عبر Blob و URL.createObjectURL دون إعادة تحميل الصفحة أو الخروج من التطبيق
 */
export function triggerSafeBlobDownload(contentOrBlob, filename, mimeType = 'application/octet-stream') {
  const safeName = sanitizeFilename(filename, 'download');
  let url = '';
  let a = null;
  try {
    const blob = contentOrBlob instanceof Blob ? contentOrBlob : new Blob([contentOrBlob], { type: mimeType });
    url = URL.createObjectURL(blob);
    a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    return safeName;
  } catch (err) {
    showToast(`❌ تعذر تنزيل الملف: ${err?.message || 'خطأ غير متوقع'}`);
    return null;
  } finally {
    if (a && a.parentNode) {
      a.parentNode.removeChild(a);
    }
    if (url) {
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // تجاهل
        }
      }, 2000);
    }
  }
}

/**
 * نسخ آمن إلى الحافظة مع بديل داخلي عند تقييد أذونات الحافظة
 */
export function safeCopyText(text, successMsg = '✅ تم النسخ بنجاح') {
  const str = String(text ?? '');
  if (!str) return;
  const fallbackCopy = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      ta.style.pointerEvents = 'none';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) showToast(successMsg);
      else showToast('⚠️ تعذر النسخ التلقائي — حدد النص وانسخه يدوياً');
    } catch {
      showToast('⚠️ تعذر النسخ التلقائي — حدد النص وانسخه يدوياً');
    }
  };

  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(str).then(
      () => showToast(successMsg),
      () => fallbackCopy()
    );
  } else {
    fallbackCopy();
  }
}

/**
 * قارئ CSV مرن متوافق مع UTF-8 BOM للاستيراد حتى في حال غياب مكتبة XLSX
 */
export function parseCsvText(csvText) {
  const clean = String(csvText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * تصدير مصنف Excel RTL موحد ومتعدد الأوراق عبر Blob آمن مع سقوط تلقائي إلى CSV UTF-8 BOM
 * @param {Array<{name: string, rows: Array<Array<any>>}>} sheetsSpec
 * @param {string} filename
 * @returns {{savedName: string, format: 'Excel'|'CSV'}}
 */
export function exportWorkbookXlsx(sheetsSpec, filename) {
  const safeSheets = (Array.isArray(sheetsSpec) ? sheetsSpec : []).filter((s) => Array.isArray(s.rows));
  const rawName = sanitizeFilename(filename, 'تصدير_kadroon_البحيره.xlsx');
  const safeName = rawName.endsWith('.xlsx') ? rawName : `${rawName}.xlsx`;

  if (typeof window.XLSX !== 'undefined' && safeSheets.length > 0) {
    try {
      const wb = window.XLSX.utils.book_new();
      wb.Workbook = { Views: [{ RTL: true }] };

      const usedNames = new Set();
      safeSheets.forEach((spec, idx) => {
        let sName = sanitizeSheetName(spec.name || `ورقة_${idx + 1}`);
        let suffix = 2;
        while (usedNames.has(sName)) {
          const base = sName.slice(0, 28);
          sName = `${base}_${suffix++}`;
        }
        usedNames.add(sName);

        const ws = window.XLSX.utils.aoa_to_sheet(spec.rows);
        ws['!cols'] = spec.cols || computeAutoColumnWidths(spec.rows);
        forceSensitiveStringsAsText(ws, spec.rows);
        window.XLSX.utils.book_append_sheet(wb, ws, sName);
      });

      const wbArray = window.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const saved = triggerSafeBlobDownload(
        wbArray,
        safeName,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      if (saved) {
        return { savedName: saved, format: 'Excel' };
      }
    } catch {
      // سقوط تلقائي إلى CSV عند تعذر إنشاء XLSX
    }
  }

  // Fallback: UTF-8 BOM CSV for universal Arabic Excel compatibility
  const csvName = safeName.replace(/\.xlsx$/i, '.csv');
  const firstRows = safeSheets[0]?.rows || [];
  const csvContent =
    '\uFEFF' +
    firstRows
      .map((r) => (Array.isArray(r) ? r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',') : ''))
      .join('\n');
  const savedCsv = triggerSafeBlobDownload(csvContent, csvName, 'text/csv;charset=utf-8;');
  return { savedName: savedCsv || csvName, format: 'CSV' };
}

/**
 * تصدير مستند Word عربي RTL كامل الترميز (\uFEFF + UTF-8 + Word XML + CSS للجداول العربية)
 */
export function exportWordDocHtml(title, bodyHtml, filename) {
  const rawFile = sanitizeFilename(filename, 'document_kadroon.doc');
  const safeFile = rawFile.endsWith('.doc') ? rawFile : `${rawFile}.doc`;
  const docHtml =
    '\uFEFF' +
    `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
<title>${esc(title || 'kadroon - البحيره')}</title>
<style>
  @page { size: A4; margin: 1.5cm; }
  body { font-family: 'Cairo', 'Tahoma', 'Arial', sans-serif; direction: rtl; text-align: right; color: #0f172a; line-height: 1.75; }
  h2, h3, h4, h5 { color: #0f766e; margin: 10px 0 6px; }
  table { border-collapse: collapse; width: 100%; direction: rtl; margin: 10px 0; font-size: 12px; }
  td, th { border: 1px solid #94a3b8; padding: 6px 8px; text-align: right; vertical-align: middle; }
  th { background-color: #0f172a; color: #ffffff; font-weight: bold; }
  button { border: 0; background: none; font: inherit; color: inherit; font-weight: bold; padding: 0; }
  .bidi-ltr, .inline-tel { direction: ltr; unicode-bidi: embed; display: inline-block; }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;

  return triggerSafeBlobDownload(docHtml, safeFile, 'application/msword;charset=utf-8') || safeFile;
}

/**
 * اختصار ذكي للكتابة التلقائية: إدراج عبارة ميدانية قياسية في الحقل المستهدف
 * (بدون تأليف أي بيانات أشخاص - عبارات عمل قياسية فقط)
 */
export function insertQuickPhrase(targetId, phrase, append = true) {
  const el = document.getElementById(targetId);
  if (!el) return;
  const text = String(phrase || '').trim();
  if (!text) return;

  if (!append || !el.value.trim()) {
    el.value = text;
  } else if (!el.value.includes(text)) {
    el.value = `${el.value.trim()} — ${text}`;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  showToast(`⌨️ تم إدراج: ${text}`);
}

const OFFICIAL_YOUTH_CENTERS = {
  الابعاديه: 'م.ش الابعادية بدمنهور',
  'ايتاى البارود': 'م.ش ايتاي البارود',
  بريم: 'م.ش بريم بكوم حماده',
  رشيد: 'م.ش رشيد',
  'الإدارة المركزية': 'المديرية - الإدارة المركزية',
};

/**
 * اختصار ذكي لضبط قائمة منسدلة (فرع / تشخيص / مسار / حالة) بضغطة واحدة مع ملء مركز الشباب الرسمي اختيارياً
 */
export function setSelectShortcut(selectId, value, autoFillCenterInputId = '') {
  const el = document.getElementById(selectId);
  if (!el) return;
  const val = String(value || '').trim();
  if (!val) return;
  const hasOption = [...el.options].some((o) => o.value === val);
  if (!hasOption) return;

  el.value = val;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));

  if (autoFillCenterInputId && OFFICIAL_YOUTH_CENTERS[val]) {
    const centerEl = document.getElementById(autoFillCenterInputId);
    if (centerEl) {
      centerEl.value = OFFICIAL_YOUTH_CENTERS[val];
    }
  }
  showToast(`⚡ تم اختيار: ${val}`);
}

export function registerArabicUtilsGlobals() {
  Object.assign(window, {
    insertQuickPhrase,
    setSelectShortcut,
    safeCopyText,
  });
}
