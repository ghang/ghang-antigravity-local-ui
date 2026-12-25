import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  buildWebExtension,
  checkCssBraceBalance,
  checkExtensionDistFreshness,
  extractMetricsCss,
  mergeI18nDicts,
  transformQuotaBarForWeb,
  transformRemoteMetricsForWeb
} from './build.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_UI_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(LOCAL_UI_DIR, '..', '..', '..');

function loadCoreLogic() {
  const src = fs.readFileSync(path.join(__dirname, 'src', 'core-logic.js'), 'utf8');
  const context = { globalThis: {} };
  vm.createContext(context);
  vm.runInContext(src, context, { filename: 'core-logic.js' });
  return context.globalThis.__AG_WEB_CORE__;
}

function loadVendorBundle() {
  const bundlePath = path.join(
    REPO_ROOT,
    'vendor',
    'chuanban-antigravity-theme-patch',
    'src',
    'generated',
    'chuanban-themes-bundle.json'
  );
  return JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
}

function loadMergedDict(core) {
  const baseI18n = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'vendor', 'chuanban-antigravity-theme-patch', 'core', 'i18n.json'), 'utf8')
  );
  const overrideI18n = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'plugins', 'local', 'user-overlay', 'i18n.override.json'), 'utf8')
  );
  return core.buildDictIndex(mergeI18nDicts(baseI18n, overrideI18n));
}

