import {
  ALL_GSORG_TOOL_NAMES_WITH_REVIEW,
  DISPATCH_ACTIVITY_IDS,
  SCHEDULING_TASK_TYPES,
  TASK_REPORT_TYPES,
  getTaskReportTypeSpec,
  resolveTaskReportType,
} from "@gamestudio/protocol";
import type { SchedulingEngine } from "../scheduling-engine.js";
import type { SessionRole } from "../runtime-driver.js";
import type { McpToolDefinition, ScopedMcpTokenRecord } from "./types.js";

export const COORDINATOR_TOOLS: McpToolDefinition[] = [
  {
    name: "coord_list_tickets",
    description: "列出当前项目所有工单状态、修改范围（mandate）、工作区目录与合并队列状态。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "coord_route",
    description:
      "提交结构化调度决策数组（accept 新开独立/串行工单、attach 并入在跑同工单、stop 终止工单、ignore 忽略）。可选附带 `replyText` 在同一次工具调用中向制作人返回简短调度答复，省去额外一轮 `coord_reply`。系统会自动读取并锚定制作人逐字原文作为权威依据，总控撰写 mandate/note 时仅可整理调度理解、已拍板硬约束、验收要求与「方案由 Worker 自主设计」授权，严禁篡改原话、反向改写硬约束或附带总控自己的技术方案、架构拓扑或实现路径。",
    inputSchema: {
      type: "object",
      required: ["decisions"],
      properties: {
        replyText: {
          type: "string",
          description:
            "可选：与本次路由同步发送给制作人的简短调度答复（同样受角色边界校验；填写后无需再单独调用 coord_reply）",
        },
        decisions: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: {
            type: "object",
            required: ["kind", "triggerId"],
            properties: {
              kind: { type: "string", enum: ["accept", "attach", "stop", "ignore", "update_deps"] },
              triggerId: { type: "string" },
              ticketId: { type: "string" },
              title: { type: "string" },
              mandate: {
                type: "string",
                description:
                  "总控对制作人诉求、已拍板决定、硬约束与验收要求的调度理解（系统会自动附带制作人逐字原文作为权威锚点；严禁反向改写硬约束、篡改原话或写入技术方案/拓扑/实现步骤）",
              },
              roleLabel: { type: "string" },
              taskType: {
                type: "string",
                enum: [...SCHEDULING_TASK_TYPES],
                description:
                  "可选兼容任务类型（design / coding / frontend_ui / art_audio / qa_verify / docs_ops / integration）",
              },
              activity: {
                type: "string",
                enum: [...DISPATCH_ACTIVITY_IDS],
                description: "可选任务活动（dispatch_coordinate / explore_decide / code_build / ui_visual / verify_review / merge_resolve / image_create / quick_assist）",
              },
              difficulty: {
                type: "string",
                enum: ["low", "medium", "high"],
                description: "可选任务难度（low / medium / high）",
              },
              requiredCapabilities: {
                type: "array",
                items: { type: "string" },
                description: "可选附加硬性模型能力需求（如 vision / image_generation / reasoning / long_context）",
              },
              requiredTags: {
                type: "array",
                items: { type: "string" },
                description: "可选矩阵能力列标签（核心 6 列：text / reasoning / coding / vision / image_generation / video_generation，或工作台已定义的 custom:* 自定义列）",
              },
              workspaceMode: {
                type: "string",
                enum: [
                  "shared_readonly",
                  "sparse_worktree",
                  "adaptive_worktree",
                  "full_worktree",
                  "isolated_worktree",
                  "serial_shared",
                ],
              },
              localKey: {
                type: "string",
                description: "可选：同批次内临时标识，供同批后续决策通过 dependsOnKeys 引用建立先后依赖",
              },
              dependsOn: {
                type: "array",
                items: { type: "string" },
                description:
                  "前置依赖工单 ID 数组；存在前置等待要求时必填，全部合入后才启动本工单（严禁仅在 mandate 口头写等待）",
              },
              dependsOnKeys: {
                type: "array",
                items: { type: "string" },
                description: "可选：引用同批次内前面 accept 项的 localKey 建立依赖关系",
              },
              dependencySpec: {
                type: "object",
                description:
                  "可选结构化依赖策略：barrier（snapshot_active=快照锁定当前活跃写工单，drain_writes=动态排空，none=默认）、barrierScope（write_tickets=排除纯调研单，all_active=含调研单）、condition（merged/settled/artifact_ready）、onFailure（hold_and_ask/fail_fast/proceed_on_settled）、explicitNoWait（明确不等现有任务时传 true）",
                properties: {
                  barrier: { type: "string", enum: ["none", "snapshot_active", "drain_writes"] },
                  barrierScope: { type: "string", enum: ["write_tickets", "all_active"] },
                  condition: { type: "string", enum: ["merged", "settled", "artifact_ready"] },
                  onFailure: { type: "string", enum: ["hold_and_ask", "fail_fast", "proceed_on_settled"] },
                  explicitNoWait: { type: "boolean" },
                  maxDrainDefers: { type: "integer", minimum: 0, maximum: 50 },
                },
              },
              addDependsOn: {
                type: "array",
                items: { type: "string" },
                description: "update_deps 专用：追加的前置工单 ID 列表",
              },
              removeDependsOn: {
                type: "array",
                items: { type: "string" },
                description: "update_deps 专用：移除的前置工单 ID 列表",
              },
              detachBarrier: {
                type: "boolean",
                description: "update_deps 专用：是否解除当前汇聚屏障",
              },
              providerId: { type: "string" },
              modelId: { type: "string" },
              note: {
                type: "string",
                description:
                  "总控对制作人补充诉求或硬约束的调度备注（系统会自动附带制作人补充原话逐字原文；严禁反向改写或写入技术方案/实现设计）",
              },
              reason: { type: "string" },
            },
          },
        },
      },
    },
  },
  {
    name: "coord_note",
    description:
      "向在跑工单追加只读跨工单背景事实（不扩大该工单授权范围，严禁夹带技术方案或设计决策）。",
    inputSchema: {
      type: "object",
      required: ["ticketId", "text"],
      properties: {
        ticketId: { type: "string" },
        text: { type: "string" },
      },
    },
  },
  {
    name: "coord_ask_user",
    description:
      "仅在制作人诉求存在缺失信息、歧义或待拍板硬约束时创建确认卡提问（禁止替 Worker 预拟技术方案或架构选型）。",
    inputSchema: {
      type: "object",
      required: ["question"],
      properties: {
        question: { type: "string" },
        options: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "coord_request_status",
    description: "向指定在跑工单请求一次进展汇报。",
    inputSchema: {
      type: "object",
      required: ["ticketId"],
      properties: {
        ticketId: { type: "string" },
      },
    },
  },
  {
    name: "coord_reply",
    description:
      "向当前对话线程汇报调度结果、工单状态、Worker 进度转呈或澄清说明（严禁输出任何技术方案、架构思路、拓扑概述、实现路径或未经工单验证的方案预告）。",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string" },
      },
    },
  },
];

