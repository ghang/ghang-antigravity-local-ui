import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ALL_MODULES,
  DEFAULT_MODULES,
  MODULE_SPECS,
  PLUGIN_MARKER_END,
  PLUGIN_MARKER_START,
  getPluginStatus,
  installPlugin,
  normalizeModules,
  parseArgs,
  uninstallPlugin,
} from './install.mjs';

test('default install installs only remote-metrics, avoids creating custom.css, and is idempotent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-local-ui-default-'));
  try {
    const jsPath = join(dir, 'custom.js');
    const cssPath = join(dir, 'custom.css');
    const userJs = '// keep user js\n';
    writeFileSync(jsPath, userJs, 'utf8');

    const res1 = installPlugin({ targetDir: dir });
    assert.equal(res1.ok, true);
    assert.deepEqual(res1.modules, DEFAULT_MODULES);
    assert.deepEqual(res1.modules, ['remote-metrics']);
    assert.equal(res1.jsChanged, true);
    assert.equal(res1.cssChanged, false);
    assert.equal(res1.legacyMigrated, false);
    assert.equal(existsSync(cssPath), false, 'should not create empty custom.css when no CSS module is selected');

    const jsContent = readFileSync(jsPath, 'utf8');
    assert.ok(jsContent.includes('// keep user js'));
    assert.ok(jsContent.includes(MODULE_SPECS['remote-metrics'].markerStart));
    assert.equal(jsContent.includes(MODULE_SPECS['quota-bar-pro'].markerStart), false);

    const res2 = installPlugin({ targetDir: dir });
    assert.equal(res2.jsChanged, false);
    assert.equal(res2.cssChanged, false);

    const st = getPluginStatus({ targetDir: dir });
    assert.deepEqual(st.installedModules, ['remote-metrics']);
    assert.equal(st.jsInstalled, true);
    assert.equal(st.cssInstalled, false);
    assert.equal(st.modules['remote-metrics'].installed, true);
    assert.equal(st.modules['quota-bar-pro'].installed, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('opt-in quota-bar-pro and alias quota-bar install independent JS/CSS blocks idempotently', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-local-ui-pro-'));
  try {
    const jsPath = join(dir, 'custom.js');
    const cssPath = join(dir, 'custom.css');

    const res1 = installPlugin({ targetDir: dir, modules: 'quota-bar' });
    assert.deepEqual(res1.modules, ['quota-bar-pro']);
    assert.equal(res1.jsChanged, true);
    assert.equal(res1.cssChanged, true);

    const jsText = readFileSync(jsPath, 'utf8');
    const cssText = readFileSync(cssPath, 'utf8');
    assert.ok(jsText.includes(MODULE_SPECS['quota-bar-pro'].markerStart));
    assert.equal(jsText.includes(MODULE_SPECS['remote-metrics'].markerStart), false);
    assert.ok(cssText.includes(MODULE_SPECS['quota-bar-pro'].markerStart));

    const res2 = installPlugin({ targetDir: dir, modules: ['quota-bar-pro'] });
    assert.equal(res2.jsChanged, false);
    assert.equal(res2.cssChanged, false);

    const st = getPluginStatus({ targetDir: dir });
    assert.deepEqual(st.installedModules, ['quota-bar-pro']);
    assert.equal(st.modules['quota-bar-pro'].installed, true);
    assert.equal(st.modules['remote-metrics'].installed, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy monolithic block migrates cleanly on default install while preserving user code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-local-ui-legacy-'));
  try {
    const jsPath = join(dir, 'custom.js');
    const cssPath = join(dir, 'custom.css');
    const userJs = '// user header\nwindow.__customFlag = 1;\n';
    const userCss = '/* user header */\n:root { --accent-custom: #123456; }\n';

    writeFileSync(
      jsPath,
      `${userJs}\n${PLUGIN_MARKER_START}\nconsole.log("old bundle");\n${PLUGIN_MARKER_END}\n`,
      'utf8',
    );
    writeFileSync(
      cssPath,
      `${userCss}\n${PLUGIN_MARKER_START}\n.old-rule { color: red; }\n${PLUGIN_MARKER_END}\n`,
      'utf8',
    );

    const beforeStatus = getPluginStatus({ targetDir: dir });
    assert.equal(beforeStatus.legacyBlockInstalled.js, true);
    assert.equal(beforeStatus.legacyBlockInstalled.css, true);

    const res = installPlugin({ targetDir: dir });
    assert.equal(res.legacyMigrated, true);
    assert.deepEqual(res.modules, ['remote-metrics']);

    const afterJs = readFileSync(jsPath, 'utf8');
    const afterCss = readFileSync(cssPath, 'utf8');
    assert.ok(afterJs.includes('window.__customFlag = 1;'));
    assert.equal(afterJs.includes(PLUGIN_MARKER_START), false);
    assert.ok(afterJs.includes(MODULE_SPECS['remote-metrics'].markerStart));
    assert.equal(afterCss, userCss);

    const afterStatus = getPluginStatus({ targetDir: dir });
    assert.equal(afterStatus.legacyBlockInstalled.js, false);
    assert.equal(afterStatus.legacyBlockInstalled.css, false);
    assert.deepEqual(afterStatus.installedModules, ['remote-metrics']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('switching from all modules back to default removes quota-bar-pro cleanly and keeps remote-metrics', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-local-ui-switch-'));
  try {
    const jsPath = join(dir, 'custom.js');
    const cssPath = join(dir, 'custom.css');
    const userCss = '/* user css */\nbody { --keep-me: 1; }\n';
    writeFileSync(cssPath, userCss, 'utf8');

    installPlugin({ targetDir: dir, modules: ALL_MODULES });
    assert.ok(readFileSync(jsPath, 'utf8').includes(MODULE_SPECS['quota-bar-pro'].markerStart));
    assert.ok(readFileSync(cssPath, 'utf8').includes(MODULE_SPECS['quota-bar-pro'].markerStart));

    const res = installPlugin({ targetDir: dir });
    assert.equal(res.jsChanged, true);
    assert.equal(res.cssChanged, true);
    assert.deepEqual(res.modules, ['remote-metrics']);

    const jsAfter = readFileSync(jsPath, 'utf8');
    const cssAfter = readFileSync(cssPath, 'utf8');
    assert.ok(jsAfter.includes(MODULE_SPECS['remote-metrics'].markerStart));
    assert.equal(jsAfter.includes(MODULE_SPECS['quota-bar-pro'].markerStart), false);
    assert.equal(cssAfter, userCss);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('partial uninstall removes only requested module; full uninstall removes everything including legacy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-local-ui-uninstall-'));
  try {
    const jsPath = join(dir, 'custom.js');
    const cssPath = join(dir, 'custom.css');
    const userJs = '// user code\n';
    const userCss = '/* user css */\n';
    writeFileSync(jsPath, userJs, 'utf8');
    writeFileSync(cssPath, userCss, 'utf8');

    installPlugin({ targetDir: dir, modules: ['remote-metrics', 'quota-bar-pro'] });

    const partial = uninstallPlugin({ targetDir: dir, modules: ['quota-bar-pro'] });
    assert.equal(partial.jsRemoved, true);
    assert.equal(partial.cssRemoved, true);
    assert.deepEqual(partial.modules, ['quota-bar-pro']);

    const stMid = getPluginStatus({ targetDir: dir });
    assert.deepEqual(stMid.installedModules, ['remote-metrics']);
    assert.equal(readFileSync(cssPath, 'utf8'), userCss);

    const full = uninstallPlugin({ targetDir: dir });
    assert.equal(full.jsRemoved, true);
    assert.equal(full.cssRemoved, false);
    assert.equal(readFileSync(jsPath, 'utf8'), userJs);
    assert.equal(readFileSync(cssPath, 'utf8'), userCss);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CSS-only codex-fonts installs without creating custom.js and uninstalls cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-local-ui-fonts-'));
  try {
    const jsPath = join(dir, 'custom.js');
    const cssPath = join(dir, 'custom.css');

    const res1 = installPlugin({ targetDir: dir, modules: ['codex-fonts'] });
    assert.deepEqual(res1.modules, ['codex-fonts']);
    assert.equal(res1.jsChanged, false);
    assert.equal(res1.cssChanged, true);
    assert.equal(existsSync(jsPath), false, 'should not create empty custom.js for CSS-only module');
    assert.ok(readFileSync(cssPath, 'utf8').includes(MODULE_SPECS['codex-fonts'].markerStart));

    const st = getPluginStatus({ targetDir: dir });
    assert.deepEqual(st.installedModules, ['codex-fonts']);
    assert.equal(st.modules['codex-fonts'].jsInstalled, false);
    assert.equal(st.modules['codex-fonts'].cssInstalled, true);
    assert.equal(st.modules['codex-fonts'].installed, true);

    const res2 = installPlugin({ targetDir: dir, modules: ['fonts'] });
    assert.equal(res2.cssChanged, false);

    const un = uninstallPlugin({ targetDir: dir, modules: ['codex-fonts'] });
    assert.equal(un.jsRemoved, false);
    assert.equal(un.cssRemoved, true);
    assert.equal(readFileSync(cssPath, 'utf8'), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('quota-estimates installs both JS and CSS blocks idempotently and uninstalls cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-local-ui-est-'));
  try {
    const jsPath = join(dir, 'custom.js');
    const cssPath = join(dir, 'custom.css');

    const res1 = installPlugin({ targetDir: dir, modules: ['estimates'] });
    assert.deepEqual(res1.modules, ['quota-estimates']);
    assert.equal(res1.jsChanged, true);
    assert.equal(res1.cssChanged, true);
    assert.ok(readFileSync(jsPath, 'utf8').includes(MODULE_SPECS['quota-estimates'].markerStart));
    assert.ok(readFileSync(cssPath, 'utf8').includes(MODULE_SPECS['quota-estimates'].markerStart));

    const st = getPluginStatus({ targetDir: dir });
    assert.deepEqual(st.installedModules, ['quota-estimates']);
    assert.equal(st.modules['quota-estimates'].installed, true);

    const res2 = installPlugin({ targetDir: dir, modules: ['quota-estimates'] });
    assert.equal(res2.jsChanged, false);
    assert.equal(res2.cssChanged, false);

    const un = uninstallPlugin({ targetDir: dir, modules: ['quota-estimates'] });
    assert.equal(un.jsRemoved, true);
    assert.equal(un.cssRemoved, true);
    assert.equal(readFileSync(jsPath, 'utf8'), '');
    assert.equal(readFileSync(cssPath, 'utf8'), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('normalizeModules validates module names and handles aliases/all/errors', () => {
  assert.deepEqual(normalizeModules(undefined), ['remote-metrics']);
  assert.deepEqual(normalizeModules('all'), [
    'remote-metrics',
    'quota-bar-pro',
    'codex-fonts',
    'quota-estimates',
    'zh-polish',
  ]);
  assert.deepEqual(normalizeModules('quota-bar,remote-metrics'), ['remote-metrics', 'quota-bar-pro']);
  assert.deepEqual(normalizeModules('fonts,estimates'), ['codex-fonts', 'quota-estimates']);
  assert.deepEqual(normalizeModules('zh'), ['zh-polish']);
  assert.deepEqual(normalizeModules('orchestrator'), ['zh-polish']);
  assert.throws(() => normalizeModules('unknown-mod'), /Unknown module/);
  assert.throws(() => normalizeModules(''), /No modules specified/);
  assert.throws(() => normalizeModules([]), /No modules specified/);
});

test('parseArgs parses modular CLI commands and flags', () => {
  const a1 = parseArgs(['install', '--with-quota-pro', '--target-dir', '/tmp/u', '--json']);
  assert.equal(a1.cmd, 'install');
  assert.equal(a1.flags.withQuotaPro, true);
  assert.equal(a1.flags.targetDir, '/tmp/u');
  assert.equal(a1.flags.json, true);

  const a2 = parseArgs(['install', '--all', '--target-dir=/tmp/u2']);
  assert.equal(a2.cmd, 'install');
  assert.equal(a2.flags.all, true);
  assert.equal(a2.flags.targetDir, '/tmp/u2');

  const a3 = parseArgs(['uninstall', '--modules=quota-bar-pro']);
  assert.equal(a3.cmd, 'uninstall');
  assert.equal(a3.flags.modules, 'quota-bar-pro');

  const a4 = parseArgs(['list', '--json']);
  assert.equal(a4.cmd, 'list');
  assert.equal(a4.flags.json, true);
});

test('installPlugin reports quotaBarDisabled accurately when user config omits or disables modules.quotaBar', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-local-ui-qb-flag-'));
  try {
    const cfgPath = join(dir, 'config.json');

    writeFileSync(cfgPath, JSON.stringify({ enabled: true, modules: { customCss: true, customJs: true } }), 'utf8');
    const omitted = installPlugin({ targetDir: dir, modules: ['quota-bar-pro'] });
    assert.equal(omitted.quotaBarDisabled, true);

    writeFileSync(cfgPath, JSON.stringify({ enabled: true, modules: { quotaBar: false } }), 'utf8');
    const disabled = installPlugin({ targetDir: dir, modules: ['quota-bar-pro'] });
    assert.equal(disabled.quotaBarDisabled, true);

    writeFileSync(cfgPath, JSON.stringify({ enabled: true, modules: { quotaBar: true } }), 'utf8');
    const enabled = installPlugin({ targetDir: dir, modules: ['quota-bar-pro'] });
    assert.equal(enabled.quotaBarDisabled, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
