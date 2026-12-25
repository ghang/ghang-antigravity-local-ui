# Antigravity Web Theme & i18n（Chrome 扩展）

面向纯网页版 Antigravity（`https://antigravity.google.com/*`）及其远程控制子框架（`https://antigravity.static.usercontent.goog/*`）的 Manifest V3 Chrome 扩展，复用 `ghang-antigravity-local-ui` 的 `codex-fonts.css`、`quota-bar.{js,css}`、`remote-metrics.js` 以及上游 `chuanban-antigravity-theme-patch`（MIT）的主题预设与样式表。零外部依赖，构建产物 `dist/` 已加入 `.gitignore`，不提交进 Git。

## 构建扩展

### 方式一：独立构建（推荐外部用户使用）

先浅克隆一份上游主题补丁源码（需要其 `src/generated/chuanban-themes-bundle.json` 与 `src/styles/`）：

```bash
git clone --depth 1 https://github.com/Anarcadia/chuanban-antigravity-theme-patch.git /tmp/chuanban-theme
node web-theme-extension/build.mjs --chuanban-dir /tmp/chuanban-theme
```

可选参数：
- `--chuanban-dir <path>`（或环境变量 `CHUANBAN_DIR`）：上游 `chuanban-antigravity-theme-patch` 源码目录
- `--overlay-dir <path>`（或环境变量 `AG_THEME_OVERLAY_DIR`）：可选，读取个人 `config.json` 默认预设与 `i18n.override.json`；不传时使用内置默认 `absolutely` / `claude-warm`
- `--out-dir <path>`：自定义输出目录（默认 `web-theme-extension/dist/`）

### 方式二：在 Antigravity UI Lab 主仓库中构建

```bash
make build-web-ext
```

会自动探测 `vendor/chuanban-antigravity-theme-patch` 与 `plugins/local/user-overlay` 并输出至：
`plugins/public/ghang-antigravity-local-ui/web-theme-extension/dist/`

## 在 Chrome 中加载使用

1. 打开 Chrome 地址栏输入 `chrome://extensions`。
2. 打开右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择构建生成的 `web-theme-extension/dist` 目录。
4. 打开或刷新 `https://antigravity.google.com/` 即可自动生效。
5. 点击浏览器右上角扩展图标，可随时：
   - 一键启用/暂停全部美化与汉化（无刷新实时生效/还原）
   - 切换白天预设（默认 `Absolutely!`）与黑夜预设（默认 `暖纸深色 Claude Warm`）
   - 独立开关 Codex 字体栈、输入框蜡封描边、界面中文汉化、对话指标胶囊与模型配额进度条（支持进度条 / 圆环 / 极简双环样式）

## 官方中文自动休眠

当宿主页面自带原生非英语语言（如 `<html lang="zh-CN">`）时，扩展会自动休眠 DOM 汉化扫描（零扫描 CPU 开销），并在 Popup 中提示「官方中文（扫描已休眠）」，同时保持配额条与对话指标胶囊为中文。

## 与桌面客户端补丁的能力边界差异

- **已完整支持**：全套昼夜暖纸配色、Codex 原生字体栈（`SF Pro + PingFang SC + SF Mono`）、输入框蜡封描边、兜底汉化（保护代码块、CSV 表格视图、用户输入与 `Cancel` 交互）、模型配额进度条（左侧栏进度条/圆环/极简双环、标题栏独立模型胶囊、悬停详情浮层、5h/每周倒计时与自动刷新），以及**纯 DOM（兼容 `TrustedHTML`）对话指标胶囊与悬停/点击详情卡**。
- **受浏览器沙箱限制不包含**：直读本机 `~/.gemini/antigravity/conversations/*.db` 的守护进程 SQLite 读取、本地等效额度估算（`quota-estimates.js`）及桌面端窗口级 API。

## 致谢

主题预设、基础样式表及兜底词典资产来源于 [Anarcadia/chuanban-antigravity-theme-patch](https://github.com/Anarcadia/chuanban-antigravity-theme-patch)（MIT License）。本目录仅包含自有扩展源码与构建脚本，构建时按需读取本地上游目录。
