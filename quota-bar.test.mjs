import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  MODULE_SPECS,
  getPluginStatus,
  installPlugin,
  uninstallPlugin,
} from './install.mjs';

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
const JS_PATH = join(PLUGIN_DIR, 'quota-bar.js');
const CSS_PATH = join(PLUGIN_DIR, 'quota-bar.css');

function loadLogicHelpers() {
  const src = readFileSync(JS_PATH, 'utf8');
  const start = '/* QUOTA_BAR_LOGIC_START */';
  const end = '/* QUOTA_BAR_LOGIC_END */';
  const s = src.indexOf(start);
  const e = src.indexOf(end);
  assert.ok(s !== -1 && e > s, 'QUOTA_BAR_LOGIC markers missing');
  const block = src.slice(s + start.length, e);
  const factory = new Function(
    `${block}\nreturn {
      normalizeQuotaBarStyleValue,
      normalizeQuotaBarClickValue,
      normalizeQuotaBarReset5hValue,
      normalizeQuotaBarUpstreamSkinValue,
      normalizeQuotaBarCardFadeValue,
      isHorizontalFlexRow,
      resolveSidebarMountTarget,
      readBucketRemainingFraction,
      readResetSec,
      calcRemainingPct,
      levelOfRemaining,
      formatCompactCountdown,
      formatSpacedCountdown,
      formatResetCountdown,
      formatShortGroupName,
      getBucketByWindow,
      findGlobalGroup,
      matchGroupForModel,
      formatSidebarResetStatus,
      maskEmail,
      normalizeAccountInfo,
      accountsDiffer,
      detectQuotaWindowResetOrJump,
      normalizeGroupsForCache,
      detectTurnFinishedSignal,
      resolveCompactRingModel,
      encodePrefsCookieValue,
      parsePrefsCookieString,
      mergeStoredPrefs
    };`,
  );
  return factory();
}

function checkCssBraces(css) {
  let depth = 0;
  let inComment = false;
  let inStr = null;
  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i];
    const next = css[i + 1];
    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i += 1;
      }
      continue;
    }
    if (inStr) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      inComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      assert.ok(depth >= 0, `Unmatched closing brace at offset ${i}`);
    }
  }
  assert.equal(inComment, false, 'Unclosed CSS comment');
  assert.equal(depth, 0, `Unclosed CSS brace depth=${depth}`);
}

test('quota-bar.js compiles in new Function(ctx, boot) sandbox and uses 0 MutationObserver', () => {
  const src = readFileSync(JS_PATH, 'utf8');
  const codeNoComments = src.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(codeNoComments, /\bMutationObserver\b/, 'quota-bar.js must not use MutationObserver');
  assert.doesNotMatch(codeNoComments, /isGenerating\s*===/, 'legacy payload.isGenerating check must be removed');
  assert.match(src, /window\.__agQuotaBarHooks/, 'extension hooks must be exposed');
  assert.doesNotThrow(() => new Function('ctx', 'boot', src));
  assert.doesNotThrow(() => new vm.Script(src));
});

test('quota-bar.css has balanced braces and covers all 5 upstream presets', () => {
  const css = readFileSync(CSS_PATH, 'utf8');
  checkCssBraces(css);
  for (const needle of [
    '--ag-qb-card-bg',
    'data-ag-preset="absolutely"',
    'data-ag-preset="native"',
    'data-ag-dark-preset="claude-warm"',
    '#ag-sidebar-quota-wrap',
    '#ag-titlebar-quota-pill',
    '#ag-quota-tooltip',
    '[data-ag-qb-reset5h-switch="1"]',
  ]) {
    assert.ok(css.includes(needle), `Expected CSS selector/token: ${needle}`);
  }
});

test('quota logic helpers handle percentages, pool matching, dual countdowns, and PII-free cache normalization', () => {
  const h = loadLogicHelpers();

  assert.equal(h.calcRemainingPct(0.843, false), 84);
  assert.equal(h.calcRemainingPct(0.843, true), '84.3%');
  assert.equal(h.levelOfRemaining(26), 'ok');
  assert.equal(h.levelOfRemaining(25), 'warn');
  assert.equal(h.levelOfRemaining(11), 'warn');
  assert.equal(h.levelOfRemaining(10), 'crit');

  const groups = [
    {
      displayName: 'Gemini Models',
      description: 'Gemini 4',
      buckets: [
        { bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.72 }, resetTime: { seconds: 2000000 } },
        { bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.2 }, resetTime: { seconds: 1007200 } },
      ],
    },
    {
      displayName: 'Claude / GPT',
      description: 'Claude Sonnet 4.5, GPT-OSS',
      buckets: [
        { bucketId: '3p-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.91 }, resetTime: { seconds: 2000000 } },
      ],
    },
  ];
  const globalG = h.findGlobalGroup(groups);
  assert.equal(globalG.displayName, 'Gemini Models');
  assert.equal(h.matchGroupForModel(groups, 'Claude Sonnet 4.5', globalG).displayName, 'Claude / GPT');
  assert.equal(h.matchGroupForModel(groups, 'Gemini 4 Argon', globalG).displayName, 'Gemini Models');

  // Auto-switch countdown to 5h when 5h <= 25% and weekly > 25%
  const auto5h = h.formatSidebarResetStatus({
    remWeekly: 72,
    resetWeeklySec: 1000 + 3 * 86400,
    rem5h: 25,
    reset5hSec: 1000 + 3600,
    prefer5h: false,
    nowMs: 1000 * 1000,
    hasData: true,
    isZh: true,
  });
  assert.match(auto5h.text, /^5h限额/);
  assert.equal(auto5h.level, 'warn');

  // Dual countdown when prefer5h=true
  const dual = h.formatSidebarResetStatus({
    remWeekly: 72,
    resetWeeklySec: 1000 + 3 * 86400,
    rem5h: 88,
    reset5hSec: 1000 + 5400,
    prefer5h: true,
    nowMs: 1000 * 1000,
    hasData: true,
    isZh: true,
  });
  assert.match(dual.text, /^周限额/);
  assert.match(dual.secondaryText, /^5h限额/);

  // PII masking and normalized cache shape
  const acct = h.normalizeAccountInfo({ email: 'alice.smith@example.com', userTier: { name: 'Google AI Ultra' } });
  assert.deepEqual(acct, { maskedEmail: 'al***@example.com', tierLabel: 'Ultra' });

  const normGroups = h.normalizeGroupsForCache(groups);
  assert.equal(normGroups[0].buckets[0].remainingFraction, 0.72);
  assert.equal(normGroups[0].buckets[0].resetSec, 2000000);
});

test('review fix #1: detectTurnFinishedSignal fires on cancel button removal and metrics sig change', () => {
  const h = loadLogicHelpers();

  // Initial observation: no spurious trigger
  let s = { wasCancelBtnVisible: false, lastMetricsSig: null };
  let r = h.detectTurnFinishedSignal(s, { hasCancelBtn: false, metricsSig: 'sig-1' });
  assert.equal(r.triggered, false);
  s = r.nextState;

  // Generating starts
  r = h.detectTurnFinishedSignal(s, { hasCancelBtn: true, metricsSig: 'sig-1' });
  assert.equal(r.triggered, false);
  s = r.nextState;

  // Cancel button removed -> turn finished
  r = h.detectTurnFinishedSignal(s, { hasCancelBtn: false, metricsSig: 'sig-1' });
  assert.equal(r.triggered, true);
  s = r.nextState;

  // Metrics sig changes -> turn finished
  r = h.detectTurnFinishedSignal(s, { hasCancelBtn: false, metricsSig: 'sig-2' });
  assert.equal(r.triggered, true);
});

