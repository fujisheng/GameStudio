export interface HelpTipContent {
  title?: string;
  body: string;
}

export type HelpCopyKey =
  | "acp"
  | "worktree"
  | "workspaceIsolation"
  | "resourceLock"
  | "proViews"
  | "railDefaultMode"
  | "sendShortcut"
  | "outputLanguage"
  | "dispatchPreset"
  | "modelCatalog"
  | "capabilityLadders"
  | "activityRouting"
  | "upwardTierBorrow"
  | "repeated429Cooldown"
  | "modelTierFloor"
  | "capabilityMatrix"
  | "globalDispatchPrefs"
  | "preferSameCli"
  | "pinnedCoordinator"
  | "trustMode"
  | "autoHeal"
  | "mergeStrategy"
  | "autoMerge"
  | "quotaFailover"
  | "crossCliCollab"
  | "crossCliRelay"
  | "strictTierFloor"
  | "quotaAlertThreshold"
  | "crossCliConsult"
  | "crossCliDelegate"
  | "crossCliReview"
  | "fastPath"
  | "evolutionMode"
  | "stallTimeout"
  | "dailyBudget"
  | "subscriptionQuota"
  | "lanDevices"
  | "externalRelay"
  | "relayToken"
  | "lanHttp"
  | "relayPairingString"
  | "updatePriority"
  | "updateChannel"
  | "rollbackBuiltinWeb"
  | "rollbackLanSlot"
  | "markdownPlugins"
  | "chatOutline"
  | "cuiCommand"
  | "autoHealRetry"
  | "interruptedTurn"
  | "systemBoundaryGuard"
  | "workerLiveSession"
  | "staleness"
  | "deterministicGate"
  | "fiveDimReport"
  | "typedReport"
  | "reportSource"
  | "processArchiveIsolation"
  | "threeLedgers"
  | "refreshLedgersZeroToken"
  | "wikiAdmission"
  | "wikiFrontmatter"
  | "structureAuditPanel"
  | "protectedZones"
  | "structureStrategy"
  | "mergeTiers"
  | "recoveryActions"
  | "compactContext"
  | "reflectEvolution"
  | "cliHandoff"
  | "traceCollabSteps"
  | "capabilityPureSpec"
  | "capabilityEnvironment"
  | "capabilityDegrade"
  | "capabilityTier3"
  | "capabilityLock"
  | "triage"
  | "evolutionProposal"
  | "sandboxDryRun"
  | "quotaCooldownPool"
  | "preMergeReviewMode"
  | "studioTasteProfile"
  | "reportAnnotations";

/**
 * Centralized accurate explanations for complex GameStudio concepts surfaced via `?` help tips.
 * Every description reflects actual codebase behavior without speculative claims.
 */
