---
status: canonical
version: 1.0
---

# GameStudio Android Debug APK 打包、归档与 390x844 留证报告（v1）

## 1. 依据的现行规范与知识库文档

本次 Android Debug APK 构建、产物一致性校验与移动端视口留证严格遵循以下现行规范：
- 产品规划：[gamestudio-product-plan.md](../design/gamestudio-product-plan.md)
- 技术架构：[gamestudio-architecture-v2.md](gamestudio-architecture-v2.md)
- 移动端原生 App Shell 改造报告：[native-app-shell-v1.md](native-app-shell-v1.md)
- 美术与 UI 规范：[ui-design-system.md](../art/ui-design-system.md)
- 质量验证基线：[verification-baseline.md](../qa/verification-baseline.md)
- 不可压缩硬约束：[CONSTRAINTS.md](../_ledger/CONSTRAINTS.md)

## 2. 外置盘工具链与隔离环境

全部构建、同步、Gradle 编译、测试与控制面路径均严格绑定 `/Volumes/FData` 外置盘，不写入系统盘 `/tmp`：

```bash
export JAVA_HOME=/Volumes/FData/MacStorage/Toolchains/jdk-21/Contents/Home
export ANDROID_HOME=/Volumes/FData/MacStorage/Toolchains/android-sdk
export ANDROID_SDK_ROOT=/Volumes/FData/MacStorage/Toolchains/android-sdk
export GRADLE_USER_HOME=/Volumes/FData/MacStorage/Caches/Gradle
export TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio
export STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData
export GRADLE_OPTS="-Djava.io.tmpdir=/Volumes/FData/MacStorage/Temporary/gamestudio"
export PATH="$JAVA_HOME/bin:$PATH"
```

- Java 运行时：Temurin OpenJDK `21.0.13.1` LTS
- Android SDK：`platforms/android-35`、`build-tools/34.0.0` & `35.0.0`
- Gradle Wrapper：`gradle-8.11.1-all`（缓存于 `/Volumes/FData/MacStorage/Caches/Gradle/wrapper/dists`）
- Capacitor 同步插件（5 项）：`@capacitor/app@7.1.2`、`@capacitor/haptics@7.0.5`、`@capacitor/keyboard@7.0.6`、`@capacitor/local-notifications@7.0.7`、`@capacitor/status-bar@7.0.6`

## 3. 实际执行命令与关键日志摘要

### 3.1 打包前全仓基线与 Gate 门禁

```bash
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData npm run build && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData npm run typecheck && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData npm test && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck
```

- `@gamestudio/web` Vite 生产构建：`dist/index.html` (`1.10 kB`)、`dist/assets/index-CJwlCgIl.css` (`101.99 kB`)、`dist/assets/index-kXDktCh6.js` (`1,023.77 kB`)，built in `1.12s`。
- `npm run typecheck` & `.gamestudio/gate.json`（`monorepo-typecheck`）：0 errors。
- `vitest run`：**27/27 测试文件、185/185 用例全部通过**（0 failed, 0 skipped，含 `native-app-shell.test.ts` 与 `web-app.test.tsx` 等全部前端集成测试）。

### 3.2 Capacitor Android 资源与插件同步

```bash
cd /Volumes/FData/GameStudio/apps/mobile && npx cap sync android
```

- 关键输出：
  - `Copying web assets from dist to android/app/src/main/assets/public`（`26.21ms`）
  - `Creating capacitor.config.json in android/app/src/main/assets`（`4.91ms`，包含 `plugins.StatusBar` 与 `plugins.Keyboard` 配置）
  - `Found 5 Capacitor plugins for android`（`app`, `haptics`, `keyboard`, `local-notifications`, `status-bar`）
  - `Sync finished in 0.156s`

### 3.3 Android Debug APK 编译与归档

```bash
cd /Volumes/FData/GameStudio/apps/mobile/android && ./gradlew assembleDebug --console=plain
mkdir -p /Volumes/FData/GameStudio/artifacts/releases
cp -f /Volumes/FData/GameStudio/apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk \
      /Volumes/FData/GameStudio/artifacts/releases/GameStudio-android-debug.apk
```

- Gradle 关键日志：`BUILD SUCCESSFUL in 2s`，`220 actionable tasks: 24 executed, 196 up-to-date`。
- 生成与归档字节数、时间戳、SHA256 完全一致。

### 3.4 打包后全仓基线与 Gate 门禁复验

```bash
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData npm run build && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData npm run typecheck && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio STUDIO_DATA_DIR=/Volumes/FData/MacStorage/GameStudioData npm test && \
TMPDIR=/Volumes/FData/MacStorage/Temporary/gamestudio npm run typecheck
```