test('review fixes #2, #3, #4: multi-window storage sync throttle, session account meta cache, and decoupled Fiber cache', async () => {
  const src = readFileSync(JS_PATH, 'utf8');
  // Check source implementation markers for the 4 fixes
  assert.match(src, /lastFetchMs = Math\.max\(lastFetchMs, syncedAtMs\)/, 'handleStorageSync must update lastFetchMs');
  assert.match(src, /accountMetaResolved && cachedAccountMeta/, 'resolveAccountMetadata must cache per session');
  assert.match(src, /cachedServices\?\.cloudCodeService && \(cachedServices\.authService \|\| fiberAuthScanDone\)/, 'findFrontendServices must cache without authService');

  // Behavioral simulation in vm sandbox
  let quotaCalls = 0;
  let userStatusCalls = 0;
  let authChangeCb = null;
  const storageMap = new Map();
  const windowListeners = new Map();
  const intervals = [];

  const mockCloudCodeService = {
    async retrieveUserQuotaSummary() {
      quotaCalls += 1;
      return {
        response: {
          groups: [
            {
              displayName: 'Gemini Models',
              buckets: [
                { bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.8 }, resetTime: { seconds: Math.floor(Date.now() / 1000) + 3600 } },
                { bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.9 }, resetTime: { seconds: Math.floor(Date.now() / 1000) + 1800 } },
              ],
            },
          ],
        },
      };
    },
  };
  const mockAuthService = {
    _lsClient: {
      async getUserStatus() {
        userStatusCalls += 1;
        return { userStatus: { email: 'dev@example.com', userTier: { name: 'Pro' } } };
      },
    },
    onDidChangeLoginSession(cb) {
      authChangeCb = cb;
      return { dispose() {} };
    },
  };

  const makeEl = (tag = 'div') => ({
    tagName: tag.toUpperCase(),
    nodeType: 1,
    style: {},
    attrs: new Map(),
    children: [],
    className: '',
    textContent: '',
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    },
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    },
    hasAttribute(k) {
      return this.attrs.has(k);
    },
    removeAttribute(k) {
      this.attrs.delete(k);
    },
    appendChild(c) {
      c.parentElement = this;
      this.children.push(c);
      return c;
    },
    insertBefore(c) {
      c.parentElement = this;
      this.children.push(c);
      return c;
    },
    replaceChildren() {
      this.children = [];
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    },
    getBoundingClientRect() {
      return { width: 200, height: 30, left: 0, top: 0, right: 200, bottom: 30 };
    },
    remove() {},
  });

  const rootEl = makeEl('div');
  rootEl.id = 'root';
  // Provide cloudCodeService + authService on React fiber root
  rootEl['__reactContainer$test'] = {
    current: {
      memoizedProps: { value: { core: { cloudCodeService: mockCloudCodeService, authService: mockAuthService } } },
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    WeakSet,
    Map,
    Set,
    Element: class Element {},
    performance: { now: () => Date.now() },
    setTimeout,
    clearTimeout,
    setInterval(fn, ms) {
      const id = intervals.length + 1;
      intervals.push({ id, fn, ms });
      return id;
    },
    clearInterval() {},
    document: {
      hidden: false,
      visibilityState: 'visible',
      documentElement: makeEl('html'),
      body: makeEl('body'),
      getElementById(id) {
        return id === 'root' ? rootEl : null;
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      createElement: makeEl,
      createElementNS: (_ns, tag) => makeEl(tag),
      addEventListener() {},
      removeEventListener() {},
    },
    window: null,
  };
  sandbox.window = {
    location: { protocol: 'vscode-file:' },
    innerWidth: 1280,
    innerHeight: 800,
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
    },
    addEventListener(ev, fn) {
      if (!windowListeners.has(ev)) windowListeners.set(ev, []);
      windowListeners.get(ev).push(fn);
    },
    removeEventListener() {},
  };
  sandbox.window.top = sandbox.window;

  const cleanups = [];
  const ctx = {
    config: { enabled: true },
    modules: { metrics: false, quotaBar: true, tokenAnalytics: true },
    onCleanup: (fn) => cleanups.push(fn),
  };

  const compiled = vm.runInNewContext(`(function(ctx, boot) {\n${src}\n})`, sandbox);
  compiled(ctx, ctx);

  // Wait for initial async fetchQuota to finish
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(quotaCalls, 1, 'initial quota fetch should run even when modules.metrics is false');
  assert.equal(userStatusCalls, 1, 'initial account metadata should be queried once');

  // Simulate another window updating localStorage right now -> storage event should throttle our 60s poll
  const freshUpdatedSec = Math.floor(Date.now() / 1000) + 1;
  storageMap.set(
    'ag-quota-cache-v1',
    JSON.stringify({
      v: 1,
      updatedAtSec: freshUpdatedSec,
      account: { maskedEmail: 'de***@example.com', tierLabel: 'Pro' },
      groups: [
        {
          displayName: 'Gemini Models',
          buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.75, resetSec: freshUpdatedSec + 3600 }],
        },
      ],
    }),
  );
  for (const fn of windowListeners.get('storage') || []) {
    fn({ key: 'ag-quota-cache-v1', newValue: storageMap.get('ag-quota-cache-v1') });
  }
  const poll60s = intervals.find((i) => i.ms === 60000);
  assert.ok(poll60s, '60s poll interval should exist');
  poll60s.fn();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(quotaCalls, 1, '60s poll must skip fetch when another window just synced');

  // Trigger auth session change -> clears account cache and re-fetches both quota & userStatus
  assert.equal(typeof authChangeCb, 'function');
  authChangeCb();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(quotaCalls, 2);
  assert.equal(userStatusCalls, 2, 'account metadata cache must reset on auth change');

  // Cleanup
  for (const c of cleanups) c();
});

