import { DEFAULT_THEME_CONFIG } from '../config/branches-and-cloud.js';
import { notifySaved, saveAll, state } from './state-and-storage.js';

export const THEME_PRESETS = {
  'warm-cream-gold': {
    label: '☀️ الثيم الفاتح الهادئ (كريمي وذهبي دافئ)',
    mode: 'light',
    primaryColor: '#854d0e',
    accentColor: '#b45309',
    palette: {
      bgCanvas: '#f9f5eb',
      bgSurface: '#ffffff',
      bgSubtle: '#fdfaf2',
      bgSoft: '#f6efe0',
      headingColor: '#78350f',
      textMain: '#1f2937',
      textMuted: '#57534e',
      borderHairline: '#e2d2b5',
      tableHeadBg: '#854d0e',
    },
  },
  'dark-navy-slate': {
    label: '🌙 الثيم الداكن الكحلي (كحلي وأزرق سماوي هادئ)',
    mode: 'dark',
    primaryColor: '#0f172a',
    accentColor: '#0284c7',
    palette: {
      bgCanvas: '#090e1a',
      bgSurface: '#111827',
      bgSubtle: '#172133',
      bgSoft: '#162032',
      headingColor: '#7dd3fc',
      textMain: '#f1f5f9',
      textMuted: '#cbd5e1',
      borderHairline: '#23324d',
      tableHeadBg: '#0f172a',
    },
  },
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
    accentColor: '#0284c7',
  },
  'warm-sand': {
    label: 'الدافئ الهادئ (مريح للعين)',
    mode: 'light',
    primaryColor: '#1e3a8a',
    accentColor: '#c2410c',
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
    accentColor: '#c2410c',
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
    primaryColor: '#1e3a8a',
    accentColor: '#0284c7',
  },
};

export const FONT_FAMILY_STACKS = {
  Cairo: "'Cairo', 'Segoe UI', 'Tahoma', 'Arial', system-ui, -apple-system, sans-serif",
  Tajawal: "'Tajawal', 'Cairo', 'Segoe UI', 'Tahoma', 'Arial', system-ui, sans-serif",
  'IBM Plex Sans Arabic': "'IBM Plex Sans Arabic', 'Cairo', 'Segoe UI', 'Tahoma', system-ui, sans-serif",
  Almarai: "'Almarai', 'Cairo', 'Segoe UI', 'Tahoma', 'Arial', system-ui, sans-serif",
  'Noto Kufi Arabic': "'Noto Kufi Arabic', 'Cairo', 'Segoe UI', 'Tahoma', 'Arial', system-ui, sans-serif",
  system: "'Segoe UI', 'Tahoma', 'Arial', system-ui, -apple-system, sans-serif",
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
    xl: '19px',
  };
  if (map[val]) return map[val];
  if (typeof val === 'string' && /^\d+(\.\d+)?px$/.test(val.trim())) return val.trim();
  return '16px';
}

function resolveFontFamilyStack(fontKey) {
  return FONT_FAMILY_STACKS[fontKey] || FONT_FAMILY_STACKS.Cairo;
}

