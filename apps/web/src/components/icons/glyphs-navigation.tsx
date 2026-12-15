import { createStudioGlyph } from "./icon-primitives";

const FOLDER_BODY_PATH =
  "M32 68a20 20 0 0 1 20-20h42a18 18 0 0 1 13 5.5L122 69h82a20 20 0 0 1 20 20v99a20 20 0 0 1-20 20H52a20 20 0 0 1-20-20V68Z";

/** 总控对话：流畅圆润方圆气泡 + 左下微收尾角 + 克制双节律对话条（16px 零糊边） */
export const MessageGlyph = createStudioGlyph(
  "MessageGlyph",
  ({ sw, isDuotone, isFill, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M62 40h132a26 26 0 0 1 26 26v92a26 26 0 0 1-26 26H88l-42 30a6 6 0 0 1-9.6-4.8V66a26 26 0 0 1 26-26Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M62 40h132a26 26 0 0 1 26 26v92a26 26 0 0 1-26 26H88l-42 30a6 6 0 0 1-9.6-4.8V66a26 26 0 0 1 26-26Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line
        x1="80"
        y1="96"
        x2="176"
        y2="96"
        stroke="currentColor"
        strokeWidth={isFill ? sw + 2 : sw}
      />
      <line
        x1="80"
        y1="134"
        x2="144"
        y2="134"
        stroke="currentColor"
        strokeWidth={isFill ? sw + 2 : sw}
      />
    </>
  ),
);

/** 任务看板：精致圆角外盘与三枚实心高对比阶梯柱状卡片（12–16px 锐利零糊边） */
export const KanbanGlyph = createStudioGlyph(
  "KanbanGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect
          x="32"
          y="38"
          width="192"
          height="180"
          rx="30"
          {...duotoneProps}
        />
      )}
      <rect
        x="32"
        y="38"
        width="192"
        height="180"
        rx="30"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <rect x="66" y="72" width="24" height="110" rx="12" fill="currentColor" />
      <rect x="116" y="72" width="24" height="64" rx="12" fill="currentColor" />
      <rect x="166" y="72" width="24" height="90" rx="12" fill="currentColor" />
    </>
  ),
);

/** 任务报告：优雅折角公文轮廓 + 摘要长短横条与验收实心圆点 */
export const TaskReportGlyph = createStudioGlyph(
  "TaskReportGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M68 34h82l58 58v110a22 22 0 0 1-22 22H68a22 22 0 0 1-22-22V56a22 22 0 0 1 22-22Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M68 34h82l58 58v110a22 22 0 0 1-22 22H68a22 22 0 0 1-22-22V56a22 22 0 0 1 22-22Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M150 34v38a20 20 0 0 0 20 20h38"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line
        x1="82"
        y1="126"
        x2="174"
        y2="126"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line
        x1="82"
        y1="166"
        x2="140"
        y2="166"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="170" cy="166" r="11" fill="currentColor" />
    </>
  ),
);

