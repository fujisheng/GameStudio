---
name: gs-web-asset-pipeline-starter
description: Web游戏资产起步管线：覆盖场景、角色2D精灵、2D/3D动画绑定、3D GLB模型、纯Shader VFX与Web Audio音效，内置Tier 0-3采购铁律与外部重型工具降级指引。
category: art
engines: [web]
task_types: [art_audio, coding, frontend_ui]
license: Apache-2.0 / MIT
upstream: gamedev-skills/awesome-gamedev-agent-skills (create-game-assets, threejs/phaser/pixijs, audio-design), nexu-io/opengame (game-model-sourcing, game-3d-animation, game-procedural-animation, game-audio), MRRengi/rng-vfx
checklist:
  - 是否遵守 Tier 0–3 采购优先级且未未经审批调用付费外部 API？
  - 资产目录是否具备 docs/art/ASSET_MANIFEST.md 许可与参数台账？
  - 音效是否包含静音开关且在浏览器首次交互后正常发声、无控制台报错？
expected_outputs:
  - 游戏 2D/3D/VFX/音频资产源码或文件
  - docs/art/ASSET_MANIFEST.md
  - 资产预览图
---

# Web 游戏资产生成与集成起步管线（`gs-web-asset-pipeline-starter`）

> 适用场景：Web 游戏的**场景构建、角色与 2D 精灵、动画绑定（2D/3D）、3D 模型生成与加载、VFX 特效与 Web Audio 音效**全链路生产与验收。

## 1. 四级资产采购铁律（开箱零费用优先 + 费用硬门禁）
所有资产生产必须按以下优先级自上而下决策，禁止越级盲目烧钱：
1. **Tier 0｜确定性代码/程序化编译（默认首选，$0，100% Git 可审）**：Three.js 程序化几何与纯 Shader 特效、Canvas/SVG/PixiJS/Phaser 程序化精灵与场景、Web Audio API 程序化合成音效；若本机已安装 `ashfox` CLI，优先用 `.ashfox` 源码编译 3D 骨骼 GLB/建筑/九宫格 UI/DSP 音效。
2. **Tier 1｜项目复用库与免费开源资源（$0，须登记许可）**：复用已有项目资产或引入 CC0 / MIT / CC-BY 开源包，并在 `docs/art/ASSET_MANIFEST.md` 写明来源与许可证。
3. **Tier 2｜本地免费后处理与 DCC（零云端 API 费用）**：若本机安装 `rembg` / `blender` / `ffmpeg` / `sprite-dicing`，用于抠图、图集打包、GLB 精修与骨骼绑定。
4. **Tier 3｜外部付费多模态 API（强制消费前估价审批）**：仅当 Tier 0–2 无法达到目标品质时启用；**调用任何按次计费的生图/生视频/3D 网格/配音 API 前，必须先汇报预估数量与费用，获制作人明确批准后方可执行**。

## 2. 五大资产子类生产契约

### 2.1 游戏场景构建（2D & 3D）
- **2D 场景**：分层背景视差（远景/中景/前景/地表碰撞层），统一像素密度（PPU）与调色板（取自 `docs/art/DESIGN.md`），避免前景与角色对比度混淆。
- **3D 场景（Three.js）**：明确主方向光 + 半球环境光 + 合理雾效/天空盒；禁用不可控的外部 CDN 模型/贴图直链（所有资源自托管于项目 `public/assets/` 或程序化生成）；按视距控制阴影贴图分辨率与 Draw Call。

### 2.2 角色与 2D 精灵资产
- **两段式审批防返工**：需要多动作精灵帧时，**先交付 1 张标准关键帧主图（Key-Pose）给制作人拍板风格与比例**，再批量展开 Idle / Run / Attack / Hit 动作。
- **确定性归一化**：统一画布尺寸、脚底中心锚点（Pivot = `[0.5, 1.0]`）、真透明通道（杜绝伪棋盘格底纹）、防走路滑步（播放帧率与位移速度联动）。

### 2.3 动画绑定（2D & 3D Rigging / Animation）
- **3D 人形运动学契约（Three.js + GLB）**：统一朝向（`+Z` 或项目约定轴）、脚底归零（`y = 0`）、标准骨骼命名与武器/特效挂点；导出前校验部件连通性，杜绝浮空断肢。
- **无骨骼平滑降级（程序化动画）**：原型阶段或无外部绑定工具时，直接用弹簧阻尼（Spring）、呼吸缩放、受击挤压拉伸（Squash & Stretch）、关节摆动公式驱动生动动作，零骨骼文件亦可交付高质感动态表现。

### 2.4 3D 模型生成与加载规范
- **面数与贴图分级预算**：主角/英雄模型 `<= 8k` 三角面、普通敌兵/道具 `<= 2.5k` 三角面、背景装饰 `<= 1k`；贴图尺寸按屏幕占比控制在 `256–1024px`。
- **GLB 加载保护**：加载失败必须提供程序化占位回退几何体（Fallback Mesh）与友好错误日志，绝不因单个资源 404 导致白屏崩溃。

### 2.5 纯 Shader VFX 与零依赖 Web Audio 音效
- **VFX 特效**：优先采用 Three.js / Canvas 纯 Shader 或对象池粒子（打击火花、火焰、光环、拖尾、消融），严禁运行时高频 `new` 对象造成 GC 卡顿。
- **Web Audio 程序化音效**：内置轻量 `SoundBank`（点击、拾取、命中、爆炸、升级、胜利/失败和弦），**必须**在用户首次点击/按键事件中解锁 `AudioContext.resume()`，并提供可见静音开关。

## 3. 资产溯源台账与可选外部工具校验
所有资产登记至 `docs/art/ASSET_MANIFEST.md`（包含资产名、Tier 0–3 层级、来源、协议、尺寸/面数预算、状态），并运行确定性校验与外部工具探测：
```bash
node scripts/capabilities/check-asset-manifest.mjs docs/art/ASSET_MANIFEST.md --probe-tools --json
```
- 若探测显示 `ashfox` / `rembg` / `blender` / `ffmpeg` 未安装，**自动采用对应的 Tier 0 程序化方案平滑降级**，并在台账中注明「当前使用 Tier 0 程序化实现，后续安装对应工具可无缝升级」。
