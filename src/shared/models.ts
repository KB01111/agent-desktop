export const providers = ['ollama', 'flm', 'lemonade'] as const;
export type Provider = (typeof providers)[number];
export const runtimes = {
  ollama: { name: 'Ollama', port: 11434, format: 'GGUF' },
  flm: { name: 'FastFlowLM', port: 52625, format: 'Ryzen AI' },
  lemonade: { name: 'Lemonade', port: 13305, format: 'GGUF' },
};
export type Ports = Record<Provider, number>;
export type Connection = { port: number; online: boolean; path: string; cli?: boolean };
export type Connections = Record<Provider, Connection>;
export type Listing = {
  id: string;
  title: string;
  source: string;
  installed?: boolean;
  size?: number;
};
export type Transfer = {
  id: string;
  provider: Provider;
  model: string;
  phase: 'running' | 'done' | 'failed';
  message: string;
  percent?: number;
};

export const gguf: Listing[] = [
  { title: 'Qwen3 · 0.6B', source: 'unsloth/Qwen3-0.6B-GGUF', size: 396705472 },
  {
    title: 'SmolLM2 Instruct · 135M',
    source: 'bartowski/SmolLM2-135M-Instruct-GGUF',
    size: 105454432,
  },
  {
    title: 'Llama 3.2 Instruct · 1B',
    source: 'bartowski/Llama-3.2-1B-Instruct-GGUF',
    size: 807694464,
  },
  { title: 'Qwen3 · 4B', source: 'unsloth/Qwen3-4B-GGUF', size: 2500000000 },
].map((item) => ({ ...item, id: item.source + ':Q4_K_M' }));

export function installName(provider: Provider, id: string) {
  if (provider === 'flm') return id;
  if (provider === 'ollama') return 'hf.co/' + id;
  return 'user.' + id.replace('/', '.').replace(':', '-');
}
// Lemonade accepts user.NAME on pull but recent servers return NAME from /models.
export function isInstalledName(provider: Provider, checkpoint: string, model: string) {
  const requested = installName(provider, checkpoint).toLowerCase();
  const actual = model.toLowerCase();
  return actual === requested || (provider === 'lemonade' && actual === requested.slice(5));
}

export function validPort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535;
}
export function validCheckpoint(id: string) {
  return (
    /^[\w][\w-]{0,62}\/[\w][\w.-]{0,95}:(?:(?:IQ|Q)[0-9][A-Z0-9_]{0,15}|F16|BF16)$/i.test(id) &&
    !id.includes('..')
  );
}

export function displayModel(provider: Provider | undefined, model: string) {
  const item = provider && gguf.find((m) => isInstalledName(provider, m.id, model));
  return item ? item.title : model;
}
