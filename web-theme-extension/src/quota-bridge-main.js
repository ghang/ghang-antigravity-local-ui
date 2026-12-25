  if (window.__AG_WEB_QUOTA_BRIDGE_LOADED__) return;
  window.__AG_WEB_QUOTA_BRIDGE_LOADED__ = true;

  const host = String(location.hostname || '').trim().toLowerCase();
  const isAllowed =
    host === 'antigravity.google.com' ||
    host === 'antigravity.static.usercontent.goog' ||
    host.endsWith('.antigravity.static.usercontent.goog');
  if (!isAllowed) return;

  function isOuterRemoteShell() {
    return (
      window === window.top &&
      Boolean(document.querySelector && document.querySelector('iframe[src*="antigravity.static.usercontent.goog"]'))
    );
  }

  function readBridgeConfig() {
    const ds = document.documentElement ? document.documentElement.dataset : null;
    const htmlLang = String(
      document.documentElement?.getAttribute?.('lang') || document.documentElement?.lang || ''
    ).trim();
    const isNativeZh = /^zh(?:-|$)/i.test(htmlLang);
    if (!ds) return { enabled: false, i18n: true, style: 'bar' };
    return {
      enabled: ds.agWebQuotaEnabled === '1',
      i18n: ds.agWebQuotaI18n !== '0' || isNativeZh,
      style: ds.agWebQuotaStyle || 'bar'
    };
  }

  let booted = false;
  let lastI18n = true;
  let lastStyle = 'bar';
  let cleanupFns = [];

  function teardown() {
    for (let i = 0; i < cleanupFns.length; i++) {
      try {
        cleanupFns[i]();
      } catch {}
    }
    cleanupFns = [];
    if (typeof window.__ag_teardown_quota_bar_fn === 'function') {
      try {
        window.__ag_teardown_quota_bar_fn();
      } catch {}
    }
    booted = false;
  }

  function boot(cfg) {
    cleanupFns = [];
    const ctx = {
      allowSubframe: true,
      config: {
        enabled: true,
        installedLocale: cfg.i18n ? 'zh-CN' : 'en',
        quotaBarStyle: cfg.style
      },
      modules: {
        quotaBar: true,
        i18n: cfg.i18n,
        tokenAnalytics: false
      },
      onCleanup(fn) {
        if (typeof fn === 'function') cleanupFns.push(fn);
      }
    };
    __agBootWebQuotaBar(ctx);
    booted = true;
    lastI18n = cfg.i18n;
    lastStyle = cfg.style;
  }

  function sync() {
    const cfg = readBridgeConfig();
    if (isOuterRemoteShell() || !cfg.enabled) {
      if (booted) teardown();
      return;
    }
    if (!booted) {
      boot(cfg);
      return;
    }
    if (cfg.i18n !== lastI18n) {
      teardown();
      boot(cfg);
      return;
    }
    if (cfg.style !== lastStyle) {
      lastStyle = cfg.style;
      if (typeof window.__ag_set_quota_prefs_fn === 'function') {
        try {
          window.__ag_set_quota_prefs_fn({ style: cfg.style }, true);
        } catch {}
      }
    }
  }

  document.addEventListener('ag-web-quota-sync', sync);
  sync();
