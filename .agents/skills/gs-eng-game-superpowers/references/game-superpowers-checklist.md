# GameStudio 游戏版 Superpowers 工程纪律手册（L2 参考）

## 六步工程闭环
1. **Spec & Invariant Lock**：提炼 `[locked]` 玩法不变量与性能预算（Unity Update 0 GC Alloc / 60fps 帧预算 <= 16.6ms）。
2. **Pure Core / Engine Shell Split**：Unity 工程强制 `Game.Core.asmdef`（`noEngineReferences: true`）与 `Game.Unity.asmdef` 物理分离；Web 原型强制 `src/core/` 零 DOM/Canvas 引用。
3. **Verification Plan First**：动工前落盘 L0–L3 验证矩阵（不变量、测试层级、判定 Oracle）。
4. **Red → Green → Refactor TDD**：先提交复现失败的纯逻辑单测/PBT，观察 RED 后再写最小实现转 GREEN。
5. **Engine Integration & Smoke**：接入 Unity PlayMode 或 Web Playwright 跑通端到端实机冒烟。
6. **Evidence Audit**：附带真实退出码、`gs-cap run gs-eng-game-superpowers:check-arch` 与零报错证据方可交单。

## Unity 6 零 GC 编码清单
- Update / FixedUpdate 内禁止 `new List<>()`、LINQ、`string +` 拼接、装箱（boxing）与每帧 `GetComponent<T>()`。
- 使用对象池管理弹幕、粒子、伤害数字与高频音效实例。