export const GLOBAL_COORDINATOR_TOOLS: McpToolDefinition[] = [
  {
    name: "global_coord_list_projects",
    description:
      "只读列出当前制作人权限范围内所有项目的摘要（projectId / name / slug / engineType / status / activeWorkersCount / pendingDecisionCount / activeGoal / latestDigest）。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "global_coord_list_tickets",
    description:
      "只读列出跨项目或指定项目的活动工单与近期已完成工单标题索引（严格按用户权限过滤）。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        status: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_get_project_digest",
    description:
      "只读按需读取指定项目的 CONSTRAINTS.md 与 STATE_DIGEST.md 摘要（禁止读取源码）。",
    inputSchema: {
      type: "object",
      required: ["projectId"],
      properties: {
        projectId: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_get_ticket_report",
    description:
      "只读获取指定项目工单的结构化任务报告与交付摘要，用于跨项目进度汇报与结论转呈（严禁总控自行编造结论）。",
    inputSchema: {
      type: "object",
      required: ["projectId", "ticketId"],
      properties: {
        projectId: { type: "string" },
        ticketId: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_get_studio_health",
    description:
      "只读获取全工作室运行态势：Worker 并发槽位占用、队列长度、在线 ACP CLI 与可用模型、订阅额度池冷却、待拍板数与项目数。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "global_coord_list_capabilities",
    description:
      "只读查询工作室通用能力包或指定项目的能力清单（slug / name / description / category / engines / taskTypes），帮助总控准确分配 taskType。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string" },
        category: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
    },
  },
  {
    name: "global_coord_read_history",
    description:
      "只读查询工作室通用总控历史会话消息（含用户发言、确认卡选择/补充自由文本与已创建项目记录），支持关键词搜索与向前分页回溯。",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 60 },
        beforeMessageId: { type: "string" },
        query: { type: "string" },
        role: { type: "string", enum: ["all", "user", "dispatcher"] },
      },
    },
  },
  {
    name: "global_coord_create_project",
    description:
      "创建新的游戏项目并初始化工作区与默认调度线程（需 project_manage 权限；若传入 localPath 或 requireConfirmation=true 将弹出创建确认卡等待制作人拍板）。严禁在 idea 中夹带技术方案或架构设计。",
    inputSchema: {
      type: "object",
      required: ["name", "idea"],
      properties: {
        name: { type: "string", description: "项目名称（1-80 字符）" },
        idea: {
          type: "string",
          description: "制作人原始游戏想法或项目定位摘要（严禁写入技术方案或架构设计）",
        },
        engineType: {
          type: "string",
          enum: ["unity", "unreal", "godot", "web", "custom"],
        },
        genre: {
          type: "string",
          enum: ["tower_defense", "roguelike", "card", "puzzle", "adventure", "custom"],
        },
        artStyle: { type: "string" },
        localPath: {
          type: "string",
          description: "可选本地已有工程路径；填写时将自动弹确认卡由制作人核对路径",
        },
        autoStart: {
          type: "boolean",
          description: "默认 false；如由全局调度创建后继续用 global_coord_route 派单请保持 false",
        },
        requireConfirmation: { type: "boolean" },
        triggerId: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_update_project_status",
    description:
      "非破坏性调整项目生命周期状态（active / paused / archived），绝不删除代码或磁盘文件（需 project_manage 权限）。",
    inputSchema: {
      type: "object",
      required: ["projectId", "status"],
      properties: {
        projectId: { type: "string" },
        status: { type: "string", enum: ["active", "paused", "archived"] },
        reason: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_route",
    description:
      "提交跨项目调度决策数组（每条 accept/attach/stop 必须显式携带 projectId），可选附带 `replyText` 一步回复。系统会自动读取并锚定制作人逐字原文作为权威依据；严禁反向改写硬约束、篡改原话或输出技术方案、架构思路、拓扑或分步实现计划；具体方案归属目标项目 Worker 自主设计。",
    inputSchema: {
      type: "object",
      required: ["decisions"],
      properties: {
        replyText: { type: "string" },
        decisions: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: {
            type: "object",
            required: ["kind", "triggerId"],
            properties: {
              kind: { type: "string", enum: ["accept", "attach", "stop", "ignore", "update_deps"] },
              triggerId: { type: "string" },
              projectId: { type: "string" },
              ticketId: { type: "string" },
              title: { type: "string" },
              mandate: { type: "string" },
              roleLabel: { type: "string" },
              taskType: { type: "string", enum: [...SCHEDULING_TASK_TYPES] },
              activity: { type: "string", enum: [...DISPATCH_ACTIVITY_IDS] },
              difficulty: { type: "string", enum: ["low", "medium", "high"] },
              requiredCapabilities: { type: "array", items: { type: "string" } },
              requiredTags: {
                type: "array",
                items: { type: "string" },
                description: "可选矩阵能力列标签（核心 6 列：text / reasoning / coding / vision / image_generation / video_generation，或工作台已定义的 custom:* 自定义列）",
              },
              workspaceMode: {
                type: "string",
                enum: [
                  "shared_readonly",
                  "sparse_worktree",
                  "adaptive_worktree",
                  "full_worktree",
                  "isolated_worktree",
                  "serial_shared",
                ],
              },
              localKey: { type: "string", description: "可选：同项目同批临时键，供 dependsOnKeys 引用" },
              dependsOn: {
                type: "array",
                items: { type: "string" },
                description: "前置依赖工单 ID 数组（存在等待语义时必填）",
              },
              dependsOnKeys: {
                type: "array",
                items: { type: "string" },
                description: "引用同项目同批 accept 的 localKey",
              },
              dependencySpec: {
                type: "object",
                description:
                  "可选依赖策略：barrier（none/snapshot_active/drain_writes）、barrierScope（write_tickets/all_active）、condition、onFailure、explicitNoWait",
                properties: {
                  barrier: { type: "string", enum: ["none", "snapshot_active", "drain_writes"] },
                  barrierScope: { type: "string", enum: ["write_tickets", "all_active"] },
                  condition: { type: "string", enum: ["merged", "settled", "artifact_ready"] },
                  onFailure: { type: "string", enum: ["hold_and_ask", "fail_fast", "proceed_on_settled"] },
                  explicitNoWait: { type: "boolean" },
                  maxDrainDefers: { type: "integer", minimum: 0, maximum: 50 },
                },
              },
              addDependsOn: { type: "array", items: { type: "string" } },
              removeDependsOn: { type: "array", items: { type: "string" } },
              detachBarrier: { type: "boolean" },
              providerId: { type: "string" },
              modelId: { type: "string" },
              note: { type: "string" },
              reason: { type: "string" },
            },
          },
        },
      },
    },
  },
  {
    name: "global_coord_note",
    description:
      "向指定项目的在跑工单追加只读背景事实（不扩大授权范围，严禁夹带技术方案或设计决策）。",
    inputSchema: {
      type: "object",
      required: ["projectId", "ticketId", "text"],
      properties: {
        projectId: { type: "string" },
        ticketId: { type: "string" },
        text: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_retry_ticket",
    description:
      "重新排队重试指定项目下失败、受阻或已停止的工单并唤起 Worker 继续执行。",
    inputSchema: {
      type: "object",
      required: ["projectId", "ticketId"],
      properties: {
        projectId: { type: "string" },
        ticketId: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_request_status",
    description: "向指定项目正在运行的 Worker 工单请求一次即时进展汇报。",
    inputSchema: {
      type: "object",
      required: ["projectId", "ticketId"],
      properties: {
        projectId: { type: "string" },
        ticketId: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_ask_user",
    description:
      "当全局指令未明确目标项目或缺失关键业务约束时创建确认卡提问（禁止盲猜项目，禁止替 Worker 拟定技术选项）。",
    inputSchema: {
      type: "object",
      required: ["question"],
      properties: {
        question: { type: "string" },
        options: { type: "array", items: { type: "string" } },
        kind: { type: "string", enum: ["project_disambiguation", "clarification"] },
      },
    },
  },
  {
    name: "global_coord_reply",
    description:
      "向全局通用调度会话汇报跨项目状态汇总或澄清说明（严禁输出任何技术方案、架构思路、拓扑或实现预告；面向制作人禁止裸露内部工具名如 global_coord_*、engineType、messageId、triggerId 等）。",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_list_member_templates",
    description:
      "只读查询工作室可用的岗位成员模板与组织架构模板（含默认头像、职责与角色定位），供为目标项目组建团队前挑选。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "可选项目 ID（用于同时包含项目私有模板）" },
        kind: { type: "string", enum: ["bot", "human", "all"] },
        category: { type: "string" },
      },
    },
  },
  {
    name: "global_coord_add_project_member",
    description:
      "按模板为目标项目幂等添加一名机器人协作者（复用既有 MemberTemplateService 与权限边界，需 project_manage 权限）。",
    inputSchema: {
      type: "object",
      required: ["projectId", "templateIdOrSlug"],
      properties: {
        projectId: { type: "string" },
        templateIdOrSlug: { type: "string" },
        displayName: { type: "string" },
        title: { type: "string" },
        orgRole: { type: "string", enum: ["director", "lead", "member"] },
        reportsToMemberId: { type: "string" },
        avatar: {
          type: "object",
          properties: {
            presetId: { type: "string" },
            emoji: { type: "string" },
            color: { type: "string" },
          },
        },
      },
    },
  },
  {
    name: "global_coord_bootstrap_team",
    description:
      "按组织模板或成员配置清单为目标项目批量幂等组建团队（需 project_manage 权限；重复调用不会创建重复机器人）。",
    inputSchema: {
      type: "object",
      required: ["projectId"],
      properties: {
        projectId: { type: "string" },
        orgTemplateSlug: { type: "string" },
        members: {
          type: "array",
          maxItems: 20,
          items: {
            type: "object",
            required: ["templateIdOrSlug"],
            properties: {
              templateIdOrSlug: { type: "string" },
              displayName: { type: "string" },
              title: { type: "string" },
              orgRole: { type: "string", enum: ["director", "lead", "member"] },
              reportsToMemberId: { type: "string" },
              avatar: {
                type: "object",
                properties: {
                  presetId: { type: "string" },
                  emoji: { type: "string" },
                  color: { type: "string" },
                },
              },
            },
          },
        },
      },
    },
  },
];

export function buildTaskReportMcpJsonSchema(extraDescription?: string): Record<string, unknown> {
  return {
    type: "object",
    description:
      extraDescription ||
      "类型化结构化任务报告（收口至独立任务报告体系，不污染 Wiki）：请按任务性质选择 reportType 并填写对应 typedData，让制作人一眼看清做法、关键决策点与效果。",
    properties: {
      reportType: {
        type: "string",
        enum: [...TASK_REPORT_TYPES],
        description:
          "任务报告类型：engineering_feature（功能架构）/ bugfix_investigation（缺陷修复）/ ui_ux_craft（界面交互）/ art_asset（美术视听）/ game_design（玩法策划）/ research_evaluation（调研评估）/ qa_verification（QA验收）/ release_ops（发布运维）",
      },
      executiveSummary: {
        type: "string",
        description: "1-2 句任务核心总结（做了什么、怎么做的、效果如何）",
      },
      decisions: {
        type: "array",
        description: "关键决策数组；每项必须包含 title（决策主题）与 decision（具体结论）",
        items: {
          type: "object",
          required: ["title", "decision"],
          properties: {
            title: { type: "string", description: "必填：决策主题" },
            decision: { type: "string", description: "必填：拍板结论" },
            rationale: { type: "string" },
            alternatives: { type: "array", items: { type: "string" } },
            owner: {
              type: "string",
              enum: ["producer", "worker", "constraint", "team"],
            },
          },
        },
      },
      technicalChoices: {
        type: "array",
        description:
          "技术选型数组；每项必须包含 topic（选型主题）、chosen（最终选择）与 rationale（选择依据）",
        items: {
          type: "object",
          required: ["topic", "chosen", "rationale"],
          properties: {
            topic: { type: "string", description: "必填：选型主题" },
            chosen: { type: "string", description: "必填：最终选用方案" },
            alternatives: { type: "array", items: { type: "string" } },
            rationale: { type: "string", description: "必填：选型依据" },
            tradeoffs: { type: "string" },
          },
        },
      },
      architecture: {
        type: "object",
        properties: {
          overview: { type: "string" },
          modules: {
            type: "array",
            items: {
              type: "object",
              required: ["name", "responsibility"],
              properties: {
                name: { type: "string" },
                responsibility: { type: "string" },
                paths: { type: "array", items: { type: "string" } },
              },
            },
          },
          dataFlow: { type: "string" },
          boundaries: { type: "array", items: { type: "string" } },
          diagramMermaid: { type: "string" },
        },
      },
      implementation: {
        type: "object",
        properties: {
          approach: { type: "string" },
          steps: { type: "array", items: { type: "string" } },
          changedFiles: { type: "array", items: { type: "string" } },
        },
      },
      outcome: {
        type: "object",
        properties: {
          achieved: { type: "string" },
          metrics: { type: "array", items: { type: "string" } },
          verification: { type: "string" },
          risksOrFollowups: { type: "array", items: { type: "string" } },
        },
      },
      typedData: {
        type: "object",
        description: "与 reportType 对应的领域专属数据（非本领域留空即可）",
        properties: {
          bugfix: {
            type: "object",
            properties: {
              symptom: { type: "string" },
              reproductionSteps: { type: "array", items: { type: "string" } },
              rootCause: { type: "string" },
              fixStrategy: { type: "string" },
              regressionChecks: { type: "array", items: { type: "string" } },
              blastRadius: { type: "string" },
            },
          },
          uiUx: {
            type: "object",
            properties: {
              visualDirection: { type: "string" },
              interactionChanges: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    area: { type: "string" },
                    before: { type: "string" },
                    after: { type: "string" },
                    rationale: { type: "string" },
                  },
                },
              },
              designTokensOrStyles: { type: "array", items: { type: "string" } },
              responsiveAndThemeChecks: { type: "array", items: { type: "string" } },
              visualShowcasePaths: { type: "array", items: { type: "string" } },
            },
          },
          artAudio: {
            type: "object",
            properties: {
              creativeDirection: { type: "string" },
              styleRationale: { type: "string" },
              assetSpecs: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    assetType: {
                      type: "string",
                      enum: ["2d", "3d", "vfx", "ui", "audio", "shader", "other"],
                    },
                    path: { type: "string" },
                    specs: { type: "string" },
                    notes: { type: "string" },
                  },
                },
              },
              productionPipeline: { type: "string" },
              engineIntegrationNotes: { type: "string" },
              reviewChecklist: { type: "array", items: { type: "string" } },
            },
          },
          design: {
            type: "object",
            properties: {
              designGoals: { type: "array", items: { type: "string" } },
              coreMechanics: { type: "string" },
              balanceAndFormulas: { type: "string" },
              requirementStates: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    item: { type: "string" },
                    state: { type: "string", enum: ["locked", "target", "assumption"] },
                    note: { type: "string" },
                  },
                },
              },
              playerFlowOrScenarios: { type: "array", items: { type: "string" } },
              openQuestions: { type: "array", items: { type: "string" } },
            },
          },
          research: {
            type: "object",
            properties: {
              researchQuestions: { type: "array", items: { type: "string" } },
              methodology: { type: "string" },
              findings: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    claim: { type: "string" },
                    evidence: { type: "string" },
                    confidence: { type: "string", enum: ["verified", "inferred", "pending"] },
                  },
                },
              },
              optionsComparison: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    option: { type: "string" },
                    pros: { type: "array", items: { type: "string" } },
                    cons: { type: "array", items: { type: "string" } },
                    verdict: { type: "string", enum: ["recommended", "viable", "rejected"] },
                  },
                },
              },
              recommendation: { type: "string" },
              nextActions: { type: "array", items: { type: "string" } },
            },
          },
          qa: {
            type: "object",
            properties: {
              verdict: { type: "string", enum: ["pass", "conditional_pass", "fail"] },
              testScope: { type: "string" },
              testMatrix: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    area: { type: "string" },
                    method: { type: "string" },
                    result: { type: "string", enum: ["pass", "fail", "skipped"] },
                    evidence: { type: "string" },
                  },
                },
              },
              defects: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    severity: { type: "string", enum: ["hard_fail", "p1", "p2"] },
                    title: { type: "string" },
                    detail: { type: "string" },
                    status: { type: "string", enum: ["open", "fixed", "waived"] },
                  },
                },
              },
              coverageSummary: { type: "string" },
            },
          },
          releaseOps: {
            type: "object",
            properties: {
              releaseScope: { type: "string" },
              changeLog: { type: "array", items: { type: "string" } },
              artifacts: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    target: { type: "string" },
                    status: { type: "string" },
                    notes: { type: "string" },
                  },
                },
              },
              operationsSteps: { type: "array", items: { type: "string" } },
              rollbackPlan: { type: "string" },
            },
          },
        },
      },
      processArtifactPaths: {
        type: "array",
        items: { type: "string" },
      },
      wikiDocsUpdated: {
        type: "array",
        items: { type: "string" },
      },
    },
  };
}