/** Wiki 知识库：优雅拱形对开书页 + 实心精致小书签 + 克制双行文排印 */
export const WikiBookGlyph = createStudioGlyph(
  "WikiBookGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M128 68c-22-18-56-22-86-16a12 12 0 0 0-10 12v124a12 12 0 0 0 12 12c30-5 62-1 84 14V68Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M128 68c-22-18-56-22-86-16a12 12 0 0 0-10 12v124a12 12 0 0 0 12 12c30-5 62-1 84 14"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M128 68c22-18 56-22 86-16a12 12 0 0 1 10 12v124a12 12 0 0 1-12 12c-30-5-62-1-84 14"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line
        x1="128"
        y1="68"
        x2="128"
        y2="214"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M68 50h22v42l-11-9-11 9V50Z"
        fill="currentColor"
      />
      <path
        d="M154 102c18-3 32-3 46 0"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M154 140c14-2 26-2 38 0"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 项目总览 / 工作流层级：圆角等距菱形顶层 + 双悬空层叠轮廓 */
export const LayersGlyph = createStudioGlyph(
  "LayersGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M122.4 40.4a12 12 0 0 1 11.2 0l80 42a8 8 0 0 1 0 14.2l-80 42a12 12 0 0 1-11.2 0l-80-42a8 8 0 0 1 0-14.2l80-42Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M122.4 40.4a12 12 0 0 1 11.2 0l80 42a8 8 0 0 1 0 14.2l-80 42a12 12 0 0 1-11.2 0l-80-42a8 8 0 0 1 0-14.2l80-42Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M40 132l82.4 43.2a12 12 0 0 0 11.2 0L216 132"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M40 172l82.4 43.2a12 12 0 0 0 11.2 0L216 172"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 通用调度 / 智能生成：舒展饱满凹曲线四角主星芒 + 伴星（视觉量级对齐相邻导航项） */
export const SparklesGlyph = createStudioGlyph(
  "SparklesGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M108 36c8 54 20 66 74 74-54 8-66 20-74 74-8-54-20-66-74-74 54-8 66-20 74-74Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M108 36c8 54 20 66 74 74-54 8-66 20-74 74-8-54-20-66-74-74 54-8 66-20 74-74Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M194 140c4 22 10 28 32 32-22 4-28 10-32 32-4-22-10-28-32-32 22-4 28-10 32-32Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="192" cy="64" r="11" fill="currentColor" />
    </>
  ),
);

/** 待我拍板：倒角精雕建筑感闪电 */
export const ZapGlyph = createStudioGlyph(
  "ZapGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M148 32L56 140h66l-14 84 92-108h-66l14-84Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M148 32L56 140h66l-14 84 92-108h-66l14-84Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 通用能力库：三枚圆角模块砖 + 右上 45° 旋转菱形能力核心 */
export const BlocksGlyph = createStudioGlyph(
  "BlocksGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect
          x="148"
          y="46"
          width="58"
          height="58"
          rx="14"
          transform="rotate(45 177 75)"
          {...duotoneProps}
        />
      )}
      <rect
        x="38"
        y="44"
        width="74"
        height="74"
        rx="18"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <rect
        x="38"
        y="142"
        width="74"
        height="74"
        rx="18"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <rect
        x="138"
        y="142"
        width="74"
        height="74"
        rx="18"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <rect
        x="148"
        y="46"
        width="58"
        height="58"
        rx="14"
        transform="rotate(45 177 75)"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 项目能力：断轨精雕双滑竿调节器（轨道绝不穿透圆钮） */
export const SlidersGlyph = createStudioGlyph(
  "SlidersGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <>
          <circle cx="94" cy="86" r="24" {...duotoneProps} />
          <circle cx="162" cy="170" r="24" {...duotoneProps} />
        </>
      )}
      <line x1="36" y1="86" x2="70" y2="86" stroke="currentColor" strokeWidth={sw} />
      <line x1="118" y1="86" x2="220" y2="86" stroke="currentColor" strokeWidth={sw} />
      <circle cx="94" cy="86" r="24" stroke="currentColor" strokeWidth={sw} />
      <line x1="36" y1="170" x2="138" y2="170" stroke="currentColor" strokeWidth={sw} />
      <line x1="186" y1="170" x2="220" y2="170" stroke="currentColor" strokeWidth={sw} />
      <circle cx="162" cy="170" r="24" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 预览 / 游戏项目：人体工学流线手柄 + 十字键 + 双按键圆点 */
export const GamepadGlyph = createStudioGlyph(
  "GamepadGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M78 68h100c28 0 46 20 50 50l6 44c3 22-14 38-34 32-16-5-27-16-38-28H94c-11 12-22 23-38 28-20 6-37-10-34-32l6-44c4-30 22-50 50-50Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M78 68h100c28 0 46 20 50 50l6 44c3 22-14 38-34 32-16-5-27-16-38-28H94c-11 12-22 23-38 28-20 6-37-10-34-32l6-44c4-30 22-50 50-50Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="68" y1="118" x2="104" y2="118" stroke="currentColor" strokeWidth={sw} />
      <line x1="86" y1="100" x2="86" y2="136" stroke="currentColor" strokeWidth={sw} />
      <circle cx="162" cy="108" r="10" fill="currentColor" />
      <circle cx="188" cy="130" r="10" fill="currentColor" />
    </>
  ),
);

