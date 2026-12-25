# 微信贴图号本地创作工作台（WeChat Tietu Workbench · Community Edition）

> A zero-framework, local-first visual workbench for WeChat Tietu (微信贴图号) creators — uniting hot-topic scraping, agent-agnostic JSON task handoff, code-level SVG→PNG Chinese typography rendering (zero AI text garbling), and pre-publish compliance checks.

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Local First](https://img.shields.io/badge/Privacy-100%25%20Local-orange)](#安全与隐私)

一套跑在你自己电脑本地浏览器里的**微信贴图号全流程可视化工作台**。

彻底告别「手动刷热搜 → 对话框反复复制粘贴 → AI 生图汉字乱码 → 裁水印 → 肉眼核对违禁词」的零散苦力流。纯原生 Node.js 构建，无重框架依赖，双击即可在 `http://127.0.0.1:3789` 打开完整图形界面。

<!-- 推送前建议将 2 张实机界面图放入 docs/screenshots/ 并取消下方注释
![工作台主界面](./docs/screenshots/workbench-overview.png)
![代码级无错字封面叠字效果对比](./docs/screenshots/cover-styles-preview.png)
-->

---

## 为什么做这个工具？

用对话式 AI / 单赛道提示词跑贴图号时，真正拖垮效率的往往不是“写不出稿”，而是五个极度割裂的衔接动作：

| 传统手搓痛点 | 本工作台的解法 |
| :--- | :--- |
| 每天手动刷多个热搜榜、复制粘贴链接 | **热榜直采 + 链接解析**：内置权威热榜采集与赛道关键词自动打分 |
| AI 生图叠中文字十次有三四次乱码，还要手动裁水印 | **彻底解耦排版（4×9 引擎）**：AI 只画无字 3:4 底图，中文字由本地 **SVG + Resvg** 渲染为 `1200×1600` 高清 PNG，内置**手写横线金句卡（可零底图直出）、单点知识卡、叠放判断标签**等 9 种风格，支持字号/Y 轴防挡脸滑块与手机一秒缩略图测试 |
| 工具绑定某一家客户端，换模型就得重搭工作流 | **跨 Agent 通用任务包（`.task.json`）**：WorkBuddy / Antigravity / Codex / Claude Code / Cursor 通用，写完一键回流 |
| 标题超 20 字、误用标题党/强迫扣 1 词全靠肉眼盯 | **发布前合规红绿灯**：代码级规则引擎自动拦截超字数、浮夸词与**强迫互动低质催评句**，支持**一句话神评模式（12–65字）**及 **3 条自然首评切入点一键复制** |
| 文件散落在桌面和十几个文件夹里找不到 | **统一草稿箱 + 一键导出成品包**：文案、候选标题、无错字封面与配图自动归档 |

---

## 工作流架构

```mermaid
flowchart LR
    A["热榜采集 / 链接解析\n自动匹配赛道打分"] --> B["一键转为草稿\n导出 .task.json 任务包"]
    B --> C["任意 AI Agent 处理\nWorkBuddy / Antigravity / Codex / Claude"]
    C --> D["一键回流成稿与无字底图\n.result.json 自动同步"]
    D --> E["本地 SVG+Resvg 叠字渲染\n1200×1600 高清无错字 PNG"]
    E --> F["合规红绿灯自动体检\n导出完整成品发布包"]
```

---

## 30 秒极速启动

### 前置要求
- 已安装 **Node.js 18+**（推荐 LTS 版：https://nodejs.org ）

### 方式一：双击一键启动（推荐新手）
- **Windows**：克隆或下载解压后，直接双击 `启动工作台.bat`（首次运行自动通过国内镜像安装 `@resvg/resvg-js` 渲染引擎，随后自动打开浏览器）。
- **macOS**：终端进入本目录运行一次 `chmod +x 启动工作台.command`，随后双击 `启动工作台.command`。

### 方式二：命令行启动（开发者 / AI Agent）
```bash
git clone https://github.com/youkai13140101-stack/wechat-tietu-workbench.git
cd wechat-tietu-workbench
npm install --registry=https://registry.npmmirror.com
npm run check:env
npm start
```
默认访问 `http://127.0.0.1:3789`（若端口被占用，将自动顺延至 `3790–3799` 并在终端打印真实地址）。

### 方式三：直接作为 AI Agent Skill 使用
本仓库根目录已内置标准 [`SKILL.md`](./SKILL.md)，可由 **Antigravity / Codex / Claude Code / WorkBuddy** 直接读取，用于：
1. 自动帮你在本地部署并体检环境；
2. 自动读取工作台导出的 `data/tasks/<draftId>.task.json`，生成去 AI 味文案与无字 3:4 底图并回写 `.result.json`。

---

## 社区开源版 vs Pro 完整版

本仓库为 **MIT 协议永久开源社区版**，已完整包含核心可视化生产闭环，个人日常创作完全够用。如果你有**多赛道高频批量运营、拼图多风格封面与公众号贴图号 API 一键直推**的商业刚需，也提供持续维护的 Pro 完整套件：

| 能力模块 | 社区开源版（本仓库 · 免费） | Pro 完整商业版 |
| :--- | :---: | :---: |
| 本地可视化 Web 工作台 & 零隐私数据上传 | ✅ | ✅ |
| 权威热榜采集与赛道打分 | 3 大热榜源 + 链接解析 | **全部 5 大热榜源** + 自动定时采集 |
| 预置纯净赛道模板 | **3 个示范赛道**（社会民生 / 读书认知 / 熟龄情感）+ 支持自由新建 | **全套 16 大贴图赛道完整配置包**（含调色板、人设与风险词库） |
| 代码级 SVG→PNG 无错字封面引擎 | **4 种拼图 × 全部 9 种风格（含手写横线金句卡/单点知识卡/叠放标签）+ Y 轴防挡脸微调 + 手机一秒缩略图测试** | **完整 4×9 引擎 + 全 16 赛道专属配色与风格预设** |
| 跨 Agent `.task.json` 任务包协同 | ✅ | ✅ |
| 发布前合规红绿灯 & 一键导出成品包 | ✅ | ✅ |
| 微信贴图号（`newspic`）草稿箱直推 | 导出成品包手动上传 | **✅ 多公众号配置 + 连通测试 + 一键直推草稿箱** |
| 交付与支持 | GitHub Issues 社区交流 | 保姆级图文配置指南 + 用户群持续更新 + 可选 1v1 远程调通 |

---

## 安全与隐私

- **100% 本地运行**：服务仅监听 `127.0.0.1`，所有素材、草稿与成品图片全部保留在你的本机 `data/` 目录中。
- **严格路径边界校验（`safe-path.mjs`）**：所有本地素材读写均强制限定在授权 `data/` 子目录内，拒绝绝对路径、`..` 路径穿越、外部链接与符号链接。
- **不收集任何密钥**：社区开源版不包含任何外部上报逻辑；`.gitignore` 已默认屏蔽所有 `data/` 运行时文件，避免误提交个人隐私。

---

## 关于作者 · Build in Public

由 **Yogi** 独立打造与维护。过去几年在一线做内容与 AI 工程化落地，正在公开记录「非科班单兵如何用 AI Agent 造出真正能省时间、能赚钱的本地业务工作台」。

- 欢迎点一颗 **Star ⭐** 支持持续迭代；
- 下一站预告：用同一套本地工作台架构改造 **B 站高客单好物带货全流程（参数核验 → 避坑口播稿 → 分镜与链接清单）**，欢迎在 X 上关注更新！
- 如需了解 Pro 完整版、定制赛道或合作交流，欢迎通过 X 私信联系。
