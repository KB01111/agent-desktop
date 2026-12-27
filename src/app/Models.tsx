import { useEffect, useRef, useState } from '@lynx-js/react';
import type { Agent, PiSettings } from '../shared/chat.ts';
import {
  gguf,
  isInstalledName,
  providers,
  runtimes,
  validCheckpoint,
  validPort,
  type Connections,
  type Listing,
  type Provider,
  type Transfer,
} from '../shared/models.ts';
import { NativeInput } from './NativeFields';
import { Icon, type Glyph } from './DeskArt';
import './Models.css';

type Snapshot = {
  agents: Agent[];
  preferences: PiSettings;
  connections: Connections;
  catalog: Listing[];
  transfer?: Transfer;
};
type Call = (method: string, params?: Record<string, unknown>) => Promise<any>;

export function useModels(call: Call) {
  const [data, set] = useState<Snapshot>();
  const [transfer, track] = useState<Transfer>();
  const [pending, wait] = useState('');
  const dismissed = useRef<string>();
  const [feedback, report] = useState('');
  const lock = useRef(false);
  function load({ agents, preferences, connections, catalog, transfer }: Snapshot) {
    set({ agents, preferences, connections, catalog });
    track(transfer && transfer.id !== dismissed.current ? transfer : undefined);
  }
  async function update(method: string, params = {}, message = '') {
    if (lock.current) return false;
    lock.current = true;
    wait(method);
    report('');
    try {
      const result = await call(method, params);
      if (result.agents) load(result);
      else {
        track(result.transfer);
        if (method === 'models.stop' && result.transfer?.phase === 'done')
          load(await call('pi.refresh'));
      }
      report(message);
      return true;
    } catch {
      report(
        method === 'models.serve'
          ? 'FastFlowLM could not start. Check the port and NPU.'
          : 'Request failed. Check the server and refresh the model list.',
      );
      return false;
    } finally {
      lock.current = false;
      wait('');
    }
  }
  useEffect(() => {
    if (transfer?.phase !== 'running') return;
    let active = true;
    let polling = false;
    const timer = setInterval(async () => {
      if (lock.current || polling) return;
      polling = true;
      try {
        const status = await call('models.status');
        if (!active || lock.current) return;
        track(status.transfer);
        if (status.transfer?.phase === 'done') void update('pi.refresh');
      } catch {
        if (active) report('Unable to check progress. Retrying…');
      } finally {
        polling = false;
      }
    }, 850);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [transfer?.phase, transfer?.id]);
  const select = (a: Agent) =>
    update('pi.save', { provider: a.provider, model: a.model }, 'Helios model saved.');
  return {
    data,
    load,
    update,
    select,
    pending,
    feedback,
    transfer,
    dismiss: () => {
      dismissed.current = transfer?.id;
      track(undefined);
    },
  };
}
type Models = ReturnType<typeof useModels>;

function size(bytes?: number) {
  if (!bytes) return '';
  return bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : Math.ceil(bytes / 1e6) + ' MB';
}
function Action({
  label,
  tap,
  icon,
  primary,
  disabled,
  detail,
}: {
  label: string;
  tap: () => void;
  icon?: Glyph;
  primary?: boolean;
  disabled?: boolean;
  detail?: string;
}) {
  return (
    <view
      className={
        'row modelAction ' + (primary ? 'primary ' : '') + (disabled ? 'modelDisabled' : '')
      }
      bindtap={disabled ? undefined : tap}
      focusable={!disabled}
      bindkeydown={(event) => {
        if (!disabled && !event.repeat && (event.key === 'Enter' || event.key === ' ')) tap();
      }}
      accessibility-element={true}
      accessibility-role={disabled ? undefined : 'button'}
      accessibility-label={label + (detail ? ' ' + detail : '') + (disabled ? ', unavailable' : '')}
    >
      {icon && <Icon name={icon} color={primary ? '#ffffff' : '#7395c3'} size={16} />}
      <text className={primary ? 'connectLabel' : 'label'}>{label}</text>
    </view>
  );
}

export function Activity() {
  return (
    <view className="row activity">
      <view className="beat" />
      <view className="beat secondBeat" />
      <view className="beat thirdBeat" />
    </view>
  );
}

export function QuickPicker({
  models,
  manage,
  close,
}: {
  models: Models;
  manage: () => void;
  close: () => void;
}) {
  const { data, pending, select, feedback } = models;
  const [query, search] = useState('');
  if (!data) return null;
  const [helios, ...installed] = data.agents;
  const matches = installed.filter((a) =>
    (a.name + ' ' + a.model).toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <view className="pickerPanel reveal">
      <view className="row">
        <Icon name="search" color="#8396ab" size={18} />
        <input
          className="grow libraryQuery"
          bindinput={(e) => search(e.detail.value)}
          placeholder="Search installed models"
          accessibility-label="Search installed models"
        />
        <Action label="Manage" icon="sliders" tap={manage} />
        <Action label="Close" tap={close} />
      </view>
      <scroll-view
        scroll-orientation="vertical"
        style={{ height: Math.min(150, Math.max(50, matches.length * 50)) + 'px' }}
      >
        {matches.map((a) => {
          const selected = a.provider === helios.provider && a.model === helios.model;
          return (
            <view
              key={a.id}
              className={'row quickModel ' + (selected ? 'selected' : '')}
              bindtap={async () => {
                if (!pending && (await select(a))) close();
              }}
              accessibility-role="button"
              accessibility-label={'Use ' + a.name + ' ' + a.model}
            >
              <text className="label grow" text-maxline="1">
                {a.model}
              </text>
              <text className="hint">{a.name}</text>
              {selected && <Icon name="tick" color="#799ed0" size={16} />}
            </view>
          );
        })}
        {!matches.length && (
          <text className="sub">
            {query
              ? 'No matching models.'
              : 'Open Manage to connect a runtime or download a model.'}
          </text>
        )}
      </scroll-view>
      {pending ? <Activity /> : !!feedback && <text className="hint">{feedback}</text>}
    </view>
  );
}

export function ModelPanel({
  models,
  choose,
  accent,
  compact,
}: {
  models: Models;
  choose: (id: string) => void;
  accent: string;
  compact: boolean;
}) {
  const { data, transfer, update, pending, feedback, select } = models;
  const [chosen, pick] = useState<Provider>();
  const provider = chosen ?? data?.preferences.provider ?? 'ollama';
  const [section, tab] = useState('Installed');
  const [query, search] = useState('');
  const [editing, configure] = useState(false);
  const [port, change] = useState('');
  const [custom, enter] = useState('');
  const [limit, show] = useState(10);
  if (!data) return <text className="sub">Checking runtimes…</text>;
  const { agents, connections, catalog } = data;
  const [helios, ...local] = agents;
  const server = connections[provider];
  const installed = local.filter((a) => a.provider === provider);
  const runtime = runtimes[provider];
  const active = helios.provider === provider;
  const flm = provider === 'flm';
  const pulling = transfer?.phase === 'running';
  const downloaded =
    transfer?.phase === 'done' &&
    local.find(
      (a) =>
        a.provider === transfer.provider &&
        isInstalledName(transfer.provider, transfer.model, a.model),
    );
  const blocked = !!pending || pulling;
  const canPull = flm ? server.cli : server.online;
  const offline = flm && !server.online ? catalog.filter((m) => m.installed) : [];
  const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const list = (flm ? catalog : gguf).filter((m) => matches(m.title + ' ' + m.source));
  const portNumber = /^\d{1,5}$/.test(port) ? Number(port) : 0;
  const checkpoint = custom.trim() + (custom.includes(':') ? '' : ':Q4_K_M');
  const download = (model: string) => void update('models.pull', { provider, model });
  function reset() {
    search('');
    show(10);
    enter('');
  }
  function savePort() {
    const ports = {
      ollama: connections.ollama.port,
      flm: connections.flm.port,
      lemonade: connections.lemonade.port,
      [provider]: portNumber,
    };
    void update('pi.save', { ports }, 'Port saved.').then((ok) => {
      if (ok) configure(false);
    });
  }
  return (
    <view className="modelPanel reveal">
      <view className="row">
        <view className="grow">
          <text className="hero">Local models</text>
          <text className="hint" text-maxline="1">
            {helios.note
              ? 'Choose a model for Helios'
              : 'Helios  /  ' + runtimes[helios.provider!].name + '  /  ' + helios.model}
          </text>
        </view>
        {pending && <Activity />}
        <Action
          icon="retry"
          label="Refresh"
          disabled={!!pending}
          tap={() => void update('pi.refresh', {}, 'Model list refreshed.')}
        />
      </view>
      <view className="row runtimeStrip">
        {providers.map((key) => {
          const connection = connections[key];
          const count = local.filter((a) => a.provider === key).length;
          return (
            <view
              key={key}
              className={'runtime grow ' + (provider === key ? 'runtimeChosen' : '')}
              accessibility-role="button"
              accessibility-label={runtimes[key].name + (key === provider ? ', selected' : '')}
              bindtap={() => {
                configure(false);
                if (key === provider) return;
                pick(key);
                reset();
              }}
            >
              <view className="row runtimeHeading">
                {!compact && (
                  <Icon
                    name={key === 'flm' ? 'bolt' : key === 'ollama' ? 'cube' : 'layers'}
                    size={19}
                    color={accent}
                  />
                )}
                <text className="label grow" text-maxline="1">
                  {runtimes[key].name}
                </text>
                <view className={'dotStatus ' + (connection.online ? 'connected' : '')} />
              </view>
              <text className="hint">
                {connection.online ? count + ' installed' : 'Offline'}
                {compact ? '' : '  ·  ' + connection.port}
              </text>
            </view>
          );
        })}
      </view>
      <view className="row connectionRow">
        <view className="grow">
          <text className="label" text-maxline="1">
            {'127.0.0.1:' + server.port + server.path}
          </text>
          <text className="hint">
            {server.online
              ? 'Connected to ' + runtime.name
              : flm && offline.length
                ? 'Start an installed model below.'
                : flm && server.cli
                  ? 'Download an NPU model to get started.'
                  : 'Start ' + runtime.name + ' and refresh.'}
          </text>
        </view>
        <Action
          label={editing ? 'Cancel' : 'Configure'}
          icon="sliders"
          tap={() => {
            change(String(server.port));
            configure(!editing);
          }}
        />
      </view>
      {editing && (
        <view className="portBox reveal">
          <view className="row">
            <text className="label">Port</text>
            <NativeInput
              key={provider + '-port-' + server.port}
              default-value={String(server.port)}
              className="grow portInput"
              maxlength={5}
              accessibility-label={runtime.name + ' port'}
              bindinput={(e) => change(e.detail.value)}
            />
            <Action
              label="Save port"
              primary
              disabled={blocked || !validPort(portNumber)}
              tap={savePort}
            />
          </view>
          <text className="hint">
            {validPort(portNumber)
              ? 'Default ' + runtime.port + ' · Loopback only. Match your running server.'
              : 'Enter a port from 1 to 65535.'}
          </text>
        </view>
      )}
      {!!feedback && <text className="hint">{feedback}</text>}
      {transfer && (pulling || transfer.provider === provider) && (
        <view className="transfer reveal">
          <view className="row">
            {pulling && <Activity />}
            <view className="grow">
              <text className="label" text-maxline="1">
                {runtimes[transfer.provider].name + ' · ' + transfer.model}
              </text>
              <text className={transfer.phase === 'failed' ? 'error' : 'hint'}>
                {transfer.message}
              </text>
            </view>
            {pulling && transfer.percent !== undefined && (
              <text className="hint">{transfer.percent}%</text>
            )}
            {downloaded && (
              <Action
                label="Use"
                primary
                disabled={!!pending}
                tap={async () => {
                  if (await select(downloaded)) {
                    models.dismiss();
                    choose('pi');
                  }
                }}
              />
            )}
            {!pulling && <Action label="Dismiss" tap={models.dismiss} />}
            {pulling && <Action label="Stop" tap={() => void update('models.stop')} />}
          </view>
          {pulling && transfer.percent !== undefined && (
            <view className="meter">
              <view className="meterFill" style={{ width: transfer.percent + '%' }} />
            </view>
          )}
        </view>
      )}
      <view className="row modelTabs">
        {['Installed', 'Hugging Face'].map((name) => (
          <view
            key={name}
            className={'row modelTab ' + (name === section ? 'activeModelTab' : '')}
            bindtap={() => {
              if (name === section) return;
              tab(name);
              reset();
            }}
            accessibility-label={name + (section === name ? ', selected' : '')}
            accessibility-role="button"
          >
            <Icon name={name === 'Installed' ? 'layers' : 'download'} color={accent} size={17} />
            <text className="label">{name}</text>
          </view>
        ))}
      </view>
      <view className="row modelSearch">
        <Icon name="search" color={accent} size={17} />
        <input
          key={provider + section}
          className="grow libraryQuery"
          placeholder={'Search ' + runtime.name + ' models'}
          accessibility-label="Filter models"
          bindinput={(e) => {
            search(e.detail.value);
            show(10);
          }}
        />
      </view>
      {section === 'Installed' ? (
        <view key={provider} className="reveal">
          {installed.length > 0 && (
            <view className="row modelItem">
              <view className="grow">
                <text className="label">Automatic</text>
                <text className="hint" text-maxline="1">
                  {active && !data.preferences.model
                    ? helios.model
                    : 'Use the default available model'}
                </text>
              </view>
              <Action
                label={active && !data.preferences.model ? 'Selected' : 'Use auto'}
                disabled={!!pending}
                tap={() =>
                  void update('pi.save', { provider, model: '' }, 'Automatic selection saved.')
                }
              />
            </view>
          )}
          {installed
            .filter((a) => matches(a.model))
            .map((a) => {
              const selected = active && !helios.note && data.preferences.model === a.model;
              return (
                <view className="row modelItem" key={a.id}>
                  <view className="grow">
                    <text className="label">{a.model}</text>
                    <text className="hint">
                      {[runtime.name, size(a.size), selected ? 'Helios' : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </text>
                  </view>
                  <Action label="Direct chat" detail={a.model} tap={() => choose(a.id)} />
                  <Action
                    label={selected ? 'Open Helios' : 'Use model'}
                    primary
                    detail={a.model}
                    disabled={!!pending}
                    tap={() => {
                      if (selected) choose('pi');
                      else void select(a);
                    }}
                  />
                </view>
              );
            })}
          {offline
            .filter((m) => matches(m.title))
            .map((m) => (
              <view className="row modelItem" key={m.id}>
                <view className="grow">
                  <text className="label">{m.title}</text>
                  <text className="hint">Ryzen AI · On disk</text>
                </view>
                <Action
                  label="Start server"
                  detail={m.id}
                  primary
                  disabled={blocked}
                  tap={() =>
                    void update(
                      'models.serve',
                      { model: m.id },
                      'FastFlowLM started for this session.',
                    )
                  }
                />
              </view>
            ))}
          {!installed.length && !offline.length && (
            <view className="emptyModels">
              <Icon name="cube" size={32} color={accent} />
              <text className="heading">
                {canPull ? 'No chat models installed' : runtime.name + ' is offline'}
              </text>
              <text className="hint">
                {canPull
                  ? 'Choose a model to download to this PC.'
                  : 'Check your server port, then refresh to see installed models.'}
              </text>
              <Action
                label="Browse Hugging Face"
                icon="download"
                tap={() => {
                  tab('Hugging Face');
                  reset();
                }}
              />
            </view>
          )}
          {!!(installed.length || offline.length) &&
            ![...installed.map((a) => a.model), ...offline.map((m) => m.title)].some(matches) && (
              <text className="sub">No matching models.</text>
            )}
        </view>
      ) : (
        <view key={provider + '-hub'} className="reveal">
          <text className="hint">
            {flm
              ? 'FastFlowLM catalog · NPU builds from Hugging Face'
              : 'Public GGUF models · Q4_K_M · Approximate file sizes'}
          </text>
          {!canPull && (
            <text className="sub">
              {flm
                ? 'Install FastFlowLM to browse its catalog.'
                : 'Start ' + runtime.name + ' to enable downloads.'}
            </text>
          )}
          {list.slice(0, limit).map((m) => {
            const present =
              m.installed || installed.some((a) => isInstalledName(provider, m.id, a.model));
            return (
              <view key={m.id} className="row modelItem">
                <view className="grow">
                  <text className="label">{m.title}</text>
                  <text className="hint" text-maxline="1">
                    {m.source}
                  </text>
                </view>
                <text className="hint">{flm ? 'NPU' : size(m.size)}</text>
                <Action
                  label={
                    present
                      ? 'Installed'
                      : pulling && transfer.provider === provider && transfer.model === m.id
                        ? 'Downloading…'
                        : 'Download'
                  }
                  detail={m.title}
                  icon={present ? 'tick' : 'download'}
                  primary={!present}
                  disabled={present || blocked || !canPull}
                  tap={() => download(m.id)}
                />
              </view>
            );
          })}
          {limit < list.length && <Action label="Show more" tap={() => show(limit + 10)} />}
          {!list.length && !!query && <text className="sub">No matching models.</text>}
          {!flm && (
            <view className="customModel">
              <text className="heading">Another Hugging Face model</text>
              <text className="hint">
                Enter a public GGUF repository. Omit the quantization to use Q4_K_M.
              </text>
              <view className="row">
                <input
                  className="grow portInput"
                  placeholder="owner/repository:Q4_K_M"
                  accessibility-label="Hugging Face repository"
                  bindinput={(e) => enter(e.detail.value)}
                />
                <Action
                  label="Download"
                  detail="custom GGUF"
                  icon="download"
                  primary
                  disabled={blocked || !canPull || !validCheckpoint(checkpoint)}
                  tap={() => download(checkpoint)}
                />
              </view>
              {!!custom && !validCheckpoint(checkpoint) && (
                <text className="error">Use owner/repository:quantization.</text>
              )}
            </view>
          )}
        </view>
      )}
    </view>
  );
}
