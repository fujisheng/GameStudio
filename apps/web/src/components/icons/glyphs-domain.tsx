import { createStudioGlyph } from "./icon-primitives";

/** 警告三角 */
export const AlertTriangleGlyph = createStudioGlyph(
  "AlertTriangleGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M114 44a16 16 0 0 1 28 0l80 144a16 16 0 0 1-14 24H48a16 16 0 0 1-14-24L114 44Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M114 44a16 16 0 0 1 28 0l80 144a16 16 0 0 1-14 24H48a16 16 0 0 1-14-24L114 44Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="128" y1="100" x2="128" y2="146" stroke="currentColor" strokeWidth={sw} />
      <circle cx="128" cy="178" r="10" fill="currentColor" />
    </>
  ),
);

/** 提示圆环 */
export const AlertCircleGlyph = createStudioGlyph(
  "AlertCircleGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="88" {...duotoneProps} />}
      <circle cx="128" cy="128" r="88" stroke="currentColor" strokeWidth={sw} />
      <line x1="128" y1="84" x2="128" y2="136" stroke="currentColor" strokeWidth={sw} />
      <circle cx="128" cy="172" r="10" fill="currentColor" />
    </>
  ),
);

/** 中止 / 紧急停止八角 */
export const StopAlertGlyph = createStudioGlyph(
  "StopAlertGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <polygon
          points="88 38 168 38 218 88 218 168 168 218 88 218 38 168 38 88"
          {...duotoneProps}
        />
      )}
      <polygon
        points="88 38 168 38 218 88 218 168 168 218 88 218 38 168 38 88"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="98" y1="98" x2="158" y2="158" stroke="currentColor" strokeWidth={sw} />
      <line x1="158" y1="98" x2="98" y2="158" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 说明信息圆环 */
export const InfoGlyph = createStudioGlyph(
  "InfoGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="88" {...duotoneProps} />}
      <circle cx="128" cy="128" r="88" stroke="currentColor" strokeWidth={sw} />
      <circle cx="128" cy="84" r="10" fill="currentColor" />
      <line x1="128" y1="116" x2="128" y2="172" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 帮助问号圆环 */
export const HelpCircleGlyph = createStudioGlyph(
  "HelpCircleGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="88" {...duotoneProps} />}
      <circle cx="128" cy="128" r="88" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M99 102c0-16 13-28 29-28s29 12 29 27c0 12-7 19-18 25-8 4-11 9-11 18v4"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="128" cy="178" r="10" fill="currentColor" />
    </>
  ),
);

/** 安全盾牌 */
export const ShieldGlyph = createStudioGlyph(
  "ShieldGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M128 34l76 26v58c0 52-32 88-76 104-44-16-76-52-76-104V60l76-26Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M128 34l76 26v58c0 52-32 88-76 104-44-16-76-52-76-104V60l76-26Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 门禁校验通过盾牌 */
export const ShieldCheckGlyph = createStudioGlyph(
  "ShieldCheckGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M128 34l76 26v58c0 52-32 88-76 104-44-16-76-52-76-104V60l76-26Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M128 34l76 26v58c0 52-32 88-76 104-44-16-76-52-76-104V60l76-26Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <polyline points="92 128 118 154 166 104" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 安全告警盾牌 */
export const ShieldAlertGlyph = createStudioGlyph(
  "ShieldAlertGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M128 34l76 26v58c0 52-32 88-76 104-44-16-76-52-76-104V60l76-26Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M128 34l76 26v58c0 52-32 88-76 104-44-16-76-52-76-104V60l76-26Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="128" y1="86" x2="128" y2="134" stroke="currentColor" strokeWidth={sw} />
      <circle cx="128" cy="166" r="10" fill="currentColor" />
    </>
  ),
);

/** 锁定 */
export const LockGlyph = createStudioGlyph(
  "LockGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="48" y="108" width="160" height="108" rx="24" {...duotoneProps} />
      )}
      <rect
        x="48"
        y="108"
        width="160"
        height="108"
        rx="24"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M84 108V80a44 44 0 0 1 88 0v28"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="128" cy="162" r="12" fill="currentColor" />
    </>
  ),
);

/** 解除锁定 */
export const UnlockGlyph = createStudioGlyph(
  "UnlockGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="48" y="108" width="160" height="108" rx="24" {...duotoneProps} />
      )}
      <rect
        x="48"
        y="108"
        width="160"
        height="108"
        rx="24"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M84 108V80a44 44 0 0 1 84-16"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="128" cy="162" r="12" fill="currentColor" />
    </>
  ),
);

