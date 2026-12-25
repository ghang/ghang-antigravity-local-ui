(function initAgWebCore(globalScope) {
  'use strict';

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    lightPreset: 'absolutely',
    darkPreset: 'claude-warm',
    codexFonts: true,
    waxSeal: true,
    i18n: true,
    metricsPill: true,
    quotaBar: true,
    quotaStyle: 'bar'
  });

  const QUOTA_STYLES = Object.freeze([
    { id: 'bar', label: '进度条 (Bar)' },
    { id: 'ring', label: '圆环 (Ring)' },
    { id: 'compact', label: '极简双环 (Compact)' }
  ]);

  const LIGHT_PRESETS = Object.freeze([
    { id: 'absolutely', label: 'Absolutely! (暖白)' },
    { id: 'morandi', label: '莫兰迪矿灰 (Morandi)' },
    { id: 'claude-desktop-purewhite', label: '素绢浅雾 (Silk Mist)' },
    { id: 'vintage-deep', label: '敦煌古壁 (Dunhuang)' },
    { id: 'meadow', label: '草墨石砚 (Meadow)' },
    { id: 'native', label: '原生浅色 (Native)' }
  ]);

  const DARK_PRESETS = Object.freeze([
    { id: 'claude-warm', label: '暖纸深色 (Claude Warm)' },
    { id: 'onyx', label: '深海石青 (Onyx)' },
    { id: 'forest-night', label: '幽林深色 (Forest Night)' },
    { id: 'native', label: '原生深色 (Native)' }
  ]);

  const BRIDGE_SYNTAX_VAR_MAP = Object.freeze({
    comment: '--syntax-comment',
    punctuation: '--syntax-punctuation',
    property: '--syntax-property',
    deleted: '--syntax-deleted',
    inserted: '--syntax-inserted',
    tag: '--syntax-tag',
    constant: '--syntax-constant',
    number: '--syntax-number',
    string: '--syntax-string',
    attrName: '--syntax-attr-name',
    builtin: '--syntax-builtin',
    operator: '--syntax-operator',
    variable: '--syntax-variable',
    attrValue: '--syntax-attr-value',
    keyword: '--syntax-keyword',
    function: '--syntax-function',
    className: '--syntax-class-name',
    regex: '--syntax-regex'
  });

  const BRIDGE_EXTENDED_SEED_TOKENS = Object.freeze([
    { key: 'link', tokens: ['--link', '--color-link'] },
    { key: 'success', tokens: ['--success', '--color-success'] },
    { key: 'warning', tokens: ['--warning', '--color-warning'] },
    { key: 'error', tokens: ['--error', '--color-error'] },
    { key: 'homeGlow', tokens: ['--home-glow'] },
    { key: 'sidebar', strongKey: 'sidebarStrong', tokens: ['--sidebar', '--shell', '--vscode-sideBar-background'] },
    { key: 'card', strongKey: 'cardStrong', tokens: ['--card', '--glass'] },
    { key: 'border', strongKey: 'borderStrong', tokens: ['--border', '--sidebar-border'] },
    { key: 'cardBorder', strongKey: 'cardBorderStrong', tokens: ['--card-border', '--card-edge', '--sash-line', '--glass-border'] }
  ]);

  const BRIDGE_DARK_ONYX_BASE = Object.freeze([4.8, 6.6]);
  const BRIDGE_DARK_ONYX_STEPS = Object.freeze([
    ['--onyx-frame', [2.4, 3.0]],
    ['--onyx-well', [4.0, 4.6]],
    ['--onyx-raised', [5.6, 7.0]],
    ['--onyx-selected', [9.6, 11.0]],
    ['--onyx-key', [11.4, 13.0]]
  ]);

  function resolveThemeEntry(bundle, rawPresetKey, mode) {
    if (!bundle || !Array.isArray(bundle.themes)) return null;
    const key = String(rawPresetKey || '').trim().toLowerCase();
    if (key === 'native') return null;

    const isDark = mode === 'dark';
    const lookup = bundle.presetLookup || {};
    const mappedId = lookup[key] || rawPresetKey;
    const byId = new Map();
    for (let i = 0; i < bundle.themes.length; i++) {
      byId.set(bundle.themes[i].id, bundle.themes[i]);
    }
    const hit = byId.get(mappedId);
    if (hit && hit.mode === (isDark ? 'dark' : 'light')) {
      return hit;
    }
    const fallbackId = isDark
      ? bundle.defaultDarkPresetId || 'chuanban-onyx-slate-dark'
      : bundle.defaultLightPresetId || 'chuanban-morandi-light';
    return byId.get(fallbackId) || bundle.themes[0] || null;
  }

  function computeThemeVariables(theme, contrast) {
    if (!theme) return { rootVars: {}, syntaxVars: {}, attrs: {} };
    const isStrong = Number(contrast) === 2;
    const cIdx = isStrong ? 1 : 0;
    const isDark = theme.mode === 'dark';
    const seeds = theme.seeds || {};
    const ext = theme.x_chuanban || {};

    const rootVars = {};
    const syntaxVars = {};

    if (seeds.background) {
      rootVars['--background'] = seeds.background;
      rootVars['--body-background'] = seeds.background;
      rootVars['--content'] = seeds.background;
      rootVars['--vscode-editor-background'] = seeds.background;
    }
    if (seeds.foreground) {
      rootVars['--foreground'] = seeds.foreground;
      rootVars['--vscode-foreground'] = seeds.foreground;
      const baseBg = seeds.background || (isDark ? '#15191C' : '#FFFFFF');
      const mix = (pct) => `color-mix(in srgb, ${seeds.foreground} ${pct}, ${baseBg})`;
      rootVars['--secondary-foreground'] = mix(isDark ? (isStrong ? '91%' : '76%') : isStrong ? '88%' : '78%');
      rootVars['--muted-foreground'] = mix(isDark ? (isStrong ? '68%' : '56%') : isStrong ? '70%' : '58%');
      rootVars['--placeholder'] = mix(isDark ? (isStrong ? '52%' : '40%') : isStrong ? '57%' : '45%');
      rootVars['--secondary'] = `color-mix(in srgb, ${seeds.foreground} 7%, transparent)`;
      rootVars['--muted'] = `color-mix(in srgb, ${seeds.foreground} 5%, transparent)`;
    }
    if (seeds.primary) {
      rootVars['--primary'] = seeds.primary;
      rootVars['--accent'] = seeds.primary;
      rootVars['--cta'] = seeds.primary;
    }
    if (seeds.primaryForeground) {
      rootVars['--primary-foreground'] = seeds.primaryForeground;
      rootVars['--cta-foreground'] = seeds.primaryForeground;
    }
    if (seeds.codeForeground) {
      rootVars['--code-foreground'] = seeds.codeForeground;
    }

    for (let i = 0; i < BRIDGE_EXTENDED_SEED_TOKENS.length; i++) {
      const entry = BRIDGE_EXTENDED_SEED_TOKENS[i];
      const val = (isStrong && entry.strongKey && seeds[entry.strongKey]) || seeds[entry.key];
      if (val) {
        for (let j = 0; j < entry.tokens.length; j++) {
          rootVars[entry.tokens[j]] = val;
        }
      }
    }

    const effCard = (isStrong && seeds.cardStrong) || seeds.card;
    if (effCard) {
      rootVars['--popover'] = effCard;
      rootVars['--popover-foreground'] = seeds.foreground || (isDark ? '#F3F0E4' : '#1F1E1D');
      if (isDark) {
        const basePct = BRIDGE_DARK_ONYX_BASE[cIdx];
        for (let i = 0; i < BRIDGE_DARK_ONYX_STEPS.length; i++) {
          const varName = BRIDGE_DARK_ONYX_STEPS[i][0];
          const pctPair = BRIDGE_DARK_ONYX_STEPS[i][1];
          const delta = Math.round(Math.max(0, pctPair[cIdx] - basePct) * 10) / 10;
          rootVars[varName] = delta === 0 ? effCard : `color-mix(in srgb, #ffffff ${delta}%, ${effCard})`;
        }
      } else {
        rootVars['--onyx-frame'] = effCard;
        rootVars['--onyx-well'] = (isStrong && seeds.sidebarStrong) || seeds.sidebar || effCard;
        rootVars['--onyx-raised'] = effCard;
        rootVars['--onyx-selected'] = effCard;
        rootVars['--onyx-key'] = effCard;
      }
    }

    if (!isStrong && ext.onyxExactOverrides) {
      const ox = ext.onyxExactOverrides;
      if (ox.onyxFrame) rootVars['--onyx-frame'] = ox.onyxFrame;
      if (ox.onyxWell) rootVars['--onyx-well'] = ox.onyxWell;
      if (ox.onyxRaised) rootVars['--onyx-raised'] = ox.onyxRaised;
      if (ox.onyxSelected) rootVars['--onyx-selected'] = ox.onyxSelected;
      if (ox.onyxKey) rootVars['--onyx-key'] = ox.onyxKey;
      if (ox.sidebarSecondary) rootVars['--sidebar-secondary'] = ox.sidebarSecondary;
      if (ox.sidebarMuted) rootVars['--sidebar-muted'] = ox.sidebarMuted;
      if (ox.glass) rootVars['--glass'] = ox.glass;
    }

    if (theme.syntax) {
      for (const [k, cssVar] of Object.entries(BRIDGE_SYNTAX_VAR_MAP)) {
        if (theme.syntax[k]) syntaxVars[cssVar] = theme.syntax[k];
      }
      syntaxVars['--syntax-default-fg'] = seeds.codeForeground || 'var(--foreground)';
    }

    const comp = ext.composer || {};
    if (comp.trayBg) rootVars['--ag-composer-tray-bg'] = comp.trayBg;
    if (comp.trayDivider) rootVars['--ag-composer-tray-divider'] = comp.trayDivider;
    if (comp.cardBg) rootVars['--ag-composer-card-bg'] = comp.cardBg;
    if (comp.sealBorder) rootVars['--ag-seal-chat-border'] = comp.sealBorder;
    if (comp.sealHoverBorder) rootVars['--ag-seal-chat-hover-border'] = comp.sealHoverBorder;
    if (comp.sealFocusBorder) rootVars['--ag-seal-chat-focus-border'] = comp.sealFocusBorder;
    if (comp.sealFocusShadow) rootVars['--ag-seal-chat-focus-shadow'] = comp.sealFocusShadow;
    if (comp.sendBtnBg) rootVars['--ag-send-btn-bg'] = comp.sendBtnBg;
    if (comp.sendBtnHoverBg) rootVars['--ag-send-btn-hover-bg'] = comp.sendBtnHoverBg;

    const attrs = {
      'data-ag-v7-theme': theme.id,
      'data-ag-prose': ext.typography?.proseMode || 'editorial-serif',
      'data-ag-flat-surface': ext.renderHints?.disableBackdropBlur ? 'true' : 'false',
      'data-ag-zero-ink-bleed': ext.renderHints?.zeroInkBleedWin32 ? 'true' : 'false'
    };

    return { rootVars, syntaxVars, attrs };
  }

  function buildBridgeCss(rootVars, syntaxVars) {
    const rootDecls = Object.entries(rootVars || {})
      .map(([k, v]) => `  ${k}: ${v} !important;`)
      .join('\n');
    const syntaxDecls = Object.entries(syntaxVars || {})
      .map(([k, v]) => `  ${k}: ${v} !important;`)
      .join('\n');
    const blocks = [];
    if (rootDecls) {
      blocks.push(`:root,\nhtml,\nbody,\nbody[data-agy-theme] {\n${rootDecls}\n}`);
    }
    if (syntaxDecls) {
      blocks.push(`:root,\nbody,\nbody[data-agy-theme] {\n${syntaxDecls}\n}`);
    }
    return blocks.join('\n\n');
  }

  function isAllowedWebHost(hostname) {
    const h = String(hostname || '').trim().toLowerCase();
    return (
      h === 'antigravity.google.com' ||
      h === 'antigravity.static.usercontent.goog' ||
      h.endsWith('.antigravity.static.usercontent.goog')
    );
  }

  function isHostNativeNonEnLocale(docLang, chromeUiLang) {
    const raw = String(chromeUiLang || docLang || '').trim().toLowerCase();
    if (!raw) return false;
    return raw !== 'en' && !raw.startsWith('en-');
  }

  function isHostNativeChineseLocale(docLang, chromeUiLang) {
    const raw = String(chromeUiLang || docLang || '').trim().toLowerCase();
    return raw === 'zh' || raw.startsWith('zh-');
  }

  const CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR =
    'code, pre, kbd, samp, style, script, noscript, svg, [class*="google-symbols"], [class*="material-icons"], [class*="material-symbols"], .codicon, [data-markdown-root], [data-testid="user-message-content"], .agy-user-bubble, .monaco-editor, .monaco-diff-editor, .view-lines, .xterm, .pdf-sdk-root, .pdf-viewer, .pdfViewer, .pdf-viewport, .page-container, .textLayer, .annotationLayer, .canvasWrapper, [data-page-number], canvas, .code-line .line-content, .code-line .token, [class*="onyx-key"], .prose, .markdown, .group\\/file-title, [data-uri^="file:"], [data-uri^="vscode-"], a.inline-pill[href^="file:"], a.inline-pill[href^="vscode-"], [data-testid="conversation-row-sidebar"] a[href^="/c/"], [data-testid="conversation-row-sidebar"] span.truncate, [data-testid="conversation-row-history"] a[href^="/c/"], [data-testid="conversation-row-history"] span.truncate, [data-testid^="conversation-group-"], [data-testid^="conversation-project-"], [data-testid^="sidebar-agent-row-"] span.truncate, [data-testid="sidebar-agent-hover-card-title"], [data-testid="coordinator-hover-card-title"], [data-testid="coordinator-card-title"], [data-testid="coordinator-card-latest-line"], [data-testid="context-provider-hover-card-title"], [data-testid="ask-question-header-text"], [data-testid="ask-question-option-text"], [data-testid="doc-row-title"], [data-testid="side-question-followup-user"], [data-testid="comment-card-text"], [data-testid="automation-name"], [data-testid="automation-instructions-text"], [data-testid="automation-command-text"], [data-testid="dynamic-oauth-callback-uri"], [data-testid="live-browser-tab-address"], [data-testid="workspace-trust-folder"], [data-testid="computer-confirmation-agent"], [data-testid="computer-confirmation-message"], [data-testid="computer-app-policy-message"], [data-testid="step-plan-item"], [data-testid="live-transcript"], [data-testid="voice-transcript-summary-lead"], [data-testid="voice-transcript-summary-point"], [data-testid="project-header"] span.truncate, [data-testid^="credential-row-"] [data-testid="credential-scope-display"], [data-testid="credential-host-chips"], [data-testid="chat-credential-card-hosts"], [data-testid="chat-mention-chip"], [data-testid^="chat-mention-option-"], [data-testid="session-speaker-label"], [data-testid="session-ref-title"], [data-testid="sidebar-agent-row-summary"], [data-testid="sidebar-agent-row-provisioning-status"], [data-testid="conversation-hover-card-machine-name"], [data-testid="mobile-deployment-name"], [data-testid="breadcrumb-collapsible-label"], [data-testid="side-question-tab-header-name"], [data-testid="subagent-tab-header-title"], [data-testid="branch-pill-label"], [data-testid="branch-repo-label"], [data-testid="file-title-name"], [data-testid="builtin-browser-download-dir-value"], [data-testid="webview-download-filename"], [data-testid="background-task-command"], [data-testid="ssh-host-label"], [data-testid="ssh-config-file-name"], [data-testid="sidebar-agent-row-trailing"], [data-testid="sidebar-wsl-label"], [data-testid="credential-scope-display"], [data-testid="computer-app-policy-path"], [data-testid="computer-app-policy-signer"], [data-testid="configure-branches-folder-label"], [data-testid="custom-mcp-server-name"], [data-testid="custom-mcp-server-url"], [data-testid="custom-mcp-server-url-readonly"], [data-testid="custom-mcp-server-client-id"], [data-testid="custom-mcp-server-client-secret"], [data-testid="permission-upload-file-label"], [data-testid="permission-upload-file-path"], [data-testid="permission-upload-file-stem"], [data-testid="permission-upload-file-tail"], [data-testid="rc-pairing-code"], [data-testid^="rc-device-row-"], [data-testid="chat-composer-context-folder"], [data-testid="chat-composer-zipping-folder"], [data-testid="declared-permissions-arg-folder"], [data-testid="external-link-confirm-uri"], [data-testid="coordinator-settings-name"], [data-testid="mobile-plugin-view-title"], [data-testid="new-sidecar-name"], [data-testid="new-sidecar-project"], [data-testid="custom-view-pane-title"], [data-testid="plugin-view-title-bar-title"], [data-testid="voice-picker-name"], [data-testid="voice-settings-name"], [data-testid="bottom-terminal-panel-title"], [data-testid="url-security-host"], [data-testid="csv-scroll-viewport"], #ag-live-metrics-pill, .ag-live-metrics-pill, [data-ag-metrics-pill], #ag-live-metrics-tooltip, [data-ag-no-i18n], [data-ag-plugin-ui], [data-ag-sb-ui], [data-ag-quota-ui], .msg-body, #raw, [data-testid="swarm-raw"], #swarm-title';

  const TEXT_IMMUTABLE_EXCLUDE_SELECTOR =
    'textarea, input, [contenteditable="true"], [data-testid="conversation-navigator-turn"], ' +
    CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR;

  const SKIP_ARIA_LABEL_VALUES = new Set(['Cancel']);
  const MENU_SCOPED_SHORT_WORDS = new Set(['file', 'zoom']);

  function buildDictIndex(rawDict) {
    const exact = new Map();
    const lower = new Map();
    if (!rawDict || typeof rawDict !== 'object') return { exact, lower };

    const addEntries = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      for (const [k, v] of Object.entries(obj)) {
        if (!k || k.startsWith('_')) continue;
        if (k === 'exact' && v && typeof v === 'object' && !Array.isArray(v)) {
          addEntries(v);
          continue;
        }
        if (typeof v !== 'string') continue;
        exact.set(k, v);
        const low = k.toLowerCase();
        if (!lower.has(low)) lower.set(low, v);
      }
    };

    addEntries(rawDict);
    return { exact, lower };
  }

  function dictLookup(dictIndex, key, allowLowerFallback) {
    if (!dictIndex || !key) return undefined;
    const hit = dictIndex.exact.get(key);
    if (typeof hit === 'string') return hit;
    if (allowLowerFallback && key.length >= 2) {
      const lowHit = dictIndex.lower.get(key.toLowerCase());
      if (typeof lowHit === 'string') return lowHit;
    }
    return undefined;
  }

  const RE_HAS_CJK = /[\u4e00-\u9fa5]/;
  const RE_HAS_ALPHA = /[a-zA-Z]/;
  const RE_REL_TIME = /^(\d+)\s*(s|sec|secs|m|min|mins|h|hr|hrs|d|w|mo|y|yr|yrs)\s+ago$/i;
  const REL_UNIT_MAP = {
    s: '秒',
    sec: '秒',
    secs: '秒',
    m: '分钟',
    min: '分钟',
    mins: '分钟',
    h: '小时',
    hr: '小时',
    hrs: '小时',
    d: '天',
    w: '周',
    mo: '个月',
    y: '年',
    yr: '年',
    yrs: '年'
  };
  const UNIT_MAP_SHORT = { s: '秒', m: '分钟', h: '小时', d: '天', w: '周', mo: '个月', y: '年', yr: '年' };
  const NAMED_PERIOD_MAP = { weekly: '每周', daily: '每日', monthly: '每月' };
  const EFFORT_MAP = {
    minimal: '最低',
    low: '低',
    medium: '中',
    high: '高',
    extra: '超高',
    'extra high': '超高',
    xhigh: '超高',
    max: '最高'
  };

  const RE_PCT_LEFT = /^(<?\d+(?:\.\d+)?)%\s*left$/i;
  const RE_WINDOW_LIMIT_COMBINED = /^(\d+)\s*([smhd])\s+limit,\s*resets in\s+(.+)$/i;
  const RE_WINDOW_LIMIT = /^(\d+)\s*([smhd])\s+limit$/i;
  const RE_NAMED_LIMIT_RESETS = /^(Weekly|Daily|Monthly)\s+limit,\s*resets in\s+(.+)$/i;
  const RE_RESETS_IN = /^Resets in\s+(.+)$/i;
  const RE_FILES_CHANGED = /^(\d+)\s+files?\s+changed$/i;
  const RE_TOOLS = /^(\d+)\s+tools?$/i;
  const RE_ACTIVE_CONVS = /^(\d+)\s+active\s+conversations?$/i;
  const RE_ARCHIVED_CONVS = /^(\d+)\s+archived\s+conversations?$/i;
  const RE_PINNED_COUNT = /^(\d+)\s+pinned(?:\s+tabs?)?$/i;
  const RE_MODELS_SELECTED = /^(\d+)\s+models?\s+selected$/i;
  const RE_BROWSER_STEPS = /^(\d+)\s+browser\s+steps?$/i;
  const RE_ATTACHMENTS_COUNT = /^(\d+)\s+attachments?$/i;
  const RE_IMAGES_COUNT = /^(\d+)\s+images?$/i;
  const RE_COMMENTS_COUNT = /^(\d+)\s+comments?$/i;
  const RE_SUBAGENTS_COUNT = /^(\d+)\s+subagents?$/i;
  const RE_BG_TASKS_COUNT = /^(\d+)\s+background\s+tasks?$/i;
  const RE_WAITING_ON_YOU_COUNT = /^(\d+)\s+waiting\s+on\s+you$/i;
  const RE_UPDATES_COUNT = /^(\d+)\s+updates?$/i;
  const RE_PROJECTS_COUNT = /^(\d+)\s+projects?$/i;
  const RE_ACCOUNTS_COUNT = /^(\d+)\s+accounts?$/i;
  const RE_INSTALLED_COUNT = /^(\d+)\s+installed$/i;
  const RE_STEP_PLAN_CHIP =
    /^(\d+\/\d+)\s+steps?(?:\s*·\s*(\d+)\s+failed)?(?:\s*·\s*(\d+)\s+skipped)?(?:\.\s*(Show|Hide)\s+plan)?$/i;
  const RE_EPHEMERAL_SUMMARY =
    /^(Explored(?:\s+(?:\d+\s+)?(?:files?|artifacts?)(?:\s+and\s+(?:\d+\s+)?(?:files?|artifacts?))?)?|Ran\s+(?:\d+\s+)?commands?|Edited(?:\s+(?:\d+\s+)?(?:files?|artifacts?)(?:\s+and\s+(?:\d+\s+)?(?:files?|artifacts?))?)?)(?:,\s*(explored(?:\s+(?:\d+\s+)?(?:files?|artifacts?)(?:\s+and\s+(?:\d+\s+)?(?:files?|artifacts?))?)?|ran\s+(?:\d+\s+)?commands?|edited(?:\s+(?:\d+\s+)?(?:files?|artifacts?)(?:\s+and\s+(?:\d+\s+)?(?:files?|artifacts?))?)?))*$/i;
  const EPHEMERAL_CLAUSE_MAP = {
    explored: '已探索',
    'explored file': '已探索文件',
    'explored files': '已探索文件',
    'explored artifact': '已探索 Artifact',
    'explored artifacts': '已探索 Artifact',
    'explored file and artifact': '已探索文件与 Artifact',
    'explored files and artifact': '已探索文件与 Artifact',
    'explored file and artifacts': '已探索文件与 Artifact',
    'explored files and artifacts': '已探索文件与 Artifact',
    'ran command': '已运行命令',
    'ran commands': '已运行命令',
    edited: '已编辑',
    'edited file': '已编辑文件',
    'edited files': '已编辑文件',
    'edited artifact': '已编辑 Artifact',
    'edited artifacts': '已编辑 Artifact',
    'edited file and artifact': '已编辑文件与 Artifact',
    'edited files and artifact': '已编辑文件与 Artifact',
    'edited file and artifacts': '已编辑文件与 Artifact',
    'edited files and artifacts': '已编辑文件与 Artifact'
  };
  const RE_EPHEMERAL_COUNT_CLAUSE = /^(explored|edited|ran)\s+(\d+)\s+(files?|artifacts?|commands?)$/i;
  const RE_EPHEMERAL_ACTIVE = /^(Editing|Reading|Listing|Searching)\s+(.+)$/;
  const EPHEMERAL_VERB_MAP = {
    Editing: '正在编辑',
    Reading: '正在读取',
    Listing: '正在列出',
    Searching: '正在搜索'
  };
  const EPHEMERAL_NOUN_MAP = {
    file: '文件',
    files: '文件',
    artifact: 'Artifact',
    artifacts: 'Artifact',
    'file and artifact': '文件与 Artifact',
    'files and artifact': '文件与 Artifact',
    'file and artifacts': '文件与 Artifact',
    'files and artifacts': '文件与 Artifact'
  };
  const RE_RUNNING_CMD = /^Running\s+(?!commands?\b|processes\b|for\b|\(Dev\b)(.+)$/;
  const RE_RUNNING_FOR = /^Running\s+for\s+([<0-9smhd]+(?:\s+\d+[smhd])*)$/i;
  const RE_THOUGHT_FOR = /^Thought for\s+([<0-9smhd]+(?:\s+\d+[smhd])*)$/i;
  const RE_THINKING_FOR = /^Thinking for\s+([<0-9smhd]+(?:\s+\d+[smhd])*)$/i;
  const RE_WORKED_FOR_UPDATES = /^Worked for\s+([<0-9smhd\s]+?)\s*·\s*(\d+)\s+updates?$/i;
  const RE_WORKED_FOR = /^Worked for\s+([<0-9smhd]+(?:\s+\d+[smhd])*)$/i;
  const RE_EXITED_CODE_ONLY = /^Exited with code\s+(-?\d+)(\.)?$/i;
  const RE_SUMMARY_EXITED_CODE = /^([^\r\n]{1,220}?)\s*·\s*Exited with code\s+(-?\d+)$/;
  const RE_YOUR_PLAN = /^Your plan:\s*([^\r\n]{1,80})$/i;
  const RE_AVAILABLE_AI_CREDITS = /^Available AI Credits:\s*([^\r\n]{1,40})$/i;
  const RE_ORCHESTRATOR_MODEL = /^Orchestrator\s*\(([^)]+)\)$/i;
  const RE_MODEL_PERIOD_LIMIT =
    /^(Gemini\b[\w .+-]*?|Claude\b[\w .+-]*?|GPT\b[\w .+-]*?|Orchestrator\b[\w .+()-]*?)\s+(Weekly|Daily|Monthly)\s+Limit$/i;
  const RE_MODEL_EFFORT_LABEL =
    /^(Gemini\b[\w .+-]*?|Claude\b[\w .+-]*?|GPT\b[\w .+-]*?)\s+(?:\((Extra\s+High|Minimal|Low|Medium|High|Extra|XHigh|Max)\)|(Extra\s+High|Minimal|Low|Medium|High|Extra|XHigh|Max))$/i;
  const RE_USED_LIMIT = /^You have used (some|all|most) of your (weekly|5-hour|five-hour|daily) limit,?\s*it will fully refresh in (.*)\.?$/i;
  const RE_NOT_USED_LIMIT = /^You have not used any of your (weekly|5-hour|five-hour|daily) limit\.?$/i;
  const RE_QUOTA_RESET_SWITCH =
    /^Your quota for\s+(.+?)\s+will reset on\s+(.+?)\.\s*Switch to another available model to continue\.?$/i;
  const RE_QUOTA_REACHED_SWITCH =
    /^Your quota for\s+(.+?)\s+has been reached\.\s*Switch to another available model to continue\.?$/i;
  const RE_ARIA_BRANCH = /^Branch, current:\s*(.*)$/i;
  const RE_ARIA_PROJECT = /^Select project(?:, current)?:\s*(.*)$/i;
  const RE_ARIA_LOCATION = /^(?:Where the agent runs, current|Select location(?:, current)?):\s*(.*)$/i;
  const RE_ARIA_VERSION = /^Version\s+(\d+(?:\.\d+)+(?:-[0-9A-Za-z.-]+)?(?:\s*·\s*[^\r\n]{1,32})?)$/i;
  const RE_ARIA_MODEL = /^(?:Select model|Model(?:\s+selector)?)(?:,\s*current)?:\s*(.*)$/i;
  const RE_ARIA_PERM_SEL =
    /^(?:(?:Permission mode|Agent permissions preset)\s+selector(?:,\s*current)?|(?:Permission mode|Agent permissions preset),\s*current):\s*(.*)$/i;
  const RE_ARIA_PERM_FIXED =
    /^(?:Permission mode|Agent permissions preset):\s*(.+?)(?:\s*,\s*(.+?)|\s+\((cannot be changed[^)]*)\))?$/i;
  const RE_ARIA_TURN = /^(?:Conversation turn\s+(\d+)\s+by\s+(User|Agent|Assistant)|Turn\s+(\d+)\s+of\s+(\d+))$/i;
  const RE_ARIA_GOTO_TURN = /^Go to turn\s+(\d+)\s+of\s+(\d+)$/i;
  const RE_ARIA_LOAD_OLDER = /^(?:Load\s+(\d+)\s+older\s+turns?.*|(Load|No more) older messages,\s*showing\s+(\d+)\s+of\s+(\d+))$/i;
  const RE_EFFORT_SUFFIX =
    /^(.*?)\s*(?:\((Extra\s+High|Minimal|Low|Medium|High|Extra|XHigh|Max)(?:\s+thinking)?\)|\b(Extra\s+High|Minimal|Low|Medium|High|Extra|XHigh|Max))(?:\s*·\s*(.+))?\s*$/i;
  const RE_SEE_ALL = /^See all\s*\((\d+)\)$/i;
  const RE_SHOW_EARLIER_STEPS = /^Show\s+(\d+)\s+earlier\s+steps?$/i;
  const RE_SORT_FILTER_ACTIVE = /^Sort and filter conversations\s*\((\d+)\s+active\)$/i;
  const RE_STILL_THINKING_SEC = /^Still thinking,\s*(\d+)\s*seconds?$/i;
  const RE_OPENS_EXT_LINK = /^Opens\s+external\s+link:\s*(.+)$/i;

  function formatCompactDurationZh(str) {
    const s = String(str || '').trim();
    if (s === '<1m' || s === '< 1m') return '不到 1 分钟';
    return s
      .replace(/(\d+)\s*d\b/gi, '$1 天')
      .replace(/(\d+)\s*h\b/gi, '$1 小时')
      .replace(/(\d+)\s*m\b/gi, '$1 分钟')
      .replace(/(\d+)\s*s\b/gi, '$1 秒')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function formatStepPlanChipZh(m) {
    let out = m[1] + ' 步';
    if (m[2]) out += ' · ' + m[2] + ' 失败';
    if (m[3]) out += ' · ' + m[3] + ' 跳过';
    if (m[4]) out += '。' + (/^hide$/i.test(m[4]) ? '隐藏计划' : '显示计划');
    return out;
  }

  function translateEphemeralClause(clause) {
    const low = clause.trim().toLowerCase();
    if (EPHEMERAL_CLAUSE_MAP[low]) return EPHEMERAL_CLAUSE_MAP[low];
    const mCount = low.match(RE_EPHEMERAL_COUNT_CLAUSE);
    if (mCount) {
      const vMap = { explored: '已探索', edited: '已编辑', ran: '已运行' };
      const nMap = {
        file: '个文件',
        files: '个文件',
        artifact: '个 Artifact',
        artifacts: '个 Artifact',
        command: '条命令',
        commands: '条命令'
      };
      return vMap[mCount[1]] + ' ' + mCount[2] + ' ' + nMap[mCount[3]];
    }
    return clause.trim();
  }

  function isMenuShortWordAllowed(trimmed, options) {
    const core = String(trimmed || '')
      .replace(/(?:\.{1,3}|\u2026|[:\uFF1A])+$/, '')
      .trim()
      .toLowerCase();
    if (!MENU_SCOPED_SHORT_WORDS.has(core)) return true;
    return Boolean(options && options.allowMenuShortWord);
  }

  function preserveWhitespace(raw, translated) {
    if (translated === null || translated === undefined) return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const idx = raw.indexOf(trimmed);
    if (idx < 0) return translated;
    return raw.slice(0, idx) + translated + raw.slice(idx + trimmed.length);
  }

  function translateTrimmedText(trimmed, dictIndex, options) {
    if (!trimmed) return null;
    if (RE_HAS_CJK.test(trimmed)) return null;
    if (!RE_HAS_ALPHA.test(trimmed)) return null;
    if (!isMenuShortWordAllowed(trimmed, options)) return null;

    // 1. Exact lookup
    const exactHit = dictLookup(dictIndex, trimmed, false);
    if (typeof exactHit === 'string') return exactHit;

    // 2. Trailing punctuation strip & reattach ('.', ':', '...', '…')
    const punctMatch = trimmed.match(/^(.*?)(\.{3}|\u2026|:|\.)$/);
    if (punctMatch && punctMatch[1].trim()) {
      const base = punctMatch[1].trim();
      const punct = punctMatch[2];
      const baseHit = dictLookup(dictIndex, base, true);
      if (typeof baseHit === 'string') {
        if (punct === ':') return baseHit.endsWith('：') ? baseHit : baseHit + '：';
        if (punct === '.') return baseHit.endsWith('。') ? baseHit : baseHit + '。';
        return baseHit.endsWith('…') || baseHit.endsWith('...') ? baseHit : baseHit + '…';
      }
    }

    // 3. Case-insensitive lookup (>= 2 chars)
    const lowerHit = dictLookup(dictIndex, trimmed, true);
    if (typeof lowerHit === 'string') return lowerHit;

    // 4. Context-window / dynamic regex rules
    const mCtxCompact = trimmed.match(/^Context window about (\d+)% full, compacted since the last response$/i);
    if (mCtxCompact) return '上下文窗口已用约 ' + mCtxCompact[1] + '%（自上次回复后已压缩）';

    const mCtxFull = trimmed.match(/^Context window (\d+)% full$/i);
    if (mCtxFull) return '上下文窗口已用 ' + mCtxFull[1] + '%';

    const mCtxBar = trimmed.match(/^(\d+)% of the context window used$/i);
    if (mCtxBar) return '上下文窗口已使用 ' + mCtxBar[1] + '%';

    if (RE_PCT_LEFT.test(trimmed)) {
      return trimmed.replace(RE_PCT_LEFT, '$1% 剩余');
    }

    const mWinComb = trimmed.match(RE_WINDOW_LIMIT_COMBINED);
    if (mWinComb) {
      const u = UNIT_MAP_SHORT[mWinComb[2].toLowerCase()] || mWinComb[2];
      return mWinComb[1] + ' ' + u + '限额，' + formatCompactDurationZh(mWinComb[3]) + '后重置';
    }

    const mWin = trimmed.match(RE_WINDOW_LIMIT);
    if (mWin) {
      const u = UNIT_MAP_SHORT[mWin[2].toLowerCase()] || mWin[2];
      return mWin[1] + ' ' + u + '限额';
    }

    const mNamed = trimmed.match(RE_NAMED_LIMIT_RESETS);
    if (mNamed) {
      const pZh = NAMED_PERIOD_MAP[mNamed[1].toLowerCase()] || mNamed[1];
      return pZh + '限额，' + formatCompactDurationZh(mNamed[2]) + '后重置';
    }

    const mResets = trimmed.match(RE_RESETS_IN);
    if (mResets) {
      return formatCompactDurationZh(mResets[1]) + '后重置';
    }

    const mRel = trimmed.match(RE_REL_TIME);
    if (mRel) {
      const unit = REL_UNIT_MAP[mRel[2].toLowerCase()] || mRel[2];
      return mRel[1] + ' ' + unit + '前';
    }

    const mStepPlan = trimmed.match(RE_STEP_PLAN_CHIP);
    if (mStepPlan) return formatStepPlanChipZh(mStepPlan);

    if (RE_EPHEMERAL_SUMMARY.test(trimmed)) {
      return trimmed.split(/,\s*/).map((part) => translateEphemeralClause(part)).join('、');
    }

    if (!(options && options.inHeaderOrBreadcrumb)) {
      const mActive = trimmed.match(RE_EPHEMERAL_ACTIVE);
      if (mActive) {
        const noun = EPHEMERAL_NOUN_MAP[mActive[2].toLowerCase()];
        const verbZh = EPHEMERAL_VERB_MAP[mActive[1]];
        if (noun) {
          return /^[A-Za-z0-9]/.test(noun) ? verbZh + ' ' + noun : verbZh + noun;
        }
        return verbZh + ' ' + mActive[2];
      }
      if (RE_RUNNING_CMD.test(trimmed)) {
        return trimmed.replace(RE_RUNNING_CMD, (_, cmd) => '正在运行 ' + cmd);
      }
    }

    if (RE_RUNNING_FOR.test(trimmed)) return trimmed.replace(RE_RUNNING_FOR, '已运行 $1');
    if (RE_THOUGHT_FOR.test(trimmed)) return trimmed.replace(RE_THOUGHT_FOR, '已思考 $1');
    if (RE_THINKING_FOR.test(trimmed)) return trimmed.replace(RE_THINKING_FOR, '已思考 $1');
    if (RE_WORKED_FOR_UPDATES.test(trimmed)) {
      return trimmed.replace(RE_WORKED_FOR_UPDATES, (_, dur, cnt) => '已工作 ' + dur.trim() + ' · ' + cnt + ' 条进展');
    }
    if (RE_WORKED_FOR.test(trimmed)) return trimmed.replace(RE_WORKED_FOR, '已工作 $1');
    if (RE_FILES_CHANGED.test(trimmed)) return trimmed.replace(RE_FILES_CHANGED, '$1 个文件变更');
    if (RE_TOOLS.test(trimmed)) return trimmed.replace(RE_TOOLS, '$1 个工具');
    if (RE_ACTIVE_CONVS.test(trimmed)) return trimmed.replace(RE_ACTIVE_CONVS, '$1 个进行中的对话');
    if (RE_ARCHIVED_CONVS.test(trimmed)) return trimmed.replace(RE_ARCHIVED_CONVS, '$1 个已归档对话');
    if (RE_PINNED_COUNT.test(trimmed)) return trimmed.replace(RE_PINNED_COUNT, '$1 个已固定标签页');
    if (RE_MODELS_SELECTED.test(trimmed)) return trimmed.replace(RE_MODELS_SELECTED, '已选择 $1 个模型');
    if (RE_BROWSER_STEPS.test(trimmed)) return trimmed.replace(RE_BROWSER_STEPS, '$1 个浏览器步骤');
    if (RE_ATTACHMENTS_COUNT.test(trimmed)) return trimmed.replace(RE_ATTACHMENTS_COUNT, '$1 个附件');
    if (RE_IMAGES_COUNT.test(trimmed)) return trimmed.replace(RE_IMAGES_COUNT, '$1 张图片');
    if (RE_COMMENTS_COUNT.test(trimmed)) return trimmed.replace(RE_COMMENTS_COUNT, '$1 条评论');
    if (RE_SUBAGENTS_COUNT.test(trimmed)) return trimmed.replace(RE_SUBAGENTS_COUNT, '$1 个子 Agent');
    if (RE_BG_TASKS_COUNT.test(trimmed)) return trimmed.replace(RE_BG_TASKS_COUNT, '$1 个后台任务');
    if (RE_WAITING_ON_YOU_COUNT.test(trimmed)) return trimmed.replace(RE_WAITING_ON_YOU_COUNT, '$1 项等待您处理');
    if (RE_UPDATES_COUNT.test(trimmed)) return trimmed.replace(RE_UPDATES_COUNT, '$1 条进展');
    if (RE_PROJECTS_COUNT.test(trimmed)) return trimmed.replace(RE_PROJECTS_COUNT, '$1 个项目');
    if (RE_ACCOUNTS_COUNT.test(trimmed)) return trimmed.replace(RE_ACCOUNTS_COUNT, '$1 个账号');
    if (RE_INSTALLED_COUNT.test(trimmed)) return trimmed.replace(RE_INSTALLED_COUNT, '已安装 $1 项');
    if (RE_SEE_ALL.test(trimmed)) return trimmed.replace(RE_SEE_ALL, '查看全部 ($1)');
    if (RE_SHOW_EARLIER_STEPS.test(trimmed)) return trimmed.replace(RE_SHOW_EARLIER_STEPS, '展开前 $1 个步骤');
    if (RE_SORT_FILTER_ACTIVE.test(trimmed)) return trimmed.replace(RE_SORT_FILTER_ACTIVE, '排序与筛选对话（已启用 $1 项）');
    if (RE_STILL_THINKING_SEC.test(trimmed)) return trimmed.replace(RE_STILL_THINKING_SEC, '仍在思考（$1 秒）');

    const mExitOnly = trimmed.match(RE_EXITED_CODE_ONLY);
    if (mExitOnly) {
      return '已退出，退出码 ' + mExitOnly[1] + (mExitOnly[2] ? '。' : '');
    }
    const mSumExit = trimmed.match(RE_SUMMARY_EXITED_CODE);
    if (mSumExit) {
      return mSumExit[1].trim() + ' · 退出码 ' + mSumExit[2];
    }

    const mYourPlan = trimmed.match(RE_YOUR_PLAN);
    if (mYourPlan) return '当前套餐：' + mYourPlan[1].trim();

    const mAvailCred = trimmed.match(RE_AVAILABLE_AI_CREDITS);
    if (mAvailCred) return '可用 AI 点数：' + mAvailCred[1].trim();

    if (RE_ORCHESTRATOR_MODEL.test(trimmed)) {
      return trimmed.replace(RE_ORCHESTRATOR_MODEL, '编排器 ($1)');
    }

    const mPeriodLim = trimmed.match(RE_MODEL_PERIOD_LIMIT);
    if (mPeriodLim) {
      const pZh = NAMED_PERIOD_MAP[mPeriodLim[2].toLowerCase()] || mPeriodLim[2];
      return mPeriodLim[1].trim() + ' ' + pZh + '限额';
    }

    const mModEff = trimmed.match(RE_MODEL_EFFORT_LABEL);
    if (mModEff) {
      if (mModEff[2]) {
        const effZh = EFFORT_MAP[mModEff[2].replace(/\s+/g, ' ').toLowerCase()] || mModEff[2];
        return mModEff[1].trim() + ' (' + effZh + ')';
      }
      if (mModEff[3] && options && options.allowEffortSuffix) {
        const effZh = EFFORT_MAP[mModEff[3].replace(/\s+/g, ' ').toLowerCase()] || mModEff[3];
        return mModEff[1].trim() + ' · ' + effZh;
      }
    }

    const mUsed = trimmed.match(RE_USED_LIMIT);
    if (mUsed) {
      const degreeMap = { some: '部分', all: '全部', most: '大部分' };
      const typeMap = { weekly: '每周', '5-hour': '5 小时', 'five-hour': '5 小时', daily: '每日' };
      const degree = degreeMap[mUsed[1].toLowerCase()] || mUsed[1];
      const type = typeMap[mUsed[2].toLowerCase()] || mUsed[2];
      const timeStr = mUsed[3]
        .replace(/\.$/, '')
        .replace(/less than a minute/gi, '不到 1 分钟')
        .replace(/(\d+)\s*(?:days?|d)\b/gi, '$1 天')
        .replace(/(\d+)\s*(?:hours?|hrs?|h)\b/gi, '$1 小时')
        .replace(/(\d+)\s*(?:minutes?|mins?|m)\b/gi, '$1 分钟')
        .replace(/(\d+)\s*(?:seconds?|secs?|s)\b/gi, '$1 秒')
        .replace(/,\s*/g, ' ')
        .trim();
      return '您已消耗' + degree + type + '额度，将在 ' + timeStr + ' 后完全重置。';
    }

    const mNotUsed = trimmed.match(RE_NOT_USED_LIMIT);
    if (mNotUsed) {
      const typeMap = { weekly: '每周', '5-hour': '5 小时', 'five-hour': '5 小时', daily: '每日' };
      const type = typeMap[mNotUsed[1].toLowerCase()] || mNotUsed[1];
      return '您尚未消耗任何' + type + '额度。';
    }

    if (RE_QUOTA_RESET_SWITCH.test(trimmed)) {
      return trimmed.replace(
        RE_QUOTA_RESET_SWITCH,
        (_, m, dt) =>
          '您的 ' +
          (dictLookup(dictIndex, m.trim(), false) || m.trim()) +
          ' 配额将于 ' +
          dt +
          ' 重置，请切换至其他可用模型以继续。'
      );
    }

    if (RE_QUOTA_REACHED_SWITCH.test(trimmed)) {
      return trimmed.replace(
        RE_QUOTA_REACHED_SWITCH,
        (_, m) => '您的 ' + (dictLookup(dictIndex, m.trim(), false) || m.trim()) + ' 配额已用尽，请切换至其他可用模型以继续。'
      );
    }

    const mGoTurn = trimmed.match(RE_ARIA_GOTO_TURN);
    if (mGoTurn) return '跳转至第 ' + mGoTurn[1] + ' / ' + mGoTurn[2] + ' 轮对话';

    const mTurn = trimmed.match(RE_ARIA_TURN);
    if (mTurn) {
      if (mTurn[3] && mTurn[4]) return '第 ' + mTurn[3] + ' / ' + mTurn[4] + ' 轮对话';
      const roleZh = mTurn[2].toLowerCase() === 'user' ? '用户' : 'Agent';
      return '第 ' + mTurn[1] + ' 轮对话（' + roleZh + '）';
    }

    const mOlder = trimmed.match(RE_ARIA_LOAD_OLDER);
    if (mOlder) {
      if (mOlder[3] && mOlder[4]) {
        return (/^no/i.test(mOlder[2]) ? '没有更早的消息' : '加载更早的消息') + '（当前显示 ' + mOlder[3] + ' / ' + mOlder[4] + '）';
      }
      return '加载更早的 ' + mOlder[1] + ' 轮对话';
    }

    return null;
  }

  function translateText(raw, dictIndex, options) {
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const translated = translateTrimmedText(trimmed, dictIndex, options);
    if (translated === null || translated === trimmed) return null;
    return preserveWhitespace(raw, translated);
  }

  function translateAttr(raw, dictIndex, options) {
    if (!raw || typeof raw !== 'string') return null;
    const atrim = raw.trim();
    if (!atrim) return null;
    if (options && options.attrName === 'aria-label' && SKIP_ARIA_LABEL_VALUES.has(atrim)) {
      return null;
    }
    if (!isMenuShortWordAllowed(atrim, options)) return null;

    const directHit = dictLookup(dictIndex, atrim, false);
    if (typeof directHit === 'string') return directHit;

    const mModel = atrim.match(RE_ARIA_MODEL);
    if (mModel) {
      let mName = mModel[1].trim();
      if (mName === 'Select model' || mName === 'Select Model') return '模型，当前：选择模型';
      const directModelZh = dictLookup(dictIndex, mName, false) || translateTrimmedText(mName, dictIndex, { allowEffortSuffix: true });
      if (directModelZh) {
        mName = directModelZh;
      } else {
        const mEff = mName.match(RE_EFFORT_SUFFIX);
        if (mEff) {
          const effRaw = mEff[2] || mEff[3];
          const effZh = EFFORT_MAP[effRaw.replace(/\s+/g, ' ').toLowerCase()] || effRaw;
          const baseRaw = mEff[1].trim();
          const baseZh = dictLookup(dictIndex, baseRaw, false) || baseRaw;
          const ctxTail = mEff[4] ? ' · ' + mEff[4].trim() : '';
          mName = baseZh + (mEff[2] ? ' (' + effZh + ')' : ' · ' + effZh) + ctxTail;
        }
      }
      return '模型，当前：' + mName;
    }

    const lookupPerm = (s) => dictLookup(dictIndex, s, true) || s;
    const mPermSel = atrim.match(RE_ARIA_PERM_SEL);
    if (mPermSel) return '权限模式，当前：' + lookupPerm(mPermSel[1].trim());

    const mPermFixed = atrim.match(RE_ARIA_PERM_FIXED);
    if (mPermFixed) {
      const pMode = mPermFixed[1].trim();
      const rawNote = (mPermFixed[2] || mPermFixed[3] || '').trim();
      if (!rawNote) return '权限模式：' + lookupPerm(pMode);
      const mappedNote =
        rawNote.toLowerCase() === 'cannot be changed mid-conversation'
          ? '对话中途无法更改'
          : dictLookup(dictIndex, rawNote, true) || rawNote;
      return '权限模式：' + lookupPerm(pMode) + '（' + mappedNote + '）';
    }

    const mBranch = atrim.match(RE_ARIA_BRANCH);
    if (mBranch) {
      const bName = mBranch[1].trim();
      return '分支，当前：' + (bName === 'Select branch' ? '选择分支' : bName);
    }

    const mProj = atrim.match(RE_ARIA_PROJECT);
    if (mProj) {
      const pName = mProj[1].trim();
      return '选择项目，当前：' + (pName === 'No project' || pName === 'No Project' ? '未关联项目' : pName);
    }

    const mLoc = atrim.match(RE_ARIA_LOCATION);
    if (mLoc) {
      const locName = mLoc[1].trim();
      const mappedLoc =
        locName === 'This Computer' ? '本机' : locName === 'Remote' ? '远程' : dictLookup(dictIndex, locName, true) || locName;
      return 'Agent 运行位置，当前：' + mappedLoc;
    }

    const mVer = atrim.match(RE_ARIA_VERSION);
    if (mVer) return '版本 ' + mVer[1].trim();

    const mExtLink = atrim.match(RE_OPENS_EXT_LINK);
    if (mExtLink) return '打开外部链接：' + mExtLink[1].trim();

    return translateTrimmedText(atrim, dictIndex, options);
  }

  globalScope.__AG_WEB_CORE__ = Object.freeze({
    DEFAULT_SETTINGS,
    LIGHT_PRESETS,
    DARK_PRESETS,
    QUOTA_STYLES,
    BRIDGE_SYNTAX_VAR_MAP,
    BRIDGE_EXTENDED_SEED_TOKENS,
    BRIDGE_DARK_ONYX_BASE,
    BRIDGE_DARK_ONYX_STEPS,
    resolveThemeEntry,
    computeThemeVariables,
    buildBridgeCss,
    isAllowedWebHost,
    isHostNativeNonEnLocale,
    isHostNativeChineseLocale,
    CONTAINER_IMMUTABLE_EXCLUDE_SELECTOR,
    TEXT_IMMUTABLE_EXCLUDE_SELECTOR,
    SKIP_ARIA_LABEL_VALUES,
    MENU_SCOPED_SHORT_WORDS,
    buildDictIndex,
    translateText,
    translateAttr
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
