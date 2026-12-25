(function initAgWebPopup() {
  'use strict';

  const core = globalThis.__AG_WEB_CORE__;
  if (!core) return;

  const els = {
    enabled: document.getElementById('toggle-enabled'),
    lightPreset: document.getElementById('select-light-preset'),
    darkPreset: document.getElementById('select-dark-preset'),
    codexFonts: document.getElementById('toggle-codex-fonts'),
    waxSeal: document.getElementById('toggle-wax-seal'),
    i18n: document.getElementById('toggle-i18n'),
    metricsPill: document.getElementById('toggle-metrics-pill'),
    quotaBar: document.getElementById('toggle-quota-bar'),
    quotaStyle: document.getElementById('select-quota-style'),
    card: document.getElementById('controls-card'),
    statusDot: document.getElementById('status-dot'),
    statusText: document.getElementById('status-text')
  };

  function populateSelect(selectEl, items) {
    if (!selectEl) return;
    selectEl.textContent = '';
    for (let i = 0; i < items.length; i++) {
      const opt = document.createElement('option');
      opt.value = items[i].id;
      opt.textContent = items[i].label;
      selectEl.appendChild(opt);
    }
  }

  function renderControls(settings) {
    els.enabled.checked = Boolean(settings.enabled);
    els.lightPreset.value = settings.lightPreset || core.DEFAULT_SETTINGS.lightPreset;
    els.darkPreset.value = settings.darkPreset || core.DEFAULT_SETTINGS.darkPreset;
    els.codexFonts.checked = Boolean(settings.codexFonts);
    els.waxSeal.checked = Boolean(settings.waxSeal);
    els.i18n.checked = Boolean(settings.i18n);
    els.metricsPill.checked = Boolean(settings.metricsPill);
    els.quotaBar.checked = Boolean(settings.quotaBar);
    els.quotaStyle.value = settings.quotaStyle || core.DEFAULT_SETTINGS.quotaStyle;

    const disabled = !settings.enabled;
    els.card.classList.toggle('is-disabled', disabled);
    els.lightPreset.disabled = disabled;
    els.darkPreset.disabled = disabled;
    els.codexFonts.disabled = disabled;
    els.waxSeal.disabled = disabled;
    els.i18n.disabled = disabled;
    els.metricsPill.disabled = disabled;
    els.quotaBar.disabled = disabled;
    els.quotaStyle.disabled = disabled || !settings.quotaBar;
  }

  async function savePatch(patch) {
    const next = await chrome.storage.local.get(core.DEFAULT_SETTINGS);
    const merged = Object.assign({}, next, patch);
    await chrome.storage.local.set(patch);
    renderControls(merged);
    await refreshTabStatus();
  }

  async function refreshTabStatus() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || typeof tab.id !== 'number') {
        els.statusDot.classList.remove('is-active');
        els.statusText.textContent = '未检测到活动标签页';
        return;
      }
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'getStatus' });
      if (!res || !res.ok) {
        els.statusDot.classList.remove('is-active');
        els.statusText.textContent = '仅作用于 antigravity.google.com 页面';
        return;
      }
      if (!res.enabled) {
        els.statusDot.classList.remove('is-active');
        els.statusText.textContent = `已暂停美化 · v${res.version}`;
        return;
      }
      const modeZh = res.isDark ? '深色' : '浅色';
      const prefix = res.frame === 'remote' ? '远程 · ' : '';
      const quotaSuffix = res.quotaMounted ? ' · 配额已挂载' : '';
      const metricsSuffix = res.metricsMounted ? ' · 指标已挂载' : '';
      const i18nPart = res.nativeI18nSuspended
        ? '官方中文（扫描已休眠）'
        : `已汉化 ${res.translatedCount} 处`;
      els.statusDot.classList.add('is-active');
      els.statusText.textContent = `${prefix}${modeZh}模式 · ${i18nPart}${quotaSuffix}${metricsSuffix}`;
    } catch {
      els.statusDot.classList.remove('is-active');
      els.statusText.textContent = '打开 antigravity.google.com 后自动生效';
    }
  }

  async function bootstrap() {
    populateSelect(els.lightPreset, core.LIGHT_PRESETS);
    populateSelect(els.darkPreset, core.DARK_PRESETS);
    populateSelect(els.quotaStyle, core.QUOTA_STYLES);

    const settings = await chrome.storage.local.get(core.DEFAULT_SETTINGS);
    renderControls(settings);

    els.enabled.addEventListener('change', () => savePatch({ enabled: els.enabled.checked }));
    els.lightPreset.addEventListener('change', () => savePatch({ lightPreset: els.lightPreset.value }));
    els.darkPreset.addEventListener('change', () => savePatch({ darkPreset: els.darkPreset.value }));
    els.codexFonts.addEventListener('change', () => savePatch({ codexFonts: els.codexFonts.checked }));
    els.waxSeal.addEventListener('change', () => savePatch({ waxSeal: els.waxSeal.checked }));
    els.i18n.addEventListener('change', () => savePatch({ i18n: els.i18n.checked }));
    els.metricsPill.addEventListener('change', () => savePatch({ metricsPill: els.metricsPill.checked }));
    els.quotaBar.addEventListener('change', () => savePatch({ quotaBar: els.quotaBar.checked }));
    els.quotaStyle.addEventListener('change', () => savePatch({ quotaStyle: els.quotaStyle.value }));

    await refreshTabStatus();
  }

  bootstrap();
})();
