// Luna for Windows. The main window shows the same page as the Telegram Mini
// App, so updates of the player reach the PC without a new installer. This
// process adds signing in, the tray icon and the mini-player on the taskbar.
import { app, BrowserWindow, ipcMain, Menu, nativeImage, nativeTheme, Notification, safeStorage, session as electronSession, shell, Tray } from 'electron';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCode, startLinkServer } from './link-server.js';
import { createMiniPlayer } from './mini-player.js';
import { createSession } from './session.js';
import { createSettings } from './settings.js';
import { startUpdates } from './updater.js';
import { isLanguage, textsIn } from '../ui/texts.js';

const BOT = 'lunaa_musicbot';
// Tests point the app at the dev server; only this computer is accepted.
const APP_ORIGIN = /^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.LUNA_ORIGIN ?? '') ? process.env.LUNA_ORIGIN : 'https://app9110127305.tgcloud.ai';
const LINK_TIMEOUT = 10 * 60_000;
const COMMANDS = new Set(['toggle', 'next', 'previous', 'seek', 'volume', 'volumeBy', 'mute', 'favorite']);

const here = dirname(fileURLToPath(import.meta.url));
const uiDir = join(here, '..', 'ui');
const icon = join(here, '..', 'assets', 'icon.png');

let mainWindow = null;
let connectWindow = null;
let mini = null;
let tray = null;
let quitting = false;
let link = null;
let linkTimer = null;
let session;
let settings;
let playing = false;
let updates = null;

/** A text of ui/texts.js in the language of the page. */
const say = (key, vars) => textsIn(settings.get('language'))(key, vars);
/** A window of ui/ in it. */
const loadUi = (win, file) => win.loadFile(join(uiDir, file), { query: { language: settings.get('language') } });