test('install.mjs idempotently installs, preserves existing user code, reports status, and uninstalls cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-qb-plugin-'));
  try {
    const jsPath = join(dir, 'custom.js');
    const cssPath = join(dir, 'custom.css');
    const userJs = '// user custom js\nconsole.log("keep me");\n';
    const userCss = '/* user custom css */\n:root { --my-var: 1px; }\n';
    writeFileSync(jsPath, userJs, 'utf8');
    writeFileSync(cssPath, userCss, 'utf8');

    const res1 = installPlugin({ targetDir: dir, modules: ['remote-metrics', 'quota-bar-pro'] });
    assert.equal(res1.ok, true);
    assert.equal(res1.jsChanged, true);
    assert.equal(res1.cssChanged, true);
    assert.deepEqual(res1.modules, ['remote-metrics', 'quota-bar-pro']);

    const installedJs = readFileSync(jsPath, 'utf8');
    const installedCss = readFileSync(cssPath, 'utf8');
    assert.ok(installedJs.includes('console.log("keep me");'));
    assert.ok(
      installedJs.includes(MODULE_SPECS['remote-metrics'].markerStart) &&
        installedJs.includes(MODULE_SPECS['remote-metrics'].markerEnd),
    );
    assert.ok(
      installedJs.includes(MODULE_SPECS['quota-bar-pro'].markerStart) &&
        installedJs.includes(MODULE_SPECS['quota-bar-pro'].markerEnd),
    );
    assert.ok(installedCss.includes('--my-var: 1px;'));
    assert.ok(
      installedCss.includes(MODULE_SPECS['quota-bar-pro'].markerStart) &&
        installedCss.includes(MODULE_SPECS['quota-bar-pro'].markerEnd),
    );

    // Re-install is idempotent
    const res2 = installPlugin({ targetDir: dir, modules: ['remote-metrics', 'quota-bar-pro'] });
    assert.equal(res2.jsChanged, false);
    assert.equal(res2.cssChanged, false);

    const st = getPluginStatus({ targetDir: dir });
    assert.equal(st.jsInstalled, true);
    assert.equal(st.cssInstalled, true);
    assert.deepEqual(st.installedModules, ['remote-metrics', 'quota-bar-pro']);

    const uRes = uninstallPlugin({ targetDir: dir });
    assert.equal(uRes.jsRemoved, true);
    assert.equal(uRes.cssRemoved, true);
    assert.equal(readFileSync(jsPath, 'utf8'), userJs);
    assert.equal(readFileSync(cssPath, 'utf8'), userCss);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('compact style: normalization preserves default bar, supports compact, and ring button triggers direct refresh', () => {
  const h = loadLogicHelpers();
  assert.equal(h.normalizeQuotaBarStyleValue(undefined), 'bar');
  assert.equal(h.normalizeQuotaBarStyleValue('bar'), 'bar');
  assert.equal(h.normalizeQuotaBarStyleValue('ring'), 'ring');
  assert.equal(h.normalizeQuotaBarStyleValue('圆环'), 'ring');
  assert.equal(h.normalizeQuotaBarStyleValue('compact'), 'compact');
  assert.equal(h.normalizeQuotaBarStyleValue('极简'), 'compact');
  assert.equal(h.normalizeQuotaBarStyleValue('コンパクト'), 'compact');
  assert.equal(h.normalizeQuotaBarStyleValue('codex'), 'compact');

  const css = readFileSync(CSS_PATH, 'utf8');
  for (const needle of [
    '--ag-qb-compact-outer-ok',
    '--ag-qb-compact-inner-ok',
    '--ag-qb-compact-warn',
    '--ag-qb-compact-crit',
    '.ag-qb-compact-ring-svg',
    '[data-style="compact"]',
    '.ag-qb-compact-ring-btn',
    'var(--ag-sidebar-row-fg, var(--ag-qb-text))',
  ]) {
    assert.ok(css.includes(needle), `Expected compact CSS token/selector: ${needle}`);
  }
  const compactWrapRuleMatch = css.match(
    /#ag-sidebar-quota-wrap\[data-style-mode="compact"\]:not\(\[data-compact="1"\]\)\s*\{([^}]*)\}/,
  );
  assert.ok(compactWrapRuleMatch, 'Expected expanded compact wrap CSS rule');
  assert.match(compactWrapRuleMatch[1], /margin:\s*2px 0 4px 0 !important;/);
  assert.doesNotMatch(compactWrapRuleMatch[1], /margin:\s*0 !important;/);

  const js = readFileSync(JS_PATH, 'utf8');
  assert.match(js, /styleCompact:\s*'极简'/);
  assert.match(js, /data-ring-slot/);
  assert.match(js, /ag-qb-compact-ring-btn/);

  // Dual buckets (e.g. Pro/Plus with both 5h & weekly) -> dual concentric rings
  const dual = h.resolveCompactRingModel(
    {
      buckets: [
        { window: 'weekly', remainingFraction: 0.98 },
        { window: '5h', remainingFraction: 0.92 },
      ],
    },
    true,
  );
  assert.equal(dual.mode, 'dual');
  assert.equal(dual.outerPct, 92);
  assert.equal(dual.innerPct, 98);
  assert.deepEqual(dual.segments, [
    { key: '5h', pct: 92 },
    { key: '7d', pct: 98 },
  ]);

  // Weekly-only plan (e.g. Ultra without 5h bucket) -> clean single ring
  const weeklyOnly = h.resolveCompactRingModel(
    {
      buckets: [{ window: 'weekly', remainingFraction: 0.87 }],
    },
    true,
  );
  assert.equal(weeklyOnly.mode, 'single');
  assert.equal(weeklyOnly.outerPct, 87);
  assert.equal(weeklyOnly.innerPct, null);
  assert.deepEqual(weeklyOnly.segments, [{ key: '7d', pct: 87 }]);

  // 5h-only plan -> clean single ring
  const fiveOnly = h.resolveCompactRingModel(
    {
      buckets: [{ window: '5h', remainingFraction: 0.64 }],
    },
    false,
  );
  assert.equal(fiveOnly.mode, 'single');
  assert.equal(fiveOnly.outerPct, 64);
  assert.equal(fiveOnly.innerPct, null);
  assert.deepEqual(fiveOnly.segments, [{ key: '5h', pct: 64 }]);

  // Empty -> empty mode
  const empty = h.resolveCompactRingModel(null, true);
  assert.equal(empty.mode, 'empty');
  assert.equal(empty.outerPct, null);
  assert.equal(empty.innerPct, null);
  assert.deepEqual(empty.segments, []);
});

test('compact style behavior: ring click forces direct refresh and mouseenter never unpins pinned tooltip', async () => {
  const src = readFileSync(JS_PATH, 'utf8');
  const fetchCalls = [];
  const storageMap = new Map([
    ['ag-quota-bar-prefs-v1', JSON.stringify({ style: 'compact', click: 'popover', reset5h: false })],
  ]);
  const elementsById = new Map();

  class MockElement {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.nodeType = 1;
      this.style = {};
      this.attrs = new Map();
      this.children = [];
      this.parentElement = null;
      this.className = '';
      this.textContent = '';
      this.listeners = new Map();
      this._id = '';
    }
    get id() {
      return this._id;
    }
    set id(v) {
      if (this._id && elementsById.get(this._id) === this) elementsById.delete(this._id);
      this._id = String(v || '');
      if (this._id) elementsById.set(this._id, this);
    }
    get firstElementChild() {
      return this.children[0] || null;
    }
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    removeAttribute(k) {
      this.attrs.delete(k);
    }
    appendChild(c) {
      if (c.parentElement) {
        const idx = c.parentElement.children.indexOf(c);
        if (idx >= 0) c.parentElement.children.splice(idx, 1);
      }
      c.parentElement = this;
      this.children.push(c);
      return c;
    }
    insertBefore(c, ref) {
      if (c.parentElement) {
        const oldIdx = c.parentElement.children.indexOf(c);
        if (oldIdx >= 0) c.parentElement.children.splice(oldIdx, 1);
      }
      c.parentElement = this;
      const refIdx = ref ? this.children.indexOf(ref) : -1;
      if (refIdx >= 0) this.children.splice(refIdx, 0, c);
      else this.children.push(c);
      return c;
    }
    replaceChildren() {
      for (const ch of this.children) ch.parentElement = null;
      this.children = [];
    }
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      }
      if (this._id && elementsById.get(this._id) === this) elementsById.delete(this._id);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this.listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
    dispatch(type, ev = {}) {
      const event = {
        type,
        target: ev.target || this,
        defaultPrevented: false,
        stopped: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {
          this.stopped = true;
        },
        ...ev,
      };
      let cur = this;
      while (cur && !event.stopped) {
        for (const fn of cur.listeners.get(type) || []) {
          fn(event);
        }
        cur = type === 'mouseenter' || type === 'mouseleave' ? null : cur.parentElement;
      }
      return event;
    }
    matchesClass(cls) {
      return String(this.className || '')
        .split(/\s+/)
        .includes(cls);
    }
    closest(sel) {
      const parts = String(sel || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      let cur = this;
      while (cur) {
        for (const p of parts) {
          if (p.startsWith('.') && cur.matchesClass(p.slice(1))) return cur;
          if (p.startsWith('#') && cur.id === p.slice(1)) return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    }
    querySelector(sel) {
      for (const ch of this.children) {
        if (sel.startsWith('.') && ch.matchesClass(sel.slice(1))) return ch;
        if (sel.startsWith('#') && ch.id === sel.slice(1)) return ch;
        if (sel === 'svg' && ch.tagName === 'SVG') return ch;
        const found = ch.querySelector(sel);
        if (found) return found;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      for (const ch of this.children) {
        if (sel === 'span' && ch.tagName === 'SPAN') out.push(ch);
        else if (sel.startsWith('.') && ch.matchesClass(sel.slice(1))) out.push(ch);
        out.push(...ch.querySelectorAll(sel));
      }
      return out;
    }
    getBoundingClientRect() {
      return { width: 240, height: 32, left: 8, top: 600, right: 248, bottom: 632 };
    }
  }

  const rootEl = new MockElement('div');
  rootEl.id = 'root';
  const sidebarParent = new MockElement('div');
  const settingsBtn = new MockElement('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  sidebarParent.appendChild(settingsBtn);

  const mockCloudCodeService = {
    async retrieveUserQuotaSummary(force) {
      fetchCalls.push(Boolean(force));
      return {
        response: {
          groups: [
            {
              displayName: 'Gemini Models',
              buckets: [
                { bucketId: 'gemini-weekly', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.97 }, resetTime: { seconds: Math.floor(Date.now() / 1000) + 86400 } },
                { bucketId: 'gemini-5h', window: '5h', remaining: { case: 'remainingFraction', value: 0.88 }, resetTime: { seconds: Math.floor(Date.now() / 1000) + 3600 } },
              ],
            },
          ],
        },
      };
    },
  };
  rootEl['__reactContainer$test'] = {
    current: {
      memoizedProps: { value: { core: { cloudCodeService: mockCloudCodeService } } },
    },
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    WeakSet,
    Map,
    Set,
    Element: MockElement,
    performance: { now: () => Date.now() },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    document: {
      hidden: false,
      visibilityState: 'visible',
      documentElement: new MockElement('html'),
      body: new MockElement('body'),
      getElementById: (id) => elementsById.get(id) || null,
      querySelector: (sel) => (sel === '[data-testid="settings-button"]' ? settingsBtn : null),
      querySelectorAll: () => [],
      createElement: (tag) => new MockElement(tag),
      createElementNS: (_ns, tag) => new MockElement(tag),
      addEventListener() {},
      removeEventListener() {},
    },
    window: null,
  };
  sandbox.window = {
    location: { protocol: 'vscode-file:' },
    innerWidth: 1280,
    innerHeight: 800,
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
    },
    addEventListener() {},
    removeEventListener() {},
  };
  sandbox.window.top = sandbox.window;

  const cleanups = [];
  const ctx = {
    config: { enabled: true },
    modules: { metrics: false, quotaBar: true, tokenAnalytics: true },
    onCleanup: (fn) => cleanups.push(fn),
  };

  const compiled = vm.runInNewContext(`(function(ctx, boot) {\n${src}\n})`, sandbox);
  compiled(ctx, ctx);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(fetchCalls, [false], 'initial fetch should run with force=false');

  const sidebarBtn = elementsById.get('ag-sidebar-quota-btn');
  assert.ok(sidebarBtn, 'sidebar quota button should be mounted');
  assert.equal(sidebarBtn.getAttribute('data-style'), 'compact');

  // 1) Clicking the small dual-ring button forces direct refresh without opening tooltip
  const ringBtn = sidebarBtn.querySelector('.ag-qb-compact-ring-btn');
  assert.ok(ringBtn, 'compact dual-ring button should exist');
  ringBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(fetchCalls, [false, true], 'clicking compact ring button must call fetchQuota(true)');
  assert.equal(elementsById.get('ag-quota-tooltip')?.getAttribute('data-open') || null, null, 'ring click must not open tooltip');

  // 2) Hover opens preview (unpinned), click pins, subsequent mouseenter keeps it pinned across mouseleave, second click unpins/closes
  sidebarBtn.dispatch('mouseenter');
  const tooltip = elementsById.get('ag-quota-tooltip');
  assert.equal(tooltip?.getAttribute('data-open'), '1', 'hovering compact row opens preview tooltip');
  assert.equal(sidebarBtn.getAttribute('aria-expanded'), 'false', 'hover preview must remain unpinned');

  sidebarBtn.dispatch('click');
  assert.equal(tooltip?.getAttribute('data-open'), '1', 'clicking compact row keeps tooltip open');
  assert.equal(sidebarBtn.getAttribute('aria-expanded'), 'true', 'clicking compact row pins tooltip');

  // Regression check: moving pointer back over compact row must NOT downgrade pinned state
  sidebarBtn.dispatch('mouseenter');
  assert.equal(sidebarBtn.getAttribute('aria-expanded'), 'true', 'mouseenter must preserve pinned state');
  sidebarBtn.dispatch('mouseleave');
  await new Promise((r) => setTimeout(r, 220));
  assert.equal(tooltip?.getAttribute('data-open'), '1', 'pinned tooltip must stay open after mouseleave');
  assert.equal(sidebarBtn.getAttribute('aria-expanded'), 'true');

  // Clicking again unpins and closes cleanly
  sidebarBtn.dispatch('click');
  assert.equal(tooltip?.getAttribute('data-open'), null, 'second click closes pinned tooltip');
  assert.equal(sidebarBtn.getAttribute('aria-expanded'), 'false');

  for (const c of cleanups) c();
});

test('prefs dual-write persistence: cookie helpers and cross-port restart recovery', async () => {
  const h = loadLogicHelpers();

  const encoded = h.encodePrefsCookieValue({ style: 'compact', click: 'refresh', reset5h: true }, 1764000000);
  assert.equal(encoded, 'compact|refresh|1|1764000000');

  assert.deepEqual(h.parsePrefsCookieString(`foo=bar; ag_local_qb_prefs=${encoded}; baz=1`), {
    style: 'compact',
    click: 'refresh',
    reset5h: true,
    updatedAt: 1764000000,
  });
  assert.deepEqual(h.parsePrefsCookieString('ag_local_qb_prefs=ring|settings|0'), {
    style: 'ring',
    click: 'settings',
    reset5h: false,
    updatedAt: 0,
  });
  assert.equal(h.parsePrefsCookieString('ag_local_qb_prefs=bad|value'), null);
  assert.equal(h.parsePrefsCookieString('ag_local_qb_prefs=bar|popover|yes|123'), null);
  assert.equal(h.parsePrefsCookieString('ag_local_qb_prefs=bar|popover|1|abc'), null);

  // Empty localStorage + preserved cookie (restart on new port) -> restores from cookie and backfills localStorage
  const fromCookie = h.mergeStoredPrefs(
    null,
    { style: 'bar', click: 'popover', reset5h: true, updatedAt: 1764000100 },
    { style: 'bar', click: 'popover', reset5h: false },
  );
  assert.equal(fromCookie.source, 'cookie');
  assert.equal(fromCookie.prefs.reset5h, true);
  assert.equal(fromCookie.needsLocalBackfill, true);
  assert.equal(fromCookie.needsCookieBackfill, false);

  // Existing localStorage without cookie -> migrates into cookie
  const fromLocal = h.mergeStoredPrefs(
    { style: 'ring', click: 'popover', reset5h: true },
    null,
    { style: 'bar', click: 'popover', reset5h: false },
  );
  assert.equal(fromLocal.source, 'local');
  assert.equal(fromLocal.prefs.reset5h, true);
  assert.equal(fromLocal.needsCookieBackfill, true);
  assert.equal(fromLocal.needsLocalBackfill, false);

  // Ephemeral port reuse with stale localStorage + newer cookie -> cookie wins
  const newerCookie = h.mergeStoredPrefs(
    { style: 'bar', click: 'popover', reset5h: false, updatedAt: 1764000050 },
    { style: 'compact', click: 'refresh', reset5h: true, updatedAt: 1764000200 },
    { style: 'bar', click: 'popover', reset5h: false },
  );
  assert.equal(newerCookie.source, 'cookie');
  assert.deepEqual(newerCookie.prefs, { style: 'compact', click: 'refresh', reset5h: true });
  assert.equal(newerCookie.needsLocalBackfill, true);

  // End-to-end VM simulation across two ephemeral ports sharing host cookie jar
  const src = readFileSync(JS_PATH, 'utf8');
  const cookieJar = new Map();
  const writtenCookies = [];

  function makeCookieAccessor() {
    return {
      get() {
        return Array.from(cookieJar.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join('; ');
      },
      set(raw) {
        writtenCookies.push(String(raw));
        const first = String(raw || '').split(';')[0] || '';
        const eq = first.indexOf('=');
        if (eq > 0) {
          cookieJar.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
        }
      },
    };
  }

  function bootOnPort(port, storageMap) {
    const cleanups = [];
    const makeEl = (tag = 'div') => ({
      tagName: tag.toUpperCase(),
      nodeType: 1,
      style: {},
      attrs: new Map(),
      children: [],
      className: '',
      classList: { contains: () => false },
      textContent: '',
      setAttribute(k, v) {
        this.attrs.set(k, String(v));
      },
      getAttribute(k) {
        return this.attrs.has(k) ? this.attrs.get(k) : null;
      },
      hasAttribute(k) {
        return this.attrs.has(k);
      },
      removeAttribute(k) {
        this.attrs.delete(k);
      },
      appendChild(c) {
        c.parentElement = this;
        this.children.push(c);
        return c;
      },
      insertBefore(c) {
        c.parentElement = this;
        this.children.push(c);
        return c;
      },
      replaceChildren() {
        this.children = [];
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      closest() {
        return null;
      },
      getBoundingClientRect() {
        return { width: 200, height: 30, left: 0, top: 0, right: 200, bottom: 30 };
      },
      remove() {},
    });
    const doc = {
      hidden: false,
      visibilityState: 'visible',
      documentElement: makeEl('html'),
      body: makeEl('body'),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: makeEl,
      createElementNS: (_ns, tag) => makeEl(tag),
      addEventListener() {},
      removeEventListener() {},
    };
    Object.defineProperty(doc, 'cookie', makeCookieAccessor());

    const sandbox = {
      console,
      Date,
      Math,
      JSON,
      Number,
      String,
      Boolean,
      Array,
      Object,
      WeakSet,
      Map,
      Set,
      Element: class Element {},
      performance: { now: () => Date.now() },
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      document: doc,
      window: null,
    };
    sandbox.window = {
      location: { protocol: 'https:', origin: `https://127.0.0.1:${port}` },
      innerWidth: 1280,
      innerHeight: 800,
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
      },
      addEventListener() {},
      removeEventListener() {},
    };
    sandbox.window.top = sandbox.window;

    const ctx = {
      config: { enabled: true },
      modules: { metrics: false, quotaBar: true, tokenAnalytics: true },
      onCleanup: (fn) => cleanups.push(fn),
    };
    const compiled = vm.runInNewContext(`(function(ctx, boot) {\n${src}\n})`, sandbox);
    compiled(ctx, ctx);
    return { window: sandbox.window, cleanup: () => cleanups.forEach((fn) => fn()) };
  }

  // Session 1 on port 55047: user checks "also show 5h countdown" and selects compact style
  const port1Storage = new Map();
  const s1 = bootOnPort(55047, port1Storage);
  s1.window.__ag_set_quota_prefs_fn({ style: 'compact', reset5h: true }, true);
  assert.equal(s1.window.__ag_quota_bar_reset_5h, true);
  assert.equal(s1.window.__ag_quota_bar_style, 'compact');
  assert.ok(writtenCookies.some((c) => /ag_local_qb_prefs=compact\|popover\|1\|\d+/.test(c)));
  assert.ok(writtenCookies.some((c) => c.includes('Path=/') && c.includes('Max-Age=31536000') && c.includes('SameSite=Lax') && c.includes('Secure')));
  s1.cleanup();

  // Session 2 after APP restart on fresh port 61234 with empty localStorage but shared cookie jar
  const port2Storage = new Map();
  const s2 = bootOnPort(61234, port2Storage);
  assert.equal(s2.window.__ag_quota_bar_reset_5h, true, 'reset5h must survive port change via cookie');
  assert.equal(s2.window.__ag_quota_bar_style, 'compact', 'style must survive port change via cookie');
  const hydrated = JSON.parse(port2Storage.get('ag-local-ui-quota-prefs-v1') || '{}');
  assert.equal(hydrated.reset5h, true);
  assert.equal(hydrated.style, 'compact');
  s2.cleanup();
});

test('in-place tier upgrade detection: detectQuotaWindowResetOrJump, accountsDiffer, TTL expiry, and fetchQuota(false) tier refresh', async () => {
  const h = loadLogicHelpers();
  assert.equal(h.accountsDiffer({ maskedEmail: 'a@b.com', tierLabel: 'Pro' }, { maskedEmail: 'a@b.com', tierLabel: 'Ultra' }), true);
  assert.equal(h.accountsDiffer({ maskedEmail: 'a@b.com', tierLabel: 'Pro' }, { maskedEmail: 'a@b.com', tierLabel: 'Pro' }), false);

  const gPrev = [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.1, resetSec: 1796291118 }] }];
  const gSame = [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.09, resetSec: 1796291118 }] }];
  const gReset = [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.99, resetSec: 1796470558 }] }];
  const gJumped = [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.99, resetSec: 1796291118 }] }];
  assert.equal(h.detectQuotaWindowResetOrJump(gPrev, gSame), false);
  assert.equal(h.detectQuotaWindowResetOrJump(gPrev, gReset), true);
  assert.equal(h.detectQuotaWindowResetOrJump(gPrev, gJumped), true);

  const src = readFileSync(JS_PATH, 'utf8');
  let curTier = { id: 'g1-pro-tier', name: 'Google AI Pro' };
  let curResetSec = 1796291118;
  let curRem = 0.12;
  let userStatusCalls = 0;
  let fakeNowMs = 1795860000000;
  const hookEvents = [];
  const intervals = [];
  const storageMap = new Map();

  const mockCloudCodeService = {
    async retrieveUserQuotaSummary() {
      return {
        response: {
          groups: [
            {
              displayName: 'Gemini Models',
              buckets: [
                {
                  bucketId: 'gemini-weekly',
                  window: 'weekly',
                  remaining: { case: 'remainingFraction', value: curRem },
                  resetTime: { seconds: String(curResetSec) },
                },
              ],
            },
          ],
        },
      };
    },
  };
  const mockAuthService = {
    _lsClient: {
      async getUserStatus() {
        userStatusCalls += 1;
        return { userStatus: { email: 'upgrade@example.com', userTier: curTier } };
      },
    },
  };

  const makeEl = (tag = 'div') => ({
    tagName: tag.toUpperCase(),
    nodeType: 1,
    style: {},
    attrs: new Map(),
    children: [],
    className: '',
    textContent: '',
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
    hasAttribute(k) { return this.attrs.has(k); },
    removeAttribute(k) { this.attrs.delete(k); },
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
    insertBefore(c) { c.parentElement = this; this.children.push(c); return c; },
    replaceChildren() { this.children = []; },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    getBoundingClientRect() { return { width: 200, height: 30, left: 0, top: 0, right: 200, bottom: 30 }; },
    remove() {},
  });

  const rootEl = makeEl('div');
  rootEl.id = 'root';
  rootEl['__reactContainer$test'] = {
    current: {
      memoizedProps: { value: { core: { cloudCodeService: mockCloudCodeService, authService: mockAuthService } } },
    },
  };

  class FakeDate extends Date {
    constructor(...args) {
      super(...(args.length === 0 ? [fakeNowMs] : args));
    }
    static now() {
      return fakeNowMs;
    }
  }

  const sandbox = {
    console,
    Date: FakeDate,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    WeakSet,
    Map,
    Set,
    Element: class Element {},
    performance: { now: () => fakeNowMs },
    setTimeout,
    clearTimeout,
    setInterval(fn, ms) {
      const id = intervals.length + 1;
      intervals.push({ id, fn, ms });
      return id;
    },
    clearInterval() {},
    document: {
      hidden: false,
      visibilityState: 'visible',
      documentElement: makeEl('html'),
      body: makeEl('body'),
      getElementById: (id) => (id === 'root' ? rootEl : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: makeEl,
      createElementNS: (_ns, tag) => makeEl(tag),
      addEventListener() {},
      removeEventListener() {},
    },
    window: null,
  };
  sandbox.window = {
    location: { protocol: 'vscode-file:' },
    innerWidth: 1280,
    innerHeight: 800,
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
    },
    __agQuotaBarHooks: {
      onQuotaUpdated(ev) {
        hookEvents.push(ev);
      },
    },
    addEventListener() {},
    removeEventListener() {},
  };
  sandbox.window.top = sandbox.window;

  const cleanups = [];
  const ctx = {
    config: { enabled: true },
    modules: { metrics: false, quotaBar: true, tokenAnalytics: true },
    onCleanup: (fn) => cleanups.push(fn),
  };
  vm.runInNewContext(`(function(ctx, boot) {\n${src}\n})`, sandbox)(ctx, ctx);

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(userStatusCalls, 1);
  assert.equal(hookEvents.at(-1)?.account?.tierLabel, 'Pro');

  const poll60s = intervals.find((i) => i.ms === 60000);
  assert.ok(poll60s);

  // 1) Normal poll within TTL and same reset window -> caches userStatus
  fakeNowMs += 65000;
  curRem = 0.11;
  poll60s.fn();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(userStatusCalls, 1, 'should reuse cached account metadata within TTL when window unchanged');

  // 2) Account upgraded Pro -> Ultra in-place, resetSec changes -> immediately re-queries getUserStatus even within TTL!
  fakeNowMs += 65000;
  curTier = { id: 'g1-ultra-lite-tier', name: 'Google AI Ultra' };
  curResetSec = 1796470558;
  curRem = 0.99;
  poll60s.fn();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(userStatusCalls, 2, 'window reset/jump must bypass metadata cache and detect Ultra');
  assert.equal(hookEvents.at(-1)?.account?.tierLabel, 'Ultra');
  assert.equal(hookEvents.at(-1)?.rawAccountStatus?.userTier?.id, 'g1-ultra-lite-tier');
  const cached = JSON.parse(storageMap.get('ag-quota-cache-v1') || '{}');
  assert.equal(cached.account?.tierLabel, 'Ultra');

  // 3) TTL expires (5 min) without window reset -> refreshes metadata anyway
  fakeNowMs += 5 * 60 * 1000 + 5000;
  curRem = 0.98;
  poll60s.fn();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(userStatusCalls, 3, 'TTL expiry must re-query getUserStatus');

  for (const c of cleanups) c();
});