/** 全局中心 / 游戏大厅首页：优雅微弧屋顶 + 居中门拱 */
export const HomeGlyph = createStudioGlyph(
  "HomeGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M52 100l64-56a18 18 0 0 1 24 0l64 56v94a22 22 0 0 1-22 22H74a22 22 0 0 1-22-22v-94Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M36 114l80-70a18 18 0 0 1 24 0l80 70"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M52 100v94a22 22 0 0 0 22 22h108a22 22 0 0 0 22-22v-94"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M104 216v-54a24 24 0 0 1 48 0v54"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 设置中心：精工六瓣圆润齿轮 */
export const SettingsGlyph = createStudioGlyph(
  "SettingsGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <circle cx="128" cy="128" r="70" {...duotoneProps} />
      )}
      <path
        d="M106 36a14 14 0 0 1 14-10h16a14 14 0 0 1 14 10l4 16a76 76 0 0 1 20 12l15-5a14 14 0 0 1 16 7l8 14a14 14 0 0 1-3 17l-12 11a78 78 0 0 1 0 24l12 11a14 14 0 0 1 3 17l-8 14a14 14 0 0 1-16 7l-15-5a76 76 0 0 1-20 12l-4 16a14 14 0 0 1-14 10h-16a14 14 0 0 1-14-10l-4-16a76 76 0 0 1-20-12l-15 5a14 14 0 0 1-16-7l-8-14a14 14 0 0 1 3-17l12-11a78 78 0 0 1 0-24L46 97a14 14 0 0 1-3-17l8-14a14 14 0 0 1 16-7l15 5a76 76 0 0 1 20-12l4-16Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="128" cy="128" r="28" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 常规与外观：极简美学调色板（3 个色点 + 拇指孔） */
export const PaletteGlyph = createStudioGlyph(
  "PaletteGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M128 34c54 0 94 38 94 86 0 26-18 42-42 42h-18c-12 0-20 10-16 22 4 12-4 28-22 28-50 0-90-40-90-90 0-50 40-88 94-88Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M128 34c54 0 94 38 94 86 0 26-18 42-42 42h-18c-12 0-20 10-16 22 4 12-4 28-22 28-50 0-90-40-90-90 0-50 40-88 94-88Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="88" cy="108" r="11" fill="currentColor" />
      <circle cx="128" cy="78" r="11" fill="currentColor" />
      <circle cx="172" cy="104" r="11" fill="currentColor" />
    </>
  ),
);

/** 总控与 Agent：极简未来感 AI 核心头盔（单线条天线条 + 双光学瞳点） */
export const BotGlyph = createStudioGlyph(
  "BotGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="40" y="74" width="176" height="132" rx="38" {...duotoneProps} />
      )}
      <line x1="128" y1="36" x2="128" y2="74" stroke="currentColor" strokeWidth={sw} />
      <circle cx="128" cy="34" r="10" fill="currentColor" />
      <rect
        x="40"
        y="74"
        width="176"
        height="132"
        rx="38"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="96" cy="136" r="12" fill="currentColor" />
      <circle cx="160" cy="136" r="12" fill="currentColor" />
      <line x1="104" y1="172" x2="152" y2="172" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 多端与远程：无边框现代智能手机轮廓 + 顶部听筒胶囊 */
export const SmartphoneGlyph = createStudioGlyph(
  "SmartphoneGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="64" y="28" width="128" height="200" rx="28" {...duotoneProps} />
      )}
      <rect
        x="64"
        y="28"
        width="128"
        height="200"
        rx="28"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="110" y1="58" x2="146" y2="58" stroke="currentColor" strokeWidth={sw} />
      <line x1="108" y1="194" x2="148" y2="194" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 账户与安全：人物轮廓 + 右下简洁实心轴芯精密齿轮环 */
