import { createContext, useContext } from '@lynx-js/react';
import type { Provider, ProviderId } from '../shared/providers';
type Theme = 'dark' | 'light';
export const ThemeContext=createContext<Theme>('dark');
const glyphPaths:Record<string,string>={
  '☰':'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14"/>',
  '↗':'<path d="M13 5h6v6M19 5l-9 9"/><path d="M19 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h4"/>',
  '↻':'<path d="M19 9a7 7 0 1 0 0 6M19 4v5h-5"/>',
  '‹':'<path d="m15 6-6 6 6 6"/>',
  '☼':'<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3m-17-7 2 2m10 10 2 2m0-14-2 2M7 17l-2 2"/>',
  '✓':'<path d="m5 12 4 4L19 6"/>',
  '×':'<path d="M6 6l12 12M18 6 6 18"/>',
  '+':'<path d="M12 5v14M5 12h14"/>',
  '→':'<path d="M5 12h14m-6-6 6 6-6 6"/>',
  '☾':'<path d="M19 16A8.5 8.5 0 0 1 8 5a9 9 0 1 0 11 11Z"/>',
};
function ActionGlyph({glyph,primary}:{glyph:string;primary:boolean}) {
  const theme=useContext(ThemeContext);
  const stroke=primary?(theme==='light'?'#ffffff':'#173225'):(theme==='light'?'#27322c':'#f1f3eb');
  const path=glyphPaths[glyph];
  if(!path)return <text className="action-glyph" accessibility-element={false}>{glyph}</text>;
  return <svg className="action-svg" accessibility-element={false} content={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`}/>;
}

const providerMarks: Record<ProviderId, { path: string; color: string }> = {
  chatgpt: {path:'<circle cx="12" cy="12" r="7"/><path d="M12 4v16M4 12h16"/>',color:'#b8d5bc'},
  muse: {path:'<path d="M5 17 12 5l7 12M8 13h8"/>',color:'#d2bde9'},
  grok: {path:'<path d="M5 18 19 6M6 7h8M10 17h8"/>',color:'#e4c296'},
  buzz: {path:'<path d="M6 5h7a4 4 0 0 1 0 8H6zM6 13h8a3 3 0 0 1 0 6H6z"/>',color:'#f0d7a4'},
  custom: {path:'<rect x="5" y="5" width="14" height="14" rx="3"/><path d="M12 9v6M9 12h6"/>',color:'#c7d0de'},
};
export function ProviderMark({ id, large = false }: { id: ProviderId; large?: boolean }) {
  const mark=providerMarks[id];
  return <view className={`provider-icon ${large?'mark-large':''} mark-${id}`}>
    <svg className="provider-mark-svg" accessibility-element={false} content={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#28322c" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${mark.path}</svg>`}/>
  </view>;
}

export function Action({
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

export function ProviderRow({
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
      accessibility-label={`Open ${provider.name}${provider.id==='buzz'||provider.id==='custom'?', user-configured shortcut':''}${selected ? ', selected' : ''}${disabled?', unavailable':''}`}
      bindtap={disabled?undefined:onPress}
      focusable={!disabled}
      bindkeydown={(event) => {
        if (!disabled && !event.repeat && (event.key === 'Enter' || event.key === ' ')) onPress();
      }}
    >
      <ProviderMark id={provider.id}/>
      {!collapsed && <view className="provider-copy">
        <text className="provider-name" accessibility-element={false}>{provider.name}</text>
        {(provider.id==='buzz'||provider.id==='custom')&&<text className="provider-note" accessibility-element={false}>User-configured</text>}
      </view>}
      {selected && <view className="selection-mark" />}
    </view>
  );
}


const launchDescriptions: Record<ProviderId, string> = {
  chatgpt: 'Access your Dots and continue work in the ChatGPT web experience.',
  muse: 'Open the Muse web destination and use its own account and conversation experience.',
  grok: 'Continue in the Grok web experience with your own account.',
  buzz: 'Open your configured Buzz workspace for handoffs and task coordination.',
  custom: 'Open your configured service in its own web experience.',
};

export function Launchpad({provider,preview,hostError,onManage,onOpen,canOpen}:{
 provider:Provider;preview:boolean;hostError:boolean;onManage:()=>void;onOpen:()=>void;canOpen:boolean;
}) {
 return <scroll-view className="launchpad-scroll" scroll-orientation="vertical">
  <view className="placeholder">
    <view className="launch-intro">
      <view className="launch-eyebrow"><view className="eyebrow-line"/><text className="launch-kicker">{'PROVIDER SHORTCUT'}</text></view>
      <view className="launch-title-row"><ProviderMark id={provider.id} large/><text className="placeholder-title">Open {provider.name}</text></view>
      <text className="placeholder-detail">{launchDescriptions[provider.id]}</text>
      <text className="placeholder-subtitle">{preview?'Native WebView unavailable in browser preview':hostError?'Desktop host unavailable':'Embedded browser not available'}</text>
    </view>
    <view className="launch-route">
      <view className="launch-route-copy"><text className="destination-label">APPROVED LAUNCH DESTINATION</text><text className="destination-text">{provider.url}</text></view>
      <Action label="Open provider home" glyph="↗" disabled={!canOpen} primary={!preview&&canOpen} onPress={onOpen}/>
    </view>
    <view className="launch-actions">
      <view className="launch-note">
        <text className="launch-note-title">{preview?'Continue in Agent Desktop':'Use the system browser if needed'}</text>
        <text className="launch-note-detail">{preview?'This shared UI preview does not load provider pages or account data. Use the native desktop app to open the provider.' :'Provider sign-in and conversations belong to the service. Opening its home is an explicit action.'}</text>
      </view>
      <Action label="Manage agents" glyph="→" onPress={onManage}/>
    </view>
    <view className="launch-footer"><text className="placeholder-footnote">Private workspace · Account and agent availability are never assumed.</text></view>
  </view>
 </scroll-view>;
}