test('upstreamSkin toggle: defaults to local style, persists 5-field cookie, and scopes CSS neutralization', () => {
  const h = loadLogicHelpers();

  assert.equal(h.normalizeQuotaBarUpstreamSkinValue(undefined), false);
  assert.equal(h.normalizeQuotaBarUpstreamSkinValue(false), false);
  assert.equal(h.normalizeQuotaBarUpstreamSkinValue(true), true);
  assert.equal(h.normalizeQuotaBarUpstreamSkinValue('upstream'), true);
  assert.equal(h.normalizeQuotaBarUpstreamSkinValue('1'), true);

  // When false, keeps compact 4-field cookie format
  const encodedOff = h.encodePrefsCookieValue(
    { style: 'bar', click: 'popover', reset5h: false, upstreamSkin: false },
    1764000000,
  );
  assert.equal(encodedOff, 'bar|popover|0|1764000000');

  // When true, emits 5-field cookie and round-trips via parsePrefsCookieString
  const encodedOn = h.encodePrefsCookieValue(
    { style: 'ring', click: 'refresh', reset5h: true, upstreamSkin: true },
    1764000123,
  );
  assert.equal(encodedOn, 'ring|refresh|1|1764000123|1');
  assert.deepEqual(h.parsePrefsCookieString(`ag_local_qb_prefs=${encodedOn}`), {
    style: 'ring',
    click: 'refresh',
    reset5h: true,
    upstreamSkin: true,
    updatedAt: 1764000123,
  });

  const merged = h.mergeStoredPrefs(
    { style: 'bar', click: 'popover', reset5h: false, upstreamSkin: false, updatedAt: 1764000050 },
    { style: 'bar', click: 'popover', reset5h: false, upstreamSkin: true, updatedAt: 1764000200 },
    { style: 'bar', click: 'popover', reset5h: false, upstreamSkin: false },
  );
  assert.equal(merged.source, 'cookie');
  assert.equal(merged.prefs.upstreamSkin, true);
  assert.equal(merged.needsLocalBackfill, true);

  const css = readFileSync(CSS_PATH, 'utf8');
  assert.ok(css.includes('data-ag-qb-upstream-skin-switch="1"'));
  assert.ok(css.includes('#ag-sidebar-quota-wrap:not([data-ui-skin="upstream"]) #ag-sidebar-quota-btn'));
  assert.ok(css.includes('#ag-sidebar-quota-wrap[data-compact="1"]:not([data-ui-skin="upstream"]) #ag-sidebar-quota-btn'));
});

