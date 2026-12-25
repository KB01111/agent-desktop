// Adapted from @lynx-js/create-lynxtron 0.0.35 (Apache-2.0).
import { app, LynxWindow, shell } from '@lynx-js/lynxtron';
import { LYNX_BUNDLE_PATH } from './vendorPaths';
import path from 'path';
import { createHostController } from '../../shared/host-controller';

const isDev = !app.isPackaged && process.env.NODE_ENV === 'development';
app.setName('Agent Desktop');
app.setAppUserModelId('com.kb01111.agentdesktop');
let mainWindow:LynxWindow|null=null;
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance',()=>{
    if(mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
  async function createWindow() {
    // Official package entry registers native <webview>; initialize before creating the window.
    let cefReady=false;
    try {
      const {default:cefWebview}=await import('@lynx-js/cef-webview/lynxtron');
      cefReady=cefWebview.initialize();
    } catch {
      // The shell can still offer an explicit approved browser fallback.
      cefReady=false;
    }
    const controller=createHostController({cefReady,preview:false,openExternal:url=>shell.openExternal(url)});
    const w=new LynxWindow({
      width:1220,height:800,minWidth:760,minHeight:520,
      title:'Agent Desktop',center:true,
      lynxPreference:{preload:path.join(__dirname,'preload.js')},
    });
    mainWindow=w;
    w.on('-lynx-invoke',async(event,method,params)=>{
      try { event.sendReply(await controller.handle(method,params)); }
      catch { event.sendReply({ok:false,error:'Host operation failed.'}); }
    });
    w.on('closed',()=>{mainWindow=null;});
    w.show();
    if(isDev) await w.loadURL('http://127.0.0.1:5969/main.lynx.bundle');
    else await w.loadFile(LYNX_BUNDLE_PATH);
  }
  app.whenReady().then(createWindow).catch(()=>app.quit());
  app.on('window-all-closed',()=>app.quit());
}
