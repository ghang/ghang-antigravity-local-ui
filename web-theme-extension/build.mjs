#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_UI_DIR = path.resolve(__dirname, '..');
const DEFAULT_MONOREPO_ROOT = path.resolve(LOCAL_UI_DIR, '..', '..', '..');
const DEFAULT_SRC_DIR = path.join(__dirname, 'src');
const DEFAULT_OUT_DIR = path.join(__dirname, 'dist');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = wx * vx + wy * vy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const b = c1 / c2;
  return Math.hypot(px - (ax + b * vx), py - (ay + b * vy));
}

export function generateIconPng(size) {
  const w = Number(size);
  const h = Number(size);
  if (!Number.isInteger(w) || w <= 0) {
    throw new Error(`Invalid icon size: ${size}`);
  }

  const raw = Buffer.alloc((1 + w * 4) * h);
  const radius = w * 0.22;
  const stroke = Math.max(1.2, w * 0.115);

  const bgR = 0xd9;
  const bgG = 0x77;
  const bgB = 0x57;
  const fgR = 0xfc;
  const fgG = 0xfc;
  const fgB = 0xfb;

  // Normalized geometric "A" coordinates
  const topX = w * 0.5;
  const topY = h * 0.23;
  const leftX = w * 0.27;
  const leftY = h * 0.77;
  const rightX = w * 0.73;
  const rightY = h * 0.77;
  const barY = h * 0.59;
  const barLeftX = w * 0.36;
  const barRightX = w * 0.64;

  for (let y = 0; y < h; y++) {
    const rowOff = y * (1 + w * 4);
    raw[rowOff] = 0; // filter type 0
    for (let x = 0; x < w; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      // Signed distance to rounded rectangle
      const half = w * 0.5;
      const dx = Math.max(Math.abs(px - half) - (half - radius), 0);
      const dy = Math.max(Math.abs(py - half) - (half - radius), 0);
      const cornerDist = Math.hypot(dx, dy) - radius;
      const bgAlpha = Math.max(0, Math.min(1, 0.5 - cornerDist));

      // Distance to "A" strokes
      const d1 = distToSegment(px, py, topX, topY, leftX, leftY);
      const d2 = distToSegment(px, py, topX, topY, rightX, rightY);
      const d3 = distToSegment(px, py, barLeftX, barY, barRightX, barY);
      const glyphDist = Math.min(d1, d2, d3) - stroke * 0.5;
      const fgMix = Math.max(0, Math.min(1, 0.5 - glyphDist));

      const r = Math.round(bgR * (1 - fgMix) + fgR * fgMix);
      const g = Math.round(bgG * (1 - fgMix) + fgG * fgMix);
      const b = Math.round(bgB * (1 - fgMix) + fgB * fgMix);
      const a = Math.round(bgAlpha * 255);

      const off = rowOff + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

export function mergeI18nDicts(baseDict, overrideDict) {
  const merged = {};
  const ingest = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) {
      if (!k || k.startsWith('_')) continue;
      if (k === 'exact' && v && typeof v === 'object' && !Array.isArray(v)) {
        ingest(v);
        continue;
      }
      if (typeof v === 'string') {
        merged[k] = v;
      }
    }
  };
  ingest(baseDict);
  ingest(overrideDict);
  return merged;
}

export function checkCssBraceBalance(cssText, label = 'stylesheet') {
  let depth = 0;
  let inComment = false;
  let quote = '';
  for (let i = 0; i < cssText.length; i++) {
    const ch = cssText[i];
    const next = cssText[i + 1];
    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '*') {
      inComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth < 0) {
        throw new Error(`Unexpected '}' in ${label} at index ${i}`);
      }
    }
  }
  if (depth !== 0) {
    throw new Error(`Unbalanced CSS braces in ${label}: depth=${depth}`);
  }
  return true;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

export function transformQuotaBarForWeb(rawQuotaJs) {
  if (!String(rawQuotaJs || '').includes('ctx?.allowSubframe')) {
    throw new Error('quota-bar.js missing expected ctx?.allowSubframe guard');
  }
  return 'function __agBootWebQuotaBar(ctx) {\n' + rawQuotaJs + '\n}\n';
}