test('upstream v6.3.9 key isolation, storage event ignoring, one-time legacy migration, and explicit refresh persistence', () => {
  const src = readFileSync(JS_PATH, 'utf8');

  function runSession({ storageMap, cookieJar, prebootWindow = {} }) {
    const cleanups = [];
    const winListeners = new Map();
    const makeEl = (tag = 'div') => ({
      tagName: tag.toUpperCase(),
      nodeType: 1,
      style: {},
      attrs: new Map(),
      children: [],
      className: '',
      classList: { contains: () => false },
      textContent: '',
      setAttribute(k, v) {
        this.attrs.set(k, String(v));
      },
      getAttribute(k) {
        return this.attrs.has(k) ? this.attrs.get(k) : null;
      },
      hasAttribute(k) {
        return this.attrs.has(k);
      },
      removeAttribute(k) {
        this.attrs.delete(k);
      },
      appendChild(c) {
        c.parentElement = this;
        this.children.push(c);
        return c;
      },
      insertBefore(c) {
        c.parentElement = this;
        this.children.push(c);
        return c;
      },
      replaceChildren() {
        this.children = [];
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      closest() {
        return null;
      },
      getBoundingClientRect() {
        return { width: 200, height: 30, left: 0, top: 0, right: 200, bottom: 30 };
      },
      remove() {},
    });
    const doc = {
      hidden: false,
      visibilityState: 'visible',
      documentElement: makeEl('html'),
      body: makeEl('body'),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: makeEl,
      createElementNS: (_ns, tag) => makeEl(tag),
      addEventListener() {},
      removeEventListener() {},
    };
    Object.defineProperty(doc, 'cookie', {
      get() {
        return Array.from(cookieJar.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join('; ');
      },
      set(raw) {
        const first = String(raw || '').split(';')[0] || '';
        const eq = first.indexOf('=');
        if (eq > 0) {
          cookieJar.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
        }
      },
    });

    const sandbox = {
      console,
      Date,
      Math,
      JSON,
      Number,
      String,
      Boolean,
      Array,
      Object,
      WeakSet,
      Map,
      Set,
      Element: class Element {},
      performance: { now: () => Date.now() },
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      document: doc,
      window: null,
    };
    sandbox.window = {
      location: { protocol: 'https:', origin: 'https://127.0.0.1:55047' },
      innerWidth: 1280,
      innerHeight: 800,
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
      },
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        winListeners.get(type)?.delete(fn);
      },
      ...prebootWindow,
    };
    sandbox.window.top = sandbox.window;

    const ctx = {
      config: { enabled: true },
      modules: { metrics: false, quotaBar: true, tokenAnalytics: true },
      onCleanup: (fn) => cleanups.push(fn),
    };
    const compiled = vm.runInNewContext(`(function(ctx, boot) {\n${src}\n})`, sandbox);
    compiled(ctx, ctx);
    return {
      window: sandbox.window,
      dispatchStorage(ev) {
        for (const fn of winListeners.get('storage') || []) {
          fn(ev);
        }
      },
      cleanup: () => cleanups.forEach((fn) => fn()),
    };
  }

  // 1) Isolation against upstream overwrite + global pollution
  const isolatedStorage = new Map([
    [
      'ag-local-ui-quota-prefs-v1',
      JSON.stringify({ style: 'bar', click: 'popover', reset5h: true, upstreamSkin: true, updatedAt: 1764000100 }),
    ],
    ['ag-quota-bar-prefs-v1', JSON.stringify({ style: 'bar', click: 'refresh', reset5h: false, updatedAt: 1764000999 })],
  ]);
  const isolatedCookies = new Map([
    ['ag_local_qb_prefs', 'bar|popover|1|1764000100|1'],
    ['ag_qb_prefs', 'bar|refresh|0|1764000999'],
  ]);
  const s1 = runSession({
    storageMap: isolatedStorage,
    cookieJar: isolatedCookies,
    prebootWindow: {
      __ag_boot_quota_bar_fn: () => {},
      __ag_quota_bar_click: 'refresh',
      __ag_quota_bar_style: 'ring',
      __ag_quota_bar_reset_5h: false,
    },
  });
  assert.equal(s1.window.__ag_quota_bar_click, 'popover');
  assert.equal(s1.window.__ag_quota_bar_upstream_skin, true);
  assert.equal(s1.window.__ag_quota_bar_style, 'bar');
  assert.equal(s1.window.__ag_quota_bar_reset_5h, true);

  // 2) Cross-window storage event for upstream legacy key is ignored
  s1.dispatchStorage({
    key: 'ag-quota-bar-prefs-v1',
    newValue: JSON.stringify({ style: 'ring', click: 'refresh', reset5h: false }),
  });
  assert.equal(s1.window.__ag_quota_bar_click, 'popover');
  assert.equal(s1.window.__ag_quota_bar_style, 'bar');
  s1.cleanup();

  // 3) One-time migration from upstream-poisoned legacy storage
  const migrateStorage = new Map([
    ['ag-quota-bar-prefs-v1', JSON.stringify({ style: 'compact', click: 'refresh', reset5h: true, updatedAt: 1764000500 })],
  ]);
  const migrateCookies = new Map();
  const s2 = runSession({
    storageMap: migrateStorage,
    cookieJar: migrateCookies,
    prebootWindow: {
      __ag_boot_quota_bar_fn: () => {},
      __ag_quota_bar_click: 'refresh',
    },
  });
  assert.equal(s2.window.__ag_quota_bar_style, 'compact');
  assert.equal(s2.window.__ag_quota_bar_reset_5h, true);
  assert.equal(s2.window.__ag_quota_bar_click, 'popover');
  const backfilled = JSON.parse(migrateStorage.get('ag-local-ui-quota-prefs-v1') || '{}');
  assert.equal(backfilled.style, 'compact');
  assert.equal(backfilled.reset5h, true);
  assert.equal(backfilled.click, 'popover');
  assert.ok((migrateCookies.get('ag_local_qb_prefs') || '').startsWith('compact|popover|1|'));

  // 4) Explicit 'refresh' choice persists across reboot even with upstream present
  s2.window.__ag_set_quota_prefs_fn({ click: 'refresh' }, true);
  s2.cleanup();
  const s3 = runSession({
    storageMap: migrateStorage,
    cookieJar: migrateCookies,
    prebootWindow: {
      __ag_boot_quota_bar_fn: () => {},
      __ag_quota_bar_click: 'refresh',
    },
  });
  assert.equal(s3.window.__ag_quota_bar_click, 'refresh');
  s3.cleanup();
});

