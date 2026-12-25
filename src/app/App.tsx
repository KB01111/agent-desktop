import { createContext, useContext, useEffect, useRef, useState } from '@lynx-js/react';
import {
  createConfiguredProvider,
  observedOrigin,
  PROVIDERS,
  type Provider,
  type ProviderId,
} from '../shared/providers';
import { getWorkspace, configureProvider, removeProvider, openProvider } from './host';
import type { HostWorkspace } from '../shared/bridge';
import { initialPane, paneStatus, updatePane, type PaneState } from './pane';
import './App.css';

type ConfigId = 'buzz' | 'custom';
type Theme = 'dark' | 'light';
const ThemeContext=createContext<Theme>('dark');
const glyphPaths:Record<string,string>={
  '☰':'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14"/>',
  '↗':'<path d="M13 5h6v6M19 5l-9 9"/><path d="M19 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h4"/>',
  '↻':'<path d="M19 9a7 7 0 1 0 0 6M19 4v5h-5"/>',
  '‹':'<path d="m15 6-6 6 6 6"/>',
  '☼':'<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3m-17-7 2 2m10 10 2 2m0-14-2 2M7 17l-2 2"/>',
  '☾':'<path d="M19 16A8.5 8.5 0 0 1 8 5a9 9 0 1 0 11 11Z"/>',
};
function ActionGlyph({glyph,primary}:{glyph:string;primary:boolean}) {
  const theme=useContext(ThemeContext);
  const stroke=primary?(theme==='light'?'#ffffff':'#101c30'):(theme==='light'?'#202124':'#f2f2f2');
  const path=glyphPaths[glyph];
  if(!path)return <text className="action-glyph" accessibility-element={false}>{glyph}</text>;
  return <svg className="action-svg" accessibility-element={false} content={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`}/>;
}

const providerGlyphs: Record<ProviderId, string> = {
  chatgpt: 'D',
  muse: 'M',
  grok: 'G',
  buzz: 'B',
  custom: '+',
};

function eventDetail(event: unknown, key: string): unknown {
  if (!event || typeof event !== 'object') return undefined;
  const detail = (event as { detail?: unknown }).detail;
  if (detail && typeof detail === 'object') return (detail as Record<string, unknown>)[key];
  return undefined;
}

function Action({
  label,
  glyph,
  onPress,
  compact = false,
  primary = false,
  disabled = false,
  selected = false,
}: {
  label: string;
  glyph?: string;
  onPress: () => void;
  compact?: boolean;
  primary?: boolean;
  disabled?: boolean;
  selected?: boolean;
}) {
  const accessibilityLabel = `${label}${selected ? ', selected' : ''}${disabled ? ', unavailable' : ''}`;
  return (
    <view
      className={`action ${compact ? 'compact-action' : ''} ${primary ? 'primary-action' : ''} ${disabled ? 'disabled-action' : ''} ${selected ? 'selected-action' : ''}`}
      accessibility-element={true}
      accessibility-trait="button"
      accessibility-label={accessibilityLabel}
      bindtap={disabled ? undefined : onPress}
      focusable={!disabled}
      bindkeydown={(event) => {
        if (!disabled && !event.repeat && (event.key === 'Enter' || event.key === ' ')) onPress();
      }}
    >
      {glyph && <ActionGlyph glyph={glyph} primary={primary}/>}
      {!compact && <text className="action-label" accessibility-element={false}>{label}</text>}
    </view>
  );
}

function ProviderRow({
  provider,
  selected,
  collapsed,
  onPress,
  disabled=false,
}: {
  provider: Provider;
  selected: boolean;
  collapsed: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <view
      className={`provider-row ${selected ? 'selected-row' : ''} ${collapsed ? 'collapsed-row' : ''} ${disabled ? 'disabled-action' : ''}`}
      accessibility-element={true}
      accessibility-trait="button"
      accessibility-label={`Open ${provider.name}${selected ? ', selected' : ''}${disabled?', unavailable':''}`}
      bindtap={disabled?undefined:onPress}
      focusable={!disabled}
      bindkeydown={(event) => {
        if (!disabled && !event.repeat && (event.key === 'Enter' || event.key === ' ')) onPress();
      }}
    >
      <view className={`provider-icon ${selected ? 'selected-icon' : ''}`}>
        <text className="provider-glyph" accessibility-element={false}>{providerGlyphs[provider.id]}</text>
      </view>
      {!collapsed && <view className="provider-copy">
        <text className="provider-name" accessibility-element={false}>{provider.name}</text>
        <text className="provider-note" accessibility-element={false}>{provider.origin.replace('https://', '')}</text>
      </view>}
      {!collapsed && selected && <view className="selection-mark" />}
    </view>
  );
}

function Placeholder({ provider, preview, hostError }: {
  provider: Provider;
  preview: boolean;
  hostError: boolean;
}) {
  return (
    <view className="placeholder">
      <view className="placeholder-icon"><text className="placeholder-glyph">{providerGlyphs[provider.id]}</text></view>
      <text className="placeholder-title">{provider.name}</text>
      <text className="placeholder-subtitle">{preview ? 'Native WebView unavailable in browser preview' : hostError ? 'Desktop host unavailable' : 'Embedded browser not available'}</text>
      <text className="placeholder-detail">
        {preview
          ? 'This is the actual Agent Desktop shell running through Lynx for Web. No provider page is connected and no account data is displayed.'
          : 'The native Chromium view is not ready. Retry the host or use the approved provider destination in your browser when available.'}
      </text>
      <view className="destination-chip"><text className="destination-label">Launch destination</text><text className="destination-text">{provider.origin}</text></view>
      <text className="placeholder-footnote">Provider sign-in and conversations belong to the provider, not this shell.</text>
    </view>
  );
}

export function App() {
  const [workspace, setWorkspace] = useState<HostWorkspace | null>(null);
  const [hostBusy, setHostBusy] = useState(false);
  const [hostFailed, setHostFailed] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setTheme] = useState<Theme>('dark');
  const [settings, setSettings] = useState(false);
  const [configId, setConfigId] = useState<ConfigId>('buzz');
  const [configName, setConfigName] = useState('');
  const [configUrl, setConfigUrl] = useState('');
  const [configNotice, setConfigNotice] = useState('');
  const [configSeed,setConfigSeed]=useState({name:"",url:"",revision:0});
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

  function replacePane(id: ProviderId) {
    nextVisit.current += 1;
    setPane(initialPane(id, nextVisit.current));
  }
  function selectProvider(id: ProviderId) {
    if (settings && hostBusyRef.current) return;
    if (!settings && pane.providerId === id) return;
    setSettings(false);
    replacePane(id);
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
    if(!settings)return;
    const seed=configSeed;
    // The Lynx input isn't a controlled HTML input. Use the native method
    // when selecting/editing a configured entry, never on every keystroke.
    lynx.createSelectorQuery().select('#config-name').invoke({method:'setValue',params:{value:seed.name}}).exec();
    lynx.createSelectorQuery().select('#config-url').invoke({method:'setValue',params:{value:seed.url}}).exec();
  },[settings,configSeed]);

  function selectConfig(id: ConfigId) {
    const entry = providers.find(p => p.id === id);
    setConfigId(id);
    const name=entry?.name ?? (id==='buzz'?'Buzz workspace':'');
    const url=entry?.url ?? '';
    setConfigName(name);
    setConfigUrl(url);
    setConfigSeed(seed=>({name,url,revision:seed.revision+1}));
    setConfigNotice('');
  }
  function openSettings() {
    if (settings) return;
    setSettings(true);
    selectConfig('buzz');
  }
  function closeSettings() {
    if(hostBusyRef.current)return;
    setSettings(false);
    setConfigNotice('');
    replacePane(provider.id);
  }

  async function saveConfig() {
    if (hostBusyRef.current || !workspace) return;
    if (!createConfiguredProvider(configId, configName, configUrl)) {
      setConfigNotice('Enter a name and a valid HTTPS launch URL without credentials, query parameters, or fragments.');
      return;
    }
    const generation = ++hostGeneration.current;
    hostBusyRef.current = true;
    setHostBusy(true);
    setConfigNotice('');
    try {
      const result = await configureProvider({ id: configId, name: configName, url: configUrl });
      if (!alive.current || generation !== hostGeneration.current) return;
      setWorkspace(result);
      if (result.error || !result.providers.some(p => p.id === configId)) {
        setConfigNotice('The host did not accept this configuration. Check the destination and try again.');
        return;
      }
      setConfigName('');
      setConfigUrl('');
      setSettings(false);
      replacePane(configId);
    } catch {
      if (alive.current && generation === hostGeneration.current) setConfigNotice('Could not save this configuration. Your draft is still here.');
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
      if (configId === id) {
        const name=id==='buzz'?'Buzz workspace':'';
        setConfigName(name);
        setConfigUrl('');
        setConfigSeed(seed=>({name,url:"",revision:seed.revision+1}));
      }
      setConfigNotice('Provider removed from this session.');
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

  const status = paneStatus(pane, provider.origin);
  const statusTitle = preview ? 'Browser preview' : !cefReady ? hostBusy ? 'Starting host' : 'Host not ready' : status.title;
  const statusDetail = preview
    ? 'No native WebView or provider connection in this preview.'
    : !cefReady
      ? 'Embedded pages will only appear after the desktop host reports CEF ready.'
      : status.detail;
  const statusTone = preview ? 'neutral' : !cefReady ? 'warning' : status.tone;

  return (
    <ThemeContext.Provider value={theme}><view
      className={`shell ${theme === 'light' ? 'light' : 'dark'} ${collapsed ? 'rail' : ''}`}
      bindkeydown={(event) => {
        if (event.key === 'Escape' && settings) closeSettings();
        if (event.ctrlKey && !event.repeat) {
          const index = Number(event.key) - 1;
          if (index >= 0 && index < providers.length && index < 5) selectProvider(providers[index].id);
        }
      }}
    >
      <view className={`sidebar ${collapsed ? 'sidebar-collapsed' : ''}`}>
        <view className="sidebar-top">
          {!collapsed && <view className="brand-group"><view className="brand-icon"><view className="brand-square" /><view className="brand-square brand-square-lower" /></view><text className="brand-title">Agent Desktop</text></view>}
          <Action label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} glyph="☰" compact onPress={() => setCollapsed(!collapsed)} />
        </view>
        {!collapsed && <text className="section-label">YOUR AGENTS</text>}
        <view className="provider-list">
          {providers.filter(p => p.id !== 'buzz' && p.id !== 'custom').map(p => (
            <ProviderRow key={p.id} provider={p} selected={!settings && provider.id === p.id} collapsed={collapsed} disabled={settings&&hostBusy} onPress={() => selectProvider(p.id)} />
          ))}
        </view>
        {!collapsed && <text className="section-label optional-label">WORKSPACES</text>}
        <view className="provider-list">
          {customProviders.map(p => <ProviderRow key={p.id} provider={p} selected={!settings && provider.id === p.id} collapsed={collapsed} disabled={settings&&hostBusy} onPress={() => selectProvider(p.id)} />)}
          <view className={`manage-row ${settings?'selected-row':''} ${collapsed?'collapsed-row':''}`} bindtap={openSettings} accessibility-element={true} accessibility-trait="button" accessibility-label="Manage agents" focusable={true} bindkeydown={(event)=>{if(!event.repeat && (event.key==="Enter" || event.key===" "))openSettings();}}>
            <view className="provider-icon"><text className="provider-glyph">+</text></view>
            {!collapsed && <view className="provider-copy"><text className="provider-name">Manage agents</text><text className="provider-note">Add custom or Buzz</text></view>}
          </view>
        </view>
        <view className="sidebar-spacer" />
        <view className="sidebar-footer">
          {!collapsed && <view className="local-pill"><view className="status-dot neutral-dot"/><text className="local-label">{preview ? 'Local preview' : 'Desktop shell'}</text></view>}
          <Action label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} glyph={theme === 'dark' ? '☼' : '☾'} compact={collapsed} onPress={() => setTheme(theme === 'dark' ? 'light' : 'dark')} />
          {!collapsed && <text className="footer-note">Your providers. One workspace.</text>}
        </view>
      </view>

      <view className="main-pane">
        <view className="toolbar">
          <view className="toolbar-identity">
            <text className="toolbar-title">{settings ? 'Manage agents' : provider.name}</text>
            {!settings && <view className="origin-row"><text className="origin-label">{provider.id==='custom'||provider.id==='buzz'?'User-configured · ':''}{pane.origin ? 'Observed' : 'Launch destination'}</text><text className="origin-value" accessibility-label={`Origin: ${pane.origin??provider.origin}`}>{pane.origin ?? provider.origin}</text></view>}
            {settings && <text className="toolbar-subtitle">Configure trusted launch destinations</text>}
          </view>
          <view className="toolbar-actions">
            {settings
              ? <Action label="Back to provider" glyph="‹" disabled={hostBusy} onPress={closeSettings} />
              : <>
                <Action label={pane.phase==="loaded"&&pane.origin===provider.origin?"Reload page":"Restart provider"} glyph="↻" disabled={!cefReady} onPress={reload}/>
                <Action label={pane.external === 'opening' ? 'Opening browser…' : 'Open in browser'} glyph="↗" disabled={!canOpen || pane.external === 'opening'} onPress={() => void openExternal()} />
              </>}
          </view>
        </view>

        {settings ? (
          <scroll-view className="settings-scroll" scroll-orientation="vertical">
            <view className="settings-content">
              <text className="eyebrow">CUSTOM CONNECTIONS</text>
              <text className="settings-heading">Your workspace, your links.</text>
              <text className="settings-description">Register a trusted HTTPS web destination. This only opens its web interface; it does not install an agent, connect accounts, or import conversations.</text>
              <view className="settings-tabs">
                <Action label="Buzz workspace" primary={configId === 'buzz'} selected={configId==='buzz'} disabled={hostBusy} onPress={() => selectConfig('buzz')} />
                <Action label="Custom agent" primary={configId === 'custom'} selected={configId==='custom'} disabled={hostBusy} onPress={() => selectConfig('custom')} />
              </view>
              <view className="form-panel">
                <text className="field-label">Display name</text>
                <input id="config-name" key={`name-${configSeed.revision}`} className="config-input" default-value={configSeed.name} maxlength={64} disabled={hostBusy} placeholder="Agent or workspace name" accessibility-label="Display name" bindinput={(event) => {const value=eventDetail(event,'value');if(typeof value==='string')setConfigName(value);}} />
                <text className="field-label">HTTPS launch URL</text>
                <input id="config-url" key={`url-${configSeed.revision}`} className="config-input" default-value={configSeed.url} maxlength={2048} disabled={hostBusy} placeholder="https://workspace.example.com/" accessibility-label="HTTPS launch URL" bindinput={(event) => {const value=eventDetail(event,'value');if(typeof value==='string')setConfigUrl(value);}} />
                <text className="field-hint">Only the destination is registered for this session. Never enter passwords, access tokens, or private authentication links here.</text>
                {configNotice && <text className="form-notice">{configNotice}</text>}
                <view className="form-actions"><Action label={hostBusy?'Saving…':'Save provider'} primary disabled={hostBusy||!workspace} onPress={()=>void saveConfig()}/><Action label="Cancel" disabled={hostBusy} onPress={closeSettings}/></view>
              </view>
              <text className="list-heading">Configured workspaces</text>
              {customProviders.length === 0 && <text className="settings-description">None configured. ChatGPT Dot, Muse, and Grok remain available as built-in destinations.</text>}
              {customProviders.map(p => <view className="configured-item" key={p.id}>
                <view className="provider-icon"><text className="provider-glyph">{providerGlyphs[p.id]}</text></view>
                <view className="provider-copy"><text className="provider-name">{p.name}</text><text className="provider-note">{p.origin}</text></view>
                <Action label="Edit" disabled={hostBusy} onPress={()=>selectConfig(p.id as ConfigId)}/>
                <Action label="Remove" disabled={hostBusy} onPress={()=>void deleteConfig(p.id as ConfigId)}/>
              </view>)}
              <text className="settings-footnote">These entries are launch destinations, never verified online agents. If authentication needs a system browser, use the explicit browser launch in the provider toolbar.</text>
            </view>
          </scroll-view>
        ) : (
          <>
            <view className="status-strip">
              <view className={`status-dot ${statusTone === 'error' ? 'error-dot' : statusTone === 'warning' ? 'warning-dot' : 'neutral-dot'}`} />
              <text className="status-title">{statusTitle}</text>
              <text className="status-detail">{statusDetail}</text>
              {!preview && !cefReady && <Action label={hostBusy?'Checking…':'Retry host'} disabled={hostBusy} onPress={()=>void loadHost()}/>}
            </view>
            {!preview && pane.popupRequested && <view className="notice-strip"><text className="notice-text">A popup request was observed. For sign-in or additional windows, use the approved browser launch. The shell does not automatically forward popup URLs.</text></view>}
            {pane.external === 'opened' && <view className="notice-strip"><text className="notice-text">Browser launch requested. Continue in your own browser; sign-in is not confirmed here.</text></view>}
            {pane.external === 'failed' && <view className="notice-strip"><text className="notice-text">The browser launch failed. You can try the approved launch again.</text></view>}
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
              /> : <Placeholder provider={provider} preview={preview} hostError={hostFailed} />}
            </view>
          </>
        )}
      </view>
    </view></ThemeContext.Provider>
  );
}