export const WORKSPACE_READONLY_TOOLS: McpToolDefinition[] = [
  {
    name: "workspace_list_repo_tree",
    description:
      "列出仓库目录树（基于 git ls-tree），每项明确标注 checkedOut / isLfs / sizeBytes，防止把稀疏未检出文件误判为缺失。",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        prefix: { type: "string" },
        maxDepth: { type: "integer", minimum: 1, maximum: 20 },
        includeMeta: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 1000 },
      },
    },
  },
  {
    name: "workspace_read_repo_file",
    description:
      "安全只读读取仓库文件；若目标文件尚未在稀疏工作树检出或处于 pinned_commit 模式，则通过 git show 透明读取（零写盘，自动脱敏）。",
    inputSchema: {
      type: "object",
      required: ["path"],
      properties: {
        workspaceId: { type: "string" },
        path: { type: "string" },
        startLine: { type: "integer", minimum: 1 },
        endLine: { type: "integer", minimum: 1 },
      },
    },
  },
  {
    name: "workspace_search_repo",
    description: "通过只读 git grep 在仓库中检索字面文本（自动过滤敏感文件并脱敏）。",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        workspaceId: { type: "string" },
        query: { type: "string" },
        pathPrefix: { type: "string" },
        caseSensitive: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
    },
  },
  {
    name: "workspace_git_info",
    description: "返回当前工作区分支、HEAD 提交、脏状态、工作区模式、稀疏范围与 Unity/LFS/子模块探测信息。",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
      },
    },
  },
];