test('v6.3.10 takeover protocol v2 and cleanupQuotaBarDom removes all plugin settings rows', () => {
  const src = readFileSync(JS_PATH, 'utf8');
  const teardownCalls = [];
  let upstreamTornDown = false;
  const removedRows = [];

  const makeRow = (attrName) => ({
    attrName,
    remove() {
      removedRows.push(attrName);
    },
  });
  const settingsRows = [
    makeRow('data-ag-quota-style-row'),
    makeRow('data-ag-quota-click-row'),
    makeRow('data-ag-quota-reset5h-row'),
    makeRow('data-ag-quota-upstream-skin-row'),
    makeRow('data-ag-quota-fade-row'),
  ];

  const storageMap = new Map();
  const doc = {
    hidden: false,
    visibilityState: 'visible',
    cookie: '',
    documentElement: { getAttribute: () => null },
    body: { appendChild() {}, firstElementChild: null },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll(sel) {
      if (String(sel).includes('data-ag-quota-fade-row')) {
        return settingsRows.filter((r) => String(sel).includes(r.attrName));
      }
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    WeakSet,
    Map,
    Set,
    Element: class Element {},
    performance: { now: () => Date.now() },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    document: doc,
    window: null,
  };
  sandbox.window = {
    location: { protocol: 'https:', origin: 'https://127.0.0.1:55048' },
    innerWidth: 1280,
    innerHeight: 800,
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
    },
    addEventListener() {},
    removeEventListener() {},
    __ag_teardown_quota_bar_fn(opts) {
      teardownCalls.push(opts);
      if (opts && opts.takeoverProtocol === 'chuanban-quota-v2') {
        upstreamTornDown = true;
        return true;
      }
      return false;
    },
  };
  sandbox.window.top = sandbox.window;

  const cleanups = [];
  const ctx = {
    config: { enabled: true },
    modules: { metrics: false, quotaBar: true, tokenAnalytics: true },
    onCleanup: (fn) => cleanups.push(fn),
  };
  vm.runInNewContext(`(function(ctx, boot) {\n${src}\n})`, sandbox)(ctx, ctx);

  assert.equal(teardownCalls.length, 1);
  assert.equal(teardownCalls[0]?.takeoverProtocol, 'chuanban-quota-v2');
  assert.equal(upstreamTornDown, true);

  for (const fn of cleanups) fn();
  assert.deepEqual(removedRows.sort(), [
    'data-ag-quota-click-row',
    'data-ag-quota-fade-row',
    'data-ag-quota-reset5h-row',
    'data-ag-quota-style-row',
    'data-ag-quota-upstream-skin-row',
  ]);
});

test('v6.3.10 2.39+ resolveSidebarMountTarget skips horizontal flex wrappers and mounts cleanly in VM', () => {
  const h = loadLogicHelpers();

  const mkNode = (className, children = []) => {
    const tokens = new Set(String(className || '').trim().split(/\s+/).filter(Boolean));
    const el = {
      nodeType: 1,
      className: String(className || ''),
      classList: { contains: (c) => tokens.has(c) },
      parentElement: null,
      children: [],
    };
    for (const c of children) {
      c.parentElement = el;
      el.children.push(c);
    }
    return el;
  };

  // 1) Standard vertical flex-col container -> mounts directly before settingsBtn
  const btn1 = mkNode('');
  const col1 = mkNode('flex flex-col', [btn1]);
  const root1 = mkNode('', [col1]);
  assert.ok(root1);
  assert.deepEqual(h.resolveSidebarMountTarget(btn1), { parent: col1, anchor: btn1 });

  // 2) Single horizontal wrapper (2.39+ showWslLabel row) inside flex-col
  const btn2 = mkNode('');
  const wslBtn2 = mkNode('');
  const row2 = mkNode('flex items-center min-w-0', [btn2, wslBtn2]);
  const col2 = mkNode('flex flex-col', [row2]);
  mkNode('', [col2]);
  assert.deepEqual(h.resolveSidebarMountTarget(btn2), { parent: col2, anchor: row2 });

  // 3) Double nested horizontal wrapper inside flex-col
  const btn3 = mkNode('');
  const innerRow3 = mkNode('inline-flex items-center', [btn3]);
  const outerRow3 = mkNode('flex items-center gap-1', [innerRow3]);
  const col3 = mkNode('flex flex-col', [outerRow3]);
  mkNode('', [col3]);
  assert.deepEqual(h.resolveSidebarMountTarget(btn3), { parent: col3, anchor: outerRow3 });

  // 4) Top-level boundary fallback when parent has no outer container
  const btn4 = mkNode('');
  const orphanRow = mkNode('flex items-center', [btn4]);
  assert.deepEqual(h.resolveSidebarMountTarget(btn4), { parent: orphanRow, anchor: btn4 });

  // 5) VM DOM mount verification: mounts #ag-sidebar-quota-wrap inside flex-col before horizontal row
  const src = readFileSync(JS_PATH, 'utf8');
  const makeDomEl = (tag = 'div', className = '') => {
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id: '',
      className,
      classList: { contains: (c) => el.className.split(/\s+/).includes(c) },
      style: {},
      attrs,
      children: [],
      parentElement: null,
      textContent: '',
      get firstElementChild() {
        return el.children[0] || null;
      },
      get nextElementSibling() {
        if (!el.parentElement) return null;
        const idx = el.parentElement.children.indexOf(el);
        return idx >= 0 ? el.parentElement.children[idx + 1] || null : null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      appendChild(c) {
        if (c.parentElement) {
          const idx = c.parentElement.children.indexOf(c);
          if (idx >= 0) c.parentElement.children.splice(idx, 1);
        }
        c.parentElement = el;
        el.children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentElement) {
          const idx = c.parentElement.children.indexOf(c);
          if (idx >= 0) c.parentElement.children.splice(idx, 1);
        }
        c.parentElement = el;
        const refIdx = ref ? el.children.indexOf(ref) : -1;
        if (refIdx >= 0) el.children.splice(refIdx, 0, c);
        else el.children.push(c);
        return c;
      },
      replaceChildren() {
        for (const c of el.children) c.parentElement = null;
        el.children = [];
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      getBoundingClientRect: () => ({ width: 220, height: 32, left: 0, top: 0, right: 220, bottom: 32 }),
      remove() {
        if (el.parentElement) {
          const idx = el.parentElement.children.indexOf(el);
          if (idx >= 0) el.parentElement.children.splice(idx, 1);
          el.parentElement = null;
        }
      },
    };
    return el;
  };

  const docEl = makeDomEl('html');
  const bodyEl = makeDomEl('body');
  const sidebarCol = makeDomEl('div', 'flex flex-col');
  const horizontalRow = makeDomEl('div', 'flex items-center min-w-0');
  const settingsBtn = makeDomEl('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  horizontalRow.appendChild(settingsBtn);
  sidebarCol.appendChild(horizontalRow);
  bodyEl.appendChild(sidebarCol);

  const findById = (node, id) => {
    if (!node) return null;
    if (node.id === id) return node;
    for (const c of node.children || []) {
      const hit = findById(c, id);
      if (hit) return hit;
    }
    return null;
  };

  const storageMap = new Map();
  const doc = {
    hidden: false,
    visibilityState: 'visible',
    cookie: '',
    documentElement: docEl,
    body: bodyEl,
    getElementById: (id) => findById(bodyEl, id),
    querySelector: (sel) => (sel === '[data-testid="settings-button"]' ? settingsBtn : null),
    querySelectorAll: () => [],
    createElement: (tag) => makeDomEl(tag),
    createElementNS: (_ns, tag) => makeDomEl(tag),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    WeakSet,
    Map,
    Set,
    Element: class Element {},
    performance: { now: () => Date.now() },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    document: doc,
    window: null,
  };
  sandbox.window = {
    location: { protocol: 'https:', origin: 'https://127.0.0.1:55049' },
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: (el) =>
      el === horizontalRow
        ? { display: 'flex', flexDirection: 'row' }
        : el === sidebarCol
          ? { display: 'flex', flexDirection: 'column' }
          : { display: 'block', flexDirection: '' },
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
    },
    addEventListener() {},
    removeEventListener() {},
  };
  sandbox.window.top = sandbox.window;

  const cleanups = [];
  const ctx = {
    config: { enabled: true },
    modules: { metrics: false, quotaBar: true, tokenAnalytics: true },
    onCleanup: (fn) => cleanups.push(fn),
  };
  vm.runInNewContext(`(function(ctx, boot) {\n${src}\n})`, sandbox)(ctx, ctx);

  const wrap = findById(bodyEl, 'ag-sidebar-quota-wrap');
  assert.ok(wrap, 'sidebar quota wrap should be mounted');
  assert.equal(wrap.parentElement, sidebarCol, 'wrap must mount inside vertical flex-col container');
  assert.equal(wrap.nextElementSibling, horizontalRow, 'wrap must precede horizontal settings row');
  assert.equal(horizontalRow.children.includes(wrap), false, 'wrap must not mount inside horizontal row');

  for (const fn of cleanups) fn();
});

