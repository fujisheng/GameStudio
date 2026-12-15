---
status: canonical
version: 1.1
doc_type: architecture
wiki: true
---

# GameStudio 插件化 Markdown 渲染与扩展架构规范

本文档定义 GameStudio Web 与桌面端 Markdown 富内容渲染管线的长期架构约束、能力覆盖清单、协议校验契约、媒体安全边界与零核心侵入扩展方法。

## 1. 架构目标与核心原则

1. **核心与扩展彻底解耦**：[`MarkdownContent.tsx`](../../apps/web/src/components/MarkdownContent.tsx) 仅作为插件编排宿主与 CommonMark/GFM 排版骨架，不直接耦合具体图表、脚本高亮、音视频播放、公式或未来业务卡片逻辑。
2. **全表面渲染一致**：项目 Wiki（`surface: "wiki"`）、总控与 Worker 对话流（`surface: "chat"`）、任务报告与检查器（`surface: "report"`）以及能力包手册（`surface: "capability"`）统一复用同一套 `MarkdownContent + MarkdownPluginRegistry` 管线与上下文协议。
3. **DOM 引用稳定不重挂载**：`MarkdownContent.tsx` 采用模块级静态常量 `STATIC_MARKDOWN_COMPONENTS`、`MarkdownInternalContext` 与自定义 `areMarkdownPropsEqual`（对 `onOpenKnowledgeDoc` 使用稳定引用代理），保证父组件流式刷新或传入内联 `context` 字面量时，已挂载的 `<video>`、`<audio>` 与对话气泡 DOM 节点不被意外卸载重建。
4. **离线零重型外链依赖**：内置插件均以纯 TypeScript + React/SVG + `--gs-*` 主题令牌实现，不依赖外网 CDN、不触发运行时远程下载、不破坏 `.gamestudio/gate.json` 构建与测试时长。
5. **局部故障隔离与可读降级**：任何插件在 `preprocessMarkdown`、`match` 或 `render` 阶段抛出异常，或媒体流加载失败，均由 `PluginErrorBoundary` 与插件内建降级态拦截并回退为可读提示与原始源码/下载入口，绝不阻塞整篇文档或整条消息渲染。

## 2. 内容形态能力核查矩阵（已支持 / 弱支持 / 不支持与取舍说明）

| 内容形态 | 改造前 | 当前状态 | 负责插件 / 机制 | 范围边界与取舍说明 |
| :--- | :--- | :--- | :--- | :--- |
| **架构图 / 流程图 / 状态机 / 时序图 / 类图 / ER 图** (`mermaid` / `architecture`) | ❌ 不支持（纯文本源码块） | ✅ **已支持** | `gs.diagram` (`DiagramPlugin.tsx`) | 离线解析为响应 `--gs-*` 12 套主题×调色板的矢量 SVG，支持图表/源码切换、缩放、全屏弹框与 SVG 下载；语法异常自动降级为带提示的源码视图。 |
| **多语言代码脚本与 Diff 工作台** (`bash`/`sh`/`lua`/`cs`/`ts`/`py`/`gdscript`/`hlsl`/`diff` 等，支持 `lang:path` 与 `title="..."`) | ⚠️ 弱支持（单色代码块） | ✅ **已支持** | `gs.code-script` (`CodeScriptPlugin.tsx`) | 离线词法染色、文件名解析（含 `lang:path/to/file` 语法）、Diff 增删高亮、行号、自动换行、长块折叠（>24 行）、导出文件与一键复制。 |
| **内联视频播放** (`![alt](path.mp4)`、`\`\`\`video`、`<video src>` / `<source>`) | ❌ 不支持（退化为链接且缺少 Range 流） | ✅ **已支持** | `gs.media-player` + `sendRangeAwareFile` | 服务端按 RFC 7233 提供 `200`/`206`/`416` Range 流式传输；HTML `<video>` 标签先由前置处理器剥离危险事件属性并转为受控围栏卡片，不引入 `rehype-raw`；解码或协议失败显示带重试与下载的降级卡片。 |
| **内联音频播放** (`![alt](path.wav)`、`\`\`\`audio`、`<audio src>`) | ❌ 不支持（退化为普通链接） | ✅ **已支持** | `gs.media-player` + Range 流 | 内联原生 `<audio controls>` 播放器，行为在 Wiki、对话流、检查器与报告完全一致。 |
| **图片预览与灯箱** (`![]()` 与相对工作区路径) | ⚠️ 弱支持（非 Wiki 相对路径易断链） | ✅ **已支持** | `gs.media-player` + `resolveMarkdownResourceUrl` | 自动归约工作区相对路径至 `/api/projects/:id/knowledge/raw`；支持点击全屏灯箱放大；拦截 `data:image/svg+xml`。 |
| **GitHub 提示框 & 折叠块** (`> [!NOTE\|TIP\|IMPORTANT\|WARNING\|CAUTION]`、`\`\`\`details`、`<details><summary>`) | ❌ 不支持 | ✅ **已支持** | `gs.callout` (`CalloutPlugin.tsx`) | 结构化剥离首行标注与安全预处理 `<details>`，保留内部结构并剥离内嵌 `<script>`。 |
| **LaTeX 数学公式** (行内 `$...$`、块级 `$$...$$` / `\`\`\`math`) | ❌ 不支持 | ✅ **已支持** | `gs.math` (`MathPlugin.tsx`) | 纯 JSX 排版分式、根式、上下标与希腊字母，跳过代码块与货币金额文本（如 `$100` / `$50.00`）。 |
| **GFM 表格 / 任务清单 / 删除线 / 脚注 / 标题锚点导航** | ⚠️ 弱支持（缺少确定性中文锚点与平滑滚动） | ✅ **已支持** | `remarkGfm` + `remarkHeadingAnchors` + `gs.attachment-links` | 为 `h1..h6` 自动生成 Unicode 确定性锚点 ID（含重复标题消歧 `-1`），支持 `#锚点` 平滑滚动、`.md` Wiki 就地切换与 `.pdf`/`.zip`/`.glb` 鉴权附件卡片。 |
| **非安全原始 HTML / 脚本 / 第三方 CDN 依赖 / 冷门私有视频编码** | ❌ 不支持 | 🚫 **明确不支持（设计取舍）** | 安全策略与离线约束 | 严格禁用 `rehype-raw`，拦截 `javascript:`/`vbscript:`/`file:`/`data:text/html`/`data:image/svg+xml` 与 `<script>`/`on*` 属性；不引入需联网下载的外部运行库；非浏览器原生解码封装（如 `.avi`/`.mkv`）通过降级卡提供原文件下载。 |

