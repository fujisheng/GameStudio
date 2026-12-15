# Unity 6 CLI-First 自动化控制手册（L2 参考）

## 工具调度优先级
1. **官方 `unity` CLI**：`unity command --format json console status`（游标防漏老报错）、`unity run <proj> -- -batchmode -nographics -runTests -testPlatform EditMode`。
2. **`akiojin/unity-cli`（MIT）**：跨 Domain Reload 保持会话，支持 144 个运行时 API、输入序列与 MP4/PNG 录屏。
3. **领域桥接扩展（按需）**：`CoplayDev/unity-mcp`（ProBuilder/VFX）、`IvanMurzak/Unity-MCP`（`Unity-AI-ParticleSystem` 24 模块）。

## 并发安全红线
- 涉及写场景/Prefab/编译/PlayMode 必须申请 GameStudio `unity-editor` 串行独占锁。
