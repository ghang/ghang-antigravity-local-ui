(function initAgWebContent(globalScope) {
  'use strict';

  if (globalScope.__AG_WEB_THEME_LOADED__) return;
  globalScope.__AG_WEB_THEME_LOADED__ = true;

  const assets = globalScope.__AG_WEB_ASSETS__;
  const core = globalScope.__AG_WEB_CORE__;
  if (!assets || !core) return;

  const STYLE_BRIDGE_ID = 'ag-web-bridge-vars';
  const STYLE_BASE_ID = 'ag-web-base-css';
  const STYLE_FONTS_ID = 'ag-web-codex-fonts';
  const STYLE_QUOTA_ID = 'ag-web-quota-css';
  const STYLE_METRICS_ID = 'ag-web-metrics-css';

  const MARKDOWN_UI_ATTR_SELECTOR =
    'button[aria-label], button[title], [role="region"][aria-label], span[aria-label^="Opens external link:"]';
  const CODE_ANCESTOR_SELECTOR =
    'pre, code, .monaco-editor, .monaco-diff-editor, .view-lines, .xterm, .code-line .line-content, .code-line .token';
  const MENU_ANCESTOR_SELECTOR =
    'button, [role="button"], [role="menu"], [role="menuitem"], [role="menubar"], [role="toolbar"], [data-testid^="app-logo-menu"], [data-testid^="title-menu-bar"], .segmented, header, nav';
  const EFFORT_ANCESTOR_SELECTOR =
    '[data-testid*="model-selector"], [data-testid*="orchestrator"], [role="menu"], [role="listbox"], [role="option"], [role="menuitem"], [role="menuitemradio"], [role="dialog"], button';

  const defaultSettings = Object.assign(
    {},
    core.DEFAULT_SETTINGS,
    assets.defaults && typeof assets.defaults === 'object' ? assets.defaults : {}
  );

  let currentSettings = Object.assign({}, defaultSettings);
  const dictIndex = core.buildDictIndex(assets.i18nDict || {});
  const dictSize = dictIndex.exact.size;

  const origTextMap = new WeakMap();
  const dirtyQueue = new Set();
  let flushRafId = 0;
  let fullScanScheduled = false;
  let themeSyncTimer = 0;
  let bodyObserver = null;
  let htmlObserver = null;
  let frameActive = false;
  let lastAppliedState = { isDark: false, activePreset: 'native', enabled: true };

  function detectHostLang() {
    const html = document.documentElement;
    if (!html) return '';
    return String(html.getAttribute('lang') || html.lang || '').trim();
  }

  function isNativeNonEn() {
    return core.isHostNativeNonEnLocale(detectHostLang(), '');
  }

  function isNativeChinese() {
    return core.isHostNativeChineseLocale(detectHostLang(), '');
  }

  function shouldRunDomI18n() {
    return Boolean(currentSettings.enabled && currentSettings.i18n && !isNativeNonEn());
  }

  function detectOs() {
    const plat = String(
      (navigator.userAgentData && navigator.userAgentData.platform) ||
        navigator.platform ||
        navigator.userAgent ||
        ''
    ).toLowerCase();
    if (plat.includes('mac') || plat.includes('darwin')) return 'darwin';
    if (plat.includes('win')) return 'win32';
    return 'linux';
  }

  function isAntigravityHostDocument() {
    if (core.isAllowedWebHost(location.hostname)) return true;
    if (location.protocol === 'about:' || location.protocol === 'blob:') {
      const body = document.body;
      const html = document.documentElement;
      if (body && body.hasAttribute('data-agy-theme')) return true;
      if (body && (body.classList.contains('theme-light') || body.classList.contains('theme-dark'))) return true;
      if (html && (html.style.getPropertyValue('--background') || '').trim()) return true;
      if (document.querySelector && document.querySelector('[data-agy-theme], [id="antigravity.agentSidePanelInputBox"]')) {
        return true;
      }
    }
    return false;
  }

  function detectDarkMode() {
    const html = document.documentElement;
    const body = document.body;
    if (body) {
      const cl = body.classList;
      if (cl.contains('dark') || cl.contains('theme-dark') || cl.contains('dark-theme')) return true;
      if (cl.contains('light') || cl.contains('theme-light') || cl.contains('light-theme')) return false;
    }
    if (html) {
      const dt = (html.getAttribute('data-theme') || '').toLowerCase();
      if (dt === 'dark') return true;
      if (dt === 'light') return false;
      const cs = (html.style.colorScheme || '').toLowerCase();
      if (cs === 'dark') return true;
      if (cs === 'light') return false;
    }
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function detectContrastLevel() {
    try {
      const raw = localStorage.getItem('jetski.contrast');
      if (raw === '2' || raw === '"2"' || raw === 'strong') return 2;
    } catch {}
    if (document.body && document.body.getAttribute('data-agy-contrast') === 'strong') return 2;
    return 1;
  }

  function upsertStyle(id, cssText) {
    const parent = document.head || document.documentElement;
    if (!parent) return;
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('style');
      el.id = id;
      parent.appendChild(el);
    }
    if (el.textContent !== cssText) {
      el.textContent = cssText;
    }
  }

  function removeStyle(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
  }

  function clearHtmlThemeAttrs() {
    const html = document.documentElement;
    if (!html) return;
    const attrs = [
      'data-ag-os',
      'data-ag-preset',
      'data-ag-dark-preset',
      'data-ag-theme-mode',
      'data-ag-wax-seal',
      'data-ag-v7-theme',
      'data-ag-prose',
      'data-ag-flat-surface',
      'data-ag-zero-ink-bleed'
    ];
    for (let i = 0; i < attrs.length; i++) {
      html.removeAttribute(attrs[i]);
    }
  }

  function isFormAttrTarget(el) {
    if (!el || el.nodeType !== 1) return false;
    return (
      el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.getAttribute('contenteditable') === 'true' ||
      el.getAttribute('data-testid') === 'conversation-navigator-turn'
    );
  }

  function isMarkdownChromeAttrTarget(el) {
    return Boolean(
      el &&
        el.nodeType === 1 &&
        el.matches &&
        el.matches(MARKDOWN_UI_ATTR_SELECTOR) &&
        el.closest('[data-markdown-root]') &&
        !el.closest(CODE_ANCESTOR_SELECTOR)
    );
  }

  function isExcludedElement(el) {
    if (!el || el.nodeType !== 1) return true;
    const tag = el.tagName;
    if (
      tag === 'CODE' ||
      tag === 'PRE' ||
      tag === 'KBD' ||
      tag === 'SAMP' ||
      tag === 'TEXTAREA' ||
      tag === 'INPUT' ||
      tag === 'STYLE' ||
      tag === 'SCRIPT' ||
      tag === 'NOSCRIPT' ||
      tag === 'SVG'
    ) {
      return true;
    }
    return Boolean(el.closest && el.closest(core.TEXT_IMMUTABLE_EXCLUDE_SELECTOR));
  }

  function canTranslateElementAttrs(el) {
    if (!el || el.nodeType !== 1) return false;
    if (isMarkdownChromeAttrTarget(el)) return true;
    if (isFormAttrTarget(el)) {
      return !(el.closest && el.closest(core.CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR));
    }
    return !isExcludedElement(el);
  }

  function isUserEntityBreadcrumbText(el) {
    if (!el || !el.closest) return false;
    const seg = el.closest('[data-testid="breadcrumb-segment"]');
    if (!seg) return false;
    const rawAria = seg.getAttribute('data-ag-orig-aria-label') || seg.getAttribute('aria-label') || '';
    if (/^(?:Project|Conversation|项目|对话)[:：]/i.test(rawAria)) return true;
    const href = seg.getAttribute('href') || '';
    return href.startsWith('/c/') || href.startsWith('/p/');
  }

  function buildTextOptions(el, attrName) {
    const inHeaderOrBreadcrumb = Boolean(
      el && el.closest && el.closest('header, [data-testid="breadcrumb-segment"]')
    );
    const allowMenuShortWord = Boolean(
      el && el.closest && el.closest(MENU_ANCESTOR_SELECTOR)
    );
    const allowEffortSuffix = Boolean(
      el && el.closest && el.closest(EFFORT_ANCESTOR_SELECTOR)
    );
    return {
      attrName: attrName || '',
      inHeaderOrBreadcrumb,
      allowMenuShortWord,
      allowEffortSuffix
    };
  }

  function translateTextNode(node) {
    if (!node || node.nodeType !== 3) return;
    const el = node.parentElement;
    if (!el || isExcludedElement(el) || isUserEntityBreadcrumbText(el)) return;

    const currentVal = node.nodeValue;
    if (!currentVal) return;

    const rec = origTextMap.get(node);
    if (rec && rec.lastVal === currentVal) return;

    const origRaw = rec && rec.lastVal === currentVal ? rec.origRaw : currentVal;
    const nextVal = core.translateText(origRaw, dictIndex, buildTextOptions(el));
    if (nextVal !== null && nextVal !== origRaw) {
      origTextMap.set(node, { origRaw, lastVal: nextVal });
      if (node.nodeValue !== nextVal) {
        node.nodeValue = nextVal;
      }
    } else if (rec && rec.lastVal === currentVal) {
      node.nodeValue = origRaw;
      origTextMap.delete(node);
    }
  }

  function translateSingleAttr(el, attrName, origDataAttr) {
    const lastDataAttr = origDataAttr + '-last';
    const cur = el.getAttribute(attrName);
    if (!cur) {
      if (el.hasAttribute(origDataAttr)) el.removeAttribute(origDataAttr);
      if (el.hasAttribute(lastDataAttr)) el.removeAttribute(lastDataAttr);
      return;
    }
    const savedOrig = el.getAttribute(origDataAttr);
    const savedLast = el.getAttribute(lastDataAttr);
    if (savedOrig !== null && savedLast === cur) return;

    const origVal = savedOrig !== null && savedLast === cur ? savedOrig : cur;
    const nextVal = core.translateAttr(origVal, dictIndex, buildTextOptions(el, attrName));
    if (typeof nextVal === 'string' && nextVal !== origVal) {
      if (savedOrig !== origVal) el.setAttribute(origDataAttr, origVal);
      if (savedLast !== nextVal) el.setAttribute(lastDataAttr, nextVal);
      if (cur !== nextVal) {
        el.setAttribute(attrName, nextVal);
      }
    } else if (savedOrig !== null && savedLast === cur) {
      el.setAttribute(attrName, savedOrig);
      el.removeAttribute(origDataAttr);
      el.removeAttribute(lastDataAttr);
    }
  }

  function translateElementAttrs(el) {
    if (!el || el.nodeType !== 1 || !canTranslateElementAttrs(el)) return;
    if (el.hasAttribute('title')) translateSingleAttr(el, 'title', 'data-ag-orig-title');
    if (el.hasAttribute('placeholder')) translateSingleAttr(el, 'placeholder', 'data-ag-orig-placeholder');
    if (el.hasAttribute('aria-label')) translateSingleAttr(el, 'aria-label', 'data-ag-orig-aria-label');
  }

  function enqueueSubtree(root) {
    if (!root || !shouldRunDomI18n() || !frameActive) return;
    if (root.nodeType === 3) {
      dirtyQueue.add(root);
      scheduleFlush();
      return;
    }
    if (root.nodeType !== 1) return;
    dirtyQueue.add(root);
    scheduleFlush();
  }

  function processElementSubtree(root, queueNextBatch) {
    if (!root || !root.isConnected) return;
    if (root.nodeType === 3) {
      translateTextNode(root);
      return;
    }
    if (root.nodeType !== 1) return;

    if (isExcludedElement(root)) {
      if (root.matches && root.matches('[data-markdown-root]') && root.querySelectorAll) {
        const chromeEls = root.querySelectorAll(MARKDOWN_UI_ATTR_SELECTOR);
        for (let i = 0; i < chromeEls.length; i++) {
          translateElementAttrs(chromeEls[i]);
        }
      } else if (isFormAttrTarget(root)) {
        translateElementAttrs(root);
      }
      return;
    }

    translateElementAttrs(root);

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (node.nodeType === 1) {
            if (isExcludedElement(node)) {
              if (node.matches && node.matches('[data-markdown-root]') && node.querySelectorAll) {
                const chromeEls = node.querySelectorAll(MARKDOWN_UI_ATTR_SELECTOR);
                for (let i = 0; i < chromeEls.length; i++) {
                  translateElementAttrs(chromeEls[i]);
                }
              } else if (isFormAttrTarget(node)) {
                translateElementAttrs(node);
              }
              return NodeFilter.FILTER_REJECT;
            }
            translateElementAttrs(node);
            return NodeFilter.FILTER_SKIP;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    let processed = 0;
    let cur = walker.nextNode();
    while (cur) {
      translateTextNode(cur);
      processed++;
      if (queueNextBatch && processed >= 250) {
        // Yield remaining nodes to avoid blocking main thread
        let nextNode = walker.nextNode();
        while (nextNode) {
          dirtyQueue.add(nextNode);
          nextNode = walker.nextNode();
        }
        return;
      }
      cur = walker.nextNode();
    }
  }

  function flushDirtyQueue() {
    flushRafId = 0;
    if (!shouldRunDomI18n() || !frameActive) {
      dirtyQueue.clear();
      return;
    }

    const BUDGET = 250;
    let count = 0;
    const iter = dirtyQueue.values();
    while (count < BUDGET) {
      const next = iter.next();
      if (next.done) break;
      const node = next.value;
      dirtyQueue.delete(node);
      if (!node || !node.isConnected) continue;
      if (node.nodeType === 3) {
        translateTextNode(node);
        count++;
      } else if (node.nodeType === 1) {
        processElementSubtree(node, true);
        count += 25;
      }
    }

    if (dirtyQueue.size > 0) {
      scheduleFlush();
    }
  }

  function scheduleFlush() {
    if (flushRafId) return;
    flushRafId = requestAnimationFrame(flushDirtyQueue);
  }

  function scheduleFullI18nScan() {
    if (fullScanScheduled || !document.body) return;
    fullScanScheduled = true;
    requestAnimationFrame(() => {
      fullScanScheduled = false;
      if (!shouldRunDomI18n() || !frameActive || !document.body) return;
      enqueueSubtree(document.body);
    });
  }

  function restoreAllTranslations() {
    dirtyQueue.clear();
    if (flushRafId) {
      cancelAnimationFrame(flushRafId);
      flushRafId = 0;
    }
    const root = document.body;
    if (!root) return;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const rec = origTextMap.get(node);
      if (rec) {
        if (node.nodeValue === rec.lastVal) {
          node.nodeValue = rec.origRaw;
        }
        origTextMap.delete(node);
      }
      node = walker.nextNode();
    }

    const attrPairs = [
      ['title', 'data-ag-orig-title'],
      ['placeholder', 'data-ag-orig-placeholder'],
      ['aria-label', 'data-ag-orig-aria-label']
    ];
    for (let i = 0; i < attrPairs.length; i++) {
      const [attrName, origAttr] = attrPairs[i];
      const lastAttr = origAttr + '-last';
      const els = root.querySelectorAll('[' + origAttr + ']');
      for (let j = 0; j < els.length; j++) {
        const el = els[j];
        const origVal = el.getAttribute(origAttr);
        const lastVal = el.getAttribute(lastAttr);
        if (origVal !== null && el.getAttribute(attrName) === lastVal) {
          el.setAttribute(attrName, origVal);
        }
        el.removeAttribute(origAttr);
        el.removeAttribute(lastAttr);
      }
    }
  }

  function countTranslatedNodes() {
    const root = document.body;
    if (!root) return 0;
    let count = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const rec = origTextMap.get(node);
      if (rec && node.nodeValue === rec.lastVal) count++;
      node = walker.nextNode();
    }
    count += root.querySelectorAll('[data-ag-orig-title], [data-ag-orig-placeholder], [data-ag-orig-aria-label]').length;
    return count;
  }

  function syncQuotaBridgeDataset() {
    const html = document.documentElement;
    if (!html || !html.dataset) return;
    const bridgeI18n = currentSettings.i18n || isNativeChinese();
    html.dataset.agWebQuotaEnabled = currentSettings.enabled && currentSettings.quotaBar ? '1' : '0';
    html.dataset.agWebQuotaI18n = bridgeI18n ? '1' : '0';
    html.dataset.agWebQuotaStyle = currentSettings.quotaStyle || 'bar';
    html.dataset.agWebMetricsEnabled = currentSettings.enabled && currentSettings.metricsPill ? '1' : '0';
    html.dataset.agWebMetricsI18n = bridgeI18n ? '1' : '0';
    document.dispatchEvent(new Event('ag-web-quota-sync'));
    document.dispatchEvent(new Event('ag-web-metrics-sync'));
  }

  function applyThemeState() {
    if (!frameActive) {
      if (!isAntigravityHostDocument()) return;
      frameActive = true;
      ensureObservers();
    }

    const html = document.documentElement;
    if (!html) return;

    if (!currentSettings.enabled) {
      removeStyle(STYLE_BRIDGE_ID);
      removeStyle(STYLE_BASE_ID);
      removeStyle(STYLE_FONTS_ID);
      removeStyle(STYLE_QUOTA_ID);
      removeStyle(STYLE_METRICS_ID);
      clearHtmlThemeAttrs();
      restoreAllTranslations();
      syncQuotaBridgeDataset();
      lastAppliedState = {
        isDark: detectDarkMode(),
        activePreset: 'disabled',
        enabled: false
      };
      return;
    }

    const isDark = detectDarkMode();
    const mode = isDark ? 'dark' : 'light';
    const lightPreset = currentSettings.lightPreset || 'absolutely';
    const darkPreset = currentSettings.darkPreset || 'claude-warm';
    const activePresetKey = isDark ? darkPreset : lightPreset;
    const contrast = detectContrastLevel();

    html.setAttribute('data-ag-os', detectOs());
    html.setAttribute('data-ag-preset', lightPreset);
    html.setAttribute('data-ag-dark-preset', darkPreset);
    html.setAttribute('data-ag-theme-mode', mode);
    html.setAttribute('data-ag-wax-seal', currentSettings.waxSeal ? 'on' : 'off');

    const theme = core.resolveThemeEntry(assets.themesBundle, activePresetKey, mode);
    if (!theme) {
      removeStyle(STYLE_BRIDGE_ID);
      removeStyle(STYLE_BASE_ID);
      for (const a of ['data-ag-v7-theme', 'data-ag-prose', 'data-ag-flat-surface', 'data-ag-zero-ink-bleed']) {
        html.removeAttribute(a);
      }
    } else {
      const { rootVars, syntaxVars, attrs } = core.computeThemeVariables(theme, contrast);
      const bridgeCss = core.buildBridgeCss(rootVars, syntaxVars);
      upsertStyle(STYLE_BRIDGE_ID, bridgeCss);
      upsertStyle(STYLE_BASE_ID, assets.baseCss || '');
      for (const [k, v] of Object.entries(attrs)) {
        html.setAttribute(k, v);
      }
    }

    if (currentSettings.codexFonts && assets.codexFontsCss) {
      upsertStyle(STYLE_FONTS_ID, assets.codexFontsCss);
    } else {
      removeStyle(STYLE_FONTS_ID);
    }

    if (currentSettings.quotaBar && assets.quotaBarCss) {
      upsertStyle(STYLE_QUOTA_ID, assets.quotaBarCss);
    } else {
      removeStyle(STYLE_QUOTA_ID);
    }
    if (currentSettings.metricsPill && assets.metricsCss) {
      upsertStyle(STYLE_METRICS_ID, assets.metricsCss);
    } else {
      removeStyle(STYLE_METRICS_ID);
    }
    syncQuotaBridgeDataset();

    lastAppliedState = {
      isDark,
      activePreset: theme ? theme.id : 'native',
      enabled: true
    };

    if (shouldRunDomI18n()) {
      scheduleFullI18nScan();
    } else {
      restoreAllTranslations();
    }
  }

  function scheduleThemeSync() {
    if (themeSyncTimer) return;
    themeSyncTimer = setTimeout(() => {
      themeSyncTimer = 0;
      applyThemeState();
    }, 30);
  }

  function ensureObservers() {
    if (!htmlObserver && document.documentElement) {
      htmlObserver = new MutationObserver((mutations) => {
        for (let i = 0; i < mutations.length; i++) {
          const m = mutations[i];
          if (m.type === 'attributes') {
            scheduleThemeSync();
            break;
          }
          if (m.type === 'childList' && document.body && !bodyObserver) {
            attachBodyObserver();
            scheduleThemeSync();
          }
        }
      });
      htmlObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme', 'lang'],
        childList: true
      });
    }
    if (document.body && !bodyObserver) {
      attachBodyObserver();
    }
  }

  function attachBodyObserver() {
    if (bodyObserver || !document.body) return;
    bodyObserver = new MutationObserver((mutations) => {
      if (!frameActive && isAntigravityHostDocument()) {
        frameActive = true;
        scheduleThemeSync();
      }
      if (!frameActive) return;

      let needThemeSync = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.target === document.body && m.type === 'attributes') {
          needThemeSync = true;
          continue;
        }
        if (!shouldRunDomI18n()) continue;
        if (m.type === 'characterData') {
          enqueueSubtree(m.target);
        } else if (m.type === 'attributes') {
          enqueueSubtree(m.target);
        } else if (m.type === 'childList') {
          for (let j = 0; j < m.addedNodes.length; j++) {
            enqueueSubtree(m.addedNodes[j]);
          }
        }
      }
      if (needThemeSync) scheduleThemeSync();
    });

    bodyObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'data-agy-contrast', 'data-agy-theme', 'title', 'placeholder', 'aria-label']
    });
  }

  // Initial synchronous apply with defaults for zero flash on top frame
  applyThemeState();
  ensureObservers();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      ensureObservers();
      applyThemeState();
    });
  }

  if (window.matchMedia) {
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', scheduleThemeSync);
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    (async () => {
      try {
        const stored = await chrome.storage.local.get(defaultSettings);
        currentSettings = Object.assign({}, defaultSettings, stored || {});
        applyThemeState();
      } catch {}
    })();

    if (chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        let changed = false;
        for (const [k, delta] of Object.entries(changes)) {
          if (Object.prototype.hasOwnProperty.call(defaultSettings, k)) {
            currentSettings[k] = delta.newValue;
            changed = true;
          }
        }
        if (changed) applyThemeState();
      });
    }
  }

  function buildStatusPayload(frameTag) {
    const nativeSuspended = Boolean(currentSettings.enabled && currentSettings.i18n && isNativeNonEn());
    return {
      ok: true,
      frame: frameTag,
      isDark: lastAppliedState.isDark,
      activePreset: lastAppliedState.activePreset,
      enabled: currentSettings.enabled,
      translatedCount: shouldRunDomI18n() ? countTranslatedNodes() : 0,
      nativeI18nSuspended: nativeSuspended,
      hostLang: detectHostLang(),
      quotaMounted: Boolean(document.getElementById('ag-sidebar-quota-wrap')),
      metricsMounted: Boolean(document.querySelector('[data-ag-metrics-pill="1"]')),
      dictSize,
      version: (assets.meta && assets.meta.extensionVersion) || '1.0.0'
    };
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || message.type !== 'getStatus') return false;
      const host = String(location.hostname || '').toLowerCase();
      if (host === 'antigravity.static.usercontent.goog' || host.endsWith('.antigravity.static.usercontent.goog')) {
        sendResponse(buildStatusPayload('remote'));
        return false;
      }
      if (window !== window.top) return false;
      const hasRemoteFrame = Boolean(
        document.querySelector && document.querySelector('iframe[src*="antigravity.static.usercontent.goog"]')
      );
      if (hasRemoteFrame) {
        setTimeout(() => {
          sendResponse(buildStatusPayload('top'));
        }, 120);
        return true;
      }
      sendResponse(buildStatusPayload('top'));
      return false;
    });
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