export const UI_HELP_COPY: Readonly<Record<HelpCopyKey, HelpTipContent>> = {
  acp: {
    title: "ACP 与自动调度",
    body: "通过自研 Agent Client Protocol 直连本地 CLI（Codex / Claude Code / Antigravity 等），按任务依赖分配隔离 Worktree 并行推进。",
  },
  worktree: {
    title: "Git Worktree 并行",
    body: "为每张并发工单创建独立 Git 工作树分支，彼此修改不互相踩踏；通过门禁后再排队合入主干。",
  },
  workspaceIsolation: {
    title: "工作区隔离模式",
    body: "共享目录加锁适合串行小改动；Git Worktree 并行适合多工单同时研发且互不干扰。",
  },
  resourceLock: {
    title: "默认防冲突资源锁",
    body: "为互斥资源（如场景文件或工程配置）预设锁名，排班冲突时会自动串行等待。",
  },
  proViews: {
    title: "专业工程视图",
    body: "开启后在全局导航显示任务流图（DAG）、Runner 工具台、Workflows 与 RBAC 管理入口。",
  },
  railDefaultMode: {
    title: "左侧导航栏默认状态",
    body: "设置冷启动时最左侧域导航栏默认收起为 52px 图标轨，或展开为 180px 文字轨；日常拖拽右缘或双击仅临时调整当前窗口，不会覆盖此默认值。",
  },
  sendShortcut: {
    title: "发送消息快捷键",
    body: "选择单独按 Enter 直接发送，或用 ⌘/Ctrl + Enter 发送（适合高频多行输入）。",
  },
  outputLanguage: {
    title: "Agent 输出语言",
    body: "统一约束总控、后台 Worker、跨 CLI 会诊/盲审与合并整合者的自然语言输出语言，防止长任务中途漂移为英文；代码标识符、文件路径与命令保持原样。修改后立即对后续所有轮次生效。",
  },
  dispatchPreset: {
    title: "调度策略预设",
    body: "均衡推荐按任务性质合理分档；质量优先将核心工程与审查提升至高阶档；省流快速压低常规开销并在失败重试时自动升档。修改梯队或活动规则后自动转为自定义。",
  },
  modelCatalog: {
    title: "CLI 与模型能力目录",
    body: "合并内置家族规则、ACP 协议实时探测与用户手动覆写（手动覆写优先）。能力标签与主档位决定该模型能否承接视觉、生图或高难度任务，支持随时恢复自动识别。",
  },
  capabilityLadders: {
    title: "能力档位梯队",
    body: "首选即主力，顺位即自动回退。5 条核心梯队统一管理深度决策、主力编码、轻量快速、视觉理解与图像生成；留空时系统自动从健康可用模型中择优。",
  },
  activityRouting: {
    title: "任务活动路由",
    body: "按当前正在执行的任务行为声明必需能力与默认难度。展开覆写可设置首次派单首选偏置或限定允许的 CLI；失败升档与限额回退时会自动绕过固定首选以保能力推进。",
  },
  modelTierFloor: {
    title: "严格能力与档位保护",
    body: "开启后严格校验硬能力（视觉/生图等）与最低档位底线，拒绝用纯文本模型顶替带图任务，也拒绝用免费或低档模型顶替主力任务。",
  },
  capabilityMatrix: {
    title: "能力矩阵",
    body: "行仅展示已选模型（从上到下即为偏好与回退顺位），单元格直存该模型承担对应能力的最高难度（— 不承担 / 简 / 中 / 难）。未选模型将在全站隐藏。",
  },
  globalDispatchPrefs: {
    title: "全局调度偏好",
    body: "均衡推荐按精确难度带选模；质量优先在中等任务中优先借用高阶行；省流优先在同难度带内优先轻量快速模型。",
  },
  preferSameCli: {
    title: "优先同 CLI 换池接力",
    body: "触发限额冷却时，优先在同一 CLI 内切换不同额度池的同款模型继续执行。",
  },
  pinnedCoordinator: {
    title: "固定总控模型",
    body: "留空时自动从能力矩阵按 [读文档 + 工具调用] 中等难度择优；仅可选已加入矩阵的模型，移出后将自动回退。",
  },
  upwardTierBorrow: {
    title: "同档耗尽时允许向上借档",
    body: "当当前目标档位（如主力编码）健康池全部耗尽时，允许临时向更高档位（如高阶推理）借用满足硬能力的模型以保障推进；严禁向下降级。",
  },
  repeated429Cooldown: {
    title: "连续 429 限流自动视同冷却",
    body: "单次突发 429 仍按瞬时网络退避等待；若同一额度池 2 分钟内连续出现 ≥ 2 次 429 限流，自动升级为 5 分钟短冷却并触发回退切池。",
  },
  trustMode: {
    title: "信任模式",
    body: "控制总控派发与合入前的介入节奏：步步确认最稳妥，关键决策询问兼顾效率，全自动适合无人值守跑批。",
  },
  autoHeal: {
    title: "失败自愈重试",
    body: "后台 Worker 构建失败或校验未过时，总控自动带上下文重新派发的最大轮次。",
  },
  mergeStrategy: {
    title: "合入方式",
    body: "合并提交保留完整开发分支记录；压缩合并将单张工单历史收敛为一个干净提交。",
  },
  autoMerge: {
    title: "零冲突自动合入",
    body: "Worktree 提交满足 L0 零冲突且 .gamestudio/gate.json 确定性门禁全绿时，免人工确认直接并回主干。",
  },
  quotaFailover: {
    title: "额度上限自动切换",
    body: "当前 CLI/账号触及订阅限额时，自动标记冷却池并无缝改派下一顺位可用模型继续执行。",
  },
  crossCliCollab: {
    title: "跨 CLI 协同",
    body: "允许 Worker 在执行与合入阶段按需发起异构模型只读会诊、阶段接棒与独立盲审，兼顾速度与质量。",
  },
  crossCliRelay: {
    title: "跨 CLI 同款接力",
    body: "同一模型系列在不同 CLI 中额度未耗尽时，允许跨 CLI 自动接手同一隔离工单继续推进。",
  },
  strictTierFloor: {
    title: "严格能力与档位保护",
    body: "开启后不允许丢失视觉、生图等硬能力，也不允许为凑额度而降级使用免费/低档模型顶替主力或高阶任务。",
  },
  quotaAlertThreshold: {
    title: "余量预警阈值",
    body: "订阅窗口剩余额度低于该百分比时，提前触发预警提示或软切换备选池，避免执行中途卡死。",
  },
  crossCliConsult: {
    title: "跨 CLI 只读会诊",
    body: "允许执行中的 Worker 向异构模型发起严格只读的架构/疑难第二意见会诊（不可写文件）。",
  },
  crossCliDelegate: {
    title: "阶段专家接棒",
    body: "前端、QA 等跨专长阶段完成后，可将同一隔离 Worktree 单写者安全交接给更擅长的目标 CLI。",
  },
  crossCliReview: {
    title: "合并前异构盲审",
    body: "合入主干前自动请求另一个 CLI/模型对 Diff 与需求做只读独立评审，拦截潜在回归。",
  },
  fastPath: {
    title: "快路径调度",
    body: "轻量诉求直接执行或直派单工单，跳过复杂多阶段编排检查以缩短首响应延迟。",
  },
  evolutionMode: {
    title: "自进化策略",
    body: "Worker 或复盘生成的约束规则、能力包与工具脚本提案，控制是否需你审批后再正式写入工作台。",
  },
  stallTimeout: {
    title: "卡死检测超时",
    body: "后台 Worker 长时间无工具调用、无输出日志也未汇报进度时，判定为疑似卡死并触发告警或自愈。",
  },
  dailyBudget: {
    title: "每日成本上限",
    body: "按本地估计费用控制单日研发开销；填 0 表示不设本地金额上限。",
  },
  subscriptionQuota: {
    title: "订阅额度监控",
    body: "统一追踪本机各 CLI / API 的实时速率窗口、日/周配额与限额冷却状态，数据优先源自本地真实探针。",
  },
  lanDevices: {
    title: "局域网与设备配对",
    body: "同一 Wi-Fi 下手机 APP 可通过 mDNS 自动发现或局域网二维码直连当前电脑，数据不经外网。",
  },
  externalRelay: {
    title: "外网中转 (Relay)",
    body: "通过你自有轻量公网中转服务器出站建立加密长连，外出无局域网时仍可远程指挥本机调度。",
  },
  relayToken: {
    title: "中转共享密钥",
    body: "与自建 Relay 服务端约定的鉴权令牌，留空则自动生成或继承服务端现有配置。",
  },
  lanHttp: {
    title: "局域网允许 HTTP",
    body: "仅内网调试或 iOS/Android 本地预览无法配置证书时启用；公网访问请始终使用 HTTPS/WSS。",
  },
  relayPairingString: {
    title: "外网配对串",
    body: "包含自建中转地址与一次性配对凭据的 gsrelay:// 字符串，粘贴到手机 APP 即可绑定。",
  },
  updatePriority: {
    title: "更新源优先级",
    body: "依次尝试局域网内网更新源、自定义 HTTPS 镜像与 GitHub Releases，前序就绪时自动跳过公网。",
  },
  updateChannel: {
    title: "更新通道",
    body: "stable 推送正式版发行包；lan-dev 允许直接拉取本地局域网开发测试构建。",
  },
  rollbackBuiltinWeb: {
    title: "回滚内置界面包",
    body: "若热更新 Web 界面出现异常，一键恢复为桌面应用打包时自带的原始静态前端资源。",
  },
  rollbackLanSlot: {
    title: "局域网发布槽位回滚",
    body: "将局域网热更新分发槽位指回上一版已知稳定桌面/Web 构建。",
  },
  markdownPlugins: {
    title: "Markdown 增强插件",
    body: "支持 Mermaid/Graph 图表、KaTeX 公式、游戏脚本高亮与警示 Callout；关闭特定插件可降低大文档渲染开销。",
  },
  chatOutline: {
    title: "会话大纲",
    body: "按发言轮次快速定位历史消息；点击更早条目时会自动按需拉取早期对话记录。",
  },
  cuiCommand: {
    title: "能力斜杠指令 (CUI)",
    body: "输入 / 可插入对应能力包指令；带运行标的能力支持在运行台或会话中直接触发确定性脚本。",
  },
  autoHealRetry: {
    title: "自愈重试",
    body: "前置尝试未通过校验或异常中断，总控已保留失败摘要并自动重派新一轮执行。",
  },
  interruptedTurn: {
    title: "中断调度恢复",
    body: "控制面重启或网络短暂断开导致上一轮调度未收尾时，可一键续接上下文继续推进。",
  },
  systemBoundaryGuard: {
    title: "总控职责边界守卫",
    body: "总控仅负责需求理解、拆单调度与结果汇总，不越界编造技术细节；详细方案由一线 Worker 在工程中落实。",
  },
  workerLiveSession: {
    title: "直连 Worker 实时会话",
    body: "可实时阅读该 Worker 的思考流、工具调用与进度报告，也可直接追发微调指令。",
  },
  staleness: {
    title: "任务过期判定",
    body: "当上游依赖变更、超期未执行或工作区基线已大幅推进时，任务会标记为过期；可在确认后一键清理。",
  },
  deterministicGate: {
    title: "确定性门禁 (.gamestudio/gate.json)",
    body: "由项目约定的零 Token 本地命令构成（如 build / typecheck / test），合入主干前必须全部通过。",
  },
  fiveDimReport: {
    title: "类型化报告完整度",
    body: "按当前任务报告所属类型（功能架构 / 缺陷修复 / 界面交互 / 美术视听 / 玩法策划 / 调研评估 / QA 验收 / 发布运维）统计对应核心维度完整度，不再对非技术任务强求技术架构。",
  },
  typedReport: {
    title: "按任务类型切换报告版式",
    body: "系统会根据工单类型与内容自动匹配最合适的报告版式，也可在编辑态随时手动切换且保留通用决策、实施与效果信息。",
  },
  reportSource: {
    title: "报告来源类型",
    body: "结构化提交：Worker 结单主动写入；人工修订：经手工编辑补全；自动合成：由运行日志兜底提取。",
  },
  processArchiveIsolation: {
    title: "过程文档隔离机制",
    body: "单次任务的过程流水、排错记录与阶段归档只沉淀在任务报告体系，不混入长期核心 Wiki。",
  },
  threeLedgers: {
    title: "项目三账本",
    body: "CONSTRAINTS（不可违背约束）、REPO_MAP（目录活地图）与 STATE_DIGEST（最新状态摘要），每次任务自动注入。",
  },
  refreshLedgersZeroToken: {
    title: "0-Token 刷新三账本",
    body: "通过本地静态分析脚本即时更新目录地图与状态基线，不消耗任何模型 Token。",
  },
  wikiAdmission: {
    title: "Wiki 准入边界",
    body: "Wiki 仅收录长期有效的策划案、架构设计、设计系统、核心决策 ADR 与 QA 基线；过程报告统一归入任务报告。",
  },
  wikiFrontmatter: {
    title: "文档 Frontmatter",
    body: "Markdown 顶部的 YAML 元数据（如 status: canonical/superseded、version），用于自动区分现行规范与历史文档。",
  },
  structureAuditPanel: {
    title: "项目规范度体检",
    body: "扫描工作区目录结构、三账本与门禁配置，并按 Wiki 准入边界自动发现需隔离的老旧过程文档。",
  },
  protectedZones: {
    title: "源码与引擎资产保护区",
    body: "规范化流程严格将中间/运行态产物、任务报告与门禁清单隔离存放在工作区 .gamestudio/ 目录内，固化文档与指南保存在 docs/ 及根目录 AGENTS.md，绝不移动或改写任何原项目源码及游戏资产。",
  },
  structureStrategy: {
    title: "规范化策略（固化入 docs/ · 中间产物入 .gamestudio/）",
    body: "无损规范化原位保留原项目文件不动，在 docs/ 补齐三账本与四域 Wiki，并将结构清单、门禁与运行态产物隔离在 .gamestudio/；标准目录整理会将核心文档归位至 docs/ 对应领域目录，全程原子备份支持回滚。",
  },
  mergeTiers: {
    title: "L0 / L1 / L2 合入分级",
    body: "L0 零冲突且门禁全绿自动合入；L1 轻度冲突尝试自动重放；L2 实质冲突将挂起交由制作人或总控裁决。",
  },
  recoveryActions: {
    title: "异常恢复动作",
    body: "增量续跑保留已有修改继续收尾；升至高阶档重试自动突破固定首选并切换更强模型重攻；回滚重跑清理分支从头重做。",
  },
  compactContext: {
    title: "压缩会话记忆",
    body: "把长会话历史浓缩为结构化关键状态，释放上下文窗口，减少长对话带来的模型失焦。",
  },
  reflectEvolution: {
    title: "复盘自进化",
    body: "从本次研发经验中提炼可复用的约束、工作流或能力包提案，经审批后沉淀为团队长期资产。",
  },
  cliHandoff: {
    title: "切换 CLI / 交接工作区",
    body: "保留当前 Worktree 隔离工作区与已写代码，安全交接给另一款 CLI 或更合适模型继续完成。",
  },
  traceCollabSteps: {
    title: "协作轨迹与跨 CLI 步骤",
    body: "可视化呈现总控派单、只读专家会诊、异构盲审、阶段接棒、确定性门禁与自愈重派的完整调用链。",
  },
  capabilityPureSpec: {
    title: "纯规范类能力资产",
    body: "不依赖外部命令；派单时自动将该能力的完整方法论、检查清单与交付契约注入对应任务活动执行 Agent。",
  },
  capabilityEnvironment: {
    title: "本机宿主机工具环境",
    body: "检测项目所在电脑是否已安装 Blender、Unity、FFmpeg 等能力依赖，实时显示可用就绪状态。",
  },
  capabilityDegrade: {
    title: "工具缺失自动降级",
    body: "当外部重型工具未安装时，按降级方案改用代码/程序化生成或提醒人工接手，不阻塞主流程。",
  },
  capabilityTier3: {
    title: "Tier 3 高消耗审批",
    body: "涉及外部付费资产或高成本批处理的操作，执行前需展示消费估价并由制作人明确放行。",
  },
  capabilityLock: {
    title: "独占资源锁",
    body: "多 Worker 并发时避免同时占用唯一编辑器或共享文件，按锁键串行排队执行。",
  },
  triage: {
    title: "待我拍板集中处理",
    body: "汇总所有项目的关键分歧决策与系统自进化提案；确认后对应项目调度自动恢复推进。",
  },
  evolutionProposal: {
    title: "系统自进化提案",
    body: "系统在任务中沉淀的新约束、能力包或 0-Token 脚本；通过沙箱干跑后仍需你批准方能生效。",
  },
  sandboxDryRun: {
    title: "沙箱干跑校验",
    body: "提案已先在隔离环境中执行语法、静态或回归干跑验证，确保不会破坏现有工作区。",
  },
  quotaCooldownPool: {
    title: "限额冷却池",
    body: "模型触及上游限额后进入临时冷却，期间优先跳过该池以免反复报错；支持手动提前解除冷却。",
  },
  preMergeReviewMode: {
    title: "分级合入盲审策略",
    body: "分级模式自动跳过简单编码小修，重点为前端、美术及默认假设改动执行跨 CLI 盲审。",
  },
  studioTasteProfile: {
    title: "工作室品味记忆",
    body: "精简维护审美与交互偏好条款，派单时自动注入方案探索、Worker 与盲审提示词中。",
  },
  reportAnnotations: {
    title: "划词批注与总控转任务",
    body: "选中卡片右键即可引用；在正文划选文字可选择「引用」或「批注」，已批注原文带虚下划线与右侧序号标（1/2/3/4），纯注释无需展开列表；需要执行修改时点击顶部「批注转任务」从左侧划出批注栏，勾选后交由总控拆单。",
  },
};