export const WORKSPACE_WRITE_TOOLS: McpToolDefinition[] = [
  {
    name: "workspace_expand_paths",
    description:
      "在 sparse_worktree / adaptive_worktree 模式下按需增量扩展稀疏检出路径（自动补齐 .meta 与 .asmdef 依赖，受 maxSparseCheckoutMb 预算保护）。",
    inputSchema: {
      type: "object",
      required: ["paths"],
      properties: {
        workspaceId: { type: "string" },
        paths: { type: "array", minItems: 1, maxItems: 64, items: { type: "string" } },
        includeMeta: { type: "boolean" },
        resolveAsmdef: { type: "boolean" },
        pullLfs: { type: "boolean" },
        reason: { type: "string" },
      },
    },
  },
];

export const WORKSPACE_UPGRADE_TOOLS: McpToolDefinition[] = [
  {
    name: "workspace_request_upgrade",
    description:
      "申请单调升级工作区模式（如 shared_readonly -> sparse_worktree 或 sparse/adaptive -> full_worktree）。只读升可写未获人类授权时会返回 approval_required 决策卡，严禁自行提权。",
    inputSchema: {
      type: "object",
      required: ["targetMode", "reason"],
      properties: {
        workspaceId: { type: "string" },
        targetMode: {
          type: "string",
          enum: ["shared_readonly", "sparse_worktree", "adaptive_worktree", "full_worktree"],
        },
        reason: { type: "string" },
        targetPaths: { type: "array", items: { type: "string" } },
        fullCheckoutReason: { type: "string" },
      },
    },
  },
];

export const WORKSPACE_TOOLS: McpToolDefinition[] = [
  ...WORKSPACE_READONLY_TOOLS,
  ...WORKSPACE_WRITE_TOOLS,
  ...WORKSPACE_UPGRADE_TOOLS,
];

const TASK_REPORT_MCP_JSON_SCHEMA: Record<string, unknown> = buildTaskReportMcpJsonSchema();