export const UserCogGlyph = createStudioGlyph(
  "UserCogGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <circle cx="104" cy="84" r="36" {...duotoneProps} />
      )}
      <circle cx="104" cy="84" r="36" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M36 206c0-38 30-62 68-62 12 0 22 2 32 7"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="184" cy="174" r="24" stroke="currentColor" strokeWidth={sw} />
      <circle cx="184" cy="174" r="8" fill="currentColor" />
      <line x1="184" y1="134" x2="184" y2="150" stroke="currentColor" strokeWidth={sw} />
      <line x1="184" y1="198" x2="184" y2="214" stroke="currentColor" strokeWidth={sw} />
      <line x1="144" y1="174" x2="160" y2="174" stroke="currentColor" strokeWidth={sw} />
      <line x1="208" y1="174" x2="224" y2="174" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 退出登录：圆角门框 + 锐利向右离开箭头 */
export const LogoutGlyph = createStudioGlyph(
  "LogoutGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="38" y="40" width="84" height="176" rx="18" {...duotoneProps} />
      )}
      <path
        d="M126 40H64a24 24 0 0 0-24 24v128a24 24 0 0 0 24 24h62"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="108" y1="128" x2="214" y2="128" stroke="currentColor" strokeWidth={sw} />
      <polyline
        points="178 90 216 128 178 166"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 协作关系网：三元拓扑节点 + 光滑连线（无旧式集线器方框） */
export const NetworkGlyph = createStudioGlyph(
  "NetworkGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <>
          <circle cx="128" cy="60" r="24" {...duotoneProps} />
          <circle cx="62" cy="184" r="24" {...duotoneProps} />
          <circle cx="194" cy="184" r="24" {...duotoneProps} />
        </>
      )}
      <line x1="116" y1="82" x2="74" y2="162" stroke="currentColor" strokeWidth={sw} />
      <line x1="140" y1="82" x2="182" y2="162" stroke="currentColor" strokeWidth={sw} />
      <line x1="86" y1="184" x2="170" y2="184" stroke="currentColor" strokeWidth={sw} />
      <circle cx="128" cy="60" r="24" stroke="currentColor" strokeWidth={sw} />
      <circle cx="62" cy="184" r="24" stroke="currentColor" strokeWidth={sw} />
      <circle cx="194" cy="184" r="24" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 执行器 / Worker 算力：外框通透两针脚 + 实心圆角晶圆核心（14px 轻盈清晰） */
export const CpuGlyph = createStudioGlyph(
  "CpuGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="60" y="60" width="136" height="136" rx="24" {...duotoneProps} />
      )}
      <rect
        x="60"
        y="60"
        width="136"
        height="136"
        rx="24"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <rect
        x="104"
        y="104"
        width="48"
        height="48"
        rx="12"
        fill="currentColor"
      />
      <line x1="98" y1="32" x2="98" y2="60" stroke="currentColor" strokeWidth={sw} />
      <line x1="158" y1="32" x2="158" y2="60" stroke="currentColor" strokeWidth={sw} />
      <line x1="98" y1="196" x2="98" y2="224" stroke="currentColor" strokeWidth={sw} />
      <line x1="158" y1="196" x2="158" y2="224" stroke="currentColor" strokeWidth={sw} />
      <line x1="32" y1="98" x2="60" y2="98" stroke="currentColor" strokeWidth={sw} />
      <line x1="32" y1="158" x2="60" y2="158" stroke="currentColor" strokeWidth={sw} />
      <line x1="196" y1="98" x2="224" y2="98" stroke="currentColor" strokeWidth={sw} />
      <line x1="196" y1="158" x2="224" y2="158" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 方案讨论室 / 创意：通透弧面灯泡 + 克制底座 */
