export { ensureBuiltinRightDockPanesRegistered } from "./registerBuiltinPanes";
export { RightDockHost, RightDockUtilityRail } from "./RightDockHost";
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