export const WORKER_TOOLS: McpToolDefinition[] = [
  {
    name: "worker_read_context",
    description: "读取当前工单任务书、附加要求、只读背景备注与上游上下文。",
    inputSchema: {
      type: "object",
      properties: {
        offset: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "worker_report",
    description:
      "汇报工单状态（progress/ready/blocked/failed/dropped），需要人类拍板时传 humanAction；结单（state='ready'）时建议附带结构化 taskReport（含决策、实施、技术选型与理由、达成效果、整体架构设计）。",
    inputSchema: {
      type: "object",
      required: ["state", "summary"],
      properties: {
        state: { type: "string", enum: ["progress", "ready", "blocked", "failed", "dropped"] },
        summary: { type: "string" },
        humanAction: {
          type: "string",
          description: "可选：需要制作人拍板/确认的问题；无需人类介入时省略该字段。",
        },
        deliverables: { type: "array", items: { type: "string" } },
        taskReport: TASK_REPORT_MCP_JSON_SCHEMA,
      },
    },
  },
  {
    name: "worker_handback",
    description: "当被合并/追加的新消息超出当前工单范围时，原样退回总控重新拆单。",
    inputSchema: {
      type: "object",
      required: ["triggerId", "reason"],
      properties: {
        triggerId: { type: "string" },
        reason: { type: "string" },
      },
    },
  },
  {
    name: "worker_request_merge",
    description:
      "在隔离 Worktree 完成开发提交并通过自测后，正式提交本地合入队列等待 L0 门禁与合入主干；建议附带结构化 taskReport（decisions[].title/decision，technicalChoices[].topic/chosen/rationale，architecture.modules[].name/responsibility）。",
    inputSchema: {
      type: "object",
      required: ["summary"],
      properties: {
        summary: { type: "string" },
        verificationEvidence: { type: "string" },
        taskReport: TASK_REPORT_MCP_JSON_SCHEMA,
      },
    },
  },
  {
    name: "worker_check_inputs",
    description: "拉取工单运行期间新到但尚未读取的追单（attach/note/human_reply）输入并标记已读。",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "worker_read_session",
    description:
      "按 seq 游标只读分页回看当前工单的历史对话与汇报（跨 CLI 交接后按需查阅前序细节，默认只读对话避免噪音）。",
    inputSchema: {
      type: "object",
      properties: {
        afterSeq: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 60 },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
      },
    },
  },
  {
    name: "worker_search_session",
    description: "在当前工单持久化历史对话与工具轨迹中按关键词检索相关片段。",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
        limit: { type: "integer", minimum: 1, maximum: 40 },
      },
    },
  },
  {
    name: "worker_consult_peer",
    description:
      "跨 CLI 发起一次严格只读的专家会诊（目标 CLI 不可修改工作区），仅在遇到复杂架构、并发或领域难题需要第二意见时按需调用。",
    inputSchema: {
      type: "object",
      required: ["question"],
      properties: {
        question: { type: "string" },
        targetProviderId: { type: "string" },
        targetModelId: { type: "string" },
        targetTaskType: { type: "string", enum: [...SCHEDULING_TASK_TYPES] },
        targetActivity: { type: "string", enum: [...DISPATCH_ACTIVITY_IDS] },
        requiredCapabilities: { type: "array", items: { type: "string" } },
        requiredTags: {
          type: "array",
          items: { type: "string" },
          description: "可选矩阵能力列标签（核心 6 列：text / reasoning / coding / vision / image_generation / video_generation，或工作台已定义的 custom:* 自定义列）",
        },
        focusFiles: { type: "array", items: { type: "string" } },
        screenshotPaths: { type: "array", items: { type: "string" } },
        includeTicketImages: { type: "boolean" },
      },
    },
  },
  {
    name: "worker_request_review",
    description:
      "合入前主动请求异构 CLI / 模型进行只读独立盲审（基于工单原始需求与 Git Diff，返回结构化 verdict 与 findings）。",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        focusAreas: { type: "array", items: { type: "string" } },
        targetProviderId: { type: "string" },
        targetModelId: { type: "string" },
        requiredCapabilities: { type: "array", items: { type: "string" } },
        requiredTags: {
          type: "array",
          items: { type: "string" },
          description: "可选矩阵能力列标签（核心 6 列：text / reasoning / coding / vision / image_generation / video_generation，或工作台已定义的 custom:* 自定义列）",
        },
        visualReview: { type: "boolean" },
        screenshotPaths: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "worker_delegate_stage",
    description:
      "在当前阶段提交完毕后，把同一隔离 Worktree 单写者安全交棒给更擅长下一阶段（如前端 UI / 测试 / 视觉资产）的目标 CLI/模型继续完成并合入。",
    inputSchema: {
      type: "object",
      required: ["handoffSummary", "nextStageMandate"],
      properties: {
        handoffSummary: { type: "string" },
        nextStageMandate: { type: "string" },
        targetTaskType: { type: "string", enum: [...SCHEDULING_TASK_TYPES] },
        targetActivity: { type: "string", enum: [...DISPATCH_ACTIVITY_IDS] },
        difficulty: { type: "string", enum: ["low", "medium", "high"] },
        requiredCapabilities: { type: "array", items: { type: "string" } },
        requiredTags: {
          type: "array",
          items: { type: "string" },
          description: "可选矩阵能力列标签（核心 6 列：text / reasoning / coding / vision / image_generation / video_generation，或工作台已定义的 custom:* 自定义列）",
        },
        targetProviderId: { type: "string" },
        targetModelId: { type: "string" },
      },
    },
  },
  ...WORKSPACE_TOOLS,
];

export const PEER_TOOLS: McpToolDefinition[] = [
  {
    name: "worker_read_session",
    description: "只读分页查看当前工单的历史对话与汇报（供专家会诊/盲审了解上下文）。",
    inputSchema: {
      type: "object",
      properties: {
        afterSeq: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 60 },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
      },
    },
  },
  {
    name: "worker_search_session",
    description: "在当前工单持久化历史记录中搜索关键词。",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
        limit: { type: "integer", minimum: 1, maximum: 40 },
      },
    },
  },
];

export const INTEGRATOR_TOOLS: McpToolDefinition[] = [
  {
    name: "worker_read_session",
    description: "只读分页查看待合入工单的前序执行对话与阶段汇报。",
    inputSchema: {
      type: "object",
      properties: {
        afterSeq: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 60 },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
      },
    },
  },
  {
    name: "worker_search_session",
    description: "在待合入工单的历史对话与工具记录中搜索关键词。",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        scope: { type: "string", enum: ["conversation", "tools", "all"] },
        limit: { type: "integer", minimum: 1, maximum: 40 },
      },
    },
  },
  {
    name: "integrator_report_resolved",
    description:
      "在合入工作区解决完非功能性冲突或门禁问题、清理全部冲突标记并验证提交后，通知合并队列继续自动合入。",
    inputSchema: {
      type: "object",
      required: ["summary"],
      properties: {
        summary: { type: "string" },
        conflictCategory: {
          type: "string",
          enum: ["non_functional", "gate_failure"],
        },
      },
    },
  },
  {
    name: "integrator_escalate",
    description:
      "上报无法由当前轮次自动解决的问题：仅当两侧修改在功能行为上确有冲突时传 conflictType='functional_conflict'（跳过升档直报制作人）；若功能上不冲突但当前档位解决不了，传 conflictType='needs_escalation' 触发能力升档再试；已升档仍无法解决传 'technical_unresolved'。",
    inputSchema: {
      type: "object",
      required: ["reason"],
      properties: {
        reason: { type: "string" },
        conflictType: {
          type: "string",
          enum: ["functional_conflict", "needs_escalation", "technical_unresolved"],
        },
        functionalConflictPoints: {
          type: "array",
          items: {
            type: "object",
            required: ["featureArea", "incomingBehavior", "mainlineBehavior"],
            properties: {
              featureArea: { type: "string" },
              incomingBehavior: { type: "string" },
              mainlineBehavior: { type: "string" },
              tradeOff: { type: "string" },
            },
          },
        },
        attemptedSteps: { type: "string" },
        recommendedAction: { type: "string" },
      },
    },
  },
];

