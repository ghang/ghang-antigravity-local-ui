#!/usr/bin/env node
/**
 * ghang-antigravity-local-ui — Idempotent modular installer/uninstaller for user/custom.{js,css}
 *
 * Usage:
 *   node install.mjs install [--with-quota-pro] [--all] [--modules <a,b>] [--target-dir <userDir>] [--json]
 *   node install.mjs uninstall [--modules <a,b>] [--target-dir <userDir>] [--json]
 *   node install.mjs status [--target-dir <userDir>] [--json]
 *   node install.mjs list [--json]
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLUGIN_MARKER_START = '/* __AG_PLUGIN_QUOTA_BAR_START__ */';
export const PLUGIN_MARKER_END = '/* __AG_PLUGIN_QUOTA_BAR_END__ */';
export const LEGACY_MARKER_START = PLUGIN_MARKER_START;
export const LEGACY_MARKER_END = PLUGIN_MARKER_END;

export const MODULE_SPECS = {
  'remote-metrics': {
    id: 'remote-metrics',
    default: true,
    aliases: [],
    jsFile: 'remote-metrics.js',
    cssFile: null,
    markerStart: '/* __AG_PLUGIN_REMOTE_METRICS_START__ */',
    markerEnd: '/* __AG_PLUGIN_REMOTE_METRICS_END__ */',
    summary: 'Remote SSH session metrics capsule & turn popover fallback (zero-conflict additive)',
  },
  'quota-bar-pro': {
    id: 'quota-bar-pro',
    default: false,
    aliases: ['quota-bar'],
    jsFile: 'quota-bar.js',
    cssFile: 'quota-bar.css',
    markerStart: '/* __AG_PLUGIN_QUOTA_BAR_PRO_START__ */',
    markerEnd: '/* __AG_PLUGIN_QUOTA_BAR_PRO_END__ */',
    summary:
      'Auto-polling quota card & titlebar pill takeover (opt-in; replaces built-in manual card in v6.3.2+)',
  },
  'codex-fonts': {
    id: 'codex-fonts',
    default: false,
    aliases: ['fonts'],
    jsFile: null,
    cssFile: 'codex-fonts.css',
    markerStart: '/* __AG_PLUGIN_CODEX_FONTS_START__ */',
    markerEnd: '/* __AG_PLUGIN_CODEX_FONTS_END__ */',
    summary:
      'macOS Codex-style sans & mono font stack (SF Pro + PingFang SC + SF Mono) & soft inline code borders (opt-in)',
  },
  'quota-estimates': {
    id: 'quota-estimates',
    default: false,
    aliases: ['estimates'],
    jsFile: 'quota-estimates.js',
    cssFile: 'quota-estimates.css',
    markerStart: '/* __AG_PLUGIN_QUOTA_ESTIMATES_START__ */',
    markerEnd: '/* __AG_PLUGIN_QUOTA_ESTIMATES_END__ */',
    summary:
      'Per-account equivalent token budget estimates popover for quota-bar-pro (opt-in; requires local ledger/daemon sync)',
  },
  'zh-polish': {
    id: 'zh-polish',
    default: false,
    aliases: ['zh', 'orchestrator'],
    jsFile: 'zh-polish.js',
    cssFile: null,
    markerStart: '/* __AG_PLUGIN_ZH_POLISH_START__ */',
    markerEnd: '/* __AG_PLUGIN_ZH_POLISH_END__ */',
    summary:
      'Targeted native Chinese UI polish (e.g. Orchestrator -> 编排器 in model selector/menus; opt-in, zero MutationObserver)',
  },
};

export const ALL_MODULES = Object.keys(MODULE_SPECS);
export const DEFAULT_MODULES = ALL_MODULES.filter((id) => MODULE_SPECS[id].default);

const ALIAS_MAP = new Map();
for (const spec of Object.values(MODULE_SPECS)) {
  ALIAS_MAP.set(spec.id, spec.id);
  for (const alias of spec.aliases || []) {
    ALIAS_MAP.set(alias, spec.id);
  }
}

const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_TARGET_DIR = join(homedir(), '.gemini', 'antigravity', 'theme-patch', 'user');

