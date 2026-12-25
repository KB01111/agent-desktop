import { useEffect, useRef, useState } from '@lynx-js/react';
import {
  createConfiguredProvider,
  observedOrigin,
  PROVIDERS,
  type Provider,
  type ProviderId,
} from '../shared/providers';
import { getWorkspace, configureProvider, removeProvider, openProvider } from './host';
import type { HostWorkspace } from '../shared/bridge';
import { initialPane, paneStatus, updatePane, displayOrigin, type PaneState } from './pane';
import { Action, ProviderRow, ProviderMark, Launchpad, ThemeContext } from './ShellParts';
import './App.css';

type ConfigId = 'buzz' | 'custom';
type ConfigSeed = { id: ConfigId; name: string; url: string; revision: number };
const configInputId = (field: 'name' | 'url', seed: ConfigSeed) => `config-${field}-${seed.id}-${seed.revision}`;
type Theme = 'dark' | 'light';
function eventDetail(event: unknown, key: string): unknown {
  if (!event || typeof event !== 'object') return undefined;
  const detail = (event as { detail?: unknown }).detail;
  if (detail && typeof detail === 'object') return (detail as Record<string, unknown>)[key];
  return undefined;
}

export function App() {
  const [workspace, setWorkspace] = useState<HostWorkspace | null>(null);
  const [hostBusy, setHostBusy] = useState(false);
  const [hostFailed, setHostFailed] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setTheme] = useState<Theme>('dark');
  const [settings, setSettings] = useState(false);
  const [configId, setConfigId] = useState<ConfigId>('buzz');
  const [configNotice, setConfigNotice] = useState('');
  const configDrafts=useRef(new Map<ConfigId,{name:string;url:string}>());
  const [configSeed,setConfigSeed]=useState<ConfigSeed>({id:'buzz',name:'',url:'',revision:0});
  const configSeedRef=useRef(configSeed);
  const [configReadyRevision,setConfigReadyRevision]=useState<number|null>(null);
  const configReadyRef=useRef<number|null>(null);
  const [pane, setPane] = useState<PaneState>(() => initialPane('chatgpt', 1));
  const nextVisit = useRef(1);
  const alive = useRef(true);
  const hostGeneration = useRef(0);
  const hostBusyRef = useRef(false);

  const providers = workspace?.providers ?? PROVIDERS;
  const provider = providers.find(p => p.id === pane.providerId) ?? providers[0] ?? PROVIDERS[0];
  const preview = workspace?.preview === true;
  const cefReady = workspace?.cefReady === true && !preview;
  const canOpen = workspace !== null && !preview;
  const customProviders = providers.filter(p => p.id === 'buzz' || p.id === 'custom');
  const configReady=configReadyRevision===configSeed.revision;

  function isCurrentSeed(seed: ConfigSeed) {
    return configSeedRef.current.id===seed.id && configSeedRef.current.revision===seed.revision;
  }
  function invalidateConfigSeed() {
    configSeedRef.current={...configSeedRef.current,revision:configSeedRef.current.revision+1};
    configReadyRef.current=null;
  }
  function prepareConfig(id: ConfigId,name: string,url: string) {
    const seed={id,name,url,revision:configSeedRef.current.revision+1};
    configSeedRef.current=seed;
    configReadyRef.current=null;
    setConfigReadyRevision(null);
    setConfigSeed(seed);
  }

  function replacePane(id: ProviderId) {
    nextVisit.current += 1;
    setPane(initialPane(id, nextVisit.current));
  }
  function selectProvider(id: ProviderId) {
    if (settings && hostBusyRef.current) return;
    if (!settings && pane.providerId === id) return;
    const navigate=()=>{
      if(settings) invalidateConfigSeed();
      setSettings(false);
      replacePane(id);
    };
    if(settings) void captureBeforeLeaving(navigate);
    else navigate();
  }

  async function loadHost() {
    if (hostBusyRef.current) return;
    const generation = ++hostGeneration.current;
    hostBusyRef.current = true;
    setHostBusy(true);
    setHostFailed(false);
    try {
      const result = await getWorkspace();
      if (!alive.current || generation !== hostGeneration.current) return;
      setWorkspace(result);
      if (!result.providers.some(p => p.id === pane.providerId)) replacePane(result.providers[0]?.id ?? 'chatgpt');
    } catch {
      if (alive.current && generation === hostGeneration.current) setHostFailed(true);
    } finally {
      if (alive.current && generation === hostGeneration.current) {
        hostBusyRef.current = false;
        setHostBusy(false);
      }
    }
  }

  useEffect(() => {
    alive.current = true;
    void loadHost();
    return () => {
      alive.current = false;
      hostGeneration.current += 1;
      hostBusyRef.current = false;
    };
    // Only the initial host query runs on mount. All other queries are explicit actions.
  }, []);

  useEffect(() => {
    if (!cefReady || settings || pane.phase !== 'loading') return;
    const visit = pane.visit;
    const timer = setTimeout(() => setPane(prev => updatePane(prev, {visit, type:'slow'})), 12_000);
    return () => clearTimeout(timer);
  }, [cefReady, settings, pane.visit, pane.phase]);

  useEffect(()=>{
    if(!settings||!isCurrentSeed(configSeed))return;
    const seed=configSeed;
    // Lynx setValue is asynchronous and does not emit bindinput. Never address
    // a later mount via a reused selector or enable editing before both seed
    // writes finish, otherwise an older invocation can overwrite visible input.
    let pending=2;
    let settled=false;
    const success=()=>{
      if(!isCurrentSeed(seed)||settled)return;
      if(--pending===0){
        settled=true;
        clearTimeout(timeout);
        configReadyRef.current=seed.revision;
        setConfigReadyRevision(seed.revision);
      }
    };
    const fail=()=>{
      if(!isCurrentSeed(seed)||settled)return;
      settled=true;
      clearTimeout(timeout);
      setConfigNotice('Could not prepare this form. Reset draft to retry.');
    };
    const timeout=setTimeout(fail,8000);
    lynx.createSelectorQuery().select(`#${configInputId('name',seed)}`).invoke({method:'setValue',params:{value:seed.name},success,fail}).exec();
    lynx.createSelectorQuery().select(`#${configInputId('url',seed)}`).invoke({method:'setValue',params:{value:seed.url},success,fail}).exec();
    return ()=>{settled=true;clearTimeout(timeout);};
  },[settings,configSeed]);

  function seedConfig(id: ConfigId) {
    const entry = providers.find(p => p.id === id);
    const draft=configDrafts.current.get(id);
    setConfigId(id);
    const name=draft?.name ?? entry?.name ?? (id==='buzz'?'Buzz workspace':'');
    const url=draft?.url ?? entry?.url ?? '';
    prepareConfig(id,name,url);
    setConfigNotice('');
  }
  /** Snapshot the actual mounted controls, not asynchronously delivered input events. */
  function readConfigForm(seed: ConfigSeed): Promise<{name:string;url:string}> {
    return new Promise((resolve,reject)=>{
      let settled=false;
      const values: Partial<{name:string;url:string}>={};
      const fail=()=>{
        if(settled)return;
        settled=true;
        clearTimeout(timeout);
        reject(new Error('Could not read configuration form'));
      };
      const timeout=setTimeout(fail,8000);
      const read=(field:'name'|'url')=>{
        lynx.createSelectorQuery().select(`#${configInputId(field,seed)}`).invoke({
          method:'getValue',
          success:(data:unknown)=>{
            if(settled)return;
            if(!alive.current||!isCurrentSeed(seed)||typeof data!=='object'||data===null||
               typeof (data as {value?:unknown}).value!=='string'){fail();return;}
            values[field]=(data as {value:string}).value;
            if(values.name!==undefined&&values.url!==undefined){
              settled=true;clearTimeout(timeout);resolve({name:values.name,url:values.url});
            }
          },fail,
        }).exec();
      };
      try{read('name');read('url');}catch{fail();}
    });
  }

  // Capture before changing the mounted slot or leaving settings, even if a
  // bindinput event is still in flight. Failed reads leave the current form open.
  async function captureBeforeLeaving(next:()=>void) {
    if(hostBusyRef.current||!isCurrentSeed(configSeed))return;
    const seed=configSeed;
    if(configReadyRef.current!==seed.revision){next();return;}
    const generation=++hostGeneration.current;
    hostBusyRef.current=true;
    setHostBusy(true);
    try{
      const values=await readConfigForm(seed);
      if(!alive.current||generation!==hostGeneration.current||!isCurrentSeed(seed))return;
      configDrafts.current.set(seed.id,values);
      next();
    }catch{
      if(alive.current&&generation===hostGeneration.current&&isCurrentSeed(seed))
        setConfigNotice('Could not read this form. Your edits are still here. Try again.');
    }finally{
      if(alive.current&&generation===hostGeneration.current){hostBusyRef.current=false;setHostBusy(false);}
    }
  }
  function selectConfig(id: ConfigId) {
    if(hostBusyRef.current||!isCurrentSeed(configSeed))return;
    // Re-selecting the same slot must never replace a mounted or preparing form;
    // Reset draft is the explicit retry/discard action.
    if(configSeed.id===id)return;
    void captureBeforeLeaving(()=>seedConfig(id));
  }
  function openSettings() {
    if (settings) return;
    setSettings(true);
    seedConfig('buzz');
  }
  function closeSettings() {
    void captureBeforeLeaving(()=>{
      invalidateConfigSeed();
      setSettings(false);
      setConfigNotice('');
      replacePane(provider.id);
    });
  }

  function changeConfigName(seed: ConfigSeed,value:string) {
    if(!isCurrentSeed(seed)||configReadyRef.current!==seed.revision||hostBusyRef.current)return;
    configDrafts.current.set(seed.id,{name:value,url:configDrafts.current.get(seed.id)?.url ?? seed.url});
  }
  function changeConfigUrl(seed: ConfigSeed,value:string) {
    if(!isCurrentSeed(seed)||configReadyRef.current!==seed.revision||hostBusyRef.current)return;
    configDrafts.current.set(seed.id,{name:configDrafts.current.get(seed.id)?.name ?? seed.name,url:value});
  }
  function resetConfig() {
    if(hostBusyRef.current||!isCurrentSeed(configSeed))return;
    configDrafts.current.delete(configSeed.id);
    seedConfig(configSeed.id);
  }

  async function saveConfig() {
    if (hostBusyRef.current || !workspace || !isCurrentSeed(configSeed) || configReadyRef.current!==configSeed.revision) return;
    const seed=configSeed;
    const generation = ++hostGeneration.current;
    hostBusyRef.current = true;
    setHostBusy(true);
    setConfigNotice('');
    try {
      const values=await readConfigForm(seed);
      if(!alive.current||generation!==hostGeneration.current||!isCurrentSeed(seed))return;
      configDrafts.current.set(seed.id,values);
      if(!createConfiguredProvider(seed.id,values.name,values.url)){
        setConfigNotice('Enter a name and a valid HTTPS launch URL without credentials, query parameters, or fragments.');
        return;
      }
      const result = await configureProvider({ id: seed.id, name: values.name, url: values.url });
      if (!alive.current || generation !== hostGeneration.current || !isCurrentSeed(seed)) return;
      setWorkspace(result);
      if (result.error || !result.providers.some(p => p.id === seed.id)) {
        setConfigNotice('The host did not accept this configuration. Check the destination and try again.');
        return;
      }
      configDrafts.current.delete(seed.id);
      invalidateConfigSeed();
      setSettings(false);
      replacePane(seed.id);
    } catch {
      if (alive.current && generation === hostGeneration.current && isCurrentSeed(seed)) setConfigNotice('Could not read or save this configuration. Your edits are still here. Try again.');
    } finally {
      if (alive.current && generation === hostGeneration.current) {
        hostBusyRef.current = false;
        setHostBusy(false);
      }
    }
  }

  async function deleteConfig(id: ConfigId) {
    if (hostBusyRef.current || !workspace) return;
    const generation = ++hostGeneration.current;
    hostBusyRef.current = true;
    setHostBusy(true);
    setConfigNotice('');
    try {
      const result = await removeProvider(id);
      if (!alive.current || generation !== hostGeneration.current) return;
      setWorkspace(result);
      if (result.error || result.providers.some(p => p.id === id)) {
        setConfigNotice('The host did not remove this provider.');
        return;
      }
      if (pane.providerId === id) replacePane(result.providers[0]?.id ?? 'chatgpt');
      configDrafts.current.delete(id);
      if (configId === id) {
        const name=id==='buzz'?'Buzz workspace':'';
        prepareConfig(id,name,'');
      }
      setConfigNotice('Provider shortcut removed from this session.');
    } catch {
      if (alive.current && generation === hostGeneration.current) setConfigNotice('Could not remove this provider. Try again.');
    } finally {
      if (alive.current && generation === hostGeneration.current) {
        hostBusyRef.current = false;
        setHostBusy(false);
      }
    }
  }

  async function openExternal() {
    if (!canOpen || pane.external === 'opening') return;
    const visit = pane.visit;
    setPane(prev => updatePane(prev, {visit, type:'external', state:'opening'}));
    try {
      // Only the selected, host-approved provider ID crosses the bridge; an
      // observed WebView URL may contain sensitive OAuth parameters.
      const result = await openProvider(provider.id);
      if (alive.current) setPane(prev => updatePane(prev, {visit,type:'external',state:result.ok?'opened':'failed'}));
    } catch {
      if (alive.current) setPane(prev => updatePane(prev, {visit,type:'external',state:'failed'}));
    }
  }

  function reload() {
    if (!cefReady || settings) return;
    // Native reload is supported, but never refresh a different or unverified
    // observed origin from the shell. Restart only at the approved launch root.
    if(pane.phase==='loaded' && pane.origin===provider.origin) {
      const visit=pane.visit;
      setPane(prev=>updatePane(prev,{visit,type:'reloading'}));
      lynx.createSelectorQuery().select(`#provider-view-${visit}`).invoke({
        method:'reload',
        fail:()=>setPane(prev=>updatePane(prev,{visit,type:'error'})),
      }).exec();
    }else replacePane(provider.id);
  }

  const displayedOrigin = displayOrigin(pane,provider.origin);
  const status = paneStatus(pane, provider.origin);
  const statusTitle = preview ? 'Browser preview' : !cefReady ? hostBusy ? 'Starting host' : 'Host not ready' : status.title;
  const statusDetail = preview
    ? 'No native WebView or provider connection in this preview.'
    : !cefReady
      ? 'Embedded pages will only appear after the desktop host reports CEF ready.'
      : status.detail;
  const statusTone = preview ? 'neutral' : !cefReady ? 'warning' : status.tone;

  return (
    <ThemeContext.Provider value={theme}>
      <view className={`shell ${theme} ${collapsed?'rail':''}`}
        bindkeydown={event=>{
          if(event.key==='Escape'&&settings) closeSettings();
          if(event.ctrlKey&&!event.repeat){const index=Number(event.key)-1;if(index>=0&&index<providers.length&&index<5)selectProvider(providers[index].id);}
        }}>
        <view className={`sidebar ${collapsed?'sidebar-collapsed':''}`}>
          <view className="sidebar-top">
            {!collapsed&&<view className="brand-group"><view className="brand-icon"><view className="brand-square"/><view className="brand-square brand-square-lower"/></view><view className="brand-copy"><text className="brand-title">Agent Desktop</text><text className="brand-subtitle">Personal workspace</text></view></view>}
            <Action label={collapsed?'Expand sidebar':'Collapse sidebar'} glyph="☰" compact onPress={()=>setCollapsed(!collapsed)}/>
          </view>
          {!collapsed&&<text className="section-label">Providers</text>}
          <view className="provider-list">
            {providers.filter(p=>p.id!=='buzz'&&p.id!=='custom').map(p=><ProviderRow key={p.id} provider={p} selected={!settings&&provider.id===p.id} collapsed={collapsed} disabled={settings&&hostBusy} onPress={()=>selectProvider(p.id)}/>)}
          </view>
          {!collapsed&&<text className="section-label optional-label">Workspaces</text>}
          <view className="provider-list">
            {customProviders.map(p=><ProviderRow key={p.id} provider={p} selected={!settings&&provider.id===p.id} collapsed={collapsed} disabled={settings&&hostBusy} onPress={()=>selectProvider(p.id)}/>)}
            <view className={`manage-row ${settings?'selected-row':''} ${collapsed?'collapsed-row':''}`} bindtap={openSettings} accessibility-element={true} accessibility-trait="button" accessibility-label="Manage agents; returning to provider reloads the page" focusable={true} bindkeydown={event=>{if(!event.repeat&&(event.key==='Enter'||event.key===' '))openSettings();}}>
              <view className="manage-icon"><text className="manage-plus">+</text></view>
              {!collapsed&&<view className="provider-copy"><text className="provider-name">Manage agents</text><text className="provider-note">{cefReady?'Page reloads on return':'Add a destination'}</text></view>}
              {settings&&<view className="selection-mark"/>}
            </view>
          </view>
          <view className="sidebar-spacer"/>
          <view className="sidebar-footer">
            {!collapsed&&<view className="workspace-meta"><view className="status-dot neutral-dot"/><view className="workspace-meta-copy"><text className="local-label">{preview?'Local workspace':'Desktop shell'}</text><text className="local-caption">{preview?'No account access':'Provider-managed sessions'}</text></view></view>}
            <Action label={theme==='dark'?'Switch to light theme':'Switch to dark theme'} glyph={theme==='dark'?'☼':'☾'} compact={collapsed} onPress={()=>setTheme(theme==='dark'?'light':'dark')}/>
          </view>
        </view>

        <view className="main-pane">
          <view className="toolbar">
            <view className="toolbar-top">
              <view className="toolbar-identity">
                <text className="toolbar-title">{settings?'Manage agents':provider.name}</text>
                {settings&&<text className="toolbar-subtitle">Approved web destinations</text>}
              </view>
              <view className="toolbar-actions">
                {settings
                  ?<Action label="Back to provider" glyph="‹" disabled={hostBusy} onPress={closeSettings}/>
                  :<>{!preview&&<Action label={pane.phase==='loaded'&&pane.origin===provider.origin?'Reload page':'Restart provider'} glyph="↻" disabled={!cefReady} onPress={reload}/>}
                    {!preview&&<Action label={pane.external==='opening'?'Opening browser…':'Open provider home'} glyph="↗" disabled={!canOpen||pane.external==='opening'} onPress={()=>void openExternal()}/>}
                    {preview&&<view className="preview-tag"><view className="status-dot neutral-dot"/><text className="status-title">Browser preview</text></view>}</>}
              </view>
            </view>
            {!settings&&<view className="origin-row">
              <text className="origin-label">{(provider.id==='buzz'||provider.id==='custom')?'User-configured · ':''}{displayedOrigin.label}</text>
              <text className="origin-value" accessibility-label={`${(provider.id==='buzz'||provider.id==='custom')?'User-configured · ':''}${displayedOrigin.label}: ${displayedOrigin.value}`}>{displayedOrigin.value}</text>
            </view>}
          </view>

          {settings?(
            <scroll-view className="settings-scroll" scroll-orientation="vertical">
              <view className="settings-content">
                <text className="settings-heading">Your providers</text>
                <text className="settings-description">Manage approved destinations for this session. Your sign-in and conversations stay with each provider.</text>
                <view className="settings-section">
                  <text className="list-heading">Optional destinations</text>
                  <view className="settings-tabs">
                    <Action label="Buzz workspace" selected={configId==='buzz'} disabled={hostBusy} onPress={()=>selectConfig('buzz')}/>
                    <Action label="Custom agent" selected={configId==='custom'} disabled={hostBusy} onPress={()=>selectConfig('custom')}/>
                  </view>
                  <view className="form-panel">
                    <text className="field-label">Display name</text>
                    <input id={configInputId('name',configSeed)} key={configInputId('name',configSeed)} className="config-input" default-value={configSeed.name} maxlength={64} disabled={hostBusy||!configReady} placeholder="Agent or workspace name" accessibility-label="Display name" bindinput={event=>{const value=eventDetail(event,'value');if(typeof value==='string')changeConfigName(configSeed,value);}}/>
                    <text className="field-label">HTTPS launch URL</text>
                    <input id={configInputId('url',configSeed)} key={configInputId('url',configSeed)} className="config-input" default-value={configSeed.url} maxlength={2048} disabled={hostBusy||!configReady} placeholder="https://workspace.example.com/" accessibility-label="HTTPS launch URL" bindinput={event=>{const value=eventDetail(event,'value');if(typeof value==='string')changeConfigUrl(configSeed,value);}}/>
                    <text className="field-hint">Use the ordinary app URL. Do not enter credentials, access tokens or authentication links.</text>
                    {configNotice&&<text className="form-notice">{configNotice}</text>}
                    {!configReady&&!configNotice&&<text className="field-hint">Preparing form…</text>}
                    <view className="form-actions"><Action label={hostBusy?'Saving…':'Save & open'} primary disabled={hostBusy||!workspace||!configReady} onPress={()=>void saveConfig()}/><Action label="Reset draft" disabled={hostBusy} onPress={resetConfig}/></view>
                  </view>
                </view>
                <view className="settings-section">
                  <text className="list-heading">Saved shortcuts</text>
                  {customProviders.length===0&&<text className="settings-description">No optional shortcuts. Your three built-in destinations remain available.</text>}
                  {customProviders.map(p=><view className="configured-item" key={p.id}>
                    <ProviderMark id={p.id}/><view className="provider-copy"><text className="provider-name">{p.name}</text><text className="configured-url">{p.url}</text></view>
                    <Action label="Edit" disabled={hostBusy} onPress={()=>selectConfig(p.id as ConfigId)}/>
                    <Action label="Remove shortcut" disabled={hostBusy} onPress={()=>void deleteConfig(p.id as ConfigId)}/>
                  </view>)}
                </view>
                <text className="settings-footnote">Settings are session-only. Removing a shortcut does not sign you out or clear provider cookies. Returning to a provider may reload its page; draft changes are kept here until saved or reset.</text>
              </view>
            </scroll-view>
          ):(
            <>
              {!preview&&<view className={`status-strip status-${statusTone}`}>
                <view className={`status-dot ${statusTone==='error'?'error-dot':statusTone==='warning'?'warning-dot':'neutral-dot'}`}/>
                <view className="status-copy"><text className="status-title">{statusTitle}</text><text className="status-detail">{statusDetail}</text></view>
                {!cefReady&&<Action label={hostBusy?'Checking…':'Retry host'} disabled={hostBusy} onPress={()=>void loadHost()}/>}
              </view>}
              {!preview&&pane.popupRequested&&<view className="notice-strip"><text className="notice-text">A popup request was observed. Open the approved provider home for another browser window; popup URLs are never forwarded automatically.</text><Action label="Dismiss" glyph="×" compact onPress={()=>setPane(prev=>updatePane(prev,{visit:pane.visit,type:'dismiss-popup'}))}/></view>}
              {pane.external==='opened'&&<view className="notice-strip"><text className="notice-text">Browser launch requested. Continue in your own browser; sign-in is not confirmed here.</text><Action label="Dismiss" glyph="×" compact onPress={()=>setPane(prev=>updatePane(prev,{visit:pane.visit,type:'dismiss-external'}))}/></view>}
              {pane.external==='failed'&&<view className="notice-strip"><text className="notice-text">The browser launch failed. Try opening the approved provider home again.</text><Action label="Dismiss" glyph="×" compact onPress={()=>setPane(prev=>updatePane(prev,{visit:pane.visit,type:'dismiss-external'}))}/></view>}
              <view className="viewport">
                {cefReady ? <webview
                key={`${provider.id}-${pane.visit}`}
                id={`provider-view-${pane.visit}`}
                className="native-webview"
                src={provider.url}
                use-osr={true}
                enable-debug={false}
                bindload={() => {const visit=pane.visit;setPane(prev=>updatePane(prev,{visit,type:'loaded'}));}}
                binderror={() => {const visit=pane.visit;setPane(prev=>updatePane(prev,{visit,type:'error'}));}}
                bindlocationchange={(event) => {const visit=pane.visit;const origin=observedOrigin(eventDetail(event,'url'));setPane(prev=>updatePane(prev,{visit,type:'location',origin}));}}
                bindopenwindow={() => {const visit=pane.visit;setPane(prev=>updatePane(prev,{visit,type:'popup'}));}}
              /> : <Launchpad provider={provider} preview={preview} hostError={hostFailed} canOpen={canOpen&&pane.external!=='opening'} onManage={openSettings} onOpen={()=>void openExternal()}/>}
              </view>
            </>
          )}
        </view>
      </view>
    </ThemeContext.Provider>
  );
}