export function applyThemeConfig(customCfg = null) {
  const cfg = {
    ...DEFAULT_THEME_CONFIG,
    ...(state.themeConfig || {}),
    ...(customCfg || {}),
  };
  cfg.fontSize = resolveFontSizeValue(cfg.fontSize);
  cfg.fontFamily = FONT_FAMILY_STACKS[cfg.fontFamily] ? cfg.fontFamily : 'Cairo';
  cfg.contentWidth = ['1100px', '1280px', '100%'].includes(cfg.contentWidth) ? cfg.contentWidth : '1100px';
  cfg.panelStyle = ['elevated', 'flat', 'glass'].includes(cfg.panelStyle) ? cfg.panelStyle : 'elevated';
  cfg.iconStyle = ['standard', 'outline', 'filled'].includes(cfg.iconStyle) ? cfg.iconStyle : 'standard';
  cfg.iconSize = ['sm', 'md', 'lg'].includes(cfg.iconSize) ? cfg.iconSize : 'md';
  state.themeConfig = cfg;

  const root = document.documentElement;
  const isDark = cfg.mode === 'dark';
  const presetObj = THEME_PRESETS[cfg.preset] || null;

  root.classList.toggle('dark-theme', isDark);
  root.setAttribute('data-theme', isDark ? 'dark' : 'light');
  root.setAttribute('data-theme-preset', cfg.preset || 'kadroon-royal');
  root.setAttribute('data-panel-style', cfg.panelStyle);
  root.setAttribute('data-icon-style', cfg.iconStyle);
  root.setAttribute('data-icon-size', cfg.iconSize);
  root.setAttribute('data-content-width', cfg.contentWidth);

  const densityMap = {
    compact: { pad: '12px', gap: '10px', btnH: '42px', cardMargin: '10px' },
    balanced: { pad: '15px', gap: '12px', btnH: '44px', cardMargin: '12px' },
    comfortable: { pad: '18px', gap: '14px', btnH: '46px', cardMargin: '14px' },
    spacious: { pad: '24px', gap: '18px', btnH: '50px', cardMargin: '18px' },
  };
  const d = densityMap[cfg.density] || densityMap.comfortable;

  const radiusMap = {
    sharp: { card: '8px', control: '6px', badge: '5px' },
    rounded: { card: '14px', control: '10px', badge: '7px' },
    soft: { card: '20px', control: '14px', badge: '9px' },
  };
  const r = radiusMap[cfg.radius] || radiusMap.rounded;

  const iconScaleMap = {
    sm: '0.9',
    md: '1',
    lg: '1.18',
  };

  const primaryColor = cfg.primaryColor || '#1e3a8a';
  const accentColor = cfg.accentColor || '#2563eb';

  root.style.setProperty('--theme-primary', primaryColor);
  root.style.setProperty('--theme-primary-rgb', hexToRgbTuple(primaryColor));
  root.style.setProperty('--theme-accent', accentColor);
  root.style.setProperty('--theme-accent-rgb', hexToRgbTuple(accentColor));
  root.style.setProperty('--font-family-base', resolveFontFamilyStack(cfg.fontFamily));
  root.style.setProperty('--font-size-base', cfg.fontSize || '16px');
  root.style.setProperty('--card-pad', d.pad);
  root.style.setProperty('--grid-gap', d.gap);
  root.style.setProperty('--control-h', d.btnH);
  root.style.setProperty('--card-margin', d.cardMargin);
  root.style.setProperty('--radius-card', r.card);
  root.style.setProperty('--radius-control', r.control);
  root.style.setProperty('--radius-badge', r.badge);
  root.style.setProperty('--content-max-w', cfg.contentWidth);
  root.style.setProperty('--icon-scale', iconScaleMap[cfg.iconSize] || '1');

  const customPalette = presetObj?.palette && presetObj.mode === cfg.mode ? presetObj.palette : null;

  if (customPalette) {
    root.style.setProperty('--bg-canvas', customPalette.bgCanvas);
    root.style.setProperty('--bg-surface', customPalette.bgSurface);
    root.style.setProperty('--bg-subtle', customPalette.bgSubtle);
    root.style.setProperty('--bg-soft', customPalette.bgSoft);
    root.style.setProperty('--heading-color', customPalette.headingColor);
    root.style.setProperty('--text-main', customPalette.textMain);
    root.style.setProperty('--text-muted', customPalette.textMuted);
    root.style.setProperty('--border-hairline', customPalette.borderHairline);
    root.style.setProperty('--table-head-bg', customPalette.tableHeadBg);
  } else if (isDark) {
    root.style.setProperty('--bg-canvas', '#0b1324');
    root.style.setProperty('--bg-surface', '#111c33');
    root.style.setProperty('--bg-subtle', '#172542');
    root.style.setProperty('--bg-soft', '#16223d');
    root.style.setProperty('--heading-color', '#7dd3fc');
    root.style.setProperty('--text-main', '#f1f5f9');
    root.style.setProperty('--text-muted', '#cbd5e1');
    root.style.setProperty('--border-hairline', '#2b3e63');
    root.style.setProperty('--table-head-bg', '#0f1e3a');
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
  setVal('themeFontFamilySelect', cfg.fontFamily || 'Cairo');
  setVal('themeFontSizeSelect', resolveFontSizeValue(cfg.fontSize));
  setVal('themeRadiusSelect', cfg.radius);
  setVal('themeContentWidthSelect', cfg.contentWidth || '1100px');
  setVal('themePanelStyleSelect', cfg.panelStyle || 'elevated');
  setVal('themeIconStyleSelect', cfg.iconStyle || 'standard');
  setVal('themeIconSizeSelect', cfg.iconSize || 'md');

  document.querySelectorAll('.theme-preset-card[data-preset]').forEach((card) => {
    card.classList.toggle('active', card.getAttribute('data-preset') === cfg.preset);
  });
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
  localStorage.setItem('casefile_theme_cfg', JSON.stringify(state.themeConfig));
  saveAll(true, ['settings'], { force: true });
}

export function previewThemeFromUI() {
  const getVal = (id, fallback) => document.getElementById(id)?.value || fallback;
  const modeVal = getVal('themeModeSelect', state.themeConfig?.mode || 'light');
  let presetVal = getVal('themePresetSelect', state.themeConfig?.preset || 'kadroon-royal');
  const presetInfo = THEME_PRESETS[presetVal];
  if (presetInfo && presetInfo.mode !== modeVal) {
    presetVal = modeVal === 'dark' ? 'dark-navy-slate' : 'warm-cream-gold';
  }
  applyThemeConfig({
    preset: presetVal,
    mode: modeVal,
    primaryColor: getVal('themePrimaryColor', '#1e3a8a'),
    accentColor: getVal('themeAccentColor', '#2563eb'),
    density: getVal('themeDensitySelect', 'comfortable'),
    fontFamily: getVal('themeFontFamilySelect', 'Cairo'),
    fontSize: resolveFontSizeValue(getVal('themeFontSizeSelect', '16px')),
    radius: getVal('themeRadiusSelect', 'rounded'),
    contentWidth: getVal('themeContentWidthSelect', '1100px'),
    panelStyle: getVal('themePanelStyleSelect', 'elevated'),
    iconStyle: getVal('themeIconStyleSelect', 'standard'),
    iconSize: getVal('themeIconSizeSelect', 'md'),
  });
}

export function saveThemeConfig(showNotice = true) {
  previewThemeFromUI();
  localStorage.setItem('casefile_theme_cfg', JSON.stringify(state.themeConfig));
  saveAll(true, ['settings'], { force: true });
  if (showNotice) {
    notifySaved('تهيئة المظهر والتصميم والخطوط');
  }
}

export function resetThemeConfig() {
  state.themeConfig = { ...DEFAULT_THEME_CONFIG };
  applyThemeConfig(state.themeConfig);
  localStorage.setItem('casefile_theme_cfg', JSON.stringify(state.themeConfig));
  saveAll(true, ['settings'], { force: true });
  notifySaved('استعادة التصميم الافتراضي');
}

export function toggleQuickDarkMode() {
  const isCurrentlyDark = state.themeConfig?.mode === 'dark';
  const nextPreset = isCurrentlyDark ? 'warm-cream-gold' : 'dark-navy-slate';
  const p = THEME_PRESETS[nextPreset];
  applyThemeConfig({
    preset: nextPreset,
    mode: p.mode,
    primaryColor: p.primaryColor,
    accentColor: p.accentColor,
  });
  localStorage.setItem('casefile_theme_cfg', JSON.stringify(state.themeConfig));
  saveAll(false, ['settings'], { force: true });
}

export function registerThemeGlobals() {
  Object.assign(window, {
    applyThemeConfig,
    syncThemeControlsUI,
    selectThemePreset,
    previewThemeFromUI,
    saveThemeConfig,
    resetThemeConfig,
    toggleQuickDarkMode,
  });
}
