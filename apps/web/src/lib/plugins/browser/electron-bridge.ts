import type { BuiltinBrowserElectronBridgeRegisterBody } from "@gamestudio/protocol";
import {
  getElectronBrowserBridgeInfo,
  isConnectedToLocalDesktopServer,
  isElectronRuntime,
} from "../../runtime";
import { builtinBrowserApi } from "./api";

let inFlightRegistration: Promise<boolean> | null = null;

/**
 * Registers the Electron main-process loopback browser bridge with the local
 * GameStudio control-plane server so AI Worker tools and UI share native
 * WebContentsView rendering. Safe no-op outside Electron local desktop mode.
 */
export async function syncElectronBrowserBridge(): Promise<boolean> {
  if (!isElectronRuntime() || !isConnectedToLocalDesktopServer()) {
    return false;
  }
  if (inFlightRegistration) {
    return inFlightRegistration;
  }
  inFlightRegistration = (async () => {
    try {
      const info = await getElectronBrowserBridgeInfo();
      if (!info || !info.url || !info.token || !info.bridgeId) {
        return false;
      }
      const payload: BuiltinBrowserElectronBridgeRegisterBody = {
        url: info.url,
        token: info.token,
        bridgeId: info.bridgeId,
        profileDir: info.profileDir,
        ...(info.electronVersion ? { electronVersion: info.electronVersion } : {}),
        ...(info.chromiumVersion ? { chromiumVersion: info.chromiumVersion } : {}),
      };
      await builtinBrowserApi.registerElectronBridge(payload);
      return true;
    } catch {
      return false;
    } finally {
      inFlightRegistration = null;
    }
  })();
  return inFlightRegistration;
}
