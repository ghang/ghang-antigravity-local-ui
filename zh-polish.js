/**
 * ghang-antigravity-local-ui — Optional user/custom.js module (zh-polish)
 *
 * Targeted, zero-MutationObserver native Chinese UI polish for strings that
 * Antigravity's official zh-CN locale leaves untranslated or inconsistent
 * (currently: `Orchestrator` -> `编排器` inside model selector & menus/dialogs).
 *
 * Behavior:
 * - Zero MutationObserver: scans only narrow targeted roots on mount, click/key
 *   interactions, route changes, visibility regain, and a low-frequency 2s timer.
 * - Restores original text nodes cleanly when switching UI language away from zh
 *   or during hot-reload / uninstall via `ctx.onCleanup`.
 * - Never modifies markdown bodies, user messages, code blocks, or tool outputs.
 */
((ctx) => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.top !== window && !ctx?.allowSubframe) return;
  if (window.location && String(window.location.protocol || '').startsWith('plugin:')) return;
  if (ctx?.config?.enabled === false) return;

  if (typeof window.__ag_teardown_zh_polish_fn === 'function') {
    try {
      window.__ag_teardown_zh_polish_fn();
    } catch (e) {}
  }

  /* ZH_POLISH_LOGIC_START */
  const ZH_POLISH_RULES = [{ pattern: /\bOrchestrator\b/g, replacement: '编排器' }];

  function polishZhText(raw) {
    if (typeof raw !== 'string' || !raw) return raw;
    let next = raw;
    for (let i = 0; i < ZH_POLISH_RULES.length; i += 1) {
      const rule = ZH_POLISH_RULES[i];
      if (rule.pattern.test(next)) {
        rule.pattern.lastIndex = 0;
        next = next.replace(rule.pattern, rule.replacement);
      } else {
        rule.pattern.lastIndex = 0;
      }
    }
    return next;
  }

  function isZhLocale({ dataAgLang = '', htmlLang = '', chromeUiLang = '' } = {}) {
    const ag = String(dataAgLang || '').trim().toLowerCase();
    if (ag) return ag.startsWith('zh');
    const html = String(htmlLang || '').trim().toLowerCase();
    if (html && html.startsWith('zh')) return true;
    const chrome = String(chromeUiLang || '').trim().toLowerCase();
    return Boolean(chrome && chrome.startsWith('zh'));
  }
  /* ZH_POLISH_LOGIC_END */

  const TARGET_ROOT_SELECTOR = [
    '[data-testid="model-selector-trigger"]',
    '[role="menu"]',
    '[role="listbox"]',
    '[role="dialog"]',
    '[data-base-ui-portal]',
  ].join(', ');

  const SKIP_SELECTOR =
    'script, style, noscript, textarea, input, select, pre, code, [contenteditable="true"], [data-markdown-root], [data-testid="user-message-content"], .agy-user-bubble, .prose, .markdown, .monaco-editor, .xterm, [data-ag-no-i18n], #ag-live-metrics-pill, .ag-live-metrics-pill, #ag-live-metrics-tooltip';

  const CLICK_TRIGGER_SELECTOR =
    '[data-testid="model-selector-trigger"], [role="menu"], [role="menuitem"], [role="option"], [aria-haspopup="menu"], [aria-haspopup="dialog"], button';

  const KEY_TRIGGERS = new Set(['Enter', ' ', 'Escape', 'ArrowDown', 'ArrowUp']);

  const SAFETY_INTERVAL_MS = 2000;

  const patchedNodes = new Map();
  const pendingTimers = new Set();
  const pendingRafs = new Set();
  let disposed = false;

  function isZhUi() {
    let chromeUiLang = '';
    try {
      if (typeof chrome !== 'undefined' && chrome?.i18n?.getUILanguage) {
        chromeUiLang = chrome.i18n.getUILanguage() || '';
      }
    } catch (e) {}
    const html = document.documentElement;
    return isZhLocale({
      dataAgLang: html ? html.getAttribute('data-ag-lang') || '' : '',
      htmlLang: html ? html.getAttribute('lang') || html.lang || '' : '',
      chromeUiLang,
    });
  }

  function restoreAll() {
    for (const [node, rec] of patchedNodes.entries()) {
      try {
        if (node && node.isConnected && node.nodeValue === rec.patched) {
          node.nodeValue = rec.orig;
        }
      } catch (e) {}
    }
    patchedNodes.clear();
  }

  function pruneDisconnected() {
    for (const node of patchedNodes.keys()) {
      if (!node || !node.isConnected) {
        patchedNodes.delete(node);
      }
    }
  }

  function processTextNode(node) {
    const raw = node.nodeValue;
    if (typeof raw !== 'string' || !raw) return;
    const prev = patchedNodes.get(node);
    if (prev && raw === prev.patched) return;
    const next = polishZhText(raw);
    if (next === raw) {
      if (prev) patchedNodes.delete(node);
      return;
    }
    patchedNodes.set(node, { orig: raw, patched: next });
    node.nodeValue = next;
  }

  function shouldSkipElement(el) {
    if (!el || typeof el.closest !== 'function') return true;
    return Boolean(el.closest(SKIP_SELECTOR));
  }

  function applyAll() {
    if (disposed || !document.body) return;
    if (!isZhUi()) {
      restoreAll();
      return;
    }
    pruneDisconnected();
    const roots = document.querySelectorAll(TARGET_ROOT_SELECTOR);
    if (!roots || roots.length === 0) return;

    const visited = new Set();
    const showText = typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4;

    for (let i = 0; i < roots.length; i += 1) {
      const root = roots[i];
      if (!root || shouldSkipElement(root)) continue;
      if (typeof document.createTreeWalker !== 'function') break;
      const walker = document.createTreeWalker(root, showText);
      let node = walker.nextNode();
      while (node) {
        if (!visited.has(node)) {
          visited.add(node);
          const parent = node.parentElement;
          if (parent && !shouldSkipElement(parent)) {
            processTextNode(node);
          }
        }
        node = walker.nextNode();
      }
    }
  }

  function scheduleTimeout(delayMs) {
    if (disposed) return;
    const id = setTimeout(() => {
      pendingTimers.delete(id);
      applyAll();
    }, delayMs);
    pendingTimers.add(id);
  }

  function scheduleRaf() {
    if (disposed) return;
    if (typeof requestAnimationFrame !== 'function') {
      scheduleTimeout(16);
      return;
    }
    const id = requestAnimationFrame(() => {
      pendingRafs.delete(id);
      applyAll();
    });
    pendingRafs.add(id);
  }

  function onClickCapture(e) {
    const t = e && e.target;
    if (!t || typeof t.closest !== 'function') return;
    if (!t.closest(CLICK_TRIGGER_SELECTOR)) return;
    scheduleRaf();
    scheduleTimeout(80);
    scheduleTimeout(220);
  }

  function onKeydownCapture(e) {
    if (!e || !KEY_TRIGGERS.has(e.key)) return;
    scheduleTimeout(80);
  }

  function onPopstate() {
    applyAll();
  }

  function onVisibilityChange() {
    if (!document.hidden) {
      applyAll();
    }
  }

  document.addEventListener('click', onClickCapture, true);
  document.addEventListener('keydown', onKeydownCapture, true);
  window.addEventListener('popstate', onPopstate);
  document.addEventListener('visibilitychange', onVisibilityChange);

  const intervalId = setInterval(() => {
    if (document.hidden) return;
    applyAll();
  }, SAFETY_INTERVAL_MS);

  applyAll();
  scheduleRaf();
  scheduleTimeout(300);

  function teardown() {
    if (disposed) return;
    disposed = true;
    clearInterval(intervalId);
    for (const id of pendingTimers) {
      clearTimeout(id);
    }
    pendingTimers.clear();
    if (typeof cancelAnimationFrame === 'function') {
      for (const id of pendingRafs) {
        cancelAnimationFrame(id);
      }
    }
    pendingRafs.clear();
    document.removeEventListener('click', onClickCapture, true);
    document.removeEventListener('keydown', onKeydownCapture, true);
    window.removeEventListener('popstate', onPopstate);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    restoreAll();
    if (window.__ag_teardown_zh_polish_fn === teardown) {
      delete window.__ag_teardown_zh_polish_fn;
    }
  }

  window.__ag_teardown_zh_polish_fn = teardown;
  if (typeof ctx?.onCleanup === 'function') {
    ctx.onCleanup(teardown);
  }
})(typeof ctx !== 'undefined' ? ctx : undefined);
