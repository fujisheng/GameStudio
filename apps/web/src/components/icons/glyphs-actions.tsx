import { createStudioGlyph } from "./icon-primitives";

/** 刷新：严格中心对称双轨道圆弧（78 半径围绕 128,128 旋转零偏摆）+ 轻量紧凑箭翼（与加号光学等重） */
export const RefreshGlyph = createStudioGlyph(
  "RefreshGlyph",
  ({ sw, isDuotone, duotoneProps }) => {
    const curveSw = Number((sw * 0.92).toFixed(1));
    return (
      <>
        {isDuotone && <circle cx="128" cy="128" r="78" {...duotoneProps} />}
        <path
          d="M66.54 79.98A78 78 0 0 1 194.15 86.67"
          stroke="currentColor"
          strokeWidth={curveSw}
        />
        <polyline
          points="196.15 58.67 194.15 86.67 166.15 84.67"
          stroke="currentColor"
          strokeWidth={curveSw}
        />
        <path
          d="M189.46 176.02A78 78 0 0 1 61.85 169.33"
          stroke="currentColor"
          strokeWidth={curveSw}
        />
        <polyline
          points="59.85 197.33 61.85 169.33 89.85 171.33"
          stroke="currentColor"
          strokeWidth={curveSw}
        />
      </>
    );
  },
);

