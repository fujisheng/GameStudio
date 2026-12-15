import { useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
import { ApiError, api, type StarterGameGenre } from "../lib/api";
import { ENGINE_TYPE_LABELS, PROJECT_STATUS_LABELS } from "../lib/format";
import { useStudio } from "../lib/store";
import { InboxView } from "./InboxView";

const STARTER_GENRE_PILLS: ReadonlyArray<{
  id: StarterGameGenre;
  label: string;
  sampleIdea: string;
}> = [
  {
    id: "tower_defense",
    label: "🏰 策略塔防",
    sampleIdea:
      "做一个奇幻森林塔防游戏，有能减速叠层冻结敌人的冰霜塔和范围灼烧的火焰塔，玩家通关波次赚金币升级防御塔。",
  },
  {
    id: "roguelike",
    label: "⚔️ 肉鸽割草",
    sampleIdea:
      "做一个爽快的魔法幸存者割草游戏，主角自动攻击最近怪物，捡经验宝石升级并在三个强化能力里选一个。",
  },
  {
    id: "card",
    label: "🃏 卡牌对战",
    sampleIdea:
      "做一个回合制策略卡牌闯关游戏，每回合给 3 点能量，能看到敌人的下回合攻击意图并决定先加护盾还是输出。",
  },
  {
    id: "puzzle",
    label: "🧩 休闲消除",
    sampleIdea:
      "做一个治愈系连击消除小游戏，点击相邻同色能量块连消得分，有轻松的分数挑战节奏。",
  },
  {
    id: "adventure",
    label: "🗺️ 剧情冒险",
    sampleIdea:
      "做一个奇幻遗迹探索文字互动冒险游戏，每次抉择影响生命值、金币和最终剧情结局。",
  },
];

const ART_STYLES = [
  "明快现代风",
  "像素复古",
  "手绘水彩",
  "赛博霓虹",
] as const;

export function DashboardView() {
  const {
    projects,
    inbox,
    workflowRuns,
    can,
    openCreateProjectModal,
    openGameStudio,
    refreshAll,
  } = useStudio();

  const [idea, setIdea] = useState("");
  const [genre, setGenre] = useState<StarterGameGenre>("tower_defense");
  const [artStyle, setArtStyle] = useState<string>("明快现代风");
  const [creating, setCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pendingInboxCount = inbox.blockers.length + inbox.gates.length;

  const handleCreateFromIdea = async (e: FormEvent) => {
    e.preventDefault();
    const cleanIdea = idea.trim();
    if (!cleanIdea) {
      setErrorMsg("先写一两句话说说你想做什么样的游戏吧");
      return;
    }
    setCreating(true);
    setErrorMsg(null);
    try {
      const res = await api.createProjectFromIdea({
        idea: cleanIdea,
        genre,
        artStyle,
      });
      await refreshAll();
      setIdea("");
      openGameStudio(res.project.id, res.discussion.id);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : "创建游戏失败，请重试",
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      {/* 1. 一句话启动新游戏灵感框 */}
      {can("project_manage") && (
        <section className="gs-card rounded-3xl border p-6 sm:p-8 space-y-5">
          <div className="space-y-1.5">
            <div className="gs-badge gs-badge-neutral gs-badge-wrap px-3 py-1 text-xs font-medium">
              <StudioIcon name="sparkles" size="sm" tone="accent" className="shrink-0" />
              <span>零门槛五步共创 · 说想法 → 调研方案 → 细化拆解 → 自动制作 → 试玩验收</span>
            </div>
            <h1 className="text-2xl sm:text-[26px] font-semibold tracking-[-0.025em] text-[var(--gs-text)]">
              今天想做什么游戏？直接说出你的想法
            </h1>
            <p className="gs-text-muted text-[13px] leading-relaxed">
              不用会写代码、也不用装任何引擎。告诉我你想要什么玩法和画面，AI 会先调研出总方案和你一起确认，再拆分执行并给你直接可玩的效果。
            </p>
          </div>

          <form onSubmit={handleCreateFromIdea} className="space-y-4">
            <textarea
              data-testid="lobby-idea-input"
              rows={3}
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              placeholder="例如：我想做一个像保卫萝卜那样轻松有趣的策略塔防，有冰冻塔可以叠 3 层冻住怪物，还有范围爆炸的火炮塔..."
              className="gs-input w-full rounded-2xl border px-4 py-3.5 text-sm leading-relaxed"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="gs-text-muted font-medium mr-1">
                    玩法方向：
                  </span>
                  {STARTER_GENRE_PILLS.map((item) => {
                    const active = genre === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setGenre(item.id);
                          if (!idea.trim()) {
                            setIdea(item.sampleIdea);
                          }
                        }}
                        className={`rounded-full border px-3 py-1 font-medium transition ${
                          active
                            ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text)]"
                            : "gs-surface-subtle gs-text-secondary hover:border-[var(--gs-border-strong)] hover:text-[var(--gs-text)]"
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="gs-text-muted font-medium mr-1">
                    视觉画风：
                  </span>
                  {ART_STYLES.map((style) => {
                    const active = artStyle === style;
                    return (
                      <button
                        key={style}
                        type="button"
                        onClick={() => setArtStyle(style)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] transition ${
                          active
                            ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text)] font-semibold"
                            : "gs-surface-subtle gs-text-muted hover:border-[var(--gs-border-strong)] hover:text-[var(--gs-text)]"
                        }`}
                      >
                        {style}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => openCreateProjectModal("import")}
                  className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium transition"
                >
                  <StudioIcon name="folder-open" size="md" tone="muted" />
                  <span>导入本地已有项目</span>
                </button>

                <button
                  type="submit"
                  data-testid="lobby-create-game-button"
                  disabled={creating}
                  className="gs-btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold disabled:opacity-50 transition"
                >
                  {creating ? (
                    <>
                      <StudioIcon name="loader" size="md" spin />
                      <span>正在生成工作台...</span>
                    </>
                  ) : (
                    <>
                      <StudioIcon name="sparkles" size="md" />
                      <span>开始调研并创建游戏</span>
                      <StudioIcon name="arrow-right" size="md" />
                    </>
                  )}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="gs-callout gs-callout-danger rounded-xl px-3.5 py-2 text-xs">
                {errorMsg}
              </div>
            )}
          </form>
        </section>
      )}

      {/* 2. 等你拍板与决策区域（当有待拍板内容时置顶显示） */}
      {pendingInboxCount > 0 && (
        <section className="space-y-3">
          <InboxView />
        </section>
      )}

      {/* 3. 我的游戏画廊 */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold tracking-tight">我的游戏项目</h2>
            <p className="text-xs gs-text-muted">
              点击任意游戏卡片即可进入「左聊方案 · 右看进度与试玩」的一站式创作工作台
            </p>
          </div>
          {can("project_manage") && (
            <button
              type="button"
              onClick={() => openCreateProjectModal("idea")}
              className="gs-btn-ghost rounded-xl border px-3 py-1.5 text-xs font-medium transition"
            >
              + 详细新建向导
            </button>
          )}
        </div>

        {projects.length === 0 ? (
          <div className="gs-card rounded-3xl border border-dashed p-10 text-center space-y-4">
            <StudioIcon name="gamepad" size="2xl" tone="muted" className="mx-auto" />
            <div className="space-y-1">
              <p className="text-base font-semibold">还没有开始任何游戏项目</p>
              <p className="text-xs gs-text-muted">
                你可以直接点击下方灵感，或在上方的输入框用大白话告诉 AI 你想做什么：
              </p>
            </div>
            {can("project_manage") && (
              <div className="flex flex-wrap justify-center gap-2">
                {STARTER_GENRE_PILLS.slice(0, 3).map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => {
                      setGenre(sample.id);
                      setIdea(sample.sampleIdea);
                    }}
                    className="gs-surface-subtle rounded-full border border-[var(--gs-border)] px-3.5 py-1.5 text-xs font-medium hover:border-[var(--gs-border-strong)] transition"
                  >
                    试试：{sample.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(268px,1fr))]">
            {projects.map((p) => {
              const pWfRuns = workflowRuns.filter(
                (r) => r.projectId === p.id && r.status === "active",
              );
              const isWebStarter =
                p.engineType === "web" && Boolean(p.settings?.starterWebDir);

              return (
                <div
                  key={p.id}
                  className="gs-card gs-card-interactive group flex flex-col overflow-hidden rounded-2xl border"
                >
                  <div
                    className="gs-cover-surface relative h-24 p-4 flex flex-col justify-between"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="gs-badge gs-badge-neutral px-2.5 py-0.5 text-[11px]">
                        {isWebStarter
                          ? "网页可直接试玩"
                          : `${ENGINE_TYPE_LABELS[p.engineType]} 工程`}
                      </span>
                      <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10px]">
                        {PROJECT_STATUS_LABELS[p.status]}
                      </span>
                    </div>
                    <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[var(--gs-text)] truncate">
                      {p.name}
                    </h3>
                  </div>

                  <div className="flex-1 p-4 flex flex-col justify-between gap-4">
                    <p className="text-xs gs-text-muted line-clamp-2 leading-relaxed">
                      {p.description || "点击进入创作台，从想法调研开始逐步完成整个游戏。"}
                    </p>

                    <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[var(--gs-hairline)]">
                      <span className="text-[11px] gs-text-muted">
                        {pWfRuns.length > 0
                          ? `${pWfRuns.length} 条流水线制作中`
                          : "随时可聊方案与迭代"}
                      </span>

                      <button
                        type="button"
                        data-testid={`lobby-open-studio-${p.slug}`}
                        onClick={() => openGameStudio(p.id)}
                        className="gs-btn-primary inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-semibold transition"
                      >
                        <span>进入创作台</span>
                        <StudioIcon name="arrow-right" size="sm" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
