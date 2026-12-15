# Unity 6 URP VFX 编排与反过曝配方手册（L2 参考）

## 商业级实时 VFX 五层结构
1. **01_CoreBurst**：极短高能核心，HDR 强度受控（禁止大面积纯白 R=G=B=255 过曝超 12%）。
2. **02_Sparks**：方向性速度粒子 + 噪声扰动（Noise Module），强化爆发方向感。
3. **03_SmokeRing**：低饱和暗部衬烟（Alpha Blend），保证在亮色雪地/沙漠场景下依然具备清晰剪影。
4. **04_GroundRing**：地面贴花/冲击波环，锚定空间落点与伤害判定半径。
5. **05_ScreenCue**：配合 35–60ms 顿帧（Hitstop）与克制微震（遵循 `prefers-reduced-motion`）。

## 盲审验收铁律
- 必须导出 `t = 0%, 15%, 35%, 60%, 85%, 100%` 暗/亮双底 6 宫格连拍胶片 `filmstrip.png` 并由独立上下文 QA 审查。
