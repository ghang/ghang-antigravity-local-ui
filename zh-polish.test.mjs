import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODULE_SPECS, getPluginStatus, installPlugin, uninstallPlugin } from './install.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE_PATH = join(HERE, 'zh-polish.js');
const SOURCE = readFileSync(SOURCE_PATH, 'utf8');

function loadPureLogic() {
  const start = SOURCE.indexOf('/* ZH_POLISH_LOGIC_START */');
  const end = SOURCE.indexOf('/* ZH_POLISH_LOGIC_END */');
  assert.ok(start !== -1 && end > start, 'ZH_POLISH_LOGIC markers must exist');
  const block = SOURCE.slice(start, end);
  return new Function(`${block}\nreturn { ZH_POLISH_RULES, polishZhText, isZhLocale };`)();
}

test('polishZhText translates standalone Orchestrator without mutating identifiers', () => {
  const { polishZhText } = loadPureLogic();
  assert.equal(polishZhText('Orchestrator'), '编排器');
  assert.equal(polishZhText('Orchestrator 模型'), '编排器 模型');
  assert.equal(polishZhText('Orchestrator Gemini Neon 高'), '编排器 Gemini Neon 高');
  assert.equal(polishZhText('orchestrator'), 'orchestrator');
  assert.equal(polishZhText('MyOrchestrator'), 'MyOrchestrator');
  assert.equal(polishZhText('Gemini Neon 高'), 'Gemini Neon 高');
  assert.equal(polishZhText(''), '');
});

test('isZhLocale respects data-ag-lang override and falls back to htmlLang/chromeUiLang', () => {
  const { isZhLocale } = loadPureLogic();
  assert.equal(isZhLocale({ dataAgLang: 'zh-CN', htmlLang: 'en' }), true);
  assert.equal(isZhLocale({ dataAgLang: 'zh', htmlLang: '' }), true);
  assert.equal(isZhLocale({ dataAgLang: 'en', htmlLang: 'zh-CN', chromeUiLang: 'zh-CN' }), false);
  assert.equal(isZhLocale({ dataAgLang: 'ja', htmlLang: 'zh-CN', chromeUiLang: 'zh-CN' }), false);
  assert.equal(isZhLocale({ dataAgLang: '', htmlLang: 'zh-CN', chromeUiLang: '' }), true);
  assert.equal(isZhLocale({ dataAgLang: '', htmlLang: 'en', chromeUiLang: 'zh-TW' }), true);
  assert.equal(isZhLocale({ dataAgLang: '', htmlLang: 'en', chromeUiLang: 'en-US' }), false);
});

test('zh-polish.js uses zero MutationObserver and registers ctx.onCleanup teardown', () => {
  const codeWithoutComments = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.equal(
    /MutationObserver/.test(codeWithoutComments),
    false,
    'zh-polish.js must not use MutationObserver',
  );
  assert.match(SOURCE, /ctx\??\.onCleanup\(teardown\)/);
  assert.match(SOURCE, /window\.__ag_teardown_zh_polish_fn/);
});

test('zh-polish JS-only module installs without creating custom.css and uninstalls cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-local-ui-zh-polish-'));
  try {
    const jsPath = join(dir, 'custom.js');
    const cssPath = join(dir, 'custom.css');

    const res1 = installPlugin({ targetDir: dir, modules: ['zh'] });
    assert.deepEqual(res1.modules, ['zh-polish']);
    assert.equal(res1.jsChanged, true);
    assert.equal(res1.cssChanged, false);
    assert.equal(existsSync(cssPath), false, 'should not create empty custom.css for JS-only module');
    assert.ok(readFileSync(jsPath, 'utf8').includes(MODULE_SPECS['zh-polish'].markerStart));

    const st = getPluginStatus({ targetDir: dir });
    assert.deepEqual(st.installedModules, ['zh-polish']);
    assert.equal(st.modules['zh-polish'].installed, true);

    const res2 = installPlugin({ targetDir: dir, modules: ['orchestrator'] });
    assert.equal(res2.jsChanged, false);

    const un = uninstallPlugin({ targetDir: dir, modules: ['zh-polish'] });
    assert.equal(un.jsRemoved, true);
    assert.equal(un.cssRemoved, false);
    assert.equal(readFileSync(jsPath, 'utf8'), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
