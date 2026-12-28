import fs from 'node:fs';
// Adapted from @lynx-js/create-lynxtron 0.0.35 (Apache-2.0).
import { app, LynxWindow, clipboard, dialog } from '@lynx-js/lynxtron';
import { LYNX_BUNDLE_PATH } from './vendorPaths';
import path from 'path';
import { chat, stopAll } from './chat';
import { startCompanion } from './companion';

const isDev = !app.isPackaged && process.env.NODE_ENV === 'development';
app.setName('Agent Desktop');
app.setAppUserModelId('com.kb01111.agentdesktop');
let mainWindow: LynxWindow | null = null;
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
  async function createWindow() {
    const w = new LynxWindow({
      width: 1220,
      height: 800,
      minWidth: 760,
      minHeight: 520,
      title: 'Agent Desktop',
      center: true,
      backgroundColor: fs.existsSync(path.join(app.getPath('userData'), 'paper-theme'))
        ? '#f6f2e9'
        : '#212121',
      frame: false,
      thickFrame: true,
      resizable: true,
      lynxPreference: { preload: path.join(__dirname, 'preload.js') },
    });
    mainWindow = w;
    let companion = startCompanion(app.getPath('userData'), dialog, app.isPackaged);
    let opening: Promise<boolean> | undefined;
    async function openCompanion() {
      if (await companion?.show()) return true;
      if (mainWindow !== w) return false;
      companion?.stop();
      companion = startCompanion(app.getPath('userData'), dialog, app.isPackaged);
      return (await companion?.show()) ?? false;
    }
    w.on('-lynx-invoke', async (event, method, params) => {
      try {
        if (method === 'companion.open') {
          opening ??= openCompanion().finally(() => {
            opening = undefined;
          });
          event.sendReply({ ok: await opening });
          return;
        }
        if (method === 'window.close') {
          event.sendReply({ ok: true });
          w.close();
          return;
        }
        if (method === 'window.minimize') {
          w.minimize();
          event.sendReply({ ok: true });
          return;
        }
        if (method === 'window.toggleMaximize' || method === 'window.state') {
          if (method === 'window.toggleMaximize') {
            if (w.isMaximized()) w.unmaximize();
            else w.maximize();
          }
          event.sendReply({ ok: true, maximized: w.isMaximized() });
          return;
        }
        if (method === 'theme') w.setBackgroundColor(params.paper ? '#f6f2e9' : '#212121');
        event.sendReply(
          await chat(method, params, { directory: app.getPath('userData'), clipboard, dialog }),
        );
      } catch {
        event.sendReply({ ok: false, error: 'Host operation failed.' });
      }
    });
    w.on('closed', () => {
      companion?.stop();
      stopAll();
      mainWindow = null;
    });
    w.show();
    if (isDev) await w.loadURL('http://127.0.0.1:5969/main.lynx.bundle');
    else await w.loadFile(LYNX_BUNDLE_PATH);
  }
  app
    .whenReady()
    .then(createWindow)
    .catch(() => app.quit());
  app.on('window-all-closed', () => app.quit());
}