export const LightbulbGlyph = createStudioGlyph(
  "LightbulbGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M128 34a66 66 0 0 0-42 117c9 8 14 19 14 31h56c0-12 5-23 14-31a66 66 0 0 0-42-117Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M98 180c0-12-5-23-14-31a66 66 0 1 1 88 0c-9 8-14 19-14 31Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="102" y1="202" x2="154" y2="202" stroke="currentColor" strokeWidth={sw} />
      <line x1="112" y1="222" x2="144" y2="222" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 团队成员：双人物剪影（前景完整 + 背景错位肩廓） */
export const UsersGlyph = createStudioGlyph(
  "UsersGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="96" cy="88" r="34" {...duotoneProps} />}
      <circle cx="96" cy="88" r="34" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M32 204c0-36 28-58 64-58s64 22 64 58"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="172" cy="96" r="24" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M174 148c28 3 50 22 50 56"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 专业工程工具：精工斜角扳手 */
export const WrenchGlyph = createStudioGlyph(
  "WrenchGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M148 44a50 50 0 0 0-50 66L44 164a20 20 0 0 0 28 28l54-54a50 50 0 0 0 66-50l-28 28-24-6-6-24 28-28a50 50 0 0 0-14-14Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M198 66a48 48 0 0 0-62-12l-26 26 10 36 36 10 26-26a48 48 0 0 0 16-34Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M114 114L44 184a20 20 0 0 0 28 28l70-70"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 收件箱：低矮托盘 + 梯形凹槽入口 */
export const InboxGlyph = createStudioGlyph(
  "InboxGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M36 144h54l16 24h44l16-24h54v46a22 22 0 0 1-22 22H58a22 22 0 0 1-22-22v-46Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M54 46h148a18 18 0 0 1 17 13l17 69v62a22 22 0 0 1-22 22H42a22 22 0 0 1-22-22v-62l17-69a18 18 0 0 1 17-13Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M22 140h66l16 26h48l16-26h66"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** GameStudio 品牌标志：开放圆环 G 口径 + 光学居中圆角播放三角 */
export const BrandMarkGlyph = createStudioGlyph(
  "BrandMarkGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="76" {...duotoneProps} />}
      <path
        d="M190 83A76 76 0 1 0 190 173"
        stroke="currentColor"
        strokeWidth={sw + 5}
      />
      <path
        d="M118 100.5L160 123.8Q167 128 160 132.2L118 155.5Q110 159.8 110 151.6V104.4Q110 96.2 118 100.5Z"
        fill="currentColor"
      />
    </>
  ),
);

/** 收起左侧导航栏 */
export const PanelLeftCloseGlyph = createStudioGlyph(
  "PanelLeftCloseGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M54 46h42v164H54a24 24 0 0 1-24-24V70a24 24 0 0 1 24-24Z"
          {...duotoneProps}
        />
      )}
      <rect
        x="30"
        y="46"
        width="196"
        height="164"
        rx="26"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="96" y1="46" x2="96" y2="210" stroke="currentColor" strokeWidth={sw} />
      <polyline
        points="166 102 140 128 166 154"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 展开左侧导航栏 */
export const PanelLeftOpenGlyph = createStudioGlyph(
  "PanelLeftOpenGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M54 46h42v164H54a24 24 0 0 1-24-24V70a24 24 0 0 1 24-24Z"
          {...duotoneProps}
        />
      )}
      <rect
        x="30"
        y="46"
        width="196"
        height="164"
        rx="26"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="96" y1="46" x2="96" y2="210" stroke="currentColor" strokeWidth={sw} />
      <polyline
        points="144 102 170 128 144 154"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 收起右侧停靠检查栏 */
export const PanelRightCloseGlyph = createStudioGlyph(
  "PanelRightCloseGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M160 46h42a24 24 0 0 1 24 24v116a24 24 0 0 1-24 24h-42V46Z"
          {...duotoneProps}
        />
      )}
      <rect
        x="30"
        y="46"
        width="196"
        height="164"
        rx="26"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="160" y1="46" x2="160" y2="210" stroke="currentColor" strokeWidth={sw} />
      <polyline
        points="88 102 114 128 88 154"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 展开右侧停靠检查栏 */
export const PanelRightOpenGlyph = createStudioGlyph(
  "PanelRightOpenGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M160 46h42a24 24 0 0 1 24 24v116a24 24 0 0 1-24 24h-42V46Z"
          {...duotoneProps}
        />
      )}
      <rect
        x="30"
        y="46"
        width="196"
        height="164"
        rx="26"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="160" y1="46" x2="160" y2="210" stroke="currentColor" strokeWidth={sw} />
      <polyline
        points="112 102 86 128 112 154"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 会话大纲导航：垂直锚点轨道 + 激活节点 + 阶梯索引条 */
