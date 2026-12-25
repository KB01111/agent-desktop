import type { Provider, ProviderId } from './providers.ts';
export interface HostWorkspace {
  providers: readonly Provider[];
  cefReady: boolean;
  preview: boolean;
  error?: string;
}
export interface ConfigureProviderInput {
  id: 'custom' | 'buzz';
  name: string;
  url: string;
}
export interface OpenProviderResult {
  ok: boolean;
  error?: string;
}
export type HostMethod = 'getWorkspace' | 'configureProvider' | 'removeProvider' | 'openProvider';

export interface DesktopHost {
  getWorkspace(): Promise<HostWorkspace>;
  configureProvider(input: ConfigureProviderInput): Promise<HostWorkspace>;
  removeProvider(id: ProviderId): Promise<HostWorkspace>;
  openProvider(id: ProviderId): Promise<OpenProviderResult>;
}