export const EXPLORER_TOOLS: McpToolDefinition[] = [
  {
    name: "explorer_update_plan",
    description:
      "在 C2 只读创意探索期间创建或原地修订当前项目的创意报告（proposalMd 写完整创意构想与方案权衡，openQuestions 放最多 3 个待确认分歧，tasks 写结构化拟拆分工单清单，changeSummary 与 resolvedAnnotationIds 记录本轮修订吸纳了哪些批注）。不要把长篇创意内容发往主总控对话。",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        planId: { type: "string" },
        title: { type: "string" },
        summary: { type: "string" },
        proposalMd: { type: "string" },
        changeSummary: { type: "string" },
        resolvedAnnotationIds: { type: "array", items: { type: "string" } },
        openQuestions: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "question"],
            properties: {
              id: { type: "string" },
              question: { type: "string" },
              options: { type: "array", items: { type: "string" } },
              recommendedOption: { type: "string" },
              selectedOption: { type: ["string", "null"] },
              resolved: { type: "boolean" },
            },
          },
        },
        status: { type: "string", enum: ["exploring", "ready"] },
        lane: { type: "string", enum: ["L3_tech_explore", "L3_visual_anchor"] },
        goals: { type: "array", items: { type: "string" } },
        nonGoals: { type: "array", items: { type: "string" } },
        lockedDecisions: { type: "array", items: { type: "string" } },
        defaultAssumptions: { type: "array", items: { type: "string" } },
        visualAnchorRefs: { type: "array", items: { type: "string" } },
        previewHtmlPath: { type: ["string", "null"] },
        acceptanceCriteria: { type: "array", items: { type: "string" } },
        tasks: {
          type: "array",
          items: {
            type: "object",
            required: ["key", "title", "goal"],
            properties: {
              key: { type: "string" },
              title: { type: "string" },
              goal: { type: "string" },
              roleLabel: { type: "string" },
              taskType: { type: "string", enum: [...SCHEDULING_TASK_TYPES] },
              activity: { type: "string", enum: [...DISPATCH_ACTIVITY_IDS] },
              difficulty: { type: "string", enum: ["low", "medium", "high"] },
              requiredCapabilities: { type: "array", items: { type: "string" } },
              executionGranularity: { type: "string", enum: ["ticket", "substep"] },
              targetFiles: { type: "array", items: { type: "string" } },
              dependsOnKeys: { type: "array", items: { type: "string" } },
              acceptanceCriteria: { type: "array", items: { type: "string" } },
              verificationCommand: { type: "string" },
              selected: { type: "boolean" },
            },
          },
        },
      },
    },
  },
  {
    name: "explorer_ask_user",
    description:
      "将最多 3 个关键待拍板问题收纳进创意报告的「待确认决策」区（不会在主总控对话流刷出决策卡）。首个选项附带推荐默认。",
    inputSchema: {
      type: "object",
      required: ["question"],
      properties: {
        planId: { type: "string" },
        question: { type: "string" },
        options: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "explorer_reply",
    description: "将简短修订说明写入创意报告内部（不会向主总控对话流插入长文气泡）。",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string" },
      },
    },
  },
];