test('theme variable bridge resolves presets and emits !important CSS', () => {
  const core = loadCoreLogic();
  const bundle = loadVendorBundle();

  assert.equal(core.resolveThemeEntry(bundle, 'native', 'light'), null);
  assert.equal(core.resolveThemeEntry(bundle, 'native', 'dark'), null);

  for (const [presetKey, mode, expectedId] of [
    ['absolutely', 'light', 'chuanban-absolutely-light'],
    ['morandi', 'light', 'chuanban-morandi-light'],
    ['meadow', 'light', 'chuanban-meadow-light'],
    ['claude-warm', 'dark', 'chuanban-claude-warm-dark'],
    ['onyx', 'dark', 'chuanban-onyx-slate-dark'],
    ['forest-night', 'dark', 'chuanban-forest-night-dark']
  ]) {
    const theme = core.resolveThemeEntry(bundle, presetKey, mode);
    assert.ok(theme, `preset ${presetKey} should resolve`);
    assert.equal(theme.id, expectedId);

    const { rootVars, syntaxVars, attrs } = core.computeThemeVariables(theme, 1);
    assert.equal(attrs['data-ag-v7-theme'], expectedId);
    assert.ok(rootVars['--background'], 'rootVars must define --background');
    assert.ok(rootVars['--primary'], 'rootVars must define --primary');
    assert.ok(syntaxVars['--syntax-keyword'], 'syntaxVars must define --syntax-keyword');

    const css = core.buildBridgeCss(rootVars, syntaxVars);
    assert.match(css, /--background:\s*#[0-9A-Fa-f]{6}\s*!important;/);
    assert.match(css, /--syntax-keyword:[^;]+!important;/);
    checkCssBraceBalance(css, `bridge-${presetKey}`);
  }

  // Strong contrast uses strong seeds
  const absolutely = core.resolveThemeEntry(bundle, 'absolutely', 'light');
  const strongVars = core.computeThemeVariables(absolutely, 2);
  assert.equal(strongVars.rootVars['--sidebar'], absolutely.seeds.sidebarStrong);
});

test('i18n engine handles exact dictionary, punctuation, dynamic patterns, and safety guards', () => {
  const core = loadCoreLogic();
  const dictIndex = loadMergedDict(core);

  // Exact dictionary
  assert.equal(core.translateText('Settings', dictIndex), '系统设置');
  assert.equal(core.translateText('  New Conversation  ', dictIndex), '  新建对话  ');

  // Trailing punctuation
  assert.equal(core.translateText('Settings:', dictIndex), '系统设置：');

  // Dynamic patterns
  assert.equal(core.translateText('5m ago', dictIndex), '5 分钟前');
  assert.equal(core.translateText('2 hrs ago', dictIndex), '2 小时前');
  assert.equal(core.translateText('Context window 45% full', dictIndex), '上下文窗口已用 45%');
  assert.equal(core.translateText('45% of the context window used', dictIndex), '上下文窗口已使用 45%');
  assert.equal(core.translateText('Explored 3 files', dictIndex), '已探索 3 个文件');
  assert.equal(core.translateText('Ran 1 command', dictIndex), '已运行 1 条命令');
  assert.equal(core.translateText('Reading foo.ts', dictIndex), '正在读取 foo.ts');
  assert.equal(core.translateText('Gemini 2.5 Pro (High)', dictIndex), 'Gemini 2.5 Pro (高)');

  // Attribute patterns & Cancel guard
  assert.equal(
    core.translateAttr('Select model, current: Gemini 2.5 Pro (High)', dictIndex, { attrName: 'aria-label' }),
    '模型，当前：Gemini 2.5 Pro (高)'
  );
  assert.equal(core.translateAttr('Cancel', dictIndex, { attrName: 'aria-label' }), null);

  // Menu-scoped short words ('file' / 'zoom')
  assert.equal(core.translateText('File', dictIndex, { allowMenuShortWord: false }), null);
  assert.equal(core.translateText('File', dictIndex, { allowMenuShortWord: true }), '文件');

  // CJK passthrough
  assert.equal(core.translateText('已经是中文', dictIndex), null);

  // Host allowlist & icon-font exclusions
  assert.equal(core.isAllowedWebHost('antigravity.google.com'), true);
  assert.equal(core.isAllowedWebHost('antigravity.static.usercontent.goog'), true);
  assert.equal(core.isAllowedWebHost('sub.antigravity.static.usercontent.goog'), true);
  assert.equal(core.isAllowedWebHost('accounts.google.com'), false);
  assert.equal(core.DEFAULT_SETTINGS.metricsPill, true);
  assert.match(core.CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR, /csv-scroll-viewport/);
  assert.match(core.CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR, /ag-live-metrics-pill/);
  assert.match(core.CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR, /ag-live-metrics-tooltip/);
  assert.match(core.CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR, /google-symbols/);
  assert.match(core.CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR, /material-icons/);

  // Official native locale helpers
  assert.equal(core.isHostNativeNonEnLocale('zh-CN', ''), true);
  assert.equal(core.isHostNativeNonEnLocale('ja', ''), true);
  assert.equal(core.isHostNativeNonEnLocale('en', ''), false);
  assert.equal(core.isHostNativeNonEnLocale('en-US', ''), false);
  assert.equal(core.isHostNativeNonEnLocale('', ''), false);
  assert.equal(core.isHostNativeChineseLocale('zh-CN', ''), true);
  assert.equal(core.isHostNativeChineseLocale('zh', ''), true);
  assert.equal(core.isHostNativeChineseLocale('ja', ''), false);
  assert.equal(core.isHostNativeChineseLocale('en', 'zh-CN'), true);

  const contentSrc = fs.readFileSync(path.join(__dirname, 'src', 'content.js'), 'utf8');
  const popupSrc = fs.readFileSync(path.join(__dirname, 'src', 'popup.js'), 'utf8');
  assert.match(contentSrc, /shouldRunDomI18n/);
  assert.match(contentSrc, /nativeI18nSuspended/);
  assert.match(popupSrc, /官方中文（扫描已休眠）/);
});

test('buildWebExtension generates valid MV3 dist bundle and icons', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-web-ext-test-'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    const result = buildWebExtension({ outDir });

    assert.ok(result.themeCount >= 8);
    assert.ok(result.dictCount >= 2400);
    assert.equal(result.verifySummary.manifestVersion, 3);

    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
    assert.deepEqual(manifest.permissions, ['storage']);
    assert.equal(manifest.content_scripts.length, 3);
    assert.equal(manifest.content_scripts[0].all_frames, true);
    assert.equal(manifest.content_scripts[0].match_origin_as_fallback, true);
    assert.deepEqual(manifest.content_scripts[0].matches, [
      'https://antigravity.google.com/*',
      'https://antigravity.static.usercontent.goog/*'
    ]);
    assert.equal(manifest.content_scripts[1].world, 'MAIN');
    assert.equal(manifest.content_scripts[1].all_frames, true);
    assert.deepEqual(manifest.content_scripts[1].js, ['quota-bar-main.js']);
    assert.deepEqual(manifest.content_scripts[1].matches, [
      'https://antigravity.google.com/*',
      'https://antigravity.static.usercontent.goog/*'
    ]);
    assert.equal(manifest.content_scripts[2].world, 'MAIN');
    assert.equal(manifest.content_scripts[2].all_frames, true);
    assert.deepEqual(manifest.content_scripts[2].js, ['metrics-main.js']);
    assert.deepEqual(manifest.content_scripts[2].matches, [
      'https://antigravity.google.com/*',
      'https://antigravity.static.usercontent.goog/*'
    ]);

    const assetsSrc = fs.readFileSync(path.join(outDir, 'assets.js'), 'utf8');
    assert.match(assetsSrc, /__AG_WEB_ASSETS__/);
    assert.match(assetsSrc, /ag-sidebar-quota-wrap/);
    assert.match(assetsSrc, /ag-live-metrics-pill/);
    assert.match(assetsSrc, /ag-tt-ctx-stack/);

    const rawQuotaJs = fs.readFileSync(path.join(LOCAL_UI_DIR, 'quota-bar.js'), 'utf8');
    const transformedQuota = transformQuotaBarForWeb(rawQuotaJs);
    assert.match(transformedQuota, /^function __agBootWebQuotaBar\(ctx\)/);
    assert.match(transformedQuota, /ctx\?\.allowSubframe/);

    const rawMetricsJs = fs.readFileSync(path.join(LOCAL_UI_DIR, 'remote-metrics.js'), 'utf8');
    const transformedMetrics = transformRemoteMetricsForWeb(rawMetricsJs);
    assert.match(transformedMetrics, /^function __agBootWebRemoteMetrics\(ctx\)/);
    assert.match(transformedMetrics, /ctx\?\.allowSubframe/);

    const rawMetricsCss = fs.readFileSync(
      path.join(REPO_ROOT, 'vendor', 'chuanban-antigravity-theme-patch', 'src', 'styles', '04-metrics-and-ctxmenu.css'),
      'utf8'
    );
    const extractedMetricsCss = extractMetricsCss(rawMetricsCss);
    checkCssBraceBalance(extractedMetricsCss, 'extractedMetricsCss');
    assert.match(extractedMetricsCss, /\.ag-live-metrics-pill/);

    const metricsMainSrc = fs.readFileSync(path.join(outDir, 'metrics-main.js'), 'utf8');
    assert.equal(/\.innerHTML\s*=/.test(metricsMainSrc), false, 'metrics-main.js must not assign innerHTML (TrustedHTML)');

    const bridgeJs = fs.readFileSync(path.join(__dirname, 'src', 'quota-bridge-main.js'), 'utf8');
    assert.match(bridgeJs, /allowSubframe:\s*true/);

    for (const file of [
      'popup.html',
      'popup.css',
      'popup.js',
      'content.js',
      'core-logic.js',
      'quota-bar-main.js',
      'metrics-main.js',
      'build-meta.json'
    ]) {
      assert.ok(fs.existsSync(path.join(outDir, file)), `missing ${file}`);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('vendor themesBundle preset parity', () => {
  const core = loadCoreLogic();
  const bundle = loadVendorBundle();

  const resolvedLightIds = new Set();
  for (const preset of core.LIGHT_PRESETS) {
    if (preset.id === 'native') continue;
    const entry = core.resolveThemeEntry(bundle, preset.id, 'light');
    assert.ok(entry, `light preset ${preset.id} must resolve`);
    assert.equal(entry.mode, 'light', `light preset ${preset.id} should resolve to light mode`);
    resolvedLightIds.add(entry.id);
  }

  const resolvedDarkIds = new Set();
  for (const preset of core.DARK_PRESETS) {
    if (preset.id === 'native') continue;
    const entry = core.resolveThemeEntry(bundle, preset.id, 'dark');
    assert.ok(entry, `dark preset ${preset.id} must resolve`);
    assert.equal(entry.mode, 'dark', `dark preset ${preset.id} should resolve to dark mode`);
    resolvedDarkIds.add(entry.id);
  }

  for (const theme of bundle.themes) {
    if (theme.mode === 'light') {
      assert.ok(resolvedLightIds.has(theme.id), `vendor light theme ${theme.id} missing from LIGHT_PRESETS`);
    } else if (theme.mode === 'dark') {
      assert.ok(resolvedDarkIds.has(theme.id), `vendor dark theme ${theme.id} missing from DARK_PRESETS`);
    }
  }
});

test('checkExtensionDistFreshness detects fresh, stale, and missing dist', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-web-ext-fresh-'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    const missing = checkExtensionDistFreshness({ outDir });
    assert.equal(missing.exists, false);
    assert.equal(missing.fresh, false);

    buildWebExtension({ outDir });
    const fresh = checkExtensionDistFreshness({ outDir });
    assert.equal(fresh.exists, true);
    assert.equal(fresh.fresh, true);
    assert.equal(fresh.reason, 'fresh');

    const metaPath = path.join(outDir, 'build-meta.json');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.sourceDigest = '0'.repeat(64);
    fs.writeFileSync(metaPath, JSON.stringify(meta), 'utf8');

    const stale = checkExtensionDistFreshness({ outDir });
    assert.equal(stale.exists, true);
    assert.equal(stale.fresh, false);
    assert.equal(stale.reason, 'stale-digest');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('standalone build works with overlayDir: null using default presets and local-ui codex-fonts.css', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-web-ext-standalone-'));
  try {
    const outDir = path.join(tmpRoot, 'dist');
    const chuanbanDir = path.join(REPO_ROOT, 'vendor', 'chuanban-antigravity-theme-patch');
    const result = buildWebExtension({ chuanbanDir, overlayDir: null, outDir });

    assert.deepEqual(result.defaults, { lightPreset: 'absolutely', darkPreset: 'claude-warm' });
    assert.equal(result.verifySummary.manifestVersion, 3);
    const freshness = checkExtensionDistFreshness({ chuanbanDir, overlayDir: null, outDir });
    assert.equal(freshness.fresh, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
