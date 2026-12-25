import { createConfiguredProvider, isApprovedExternalUrl, PROVIDERS, type Provider, type ProviderId } from './providers.ts';
import type { HostWorkspace, OpenProviderResult } from './bridge.ts';

interface HostOptions {
  cefReady: boolean;
  preview: boolean;
  openExternal?: (url: string) => Promise<void>;
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** Only the trusted host owns configured endpoints. Never forward a page-observed URL. */
export function createHostController(options: HostOptions) {
  const configured = new Map<'buzz'|'custom', Provider>();
  const providers = (): readonly Provider[] => [...PROVIDERS, ...configured.values()];
  function snapshot(error?: string): HostWorkspace {
    return { providers: providers(), cefReady: options.cefReady, preview: options.preview, ...(error ? {error} : {}) };
  }
  async function handle(method: unknown, params: unknown): Promise<HostWorkspace | OpenProviderResult> {
    switch (method) {
      case 'getWorkspace':
        return snapshot();
      case 'configureProvider': {
        if (!record(params) || Object.keys(params).some(k => !['id','name','url'].includes(k)) || (params.id !== 'buzz' && params.id !== 'custom')) return snapshot('Choose a valid optional provider.');
        const provider = createConfiguredProvider(params.id,params.name,params.url);
        if (!provider) return snapshot('Enter a trusted HTTPS address without credentials, query, fragment or ambiguous path.');
        configured.set(params.id,provider);
        return snapshot();
      }
      case 'removeProvider':
        if (!record(params) || Object.keys(params).length !== 1 || (params.id !== 'buzz' && params.id !== 'custom')) return snapshot('Built-in providers cannot be removed.');
        configured.delete(params.id);
        return snapshot();
      case 'openProvider': {
        if (!record(params) || Object.keys(params).length !== 1 || typeof params.id !== 'string') return {ok:false,error:'Choose an approved provider.'};
        const approved = providers();
        const provider = approved.find(p => p.id === (params.id as ProviderId));
        if (!provider || !isApprovedExternalUrl(provider.url,approved)) return {ok:false,error:'Provider is not approved.'};
        if (options.preview || !options.openExternal) return {ok:false,error:'Open in browser is unavailable in UI preview. Use the native app.'};
        try { await options.openExternal(provider.url); return {ok:true}; }
        catch { return {ok:false,error:'Could not open the system browser.'}; }
      }
      default:
        return {ok:false,error:'Unknown host operation.'};
    }
  }
  return {handle};
}
