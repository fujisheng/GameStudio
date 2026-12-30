export const __GS_ELECTRON_TEST_MOCK__ = true;

export const app = {
  getVersion: () => "0.0.0-test",
  setPath: () => {},
  setAppUserModelId: () => {},
  isPackaged: false,
  commandLine: {
    appendSwitch: () => {},
  },
  on: () => {},
  whenReady: async () => {},
  quit: () => {},
  exit: () => {},
  relaunch: () => {},
};

export class BaseWindow {}
export class BrowserWindow {}
export class WebContentsView {}
export class Tray {}

export class Notification {
  static isSupported = () => false;
  show() {}
}

export const Menu = {
  buildFromTemplate: () => ({
    popup: () => {},
  }),
  setApplicationMenu: () => {},
};

export const nativeImage = {
  createFromPath: () => ({
    isEmpty: () => true,
    resize: () => ({
      isEmpty: () => true,
    }),
  }),
  createEmpty: () => ({
    isEmpty: () => true,
  }),
};

export const nativeTheme = {
  themeSource: "system",
};

export const ipcMain = {
  handle: () => {},
  on: () => {},
  removeHandler: () => {},
};

export const protocol = {
  registerSchemesAsPrivileged: () => {},
  handle: () => {},
};

export const session = {
  defaultSession: {
    cookies: {
      flushStore: async () => {},
    },
    resolveProxy: async () => "DIRECT",
  },
  fromPath: () => ({}),
  fromPartition: () => ({}),
};

export const shell = {
  openPath: async () => "",
  openExternal: async () => {},
};

export const dialog = {
  showErrorBox: () => {},
  showMessageBox: async () => ({ response: 0 }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] as string[] }),
};

export const net = {
  fetch: (input: string | URL | Request, init?: RequestInit) => globalThis.fetch(input, init),
};

export const safeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: () => Buffer.alloc(0),
  decryptString: () => "",
};

export const systemPreferences = {
  canPromptTouchID: () => false,
  promptTouchID: async () => {},
};

export default {
  __GS_ELECTRON_TEST_MOCK__,
  app,
  BaseWindow,
  BrowserWindow,
  WebContentsView,
  Tray,
  Notification,
  Menu,
  nativeImage,
  nativeTheme,
  ipcMain,
  protocol,
  session,
  shell,
  dialog,
  net,
  safeStorage,
  systemPreferences,
};