export function extractMetricsCss(rawCss) {
  const startMarker = '/* Live Telemetry Pill & Unified Context/Cache Card */';
  const endMarker = '/* __AG_TOKEN_ANALYTICS_CSS_START__ */';
  const src = String(rawCss || '');
  const startIdx = src.indexOf(startMarker);
  if (startIdx < 0) {
    throw new Error(`Missing metrics CSS start marker: ${startMarker}`);
  }
  const endIdx = src.indexOf(endMarker, startIdx);
  if (endIdx < 0) {
    throw new Error(`Missing metrics CSS end marker: ${endMarker}`);
  }
  return src.slice(startIdx, endIdx).trimEnd() + '\n';
}

export function transformRemoteMetricsForWeb(rawJs) {
  if (!String(rawJs || '').includes('ctx?.allowSubframe')) {
    throw new Error('remote-metrics.js missing expected ctx?.allowSubframe guard');
  }
  return 'function __agBootWebRemoteMetrics(ctx) {\n' + rawJs + '\n}\n';
}

const CHUANBAN_DIGEST_FILES = [
  'src/generated/chuanban-themes-bundle.json',
  'src/styles/00-font-faces.css',
  'src/styles/01-typography-and-surfaces.css',
  'src/styles/02-composer-and-perf.css',
  'src/styles/04-metrics-and-ctxmenu.css',
  'core/i18n.json'
];

const LOCAL_UI_DIGEST_FILES = [
  'codex-fonts.css',
  'quota-bar.css',
  'quota-bar.js',
  'remote-metrics.js'
];

const OPTIONAL_OVERLAY_DIGEST_FILES = [
  'config.json',
  'i18n.override.json'
];

const EXTENSION_SRC_FILES = [
  'manifest.json',
  'core-logic.js',
  'content.js',
  'popup.html',
  'popup.css',
  'popup.js',
  'quota-bridge-main.js',
  'metrics-bridge-main.js'
];

export function resolveBuildPaths(options = {}) {
  const localUiDir = path.resolve(options.localUiDir || LOCAL_UI_DIR);
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_MONOREPO_ROOT);
  const srcDir = path.resolve(options.srcDir || DEFAULT_SRC_DIR);
  const outDir = path.resolve(options.outDir || DEFAULT_OUT_DIR);

  const rawChuanban = options.chuanbanDir || options.vendorDir || process.env.CHUANBAN_DIR;
  const chuanbanDir = rawChuanban
    ? path.resolve(rawChuanban)
    : path.join(repoRoot, 'vendor', 'chuanban-antigravity-theme-patch');

  if (!fs.existsSync(path.join(chuanbanDir, 'src', 'generated', 'chuanban-themes-bundle.json'))) {
    throw new Error(
      `chuanban-antigravity-theme-patch source directory not found or missing src/generated/chuanban-themes-bundle.json: ${chuanbanDir}\n` +
        'Standalone usage: clone https://github.com/Anarcadia/chuanban-antigravity-theme-patch and pass --chuanban-dir <path> (or set CHUANBAN_DIR=<path>).'
    );
  }

  let overlayDir = null;
  if (options.overlayDir !== null) {
    const rawOverlay =
      options.overlayDir ||
      process.env.AG_THEME_OVERLAY_DIR ||
      path.join(repoRoot, 'plugins', 'local', 'user-overlay');
    const candOverlay = path.resolve(rawOverlay);
    if (fs.existsSync(path.join(candOverlay, 'config.json'))) {
      overlayDir = candOverlay;
    }
  }

  return { localUiDir, repoRoot, srcDir, outDir, chuanbanDir, overlayDir };
}