## 3. 插件接口与协议契约

- **协议元数据契约（`packages/protocol/src/knowledge.ts`）**：
  - `GetKnowledgeRawQuerySchema`：校验 `/api/projects/:projectId/knowledge/raw` 的 `path`、`download`（`"0" | "1" | "true" | "false"`）与 `?sessionToken=` 鉴权透传。
  - `MarkdownPluginCategorySchema` / `MarkdownPluginMetadataSchema` / `MarkdownPluginStateSchema`：在 `MarkdownPluginRegistry.register()` 阶段通过 Zod 强校验插件 `id`（2-64 位小写字母/数字/`._-`）、`name`、`description` 与 `category`，拦截非法清单。
- **插件 Hook 接口（[`apps/web/src/lib/markdown-plugins/types.ts`](../../apps/web/src/lib/markdown-plugins/types.ts)）**：

| 字段 / Hook | 作用 | 失败隔离与兜底策略 |
| :--- | :--- | :--- |
| `id` / `name` / `category` / `priority` | 经 `@gamestudio/protocol` 校验的唯一标识、设置中心展示、按 `priority` 降序（同优先级按注册序）匹配 | 冲突时高优先级先匹配；可在设置中心或注册表按 `id` 动态启停 |
| `preprocessMarkdown(md, ctx)` | 在解析 AST 前转换自定义/兼容语法（如公式哨兵、`<details>`、`<video>`/`<audio>`），借助 `transformMarkdownOutsideFences` 自动跳过代码块 | `registry.preprocess()` 内 `try/catch` 隔离，单插件报错自动跳过 |
| `codeBlock.{ match, render }` | 接管围栏代码块（如 `mermaid`、`bash`、`video`、`math`、`details`） | `match` 报错自动跳过；`render` 经 `PluginSlot + PluginErrorBoundary` 降级为源码卡片 |
| `embed.{ match, render }` | 接管 `![alt](src)` 嵌入（图片灯箱、视频/音频内联播放） | `isSafeUrl` 先置拦截危险协议；加载失败触发重试+下载兜底卡 |
| `link.{ match, isBlockLevel, render }` | 接管 `[text](href)` 链接（音视频直链、锚点平滑跳转、Wiki `.md` 内跳、安全附件卡片） | `isBlockLevel` 自动将父级 `<p>` 升级为 `<div>` 避免非法 DOM 嵌套 |
| `blockquote.{ match, render }` | 接管引用块（如 GitHub Alerts `[!NOTE]`..`[!CAUTION]`） | 仅剥离首行标记，保留内部富文本结构 |
| `inlineCode.{ match, render }` | 接管行内哨兵代码（如行内公式） | 启用 `inline` 错误边界，报错时回退为行内提示 `<span>` |