/** 密钥 / 口令 */
export const KeyGlyph = createStudioGlyph(
  "KeyGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="88" cy="164" r="46" {...duotoneProps} />}
      <circle cx="88" cy="164" r="46" stroke="currentColor" strokeWidth={sw} />
      <circle cx="84" cy="168" r="10" fill="currentColor" />
      <polyline
        points="122 130 206 46 218 82"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="170" y1="82" x2="194" y2="106" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 终端日志窗口 */
export const TerminalGlyph = createStudioGlyph(
  "TerminalGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="32" y="46" width="192" height="164" rx="26" {...duotoneProps} />
      )}
      <rect
        x="32"
        y="46"
        width="192"
        height="164"
        rx="26"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <polyline points="72 98 106 128 72 158" stroke="currentColor" strokeWidth={sw} />
      <line x1="128" y1="158" x2="182" y2="158" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 代码括号 */
export const CodeGlyph = createStudioGlyph("CodeGlyph", ({ sw }) => (
  <>
    <polyline points="82 78 32 128 82 178" stroke="currentColor" strokeWidth={sw} />
    <polyline points="174 78 224 128 174 178" stroke="currentColor" strokeWidth={sw} />
    <line x1="146" y1="54" x2="110" y2="202" stroke="currentColor" strokeWidth={sw} />
  </>
));

/** 技术代码文件 */
export const FileCodeGlyph = createStudioGlyph(
  "FileCodeGlyph",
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
      <path d="M150 34v38a20 20 0 0 0 20 20h38" stroke="currentColor" strokeWidth={sw} />
      <polyline points="104 134 84 154 104 174" stroke="currentColor" strokeWidth={sw} />
      <polyline points="152 134 172 154 152 174" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** Git 分支 */
export const GitBranchGlyph = createStudioGlyph(
  "GitBranchGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <>
          <circle cx="76" cy="64" r="24" {...duotoneProps} />
          <circle cx="180" cy="84" r="24" {...duotoneProps} />
          <circle cx="76" cy="192" r="24" {...duotoneProps} />
        </>
      )}
      <line x1="76" y1="88" x2="76" y2="168" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M180 108v8a44 44 0 0 1-44 44H76"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="76" cy="64" r="24" stroke="currentColor" strokeWidth={sw} />
      <circle cx="180" cy="84" r="24" stroke="currentColor" strokeWidth={sw} />
      <circle cx="76" cy="192" r="24" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 实时脉搏指标 */
export const ActivityGlyph = createStudioGlyph("ActivityGlyph", ({ sw }) => (
  <polyline
    points="28 128 70 128 98 54 148 202 180 128 228 128"
    stroke="currentColor"
    strokeWidth={sw}
  />
));

/** 浅色主题太阳 */
export const SunGlyph = createStudioGlyph(
  "SunGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="46" {...duotoneProps} />}
      <circle cx="128" cy="128" r="46" stroke="currentColor" strokeWidth={sw} />
      <line x1="128" y1="32" x2="128" y2="54" stroke="currentColor" strokeWidth={sw} />
      <line x1="128" y1="202" x2="128" y2="224" stroke="currentColor" strokeWidth={sw} />
      <line x1="32" y1="128" x2="54" y2="128" stroke="currentColor" strokeWidth={sw} />
      <line x1="202" y1="128" x2="224" y2="128" stroke="currentColor" strokeWidth={sw} />
      <line x1="60" y1="60" x2="76" y2="76" stroke="currentColor" strokeWidth={sw} />
      <line x1="180" y1="180" x2="196" y2="196" stroke="currentColor" strokeWidth={sw} />
      <line x1="196" y1="60" x2="180" y2="76" stroke="currentColor" strokeWidth={sw} />
      <line x1="76" y1="180" x2="60" y2="196" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 深色主题弦月 */
export const MoonGlyph = createStudioGlyph(
  "MoonGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M212 146a82 82 0 0 1-102-102 84 84 0 1 0 102 102Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M212 146a82 82 0 0 1-102-102 84 84 0 1 0 102 102Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 图片资产 */
export const ImageGlyph = createStudioGlyph(
  "ImageGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="34" y="44" width="188" height="168" rx="26" {...duotoneProps} />
      )}
      <rect
        x="34"
        y="44"
        width="188"
        height="168"
        rx="26"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="90" cy="96" r="14" fill="currentColor" />
      <path
        d="M42 184l52-50a14 14 0 0 1 20 0l28 28 26-26a14 14 0 0 1 20 0l30 30"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 视频资产 */
export const VideoGlyph = createStudioGlyph(
  "VideoGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="30" y="54" width="142" height="148" rx="24" {...duotoneProps} />
      )}
      <rect
        x="30"
        y="54"
        width="142"
        height="148"
        rx="24"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M172 106l48-28a10 10 0 0 1 14 9v82a10 10 0 0 1-14 9l-48-28"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 音频资产 */