function writeAtomic(targetPath, content) {
  const dir = dirname(targetPath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const tmpPath = join(dir, `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  writeFileSync(tmpPath, content, 'utf8');
  renameSync(tmpPath, targetPath);
}

export function normalizeModules(input) {
  if (input === undefined || input === null) {
    return [...DEFAULT_MODULES];
  }
  if (typeof input === 'string' && input.trim().toLowerCase() === 'all') {
    return [...ALL_MODULES];
  }

  const rawItems = Array.isArray(input)
    ? input.flatMap((v) => String(v ?? '').split(','))
    : String(input).split(',');

  const tokens = rawItems.map((s) => s.trim()).filter(Boolean);
  if (tokens.length === 0) {
    throw new Error(`No modules specified. Available modules: ${ALL_MODULES.join(', ')}`);
  }

  const chosen = new Set();
  for (const tok of tokens) {
    const key = tok.toLowerCase();
    if (key === 'all') {
      for (const id of ALL_MODULES) chosen.add(id);
      continue;
    }
    const resolved = ALIAS_MAP.get(key);
    if (!resolved) {
      throw new Error(`Unknown module "${tok}". Available modules: ${ALL_MODULES.join(', ')}`);
    }
    chosen.add(resolved);
  }

  return ALL_MODULES.filter((id) => chosen.has(id));
}

export function hasPluginBlock(text, startMarker = PLUGIN_MARKER_START, endMarker = PLUGIN_MARKER_END) {
  if (typeof text !== 'string') return false;
  const s = text.indexOf(startMarker);
  const e = text.indexOf(endMarker);
  return s !== -1 && e !== -1 && e > s;
}

export function upsertPluginBlock(
  existingText,
  blockContent,
  startMarker = PLUGIN_MARKER_START,
  endMarker = PLUGIN_MARKER_END,
) {
  const raw = typeof existingText === 'string' ? existingText.replace(/^\uFEFF/, '') : '';
  const body = String(blockContent || '').trim();
  const wrapped = `${startMarker}\n${body}\n${endMarker}`;

  const s = raw.indexOf(startMarker);
  const e = raw.indexOf(endMarker);
  if (s !== -1 && e !== -1 && e > s) {
    const before = raw.slice(0, s);
    const after = raw.slice(e + endMarker.length);
    const out = `${before}${wrapped}${after}`;
    return out.endsWith('\n') ? out : `${out}\n`;
  }

  const trimmed = raw.trimEnd();
  if (!trimmed) {
    return `${wrapped}\n`;
  }
  return `${trimmed}\n\n${wrapped}\n`;
}

export function removePluginBlock(
  existingText,
  startMarker = PLUGIN_MARKER_START,
  endMarker = PLUGIN_MARKER_END,
) {
  if (typeof existingText !== 'string' || !existingText) return { text: '', removed: false };
  const raw = existingText.replace(/^\uFEFF/, '');
  const s = raw.indexOf(startMarker);
  const e = raw.indexOf(endMarker);
  if (s === -1 || e === -1 || e <= s) {
    return { text: raw, removed: false };
  }
  const before = raw.slice(0, s).replace(/[ \t]*\n+$/, '');
  const after = raw.slice(e + endMarker.length).replace(/^\n+/, '');
  let joined = '';
  if (before && after) {
    joined = `${before}\n\n${after}`;
  } else if (before) {
    joined = `${before}\n`;
  } else if (after) {
    joined = after.endsWith('\n') ? after : `${after}\n`;
  }
  return { text: joined, removed: true };
}

function readConfigFlags(targetDir) {
  const cfgPath = join(targetDir, 'config.json');
  if (!existsSync(cfgPath)) {
    return {
      exists: false,
      customCssDisabled: false,
      customJsDisabled: false,
      patchDisabled: false,
      quotaBarDisabled: false,
    };
  }
  try {
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
    return {
      exists: true,
      patchDisabled: cfg?.enabled === false,
      customCssDisabled: cfg?.modules?.customCss === false,
      customJsDisabled: cfg?.modules?.customJs === false,
      quotaBarDisabled: cfg?.modules?.quotaBar !== true,
    };
  } catch {
    return {
      exists: true,
      customCssDisabled: false,
      customJsDisabled: false,
      patchDisabled: false,
      quotaBarDisabled: false,
    };
  }
}

export function getPluginStatus({ targetDir = DEFAULT_TARGET_DIR } = {}) {
  const jsPath = join(targetDir, 'custom.js');
  const cssPath = join(targetDir, 'custom.css');
  const jsText = existsSync(jsPath) ? readFileSync(jsPath, 'utf8') : '';
  const cssText = existsSync(cssPath) ? readFileSync(cssPath, 'utf8') : '';
  const cfgFlags = readConfigFlags(targetDir);

  const modulesStatus = {};
  const installedModules = [];
  for (const id of ALL_MODULES) {
    const spec = MODULE_SPECS[id];
    const modJs = spec.jsFile ? hasPluginBlock(jsText, spec.markerStart, spec.markerEnd) : false;
    const modCss = spec.cssFile ? hasPluginBlock(cssText, spec.markerStart, spec.markerEnd) : false;
    const installed =
      Boolean(spec.jsFile || spec.cssFile) &&
      (spec.jsFile ? modJs : true) &&
      (spec.cssFile ? modCss : true);
    modulesStatus[id] = {
      jsInstalled: modJs,
      cssInstalled: modCss,
      installed,
    };
    if (installed) {
      installedModules.push(id);
    }
  }

  const legacyBlockInstalled = {
    js: hasPluginBlock(jsText, LEGACY_MARKER_START, LEGACY_MARKER_END),
    css: hasPluginBlock(cssText, LEGACY_MARKER_START, LEGACY_MARKER_END),
  };

  const jsInstalled =
    legacyBlockInstalled.js || Object.values(modulesStatus).some((m) => m.jsInstalled);
  const cssInstalled =
    legacyBlockInstalled.css || Object.values(modulesStatus).some((m) => m.cssInstalled);

  return {
    targetDir,
    jsPath,
    cssPath,
    jsInstalled,
    cssInstalled,
    installedModules,
    modules: modulesStatus,
    legacyBlockInstalled,
    ...cfgFlags,
  };
}

export function installPlugin({ targetDir = DEFAULT_TARGET_DIR, pluginDir = PLUGIN_DIR, modules } = {}) {
  const selected = normalizeModules(modules);
  const selectedSet = new Set(selected);

  const dstJsPath = join(targetDir, 'custom.js');
  const dstCssPath = join(targetDir, 'custom.css');
  const prevJs = existsSync(dstJsPath) ? readFileSync(dstJsPath, 'utf8') : '';
  const prevCss = existsSync(dstCssPath) ? readFileSync(dstCssPath, 'utf8') : '';

  const legacyJsRes = removePluginBlock(prevJs, LEGACY_MARKER_START, LEGACY_MARKER_END);
  const legacyCssRes = removePluginBlock(prevCss, LEGACY_MARKER_START, LEGACY_MARKER_END);
  let nextJs = legacyJsRes.text;
  let nextCss = legacyCssRes.text;
  const legacyMigrated = legacyJsRes.removed || legacyCssRes.removed;

  for (const id of ALL_MODULES) {
    const spec = MODULE_SPECS[id];
    if (selectedSet.has(id)) {
      if (spec.jsFile) {
        const srcJsPath = join(pluginDir, spec.jsFile);
        if (!existsSync(srcJsPath)) {
          throw new Error(`Plugin source file missing: ${srcJsPath}`);
        }
        const srcJs = readFileSync(srcJsPath, 'utf8');
        nextJs = upsertPluginBlock(nextJs, srcJs, spec.markerStart, spec.markerEnd);
      }

      if (spec.cssFile) {
        const srcCssPath = join(pluginDir, spec.cssFile);
        if (!existsSync(srcCssPath)) {
          throw new Error(`Plugin source file missing: ${srcCssPath}`);
        }
        const srcCss = readFileSync(srcCssPath, 'utf8');
        nextCss = upsertPluginBlock(nextCss, srcCss, spec.markerStart, spec.markerEnd);
      }
    } else {
      if (spec.jsFile) {
        nextJs = removePluginBlock(nextJs, spec.markerStart, spec.markerEnd).text;
      }
      if (spec.cssFile) {
        nextCss = removePluginBlock(nextCss, spec.markerStart, spec.markerEnd).text;
      }
    }
  }

  const jsChanged = nextJs !== prevJs;
  const cssChanged = nextCss !== prevCss;
  if (jsChanged || (selected.some((id) => MODULE_SPECS[id].jsFile) && !existsSync(dstJsPath) && nextJs.length > 0)) {
    writeAtomic(dstJsPath, nextJs);
  }
  if (cssChanged || (selected.some((id) => MODULE_SPECS[id].cssFile) && !existsSync(dstCssPath) && nextCss.length > 0)) {
    writeAtomic(dstCssPath, nextCss);
  }

  return {
    ok: true,
    action: 'install',
    targetDir,
    modules: selected,
    jsChanged,
    cssChanged,
    legacyMigrated,
    ...readConfigFlags(targetDir),
  };
}

export function uninstallPlugin({ targetDir = DEFAULT_TARGET_DIR, modules } = {}) {
  const removeAll = modules === undefined || modules === null || (typeof modules === 'string' && modules.trim().toLowerCase() === 'all');
  const targets = removeAll ? [...ALL_MODULES] : normalizeModules(modules);

  const dstJsPath = join(targetDir, 'custom.js');
  const dstCssPath = join(targetDir, 'custom.css');

  let jsRemoved = false;
  let cssRemoved = false;

  if (existsSync(dstJsPath)) {
    const prevJs = readFileSync(dstJsPath, 'utf8');
    let curJs = prevJs;
    if (removeAll) {
      const leg = removePluginBlock(curJs, LEGACY_MARKER_START, LEGACY_MARKER_END);
      curJs = leg.text;
      if (leg.removed) jsRemoved = true;
    }
    for (const id of targets) {
      const spec = MODULE_SPECS[id];
      if (!spec.jsFile) continue;
      const res = removePluginBlock(curJs, spec.markerStart, spec.markerEnd);
      curJs = res.text;
      if (res.removed) jsRemoved = true;
    }
    if (jsRemoved && curJs !== prevJs) {
      writeAtomic(dstJsPath, curJs);
    }
  }

  if (existsSync(dstCssPath)) {
    const prevCss = readFileSync(dstCssPath, 'utf8');
    let curCss = prevCss;
    if (removeAll) {
      const leg = removePluginBlock(curCss, LEGACY_MARKER_START, LEGACY_MARKER_END);
      curCss = leg.text;
      if (leg.removed) cssRemoved = true;
    }
    for (const id of targets) {
      const spec = MODULE_SPECS[id];
      if (!spec.cssFile) continue;
      const res = removePluginBlock(curCss, spec.markerStart, spec.markerEnd);
      curCss = res.text;
      if (res.removed) cssRemoved = true;
    }
    if (cssRemoved && curCss !== prevCss) {
      writeAtomic(dstCssPath, curCss);
    }
  }

  return {
    ok: true,
    action: 'uninstall',
    targetDir,
    modules: targets,
    jsRemoved,
    cssRemoved,
  };
}

export function parseArgs(argv) {
  const flags = {};
  let cmd = '';
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (!cmd && !tok.startsWith('-')) {
      cmd = tok;
      continue;
    }
    if (tok === '--json') flags.json = true;
    else if (tok === '-h' || tok === '--help') flags.help = true;
    else if (tok === '--with-quota-pro') flags.withQuotaPro = true;
    else if (tok === '--all') flags.all = true;
    else if (tok.startsWith('--modules=')) flags.modules = tok.slice('--modules='.length);
    else if (tok === '--modules' && argv[i + 1]) {
      flags.modules = argv[i + 1];
      i += 1;
    } else if (tok.startsWith('--target-dir=')) flags.targetDir = tok.slice('--target-dir='.length);
    else if (tok === '--target-dir' && argv[i + 1]) {
      flags.targetDir = argv[i + 1];
      i += 1;
    }
  }
  return { cmd: cmd || 'status', flags };
}

function resolveCliInstallModules(flags) {
  if (flags.all) return [...ALL_MODULES];
  if (flags.modules !== undefined) {
    const parsed = normalizeModules(flags.modules);
    if (flags.withQuotaPro && !parsed.includes('quota-bar-pro')) {
      return ALL_MODULES.filter((id) => parsed.includes(id) || id === 'quota-bar-pro');
    }
    return parsed;
  }
  if (flags.withQuotaPro) return [...ALL_MODULES];
  return [...DEFAULT_MODULES];
}

function printHelp() {
  console.log(`ghang-antigravity-local-ui modular installer

Usage:
  node install.mjs install [--with-quota-pro] [--all] [--modules <a,b>] [--target-dir <dir>] [--json]
  node install.mjs uninstall [--modules <a,b>] [--target-dir <dir>] [--json]
  node install.mjs status [--target-dir <dir>] [--json]
  node install.mjs list [--json]

Modules:
  remote-metrics   (default) ${MODULE_SPECS['remote-metrics'].summary}
  quota-bar-pro    (opt-in)  ${MODULE_SPECS['quota-bar-pro'].summary}
  codex-fonts      (opt-in)  ${MODULE_SPECS['codex-fonts'].summary}
  quota-estimates  (opt-in)  ${MODULE_SPECS['quota-estimates'].summary}
  zh-polish        (opt-in)  ${MODULE_SPECS['zh-polish'].summary}

Default target dir: ${DEFAULT_TARGET_DIR}`);
}

function main() {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  if (flags.help) {
    printHelp();
    process.exit(0);
  }
  const targetDir = flags.targetDir ? resolve(flags.targetDir) : DEFAULT_TARGET_DIR;

  if (cmd === 'list') {
    const items = ALL_MODULES.map((id) => ({
      id,
      default: MODULE_SPECS[id].default,
      aliases: MODULE_SPECS[id].aliases,
      jsFile: MODULE_SPECS[id].jsFile,
      cssFile: MODULE_SPECS[id].cssFile,
      summary: MODULE_SPECS[id].summary,
    }));
    if (flags.json) {
      console.log(JSON.stringify({ modules: items }, null, 2));
    } else {
      console.log('Available modules:');
      for (const item of items) {
        const tag = item.default ? 'default' : 'opt-in';
        console.log(`  - ${item.id} (${tag}): ${item.summary}`);
      }
    }
    return;
  }

  if (cmd === 'install') {
    const modules = resolveCliInstallModules(flags);
    const res = installPlugin({ targetDir, modules });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`✔ Installed ghang-antigravity-local-ui [${res.modules.join(', ')}] into ${res.targetDir}`);
      console.log(`  custom.js : ${res.jsChanged ? 'updated' : 'already up-to-date'}`);
      console.log(`  custom.css: ${res.cssChanged ? 'updated' : 'already up-to-date'}`);
      if (res.legacyMigrated) {
        console.log('  Migrated legacy monolithic plugin block to modular markers.');
      }
      if (res.patchDisabled || res.customCssDisabled || res.customJsDisabled) {
        console.warn('! Note: user/config.json currently disables enabled/modules.customCss/modules.customJs.');
      }
      if (res.modules.includes('quota-bar-pro') && res.exists && res.quotaBarDisabled) {
        console.warn(
          '! Note: chuanban >= v6.3.7 defaults modules.quotaBar to false. Enable "配额监控" in Settings -> Appearance or set modules.quotaBar: true in user/config.json for quota-bar-pro to activate.',
        );
      }
      console.log('  Hot-reload will apply within ~2.5s if theme-patch daemon is running.');
    }
    return;
  }

  if (cmd === 'uninstall') {
    const res = uninstallPlugin({ targetDir, modules: flags.modules });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`✔ Uninstalled ghang-antigravity-local-ui [${res.modules.join(', ')}] from ${res.targetDir}`);
      console.log(`  custom.js removed : ${res.jsRemoved}`);
      console.log(`  custom.css removed: ${res.cssRemoved}`);
    }
    return;
  }

  if (cmd === 'status') {
    const res = getPluginStatus({ targetDir });
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Target: ${res.targetDir}`);
      console.log(`  installed modules: ${res.installedModules.length ? res.installedModules.join(', ') : '(none)'}`);
      for (const id of ALL_MODULES) {
        const m = res.modules[id];
        console.log(`  - ${id}: ${m.installed ? 'installed' : 'not installed'}`);
      }
      if (res.legacyBlockInstalled.js || res.legacyBlockInstalled.css) {
        console.log('  legacy monolithic block: present (re-run install to migrate)');
      }
    }
    return;
  }

  printHelp();
  process.exit(2);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
