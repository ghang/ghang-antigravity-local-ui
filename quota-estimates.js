/**
 * ghang-antigravity-local-ui — Optional user/custom.js module (quota-estimates)
 *
 * 按登录账户 accountKey 隔离校准「预计等效 xk/M」与 #ag-quota-est-popover 详卡。
 * 通过 window.__agQuotaBarHooks 与 quota-bar.js 解耦挂接。
 * 说明：需配合本地配额账本 / 守护进程 `__agSyncQuotaEstimates` 后端或预置校准数据使用；
 *       若未接入后端且当前账户无预置数据时，自动保持静默，不展示「待校准」。
 */
((ctx) => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.top !== window) return;
  if (window.location && String(window.location.protocol || '').startsWith('plugin:')) return;
  if (ctx?.config?.enabled === false) return;

  const TOOLTIP_ID = 'ag-quota-tooltip';
  const EST_POPOVER_ID = 'ag-quota-est-popover';

  /* QUOTA_ESTIMATES_START */
  const QUOTA_BUDGET_ESTIMATES = {
    "schemaVersion": 2,
    "updatedAt": null,
    "accounts": {}
  };
  /* QUOTA_ESTIMATES_END */

  const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  function utf8EncodeBytes(str) {
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(String(str ?? ''));
    }
    const raw = unescape(encodeURIComponent(String(str ?? '')));
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
    return out;
  }

  function sha256Hex(str) {
    const src = utf8EncodeBytes(str);
    const bitLen = src.length * 8;
    const rem = (src.length + 9) % 64;
    const padLen = src.length + 9 + (rem === 0 ? 0 : 64 - rem);
    const buf = new Uint8Array(padLen);
    buf.set(src);
    buf[src.length] = 0x80;
    const hiLen = Math.floor(bitLen / 0x100000000) >>> 0;
    const loLen = bitLen >>> 0;
    buf[padLen - 8] = (hiLen >>> 24) & 0xff;
    buf[padLen - 7] = (hiLen >>> 16) & 0xff;
    buf[padLen - 6] = (hiLen >>> 8) & 0xff;
    buf[padLen - 5] = hiLen & 0xff;
    buf[padLen - 4] = (loLen >>> 24) & 0xff;
    buf[padLen - 3] = (loLen >>> 16) & 0xff;
    buf[padLen - 2] = (loLen >>> 8) & 0xff;
    buf[padLen - 1] = loLen & 0xff;

    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;

    const w = new Int32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));

    for (let offset = 0; offset < padLen; offset += 64) {
      for (let i = 0; i < 16; i += 1) {
        const j = offset + i * 4;
        w[i] = (buf[j] << 24) | (buf[j + 1] << 16) | (buf[j + 2] << 8) | buf[j + 3];
      }
      for (let i = 16; i < 64; i += 1) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }

      let a = h0;
      let b = h1;
      let c = h2;
      let d = h3;
      let e = h4;
      let f = h5;
      let g = h6;
      let h = h7;

      for (let i = 0; i < 64; i += 1) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) | 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) | 0;

        h = g;
        g = f;
        f = e;
        e = (d + temp1) | 0;
        d = c;
        c = b;
        b = a;
        a = (temp1 + temp2) | 0;
      }

      h0 = (h0 + a) | 0;
      h1 = (h1 + b) | 0;
      h2 = (h2 + c) | 0;
      h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0;
      h5 = (h5 + f) | 0;
      h6 = (h6 + g) | 0;
      h7 = (h7 + h) | 0;
    }

    return [h0, h1, h2, h3, h4, h5, h6, h7]
      .map((x) => (x >>> 0).toString(16).padStart(8, '0'))
      .join('');
  }

  function maskEmail(email) {
    const raw = String(email || '').trim().toLowerCase();
    if (!raw) return '';
    const atIdx = raw.indexOf('@');
    if (atIdx <= 0) {
      return raw.length <= 2 ? '***' : `${raw.slice(0, 2)}***`;
    }
    const local = raw.slice(0, atIdx);
    const domain = raw.slice(atIdx + 1);
    const prefix = local.slice(0, Math.min(2, local.length));
    return `${prefix}***@${domain}`;
  }

  function normalizeAccountKeyInfo(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const src = raw.userStatus && typeof raw.userStatus === 'object' ? raw.userStatus : raw;
    const userObj = src.user && typeof src.user === 'object' ? src.user : src;
    const email = String(userObj.email || src.email || src.userEmail || src.accountEmail || '')
      .trim()
      .toLowerCase();
    const teamId = String(src.teamId || userObj.teamId || '').trim().toLowerCase();
    const rawTier = String(
      src.tierId || src.userTier?.id || src.planStatus?.planInfo?.planName || src.planName || src.tierLabel || 'default',
    )
      .trim()
      .toLowerCase();
    const tierId = rawTier.replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'default';
    const tierLabel = String(
      src.tierLabel || src.userTier?.name || src.planStatus?.planInfo?.planName || src.planName || '',
    ).trim();

    if (email) {
      const hashInput = teamId ? `${email}|team:${teamId}` : email;
      const accountId = `acct_${sha256Hex(hashInput).slice(0, 12)}`;
      return {
        accountKey: `${accountId}:${tierId}`,
        accountId,
        accountMask: maskEmail(email),
        tierId,
        tierLabel,
      };
    }

    const existingKey = String(src.accountKey || '').trim();
    const existingId = String(src.accountId || '').trim();
    if (existingKey || existingId) {
      const accountId = existingId || existingKey.split(':')[0];
      return {
        accountKey: existingKey || `${accountId}:${tierId}`,
        accountId,
        accountMask: String(src.accountMask || src.maskedEmail || '').trim(),
        tierId,
        tierLabel,
      };
    }

    return null;
  }

  function formatCompactTokens(tokens) {
    if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) return null;
    if (tokens >= 100000000000) return `${Math.round(tokens / 1000000000)}B`;
    if (tokens >= 10000000000) return `${Number((tokens / 1000000000).toFixed(1))}B`;
    if (tokens >= 1000000000) return `${Number((tokens / 1000000000).toFixed(2))}B`;
    if (tokens >= 100000000) return `${Math.round(tokens / 1000000)}M`;
    if (tokens >= 1000000) return `${Number((tokens / 1000000).toFixed(1))}M`;
    if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`;
    return `${Math.round(tokens)}`;
  }

  function resolveAccountEstimates(estimatesStore = QUOTA_BUDGET_ESTIMATES, accountKey = null) {
    if (!estimatesStore || typeof estimatesStore !== 'object') return null;
    if (accountKey) {
      return estimatesStore.accounts?.[accountKey] || null;
    }
    if (estimatesStore.buckets && !estimatesStore.accounts) {
      return estimatesStore;
    }
    return null;
  }

  function resolveBucketEstimate(bucket, group, estimates = QUOTA_BUDGET_ESTIMATES, accountKey = null) {
    const acctEst = resolveAccountEstimates(estimates, accountKey);
    if (!bucket || !acctEst || !acctEst.buckets) return null;
    const direct = acctEst.buckets[bucket.bucketId];
    const hasPositiveEstimate = (est) =>
      Boolean(
        est &&
          ((typeof est.weightedEqTokens === 'number' && est.weightedEqTokens > 0) ||
            (typeof est.totalTokens === 'number' && est.totalTokens > 0)),
      );
    if (hasPositiveEstimate(direct)) {
      return { ...direct, updatedAt: acctEst.updatedAt || estimates?.updatedAt || null };
    }

    const ratio = Number(acctEst.weeklyTo5hRatio) > 0 ? Number(acctEst.weeklyTo5hRatio) : 4;
    const win = String(bucket.window || '').trim().toLowerCase();
    const siblings = Array.isArray(group?.buckets) ? group.buckets : [];

    if (win === '5h') {
      const weekly = siblings.find((b) => String(b?.window || '').trim().toLowerCase() === 'weekly');
      const wkEst = weekly ? acctEst.buckets[weekly.bucketId] : null;
      if (hasPositiveEstimate(wkEst)) {
        return {
          totalTokens: wkEst.totalTokens ? Math.round(wkEst.totalTokens / ratio) : null,
          weightedEqTokens: wkEst.weightedEqTokens ? Math.round(wkEst.weightedEqTokens / ratio) : null,
          estimatedCalls: wkEst.estimatedCalls ? Math.round(wkEst.estimatedCalls / ratio) : null,
          cacheHitRate: wkEst.cacheHitRate ?? null,
          source: 'derived-from-weekly',
          updatedAt: acctEst.updatedAt || estimates?.updatedAt || null,
        };
      }
    } else if (win === 'weekly') {
      const fiveH = siblings.find((b) => String(b?.window || '').trim().toLowerCase() === '5h');
      const fiveHEst = fiveH ? acctEst.buckets[fiveH.bucketId] : null;
      if (hasPositiveEstimate(fiveHEst)) {
        return {
          totalTokens: fiveHEst.totalTokens ? Math.round(fiveHEst.totalTokens * ratio) : null,
          weightedEqTokens: fiveHEst.weightedEqTokens ? Math.round(fiveHEst.weightedEqTokens * ratio) : null,
          estimatedCalls: fiveHEst.estimatedCalls ? Math.round(fiveHEst.estimatedCalls * ratio) : null,
          cacheHitRate: fiveHEst.cacheHitRate ?? null,
          source: 'derived-from-5h',
          updatedAt: acctEst.updatedAt || estimates?.updatedAt || null,
        };
      }
    }

    return null;
  }

  function buildBucketEstimateDetail(bucket, group, estimates, account) {
    const accountKey = account?.accountKey || null;
    const est = resolveBucketEstimate(bucket, group, estimates, accountKey);
    const compactEq = est?.weightedEqTokens ? formatCompactTokens(est.weightedEqTokens) : null;
    const compactRaw = est?.totalTokens ? formatCompactTokens(est.totalTokens) : null;

    let estimateText = '';
    let estimatePending = false;
    let detail = null;

    if (est && compactEq) {
      estimateText = `预计等效 ${compactEq}`;
      const rows = [];
      if (compactRaw) rows.push(['折合原始总额', `~${compactRaw}`]);
      if (typeof est.cacheHitRate === 'number' && Number.isFinite(est.cacheHitRate)) {
        rows.push(['当前缓存命中', `${(est.cacheHitRate * 100).toFixed(1)}%`]);
      }
      if (est.estimatedCalls) rows.push(['预计满额调用', `~${est.estimatedCalls} 次`]);
      if (est.sampleCount) {
        rows.push(['校准样本', `${est.sampleCount} 段`]);
      } else if (est.source === 'derived-from-weekly') {
        rows.push(['校准样本', '由周限额推算']);
      } else if (est.source === 'derived-from-5h') {
        rows.push(['校准样本', '由 5h 限额推算']);
      } else {
        rows.push(['校准样本', '历史基线']);
      }
      const upd = est.updatedAt || estimates?.updatedAt;
      if (upd) rows.push(['最近校准', String(upd).slice(0, 10)]);
      detail = {
        kind: 'weighted',
        heading: `${account?.tierLabel || account?.tierId || '加权等效'} · 满额约 ${compactEq}`,
        formula: 'in + 0.1×缓读 + 6×输出',
        rows,
      };
    } else if (est && compactRaw) {
      estimateText = `预计总额 ${compactRaw}`;
      const rows = [];
      if (typeof est.cacheHitRate === 'number' && Number.isFinite(est.cacheHitRate)) {
        rows.push(['当前缓存命中', `${(est.cacheHitRate * 100).toFixed(1)}%`]);
      }
      if (est.estimatedCalls) rows.push(['预计满额调用', `~${est.estimatedCalls} 次`]);
      if (est.sampleCount) rows.push(['校准样本', `${est.sampleCount} 段`]);
      const upd = est.updatedAt || estimates?.updatedAt;
      if (upd) rows.push(['最近校准', String(upd).slice(0, 10)]);
      detail = {
        kind: 'raw',
        heading: `预计总额 ${compactRaw}`,
        formula: '',
        rows,
      };
    } else if (accountKey) {
      estimateText = '待校准';
      estimatePending = true;
      const acctDesc = account?.tierLabel || account?.accountMask || accountKey;
      detail = {
        kind: 'pending',
        heading: `${acctDesc} · 待校准`,
        note: '当前账户该配额池尚未积累足够消耗样本，继续对话（消耗 ≥ 0.5%）后将按本账户实际消耗自动校准。',
        rows: [],
      };
    }

    return { estimateText, estimatePending, detail };
  }

  let disposed = false;
  let activeAccount = null;
  let lastSyncedSig = '';
  let quotaSyncSeq = 0;
  const liveEstimatesByAccount = {};
  const pendingQuotaSyncs = new Map();

  function ensureEstPopover() {
    let pop = document.getElementById(EST_POPOVER_ID);
    if (!pop) {
      pop = document.createElement('div');
      pop.id = EST_POPOVER_ID;
      pop.setAttribute('data-ag-quota-ui', '1');
      pop.setAttribute('data-visible', '0');
      document.body?.appendChild(pop);
    }
    return pop;
  }

  function hideEstPopover() {
    const pop = document.getElementById(EST_POPOVER_ID);
    if (pop) pop.setAttribute('data-visible', '0');
  }

  function showEstPopover(rowEl, detail) {
    if (disposed || !rowEl || !detail) return;
    const pop = ensureEstPopover();
    const formulaHtml = detail.formula ? `<div class="ag-qep-formula">${esc(detail.formula)}</div>` : '';
    const noteHtml = detail.note ? `<div class="ag-qep-note">${esc(detail.note)}</div>` : '';
    const rowsHtml =
      Array.isArray(detail.rows) && detail.rows.length > 0
        ? `<div class="ag-qep-rows">${detail.rows
            .map(
              ([k, v]) =>
                `<div class="ag-qep-row"><span class="ag-qep-k">${esc(k)}</span><span class="ag-qep-v">${esc(v)}</span></div>`,
            )
            .join('')}</div>`
        : '';

    pop.innerHTML = `<div class="ag-qep-hdr">${esc(detail.heading)}</div>${formulaHtml}${noteHtml}${rowsHtml}`;
    pop.setAttribute('data-visible', '1');

    const tip = document.getElementById(TOOLTIP_ID);
    const tipRect = tip ? tip.getBoundingClientRect() : rowEl.getBoundingClientRect();
    const rowRect = rowEl.getBoundingClientRect();
    const popW = pop.offsetWidth || 258;
    const popH = pop.offsetHeight || 110;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = tipRect.right + 8;
    let top = rowRect.top - 8;
    if (left + popW > vw - 8) {
      left = tipRect.left - popW - 8;
    }
    if (left < 8) {
      left = Math.max(8, Math.min(vw - popW - 8, rowRect.left));
      top = rowRect.top - popH - 6;
      if (top < 8) top = rowRect.bottom + 6;
    }

    left = Math.max(8, Math.min(vw - popW - 8, left));
    top = Math.max(8, Math.min(vh - popH - 8, top));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function toDaemonGroups(groups, rawGroups) {
    if (Array.isArray(rawGroups) && rawGroups.length > 0) return rawGroups;
    if (!Array.isArray(groups)) return [];
    return groups.map((g) => ({
      displayName: g.displayName || '',
      description: g.description || '',
      buckets: Array.isArray(g.buckets)
        ? g.buckets.map((b) => ({
            bucketId: b.bucketId || '',
            displayName: b.displayName || '',
            window: b.window || '',
            remaining:
              typeof b.remainingFraction === 'number' && Number.isFinite(b.remainingFraction)
                ? { case: 'remainingFraction', value: b.remainingFraction }
                : undefined,
            resetTime:
              typeof b.resetSec === 'number' && Number.isFinite(b.resetSec)
                ? { seconds: String(b.resetSec) }
                : undefined,
          }))
        : [],
    }));
  }

  function buildQuotaSyncSignature(account, groups) {
    const acctPart = account?.accountKey || 'anon';
    const bucketsPart = (Array.isArray(groups) ? groups : [])
      .flatMap((g) => g?.buckets || [])
      .map((b) => `${b?.bucketId || ''}:${b?.remaining?.value ?? ''}:${b?.resetTime?.seconds ?? ''}`)
      .join('|');
    return `${acctPart}::${bucketsPart}`;
  }

  function syncQuotaEstimatesToDaemon(account, groups) {
    if (disposed || !account?.accountKey || !Array.isArray(groups) || groups.length === 0) return;
    if (typeof window.__agSyncQuotaEstimates !== 'function') return;

    const sig = buildQuotaSyncSignature(account, groups);
    const hasLiveEntry = Boolean(liveEstimatesByAccount[account.accountKey]);
    if (sig === lastSyncedSig && hasLiveEntry) return;
    lastSyncedSig = sig;

    const reqId = `qs-${Date.now()}-${++quotaSyncSeq}`;
    const timer = setTimeout(() => {
      pendingQuotaSyncs.delete(reqId);
    }, 8000);
    pendingQuotaSyncs.set(reqId, { timer });
    try {
      const safeGroups = JSON.parse(
        JSON.stringify(groups, (k, v) => (typeof v === 'bigint' ? v.toString() : v)),
      );
      window.__agSyncQuotaEstimates(
        JSON.stringify({
          reqId,
          account,
          groups: safeGroups,
          nowSec: Math.floor(Date.now() / 1000),
        }),
      );
    } catch {
      clearTimeout(timer);
      pendingQuotaSyncs.delete(reqId);
    }
  }

  window.__ag_on_quota_estimates = (reqId, res) => {
    const entry = pendingQuotaSyncs.get(String(reqId || ''));
    if (entry) {
      pendingQuotaSyncs.delete(String(reqId || ''));
      clearTimeout(entry.timer);
    }
    if (disposed || !res || !res.ok) return;
    if (res.accountKey && res.accountEstimates) {
      liveEstimatesByAccount[res.accountKey] = res.accountEstimates;
      if (typeof window.__ag_rerender_quota_bar_fn === 'function') {
        try {
          window.__ag_rerender_quota_bar_fn();
        } catch {}
      }
    }
  };

  function getEffectiveEstimates() {
    return {
      schemaVersion: 2,
      updatedAt: QUOTA_BUDGET_ESTIMATES.updatedAt || null,
      accounts: {
        ...(QUOTA_BUDGET_ESTIMATES.accounts || {}),
        ...liveEstimatesByAccount,
      },
    };
  }

  function tierLabelMatchesAccount(shortTierLabel, acctInfo) {
    const short = String(shortTierLabel || '').trim().toLowerCase();
    if (!short) return true;
    const hay = `${acctInfo?.tierLabel || ''} ${acctInfo?.tierId || ''}`.toLowerCase();
    if (!hay.trim()) return false;
    if (short === 'ultra') return hay.includes('ultra');
    if (short === 'pro') return hay.includes('pro') && !hay.includes('ultra');
    if (short === 'free') return /(free|standard|individual)/.test(hay);
    return hay.includes(short);
  }

  window.__agQuotaBarHooks = {
    onQuotaUpdated({ account, rawAccountStatus, groups, rawGroups } = {}) {
      const prevKey = activeAccount?.accountKey || '';
      const nextFromRaw = normalizeAccountKeyInfo(rawAccountStatus || account);
      if (nextFromRaw) {
        activeAccount = nextFromRaw;
      } else if (activeAccount && account?.tierLabel && !tierLabelMatchesAccount(account.tierLabel, activeAccount)) {
        activeAccount = null;
      }
      const nextKey = activeAccount?.accountKey || '';
      if (((!prevKey && nextKey) || (nextKey && nextKey !== prevKey) || (prevKey && !nextKey)) && typeof window.__ag_rerender_quota_bar_fn === 'function') {
        try {
          window.__ag_rerender_quota_bar_fn();
        } catch {}
      }
      const daemonGroups = toDaemonGroups(groups, rawGroups);
      if (activeAccount && daemonGroups.length > 0) {
        syncQuotaEstimatesToDaemon(activeAccount, daemonGroups);
      }
    },

    decorateBucketRow(rowEl, info = {}) {
      if (disposed || !rowEl) return;
      const fromRaw = normalizeAccountKeyInfo(info.rawAccountStatus || info.account);
      let acct = fromRaw;
      if (!acct && activeAccount) {
        if (!info.account?.tierLabel || tierLabelMatchesAccount(info.account.tierLabel, activeAccount)) {
          acct = activeAccount;
        }
      }
      if (!acct) return;
      const effectiveEst = getEffectiveEstimates();
      const hasBackendOrData =
        typeof window.__agSyncQuotaEstimates === 'function' ||
        Boolean(resolveAccountEstimates(effectiveEst, acct.accountKey));
      if (!hasBackendOrData) return;
      const res = buildBucketEstimateDetail(info.bucket, info.group, effectiveEst, acct);
      if (!res || !res.estimateText) return;

      if (info.style === 'ring') {
        const metaEl = info.metaEl || rowEl;
        const line = document.createElement('div');
        line.className = 'ag-qt-est-ring-line';
        const estSpan = document.createElement('span');
        estSpan.className = 'ag-qt-est';
        if (res.estimatePending) estSpan.setAttribute('data-pending', '1');
        estSpan.textContent = res.estimateText;
        line.appendChild(estSpan);
        metaEl.appendChild(line);
        if (res.detail) {
          rowEl.setAttribute('data-has-tip', '1');
          rowEl.addEventListener('mouseenter', () => showEstPopover(rowEl, res.detail));
          rowEl.addEventListener('mouseleave', hideEstPopover);
        }
        return;
      }

      let resetEl = info.resetEl;
      if (!resetEl) {
        resetEl = document.createElement('div');
        resetEl.className = 'ag-qb-detail-reset';
        rowEl.appendChild(resetEl);
      } else if (resetEl.textContent) {
        const sep = document.createElement('span');
        sep.className = 'ag-qt-sep';
        sep.textContent = ' · ';
        resetEl.appendChild(sep);
      }
      const estSpan = document.createElement('span');
      estSpan.className = 'ag-qt-est';
      if (res.estimatePending) estSpan.setAttribute('data-pending', '1');
      estSpan.textContent = res.estimateText;
      resetEl.appendChild(estSpan);
      if (res.detail) {
        resetEl.setAttribute('data-has-tip', '1');
        resetEl.addEventListener('mouseenter', () => showEstPopover(resetEl, res.detail));
        resetEl.addEventListener('mouseleave', hideEstPopover);
      }
    },

    renderTooltipFooter(footEl, { actionsEl, closeTooltip, isZh, hasTokenTabBtn } = {}) {
      if (disposed || !footEl) return;
      const openTokenStatsFn =
        window.__ag_open_token_analytics_sidecar || window.__ag_open_token_analytics_tab || null;
      if (!hasTokenTabBtn && typeof openTokenStatsFn === 'function' && actionsEl) {
        const taBtn = document.createElement('button');
        taBtn.type = 'button';
        taBtn.className = 'ag-qb-link-btn';
        taBtn.setAttribute('data-ag-qb-token-btn', '1');
        taBtn.textContent = isZh ? '打开完整 Token 统计 →' : 'Token Analytics →';
        taBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (typeof closeTooltip === 'function') closeTooltip();
          try {
            const fn = window.__ag_open_token_analytics_sidecar || window.__ag_open_token_analytics_tab;
            fn?.();
          } catch {}
        });
        actionsEl.appendChild(taBtn);
      }
    },

    onTooltipClose() {
      hideEstPopover();
    },
  };

  if (typeof window.__ag_rerender_quota_bar_fn === 'function') {
    try {
      window.__ag_rerender_quota_bar_fn();
    } catch {}
  }

  const cleanup = () => {
    disposed = true;
    for (const entry of pendingQuotaSyncs.values()) {
      clearTimeout(entry.timer);
    }
    pendingQuotaSyncs.clear();
    hideEstPopover();
    document.getElementById(EST_POPOVER_ID)?.remove();
    try {
      delete window.__ag_on_quota_estimates;
      delete window.__agQuotaBarHooks;
    } catch {
      window.__ag_on_quota_estimates = null;
      window.__agQuotaBarHooks = null;
    }
  };

  if (typeof ctx?.onCleanup === 'function') {
    ctx.onCleanup(cleanup);
  } else if (Array.isArray(window.__ag_cleanup_fns)) {
    window.__ag_cleanup_fns.push(cleanup);
  }
})(typeof ctx !== 'undefined' ? ctx : undefined);