export const AudioGlyph = createStudioGlyph(
  "AudioGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M42 98h42l54-46v152l-54-46H42a12 12 0 0 1-12-12v-36a12 12 0 0 1 12-12Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M42 98h42l54-46v152l-54-46H42a12 12 0 0 1-12-12v-36a12 12 0 0 1 12-12Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path d="M172 96a44 44 0 0 1 0 64" stroke="currentColor" strokeWidth={sw} />
      <path d="M198 70a80 80 0 0 1 0 116" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 项目活地图 REPO_MAP */
export const MapGlyph = createStudioGlyph(
  "MapGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <polygon points="96 42 160 68 160 214 96 188" {...duotoneProps} />
      )}
      <polygon
        points="34 62 96 40 160 68 222 44 222 194 160 216 96 188 34 212"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="96" y1="40" x2="96" y2="188" stroke="currentColor" strokeWidth={sw} />
      <line x1="160" y1="68" x2="160" y2="216" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 矩阵表格 */
export const TableGlyph = createStudioGlyph(
  "TableGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M34 68a24 24 0 0 1 24-24h140a24 24 0 0 1 24 24v34H34V68Z"
          {...duotoneProps}
        />
      )}
      <rect
        x="34"
        y="44"
        width="188"
        height="168"
        rx="24"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="34" y1="102" x2="222" y2="102" stroke="currentColor" strokeWidth={sw} />
      <line x1="34" y1="158" x2="222" y2="158" stroke="currentColor" strokeWidth={sw} />
      <line x1="106" y1="102" x2="106" y2="212" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 连接地址链 */
export const LinkGlyph = createStudioGlyph("LinkGlyph", ({ sw }) => (
  <>
    <path
      d="M104 152l48-48"
      stroke="currentColor"
      strokeWidth={sw}
    />
    <path
      d="M138 74l18-18a42 42 0 0 1 60 60l-18 18"
      stroke="currentColor"
      strokeWidth={sw}
    />
    <path
      d="M118 182l-18 18a42 42 0 0 1-60-60l18-18"
      stroke="currentColor"
      strokeWidth={sw}
    />
  </>
));

/** 公网地球 */
export const GlobeGlyph = createStudioGlyph(
  "GlobeGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="88" {...duotoneProps} />}
      <circle cx="128" cy="128" r="88" stroke="currentColor" strokeWidth={sw} />
      <ellipse cx="128" cy="128" rx="40" ry="88" stroke="currentColor" strokeWidth={sw} />
      <line x1="42" y1="128" x2="214" y2="128" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 远程中继实时信道 */
export const RadioGlyph = createStudioGlyph("RadioGlyph", ({ sw }) => (
  <>
    <circle cx="128" cy="128" r="18" fill="currentColor" />
    <path d="M84 172a62 62 0 0 1 0-88" stroke="currentColor" strokeWidth={sw} />
    <path d="M172 84a62 62 0 0 1 0 88" stroke="currentColor" strokeWidth={sw} />
    <path d="M52 200a104 104 0 0 1 0-144" stroke="currentColor" strokeWidth={sw} />
    <path d="M204 56a104 104 0 0 1 0 144" stroke="currentColor" strokeWidth={sw} />
  </>
));

/** 自建服务器 / 控制面实例 */
export const ServerGlyph = createStudioGlyph(
  "ServerGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="34" y="42" width="188" height="72" rx="20" {...duotoneProps} />
      )}
      <rect
        x="34"
        y="42"
        width="188"
        height="72"
        rx="20"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <rect
        x="34"
        y="142"
        width="188"
        height="72"
        rx="20"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="72" cy="78" r="10" fill="currentColor" />
      <circle cx="72" cy="178" r="10" fill="currentColor" />
      <line x1="112" y1="78" x2="186" y2="78" stroke="currentColor" strokeWidth={sw} />
      <line x1="112" y1="178" x2="186" y2="178" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 启动研发交付火箭 */
export const RocketGlyph = createStudioGlyph(
  "RocketGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M142 152c36-36 58-82 62-112-30 4-76 26-112 62l50 50Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M92 104c36-36 84-60 118-64-4 34-28 82-64 118l-54-54Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path d="M92 104H56l-22 30 34 10" stroke="currentColor" strokeWidth={sw} />
      <path d="M146 158v36l-30 22-10-34" stroke="currentColor" strokeWidth={sw} />
      <circle cx="156" cy="98" r="12" fill="currentColor" />
    </>
  ),
);

