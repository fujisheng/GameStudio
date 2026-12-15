# AI 时代游戏五级测试金字塔与七大判定方法（L2 参考）

## 五级测试金字塔
- **L0 静态门禁（≤30s）**：`dotnet build` / `npm run typecheck` / `check-arch` / `validate-config` / `check-anti-slop`。
- **L1 单元 + 属性测试（≤10s）**：NUnit / Vitest + FsCheck / fast-check（守恒律、零 NaN、边界极值）；里程碑夜间加跑 Stryker 变异测试。
- **L2 无头仿真（≤30s）**：1 秒 200–1,000 局战斗/经济/抽卡/心流仿真 + 关卡 BFS 可达性 + 叙事死路检测。
- **L3 实机 E2E 与视觉回归**：Unity UTF PlayMode + VFX 6 宫格胶片像素质检 / Web Playwright `window.__gsGame` 0 console errors。
- **L4 独立上下文盲审**：作者绝不自评；独立 QA 仅凭 GDD + 100 分 Rubric + 防篡改 `Session Receipt` 裁决。

## AI 时代防形式主义测试 5 铁律
1. 只测外部行为契约，不测私有实现。
2. 严禁在测试中复制业务公式作为预期值，必须用独立算例或守恒不变量。
3. 每个核心机制覆盖：正常路径 + 极值/异常边界 + 同种子确定性回放。
4. 严格红绿 TDD，禁止 `test.skip` 或降低门禁阈值蒙混过关。
