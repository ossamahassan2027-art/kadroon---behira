import { DEFAULT_THEME_CONFIG } from '../config/branches-and-cloud.js';
import { notifySaved, saveAll, state } from './state-and-storage.js';

export const THEME_PRESETS = {
  'emerald-official': {
    label: 'الزمردي الرسمي (قادرون باختلاف)',
    mode: 'light',
    primaryColor: '#0f766e',
    accentColor: '#0284c7',
  },
  'royal-cobalt': {
    label: 'الأزرق المؤسسي الهادئ',
    mode: 'light',
    primaryColor: '#1d4ed8',
    accentColor: '#0d9488',
  },
  'indigo-amber': {
    label: 'النيلي والعنبر المتوازن',
    mode: 'light',
    primaryColor: '#4338ca',
    accentColor: '#d97706',
  },
  'slate-minimal': {
    label: 'الرمادي الإداري الصافي',
    mode: 'light',
    primaryColor: '#334155',
    accentColor: '#0f766e',
  },
  'slate-dark': {
    label: 'الوضع الداكن المريح للعين',
    mode: 'dark',
    primaryColor: '#14b8a6',
    accentColor: '#38bdf8',
  },
};

function hexToRgbTuple(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '15, 118, 110';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

export function applyThemeConfig(customCfg = null) {
  const cfg = {
    ...DEFAULT_THEME_CONFIG,
    ...(state.themeConfig || {}),
    ...(customCfg || {}),
  };
  state.themeConfig = cfg;

  const root = document.documentElement;
  const isDark = cfg.mode === 'dark';
  root.classList.toggle('dark-theme', isDark);

  const densityMap = {
    compact: { pad: '10px', gap: '8px', btnH: '40px', cardMargin: '8px' },
    comfortable: { pad: '16px', gap: '10px', btnH: '44px', cardMargin: '12px' },
    spacious: { pad: '22px', gap: '14px', btnH: '48px', cardMargin: '16px' },
  };
  const d = densityMap[cfg.density] || densityMap.comfortable;

  const radiusMap = {
    sharp: { card: '8px', control: '6px', badge: '4px' },
    rounded: { card: '14px', control: '10px', badge: '7px' },
    soft: { card: '20px', control: '14px', badge: '9px' },
  };
  const r = radiusMap[cfg.radius] || radiusMap.rounded;

  root.style.setProperty('--theme-primary', cfg.primaryColor || '#0f766e');
  root.style.setProperty('--theme-primary-rgb', hexToRgbTuple(cfg.primaryColor || '#0f766e'));
  root.style.setProperty('--theme-accent', cfg.accentColor || '#0284c7');
  root.style.setProperty('--theme-accent-rgb', hexToRgbTuple(cfg.accentColor || '#0284c7'));
  root.style.setProperty('--font-size-base', cfg.fontSize || '15px');
  root.style.setProperty('--card-pad', d.pad);
  root.style.setProperty('--grid-gap', d.gap);
  root.style.setProperty('--control-h', d.btnH);
  root.style.setProperty('--card-margin', d.cardMargin);
  root.style.setProperty('--radius-card', r.card);
  root.style.setProperty('--radius-control', r.control);
  root.style.setProperty('--radius-badge', r.badge);

  if (isDark) {
    root.style.setProperty('--bg-canvas', '#0b1120');
    root.style.setProperty('--bg-surface', '#111827');
    root.style.setProperty('--bg-subtle', '#1e293b');
    root.style.setProperty('--text-main', '#f1f5f9');
    root.style.setProperty('--text-muted', '#94a3b8');
    root.style.setProperty('--border-hairline', '#334155');
    root.style.setProperty('--table-head-bg', '#020617');
  } else {
    root.style.setProperty('--bg-canvas', '#f1f5f9');
    root.style.setProperty('--bg-surface', '#ffffff');
    root.style.setProperty('--bg-subtle', '#f8fafc');
    root.style.setProperty('--text-main', '#0f172a');
    root.style.setProperty('--text-muted', '#475569');
    root.style.setProperty('--border-hairline', '#e2e8f0');
    root.style.setProperty('--table-head-bg', '#0f172a');
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', cfg.primaryColor || '#0f766e');

  syncThemeControlsUI();
}

export function syncThemeControlsUI() {
  const cfg = state.themeConfig || DEFAULT_THEME_CONFIG;
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && val !== undefined) el.value = val;
  };
  setVal('themePresetSelect', cfg.preset);
  setVal('themeModeSelect', cfg.mode);
  setVal('themePrimaryColor', cfg.primaryColor);
  setVal('themeAccentColor', cfg.accentColor);
  setVal('themeDensitySelect', cfg.density);
  setVal('themeFontSizeSelect', cfg.fontSize);
  setVal('themeRadiusSelect', cfg.radius);
}

export function selectThemePreset(presetKey) {
  const p = THEME_PRESETS[presetKey];
  if (!p) return;
  applyThemeConfig({
    preset: presetKey,
    mode: p.mode,
    primaryColor: p.primaryColor,
    accentColor: p.accentColor,
  });
  saveThemeConfig(false);
}

export function previewThemeFromUI() {
  const getVal = (id, fallback) => document.getElementById(id)?.value || fallback;
  applyThemeConfig({
    preset: getVal('themePresetSelect', state.themeConfig?.preset || 'emerald-official'),
    mode: getVal('themeModeSelect', 'light'),
    primaryColor: getVal('themePrimaryColor', '#0f766e'),
    accentColor: getVal('themeAccentColor', '#0284c7'),
    density: getVal('themeDensitySelect', 'comfortable'),
    fontSize: getVal('themeFontSizeSelect', '15px'),
    radius: getVal('themeRadiusSelect', 'rounded'),
  });
}

export function saveThemeConfig(showNotice = true) {
  previewThemeFromUI();
  localStorage.setItem('casefile_theme_cfg', JSON.stringify(state.themeConfig));
  saveAll(true);
  if (showNotice) {
    notifySaved('تهيئة المظهر والتصميم');
  }
}

export function resetThemeConfig() {
  state.themeConfig = { ...DEFAULT_THEME_CONFIG };
  applyThemeConfig(state.themeConfig);
  localStorage.setItem('casefile_theme_cfg', JSON.stringify(state.themeConfig));
  saveAll(true);
  notifySaved('استعادة التصميم الافتراضي');
}

export function toggleQuickDarkMode() {
  const nextMode = state.themeConfig?.mode === 'dark' ? 'light' : 'dark';
  applyThemeConfig({ mode: nextMode });
  localStorage.setItem('casefile_theme_cfg', JSON.stringify(state.themeConfig));
  saveAll(false);
}

export function registerThemeGlobals() {
  Object.assign(window, {
    selectThemePreset,
    previewThemeFromUI,
    saveThemeConfig,
    resetThemeConfig,
    toggleQuickDarkMode,
  });
}
