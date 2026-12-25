# ghang-antigravity-local-ui

面向 [chuanban-antigravity-theme-patch](https://github.com/Anarcadia/chuanban-antigravity-theme-patch) 的**模块化 `user/` 层进阶 UI 增强套件**（Local-First UI Enhancements for Antigravity）。

> **说明**：基础左下角配额卡片与顶栏独立池胶囊（**纯手动点击刷新安全版**）已正式合入上游 `chuanban-antigravity-theme-patch >= v6.3.2`。升级到主仓 `v6.3.2+` 即可直接开箱使用内置配额卡片；本仓库现作为主仓的**模块化增量扩展与强化分支**继续维护。
>
> 全部模块均运行在主题补丁的 `user/custom.js` + `user/custom.css` 用户定制层，**零修改 `core/` 内核，不碰客户端 `.asar` 或二进制签名**，上游升级 `core/` 时自动保留、零冲突同步。

---

## v1.0.0 升级背景与重构目的

升级到 `v1.0.0`，核心是为了解决三个演进问题：

1. **适应 Antigravity `2.43+` 官方中文与船板 `v6.4.0` 新阶段**：官方客户端已原生内置 `chrome.i18n`（`7,577` 条 `zh-CN` 词条），上游 `chuanban-antigravity-theme-patch v6.4.0` 也已自动休眠 DOM 汉化观察器并退役重复的宿主主题插件。自研套件的重心随之从“补齐汉化”彻底转向**排版美化、高频态势感知与跨端体验一致**；本版同步完成官方中文语言识别、`Usage` 页拆分跳转、`__ag_open_token_analytics_sidecar` 联动及网页端官方中文自动休眠适配。
2. **桌面增强与网页版扩展统一收口为单一真源**：此前个人字体栈、分账户等效额度详卡与网页版 Chrome 扩展分散在私有目录与公共仓之间，既增加同步成本，也让外部用户难以复用。`v1.0.0` 将 **`codex-fonts`、`quota-estimates` 与 `web-theme-extension/` 全部收编进本仓库**，实现“一份源码同时覆盖桌面 App、Remote SSH 与网页端”。
3. **坚持零侵入与显式 Opt-in 边界**：默认安装依然只装零冲突的 `remote-metrics`；其余 3 个桌面模块均为按需选用（其中 `quota-estimates` 在未接入本地账本后端且无预置数据时自动静默，零干扰）；`web-theme-extension/` 不内置或再分发上游产物，外部用户通过 `--chuanban-dir` 按需引用上游 MIT 主题资产即可独立构建。

---

## 与主仓内置能力的定位分工

| 能力 / 模块 | 所属位置 | 默认状态 | 说明 |
|---|---|---|---|
| **基础配额卡片 + 顶栏胶囊（手动点击刷新版）** | 上游主仓 `>= v6.3.2` 内置 | `>= v6.3.7` 默认关闭，可在外观设置按需开启 | 零后台自动轮询、15s 冷却保护，含 `v6.3.2` 视觉细化（静息褪灰 + 悬浮棱镜扫绿） |
| **`remote-metrics`（Remote SSH 会话指标回退）** | 本仓库（默认模块） | **`install` 默认安装** | 主仓暂未覆盖的场景；仅在 Remote SSH 窗口 `dbFound: false` 时激活，零冲突纯增量叠加 |
| **`quota-bar-pro`（自动轮询强化版配额卡片）** | 本仓库（可选模块） | **Opt-in 按需安装** | 保留 60s 定时轮询 / 切窗 / 对话结束自动刷新；通过 `chuanban-quota-v2` 显式接管主仓内置卡片，兼容 `2.43+` 官方中文、`Usage` 页拆分与 `__ag_open_token_analytics_sidecar` |
| **`codex-fonts`（macOS Codex 字体栈）** | 本仓库（可选 CSS 模块） | **Opt-in 按需安装** | `SF Pro + PingFang SC + SF Mono` 字体栈，并柔化行内代码边框（零 JS、零修改 `core/`） |
| **`quota-estimates`（分账户等效总额估算）** | 本仓库（进阶可选模块） | **Opt-in 按需安装** | 挂接 `quota-bar-pro` 的 `预计等效 xk/M` 与 `#ag-quota-est-popover` 详卡；**需配合本地配额账本 / `__agSyncQuotaEstimates` 后端或预置校准表使用**（未接后端且无数据时自动静默，不展示「待校准」） |
| **`zh-polish`（官方中文零星漏翻微补丁）** | 本仓库（可选 JS 模块） | **Opt-in 按需安装** | 零 `MutationObserver` 定向修复官方 `zh-CN` 漏翻词（目前：`Orchestrator` → `编排器`，仅作用模型选择器与菜单/弹层） |
| **`web-theme-extension/`（网页版 Chrome 扩展）** | 本仓库子目录 | 独立构建（`dist/` 不进 Git） | 面向 `antigravity.google.com` 与远程控制 iframe 的 MV3 扩展，复用本仓 `codex-fonts` / `quota-bar` / `remote-metrics` 并通过 `--chuanban-dir` 读取上游 MIT 主题资产 |

---

## UI 预览

<p>
  <img width="420" alt="左下角配额进度条" src="https://github.com/user-attachments/assets/e97ec56c-cbee-4b20-8270-b34902c88627" />
  <img width="420" alt="左下角并列双圆环" src="https://github.com/user-attachments/assets/4f1b717a-514d-4c0f-8f7f-6f5a01086c65" />
</p>

<p>
  <img width="848" alt="顶部标题栏独立配额池胶囊" src="https://github.com/user-attachments/assets/9a81c480-bf65-4fd9-9b94-b7fac0b8f17a" />
</p>

<p>
  <img width="320" alt="配额详情浮窗" src="https://github.com/user-attachments/assets/43068a07-cc9e-4fcb-a7d0-9de2f7ba46b0" />
  <img width="520" alt="系统设置外观卡片开关" src="https://github.com/user-attachments/assets/30bde481-e353-43ce-b04c-6f82b97dbb96" />
</p>

---

## 模块详情

### 1. 远程 SSH 会话指标胶囊与轮次浮窗回退（`remote-metrics`，默认安装）

- **零本地侵入的纯回退机制**：针对 Remote SSH 等远端主机窗口（会话 `.db` 位于远端主机而非本机），仅在 `chuanban` 守护进程返回 `dbFound: false` 时自动激活；本地窗口完全不扫描 React Fiber、不启动轮询，零额外开销。
- **复用原版胶囊与轮次浮窗 UI**：通过只读调用页内 `authService._lsClient` 的 `getCascadeTrajectoryGeneratorMetadata` 与 `getCascadeTrajectorySteps`（增量拉取并处理 Protobuf `BigInt` 字段），按与原版一致的口吻与格式输出至 `window.__ag_render_metrics`，自动兼容 `compact` / `full` 模式与中英文切换。
- **防闪烁与生命周期隔离**：缓存已拉取的远端指标以防止守护进程周期性重同步清空胶囊；`0 MutationObserver`，完整接入 `ctx.onCleanup` 热重载清理。

### 2. 自动轮询强化版配额监控（`quota-bar-pro`，可选安装）

> 若你已经在使用主仓 `>= v6.3.2` 且满意「点击主动刷新」，**无需安装本模块**。仅当你需要后台自动轮询、切窗/对话结束自动刷新时显式选用（启用时将自动调用主仓预留的 `window.__ag_teardown_quota_bar_fn({ takeoverProtocol: 'chuanban-quota-v2' })` 显式接管左下角卡片与顶栏胶囊，兼容 `v6.3.10+`）。

- **左下角全局池常驻卡片**（系统设置上方）
  - 实时展示 **Gemini 全局池** 的 `周限额` 与 `5h限额` 剩余百分比与三级预警色（`>25%` 正常、`11%–25%` 橙色预警、`<=10%` 红色告警），并已适配 Antigravity `2.39+` / Insiders 侧栏水平包裹行挂载与运行期自愈。
  - 侧边栏收窄至 `<110px` 时通过 `ResizeObserver` 自动折叠为居中紧凑双圆环。
  - 默认显示周限额重置倒计时；当 `5h` 剩余 `<= 25%` 且比周限额更紧时自动切换显示 `5h` 重置倒计时（也可在外观设置开启双倒计时并列展示）。
- **顶栏独立配额池胶囊**（`#ag-titlebar-quota-pill`）
  - 当前会话切换至独立配额池模型（如 Claude / GPT / Pro 下的 Argon）时，在面包屑标题右侧自动挂载独立配额胶囊；切回 Gemini 自动隐藏。
- **详情浮窗 & 外观设置页即时可配**（`系统设置 → 常规设置 → 外观`，优先挂载在主仓绿色插件设置分组 `[data-ag-plugin-settings-box="1"]` 内，并通过独立键 `ag-local-ui-quota-prefs-v1` / `ag_local_qb_prefs` 隔离持久化与跨窗口同步）
  - **配额样式**：`进度条` / `圆环` / `极简`（同步切换左下角卡与顶栏胶囊；`极简` 为与系统设置齐平的单行双环/单环，点击小圆环可直接刷新，悬停预览多池详情）
  - **配额点击**：`详情卡` / `刷新` / `设置`（后两者支持悬停预览详情）
  - **同时展示 5h 倒计时**：开关（Cookie + `localStorage` 双写，跨重启换端口持久化与多窗口实时同步）
  - **使用主仓卡片视觉**：开关（关闭时保留 local-ui 原版清晰样式；开启后复用主仓静息褪灰与棱镜扫绿外观）
  - **卡片褪色**：联动开关（仅在开启「使用主仓卡片视觉」时显示，关闭后静置恢复全彩高对比）

---

### 3. macOS Codex 原生字体栈（`codex-fonts`，可选安装）

- 纯 CSS 模块（[codex-fonts.css](./codex-fonts.css)），将 UI、正文与输入框切换为 `SF Pro + PingFang SC`，代码、终端与指标胶囊切换为 `SF Mono + PingFang SC`，并柔化行内代码边框。
- 通过 `node install.mjs install --modules codex-fonts`（或别名 `fonts`）按需安装，无需创建或修改 `custom.js`。

### 4. 分账户等效配额估算（`quota-estimates`，进阶可选安装）

- 通过 `window.__agQuotaBarHooks` 与 `quota-bar-pro` 解耦挂接（[quota-estimates.js](./quota-estimates.js) / [quota-estimates.css](./quota-estimates.css)），在配额详情浮窗中按 `accountKey` 隔离展示 `预计等效 xk/M` 与 `#ag-quota-est-popover` 悬停详卡。
- **使用前提**：需配合本地配额账本 / 守护进程 `window.__agSyncQuotaEstimates` 后端或预置 `QUOTA_BUDGET_ESTIMATES` 数据；若社区用户仅安装了前端模块而未接入后端且无预置数据时，会自动静默返回，不干扰 `quota-bar-pro` 正常显示。

### 5. 官方中文零星漏翻微补丁（`zh-polish`，可选安装）

- 纯 JS 可选模块（[zh-polish.js](./zh-polish.js)），在 Antigravity 原生 `zh-CN` 已休眠上游 DOM 汉化引擎的前提下，定向将模型选择器及菜单/弹层中的 `Orchestrator` 替换为 `编排器`。
- **零 `MutationObserver`**：仅在挂载、交互点击/按键、路由切换、页面回到前台及 2s 低频兜底时扫描窄选择器根节点；不触碰 Markdown 正文、用户消息、代码块或工具输出，并在切回英文/日文或热重载卸载时通过 `ctx.onCleanup` 完整还原原文。
- 通过 `node install.mjs install --modules remote-metrics,zh-polish`（或别名 `zh` / `orchestrator`）按需安装。

### 6. 网页版 & 远程控制 Chrome 扩展（`web-theme-extension/`）

- 面向 `https://antigravity.google.com/*` 与远程子框架 `https://antigravity.static.usercontent.goog/*` 的 MV3 扩展，详见 [web-theme-extension/README.md](./web-theme-extension/README.md)。
- 外部用户独立构建只需准备一份上游 [chuanban-antigravity-theme-patch](https://github.com/Anarcadia/chuanban-antigravity-theme-patch)（MIT）源码：

```bash
git clone --depth 1 https://github.com/Anarcadia/chuanban-antigravity-theme-patch.git /tmp/chuanban-theme
node web-theme-extension/build.mjs --chuanban-dir /tmp/chuanban-theme
```

构建产物输出至 `web-theme-extension/dist/`（已 `.gitignore`，本仓库不包含或再分发上游源码），在 `chrome://extensions` 开启开发者模式后加载即可。

---

## 环境要求

- macOS / Windows / Linux 下的 Antigravity 客户端
- 已安装 [chuanban-antigravity-theme-patch](https://github.com/Anarcadia/chuanban-antigravity-theme-patch)（推荐 `>= 6.4.0`，配合 Antigravity `2.43+` 官方原生中文自动休眠 DOM 汉化；若为 `6.0.0–6.3.1` 老版本仍可使用 `--with-quota-pro` 安装完整配额卡片；若为 `>= 6.3.7` 且使用 `quota-bar-pro`，需在设置页开启配额监控或在 `user/config.json` 设置 `modules.quotaBar: true`）

---

## 安装与卸载

### 方式一：一键脚本按需安装（推荐，保留已有 `custom.js` / `custom.css` 内容）

```bash
# 默认安装：仅安装无冲突增量模块（remote-metrics），不覆盖主仓内置配额卡
node install.mjs install

# 同时启用自动轮询强化版配额卡（接管主仓内置卡片）
node install.mjs install --with-quota-pro
# 按需选用其他模块（纯 CSS 字体栈 / 进阶等效额度估算）或全量安装：
node install.mjs install --modules remote-metrics,codex-fonts
node install.mjs install --modules quota-bar-pro,quota-estimates
node install.mjs install --all
node install.mjs install --modules remote-metrics,quota-bar-pro
```

脚本会在 `~/.gemini/antigravity/theme-patch/user/custom.js`（以及按需在 `custom.css`）中按模块独立标记块安全写入（幂等更新，不会覆盖你原有的自定义代码）；守护进程将在 ~2.5 秒内自动热重载生效。

- **老版本平滑迁移**：如果你之前安装过早期单块版本（`__AG_PLUGIN_QUOTA_BAR_START__`），重新执行 `node install.mjs install` 会自动清理旧标记块并迁移到模块化结构，保留你的个人自定义代码。
- 如补丁安装在其他目录，可指定 `--target-dir`：

```bash
node install.mjs install --target-dir /path/to/theme-patch/user
```

查看可用模块、安装状态或按模块卸载：

```bash
node install.mjs list
node install.mjs status
node install.mjs uninstall --modules quota-bar-pro   # 仅卸载强化版，退回主仓内置卡片
node install.mjs uninstall                           # 完整卸载全部模块（含旧版标记块）
```

### 方式二：手动安装

1. 如只需 **Remote SSH 会话指标回退**：将 [remote-metrics.js](./remote-metrics.js) 追加到 `~/.gemini/antigravity/theme-patch/user/custom.js`；
2. 如还需 **自动轮询强化版配额卡片**：额外将 [quota-bar.css](./quota-bar.css) 追加到 `user/custom.css`，并将 [quota-bar.js](./quota-bar.js) 追加到 `user/custom.js`；
3. 确保 `~/.gemini/antigravity/theme-patch/user/config.json` 中 `enabled`、`modules.customCss`、`modules.customJs` 均为 `true`（默认即为 `true`）；如安装了 `quota-bar-pro` 且主仓为 `>= v6.3.7`，还需确保在设置页开启配额监控或将 `modules.quotaBar` 设为 `true`。

---

## 扩展钩子（可选，`quota-bar-pro`）

`quota-bar-pro` 暴露可选的 `window.__agQuotaBarHooks` 对象，供本地私有模块在不修改公共源码的情况下扩展详情浮窗：

- `onQuotaUpdated({ account, rawAccountStatus, groups, rawGroups, nowSec })`
- `decorateBucketRow(rowEl, { style, group, bucket, resetEl, metaEl, account, rawAccountStatus, isZh })`
- `renderTooltipFooter(footerEl, { actionsEl, closeTooltip, isZh, hasTokenTabBtn })`
- `onTooltipClose()`

---

## 致谢与许可

- 桌面主题补丁底座及网页扩展构建时引用的主题/样式/词典资产来自 [Anarcadia/chuanban-antigravity-theme-patch](https://github.com/Anarcadia/chuanban-antigravity-theme-patch)（MIT License）。本仓库仅分发自有扩展源码与构建脚本，不内置或再分发上游产物。

MIT