/** AI 魔法润色手杖 */
export const WandGlyph = createStudioGlyph(
  "WandGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="176" cy="80" r="36" {...duotoneProps} />}
      <line x1="44" y1="212" x2="162" y2="94" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M176 36c2 18 8 24 26 26-18 2-24 8-26 26-2-18-8-24-26-26 18-2 24-8 26-26Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="84" cy="72" r="10" fill="currentColor" />
      <circle cx="192" cy="156" r="10" fill="currentColor" />
    </>
  ),
);

/** 单一用户 */
export const UserGlyph = createStudioGlyph(
  "UserGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="88" r="38" {...duotoneProps} />}
      <circle cx="128" cy="88" r="38" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M48 212c0-42 36-66 80-66s80 24 80 66"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 审核通过用户 */
export const UserCheckGlyph = createStudioGlyph(
  "UserCheckGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="104" cy="86" r="36" {...duotoneProps} />}
      <circle cx="104" cy="86" r="36" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M36 206c0-38 30-62 68-62 12 0 22 2 32 6"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <polyline points="156 176 178 198 220 152" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 禁用用户 */
export const UserXGlyph = createStudioGlyph(
  "UserXGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="104" cy="86" r="36" {...duotoneProps} />}
      <circle cx="104" cy="86" r="36" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M36 206c0-38 30-62 68-62 12 0 22 2 32 6"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="162" y1="154" x2="210" y2="202" stroke="currentColor" strokeWidth={sw} />
      <line x1="210" y1="154" x2="162" y2="202" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** Provider 标识：OpenCode ACP */
export const ProviderOpenCodeGlyph = createStudioGlyph(
  "ProviderOpenCodeGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="36" y="44" width="184" height="168" rx="32" {...duotoneProps} />
      )}
      <rect
        x="36"
        y="44"
        width="184"
        height="168"
        rx="32"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <polyline points="82 100 112 128 82 156" stroke="currentColor" strokeWidth={sw + 2} />
      <line x1="132" y1="156" x2="174" y2="156" stroke="currentColor" strokeWidth={sw + 2} />
    </>
  ),
);

/** Provider 标识：Antigravity */
export const ProviderAntigravityGlyph = createStudioGlyph(
  "ProviderAntigravityGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path d="M128 40L200 192H56L128 40Z" {...duotoneProps} />
      )}
      <path d="M66 196L128 44L190 196" stroke="currentColor" strokeWidth={sw + 2} />
      <path
        d="M42 156C68 134 102 124 128 124C154 124 188 134 214 156"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="128" cy="96" r="12" fill="currentColor" />
    </>
  ),
);

/** Provider 标识：Claude Code */
export const ProviderClaudeGlyph = createStudioGlyph(
  "ProviderClaudeGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="52" {...duotoneProps} />}
      <line x1="128" y1="34" x2="128" y2="222" stroke="currentColor" strokeWidth={sw + 2} />
      <line x1="34" y1="128" x2="222" y2="128" stroke="currentColor" strokeWidth={sw + 2} />
      <line x1="60" y1="60" x2="196" y2="196" stroke="currentColor" strokeWidth={sw} />
      <line x1="196" y1="60" x2="60" y2="196" stroke="currentColor" strokeWidth={sw} />
      <circle cx="128" cy="128" r="18" fill="currentColor" />
    </>
  ),
);

/** Provider 标识：Codex CLI */
export const ProviderCodexGlyph = createStudioGlyph(
  "ProviderCodexGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <polygon
          points="128 34 208 80 208 176 128 222 48 176 48 80"
          {...duotoneProps}
        />
      )}
      <polygon
        points="128 34 208 80 208 176 128 222 48 176 48 80"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="128" cy="128" r="34" stroke="currentColor" strokeWidth={sw} />
      <line x1="128" y1="34" x2="128" y2="94" stroke="currentColor" strokeWidth={sw} />
      <line x1="158" y1="145" x2="208" y2="176" stroke="currentColor" strokeWidth={sw} />
      <line x1="98" y1="145" x2="48" y2="176" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** Provider 标识：每日预算 */
export const ProviderBudgetGlyph = createStudioGlyph(
  "ProviderBudgetGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="86" {...duotoneProps} />}
      <circle cx="128" cy="128" r="86" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M154 96c0-13.2-11.6-22-26-22s-26 8.8-26 20c0 14 14 18 26 22s26 8 26 22c0 12-11.6 22-26 22s-26-8.8-26-22"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="128" y1="62" x2="128" y2="194" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);
