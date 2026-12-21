import type { CapacitorConfig } from "@capacitor/cli";
import { KeyboardResize } from "@capacitor/keyboard";
import { Style } from "@capacitor/status-bar";

const config: CapacitorConfig = {
  appId: "com.gamestudio.workbench",
  appName: "GameStudio",
  webDir: "../web/dist",
  server: {
    androidScheme: "http",
    cleartext: true,
  },
  android: {
    adjustMarginsForEdgeToEdge: "auto",
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: Style.Dark,
      backgroundColor: "#1f1f1f",
    },
    Keyboard: {
      resize: KeyboardResize.Native,
      resizeOnFullScreen: true,
    },
    // 纯自托管 Manual Mode（零 Capgo Cloud 通信，严格禁用第三方云上报，保留 10 秒看门狗自动回滚）
    CapacitorUpdater: {
      autoUpdate: false,
      statsUrl: "",
      updateUrl: "",
      channelUrl: "",
      appReadyTimeout: 10000,
      resetWhenUpdate: true,
      keepUrlPathAfterReload: false,
    },
  },
};

export default config;