export function computeWebExtensionSourceDigest(options = {}) {
  const { localUiDir, srcDir, chuanbanDir, overlayDir } = resolveBuildPaths(options);
  const hash = crypto.createHash('sha256');
  const entries = [];

  for (const rel of CHUANBAN_DIGEST_FILES) {
    entries.push({ key: `chuanban/${rel}`, absPath: path.join(chuanbanDir, rel) });
  }
  for (const rel of LOCAL_UI_DIGEST_FILES) {
    entries.push({ key: `local-ui/${rel}`, absPath: path.join(localUiDir, rel) });
  }
  if (overlayDir) {
    for (const rel of OPTIONAL_OVERLAY_DIGEST_FILES) {
      const absPath = path.join(overlayDir, rel);
      if (fs.existsSync(absPath)) {
        entries.push({ key: `overlay/${rel}`, absPath });
      }
    }
  }
  for (const name of EXTENSION_SRC_FILES) {
    entries.push({ key: `src/${name}`, absPath: path.join(srcDir, name) });
  }
  entries.sort((a, b) => a.key.localeCompare(b.key));

  for (const item of entries) {
    if (!fs.existsSync(item.absPath)) {
      throw new Error(`Missing source file for web-theme-extension digest: ${item.absPath}`);
    }
    hash.update(item.key);
    hash.update('\0');
    hash.update(fs.readFileSync(item.absPath));
    hash.update('\0');
  }

  return hash.digest('hex');
}

export function checkExtensionDistFreshness(options = {}) {
  const paths = resolveBuildPaths(options);
  const outDir = paths.outDir;
  const manifestPath = path.join(outDir, 'manifest.json');
  const metaPath = path.join(outDir, 'build-meta.json');
  const expectedDigest = computeWebExtensionSourceDigest(options);

  if (!fs.existsSync(manifestPath) || !fs.existsSync(metaPath)) {
    return {
      exists: false,
      fresh: false,
      reason: 'missing-dist',
      outDir,
      expectedDigest,
      actualDigest: null,
      builtAt: null,
      extensionVersion: null,
      themeVersion: null
    };
  }

  let meta;
  try {
    meta = readJson(metaPath);
  } catch (err) {
    return {
      exists: true,
      fresh: false,
      reason: `invalid-build-meta: ${err?.message || String(err)}`,
      outDir,
      expectedDigest,
      actualDigest: null,
      builtAt: null,
      extensionVersion: null,
      themeVersion: null
    };
  }

  const actualDigest = typeof meta?.sourceDigest === 'string' ? meta.sourceDigest : null;
  const fresh = Boolean(actualDigest && actualDigest === expectedDigest);
  return {
    exists: true,
    fresh,
    reason: fresh ? 'fresh' : 'stale-digest',
    outDir,
    expectedDigest,
    actualDigest,
    builtAt: meta?.builtAt || null,
    extensionVersion: meta?.extensionVersion || null,
    themeVersion: meta?.themeVersion || null
  };
}