test('cardFade logic, 6-field cookie, v6.3.10 legacy migration, conditional settings row, and CSS rules', () => {
  const h = loadLogicHelpers();

  assert.equal(h.normalizeQuotaBarCardFadeValue(undefined), true);
  assert.equal(h.normalizeQuotaBarCardFadeValue(null), true);
  assert.equal(h.normalizeQuotaBarCardFadeValue(true), true);
  assert.equal(h.normalizeQuotaBarCardFadeValue('1'), true);
  assert.equal(h.normalizeQuotaBarCardFadeValue(false), false);
  assert.equal(h.normalizeQuotaBarCardFadeValue('0'), false);
  assert.equal(h.normalizeQuotaBarCardFadeValue('off'), false);

  // 6-field cookie round-trip when cardFade=false
  const encodedFadeOff = h.encodePrefsCookieValue(
    { style: 'ring', click: 'popover', reset5h: true, upstreamSkin: true, cardFade: false },
    1764000321,
  );
  assert.equal(encodedFadeOff, 'ring|popover|1|1764000321|1|0');
  assert.deepEqual(h.parsePrefsCookieString(`ag_local_qb_prefs=${encodedFadeOff}`), {
    style: 'ring',
    click: 'popover',
    reset5h: true,
    upstreamSkin: true,
    cardFade: false,
    updatedAt: 1764000321,
  });

  const mergedFade = h.mergeStoredPrefs(
    { style: 'bar', click: 'popover', reset5h: false, upstreamSkin: true, cardFade: true, updatedAt: 1764000100 },
    { style: 'bar', click: 'popover', reset5h: false, upstreamSkin: true, cardFade: false, updatedAt: 1764000200 },
    { style: 'bar', click: 'popover', reset5h: false, upstreamSkin: false, cardFade: true },
  );
  assert.equal(mergedFade.source, 'cookie');
  assert.equal(mergedFade.prefs.cardFade, false);

  // CSS check
  const css = readFileSync(CSS_PATH, 'utf8');
  checkCssBraces(css);
  assert.ok(css.includes('data-ag-qb-fade-switch="1"'), 'quota-bar.css should style cardFade switch');

  // VM session: v6.3.10 5-field legacy ag_qb_prefs migration + conditional cardFade settings row
  const src = readFileSync(JS_PATH, 'utf8');
  const makeDomEl = (tag = 'div', className = '') => {
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id: '',
      className,
      classList: { contains: (c) => el.className.split(/\s+/).includes(c) },
      style: {},
      attrs,
      children: [],
      parentElement: null,
      listeners: new Map(),
      textContent: '',
      get firstElementChild() {
        return el.children[0] || null;
      },
      get nextElementSibling() {
        if (!el.parentElement) return null;
        const idx = el.parentElement.children.indexOf(el);
        return idx >= 0 ? el.parentElement.children[idx + 1] || null : null;
      },
      get nextSibling() {
        return el.nextElementSibling;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      appendChild(c) {
        if (c.parentElement) {
          const idx = c.parentElement.children.indexOf(c);
          if (idx >= 0) c.parentElement.children.splice(idx, 1);
        }
        c.parentElement = el;
        el.children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentElement) {
          const idx = c.parentElement.children.indexOf(c);
          if (idx >= 0) c.parentElement.children.splice(idx, 1);
        }
        c.parentElement = el;
        const refIdx = ref ? el.children.indexOf(ref) : -1;
        if (refIdx >= 0) el.children.splice(refIdx, 0, c);
        else el.children.push(c);
        return c;
      },
      replaceChildren() {
        for (const c of el.children) c.parentElement = null;
        el.children = [];
      },
      addEventListener(type, fn) {
        if (!el.listeners.has(type)) el.listeners.set(type, []);
        el.listeners.get(type).push(fn);
      },
      removeEventListener() {},
      closest(sel) {
        if (sel === '.agy-card > div') {
          let cur = el;
          while (cur) {
            if (cur.parentElement && cur.parentElement.classList.contains('agy-card')) return cur;
            cur = cur.parentElement;
          }
        }
        return null;
      },
      querySelector(sel) {
        return el.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const matchSingle = (node, s) => {
          const mAttr = s.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
          if (mAttr) {
            const v = node.getAttribute(mAttr[1]);
            return mAttr[2] !== undefined ? v === mAttr[2] : v !== null;
          }
          if (s === 'button') return node.tagName === 'BUTTON';
          if (s === 'button[data-ag-native-theme-slot="light"]') {
            return node.tagName === 'BUTTON' && node.getAttribute('data-ag-native-theme-slot') === 'light';
          }
          if (s === '[data-slot="toggle-group"][data-ag-theme-toggle-group="1"]') {
            return (
              node.getAttribute('data-slot') === 'toggle-group' &&
              node.getAttribute('data-ag-theme-toggle-group') === '1'
            );
          }
          if (s === '[data-testid="settings-button"]') {
            return node.getAttribute('data-testid') === 'settings-button';
          }
          return false;
        };
        const parts = String(sel).split(',').map((x) => x.trim()).filter(Boolean);
        const walk = (node) => {
          for (const c of node.children || []) {
            if (parts.some((p) => matchSingle(c, p))) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      getBoundingClientRect: () => ({ width: 220, height: 32, left: 0, top: 0, right: 220, bottom: 32 }),
      remove() {
        if (el.parentElement) {
          const idx = el.parentElement.children.indexOf(el);
          if (idx >= 0) el.parentElement.children.splice(idx, 1);
          el.parentElement = null;
        }
      },
    };
    return el;
  };

  const docEl = makeDomEl('html');
  const bodyEl = makeDomEl('body');
  const sidebarCol = makeDomEl('div', 'flex flex-col');
  const settingsBtn = makeDomEl('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  sidebarCol.appendChild(settingsBtn);
  bodyEl.appendChild(sidebarCol);

  const qbCard = makeDomEl('div', 'agy-card');
  const qbThemeRow = makeDomEl('div', 'py-2 px-3');
  const themeGroup = makeDomEl('div');
  themeGroup.setAttribute('data-slot', 'toggle-group');
  themeGroup.setAttribute('data-ag-theme-toggle-group', '1');
  const lightBtn = makeDomEl('button');
  lightBtn.setAttribute('data-ag-native-theme-slot', 'light');
  themeGroup.appendChild(lightBtn);
  qbThemeRow.appendChild(themeGroup);
  qbCard.appendChild(qbThemeRow);
  bodyEl.appendChild(qbCard);

  const findById = (node, id) => {
    if (!node) return null;
    if (node.id === id) return node;
    for (const c of node.children || []) {
      const hit = findById(c, id);
      if (hit) return hit;
    }
    return null;
  };

  const storageMap = new Map();
  const cookieJar = new Map([['ag_qb_prefs', 'bar|refresh|0|1764000500|1']]);
  const doc = {
    hidden: false,
    visibilityState: 'visible',
    documentElement: docEl,
    body: bodyEl,
    getElementById: (id) => findById(bodyEl, id),
    querySelector: (sel) => bodyEl.querySelector(sel),
    querySelectorAll: (sel) => bodyEl.querySelectorAll(sel),
    createElement: (tag) => makeDomEl(tag),
    createElementNS: (_ns, tag) => makeDomEl(tag),
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(doc, 'cookie', {
    get() {
      return Array.from(cookieJar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    },
    set(raw) {
      const first = String(raw || '').split(';')[0] || '';
      const eq = first.indexOf('=');
      if (eq > 0) cookieJar.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
    },
  });

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    WeakSet,
    Map,
    Set,
    Element: class Element {},
    performance: { now: () => Date.now() },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    document: doc,
    window: null,
  };
  sandbox.window = {
    location: { protocol: 'https:', origin: 'https://127.0.0.1:55050' },
    innerWidth: 1280,
    innerHeight: 800,
    __ag_boot_quota_bar_fn: () => {},
    __ag_quota_bar_click: 'refresh',
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
    },
    addEventListener() {},
    removeEventListener() {},
  };
  sandbox.window.top = sandbox.window;

  const cleanups = [];
  const ctx = {
    config: { enabled: true },
    modules: { metrics: false, quotaBar: true, tokenAnalytics: true },
    onCleanup: (fn) => cleanups.push(fn),
  };
  vm.runInNewContext(`(function(ctx, boot) {\n${src}\n})`, sandbox)(ctx, ctx);

  // 1) Migration from upstream v6.3.10 5-field ag_qb_prefs must NOT misinterpret field[4] as upstreamSkin
  assert.equal(sandbox.window.__ag_quota_bar_upstream_skin, false);
  assert.equal(sandbox.window.__ag_quota_bar_card_fade, true);
  assert.equal(sandbox.window.__ag_quota_bar_click, 'popover');

  const wrap = findById(bodyEl, 'ag-sidebar-quota-wrap');
  const btn = findById(bodyEl, 'ag-sidebar-quota-btn');
  assert.equal(wrap.getAttribute('data-ui-skin'), 'local');
  assert.equal(wrap.getAttribute('data-card-fade'), '0');
  assert.equal(btn.getAttribute('data-card-fade'), '0');
  assert.equal(qbCard.querySelector('[data-ag-quota-fade-row="1"]'), null, 'cardFade row hidden when upstreamSkin=false');

  // 2) Enable upstreamSkin -> cardFade row appears immediately & data-card-fade becomes "1"
  sandbox.window.__ag_set_quota_prefs_fn({ upstreamSkin: true }, true);
  assert.equal(wrap.getAttribute('data-ui-skin'), 'upstream');
  assert.equal(wrap.getAttribute('data-card-fade'), '1');
  assert.equal(btn.getAttribute('data-card-fade'), '1');
  const fadeRow = qbCard.querySelector('[data-ag-quota-fade-row="1"]');
  assert.ok(fadeRow, 'cardFade row must appear when upstreamSkin=true');
  const fadeSwitch = fadeRow.querySelector('[data-ag-qb-fade-switch="1"]');
  assert.equal(fadeSwitch.getAttribute('aria-checked'), 'true');

  // 3) Toggle cardFade off -> data-card-fade becomes "0" and persists 6-field cookie
  sandbox.window.__ag_set_quota_prefs_fn({ cardFade: false }, true);
  assert.equal(wrap.getAttribute('data-card-fade'), '0');
  assert.equal(btn.getAttribute('data-card-fade'), '0');
  assert.equal(fadeSwitch.getAttribute('aria-checked'), 'false');
  assert.ok((cookieJar.get('ag_local_qb_prefs') || '').endsWith('|1|0'));

  // 4) Turn upstreamSkin back off -> cardFade row is removed
  sandbox.window.__ag_set_quota_prefs_fn({ upstreamSkin: false }, true);
  assert.equal(qbCard.querySelector('[data-ag-quota-fade-row="1"]'), null, 'cardFade row must hide when upstreamSkin=false');
  assert.equal(wrap.getAttribute('data-card-fade'), '0');

  for (const fn of cleanups) fn();
});

test('official Chinese 2.43+ compatibility: native chrome.i18n/html lang, Usage nav priority, and sidecar token stats hook', async () => {
  const src = readFileSync(JS_PATH, 'utf8');
  const makeEl = (tag = 'div') => {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id: '',
      className: '',
      classList: { contains: () => false },
      textContent: '',
      style: {},
      title: '',
      children: [],
      parentElement: null,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { c.parentElement = el; el.children.push(c); return c; },
      insertBefore(c, ref) {
        c.parentElement = el;
        const idx = ref ? el.children.indexOf(ref) : -1;
        if (idx >= 0) el.children.splice(idx, 0, c);
        else el.children.push(c);
        return c;
      },
      replaceChildren() { el.children = []; },
      addEventListener(t, fn) {
        if (!listeners.has(t)) listeners.set(t, []);
        listeners.get(t).push(fn);
      },
      removeEventListener() {},
      dispatch(t) {
        const ev = { type: t, target: el, preventDefault() {}, stopPropagation() {} };
        for (const fn of listeners.get(t) || []) fn(ev);
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const parts = String(sel).split(',').map((s) => s.trim()).filter(Boolean);
        const matchOne = (node, p) => {
          const m = p.match(/^\[([^=\]]+)="([^"]*)"\]$/);
          if (m) return node.getAttribute(m[1]) === m[2];
          if (p === '[data-testid^="settings-nav-item-"]') {
            return String(node.getAttribute('data-testid') || '').startsWith('settings-nav-item-');
          }
          if (p === 'button') return node.tagName === 'BUTTON';
          return false;
        };
        const walk = (node) => {
          for (const c of node.children || []) {
            if (parts.some((p) => matchOne(c, p))) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      closest() { return null; },
      getBoundingClientRect: () => ({ width: 240, height: 300, left: 0, top: 0, right: 240, bottom: 300 }),
      remove() {
        if (el.parentElement) {
          const idx = el.parentElement.children.indexOf(el);
          if (idx >= 0) el.parentElement.children.splice(idx, 1);
          el.parentElement = null;
        }
      },
      get firstElementChild() { return el.children[0] || null; },
      get nextElementSibling() {
        if (!el.parentElement) return null;
        const idx = el.parentElement.children.indexOf(el);
        return idx >= 0 ? el.parentElement.children[idx + 1] || null : null;
      },
    };
    return el;
  };

  const docEl = makeEl('html');
  docEl.setAttribute('lang', 'zh-CN');
  docEl.setAttribute('data-ag-lang', 'en');
  const bodyEl = makeEl('body');

  const sidebar = makeEl('div');
  const settingsBtn = makeEl('button');
  settingsBtn.setAttribute('data-testid', 'settings-button');
  sidebar.appendChild(settingsBtn);
  bodyEl.appendChild(sidebar);

  const modal = makeEl('div');
  modal.className = 'settings-modal-container';
  let clickedNav = '';
  const modelsNav = makeEl('div');
  modelsNav.setAttribute('data-testid', 'settings-nav-item-Models');
  modelsNav.textContent = '模型';
  modelsNav.click = () => { clickedNav = 'Models'; };
  const usageNav = makeEl('div');
  usageNav.setAttribute('data-testid', 'settings-nav-item-Usage');
  usageNav.textContent = '用量';
  usageNav.click = () => { clickedNav = 'Usage'; };
  modal.appendChild(modelsNav);
  modal.appendChild(usageNav);
  bodyEl.appendChild(modal);

  const findById = (node, id) => {
    if (!node) return null;
    if (node.id === id) return node;
    for (const c of node.children || []) {
      const hit = findById(c, id);
      if (hit) return hit;
    }
    return null;
  };

  let sidecarCalls = 0;
  const doc = {
    hidden: false,
    visibilityState: 'visible',
    documentElement: docEl,
    body: bodyEl,
    getElementById: (id) => findById(bodyEl, id),
    querySelector: (sel) => (sel === '.settings-modal-container' ? modal : bodyEl.querySelector(sel)),
    querySelectorAll: (sel) => (sel === '.settings-modal-container' ? [modal] : bodyEl.querySelectorAll(sel)),
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    WeakSet,
    Map,
    Set,
    Element: class Element {},
    performance: { now: () => Date.now() },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    document: doc,
    window: null,
  };
  sandbox.window = {
    location: { protocol: 'https:', origin: 'https://127.0.0.1:55050' },
    innerWidth: 1280,
    innerHeight: 800,
    chrome: { i18n: { getUILanguage: () => 'zh-CN' } },
    __APP_CONFIG__: { appVersion: '2.43.1' },
    __ag_open_token_analytics_sidecar: () => { sidecarCalls += 1; },
    localStorage: { getItem: () => null, setItem() {} },
    addEventListener() {},
    removeEventListener() {},
  };
  sandbox.window.top = sandbox.window;

  const cleanups = [];
  const ctx = {
    config: { enabled: true, installedLocale: 'none' },
    modules: { i18n: false, quotaBar: true, tokenAnalytics: true },
    onCleanup: (fn) => cleanups.push(fn),
  };
  vm.runInNewContext(`(function(ctx, boot) {\n${src}\n})`, sandbox)(ctx, ctx);

  // Native zh-CN overrides ctx.modules.i18n === false & data-ag-lang="en"
  const sbBtn = findById(bodyEl, 'ag-sidebar-quota-btn');
  assert.ok(sbBtn, 'sidebar quota button mounted');
  assert.match(sbBtn.getAttribute('aria-label') || '', /全局配额/);

  // Open tooltip via click -> shows Usage label & sidecar token stats button
  sbBtn.dispatch('click');
  const tt = findById(bodyEl, 'ag-quota-tooltip');
  assert.ok(tt, 'tooltip should open');
  const buttons = tt.querySelectorAll('button');
  const usageBtn = buttons.find((b) => b.textContent === '用量与配额');
  const tokenBtn = buttons.find((b) => b.getAttribute('data-ag-qb-token-btn') === '1');
  assert.ok(usageBtn, 'split Usage host button label should be 用量与配额');
  assert.ok(tokenBtn, 'Token Stats button should appear via __ag_open_token_analytics_sidecar');

  tokenBtn.dispatch('click');
  assert.equal(sidecarCalls, 1, 'clicking Token Stats should invoke __ag_open_token_analytics_sidecar');

  // Re-open tooltip and click 用量与配额 -> should prefer settings-nav-item-Usage over Models
  sbBtn.dispatch('click');
  const tt2 = findById(bodyEl, 'ag-quota-tooltip');
  const usageBtn2 = tt2.querySelectorAll('button').find((b) => b.textContent === '用量与配额');
  usageBtn2.dispatch('click');
  assert.equal(clickedNav, 'Usage');

  for (const fn of cleanups) fn();
});
