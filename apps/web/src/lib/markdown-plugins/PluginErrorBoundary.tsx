import { Component, Fragment, type ErrorInfo, type ReactNode } from "react";
import { StudioIcon } from "../../components/icons";

interface PluginErrorBoundaryProps {
  pluginId: string;
  pluginName: string;
  rawSource?: string;
  inline?: boolean;
  fallback?: ReactNode;
  children: ReactNode;
}

interface PluginErrorBoundaryState {
  error: Error | null;
  retryKey: number;
}

/** 在独立子组件渲染阶段调用插件 render()，确保异常能被 ErrorBoundary 稳定捕获 */
export function PluginSlot<TProps>({
  render,
  renderProps,
}: {
  render: (props: TProps) => ReactNode;
  renderProps: TProps;
}) {
  return <>{render(renderProps)}</>;
}

/** 单个内容插件运行期异常隔离边界：局部失败绝不弄崩整篇文档或整条消息 */
export class PluginErrorBoundary extends Component<
  PluginErrorBoundaryProps,
  PluginErrorBoundaryState
> {
  state: PluginErrorBoundaryState = {
    error: null,
    retryKey: 0,
  };

  static getDerivedStateFromError(error: Error): Partial<PluginErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // 故障已隔离至局部降级卡片，保持渲染主线程稳定
  }

  private handleRetry = () => {
    this.setState((prev) => ({
      error: null,
      retryKey: prev.retryKey + 1,
    }));
  };

  render() {
    if (this.state.error) {
      if (this.props.fallback) {
        return this.props.fallback;
      }
      if (this.props.inline) {
        return (
          <span
            data-testid="markdown-plugin-error-fallback"
            data-plugin-id={this.props.pluginId}
            className="inline-flex items-center gap-1 rounded border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] px-1.5 py-0.5 text-[11px] text-[var(--gs-text)]"
          >
            <StudioIcon name="alert-triangle" size="xs" tone="warning" />
            <span>{this.props.rawSource || this.props.pluginName}</span>
          </span>
        );
      }
      return (
        <div
          data-testid="markdown-plugin-error-fallback"
          data-plugin-id={this.props.pluginId}
          className="gs-md-fallback my-3 rounded-xl border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] p-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 font-medium text-[var(--gs-text)]">
              <StudioIcon name="alert-triangle" size="sm" tone="warning" />
              <span>插件「{this.props.pluginName}」渲染异常，已安全降级展示源码</span>
            </div>
            <button
              type="button"
              onClick={this.handleRetry}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px]"
            >
              <StudioIcon name="retry" size="xs" />
              <span>重试渲染</span>
            </button>
          </div>
          {this.state.error.message && (
            <p className="mt-1 text-[11px] gs-text-muted">
              {this.state.error.message}
            </p>
          )}
          {this.props.rawSource && (
            <pre className="gs-keep-dark gs-terminal mt-2 gs-scroll-chain-x rounded-lg border p-2.5 font-mono text-[11px] leading-relaxed text-[var(--gs-terminal-text)]">
              <code>{this.props.rawSource}</code>
            </pre>
          )}
        </div>
      );
    }
    return <Fragment key={this.state.retryKey}>{this.props.children}</Fragment>;
  }
}
