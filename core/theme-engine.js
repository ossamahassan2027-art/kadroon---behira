import { DEFAULT_THEME_CONFIG } from '../config/branches-and-cloud.js';
import { notifySaved, saveAll, state } from './state-and-storage.js';

export const THEME_PRESETS = {
  'kadroon-royal': {
    label: 'الأزرق القيادي المتكامل (الافتراضي)',
    mode: 'light',
    primaryColor: '#1e3a8a',
    accentColor: '#2563eb',
  },
  'royal-navy': {
    label: 'الأزرق القيادي الداكن',
    mode: 'light',
    primaryColor: '#1e3a8a',
    accentColor: '#2563eb',
  },
  'clinical-teal': {
    label: 'التيل المؤسسي',
    mode: 'light',
    primaryColor: '#0f766e',
    accentColor: '#2563eb',
  },
  'warm-sand': {
    label: 'الدافئ الهادئ (مريح للعين)',
    mode: 'light',
    primaryColor: '#1e3a8a',
    accentColor: '#ea580c',
  },
  'emerald-gov': {
    label: 'الأخضر الحكومي الرسمي',
    mode: 'light',
    primaryColor: '#15803d',
    accentColor: '#2563eb',
  },
  'emerald-official': {
    label: 'الزمردي الرسمي (قادرون باختلاف)',
    mode: 'light',
    primaryColor: '#0f766e',
    accentColor: '#2563eb',
  },
  'royal-cobalt': {
    label: 'الأزرق المؤسسي الهادئ',
    mode: 'light',
    primaryColor: '#1d4ed8',
    accentColor: '#2563eb',
  },
  'indigo-amber': {
    label: 'النيلي والعنبر المتوازن',
    mode: 'light',
    primaryColor: '#4338ca',
    accentColor: '#ea580c',
  },
  'slate-minimal': {
    label: 'الرمادي الإداري الصافي',
    mode: 'light',
    primaryColor: '#334155',
    accentColor: '#2563eb',
  },
  'slate-dark': {
    label: 'الوضع الداكن المريح للعين',
    mode: 'dark',
    primaryColor: '#3b82f6',
    accentColor: '#60a5fa',
  },
};

function hexToRgbTuple(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '30, 58, 138';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

function resolveFontSizeValue(val) {
  const map = {
    sm: '14.5px',
    md: '16px',
    lg: '17.5px',
  };
  if (map[val]) return map[val];
  if (typeof val === 'string' && /^\d+(\.\d+)?px$/.test(val.trim())) return val.trim();
  return '16px';
}

export function applyThemeConfig(customCfg = null) {
  const cfg = {
    ...DEFAULT_THEME_CONFIG,
    ...(state.themeConfig || {}),
    ...(customCfg || {}),
  };
  cfg.fontSize = resolveFontSizeValue(cfg.fontSize);
  state.themeConfig = cfg;

  const root = document.documentElement;
  const isDark = cfg.mode === 'dark';
  root.classList.toggle('dark-theme', isDark);
  root.setAttribute('data-theme', isDark ? 'dark' : 'light');

  const densityMap = {
    compact: { pad: '12px', gap: '10px', btnH: '42px', cardMargin: '10px' },
    comfortable: { pad: '18px', gap: '12px', btnH: '46px', cardMargin: '14px' },
    spacious: { pad: '24px', gap: '16px', btnH: '50px', cardMargin: '18px' },
  };
  const d = densityMap[cfg.density] || densityMap.comfortable;

  const radiusMap = {
    sharp: { card: '8px', control: '6px', badge: '5px' },
    rounded: { card: '14px', control: '10px', badge: '7px' },
    soft: { card: '20px', control: '14px', badge: '9px' },
  };
  const r = radiusMap[cfg.radius] || radiusMap.rounded;

  const primaryColor = cfg.primaryColor || '#1e3a8a';
  const accentColor = cfg.accentColor || '#2563eb';

  root.style.setProperty('--theme-primary', primaryColor);
  root.style.setProperty('--theme-primary-rgb', hexToRgbTuple(primaryColor));
  root.style.setProperty('--theme-accent', accentColor);
  root.style.setProperty('--theme-accent-rgb', hexToRgbTuple(accentColor));
  root.style.setProperty('--font-size-base', cfg.fontSize || '16px');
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
    root.style.setProperty('--bg-soft', '#1e293b');
    root.style.setProperty('--heading-color', '#93c5fd');
    root.style.setProperty('--text-main', '#f1f5f9');
    root.style.setProperty('--text-muted', '#cbd5e1');
    root.style.setProperty('--border-hairline', '#334155');
    root.style.setProperty('--table-head-bg', '#0f172a');
  } else {
    root.style.setProperty('--bg-canvas', '#f1f5f9');
    root.style.setProperty('--bg-surface', '#ffffff');
    root.style.setProperty('--bg-subtle', '#f8fafc');
    root.style.setProperty('--bg-soft', '#f8fafc');
    root.style.setProperty('--heading-color', '#1e3a8a');
    root.style.setProperty('--text-main', '#0f172a');
    root.style.setProperty('--text-muted', '#475569');
    root.style.setProperty('--border-hairline', '#cbd5e1');
    root.style.setProperty('--table-head-bg', '#1e3a8a');
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', primaryColor);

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
  setVal('themeFontSizeSelect', resolveFontSizeValue(cfg.fontSize));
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
    preset: getVal('themePresetSelect', state.themeConfig?.preset || 'kadroon-royal'),
    mode: getVal('themeModeSelect', 'light'),
    primaryColor: getVal('themePrimaryColor', '#1e3a8a'),
    accentColor: getVal('themeAccentColor', '#2563eb'),
    density: getVal('themeDensitySelect', 'comfortable'),
    fontSize: resolveFontSizeValue(getVal('themeFontSizeSelect', '16px')),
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