export const BOT_TOOLS: McpToolDefinition[] = [
  { name: "org_members", description: "列出项目内当前启用的成员及角色/汇报关系。", inputSchema: { type: "object", properties: {} } },
  { name: "org_item_list", description: "列出项目 Work Items（可选按状态或认领人过滤）。", inputSchema: { type: "object", properties: { status: { type: "string" }, assigneeMemberId: { type: "string" } } } },
  { name: "org_item_show", description: "查看单个 Work Item 详情、清单与关联工单。", inputSchema: { type: "object", required: ["itemId"], properties: { itemId: { type: "string" } } } },
  { name: "org_thread_read", description: "读取当前可见讨论线程的消息。", inputSchema: { type: "object", properties: { threadId: { type: "string" } } } },
  { name: "org_inbox", description: "查看当前 Bot 成员的收件箱投递。", inputSchema: { type: "object", properties: {} } },
  { name: "org_ticket_status", description: "查询项目 CLI 工单状态（只读）。", inputSchema: { type: "object", properties: { ticketId: { type: "string" } } } },
  { name: "org_report_read", description: "读取工单结构化任务报告。", inputSchema: { type: "object", required: ["ticketId"], properties: { ticketId: { type: "string" } } } },
  { name: "org_explore_read", description: "读取项目 C2 只读探索方案。", inputSchema: { type: "object", properties: {} } },
  { name: "org_model_pool", description: "查看当前已选模型池及各模型能力配置（只读，不含未选模型）。", inputSchema: { type: "object", properties: {} } },
  { name: "org_read_doc", description: "（R1）只读查阅白名单项目文档（≤16KB，自动脱敏）。", inputSchema: { type: "object", required: ["path"], properties: { path: { type: "string" } } } },
  { name: "org_read_artifact", description: "（R1）只读查阅本项目交付产物元数据与文本预览。", inputSchema: { type: "object", required: ["artifactId"], properties: { artifactId: { type: "string" } } } },
  { name: "org_read_diff_summary", description: "（R2）只读查看 git diff --stat 或受控文件切片（≤200行）。", inputSchema: { type: "object", properties: { ticketId: { type: "string" }, path: { type: "string" }, startLine: { type: "number" }, endLine: { type: "number" } } } },
  { name: "org_send", description: "向成员或线程发送协调消息（status 永不唤醒，assign 仅限下级）。", inputSchema: { type: "object", required: ["bodyMd"], properties: { msgType: { type: "string" }, threadId: { type: "string" }, subject: { type: "string" }, bodyMd: { type: "string" }, recipientMemberIds: { type: "array", items: { type: "string" } }, workItemId: { type: "string" }, replyToMessageId: { type: "string" } } } },
  { name: "org_reply", description: "回复指定消息。", inputSchema: { type: "object", required: ["bodyMd"], properties: { replyToMessageId: { type: "string" }, threadId: { type: "string" }, bodyMd: { type: "string" } } } },
  { name: "org_ask_human", description: "就 Work Item 向人类成员发起 needs_you 决策卡。", inputSchema: { type: "object", required: ["itemId", "question"], properties: { itemId: { type: "string" }, targetMemberId: { type: "string" }, question: { type: "string" }, options: { type: "array", items: { type: "string" } }, recommendedIndex: { type: "number" }, multiSelect: { type: "boolean" } } } },
  { name: "org_item_add", description: "创建新的 Work Item（必须包含 doneMeans）。", inputSchema: { type: "object", required: ["title"], properties: { title: { type: "string" }, descriptionMd: { type: "string" }, doneMeans: { type: "string" }, itemType: { type: "string" }, priority: { type: "string" }, parentItemId: { type: "string" }, assigneeMemberId: { type: "string" } } } },
  { name: "org_item_set", description: "更新 Work Item 字段或流转状态（带乐观锁 expectedVersion）。", inputSchema: { type: "object", required: ["itemId", "expectedVersion"], properties: { itemId: { type: "string" }, expectedVersion: { type: "number" }, status: { type: "string" }, title: { type: "string" }, descriptionMd: { type: "string" }, doneMeans: { type: "string" }, progressPct: { type: "number" }, waitingNote: { type: "string" }, blockedReason: { type: "string" }, reason: { type: "string" } } } },
  { name: "org_item_comment", description: "在 Work Item 追加评论记录。", inputSchema: { type: "object", required: ["itemId", "bodyMd"], properties: { itemId: { type: "string" }, bodyMd: { type: "string" } } } },
  { name: "org_item_link", description: "在 Work Item 上添加关联引用。", inputSchema: { type: "object", required: ["itemId", "kind", "ref"], properties: { itemId: { type: "string" }, kind: { type: "string" }, ref: { type: "string" } } } },
  {
    name: "org_record_decision",
    description: "在任务内记录一条结构化关键决策（含拍板依据、方案对比与排除原因，默认留在任务内不写入文档域）。",
    inputSchema: {
      type: "object",
      required: ["itemId", "title"],
      properties: {
        itemId: { type: "string" },
        title: { type: "string" },
        status: { type: "string", enum: ["open", "decided", "superseded"] },
        rationale: { type: "string" },
        options: {
          type: "array",
          maxItems: 10,
          items: {
            type: "object",
            required: ["label"],
            properties: {
              label: { type: "string" },
              pros: { type: "string" },
              cons: { type: "string" },
              chosen: { type: "boolean" },
            },
          },
        },
        traceRef: { type: "string" },
      },
    },
  },
  { name: "org_item_done", description: "标记 Work Item 为已完成。", inputSchema: { type: "object", required: ["itemId", "expectedVersion"], properties: { itemId: { type: "string" }, expectedVersion: { type: "number" }, force: { type: "boolean" }, reason: { type: "string" } } } },
  { name: "org_item_cancel", description: "取消 Work Item（需填写原因）。", inputSchema: { type: "object", required: ["itemId", "expectedVersion", "reason"], properties: { itemId: { type: "string" }, expectedVersion: { type: "number" }, reason: { type: "string" } } } },
  {
    name: "org_route_ticket",
    description:
      "为当前成员派发单个或批量 DAG CLI Worker 执行工单（支持单工单参数与 items[] 批量 DAG、missionId/batchId/dependsOnTicketIds；禁止在 mandate 中夹带技术方案预览）。",
    inputSchema: {
      type: "object",
      properties: {
        itemId: { type: "string" },
        title: { type: "string" },
        mandate: { type: "string" },
        roleLabel: { type: "string" },
        taskType: { type: "string" },
        sessionPurpose: {
          type: "string",
          enum: ["implement", "explore", "verify_qa", "review", "ad_hoc"],
        },
        providerId: { type: "string" },
        modelId: { type: "string" },
        modelEffort: { type: "string" },
        dependsOnTicketIds: { type: "array", items: { type: "string" } },
        summaryRef: { type: "string" },
        artifactIds: { type: "array", items: { type: "string" } },
        missionId: { type: "string" },
        batchId: { type: "string" },
        localKey: { type: "string" },
        dependsOnKeys: { type: "array", items: { type: "string" } },
        dependencySpec: {
          type: "object",
          properties: {
            barrier: { type: "string", enum: ["none", "snapshot_active", "drain_writes"] },
            barrierScope: { type: "string", enum: ["write_tickets", "all_active"] },
            condition: { type: "string", enum: ["merged", "settled", "artifact_ready"] },
            onFailure: { type: "string", enum: ["hold_and_ask", "fail_fast", "proceed_on_settled"] },
            explicitNoWait: { type: "boolean" },
            maxDrainDefers: { type: "integer", minimum: 0, maximum: 50 },
          },
        },
        items: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: {
            type: "object",
            required: ["title", "mandate"],
            properties: {
              itemId: { type: "string" },
              title: { type: "string" },
              mandate: { type: "string" },
              roleLabel: { type: "string" },
              taskType: { type: "string" },
              sessionPurpose: {
                type: "string",
                enum: ["implement", "explore", "verify_qa", "review", "ad_hoc"],
              },
              providerId: { type: "string" },
              modelId: { type: "string" },
              modelEffort: { type: "string" },
              dependsOnTicketIds: { type: "array", items: { type: "string" } },
              summaryRef: { type: "string" },
              artifactIds: { type: "array", items: { type: "string" } },
              localKey: { type: "string" },
              dependsOnKeys: { type: "array", items: { type: "string" } },
              dependencySpec: {
                type: "object",
                properties: {
                  barrier: { type: "string", enum: ["none", "snapshot_active", "drain_writes"] },
                  barrierScope: { type: "string", enum: ["write_tickets", "all_active"] },
                  condition: { type: "string", enum: ["merged", "settled", "artifact_ready"] },
                  onFailure: { type: "string", enum: ["hold_and_ask", "fail_fast", "proceed_on_settled"] },
                  explicitNoWait: { type: "boolean" },
                  maxDrainDefers: { type: "integer", minimum: 0, maximum: 50 },
                },
              },
            },
          },
        },
      },
    },
  },
  {
    name: "org_explore",
    description: "发起只读 Explorer 探索计划。",
    inputSchema: {
      type: "object",
      required: ["goal"],
      properties: {
        goal: { type: "string" },
        itemId: { type: "string" },
        missionId: { type: "string" },
      },
    },
  },
  {
    name: "org_retry_ticket",
    description: "重试已失败或已停止的工单。",
    inputSchema: {
      type: "object",
      required: ["ticketId"],
      properties: {
        ticketId: { type: "string" },
        reason: { type: "string" },
      },
    },
  },
  {
    name: "org_stop_ticket",
    description: "停止运行中或排队中的工单。",
    inputSchema: {
      type: "object",
      required: ["ticketId"],
      properties: {
        ticketId: { type: "string" },
        reason: { type: "string" },
      },
    },
  },
  {
    name: "org_message_ticket",
    description: "向自己或有权管理的执行工单实时插话或无损唤醒续聊（支持 interrupt）。",
    inputSchema: {
      type: "object",
      required: ["ticketId", "message"],
      properties: {
        ticketId: { type: "string" },
        message: { type: "string" },
        interrupt: { type: "boolean" },
        artifactIds: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "org_create_group",
    description: "发起本项目内受护栏约束的动态对齐群聊（须具备 create_group 权限且受 auto_group_mode 控制）。",
    inputSchema: {
      type: "object",
      required: ["title", "participantMemberIds"],
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        participantMemberIds: { type: "array", minItems: 1, maxItems: 20, items: { type: "string" } },
        missionId: { type: "string" },
        workItemId: { type: "string" },
        maxMessages: { type: "integer", minimum: 1, maximum: 50 },
        maxTurnsPerMember: { type: "integer", minimum: 1, maximum: 10 },
        mentionOnly: { type: "boolean" },
        initialPromptMd: { type: "string" },
      },
    },
  },
  {
    name: "org_conclude_group",
    description: "结束并可选归档动态对齐群聊，以 <=300 字精简结论按引用回贴父线程或关联任务（归档后严禁再向该群发消息）。",
    inputSchema: {
      type: "object",
      required: ["threadId", "summaryMd"],
      properties: {
        threadId: { type: "string" },
        summaryMd: { type: "string" },
        archive: { type: "boolean" },
        missionId: { type: "string" },
      },
    },
  },
  { name: "org_propose_member", description: "提议新增项目成员（须经具备 manage_org 权限的人类审批，绝不直接创建）。", inputSchema: { type: "object", required: ["displayName"], properties: { kind: { type: "string" }, templateIdOrSlug: { type: "string" }, archetypeId: { type: "string" }, displayName: { type: "string" }, title: { type: "string" }, orgRole: { type: "string" }, purposeMd: { type: "string" }, reportsToMemberId: { type: "string" } } } },
  {
    name: "org_update_work_item",
    description: "更新归属 Work Item 字段或显式流转状态（支持 status='in_review' 别名；reviewPolicy 仅限 director/人类修改）。",
    inputSchema: {
      type: "object",
      required: ["itemId", "expectedVersion"],
      properties: {
        itemId: { type: "string" },
        expectedVersion: { type: "number" },
        status: {
          type: "string",
          enum: ["planned", "in_progress", "in_review", "waiting", "needs_you", "blocked", "done", "canceled"],
        },
        priority: {
          type: "string",
          description: "优先级（p0/p1/p2/p3，兼容 urgent/high/medium/low 与大小写）",
        },
        lifecycleStage: {
          type: "string",
          enum: ["backlog", "planning", "executing", "reviewing", "completed"],
        },
        reviewPolicy: { type: "string", enum: ["require_review", "auto_complete"] },
        title: { type: "string" },
        descriptionMd: { type: "string" },
        doneMeans: { type: "string" },
        progressPct: { type: "number" },
        waitingNote: { type: "string" },
        blockedReason: { type: "string" },
        reason: { type: "string" },
      },
    },
  },
  {
    name: "org_submit_work_item_for_review",
    description: "复核子会话与验收结果后，将 Work Item 显式推进至待审阅（in_review）并通知需求方人类审阅。",
    inputSchema: {
      type: "object",
      required: ["itemId", "expectedVersion", "summary"],
      properties: {
        itemId: { type: "string" },
        expectedVersion: { type: "number" },
        summary: { type: "string" },
        reportTaskId: { type: "string" },
        notifyRequester: { type: "boolean" },
      },
    },
  },
  {
    name: "org_complete_work_item",
    description: "显式完成 Work Item（仅 reviewPolicy='auto_complete' 允许机器人直接结项；默认 require_review 请改用 org_submit_work_item_for_review）。",
    inputSchema: {
      type: "object",
      required: ["itemId", "expectedVersion"],
      properties: {
        itemId: { type: "string" },
        expectedVersion: { type: "number" },
        summary: { type: "string" },
        reason: { type: "string" },
        force: { type: "boolean" },
      },
    },
  },
];

