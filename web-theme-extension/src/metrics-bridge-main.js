  if (window.__AG_WEB_METRICS_BRIDGE_LOADED__) return;
  window.__AG_WEB_METRICS_BRIDGE_LOADED__ = true;

  const host = String(location.hostname || '').trim().toLowerCase();
  const isAllowed =
    host === 'antigravity.google.com' ||
    host === 'antigravity.static.usercontent.goog' ||
    host.endsWith('.antigravity.static.usercontent.goog');
  if (!isAllowed) return;

  const CASCADE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const RING_CIRCUM = 36.44;
  const SCAN_INTERVAL_MS = 1200;
  const HOVER_SHOW_MS = 220;
  const HOVER_HIDE_MS = 160;
  const BOTTOM_ROW_THRESHOLD_PX = 360;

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
    if (!ds) return { enabled: false, i18n: true };
    return {
      enabled: ds.agWebMetricsEnabled === '1',
      i18n: ds.agWebMetricsI18n !== '0' || isNativeZh
    };
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, String(v));
      }
    }
    return node;
  }

  let booted = false;
  let lastI18n = true;
  let cleanupFns = [];
  let prevRenderMetrics = null;
  let ownRenderMetrics = null;
  let payloadByCid = new Map();
  let requestedCids = new Set();
  let tooltipEl = null;
  let activePill = null;
  let pinnedPill = null;
  let showTimer = null;
  let hideTimer = null;
  let scanTimer = null;
  let onDocClick = null;
  let onDocKeyDown = null;
  let onVisibility = null;

  function clearShowTimer() {
    if (showTimer) {
      clearTimeout(showTimer);
      showTimer = null;
    }
  }

  function clearHideTimer() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function extractPathCascadeId() {
    const m = String(location.pathname || '').match(/\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    return m ? m[1].toLowerCase() : '';
  }

  function resolveBoxCascadeId(box, totalBoxes) {
    if (!box) return '';
    try {
      const sideContainer = box.closest
        ? box.closest('[data-testid="side-question-tab-content"], [data-testid="side-question-tab-composer"], [data-side-panel-composer], [data-media-drop-scope="subpane"]')
        : null;
      if (sideContainer) {
        const tabContent =
          (sideContainer.matches && sideContainer.matches('[data-testid="side-question-tab-content"], [data-media-drop-scope="subpane"]')
            ? sideContainer
            : sideContainer.closest && sideContainer.closest('[data-testid="side-question-tab-content"], [data-media-drop-scope="subpane"]')) ||
          sideContainer;
        const sideConv = tabContent?.querySelector
          ? tabContent.querySelector('[data-testid="side-question-tab-conversation"][data-cascade-id], [data-testid="subagent-tab-conversation"][data-cascade-id], [data-cascade-id]')
          : null;
        if (sideConv) {
          const sideCid = String(sideConv.getAttribute('data-cascade-id') || '').trim().toLowerCase();
          if (CASCADE_UUID_RE.test(sideCid)) return sideCid;
        }
      }

      const convView = box.closest ? box.closest('[data-testid="conversation-view"][data-cascade-id]') : null;
      if (convView) {
        const cid = String(convView.getAttribute('data-cascade-id') || '').trim().toLowerCase();
        if (CASCADE_UUID_RE.test(cid)) return cid;
      }

      const anyCidNode = box.closest ? box.closest('[data-cascade-id]') : null;
      if (anyCidNode) {
        const cid = String(anyCidNode.getAttribute('data-cascade-id') || '').trim().toLowerCase();
        if (CASCADE_UUID_RE.test(cid)) return cid;
      }

      if (totalBoxes === 1) {
        const pathCid = extractPathCascadeId();
        if (pathCid) return pathCid;
        const sp = new URLSearchParams(location.search || '');
        for (const key of ['focused', 'cascadeId']) {
          const val = String(sp.get(key) || '').trim().toLowerCase();
          if (CASCADE_UUID_RE.test(val)) return val;
        }
        const selected = document.querySelector('[data-testid="conversation-row-sidebar"][data-selected="true"][data-cascade-id]');
        if (selected) {
          const cid = String(selected.getAttribute('data-cascade-id') || '').trim().toLowerCase();
          if (CASCADE_UUID_RE.test(cid)) return cid;
        }
      }
    } catch {}
    return '';
  }

  function findFooterRow(box) {
    if (!box) return null;
    const directFooter = box.querySelector('.agy-composer-footer');
    if (directFooter && directFooter.children.length >= 2) {
      return directFooter;
    }
    const rows = box.querySelectorAll('div.flex.w-full.items-center.justify-between');
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      if (r.getAttribute('data-testid') === 'input-box-bottom-toolbar') continue;
      if (r.querySelector('[data-testid="model-selector-trigger"], [data-testid="send-button"]')) {
        return r;
      }
    }
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      if (r.getAttribute('data-testid') !== 'input-box-bottom-toolbar') return r;
    }
    return directFooter || null;
  }

  function renderPillContent(pill, payload) {
    const textEl = pill.querySelector('[data-ag-metrics-text="1"]');
    if (!textEl || !payload?.stats) return;
    const s = payload.stats;
    textEl.textContent = '';

    textEl.appendChild(document.createTextNode(`${s.displayTps}tok/s`));
    textEl.appendChild(el('span', 'ag-sep', '·'));
    textEl.appendChild(el('span', s.ctxClass || 'ag-ctx-ok', s.ctxRatioStr));

    const visualPct = s.ctxTokens > 0 && s.clampedPct < 5 ? 5 : s.clampedPct;
    const ringOffset = (RING_CIRCUM * (1 - visualPct / 100)).toFixed(2);
    const svg = svgEl('svg', {
      class: `ag-ctx-ring ag-ctx-ring-right ${s.ctxClass || 'ag-ctx-ok'}`,
      width: '13',
      height: '13',
      viewBox: '0 0 16 16',
      'aria-hidden': 'true'
    });
    svg.appendChild(
      svgEl('circle', {
        class: 'ag-ctx-ring-track',
        cx: '8',
        cy: '8',
        r: '5.8',
        fill: 'none',
        'stroke-width': '2.1'
      })
    );
    svg.appendChild(
      svgEl('circle', {
        class: 'ag-ctx-ring-fill',
        cx: '8',
        cy: '8',
        r: '5.8',
        fill: 'none',
        'stroke-width': '2.1',
        'stroke-linecap': 'round',
        'stroke-dasharray': String(RING_CIRCUM),
        'stroke-dashoffset': ringOffset,
        transform: 'rotate(-90 8 8)'
      })
    );
    textEl.appendChild(svg);
  }

  function makeLegendItem(swatchClass, labelText, valueText) {
    const item = el('span', 'ag-tt-leg-item');
    item.appendChild(el('i', `ag-tt-swatch ${swatchClass}`));
    item.appendChild(document.createTextNode(`${labelText} `));
    item.appendChild(el('b', '', valueText));
    return item;
  }

  function renderTooltipContent(tt, payload) {
    const s = payload?.stats;
    if (!tt || !s) return;
    tt.textContent = '';

    const isEn = Boolean(s.isEn);

    // 1. Context window section
    const ctxHdr = el('div', 'ag-tt-hdr');
    ctxHdr.appendChild(el('span', '', isEn ? 'Context Window' : '上下文窗口'));
    ctxHdr.appendChild(
      el(
        'span',
        `ag-tt-hdr-meta ag-tt-num-${s.ctxVolTier}`,
        isEn ? `${s.clampedPct}% used · ${s.ctxStr} / ${s.limitStr}` : `已用 ${s.clampedPct}% · ${s.ctxStr} / ${s.limitStr}`
      )
    );
    tt.appendChild(ctxHdr);

    const stack = el('div', 'ag-tt-ctx-stack');
    stack.setAttribute('role', 'img');
    const instrSeg = el('span', 'ag-tt-ctx-seg-instr');
    instrSeg.style.width = `${Number(s.instrBarPct || 0).toFixed(1)}%`;
    const convSeg = el('span', 'ag-tt-ctx-seg-conv');
    convSeg.style.width = `${Number(s.convBarPct || 0).toFixed(1)}%`;
    stack.appendChild(instrSeg);
    stack.appendChild(convSeg);
    tt.appendChild(stack);

    const legend = el('div', 'ag-tt-ctx-legend');
    if (s.hasBreakdown) {
      legend.appendChild(
        makeLegendItem('ag-tt-swatch-instr', isEn ? 'Instructions & tools' : '指令与工具', s.instrStr)
      );
      legend.appendChild(
        makeLegendItem('ag-tt-swatch-conv', isEn ? 'Conversation' : '对话上下文', s.convStr)
      );
      legend.appendChild(
        makeLegendItem('ag-tt-swatch-free', isEn ? 'Free' : '剩余可用', s.freeStr)
      );
    } else {
      legend.appendChild(
        makeLegendItem('ag-tt-swatch-conv', isEn ? 'Used' : '当前已用', s.ctxStr)
      );
      legend.appendChild(
        makeLegendItem('ag-tt-swatch-free', isEn ? 'Free' : '剩余可用', s.freeStr)
      );
    }
    tt.appendChild(legend);

    // 2. Cache & turn metrics section
    const turnHdr = el('div', 'ag-tt-hdr ag-tt-sec');
    turnHdr.appendChild(el('span', '', isEn ? 'Cache & Turn Metrics' : '缓存与轮次指标'));
    const turnUnitEn = s.isSubagentWakeTurns
      ? s.userStepsCount === 1
        ? 'wake'
        : 'wakes'
      : s.userStepsCount === 1
        ? 'turn'
        : 'turns';
    const turnUnitZh = s.isSubagentWakeTurns ? '次唤醒' : '轮提问';
    const turnLabelEn = s.isSubagentWakeTurns ? `Wake #${s.turnDisplayNum}` : `Turn #${s.turnDisplayNum}`;
    const turnLabelZh = s.isSubagentWakeTurns ? `第${s.turnDisplayNum}次唤醒` : `第${s.turnDisplayNum}轮`;
    turnHdr.appendChild(
      el(
        'span',
        'ag-tt-hdr-meta',
        isEn
          ? `${turnLabelEn} (${s.effectiveTurnSteps} ${s.effectiveTurnSteps === 1 ? 'step' : 'steps'}/${s.turnDurStr}) · ${s.userStepsCount} ${turnUnitEn}`
          : `${turnLabelZh} (${s.effectiveTurnSteps}步/${s.turnDurStr}) · 累计${s.userStepsCount}${turnUnitZh}`
      )
    );
    tt.appendChild(turnHdr);

    // Cache & Net Input row
    const cacheRow = el('div', 'ag-tt-row ag-tt-row-merged');
    cacheRow.appendChild(el('span', 'ag-tt-lbl', isEn ? 'Cache & Net Input' : '缓存与净增'));
    const cacheRight = el('span', 'ag-tt-compact-right');
    cacheRight.appendChild(
      el('span', 'ag-tt-val', isEn ? `+${s.effectiveTurnInStr}` : `净增 +${s.effectiveTurnInStr}`)
    );
    cacheRight.appendChild(
      el(
        'span',
        `ag-tt-cache-tag ag-cache-${s.lastCacheTier}`,
        isEn ? `Turn ${s.lastCacheRate}%` : `本轮 ${s.lastCacheRate}%`
      )
    );
    cacheRight.appendChild(el('span', 'ag-tt-lbl', isEn ? '· Avg' : '· 均缓'));
    cacheRight.appendChild(el('b', `ag-tt-num-${s.sessionCacheTier}`, `${s.sessionCacheRate}%`));
    cacheRow.appendChild(cacheRight);
    tt.appendChild(cacheRow);

    // Throughput row
    const tpsRow = el('div', 'ag-tt-row');
    tpsRow.appendChild(el('span', 'ag-tt-lbl', isEn ? 'Throughput' : '生成速度'));
    const streamPart = s.useStream
      ? isEn
        ? `Stream ${s.rawStreamTps.toFixed(1)} tok/s | `
        : `流式 ${s.rawStreamTps.toFixed(1)} tok/s | `
      : '';
    tpsRow.appendChild(
      el('span', 'ag-tt-val', `${streamPart}${isEn ? 'E2E' : '端到端'} ${s.e2eTps.toFixed(1)} tok/s`)
    );
    tt.appendChild(tpsRow);

    // Latency row
    const latRow = el('div', 'ag-tt-row');
    latRow.appendChild(el('span', 'ag-tt-lbl', isEn ? 'Latency' : '响应耗时'));
    const latText = s.useStream
      ? isEn
        ? `TTFT ${s.ttftSec.toFixed(2)}s | Stream ${s.streamSec.toFixed(2)}s | Total ${s.totDurSec.toFixed(2)}s`
        : `TTFT ${s.ttftSec.toFixed(2)}s | 流式 ${s.streamSec.toFixed(2)}s | 总计 ${s.totDurSec.toFixed(2)}s`
      : isEn
        ? `Wait ${s.ttftSec.toFixed(2)}s | Flush ${s.streamSec.toFixed(2)}s | Total ${s.totDurSec.toFixed(2)}s`
        : `等待 ${s.ttftSec.toFixed(2)}s | 刷出 ${s.streamSec.toFixed(2)}s | 总计 ${s.totDurSec.toFixed(2)}s`;
    latRow.appendChild(el('span', 'ag-tt-val', latText));
    tt.appendChild(latRow);

    // Output split row
    const outRow = el('div', 'ag-tt-row ag-tt-row-merged');
    outRow.appendChild(el('span', 'ag-tt-lbl', isEn ? 'Output Split' : '输出比例'));
    if (s.thinkUnreported) {
      const val = el('span', 'ag-tt-val', `${s.effectiveTurnOutStr} `);
      val.appendChild(el('span', 'ag-tt-lbl', isEn ? '(Think+Resp merged)' : '(接口合并计入思考链)'));
      outRow.appendChild(val);
    } else {
      const splitGroup = el('span', 'ag-tt-split-group');
      splitGroup.appendChild(
        el('span', 'ag-tt-split-ratio ag-tt-think-lbl', isEn ? `Think ${s.thinkRatioPct}%` : `思考链 ${s.thinkRatioPct}%`)
      );
      const track = el('span', 'ag-tt-split-track');
      const thinkFill = el('span', 'ag-tt-split-think');
      thinkFill.style.width = `${s.thinkRatioPct}%`;
      const respFill = el('span', 'ag-tt-split-resp');
      respFill.style.width = `${s.respRatioPct}%`;
      track.appendChild(thinkFill);
      track.appendChild(respFill);
      splitGroup.appendChild(track);
      splitGroup.appendChild(
        el('span', 'ag-tt-split-ratio ag-tt-resp-lbl', isEn ? `Resp ${s.respRatioPct}%` : `正文/工具 ${s.respRatioPct}%`)
      );
      outRow.appendChild(splitGroup);
    }
    tt.appendChild(outRow);
  }

  function ensureTooltip() {
    if (tooltipEl && tooltipEl.isConnected) return tooltipEl;
    const existing = document.getElementById('ag-live-metrics-tooltip');
    if (existing) existing.remove();
    const tt = el('div');
    tt.id = 'ag-live-metrics-tooltip';
    tt.setAttribute('data-ag-no-i18n', '1');
    tt.addEventListener('mouseenter', () => {
      clearHideTimer();
    });
    tt.addEventListener('mouseleave', () => {
      if (pinnedPill) return;
      scheduleHide();
    });
    (document.body || document.documentElement).appendChild(tt);
    tooltipEl = tt;
    return tt;
  }

  function hideTooltip(forceUnpin = false) {
    clearShowTimer();
    clearHideTimer();
    if (forceUnpin) pinnedPill = null;
    if (tooltipEl) {
      tooltipEl.removeAttribute('data-visible');
      tooltipEl.removeAttribute('data-pinned');
    }
    activePill = null;
  }

  function positionTooltip(tt, pill) {
    const rect = pill.getBoundingClientRect();
    const ttRect = tt.getBoundingClientRect();
    const w = ttRect.width || 350;
    const h = ttRect.height || 180;
    let top = rect.top - h - 8;
    if (top < 8) {
      top = Math.min(window.innerHeight - h - 8, rect.bottom + 8);
    }
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, rect.right - w));
    tt.style.top = `${Math.round(top)}px`;
    tt.style.left = `${Math.round(left)}px`;
  }

  function showTooltipForPill(pill) {
    const cid = String(pill?.dataset?.agCascadeId || '').trim().toLowerCase();
    const payload = payloadByCid.get(cid);
    if (!payload?.hasData || !payload?.stats) return;
    const tt = ensureTooltip();
    renderTooltipContent(tt, payload);
    activePill = pill;
    if (pinnedPill === pill) {
      tt.setAttribute('data-pinned', '1');
    } else {
      tt.removeAttribute('data-pinned');
    }
    tt.setAttribute('data-visible', '1');
    positionTooltip(tt, pill);
  }

  function scheduleHide() {
    clearHideTimer();
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (!pinnedPill) hideTooltip(false);
    }, HOVER_HIDE_MS);
  }

  function createPillElement() {
    const pill = el('button', 'ag-live-metrics-pill');
    pill.type = 'button';
    pill.setAttribute('data-ag-metrics-pill', '1');
    pill.setAttribute('data-ag-no-i18n', '1');
    pill.appendChild(el('span', 'ag-live-metrics-text'));
    pill.lastElementChild.setAttribute('data-ag-metrics-text', '1');

    pill.addEventListener('mouseenter', () => {
      clearHideTimer();
      if (pinnedPill && pinnedPill !== pill) return;
      clearShowTimer();
      showTimer = setTimeout(() => {
        showTimer = null;
        showTooltipForPill(pill);
      }, HOVER_SHOW_MS);
    });
    pill.addEventListener('mouseleave', () => {
      clearShowTimer();
      if (pinnedPill === pill) return;
      scheduleHide();
    });
    pill.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearShowTimer();
      clearHideTimer();
      if (pinnedPill === pill && tooltipEl?.getAttribute('data-visible') === '1') {
        hideTooltip(true);
        return;
      }
      pinnedPill = pill;
      showTooltipForPill(pill);
    });
    return pill;
  }

  function applyPayloadToMountedPills(cid, payload) {
    const pills = document.querySelectorAll('[data-ag-metrics-pill="1"]');
    for (let i = 0; i < pills.length; i++) {
      const pill = pills[i];
      if (String(pill.dataset.agCascadeId || '').trim().toLowerCase() !== cid) continue;
      const box = pill.closest('[id="antigravity.agentSidePanelInputBox"]');
      if (payload?.hasData && payload?.stats) {
        renderPillContent(pill, payload);
        pill.style.display = 'inline-flex';
        if (box) box.setAttribute('data-ag-pill-visible', '1');
        if (activePill === pill && tooltipEl?.getAttribute('data-visible') === '1') {
          renderTooltipContent(tooltipEl, payload);
          positionTooltip(tooltipEl, pill);
        }
      }
    }
  }

  function scanBoxesAndSync() {
    if (!booted || document.hidden) return;
    const boxes = document.querySelectorAll('[id="antigravity.agentSidePanelInputBox"]');
    const totalBoxes = boxes.length;
    const activeSet = new Set();
    const activeIds = [];
    const activeBoxSet = new Set(boxes);

    for (let i = 0; i < totalBoxes; i++) {
      const box = boxes[i];
      const bottomRow = findFooterRow(box);
      if (!bottomRow || !bottomRow.children[0]) continue;
      const cid = resolveBoxCascadeId(box, totalBoxes);
      if (cid && !activeSet.has(cid)) {
        activeSet.add(cid);
        activeIds.push(cid);
      }

      let pill = box.querySelector('[data-ag-metrics-pill="1"]');
      if (!pill) {
        pill = createPillElement();
      }
      const rightGroup = bottomRow.children[1] || bottomRow.children[0];
      const rowW = bottomRow.offsetWidth || 0;
      const useBottom = rowW > 0 && rowW < BOTTOM_ROW_THRESHOLD_PX;
      const rowMode = useBottom ? 'bottom' : 'middle';
      if (bottomRow.getAttribute('data-ag-row-mode') !== rowMode) {
        bottomRow.setAttribute('data-ag-row-mode', rowMode);
      }
      if (pill.getAttribute('data-ag-row-mode') !== rowMode) {
        pill.setAttribute('data-ag-row-mode', rowMode);
      }
      if (useBottom) {
        if (bottomRow.parentElement && (pill.parentElement !== bottomRow.parentElement || pill.previousElementSibling !== bottomRow)) {
          bottomRow.after(pill);
        }
      } else if (pill.parentElement !== rightGroup) {
        rightGroup.appendChild(pill);
      }

      pill.dataset.agCascadeId = cid;
      const payload = cid ? payloadByCid.get(cid) : null;
      if (payload?.hasData && payload?.stats) {
        renderPillContent(pill, payload);
        pill.style.display = 'inline-flex';
        box.setAttribute('data-ag-pill-visible', '1');
      } else {
        pill.style.display = 'none';
        box.removeAttribute('data-ag-pill-visible');
      }
    }

    const allPills = document.querySelectorAll('[data-ag-metrics-pill="1"]');
    for (let i = 0; i < allPills.length; i++) {
      const p = allPills[i];
      const ownerBox = p.closest('[id="antigravity.agentSidePanelInputBox"]');
      if (!ownerBox || !activeBoxSet.has(ownerBox)) {
        if (pinnedPill === p) hideTooltip(true);
        p.remove();
      }
    }

    window.__ag_watched_cascade_ids = activeIds;
    window.__ag_watched_cascade_id = activeIds[0] || '';

    for (const prevCid of Array.from(requestedCids)) {
      if (!activeSet.has(prevCid)) requestedCids.delete(prevCid);
    }

    for (let i = 0; i < activeIds.length; i++) {
      const cid = activeIds[i];
      if (!requestedCids.has(cid) && typeof window.__ag_render_metrics === 'function') {
        requestedCids.add(cid);
        window.__ag_render_metrics({ cascadeId: cid, hasData: false, dbFound: false });
      }
    }
  }

  function teardown() {
    if (!booted) return;
    booted = false;
    if (scanTimer) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
    hideTooltip(true);
    if (onDocClick) {
      document.removeEventListener('click', onDocClick);
      onDocClick = null;
    }
    if (onDocKeyDown) {
      document.removeEventListener('keydown', onDocKeyDown);
      onDocKeyDown = null;
    }
    if (onVisibility) {
      document.removeEventListener('visibilitychange', onVisibility);
      onVisibility = null;
    }

    for (let i = 0; i < cleanupFns.length; i++) {
      try {
        cleanupFns[i]();
      } catch {}
    }
    cleanupFns = [];

    if (window.__ag_render_metrics === ownRenderMetrics) {
      if (prevRenderMetrics) {
        window.__ag_render_metrics = prevRenderMetrics;
      } else {
        try {
          delete window.__ag_render_metrics;
        } catch {
          window.__ag_render_metrics = null;
        }
      }
    }
    prevRenderMetrics = null;
    ownRenderMetrics = null;

    document.querySelectorAll('[data-ag-metrics-pill="1"]').forEach((p) => p.remove());
    document.querySelectorAll('[data-ag-pill-visible]').forEach((b) => b.removeAttribute('data-ag-pill-visible'));
    document.querySelectorAll('[data-ag-row-mode]').forEach((r) => r.removeAttribute('data-ag-row-mode'));
    tooltipEl?.remove();
    tooltipEl = null;

    if (document.documentElement) {
      document.documentElement.removeAttribute('data-ag-metrics-active');
      document.documentElement.removeAttribute('data-ag-metrics-official-btn');
    }

    payloadByCid.clear();
    requestedCids.clear();
    delete window.__ag_watched_cascade_ids;
    delete window.__ag_watched_cascade_id;
  }

  function boot(cfg) {
    if (booted) teardown();
    booted = true;
    lastI18n = cfg.i18n;
    cleanupFns = [];
    payloadByCid = new Map();
    requestedCids = new Set();

    if (document.documentElement) {
      document.documentElement.setAttribute('data-ag-metrics-active', '1');
      document.documentElement.setAttribute('data-ag-metrics-official-btn', '1');
    }

    prevRenderMetrics = typeof window.__ag_render_metrics === 'function' ? window.__ag_render_metrics : null;
    ownRenderMetrics = (payload) => {
      if (!booted || !payload || typeof payload !== 'object') return;
      const cid = String(payload.cascadeId || '').trim().toLowerCase();
      if (!CASCADE_UUID_RE.test(cid)) return;
      if (payload.hasData && payload.stats) {
        payloadByCid.set(cid, payload);
        applyPayloadToMountedPills(cid, payload);
      }
    };
    window.__ag_render_metrics = ownRenderMetrics;

    const ctx = {
      allowSubframe: true,
      config: {
        enabled: true,
        installedLocale: cfg.i18n ? 'zh-CN' : 'en',
        metricsMode: 'compact',
        contextLimit: 256000
      },
      modules: {
        metrics: true,
        i18n: cfg.i18n
      },
      onCleanup(fn) {
        if (typeof fn === 'function') cleanupFns.push(fn);
      }
    };
    __agBootWebRemoteMetrics(ctx);

    onDocClick = (e) => {
      if (!pinnedPill) return;
      const t = e.target;
      if (t && (pinnedPill.contains(t) || tooltipEl?.contains(t))) return;
      hideTooltip(true);
    };
    onDocKeyDown = (e) => {
      if (e.key === 'Escape' && tooltipEl?.getAttribute('data-visible') === '1') {
        hideTooltip(true);
      }
    };
    onVisibility = () => {
      if (!document.hidden) scanBoxesAndSync();
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onDocKeyDown);
    document.addEventListener('visibilitychange', onVisibility);

    scanBoxesAndSync();
    scanTimer = setInterval(scanBoxesAndSync, SCAN_INTERVAL_MS);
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
    }
  }

  document.addEventListener('ag-web-metrics-sync', sync);
  sync();
