export { ensureBuiltinRightDockPanesRegistered } from "./registerBuiltinPanes";
export { RightDockHost } from "./RightDockHost";
export { RightDockToolRail } from "./RightDockToolRail";
export {
  BUILTIN_INDEPENDENT_RIGHT_DOCK_TOOLS,
  BANNED_STANDALONE_PANE_KINDS,
  INDEPENDENT_RIGHT_DOCK_BUILTIN_KINDS,
  isIndependentRightDockToolKind,
  resolveIndependentRightDockTools,
  type IndependentRightDockToolSpec,
} from "./independentTools";
export { KnowledgeDocRightDockPane } from "./KnowledgeDocRightDockPane";
export {
  HeaderUtilityClusterProvider,
  RightDockUtilityCluster,
  type RightDockUtilityClusterProps,
} from "./RightDockUtilityCluster";
export {
  RightDockShellBridgeProvider,
  useRegisterRightDockShell,
  dispatchRightDockOpenMain,
  type RightDockShellRegistration,
} from "./RightDockShellBridge";