- `@gamestudio/web` 构建产物哈希与 APK 内打包资源保持完全一致（`index-CJwlCgIl.css`、`index-kXDktCh6.js`）。
- `npm run typecheck` & `.gamestudio/gate.json`：0 errors。
- `vitest run`：**27/27 测试文件、185/185 用例全部通过**（0 failed, 0 skipped）。

## 4. APK 交付物校验清单与内容一致性证明

| 校验项 | 验证结果 |
| :--- | :--- |
| 归档绝对路径 | `/Volumes/FData/GameStudio/artifacts/releases/GameStudio-android-debug.apk` |
| Gradle 原始路径 | `/Volumes/FData/GameStudio/apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk` |
| 文件大小 | `4,655,386` bytes（`4.44 MiB` / `4.4M`） |
| APK SHA-256 | `95e7e5989d306cd4d80d12482d6382cec68c893230322243a61d789593476bc2` |
| `assets/capacitor.config.json` | 包含 `StatusBar`（`overlaysWebView: false`, `style: "LIGHT"`, `backgroundColor: "#fafafa"`）与 `Keyboard`（`resize: "native"`, `resizeOnFullScreen: true`） |

### APK 内部 Web 资源与 `apps/web/dist` SHA-256 逐字节比对

| 内部资源路径 | 大小 (bytes) | SHA-256（`apps/web/dist` 与 APK `unzip -p` 一致） |
| :--- | :--- | :--- |
| `assets/public/index.html` | `1,103` | `a5ad84b0eb7e5b95879e439f48aaadcfc9b6cdf77fad683fb8ad2f1259174d18` |
| `assets/public/manifest.webmanifest` | `561` | `585345ee8ac5d926ded7ef06008f2d4b1f2ca69090f6ce7cc72ac3aa95e92187` |
| `assets/public/sw.js` | `2,151` | `192460f5582bf885c6e19387e2f424dc2d5b6c10037489ba89248c73dcb3cdb5` |
| `assets/public/assets/index-CJwlCgIl.css` | `101,991` | `806b7109b7abcb09c8818b3f623ff9fb9fe53f356b9e05a4f3c05c1ff7b94c75` |
| `assets/public/assets/index-kXDktCh6.js` | `1,023,769` | `1d915b176df739c1238d865b27ac0699a60ed5186769bddaa3aa610544cbed63` |

## 5. `390x844` 移动端视口 Playwright 实机验证与截图留证

- 目标地址：`http://127.0.0.1:3900/`（实测加载脚本 `index-kXDktCh6.js` 与样式 `index-CJwlCgIl.css`，与 APK 内置产物完全一致）
- 控制台报错：**0 errors, 0 warnings**
- DOM 与视口锁定断言结果：
  - `innerWidth === 390`、`innerHeight === 844`、`scrollWidth === 390`、`scrollHeight === 844`
  - `overflowY: "hidden"`、`overscrollBehavior: "none"`、`webkitTapHighlightColor: "rgba(0, 0, 0, 0)"`、`userSelect: "none"`
  - `mobile-app-header` 存在且 `<select>` 数量为 `0`
  - `mobile-segmented-control` 存在、`mobile-bottom-nav` 紧贴视口底部（`bottom: 844`）
  - `meta[name="theme-color"]` 为 `#fafafa`（`data-theme="light"`）
  - 点击 `mobile-project-switcher-trigger` 弹出底部 `mobile-project-sheet`（`borderTopLeftRadius: "24px"`）
  - 点击 `mobile-open-inspector-button` 弹出底部 `execution-inspector-drawer`（`data-mobile-sheet="true"`、`execution-drawer-sheet-handle` 可见、`borderTopLeftRadius: "24px"`）

### `390x844` 留证截图路径（均已校验 `PNG image data, 390 x 844`）

- `/Volumes/FData/GameStudio/artifacts/mobile-apk-verify/mobile-390x844-chat-light.png`（`101K`）
- `/Volumes/FData/GameStudio/artifacts/mobile-apk-verify/mobile-390x844-project-sheet.png`（`62K`）
- `/Volumes/FData/GameStudio/artifacts/mobile-apk-verify/mobile-390x844-inspector-sheet.png`（`84K`）

## 6. 本次变更与产物清单

- **新增技术报告**：`docs/tech/android-apk-release-v1.md`
- **归档 APK 产物**（gitignored）：`artifacts/releases/GameStudio-android-debug.apk`
- **同步 Android 原生资产**（untracked `apps/mobile/`）：`apps/mobile/android/app/src/main/assets/public/` 与 `apps/mobile/android/app/src/main/assets/capacitor.config.json`
- **手机视口留证截图**（gitignored）：`artifacts/mobile-apk-verify/mobile-390x844-{chat-light,project-sheet,inspector-sheet}.png`
- **代码改动说明**：未修改任何核心业务源码或服务端配置，仅完成 Capacitor 同步、Gradle 打包归档、验证留证与技术文档落盘。