export const ChatOutlineGlyph = createStudioGlyph(
  "ChatOutlineGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="36" y="42" width="32" height="172" rx="16" {...duotoneProps} />
      )}
      <line
        x1="52"
        y1="52"
        x2="52"
        y2="204"
        stroke="currentColor"
        strokeWidth={sw}
        opacity="0.4"
      />
      <circle cx="52" cy="74" r="15" fill="currentColor" />
      <circle cx="52" cy="128" r="10" fill="currentColor" opacity="0.65" />
      <circle cx="52" cy="182" r="10" fill="currentColor" opacity="0.65" />
      <line x1="96" y1="74" x2="214" y2="74" stroke="currentColor" strokeWidth={sw} />
      <line x1="114" y1="128" x2="214" y2="128" stroke="currentColor" strokeWidth={sw} />
      <line x1="114" y1="182" x2="188" y2="182" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 统一目录族：打开目录 */
export const FolderOpenGlyph = createStudioGlyph(
  "FolderOpenGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <path d={FOLDER_BODY_PATH} {...duotoneProps} />}
      <path
        d="M32 188V68a20 20 0 0 1 20-20h40a18 18 0 0 1 13 5.5L120 69h72a18 18 0 0 1 18 18v12"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M32 188l22-68a18 18 0 0 1 17-12h137a14 14 0 0 1 13 19l-19 61a18 18 0 0 1-17 12H48a16 16 0 0 1-16-12Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 统一目录族：新建/挂载本地项目 */
export const FolderPlusGlyph = createStudioGlyph(
  "FolderPlusGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <path d={FOLDER_BODY_PATH} {...duotoneProps} />}
      <path d={FOLDER_BODY_PATH} stroke="currentColor" strokeWidth={sw} />
      <line x1="128" y1="114" x2="128" y2="166" stroke="currentColor" strokeWidth={sw} />
      <line x1="102" y1="140" x2="154" y2="140" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 统一目录族：项目研发看板 */
export const FolderKanbanGlyph = createStudioGlyph(
  "FolderKanbanGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <path d={FOLDER_BODY_PATH} {...duotoneProps} />}
      <path d={FOLDER_BODY_PATH} stroke="currentColor" strokeWidth={sw} />
      <line x1="90" y1="112" x2="90" y2="170" stroke="currentColor" strokeWidth={sw} />
      <line x1="128" y1="112" x2="128" y2="146" stroke="currentColor" strokeWidth={sw} />
      <line x1="166" y1="112" x2="166" y2="160" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 统一目录族：Git 仓库工作区 */
export const FolderGitGlyph = createStudioGlyph(
  "FolderGitGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <path d={FOLDER_BODY_PATH} {...duotoneProps} />}
      <path d={FOLDER_BODY_PATH} stroke="currentColor" strokeWidth={sw} />
      <circle cx="96" cy="122" r="12" stroke="currentColor" strokeWidth={sw} />
      <circle cx="96" cy="174" r="12" stroke="currentColor" strokeWidth={sw} />
      <circle cx="160" cy="148" r="12" stroke="currentColor" strokeWidth={sw} />
      <line x1="96" y1="134" x2="96" y2="162" stroke="currentColor" strokeWidth={sw} />
      <path d="M108 122h16a24 24 0 0 1 24 24v2" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 统一目录族：同步扫描本地能力包 */
export const FolderSyncGlyph = createStudioGlyph(
  "FolderSyncGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <path d={FOLDER_BODY_PATH} {...duotoneProps} />}
      <path d={FOLDER_BODY_PATH} stroke="currentColor" strokeWidth={sw} />
      <path
        d="M100 134a30 30 0 0 1 50-14l8 8"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <polyline points="158 108 158 128 138 128" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M156 156a30 30 0 0 1-50 14l-8-8"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <polyline points="98 182 98 162 118 162" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);