## 4. 内置插件清单与优先级顺序

注册装配位于 [`apps/web/src/lib/markdown-plugins/index.ts`](../../apps/web/src/lib/markdown-plugins/index.ts)：

1. **`gs.diagram`**（`priority: 200`）：离线解析 Mermaid（`flowchart` / `graph` / `stateDiagram-v2` / `sequenceDiagram` / `classDiagram` / `erDiagram`）与 `architecture` JSON，生成原生 `--gs-*` 主题 SVG，支持图表/源码切换、缩放、全屏弹框与 SVG 导出；语法异常时安全降级为源码卡片。
2. **`gs.media-player`**（`priority: 180`）：支持视频（`.mp4` / `.webm` / `.mov` / `.m4v` / `.ogv`、` ```video ` 与安全 `<video>`）、音频（`.mp3` / `.wav` / `.ogg` / `.m4a` / `.aac` / `.flac` / `.opus`、` ```audio ` 与安全 `<audio>`）与工作区相对路径图片解析，具备独立错误降级与重试机制。
3. **`gs.callout`**（`priority: 170`）：支持 GitHub Alerts（`NOTE` / `TIP` / `IMPORTANT` / `WARNING` / `CAUTION`）、` ```details <标题> ` 与 `<details><summary>` 安全预处理折叠块。
4. **`gs.math`**（`priority: 160`）：离线预处理并排版行内 `$...$` 与块级 `$$...$$` / ` ```math ` LaTeX 公式，跳过代码围栏与货币金额（如 `$100` / `$50.00`）。
5. **`gs.attachment-links`**（`priority: 140`）：支持页内锚点平滑跳转与脚注互跳（不新开标签页）、工作区 `.md` 文档点击就地切换（`onOpenKnowledgeDoc`），以及 `.pdf` / `.zip` / `.glb` 等安全附件下载卡片。
6. **`gs.code-script`**（`priority: 100`）：作为代码块默认增强插件，为 Shell/脚本、TS/JS、C#、Python、Lua、GDScript、Shader、YAML/JSON 与 `diff` 提供零依赖语法分词高亮、`lang:path` 文件名识别、行号、自动换行、长块折叠（>24 行）、导出脚本与一键复制。

## 5. 媒体服务与安全边界

- **服务端只读流与 Range 兼容**：`/api/projects/:projectId/knowledge/raw` 与 `/api/artifacts/:id/raw` 校验 `GetKnowledgeRawQuerySchema` 并复用 [`apps/server/src/http/range-stream.ts`](../../apps/server/src/http/range-stream.ts)，支持 `Accept-Ranges: bytes`、`206 Partial Content` 与 `416` 校验，确保 `<video>` / `<audio>` 拖拽进度条正常；同时严格保持 `X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox; default-src 'none'` 与 `?sessionToken=` 鉴权兼容。
- **零可执行内容注入**：`MarkdownContent` 禁止启用 `rehype-raw`；HTML 预处理通过 `transformMarkdownOutsideFences` 与 `stripHtmlTags` 剥离 `<script>` 与 `on*` 事件属性；`isSafeUrl` 拦截 `javascript:` / `vbscript:` / `file:` / `data:text/html` / `data:image/svg+xml`；`/knowledge/raw` 拒绝 `.html` / `.js` 等可执行 Web 格式并校验工作区路径防穿越；非内联预览类附件（如 `.pdf` / `.zip`）或 `?download=1` 强制 `Content-Disposition: attachment`。

## 6. 如何以插件方式新增一种内容形态（免改核心指南）

后续新增能力（如对话脚本卡片、三维模型预览、数值曲线图等）**无需修改 `MarkdownContent.tsx`**：

1. **新建插件文件**：在 `apps/web/src/lib/markdown-plugins/builtin/` 新增 `<YourFeature>Plugin.tsx`，导出实现 `MarkdownRendererPlugin` 的对象（设置符合 `MarkdownPluginMetadataSchema` 的 `id`、合适 `priority` 与对应 Hook，样式仅使用 `var(--gs-*)` 令牌）。
2. **注册插件**：在 `apps/web/src/lib/markdown-plugins/index.ts` 导入并调用 `defaultMarkdownPluginRegistry.register(yourPlugin)`（或按需由业务容器向 `<MarkdownContent registry={customRegistry} />` 注入独立注册表）。
3. **自动联动设置中心与隔离保护**：设置中心「常规与外观 -> 内容渲染插件」会自动订阅注册表并生成开关，渲染管线自动套用 `PluginErrorBoundary`；只需为新插件补充单元测试，即可完成全链路集成。
