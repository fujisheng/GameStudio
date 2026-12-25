import type { Project } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { useOptionalStudio } from "../../../lib/store";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { useToast } from "../../ui/Toast";

const ENGINE_LABELS: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具/其他",
};

export interface DeleteProjectConfirmDialogProps {
  open: boolean;
  project: Project | null;
  onCancel: () => void;
  onDeleted?: (project: Project) => void | Promise<void>;
  navigateToGlobalOnDelete?: boolean;
  testId?: string;
}

/**
 * 可复用的删除项目确认对话框（要求输入完整项目名称后方可永久删除）。
 * 统一服务 V1Sidebar、ProjectSidebar 与项目级设置危险区。
 */
export function DeleteProjectConfirmDialog({
  open,
  project,
  onCancel,
  onDeleted,
  navigateToGlobalOnDelete = true,
  testId = "delete-project-confirm-dialog",
}: DeleteProjectConfirmDialogProps) {
  const studio = useOptionalStudio();
  const toast = useToast();

  if (!project) return null;

  const engineLabel = ENGINE_LABELS[project.engineType] ?? project.engineType;

  return (
    <ConfirmDialog
      open={open}
      role="dialog"
      testId={testId}
      tone="danger"
      title={`删除项目「${project.name}」`}
      description="删除后将永久移除该项目记录、任务看板与关联会话，此操作不可撤销。"
      requireTypedText={project.name}
      confirmLabel="永久删除"
      cancelLabel="取消"
      onCancel={onCancel}
      onConfirm={async () => {
        await api.deleteProject(project.id);
        onCancel();
        await studio?.refreshAll();
        if (navigateToGlobalOnDelete) {
          studio?.setActiveTab("global_board");
        }
        toast.success(`已删除项目「${project.name}」`);
        await onDeleted?.(project);
      }}
    >
      <div className="mb-2.5 space-y-1 rounded-[10px] gs-squircle gs-ring-hairline bg-[var(--destructive-soft,var(--gs-danger-soft))] p-3 text-[12px] leading-[16px] text-[var(--foreground,var(--gs-text))]">
        <div className="font-medium text-[var(--destructive,var(--gs-danger))]">
          影响范围提示
        </div>
        <div className="text-[var(--muted-foreground,var(--gs-text-muted))]">
          项目标识：
          <span className="font-mono text-[var(--foreground,var(--gs-text))]">
            {project.slug}
          </span>{" "}
          · 引擎：{engineLabel}
        </div>
        <div className="text-[var(--muted-foreground,var(--gs-text-muted))]">
          若存在进行中的后台 Worker 或未合并工作树，建议先确认已备份本地代码。
        </div>
      </div>
    </ConfirmDialog>
  );
}