export const BOT_TOOL_NAMES: readonly string[] = ALL_GSORG_TOOL_NAMES_WITH_REVIEW;

export const TOOLS_BY_ROLE: Record<SessionRole, McpToolDefinition[]> = {
  coordinator: COORDINATOR_TOOLS,
  global_coordinator: GLOBAL_COORDINATOR_TOOLS,
  explorer: EXPLORER_TOOLS,
  worker: WORKER_TOOLS,
  integrator: INTEGRATOR_TOOLS,
  peer: PEER_TOOLS,
  bot: BOT_TOOLS,
};

export const TOOL_NAMES_BY_ROLE: Record<SessionRole, Set<string>> = {
  coordinator: new Set(COORDINATOR_TOOLS.map((t) => t.name)),
  global_coordinator: new Set(GLOBAL_COORDINATOR_TOOLS.map((t) => t.name)),
  explorer: new Set(EXPLORER_TOOLS.map((t) => t.name)),
  worker: new Set(WORKER_TOOLS.map((t) => t.name)),
  integrator: new Set(INTEGRATOR_TOOLS.map((t) => t.name)),
  peer: new Set(PEER_TOOLS.map((t) => t.name)),
  bot: new Set(BOT_TOOLS.map((t) => t.name)),
};

export const COORDINATOR_TOOL_NAMES: readonly string[] = COORDINATOR_TOOLS.map(
  (t) => t.name,
);

export const COORDINATOR_FORBIDDEN_ROLES = new Set<SessionRole>([
  "coordinator",
  "global_coordinator",
  "bot",
]);

export const AGENT_CLI_FORBIDDEN_ROLES = new Set<SessionRole>([
  "coordinator",
  "global_coordinator",
  "explorer",
  "peer",
  "bot",
]);

/**
 * Idempotently append short CLI usage hints for plugin Agent CLIs mounted on
 * worker/integrator roles. Coordinator, global_coordinator, explorer, and peer
 * prompts are NEVER modified.
 */
export function appendPluginAgentPromptHints(
  prompt: string,
  role: SessionRole,
  promptHints: ReadonlyArray<string>,
): string {
  if (AGENT_CLI_FORBIDDEN_ROLES.has(role)) return prompt;
  const hints: string[] = [];
  const seen = new Set<string>();
  for (const h of promptHints) {
    const raw = h.trim();
    if (!raw || seen.has(raw) || prompt.includes(raw)) continue;
    seen.add(raw);
    hints.push(raw);
  }
  if (hints.length === 0) return prompt;
  return `${prompt}\n\n${hints.join("\n\n")}`;
}

/**
 * Idempotently append short capability hints for plugin MCP servers mounted on
 * non-coordinator roles. Coordinator/global_coordinator prompts are NEVER modified.
 */
export function appendPluginMcpPromptHints(
  prompt: string,
  role: SessionRole,
  pluginServers: ReadonlyArray<{ serverName: string; promptHint?: string | null }>,
): string {
  if (COORDINATOR_FORBIDDEN_ROLES.has(role)) return prompt;
  const hints: string[] = [];
  const seen = new Set<string>();
  for (const ps of pluginServers) {
    const raw = ps.promptHint?.trim();
    if (!raw || seen.has(raw) || prompt.includes(raw)) continue;
    seen.add(raw);
    hints.push(raw);
  }
  if (hints.length === 0) return prompt;
  return `${prompt}\n\n## 可用插件扩展工具\n${hints.join("\n\n")}`;
}

export function buildWorkerToolsForSession(
  engine: SchedulingEngine,
  session: ScopedMcpTokenRecord,
): McpToolDefinition[] {
  const ticket = session.ticketId
    ? engine.getTicket(session.ticketId)
    : undefined;
  if (!ticket) {
    return WORKER_TOOLS;
  }
  const resolved = resolveTaskReportType({
    taskType: ticket.taskType,
    roleLabel: ticket.roleLabel,
    title: ticket.title,
    mandate: ticket.mandate,
  });
  const spec = getTaskReportTypeSpec(resolved.reportType);
  const dynamicTaskReportSchema = buildTaskReportMcpJsonSchema(
    `本工单推荐报告类型：${spec.id}（${spec.label}）。${spec.workerGuidance}`,
  );
  const ticketRow = ticket as unknown as {
    accessMode?: string | null;
    requestedWorkspaceMode?: string | null;
  };
  const isReadOnlyTicket =
    ticketRow.accessMode === "readonly" ||
    ticketRow.requestedWorkspaceMode === "shared_readonly";
  const baseTools = isReadOnlyTicket
    ? WORKER_TOOLS.filter(
        (t) =>
          t.name !== "workspace_expand_paths" &&
          t.name !== "worker_request_merge",
      )
    : WORKER_TOOLS;
  return baseTools.map((tool) => {
    if (tool.name !== "worker_report" && tool.name !== "worker_request_merge") {
      return tool;
    }
    const props = (tool.inputSchema.properties ?? {}) as Record<string, unknown>;
    return {
      ...tool,
      inputSchema: {
        ...tool.inputSchema,
        properties: {
          ...props,
          taskReport: dynamicTaskReportSchema,
        },
      },
    };
  });
}