export function verifyExtensionDist(distDir) {
  const manifestPath = path.join(distDir, 'manifest.json');
  const manifest = readJson(manifestPath);
  if (manifest.manifest_version !== 3) {
    throw new Error(`Expected manifest_version 3, got ${manifest.manifest_version}`);
  }

  const iconEntries = [];
  if (manifest.icons) {
    for (const [sz, rel] of Object.entries(manifest.icons)) {
      iconEntries.push([Number(sz), rel]);
    }
  }
  if (manifest.action && manifest.action.default_icon) {
    for (const [sz, rel] of Object.entries(manifest.action.default_icon)) {
      iconEntries.push([Number(sz), rel]);
    }
  }
  for (const [expectedSize, rel] of iconEntries) {
    const iconPath = path.join(distDir, rel);
    if (!fs.existsSync(iconPath)) {
      throw new Error(`Missing manifest icon: ${rel}`);
    }
    const buf = fs.readFileSync(iconPath);
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    if (buf.length < 24 || !buf.subarray(0, 8).equals(sig)) {
      throw new Error(`Invalid PNG signature: ${rel}`);
    }
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width !== expectedSize || height !== expectedSize) {
      throw new Error(`Icon ${rel} dimensions ${width}x${height} !== ${expectedSize}x${expectedSize}`);
    }
  }

  const jsFiles = ['assets.js', 'core-logic.js', 'content.js', 'popup.js', 'quota-bar-main.js', 'metrics-main.js'];
  for (const name of jsFiles) {
    const full = path.join(distDir, name);
    if (!fs.existsSync(full)) {
      throw new Error(`Missing JS output: ${name}`);
    }
    execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
    if (name !== 'assets.js') {
      const code = fs.readFileSync(full, 'utf8');
      if (/\beval\s*\(|new\s+Function\s*\(/.test(code)) {
        throw new Error(`Disallowed dynamic code execution in ${name}`);
      }
      if (name === 'metrics-main.js' && /\.innerHTML\s*=/.test(code)) {
        throw new Error(`Disallowed .innerHTML assignment in ${name} (TrustedHTML required)`);
      }
    }
  }

  return {
    manifestVersion: manifest.manifest_version,
    extensionVersion: manifest.version,
    jsCount: jsFiles.length,
    iconCount: iconEntries.length
  };
}

export function buildWebExtension(options = {}) {
  const { localUiDir, srcDir, outDir, chuanbanDir, overlayDir } = resolveBuildPaths(options);

  const themesBundle = readJson(path.join(chuanbanDir, 'src', 'generated', 'chuanban-themes-bundle.json'));
  const baseCssParts = [
    fs.readFileSync(path.join(chuanbanDir, 'src', 'styles', '00-font-faces.css'), 'utf8'),
    fs.readFileSync(path.join(chuanbanDir, 'src', 'styles', '01-typography-and-surfaces.css'), 'utf8'),
    fs.readFileSync(path.join(chuanbanDir, 'src', 'styles', '02-composer-and-perf.css'), 'utf8')
  ];
  const baseCss = baseCssParts.join('\n\n');
  const codexFontsCss = fs.readFileSync(path.join(localUiDir, 'codex-fonts.css'), 'utf8');
  const quotaBarCss = fs.readFileSync(path.join(localUiDir, 'quota-bar.css'), 'utf8');
  const rawQuotaJs = fs.readFileSync(path.join(localUiDir, 'quota-bar.js'), 'utf8');
  const quotaBridgeJs = fs.readFileSync(path.join(srcDir, 'quota-bridge-main.js'), 'utf8');
  const metricsCss = extractMetricsCss(
    fs.readFileSync(path.join(chuanbanDir, 'src', 'styles', '04-metrics-and-ctxmenu.css'), 'utf8')
  );
  const rawRemoteMetricsJs = fs.readFileSync(path.join(localUiDir, 'remote-metrics.js'), 'utf8');
  const metricsBridgeJs = fs.readFileSync(path.join(srcDir, 'metrics-bridge-main.js'), 'utf8');

  checkCssBraceBalance(baseCss, 'baseCss');
  checkCssBraceBalance(codexFontsCss, 'codexFontsCss');
  checkCssBraceBalance(quotaBarCss, 'quotaBarCss');
  checkCssBraceBalance(metricsCss, 'metricsCss');

  const baseI18n = readJson(path.join(chuanbanDir, 'core', 'i18n.json'));
  const overridePath = overlayDir ? path.join(overlayDir, 'i18n.override.json') : null;
  const overrideI18n = overridePath && fs.existsSync(overridePath) ? readJson(overridePath) : {};
  const i18nDict = mergeI18nDicts(baseI18n, overrideI18n);

  const userConfig = overlayDir ? readJson(path.join(overlayDir, 'config.json')) : {};
  const manifest = readJson(path.join(srcDir, 'manifest.json'));
  const sourceDigest = computeWebExtensionSourceDigest(options);
  const builtAt = new Date().toISOString();

  const assetsPayload = {
    themesBundle,
    baseCss,
    codexFontsCss,
    quotaBarCss,
    metricsCss,
    i18nDict,
    defaults: {
      lightPreset: userConfig.preset || 'absolutely',
      darkPreset: userConfig.darkPreset || 'claude-warm'
    },
    meta: {
      extensionVersion: manifest.version || '0.3.0',
      themeVersion: themesBundle.pluginVersion || 'unknown',
      dictCount: Object.keys(i18nDict).length,
      themeCount: Array.isArray(themesBundle.themes) ? themesBundle.themes.length : 0,
      sourceDigest
    }
  };

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, 'icons'), { recursive: true });

  const assetsJs =
    '(function(g){g.__AG_WEB_ASSETS__=' +
    JSON.stringify(assetsPayload) +
    ';})(typeof globalThis!=="undefined"?globalThis:window);\n';
  fs.writeFileSync(path.join(outDir, 'assets.js'), assetsJs, 'utf8');

  const quotaMainJs =
    "(function() {\n'use strict';\n" +
    transformQuotaBarForWeb(rawQuotaJs) +
    '\n' +
    quotaBridgeJs +
    '\n})();\n';
  fs.writeFileSync(path.join(outDir, 'quota-bar-main.js'), quotaMainJs, 'utf8');

  const metricsMainJs =
    "(function() {\n'use strict';\n" +
    transformRemoteMetricsForWeb(rawRemoteMetricsJs) +
    '\n' +
    metricsBridgeJs +
    '\n})();\n';
  fs.writeFileSync(path.join(outDir, 'metrics-main.js'), metricsMainJs, 'utf8');

  const copyFiles = ['manifest.json', 'core-logic.js', 'content.js', 'popup.html', 'popup.css', 'popup.js'];
  for (const file of copyFiles) {
    fs.copyFileSync(path.join(srcDir, file), path.join(outDir, file));
  }

  for (const size of [16, 48, 128]) {
    fs.writeFileSync(path.join(outDir, 'icons', `icon-${size}.png`), generateIconPng(size));
  }

  const buildMeta = {
    sourceDigest,
    builtAt,
    extensionVersion: assetsPayload.meta.extensionVersion,
    themeVersion: assetsPayload.meta.themeVersion,
    dictCount: assetsPayload.meta.dictCount,
    themeCount: assetsPayload.meta.themeCount
  };
  fs.writeFileSync(path.join(outDir, 'build-meta.json'), JSON.stringify(buildMeta, null, 2) + '\n', 'utf8');

  const verifySummary = verifyExtensionDist(outDir);
  const assetsSizeKb = Math.round(Buffer.byteLength(assetsJs, 'utf8') / 1024);

  return {
    outDir,
    themeCount: assetsPayload.meta.themeCount,
    dictCount: assetsPayload.meta.dictCount,
    defaults: assetsPayload.defaults,
    assetsSizeKb,
    sourceDigest,
    verifySummary
  };
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--chuanban-dir' && argv[i + 1]) {
      opts.chuanbanDir = argv[++i];
    } else if (arg.startsWith('--chuanban-dir=')) {
      opts.chuanbanDir = arg.slice('--chuanban-dir='.length);
    } else if (arg === '--overlay-dir' && argv[i + 1]) {
      opts.overlayDir = argv[++i];
    } else if (arg.startsWith('--overlay-dir=')) {
      opts.overlayDir = arg.slice('--overlay-dir='.length);
    } else if (arg === '--out-dir' && argv[i + 1]) {
      opts.outDir = argv[++i];
    } else if (arg.startsWith('--out-dir=')) {
      opts.outDir = arg.slice('--out-dir='.length);
    }
  }
  return opts;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const cliOpts = parseCliArgs(process.argv.slice(2));
  if (cliOpts.help) {
    console.log(
      [
        'Usage: node web-theme-extension/build.mjs [options]',
        '',
        'Options:',
        '  --chuanban-dir <path>  Path to chuanban-antigravity-theme-patch source repo (or env CHUANBAN_DIR)',
        '  --overlay-dir <path>   Optional user-overlay dir for config.json / i18n.override.json defaults',
        '  --out-dir <path>       Output directory (default: web-theme-extension/dist)'
      ].join('\n')
    );
    process.exit(0);
  }
  const result = buildWebExtension(cliOpts);
  const displayOut = path.relative(process.cwd(), result.outDir) || result.outDir;
  console.log(
    `[web-theme-extension] Built dist at ${displayOut} ` +
      `(themes=${result.themeCount}, dict=${result.dictCount}, assets=${result.assetsSizeKb}KB, ` +
      `defaults=${result.defaults.lightPreset}/${result.defaults.darkPreset})`
  );
}