// ---------- windows ----------
function openExternal(url) {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: settings.get('width'), height: settings.get('height'), minWidth: 720, minHeight: 520,
    show: false, title: 'Luna', icon, backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0b10' : '#f4f3f8', autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, 'preload-app.cjs'), sandbox: true, contextIsolation: true,
      backgroundThrottling: false, // Music goes on while the window is hidden.
      autoplayPolicy: 'no-user-gesture-required', // Play may be pressed in the mini-player.
    },
  });
  const { webContents } = mainWindow;
  webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  webContents.on('will-navigate', event => {
    if (new URL(event.url).origin === APP_ORIGIN) return;
    event.preventDefault();
    openExternal(event.url);
  });
  webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3: replaced by another load.
    if (mainWindow) void loadUi(mainWindow, 'offline.html');
    setTimeout(() => { if (mainWindow) void mainWindow.loadURL(APP_ORIGIN).catch(() => {}); }, 8_000);
  });
  webContents.on('render-process-gone', () => { mini?.setState(null); void mainWindow?.loadURL(APP_ORIGIN).catch(() => {}); });
  mainWindow.on('close', event => {
    const { width, height } = mainWindow.getNormalBounds();
    settings.set({ width, height });
    if (quitting) return;
    event.preventDefault();
    mainWindow.hide();
    if (settings.get('trayHintShown')) return;
    settings.set({ trayHintShown: true });
    new Notification({ title: say('hiddenTitle'), body: say('hiddenCopy'), icon }).show();
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  reportShown(mainWindow);
  void mainWindow.loadURL(APP_ORIGIN).catch(() => {});
}

/** Tells the page whether its window can be seen, so that it stops drawing while only the music goes on. */
function reportShown(win) {
  let last = null;
  const report = () => {
    const shown = win.isVisible() && !win.isMinimized() && (win.isFocused() || !mini?.isUnderGame(win));
    if (shown !== last) win.webContents.send('window:shown', shown);
    last = shown;
  };
  for (const event of ['show', 'hide', 'minimize', 'restore', 'focus']) win.on(event, report);
  const timer = setInterval(report, 1_000); // No event tells that a game covers the window.
  win.on('closed', () => clearInterval(timer));
  win.webContents.on('dom-ready', () => { last = null; report(); });
}

function showMain() {
  if (!session.get()) return showConnect();
  if (!mainWindow) createMainWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function showConnect() {
  if (connectWindow) return connectWindow.focus();
  connectWindow = new BrowserWindow({
    width: 440, height: 620, resizable: false, maximizable: false, title: 'Luna', icon, backgroundColor: '#0b0b10', autoHideMenuBar: true,
    webPreferences: { preload: join(here, 'preload-connect.cjs'), sandbox: true, contextIsolation: true },
  });
  connectWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  connectWindow.webContents.on('will-navigate', event => event.preventDefault());
  connectWindow.on('closed', () => {
    connectWindow = null;
    stopLink();
  });
  void loadUi(connectWindow, 'connect.html');
}

// ---------- signing in ----------
function stopLink() {
  clearTimeout(linkTimer);
  link?.close();
  link = null;
}

async function startLink() {
  stopLink();
  link = await startLinkServer(initData => { void signIn(initData); }, say);
  linkTimer = setTimeout(stopLink, LINK_TIMEOUT);
  const start = `pc_${link.port}_${link.key}`;
  const hasTelegram = Boolean(app.getApplicationNameForProtocol('tg://'));
  await shell.openExternal(hasTelegram ? `tg://resolve?domain=${BOT}&start=${start}` : `https://t.me/${BOT}?start=${start}`);
}

async function signIn(initData) {
  await session.save(initData);
  stopLink();
  // A running player keeps its queue and only picks up the new session.
  if (mainWindow) mainWindow.webContents.send('session:changed');
  showMain();
  connectWindow?.close();
}

async function signOut() {
  await session.clear();
  mini?.setState(null);
  mainWindow?.destroy();
  await electronSession.defaultSession.clearStorageData();
  showConnect();
}

// ---------- tray ----------
function menu() {
  const place = (label, value) => ({ label, type: 'radio', checked: settings.get('mini') === value, click: () => { settings.set({ mini: value }); mini?.update(); } });
  const { openAtLogin } = app.getLoginItemSettings();
  const newVersion = updates?.version();
  return Menu.buildFromTemplate([
    ...(newVersion ? [{ label: say('update', { version: newVersion }), click: updates.install }, { type: 'separator' }] : []),
    { label: say('open'), click: showMain },
    { type: 'separator' },
    { label: say(playing ? 'pause' : 'play'), enabled: Boolean(mainWindow), click: () => command('toggle') },
    { label: say('next'), enabled: Boolean(mainWindow), click: () => command('next') },
    { label: say('previous'), enabled: Boolean(mainWindow), click: () => command('previous') },
    { type: 'separator' },
    { label: say('miniPlayer'), submenu: [place(say('miniRight'), 'right'), place(say('miniLeft'), 'left'), place(say('miniOff'), 'off')] },
    { label: say('openAtLogin'), type: 'checkbox', checked: openAtLogin, click: item => app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'] }) },
    { label: say('signOut'), enabled: Boolean(session.get()), click: () => { void signOut(); } },
    { type: 'separator' },
    { label: say('version', { version: app.getVersion() }), enabled: false },
    { label: say('quit'), click: () => app.quit() },
  ]);
}

function command(name, value) {
  if (COMMANDS.has(name)) mainWindow?.webContents.send('player:command', name, value);
}

// ---------- messages from the windows ----------
const fromPage = event => event.sender === mainWindow?.webContents && event.senderFrame?.origin === APP_ORIGIN;
const fromConnect = event => event.sender === connectWindow?.webContents;
const fromMini = event => Boolean(mini?.owns(event.sender));

function registerMessages() {
  ipcMain.handle('session:get', event => (fromPage(event) ? session.get() ?? '' : ''));
  ipcMain.on('session:expired', event => { if (fromPage(event)) showConnect(); });
  ipcMain.on('page:language', (event, language) => {
    if (!fromPage(event) || !isLanguage(language) || language === settings.get('language')) return;
    settings.set({ language });
    mini?.sendLanguage();
  });
  ipcMain.on('player:state', (event, state) => {
    if (!fromPage(event)) return;
    playing = Boolean(state?.playing);
    mini?.setState(state);
    tray?.setToolTip(state?.track ? `${state.track.title} — ${state.track.channel}`.slice(0, 120) : 'Luna');
  });
  ipcMain.handle('connect:start', event => (fromConnect(event) ? startLink() : undefined));
  ipcMain.handle('connect:paste', async (event, code) => {
    if (!fromConnect(event) || !link) return false;
    const initData = readCode(code, link.key);
    if (initData) await signIn(initData);
    return Boolean(initData);
  });
  ipcMain.on('mini:command', (event, name, value) => {
    if (!fromMini(event)) return;
    if (mainWindow) command(name, value);
    else showMain();
  });
  ipcMain.on('mini:menu', event => { if (fromMini(event)) menu().popup(); });
  ipcMain.on('mini:open', event => { if (fromMini(event)) showMain(); });
  ipcMain.on('mini:ready', event => { if (fromMini(event)) mini.sendStateTo(event.sender); });
}

// ---------- start ----------
async function start() {
  app.setAppUserModelId('ai.tgcloud.luna');
  Menu.setApplicationMenu(null);
  const data = app.getPath('userData');
  settings = createSettings(join(data, 'luna.json'));
  session = createSession({ file: join(data, 'session.bin'), safeStorage });
  electronSession.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  registerMessages();
  await session.load();

  let taskbar = null;
  if (process.platform === 'win32') {
    try {
      taskbar = (await import('./taskbar.js')).createTaskbar();
    } catch (error) {
      console.error('The taskbar is not available', error);
    }
  }
  mini = createMiniPlayer({ taskbar, settings, uiDir, preload: join(here, 'preload-mini.cjs') });

  tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 32, height: 32 }));
  tray.setToolTip('Luna');
  tray.on('click', showMain);
  tray.on('right-click', () => tray.popUpContextMenu(menu()));

  // Started with Windows, or again after an update in the background: stay in the tray.
  const hidden = process.argv.includes('--hidden') || settings.get('openHidden');
  settings.set({ openHidden: false });
  if (!hidden) showMain();
  else if (session.get()) createMainWindow();

  if (app.isPackaged) {
    updates = startUpdates({
      isIdle: () => !playing && !connectWindow && !mainWindow?.isVisible(),
      beforeInstall: () => settings.set({ openHidden: !mainWindow?.isVisible() && !connectWindow }),
      onReady: version => {
        const note = new Notification({ title: say('updateTitle', { version }), body: say('updateCopy'), icon });
        note.on('click', () => updates.install());
        note.show();
      },
    });
  }
}

// Chromium pauses windows it believes to be covered and is slow to notice that
// the mini-player is back from under a game.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', showMain);
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => { mini?.destroy(); stopLink(); });
  app.on('window-all-closed', () => { /* Luna lives in the tray. */ });
  void app.whenReady().then(start);
} else {
  app.quit();
}