/** 加号：光学等量校准十字（与刷新双弧视觉体量严格平衡） */
export const PlusGlyph = createStudioGlyph(
  "PlusGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="82" {...duotoneProps} />}
      <line x1="128" y1="54" x2="128" y2="202" stroke="currentColor" strokeWidth={sw} />
      <line x1="54" y1="128" x2="202" y2="128" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 减号 */
export const MinusGlyph = createStudioGlyph(
  "MinusGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="82" {...duotoneProps} />}
      <line x1="54" y1="128" x2="202" y2="128" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 关闭 / 清空 */
export const CloseGlyph = createStudioGlyph(
  "CloseGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="82" {...duotoneProps} />}
      <line x1="68" y1="68" x2="188" y2="188" stroke="currentColor" strokeWidth={sw} />
      <line x1="188" y1="68" x2="68" y2="188" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 搜索 */
export const SearchGlyph = createStudioGlyph(
  "SearchGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="112" cy="112" r="72" {...duotoneProps} />}
      <circle cx="112" cy="112" r="72" stroke="currentColor" strokeWidth={sw} />
      <line x1="164" y1="164" x2="218" y2="218" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 目录探测校验通过 */
export const SearchCheckGlyph = createStudioGlyph(
  "SearchCheckGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="112" cy="112" r="74" {...duotoneProps} />}
      <circle cx="112" cy="112" r="74" stroke="currentColor" strokeWidth={sw} />
      <line x1="165" y1="165" x2="218" y2="218" stroke="currentColor" strokeWidth={sw} />
      <polyline points="82 114 102 134 142 94" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 对勾 */
export const CheckGlyph = createStudioGlyph(
  "CheckGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="84" {...duotoneProps} />}
      <polyline points="54 134 104 184 204 76" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 已完成 / 门禁通过圆环 */
export const CheckCircleGlyph = createStudioGlyph(
  "CheckCircleGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="88" {...duotoneProps} />}
      <circle cx="128" cy="128" r="88" stroke="currentColor" strokeWidth={sw} />
      <polyline points="88 132 116 160 170 100" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 折叠/展开右向折角 */
export const ChevronRightGlyph = createStudioGlyph("ChevronRightGlyph", ({ sw }) => (
  <polyline points="96 60 164 128 96 196" stroke="currentColor" strokeWidth={sw} />
));

/** 下拉折角 */
export const ChevronDownGlyph = createStudioGlyph("ChevronDownGlyph", ({ sw }) => (
  <polyline points="60 96 128 164 196 96" stroke="currentColor" strokeWidth={sw} />
));

/** 向左折角 */
export const ChevronLeftGlyph = createStudioGlyph("ChevronLeftGlyph", ({ sw }) => (
  <polyline points="160 60 92 128 160 196" stroke="currentColor" strokeWidth={sw} />
));

/** 上下选择器折角 */
export const ChevronsUpDownGlyph = createStudioGlyph("ChevronsUpDownGlyph", ({ sw }) => (
  <>
    <polyline points="84 100 128 56 172 100" stroke="currentColor" strokeWidth={sw} />
    <polyline points="84 156 128 200 172 156" stroke="currentColor" strokeWidth={sw} />
  </>
));

/** 向上箭头 */
export const ArrowUpGlyph = createStudioGlyph("ArrowUpGlyph", ({ sw }) => (
  <>
    <line x1="128" y1="208" x2="128" y2="52" stroke="currentColor" strokeWidth={sw} />
    <polyline points="68 112 128 52 188 112" stroke="currentColor" strokeWidth={sw} />
  </>
));

/** 向下箭头 */
export const ArrowDownGlyph = createStudioGlyph("ArrowDownGlyph", ({ sw }) => (
  <>
    <line x1="128" y1="48" x2="128" y2="204" stroke="currentColor" strokeWidth={sw} />
    <polyline points="68 144 128 204 188 144" stroke="currentColor" strokeWidth={sw} />
  </>
));

/** 向左箭头 */
export const ArrowLeftGlyph = createStudioGlyph("ArrowLeftGlyph", ({ sw }) => (
  <>
    <line x1="208" y1="128" x2="52" y2="128" stroke="currentColor" strokeWidth={sw} />
    <polyline points="112 68 52 128 112 188" stroke="currentColor" strokeWidth={sw} />
  </>
));

/** 向右箭头 */
export const ArrowRightGlyph = createStudioGlyph("ArrowRightGlyph", ({ sw }) => (
  <>
    <line x1="48" y1="128" x2="204" y2="128" stroke="currentColor" strokeWidth={sw} />
    <polyline points="144 68 204 128 144 188" stroke="currentColor" strokeWidth={sw} />
  </>
));

/** 快捷跳转右上箭头 */
export const ArrowUpRightGlyph = createStudioGlyph("ArrowUpRightGlyph", ({ sw }) => (
  <>
    <line x1="68" y1="188" x2="188" y2="68" stroke="currentColor" strokeWidth={sw} />
    <polyline points="94 68 188 68 188 162" stroke="currentColor" strokeWidth={sw} />
  </>
));

/** 双向排序箭头 */
export const ArrowUpDownGlyph = createStudioGlyph("ArrowUpDownGlyph", ({ sw }) => (
  <>
    <polyline points="56 92 88 56 120 92" stroke="currentColor" strokeWidth={sw} />
    <line x1="88" y1="56" x2="88" y2="176" stroke="currentColor" strokeWidth={sw} />
    <polyline points="136 164 168 200 200 164" stroke="currentColor" strokeWidth={sw} />
    <line x1="168" y1="80" x2="168" y2="200" stroke="currentColor" strokeWidth={sw} />
  </>
));

/** 重试 / 复位（与刷新族统一 r=76 圆弧口径） */
export const RetryGlyph = createStudioGlyph(
  "RetryGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="76" {...duotoneProps} />}
      <path
        d="M66 90A76 76 0 1 1 58 158"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <polyline
        points="62 54 66 90 102 88"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 撤销操作 */
export const UndoGlyph = createStudioGlyph(
  "UndoGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M62 96h98a52 52 0 0 1 0 104H96"
          {...duotoneProps}
        />
      )}
      <polyline points="96 56 54 96 96 136" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M54 96h104a52 52 0 0 1 0 104H96"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 历史记录（与时钟/刷新统一 r=76 圆弧） */
export const HistoryGlyph = createStudioGlyph(
  "HistoryGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="76" {...duotoneProps} />}
      <path
        d="M62 94A76 76 0 1 1 60 164"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <polyline
        points="60 56 62 94 100 92"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <polyline
        points="128 84 128 128 162 146"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 时钟 / 计时 */
export const ClockGlyph = createStudioGlyph(
  "ClockGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="128" cy="128" r="88" {...duotoneProps} />}
      <circle cx="128" cy="128" r="88" stroke="currentColor" strokeWidth={sw} />
      <polyline
        points="128 76 128 128 168 148"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 复制 */
export const CopyGlyph = createStudioGlyph(
  "CopyGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="92" y="92" width="124" height="124" rx="22" {...duotoneProps} />
      )}
      <rect
        x="92"
        y="92"
        width="124"
        height="124"
        rx="22"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M164 92V62a22 22 0 0 0-22-22H62a22 22 0 0 0-22 22v80a22 22 0 0 0 22 22h30"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 编辑 */
export const EditGlyph = createStudioGlyph(
  "EditGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M162 46l48 48L98 206H50v-48L162 46Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M156 50l50 50L94 212H44v-50L156 50Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="132" y1="74" x2="182" y2="124" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 删除 */
export const TrashGlyph = createStudioGlyph(
  "TrashGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M60 72h136l-10 124a20 20 0 0 1-20 18H90a20 20 0 0 1-20-18L60 72Z"
          {...duotoneProps}
        />
      )}
      <line x1="40" y1="72" x2="216" y2="72" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M94 72V50a14 14 0 0 1 14-14h40a14 14 0 0 1 14 14v22"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M60 72l10 124a20 20 0 0 0 20 18h76a20 20 0 0 0 20-18l10-124"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="108" y1="114" x2="108" y2="170" stroke="currentColor" strokeWidth={sw} />
      <line x1="148" y1="114" x2="148" y2="170" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 保存 */
export const SaveGlyph = createStudioGlyph(
  "SaveGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M60 38h104l54 54v106a20 20 0 0 1-20 20H60a20 20 0 0 1-20-20V58a20 20 0 0 1 20-20Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M60 38h104l54 54v106a20 20 0 0 1-20 20H60a20 20 0 0 1-20-20V58a20 20 0 0 1 20-20Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path d="M84 38v46h70V38" stroke="currentColor" strokeWidth={sw} />
      <rect
        x="76"
        y="138"
        width="104"
        height="80"
        rx="10"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 下载 */
export const DownloadGlyph = createStudioGlyph(
  "DownloadGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="40" y="156" width="176" height="58" rx="16" {...duotoneProps} />
      )}
      <line x1="128" y1="42" x2="128" y2="156" stroke="currentColor" strokeWidth={sw} />
      <polyline points="84 114 128 158 172 114" stroke="currentColor" strokeWidth={sw} />
      <path
        d="M40 162v32a20 20 0 0 0 20 20h136a20 20 0 0 0 20-20v-32"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 上传文档 */
export const FileUpGlyph = createStudioGlyph(
  "FileUpGlyph",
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
      <line x1="128" y1="184" x2="128" y2="122" stroke="currentColor" strokeWidth={sw} />
      <polyline points="100 148 128 120 156 148" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 新窗口打开 */
export const ExternalLinkGlyph = createStudioGlyph(
  "ExternalLinkGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="44" y="76" width="136" height="136" rx="22" {...duotoneProps} />
      )}
      <path
        d="M126 60H64a22 22 0 0 0-22 22v110a22 22 0 0 0 22 22h110a22 22 0 0 0 22-22v-62"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="124" y1="132" x2="210" y2="46" stroke="currentColor" strokeWidth={sw} />
      <polyline points="154 46 210 46 210 102" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 发送纸飞机：锐利流线折纸翼面（支持 fill 实心主按钮） */
export const SendGlyph = createStudioGlyph(
  "SendGlyph",
  ({ sw, isDuotone, isFill, duotoneProps }) => (
    <>
      {isFill ? (
        <path
          d="M214.8 41.2a10 10 0 0 1 2.7 10.6L164 214.2a10 10 0 0 1-18.3 1.4l-33.5-55.8 49.4-49.4a8 8 0 1 0-11.3-11.3l-49.4 49.4-55.8-33.5a10 10 0 0 1 1.4-18.3L204.2 38.5a10 10 0 0 1 10.6 2.7Z"
          fill="currentColor"
        />
      ) : (
        <>
          {isDuotone && (
            <path
              d="M214 42L158 214l-36-62-62-36L214 42Z"
              {...duotoneProps}
            />
          )}
          <path
            d="M214 42L158 214l-38-64-64-38L214 42Z"
            stroke="currentColor"
            strokeWidth={sw}
          />
          <line x1="120" y1="150" x2="210" y2="46" stroke="currentColor" strokeWidth={sw} />
        </>
      )}
    </>
  ),
);

/** 附件回形针 */
export const PaperclipGlyph = createStudioGlyph("PaperclipGlyph", ({ sw }) => (
  <path
    d="M174 88l-76 76a28 28 0 0 1-40-40l84-84a44 44 0 0 1 62 62l-84 84a60 60 0 0 1-84-84l76-76"
    stroke="currentColor"
    strokeWidth={sw}
  />
));

/** 条件漏斗筛选 */
export const FilterGlyph = createStudioGlyph(
  "FilterGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M38 54h180l-70 76v68l-40 20v-88L38 54Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M38 52h180a8 8 0 0 1 6 13.3L152 142v54a10 10 0 0 1-5.5 9l-32 16a8 8 0 0 1-11.5-7.2V142L32 65.3A8 8 0 0 1 38 52Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 归档盒 */
export const ArchiveGlyph = createStudioGlyph(
  "ArchiveGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="28" y="44" width="200" height="44" rx="14" {...duotoneProps} />
      )}
      <rect
        x="28"
        y="44"
        width="200"
        height="44"
        rx="14"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M44 88v104a20 20 0 0 0 20 20h128a20 20 0 0 0 20-20V88"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="104" y1="132" x2="152" y2="132" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 从归档恢复 */
export const ArchiveRestoreGlyph = createStudioGlyph(
  "ArchiveRestoreGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <rect x="28" y="44" width="200" height="44" rx="14" {...duotoneProps} />
      )}
      <rect
        x="28"
        y="44"
        width="200"
        height="44"
        rx="14"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M44 88v104a20 20 0 0 0 20 20h128a20 20 0 0 0 20-20V88"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <polyline points="96 146 128 114 160 146" stroke="currentColor" strokeWidth={sw} />
      <line x1="128" y1="114" x2="128" y2="178" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 收藏方案书签+ */
export const BookmarkPlusGlyph = createStudioGlyph(
  "BookmarkPlusGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M192 222l-64-40-64 40V52a20 20 0 0 1 20-20h88a20 20 0 0 1 20 20Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M192 222l-64-40-64 40V52a20 20 0 0 1 20-20h88a20 20 0 0 1 20 20Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <line x1="128" y1="80" x2="128" y2="136" stroke="currentColor" strokeWidth={sw} />
      <line x1="100" y1="108" x2="156" y2="108" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 预览眼睛 */
export const EyeGlyph = createStudioGlyph(
  "EyeGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <path
          d="M24 128s38-66 104-66 104 66 104 66-38 66-104 66S24 128 24 128Z"
          {...duotoneProps}
        />
      )}
      <path
        d="M24 128s38-66 104-66 104 66 104 66-38 66-104 66S24 128 24 128Z"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <circle cx="128" cy="128" r="28" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 播放 / 启动 */
export const PlayGlyph = createStudioGlyph(
  "PlayGlyph",
  ({ sw, isDuotone, isFill, duotoneProps }) => (
    <>
      {isFill ? (
        <path
          d="M78 48a14 14 0 0 1 21.5-11.8l114 72a14 14 0 0 1 0 23.6l-114 72A14 14 0 0 1 78 192V48Z"
          fill="currentColor"
        />
      ) : (
        <>
          {isDuotone && (
            <path
              d="M78 52a12 12 0 0 1 18.4-10.1l110 76a12 12 0 0 1 0 20.2l-110 76A12 12 0 0 1 78 204V52Z"
              {...duotoneProps}
            />
          )}
          <path
            d="M78 52a12 12 0 0 1 18.4-10.1l110 76a12 12 0 0 1 0 20.2l-110 76A12 12 0 0 1 78 204V52Z"
            stroke="currentColor"
            strokeWidth={sw}
          />
        </>
      )}
    </>
  ),
);

/** 暂停 */
export const PauseGlyph = createStudioGlyph(
  "PauseGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <>
          <rect x="64" y="48" width="44" height="160" rx="14" {...duotoneProps} />
          <rect x="148" y="48" width="44" height="160" rx="14" {...duotoneProps} />
        </>
      )}
      <rect
        x="64"
        y="48"
        width="44"
        height="160"
        rx="14"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <rect
        x="148"
        y="48"
        width="44"
        height="160"
        rx="14"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

/** 停止 */
export const StopGlyph = createStudioGlyph(
  "StopGlyph",
  ({ sw, isDuotone, isFill, duotoneProps }) => (
    <>
      {isFill ? (
        <rect x="48" y="48" width="160" height="160" rx="28" fill="currentColor" />
      ) : (
        <>
          {isDuotone && (
            <rect x="48" y="48" width="160" height="160" rx="28" {...duotoneProps} />
          )}
          <rect
            x="48"
            y="48"
            width="160"
            height="160"
            rx="28"
            stroke="currentColor"
            strokeWidth={sw}
          />
        </>
      )}
    </>
  ),
);

/** 全屏放大 */
export const MaximizeGlyph = createStudioGlyph("MaximizeGlyph", ({ sw }) => (
  <>
    <polyline points="156 48 208 48 208 100" stroke="currentColor" strokeWidth={sw} />
    <line x1="148" y1="108" x2="208" y2="48" stroke="currentColor" strokeWidth={sw} />
    <polyline points="100 208 48 208 48 156" stroke="currentColor" strokeWidth={sw} />
    <line x1="108" y1="148" x2="48" y2="208" stroke="currentColor" strokeWidth={sw} />
  </>
));

/** 收起还原 */
export const MinimizeGlyph = createStudioGlyph("MinimizeGlyph", ({ sw }) => (
  <>
    <polyline points="196 108 148 108 148 60" stroke="currentColor" strokeWidth={sw} />
    <line x1="208" y1="48" x2="148" y2="108" stroke="currentColor" strokeWidth={sw} />
    <polyline points="60 148 108 148 108 196" stroke="currentColor" strokeWidth={sw} />
    <line x1="48" y1="208" x2="108" y2="148" stroke="currentColor" strokeWidth={sw} />
  </>
));

/** 适配视口尺寸 */
export const FitScreenGlyph = createStudioGlyph("FitScreenGlyph", ({ sw }) => (
  <>
    <path d="M44 92V60a16 16 0 0 1 16-16h32" stroke="currentColor" strokeWidth={sw} />
    <path d="M164 44h32a16 16 0 0 1 16 16v32" stroke="currentColor" strokeWidth={sw} />
    <path d="M212 164v32a16 16 0 0 1-16 16h-32" stroke="currentColor" strokeWidth={sw} />
    <path d="M92 212H60a16 16 0 0 1-16-16v-32" stroke="currentColor" strokeWidth={sw} />
    <rect
      x="88"
      y="88"
      width="80"
      height="80"
      rx="14"
      stroke="currentColor"
      strokeWidth={sw}
    />
  </>
));

/** 放大图片 */
export const ZoomInGlyph = createStudioGlyph(
  "ZoomInGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="112" cy="112" r="72" {...duotoneProps} />}
      <circle cx="112" cy="112" r="72" stroke="currentColor" strokeWidth={sw} />
      <line x1="164" y1="164" x2="218" y2="218" stroke="currentColor" strokeWidth={sw} />
      <line x1="112" y1="84" x2="112" y2="140" stroke="currentColor" strokeWidth={sw} />
      <line x1="84" y1="112" x2="140" y2="112" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 缩小图片 */
export const ZoomOutGlyph = createStudioGlyph(
  "ZoomOutGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && <circle cx="112" cy="112" r="72" {...duotoneProps} />}
      <circle cx="112" cy="112" r="72" stroke="currentColor" strokeWidth={sw} />
      <line x1="164" y1="164" x2="218" y2="218" stroke="currentColor" strokeWidth={sw} />
      <line x1="84" y1="112" x2="140" y2="112" stroke="currentColor" strokeWidth={sw} />
    </>
  ),
);

/** 引用 / 双引号：光学对称双逗号弧线（256 网格，支持 duotone 柔和填充） */
export const QuoteGlyph = createStudioGlyph(
  "QuoteGlyph",
  ({ sw, isDuotone, duotoneProps }) => (
    <>
      {isDuotone && (
        <>
          <rect x="44" y="72" width="68" height="68" rx="14" {...duotoneProps} />
          <rect x="144" y="72" width="68" height="68" rx="14" {...duotoneProps} />
        </>
      )}
      <path
        d="M44 132V88a16 16 0 0 1 16-16h36a16 16 0 0 1 16 16v44a48 48 0 0 1-48 48"
        stroke="currentColor"
        strokeWidth={sw}
      />
      <path
        d="M144 132V88a16 16 0 0 1 16-16h36a16 16 0 0 1 16 16v44a48 48 0 0 1-48 48"
        stroke="currentColor"
        strokeWidth={sw}
      />
    </>
  ),
);

const LOADER_RADIUS = 82;
const LOADER_CIRCUMFERENCE = Number((2 * Math.PI * LOADER_RADIUS).toFixed(2));
const LOADER_ARC_LENGTH = Number((LOADER_CIRCUMFERENCE * (240 / 360)).toFixed(2));
const LOADER_GAP_LENGTH = Number((LOADER_CIRCUMFERENCE - LOADER_ARC_LENGTH).toFixed(2));
const LOADER_ARC_OFFSET = Number((LOADER_CIRCUMFERENCE * 0.25).toFixed(2));

/** 加载指示环：严格同心静止底轨 + 等线宽 240° 圆头开放弧（围绕 128,128 零偏摆旋转） */
export const LoaderArcGlyph = createStudioGlyph("LoaderArcGlyph", ({ sw, weight }) => (
  <>
    <circle
      cx="128"
      cy="128"
      r={LOADER_RADIUS}
      stroke="currentColor"
      strokeWidth={sw}
      opacity={weight === "duotone" ? 0.26 : 0.22}
      className="gs-loader-track"
    />
    <circle
      cx="128"
      cy="128"
      r={LOADER_RADIUS}
      stroke="currentColor"
      strokeWidth={sw}
      strokeDasharray={`${LOADER_ARC_LENGTH} ${LOADER_GAP_LENGTH}`}
      strokeDashoffset={LOADER_ARC_OFFSET}
      className="gs-loader-arc"
    />
  </>
));

/** 横向更多操作三点 */
export const MoreHorizontalGlyph = createStudioGlyph(
  "MoreHorizontalGlyph",
  ({ sw, isDuotone, duotoneProps }) => {
    const r = Math.max(12, Math.round(sw * 0.72));
    return (
      <>
        {isDuotone && <rect x="34" y="88" width="188" height="80" rx="40" {...duotoneProps} />}
        <circle cx="66" cy="128" r={r} fill="currentColor" />
        <circle cx="128" cy="128" r={r} fill="currentColor" />
        <circle cx="190" cy="128" r={r} fill="currentColor" />
      </>
    );
  },
);
