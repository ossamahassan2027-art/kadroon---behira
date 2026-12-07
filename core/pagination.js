import { esc } from './state-and-storage.js';

export const DEFAULT_PAGE_SIZE = 20;

const paginationRegistry = new Map();
const renderCallbacks = new Map();
let activeObserver = null;

function ensureEntry(listKey) {
  if (!paginationRegistry.has(listKey)) {
    paginationRegistry.set(listKey, {
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
      loadedLimit: DEFAULT_PAGE_SIZE,
      mode: 'scroll', // 'scroll' (20 أولاً + تحميل تلقائي عند التمرير) | 'pages' (صفحات 20 عنصراً)
      lastFilterSignature: '',
    });
  }
  return paginationRegistry.get(listKey);
}

export function registerPaginationRender(listKey, renderFn) {
  if (typeof renderFn === 'function') {
    renderCallbacks.set(listKey, renderFn);
  }
}

export function resetPagination(listKey) {
  const entry = ensureEntry(listKey);
  entry.page = 1;
  entry.loadedLimit = entry.pageSize;
}

export function getPaginatedSlice(listKey, items, filterSignature = '') {
  const arr = Array.isArray(items) ? items : [];
  const entry = ensureEntry(listKey);

  if (filterSignature !== entry.lastFilterSignature) {
    entry.lastFilterSignature = filterSignature;
    entry.page = 1;
    entry.loadedLimit = entry.pageSize;
  }

  const totalItems = arr.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / entry.pageSize));
  if (entry.page > totalPages) entry.page = totalPages;

  let startIdx = 0;
  let endIdx = totalItems;

  if (entry.mode === 'pages') {
    startIdx = (entry.page - 1) * entry.pageSize;
    endIdx = Math.min(totalItems, startIdx + entry.pageSize);
  } else {
    startIdx = 0;
    endIdx = Math.min(totalItems, Math.max(entry.pageSize, entry.loadedLimit));
  }

  const visibleItems = arr.slice(startIdx, endIdx);
  const hasMore = endIdx < totalItems;

  return {
    listKey,
    mode: entry.mode,
    page: entry.page,
    pageSize: entry.pageSize,
    totalItems,
    totalPages,
    startIdx,
    endIdx,
    hasMore,
    visibleItems,
  };
}

export function loadMorePaginationBatch(listKey) {
  const entry = ensureEntry(listKey);
  entry.mode = 'scroll';
  entry.loadedLimit += entry.pageSize;
  const fn = renderCallbacks.get(listKey);
  if (typeof fn === 'function') fn();
}

export function setPaginationPage(listKey, targetPage) {
  const entry = ensureEntry(listKey);
  entry.mode = 'pages';
  entry.page = Math.max(1, parseInt(targetPage, 10) || 1);
  const fn = renderCallbacks.get(listKey);
  if (typeof fn === 'function') fn();
}

export function setPaginationMode(listKey, mode) {
  const entry = ensureEntry(listKey);
  entry.mode = mode === 'pages' ? 'pages' : 'scroll';
  entry.page = 1;
  entry.loadedLimit = entry.pageSize;
  const fn = renderCallbacks.get(listKey);
  if (typeof fn === 'function') fn();
}

export function renderPaginationControlsHtml(slice) {
  if (!slice || slice.totalItems <= slice.pageSize) return '';
  const shownFrom = slice.totalItems === 0 ? 0 : slice.startIdx + 1;
  const shownTo = slice.endIdx;
  const sentinelId = `pg-sentinel-${slice.listKey}`;

  if (slice.mode === 'pages') {
    return `
      <div class="pagination-bar" data-pagination-key="${esc(slice.listKey)}">
        <div class="pagination-summary">
          عرض <b>${shownFrom}–${shownTo}</b> من أصل <b>${slice.totalItems}</b> عنصر (صفحة ${slice.page} من ${slice.totalPages} · ${slice.pageSize} عنصراً/صفحة)
        </div>
        <div class="pagination-actions">
          <button type="button" class="small gray" ${slice.page <= 1 ? 'disabled' : ''} onclick="setPaginationPage('${esc(slice.listKey)}', 1)">⏮️ الأولى</button>
          <button type="button" class="small gray" ${slice.page <= 1 ? 'disabled' : ''} onclick="setPaginationPage('${esc(slice.listKey)}', ${slice.page - 1})">◀️ السابقة</button>
          <button type="button" class="small blue" ${slice.page >= slice.totalPages ? 'disabled' : ''} onclick="setPaginationPage('${esc(slice.listKey)}', ${slice.page + 1})">▶️ التالية</button>
          <button type="button" class="small gray" ${slice.page >= slice.totalPages ? 'disabled' : ''} onclick="setPaginationPage('${esc(slice.listKey)}', ${slice.totalPages})">⏭️ الأخيرة</button>
          <button type="button" class="small teal" onclick="setPaginationMode('${esc(slice.listKey)}', 'scroll')">♾️ تمرير تلقائي</button>
        </div>
      </div>`;
  }

  return `
    <div class="pagination-bar" data-pagination-key="${esc(slice.listKey)}">
      <div class="pagination-summary">
        عرض <b>1–${shownTo}</b> من أصل <b>${slice.totalItems}</b> عنصر (${slice.pageSize} عنصراً في كل دفعة)
      </div>
      <div class="pagination-actions">
        ${
          slice.hasMore
            ? `<button type="button" class="small blue" onclick="loadMorePaginationBatch('${esc(slice.listKey)}')">⬇️ تحميل 20 عنصر إضافي (المتبقي ${slice.totalItems - shownTo})</button>`
            : '<span class="badge badge-green">✅ تم عرض جميع العناصر</span>'
        }
        <button type="button" class="small gray" onclick="setPaginationMode('${esc(slice.listKey)}', 'pages')">📄 نظام الصفحات (20/صفحة)</button>
      </div>
      ${slice.hasMore ? `<div id="${esc(sentinelId)}" class="pagination-sentinel" data-sentinel-key="${esc(slice.listKey)}">جاري التحميل التلقائي عند التمرير...</div>` : ''}
    </div>`;
}

let scrollCooldown = false;

export function observePaginationSentinels() {
  if (typeof IntersectionObserver === 'undefined') return;
  if (activeObserver) {
    activeObserver.disconnect();
  }

  const sentinels = document.querySelectorAll('.pagination-sentinel[data-sentinel-key]');
  if (!sentinels.length) return;

  activeObserver = new IntersectionObserver(
    (entries) => {
      if (scrollCooldown) return;
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const key = entry.target.getAttribute('data-sentinel-key');
          if (key) {
            scrollCooldown = true;
            setTimeout(() => {
              scrollCooldown = false;
            }, 220);
            loadMorePaginationBatch(key);
            break;
          }
        }
      }
    },
    { rootMargin: '140px' }
  );

  sentinels.forEach((el) => activeObserver.observe(el));
}

export function registerPaginationGlobals() {
  Object.assign(window, {
    loadMorePaginationBatch,
    setPaginationPage,
    setPaginationMode,
  });
}
