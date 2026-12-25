import type { ConfigureProviderInput, DesktopHost, HostMethod, HostWorkspace, OpenProviderResult } from '../shared/bridge';
import type { ProviderId } from '../shared/providers';

/** Only the trusted ReactLynx UI calls this bridge; CEF page scripts receive no host API. */
function request<T>(method: HostMethod, params: Record<string, unknown>): Promise<T> {
  return new Promise((resolve,reject) => {
    const timeout=setTimeout(()=>reject(new Error('Host did not respond. Please retry.')),8000);
    try {
      NativeModules.bridge.call(method,params,(result:unknown)=>{
        clearTimeout(timeout);
        if (typeof result === 'object' && result !== null) resolve(result as T);
        else reject(new Error('Invalid host response.'));
      });
    } catch { clearTimeout(timeout); reject(new Error('Desktop host bridge unavailable.')); }
  });
}
export const host: DesktopHost = {
  getWorkspace: () => request<HostWorkspace>('getWorkspace',{}),
  configureProvider: (input:ConfigureProviderInput) => request<HostWorkspace>('configureProvider',{...input}),
  removeProvider: (id:ProviderId) => request<HostWorkspace>('removeProvider',{id}),
  openProvider: (id:ProviderId) => request<OpenProviderResult>('openProvider',{id}),
};
export const getWorkspace=host.getWorkspace;
export const configureProvider=host.configureProvider;
export const removeProvider=host.removeProvider;
export const openProvider=host.openProvider;
