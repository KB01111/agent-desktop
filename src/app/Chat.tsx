import { prepareDraft, validEntry, type Entry } from '../shared/library.ts';
import { useEffect, useRef, useState } from '@lynx-js/react';
import {
  branchThread,
  context,
  personal,
  latestFor,
  destination,
  titleFor,
  transcript,
  type MailSettings,
  type Thread,
  type Agent,
  type Answer,
} from '../shared/chat.ts';
import { Icon, DeskArt, type Glyph } from './DeskArt';
import './Chat.css';
import { Activity, ModelPanel, QuickPicker, useModels } from './Models';
import { FramedText, NativeInput, NativeText, SearchField } from './NativeFields';
import { displayModel, runtimes } from '../shared/models.ts';

function call(method: string, params: Record<string, unknown> = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error()),
      method.startsWith('voice.')
        ? 910000
        : method === 'rag.index' || method === 'models.serve'
          ? 300000
          : method.startsWith('cloud.')
            ? 70000
            : method === 'attach' || method === 'library.import'
              ? 300000
              : method.startsWith('mail.')
                ? 90000
                : 12000,
    );
    NativeModules.bridge.call(method, params, (r: any) => {
      clearTimeout(timer);
      r?.ok === false ? reject(Error()) : resolve(r);
    });
  });
}
const uid = () => Date.now() + '-' + Math.random().toString(36).slice(2);
function Button({ label, click, kind = '', icon, iconColor }: {
  label: string;
  click: () => void;
  kind?: string;
  icon?: Glyph;
  iconColor?: string;
}) {
  return (
    <view
      className={'button ' + kind + (icon ? ' iconButton' : '')}
      accessibility-role="button"
      accessibility-label={label}
      bindtap={click}
    >
      {icon && <Icon name={icon} color={iconColor} size={17} />}
      <text className={'label ' + kind + 'Text'}>{label}</text>
    </view>
  );
}
type CloudState = { origin?: string; agents: Agent[] };
function CloudPanel({
  state,
  change,
  choose,
  standalone = false,
}: {
  state: CloudState;
  change: (s: CloudState) => void;
  choose: (id: string) => void;
  standalone?: boolean;
}) {
  const form = useRef({ origin: '', token: '', name: '' });
  const [kind, pick] = useState('codex'),
    [error, fail] = useState(''),
    [pending, wait] = useState(false),
    [confirm, ask] = useState(false);
  async function perform(action: string, id?: string) {
    if (pending) return;
    wait(true);
    fail('');
    try {
      const next = await call(
        'cloud.' + action,
        action === 'connect'
          ? { origin: form.current.origin.trim(), token: form.current.token }
          : action === 'create'
            ? { kind, name: form.current.name }
            : { id },
      );
      form.current.token = '';
      change(next);
      ask(false);
    } catch {
      fail(
        action === 'connect'
          ? 'Check your HTTPS hub URL and access token.'
          : 'Hub request failed. Refresh the workspace list before retrying.',
      );
    } finally {
      wait(false);
    }
  }
  return (
    <view className="mailSetup">
      {(!standalone || state.origin) && (
        <view className="row">
          <text className="heading grow">Helios Agent Cloud</text>
          {state.origin && <Button label="Disconnect" click={() => void perform('disconnect')} />}
        </view>
      )}
      {!state.origin ? (
        <>
          <text className="label">Hub URL</text>
          <input
            key="hub-origin"
            disabled={pending}
            className="mailInput"
            placeholder="https://hub.example.com"
            accessibility-label="Hub URL"
            bindinput={(e) => (form.current.origin = e.detail.value)}
          />
          <text className="label">Access token</text>
          <input
            disabled={pending}
            className="mailInput"
            type="password"
            placeholder="Hub access token"
            accessibility-label="Hub access token"
            bindinput={(e) => (form.current.token = e.detail.value)}
          />
          <view className="row">
            <text className="hint grow">Your token stays in memory for this session.</text>
            <Button
              kind="primary"
              label={pending ? 'Connecting…' : 'Connect hub'}
              click={() => void perform('connect')}
            />
          </view>
        </>
      ) : (
        <>
          <view className="row">
            <text className="hint grow" text-maxline="1">
              {state.origin}
            </text>
            <Button label="Refresh" click={() => void perform('refresh')} />
          </view>
          {state.agents.map((a) => (
            <view className="row setting" key={a.id}>
              <view className="grow">
                <text className="heading" text-maxline="1">
                  {a.name}
                </text>
                <text className="hint">
                  {a.model} · {a.note}
                </text>
              </view>
              {a.note?.endsWith('running') && (
                <Button label="Pause" click={() => void perform('pause', a.id)} />
              )}
              {a.note?.endsWith('paused') && (
                <Button label="Wake" click={() => void perform('wake', a.id)} />
              )}
              <Button kind="primary" label="Chat" click={() => choose(a.id)} />
            </view>
          ))}
          <text className="heading">New workspace</text>
          <input
            className="mailInput"
            accessibility-label="Workspace name"
            placeholder="Workspace name"
            maxlength={120}
            disabled={confirm || pending}
            bindinput={(e) => (form.current.name = e.detail.value)}
          />
          <view className="row">
            {['codex', 'claude-code', 'opencode'].map((k) => (
              <Button
                key={k}
                kind={kind === k ? 'primary' : ''}
                label={k}
                click={() => {
                  if (!confirm && !pending) pick(k);
                }}
              />
            ))}
          </view>
          <text className="hint">
            Uses the hub’s default sandbox provider. Starting or waking a workspace may incur
            charges. Idle timeout is 15 minutes.
          </text>
          {confirm ? (
            <view className="row">
              <Button label="Cancel" click={() => ask(false)} />
              <Button
                kind="primary"
                label={pending ? 'Starting…' : 'Confirm and start'}
                click={() => void perform('create')}
              />
            </view>
          ) : (
            <Button
              kind="primary"
              label="Create workspace"
              click={() => {
                if (form.current.name.trim()) {
                  fail('');
                  ask(true);
                } else fail('Enter a workspace name.');
              }}
            />
          )}
        </>
      )}
      {!!error && <text className="error">{error}</text>}
    </view>
  );
}
function Preferences({
  models,
  motion,
  toggle,
}: {
  models: ReturnType<typeof useModels>;
  motion: boolean;
  toggle: () => void;
}) {
  const instructions = useRef(models.data?.preferences.instructions ?? '');
  return (
    <view className="mailSetup preferenceForm reveal">
      <text className="hero">Preferences</text>
      <text className="heading">Custom instructions</text>
      <text className="hint">Applies to future Helios PiHarness replies on this PC.</text>
      <FramedText
        className="libraryBody piInstructions"
        default-value={instructions.current}
        maxlength={4000}
        placeholder="How should Helios respond?"
        accessibility-label="Custom instructions"
        bindinput={(e) => {
          instructions.current = e.detail.value;
        }}
      />
      <view className="row">
        <text className="hint grow">{models.feedback}</text>
        <Button
          label={models.pending ? 'Saving…' : 'Save instructions'}
          kind="primary"
          click={() =>
            void models.update(
              'pi.save',
              { instructions: instructions.current },
              'Instructions saved.',
            )
          }
        />
      </view>
      <view className="row setting">
        <view className="grow">
          <text className="heading">Animations</text>
          <text className="hint">Panel entrances and activity dots</text>
        </view>
        <Button label={motion ? 'On' : 'Off'} kind={motion ? 'primary' : ''} click={toggle} />
      </view>
    </view>
  );
}
function Retrieval({ enabled, toggle }: { enabled: boolean; toggle: () => void }) {
  const [status, setStatus] = useState(''),
    [busy, wait] = useState(false);
  async function index() {
    if (busy) return;
    wait(true);
    setStatus('Starting FastFlowLM and indexing notes…');
    try {
      const r = await call('rag.index');
      setStatus(r.error ?? r.count + ' passages indexed on this PC.');
    } catch {
      setStatus('Could not build the index. Check FastFlowLM.');
    } finally {
      wait(false);
    }
  }
  return (
    <view className="setting">
      <view className="row">
        <text className="heading grow">Local retrieval</text>
        <Button kind={enabled ? 'primary' : ''} label={enabled ? 'On' : 'Off'} click={toggle} />
        <Button label={busy ? 'Indexing…' : 'Build index'} click={() => void index()} />
      </view>
      <text className="hint">LanceDB · FastFlowLM · EmbeddingGemma 2</text>
      <text className="sub">
        When on, local chats use up to three passages from your notes. Prompts and cloud chats are
        excluded. The index refreshes on the next local question.
      </text>
      {!!status && <text className="sub">{status}</text>}
    </view>
  );
}
function Library({
  rag,
  toggle,
  edit,
  setEdit,
  addToDraft,
  dark,
}: {
  rag: boolean;
  toggle: () => void;
  edit?: Entry;
  setEdit: (v?: Entry) => void;
  addToDraft: (entry: Entry) => string;
  dark: boolean;
}) {
  const [items, setItems] = useState<Entry[]>(),
    [kind, setKind] = useState<Entry['kind']>(edit?.kind ?? 'note'),
    [query, search] = useState(''),
    [error, fail] = useState(''),
    [confirm, ask] = useState(false),
    [busy, working] = useState(false);
  const color = dark ? '#a4caff' : '#356958';
  async function run(method: string) {
    if (busy) return;
    working(true);
    fail('');
    try {
      const result = await call(
        'library.' + method,
        method === 'save' ? { entry: edit } : method === 'delete' ? { id: edit?.id } : {},
      );
      if (result.error) {
        fail(result.error);
        return;
      }
      if (method === 'import') {
        if (result.file)
          setEdit({
            id: uid(),
            kind: 'note',
            title: result.file.name.slice(0, 120),
            body: result.file.data,
          });
        return;
      }
      setItems(result.items);
      if (method !== 'list') {
        setEdit(undefined);
        search('');
        ask(false);
      }
    } catch {
      fail('Could not ' + method + ' the library item. Try again.');
    } finally {
      working(false);
    }
  }
  useEffect(() => {
    void run('list');
  }, []);
  const visible = items?.filter(
    (i) =>
      i.kind === kind &&
      (i.title + ' ' + i.body).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const noun = kind === 'note' ? 'note' : 'prompt';
  function cancel() {
    if (!busy) {
      setEdit(undefined);
      ask(false);
      fail('');
    }
  }
  return (
    <scroll-view key={edit?.id ?? 'library'} className="grow" scroll-orientation="vertical">
      <view className="column preferences">
        <view className="row">
          <Icon name="books" size={30} color={color} />
          <text className="hero grow">
            {edit
              ? (items?.some((i) => i.id === edit.id) ? 'Edit ' : 'New ') + noun
              : 'Knowledge base'}
          </text>
        </view>
        <text className="sub">
          {edit
            ? 'Save to keep this ' + noun + ' on this PC.'
            : 'Private to this PC. Only items you add to a message go to your agent.'}
        </text>
        {!!error && <text className="error libraryError">{error}</text>}
        {edit ? (
          <>
            <text className="mailLabel">Title</text>
            <NativeInput
              className="mailInput"
              maxlength={120}
              default-value={edit.title}
              placeholder="Give it a name"
              bindinput={(e) => {
                edit.title = e.detail.value;
              }}
            />
            <text className="mailLabel">{kind === 'note' ? 'Reference text' : 'Prompt text'}</text>
            <FramedText
              className="libraryBody"
              maxlength={kind === 'note' ? 64000 : 24000}
              default-value={edit.body}
              placeholder={
                kind === 'note'
                  ? 'Write or paste information to reuse…'
                  : 'Write instructions to insert into a draft…'
              }
              bindinput={(e) => {
                edit.body = e.detail.value;
              }}
            />
            <view className="row setting">
              {busy ? (
                <text className="hint">Working…</text>
              ) : confirm ? (
                <>
                  <text className="body grow">Delete this {noun}?</text>
                  <Button label="Keep" click={() => ask(false)} />
                  <Button label="Delete" click={() => void run('delete')} />
                </>
              ) : (
                <>
                  {items?.some((i) => i.id === edit.id) && (
                    <Button label="Delete" click={() => ask(true)} />
                  )}
                  <view className="grow" />
                  <Button label="Cancel" click={cancel} />
                  <Button
                    label="Save"
                    kind="primary"
                    click={() =>
                      validEntry(edit)
                        ? void run('save')
                        : fail('Enter a title and some text before saving.')
                    }
                  />
                </>
              )}
            </view>
          </>
        ) : (
          <>
            <view className="row libraryBar">
              {(['note', 'prompt'] as const).map((tab) => (
                <view
                  key={tab}
                  className={'row tab ' + (kind === tab ? 'selected' : '')}
                  accessibility-role="button"
                  accessibility-label={tab === 'note' ? 'Notes' : 'Prompts'}
                  bindtap={() => {
                    if (tab === kind) return;
                    setKind(tab);
                    search('');
                    fail('');
                  }}
                >
                  <text className="tabLabel">{tab === 'note' ? 'Notes' : 'Prompts'}</text>
                </view>
              ))}
              <view className="grow" />
              {busy ? (
                <text className="hint">Loading…</text>
              ) : items ? (
                <>
                  {kind === 'note' && <Button label="Import" click={() => void run('import')} />}
                  <Button
                    kind="primary"
                    label={'New ' + noun}
                    click={() => {
                      fail('');
                      setEdit({ id: uid(), kind, title: '', body: '' });
                    }}
                  />
                </>
              ) : (
                <Button label="Retry" click={() => void run('list')} />
              )}
            </view>
            <SearchField key={kind} value={query} change={search} color={color} label={'Search ' + noun + 's'} />
            {visible?.length === 0 && (
              <view className="setting">
                <text className="heading">
                  {query
                    ? 'No matches'
                    : kind === 'note'
                      ? 'Keep reference material close'
                      : 'Reuse your favorite instructions'}
                </text>
                <text className="sub">
                  {query
                    ? 'Try another search.'
                    : kind === 'note'
                      ? 'Create a note, save a reply, or import a text or Markdown file up to 64 KB. Attach a copy when you want to share it.'
                      : 'Create a prompt to insert editable text at the end of your draft.'}
                </text>
              </view>
            )}
            {visible?.map((i) => (
              <view key={i.id} className="row setting">
                <Icon name={kind === 'note' ? 'note' : 'promptIcon'} color={color} />
                <view className="grow">
                  <text className="heading" text-maxline="1">
                    {i.title}
                  </text>
                  <text className="hint" text-maxline="2">
                    {i.body}
                  </text>
                </view>
                <Button
                  label="Edit"
                  click={() => {
                    fail('');
                    setEdit({ ...i });
                  }}
                />
                <Button
                  label={kind === 'note' ? 'Attach' : 'Insert'}
                  kind="primary"
                  click={() => fail(addToDraft(i))}
                />
              </view>
            ))}
            <Retrieval enabled={rag} toggle={toggle} />
          </>
        )}
      </view>
    </scroll-view>
  );
}
function Body({ value, copy }: { value: string; copy: (s: string) => void }) {
  return (
    <view>
      {value.split('```').map((part, i) => {
        if (i % 2) {
          const [lang, ...lines] = part.split('\n');
          const code = lines.join('\n');
          return (
            <view className="code" key={i}>
              <view className="row">
                <text className="hint grow">{lang}</text>
                <Button label="Copy code" click={() => copy(code)} />
              </view>
              <text className="mono" text-selection={true}>
                {code
                  .split(
                    /(\b(?:const|let|function|return|def|class|if|else|import|from|true|false)\b)/g,
                  )
                  .map((token, j) => (
                    <text key={j} className={j % 2 ? 'accent' : 'mono'}>
                      {token}
                    </text>
                  ))}
              </text>
            </view>
          );
        }
        return part
          .trim()
          .split('\n')
          .map((line, j) => (
            <text
              key={i + '-' + j}
              className={/^#+ /.test(line) ? 'heading' : 'body'}
              text-selection={true}
            >
              {line
                .replace(/^#+ /, '')
                .replace(/^[-*] /, '• ')
                .split(/(\*\*.*?\*\*|`[^`]+`)/g)
                .map((s, k) => (
                  <text key={k} className={k % 2 ? (s.startsWith('`') ? 'accent' : 'strong') : ''}>
                    {k % 2 ? s.slice(s.startsWith('`') ? 1 : 2, s.startsWith('`') ? -1 : -2) : s}
                  </text>
                ))}
            </text>
          ));
      })}
    </view>
  );
}

function blank(destination: string): Thread {
  return { id: uid(), updated: Date.now(), destination, turns: [], draft: { text: '' } };
}
function glyph(id: string): Glyph {
  if (id === 'pi') return 'pi';
  if (id.startsWith('cloud/')) return 'cloud';
  return id === 'dot' || id === 'muse' ? id : 'local';
}
function ConversationTools({
  thread,
  busy,
  rename,
  copy,
  remove,
  archive,
  close,
  ink,
}: {
  thread: Thread;
  busy: boolean;
  rename: (name: string) => void;
  copy: () => void;
  remove: () => void;
  archive: () => void;
  close: () => void;
  ink: string;
}) {
  const [mode, change] = useState('menu');
  const [name, edit] = useState(titleFor(thread).slice(0, 100));
  const item = (glyph: Glyph, label: string, tap: () => void) => (
    <view
      className="row threadAction"
      accessibility-role="button"
      accessibility-label={label}
      bindtap={tap}
    >
      <Icon name={glyph} color={ink} size={16} />
      <text className="label">{label}</text>
    </view>
  );
  return (
    <view className="column">
      <view className="row threadTools reveal">
        {mode === 'rename' ? (
          <>
            <NativeInput
              className="grow portInput"
              default-value={name}
              maxlength={100}
              accessibility-label="Conversation title"
              bindinput={(e) => edit(e.detail.value)}
            />
            <Button label="Cancel" click={close} />
            <Button label="Save" kind="primary" click={() => rename(name.trim())} />
          </>
        ) : mode === 'delete' ? (
          <>
            <text className="label grow">Delete this chat and its draft from this PC?</text>
            <Button label="Cancel" click={close} />
            {!busy && <Button label="Delete" kind="danger" click={remove} />}
          </>
        ) : (
          <>
            {item('edit', 'Rename', () => change('rename'))}
            {!!thread.turns.length && item('copy', 'Copy chat', copy)}
            {!busy && item('books', thread.archived ? 'Restore' : 'Archive', archive)}
            {!busy && item('trash', 'Delete', () => change('delete'))}
            <view className="grow" />
            <view
              className="control"
              accessibility-role="button"
              accessibility-label="Close chat actions"
              bindtap={close}
            >
              <Icon name="close" color={ink} size={16} />
            </view>
          </>
        )}
      </view>
    </view>
  );
}
function WindowControls({ ink, width }: { ink: string; width: number }) {
  const [maximized, setMaximized] = useState(false);
  const poll = useRef(0);
  async function action(method: string) {
    const sequence = ++poll.current;
    try {
      const result = await call('window.' + method);
      if (sequence === poll.current && typeof result.maximized === 'boolean')
        setMaximized(result.maximized);
    } catch {
      /* The bridge can close before the window replies. */
    }
  }
  useEffect(() => {
    void action('state');
  }, [width]);
  return (
    <view className="row captions">
      {(
        [
          ['minimize', 'Minimize', 'minimize'],
          [
            'toggleMaximize',
            maximized ? 'Restore' : 'Maximize',
            maximized ? 'restore' : 'maximize',
          ],
          ['close', 'Close', 'close'],
        ] as const
      ).map(([method, label, name]) => (
        <view
          key={method}
          accessibility-role="button"
          accessibility-label={label}
          className={'captionButton ' + method}
          bindtap={() => void action(method)}
        >
          <Icon name={name} color={ink} size={16} />
        </view>
      ))}
    </view>
  );
}
function MailSetup({
  config,
  change,
}: {
  config?: MailSettings;
  change: (v?: MailSettings) => void;
}) {
  const form = useRef({ owner: '', dot: '', muse: '', password: '' });
  const [error, setError] = useState(''),
    [pending, setPending] = useState(false),
    [key, clear] = useState(0);
  const fields = [
    ['owner', 'Gmail or Workspace address', 'you@gmail.com'],
    ['dot', 'Dot address', 'your-dot@dotmail.com'],
    ['muse', 'Muse address', 'your-agent@muse.ai'],
    ['password', 'Google app password', '16 characters · session only'],
  ] as const;
  async function connect() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const result = await call(
        config ? 'mail.disconnect' : 'mail.connect',
        config ? {} : { ...form.current },
      );
      if (result.error) setError(result.error);
      else change(result.config);
    } catch {
      setError('Connection failed. Check your network and retry.');
    } finally {
      form.current.password = '';
      clear((k) => k + 1);
      setPending(false);
    }
  }
  return (
    <view className="mailSetup">
      <text className="heading">Gmail delivery</text>
      <text className="sub">
        Use the Gmail address that owns your Dot or is verified in Muse. Add one or both personal
        agent addresses. Messages and replies also appear in Gmail.
      </text>
      {config ? (
        <view>
          <text className="body">{config.owner}</text>
          <text className="hint">
            Mailbox connected for this session. Agent replies confirm delivery.
          </text>
        </view>
      ) : (
        <view>
          {fields.map(([id, label, placeholder]) => (
            <view key={id}>
              <text className="mailLabel">{label}</text>
              <NativeInput
                key={id === 'password' ? String(key) : id}
                type={id === 'password' ? 'password' : 'text'}
                className="mailInput"
                disabled={pending}
                placeholder={placeholder}
                accessibility-label={label}
                maxlength={id === 'password' ? 24 : 254}
                default-value={form.current[id]}
                bindinput={(e) => {
                  form.current[id] = e.detail.value;
                }}
              />
            </view>
          ))}
          <text className="hint">
            Use an app password created in Google Account security with 2-Step Verification. Never
            enter your normal password. This grants mailbox access. Agent Desktop checks for
            matching replies in Inbox and keeps the password in memory until disconnect or exit.
          </text>
        </view>
      )}
      {!!error && <text className="error">{error}</text>}
      <view className="row">
        <Button
          label={pending ? 'Checking…' : config ? 'Disconnect Gmail' : 'Connect Gmail'}
          kind="primary"
          click={() => void connect()}
        />
      </view>
    </view>
  );
}

export function Chat() {
  const rows = useRef<Thread[]>([]),
    jobs = useRef(new Map<Answer, string>());
  const [rag, setRag] = useState(false),
    [cloud, setCloud] = useState<CloudState>({ agents: [] });
  function toggleRag() {
    setRag(!rag);
    void call('rag.setting', { enabled: !rag }).catch(() => {
      setRag(rag);
      notify('Could not save retrieval setting.');
    });
  }
  const models = useModels(call);
  const locals = models.data?.agents ?? [];
  const [picker, showPicker] = useState(false);
  const [expanded, expand] = useState(false);
  const [actions, showActions] = useState(false);
  const [motion, animate] = useState(false);
  const [page, navigate] = useState('Models');
  const [loaded, ready] = useState(false),
    [active, activate] = useState<Thread>(() => blank('pi'));
  const [width, setWidth] = useState(0);
  const [welcomeHeight, setWelcomeHeight] = useState(240);
  const [dark, theme] = useState(true),
    [collapsed, collapse] = useState(false),
    [settings, setSettings] = useState(false);
  const [library, showLibrary] = useState(false),
    [editor, setEditor] = useState<Entry>();
  const [cloudPage, showCloud] = useState(false);
  function panel(value: boolean, cloudOnly = false, section = 'Accounts') {
    if (value) silence();
    expand(false);
    showPicker(false);
    showActions(false);
    navigate(section);
    showCloud(value && cloudOnly);
    showLibrary(false);
    setSettings(value);
  }
  function browse() {
    silence();
    expand(false);
    showActions(false);
    showPicker(false);
    showCloud(false);
    setSettings(false);
    showLibrary(true);
    focus(false);
  }
  function addToDraft(item: Entry) {
    if (!loaded || !agent || active.archived) return 'Open a writable chat first.';
    const result = prepareDraft(item, draft);
    if (!result.draft) return result.error;
    active.draft = result.draft;
    remember(active);
    reset((n) => n + 1);
    showLibrary(false);
    notify(
      item.kind === 'note'
        ? 'Note attached. Add a message before sending.'
        : 'Prompt inserted. Review it before sending.',
    );
    return '';
  }
  const [archived, showArchived] = useState(false);
  const [confirmTools, askTools] = useState(false);
  const [query, search] = useState(''),
    [notice, notify] = useState(''),
    [focused, focus] = useState(false),
    [, refresh] = useState(0),
    [seed, reset] = useState(0);
  const [presence, status] = useState<Record<string, string>>({}),
    [checking, check] = useState(false);
  const [saveState, saved] = useState('');
  const generation = useRef(0);
  const last = useRef<Record<string, Thread>>({});
  const agents = [...personal, ...locals, ...cloud.agents];
  const harness = locals.find((a) => a.id === 'pi');
  const dest = destination(active);
  const agent = agents.find((a) => a.id === dest);
  const draft = (active.draft ??= { text: '' });
  const busy = active.turns.some((t) => t.answers.some((a) => a.running));
  const [mailbox, setMailbox] = useState<MailSettings>();
  const recipient = dest === 'dot' ? mailbox?.dot : dest === 'muse' ? mailbox?.muse : undefined;
  const syncing = useRef(false);
  const cursor = useRef(0);
  async function checkMail(manual = false) {
    if (!mailbox || syncing.current) return;
    const pending = rows.current
      .flatMap((t) => t.turns.flatMap((v) => v.answers))
      .filter(
        (a) =>
          a.receipt &&
          !a.text &&
          a.receipt.owner === mailbox.owner &&
          a.receipt.to === (a.agent.id === 'dot' ? mailbox.dot : mailbox.muse),
      );
    if (!pending.length) return;
    syncing.current = true;
    const batch = [...pending.slice(cursor.current), ...pending.slice(0, cursor.current)].slice(
      0,
      12,
    );
    cursor.current = (cursor.current + batch.length) % pending.length;
    try {
      const result = await call('mail.check', { receipts: batch.map((a) => a.receipt) });
      if (result.error) {
        notify(result.error);
        return;
      }
      for (const a of batch) {
        const found = result.replies.find((r: { id: string }) => r.id === a.receipt?.id);
        if (found && a.receipt) {
          a.text = found.text;
          a.receipt.replyId = found.replyId;
        }
      }
      if (result.replies.length) save();
      else if (manual) notify('No matching reply yet.');
    } catch {
      notify('Gmail check failed. Try again.');
    } finally {
      syncing.current = false;
    }
  }
  useEffect(() => {
    if (!mailbox || !loaded) return;
    void checkMail();
    const timer = setInterval(() => void checkMail(), 30000);
    return () => clearInterval(timer);
  }, [mailbox, loaded]);
  async function sendMail() {
    expand(false);
    if (
      !agent ||
      !recipient ||
      !mailbox ||
      busy ||
      !loaded ||
      !draft.text.trim() ||
      active.draft !== draft ||
      active.turns.some((t) => t.answers.some((a) => a.running))
    )
      return;
    const answer: Answer = { agent, text: '', running: true };
    const prior = active.turns.at(-1)?.answers[0]?.receipt;
    const turn = { prompt: draft.text.trim(), file: draft.file, answers: [answer] };
    active.turns.push(turn);
    silence();
    active.draft = { text: '' };
    reset((n) => n + 1);
    remember(active);
    try {
      const result = await call('mail.send', {
        id: uid(),
        agent: dest,
        to: recipient,
        owner: mailbox.owner,
        prompt: turn.prompt,
        file: turn.file,
        prior,
      });
      if (result.error) answer.error = result.error;
      else answer.receipt = result.receipt;
    } catch {
      answer.error = 'Delivery unconfirmed. Check Gmail Sent before trying again.';
    } finally {
      answer.running = false;
      save();
    }
  }

  const ink = dark ? '#e5e5e5' : '#39403d';
  const muse = dest === 'muse';
  const accent = dark ? '#a4caff' : muse ? '#72557e' : '#356958';
  const update = () => refresh((n) => n + 1);
  function detect() {
    check(true);
    call('detect')
      .then(status)
      .catch(() => status({ dot: 'unknown', muse: 'unknown' }))
      .finally(() => check(false));
  }
  useEffect(() => {
    detect();
    void call('mail.status')
      .then((r) => setMailbox(r.config))
      .catch(() => {});
    call('load')
      .then((result) => {
        const { history, paper, retrieval, hub } = result;
        animate(result.motion !== false);
        setRag(!!retrieval);
        setCloud(hub ?? { agents: [] });
        notify('');
        theme(!paper);
        const restored: Thread[] = JSON.parse(history);
        for (const t of restored)
          for (const turn of t.turns)
            for (const a of turn.answers)
              if (a.running) {
                a.running = false;
                a.error = 'Interrupted';
              }
        rows.current = restored;
        models.load(result);
        activate(latestFor(restored, 'pi') ?? blank('pi'));
        ready(true);
      })
      .catch(() => notify('Unable to load saved drafts. Restart to retry.'));
  }, []);
  function save() {
    if (!loaded) return;
    const seq = ++generation.current;
    saved('Saving…');
    void call('save', { history: JSON.stringify(rows.current) })
      .then(() => {
        if (generation.current === seq) saved('Saved on this PC');
      })
      .catch(() => {
        if (generation.current === seq) saved('Save failed · edit to retry');
      });
    update();
  }
  function remember(t: Thread) {
    t.updated = Date.now();
    const rest = rows.current.filter((r) => r.id !== t.id);
    rows.current = t.turns.length || t.draft?.text.trim() || t.draft?.file ? [t, ...rest] : rest;
    save();
  }
  const [speech, setSpeech] = useState('');
  const recording = useRef('');
  function silence() {
    if (!recording.current) return;
    recording.current = '';
    setSpeech('');
    void call('voice.stop').catch(() => notify('Unable to stop voice.'));
  }
  async function talk(text?: string) {
    if (recording.current) return;
    const token = uid();
    recording.current = token;
    setSpeech(text ? 'Reading aloud' : 'Listening');
    notify('');
    try {
      const result = await call(text ? 'voice.speak' : 'voice.listen', text ? { text } : {});
      if (recording.current !== token) return;
      if (result.error) notify(result.error);
      else if (!text && result.transcript && active.draft === draft && !active.archived) {
        const next = [draft.text.trimEnd(), result.transcript].filter(Boolean).join(' ');
        if (next.length <= 24000) fill(next);
        else notify('Draft full. Dictation: ' + result.transcript);
      }
    } catch {
      notify('Windows speech unavailable.');
    } finally {
      if (recording.current === token) {
        recording.current = '';
        setSpeech('');
      }
    }
  }
  function open(t: Thread) {
    silence();
    if (!active.archived) last.current[dest] = active;
    askTools(false);
    showArchived(!!t.archived);
    activate(t);
    panel(false);
    notify('');
    focus(false);
    reset((n) => n + 1);
    saved('');
  }
  function choose(id: string) {
    if (id === dest) {
      panel(false);
      return;
    }
    open(last.current[id] ?? latestFor(rows.current, id) ?? blank(id));
  }
  function archiveConversation() {
    if (active.turns.some((t) => t.answers.some((a) => a.running))) return;
    active.archived = !active.archived;
    if (active.archived) {
      open(latestFor(rows.current, dest) ?? blank(agent?.id ?? 'pi'));
      delete last.current[dest];
    } else open(active);
    save();
  }
  function branch(index: number, edit: boolean) {
    const next = branchThread(active, index, edit, uid());
    open(next);
    remember(next);
    notify(
      edit
        ? 'Edit your message below. The original chat is unchanged.'
        : 'Branched into a new chat.',
    );
  }
  function removeConversation() {
    if (busy || active.turns.some((t) => t.answers.some((a) => a.running))) return;
    rows.current = rows.current.filter((t) => t.id !== active.id);
    // open() normally caches the outgoing thread. A deleted thread must never be restored.
    open(latestFor(rows.current, dest) ?? blank(agent?.id ?? 'pi'));
    delete last.current[dest];
    save();
  }
  function copy(text: string) {
    void call('copy', { text })
      .then(() => notify('Copied'))
      .catch(() => notify('Copy failed'));
  }
  function fill(text: string) {
    if (active.archived) return;
    expand(false);
    draft.text = text;
    reset((n) => n + 1);
    remember(active);
  }
  async function attach() {
    try {
      const result = await call('attach');
      if (
        result.file?.image &&
        (agent?.cloud || (agent?.local && (agent.id === 'pi' || agent.provider !== 'ollama')))
      ) {
        notify('Choose a text file for this agent.');
        return;
      }
      if (result.file && active.draft === draft && !active.archived) {
        draft.file = result.file;
        remember(active);
      }
      if (result.error) notify(result.error);
    } catch {
      notify('Unable to attach file.');
    }
  }
  async function generate(thread: Thread, answer: Answer, shared: boolean, previous?: Answer) {
    const job = uid();
    jobs.current.set(answer, job);
    try {
      const messages = context(thread.turns, answer.agent, shared);
      const start = await call('start', {
        id: job,
        rag: rag && answer.agent.local,
        agentMode: thread.agentMode === true,
        agent: answer.agent.id,
        messages: JSON.stringify(messages),
      });
      if (start.error) {
        answer.error = start.error;
        return;
      }
      let lastStatus = '';
      while (answer.running) {
        await new Promise((resolve) => setTimeout(resolve, 110));
        const part = await call('poll', { id: job });
        const status = JSON.stringify([
          part.run,
          part.links,
          part.sources,
          part.files,
          part.created,
        ]);
        if (part.running && part.text === answer.text && status === lastStatus) continue;
        lastStatus = status;
        answer.text = part.text ?? answer.text;
        if (part.agent) answer.agent = part.agent;
        answer.run = part.run;
        answer.sources = part.sources;
        answer.files = part.files;
        answer.created = part.created;
        answer.links = part.links;
        answer.error = part.error;
        answer.running = !!part.running;
        update();
      }
    } catch {
      answer.error = 'Desktop connection interrupted.';
      void call('stop', { id: job }).catch(() => {});
    } finally {
      answer.running = false;
      jobs.current.delete(answer);
      if (previous && answer.error) {
        const reason = answer.error;
        Object.assign(answer, previous, {
          created: answer.created?.length ? answer.created : previous.created,
          error: undefined,
          retryNotice: 'Previous reply kept. ' + reason,
        });
      }
      save();
    }
  }
  function send() {
    expand(false);
    askTools(false);
    if (agent?.id === 'pi' && agent.note) {
      notify(agent.note);
      return;
    }
    if (
      !loaded ||
      (!agent?.local && !agent?.cloud) ||
      busy ||
      active.draft !== draft ||
      !draft.text.trim() ||
      active.turns.some((t) => t.answers.some((a) => a.running))
    )
      return;
    const answer = { agent, text: '', running: true };
    active.turns.push({ prompt: draft.text.trim(), file: draft.file, answers: [answer] });
    silence();
    active.draft = { text: '' };
    reset((n) => n + 1);
    remember(active);
    void generate(active, answer, false);
  }
  function stop() {
    const a = active.turns.at(-1)?.answers[0],
      job = a && jobs.current.get(a);
    if (job) void call('stop', { id: job }).catch(() => notify('Unable to stop reply.'));
  }
  useEffect(() => {
    if (!active.turns.length || settings || library) return;
    const timer = setTimeout(
      () =>
        lynx
          .createSelectorQuery()
          .select('#history')
          .invoke({ method: 'scrollTo', params: { index: active.turns.length, smooth: false } })
          .exec(),
      60,
    );
    return () => clearTimeout(timer);
  }, [active.id, active.turns.length, busy, settings, library]);
  const matches = rows.current.filter(
    (t) =>
      !!t.archived === archived &&
      [
        titleFor(t),
        t.draft?.text,
        ...t.turns.flatMap((v) => [v.prompt, ...v.answers.map((a) => a.text)]),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const state = (id: string) =>
    checking
      ? 'Checking desktop…'
      : ((
          {
            running: 'App running',
            installed: 'App installed',
            missing: 'App not detected',
            unknown: 'Detection unavailable',
          } as Record<string, string>
        )[presence[id]] ?? 'Checking desktop…');
  const control = (name: Glyph, label: string, click: () => void, color = ink) => (
    <view
      className="control"
      accessibility-role="button"
      accessibility-label={label}
      bindtap={click}
    >
      <Icon name={name} color={color} />
    </view>
  );
  const isSaved = rows.current.some((t) => t.id === active.id);
  const writing = !!draft.text.trim() || !!draft.file;
  const info = agent?.cloud
    ? 'Agent Cloud · ' + agent.name + ' · ' + agent.model
    : agent?.local
      ? (agent.id === 'pi' ? 'PiHarness · ' : 'Local · ') +
        agent.model +
        (rag ? ' · Knowledge on' : '')
      : agent
        ? recipient
          ? 'Via Gmail · ' + recipient
          : state(dest) + ' · Drafts stay on this PC'
        : 'Saved conversation';
  return (
    <view
      className={'chat ' + (motion ? 'motionOn ' : '') + (dark ? 'dark' : muse ? 'violet' : '')}
    >
      {!collapsed && (
        <view className="rail">
          <view className="row brand">
            <title-bar-view moveable={true} className="row dragTitle grow">
              <Icon name="brand" color={dark ? '#90bafa' : '#b7e7d8'} size={26} />
              <text className="wordmark grow">Agent Desktop</text>
            </title-bar-view>
            {control('sidebar', 'Hide history', () => collapse(true), '#c3c9c4')}
          </view>
          <view
            className="row new"
            accessibility-role="button"
            accessibility-label="New chat"
            bindtap={() => open(blank(agent?.id ?? 'pi'))}
          >
            <Icon name="pen" color={dark ? '#f5f5f5' : '#273534'} />
            <text className="newLabel">New chat</text>
          </view>
          <view className="row libraryLink" accessibility-role="button" accessibility-label="Quick Question"
            bindtap={() => call('companion.open').catch(() => notify('Quick Question needs the Windows desktop build.'))}>
            <Icon name="quick" color="#dedede" />
            <text className="rowTitle grow">Quick Question</text>
          </view>
          <view
            className={'row libraryLink ' + (library ? 'chosen' : '')}
            accessibility-role="button"
            accessibility-label="Knowledge base"
            bindtap={browse}
          >
            <Icon name="books" color={dark ? '#dedede' : '#f3efe3'} />
            <text className="rowTitle">Knowledge base</text>
          </view>
          <view
            className={'row libraryLink ' + (cloudPage ? 'chosen' : '')}
            accessibility-role="button"
            accessibility-label="Agent cloud"
            bindtap={() => panel(true, true)}
          >
            <Icon name="cloud" color="#dedede" />
            <text className="rowTitle">Agent Cloud</text>
          </view>
          <view
            className={
              'row libraryLink ' + (settings && !cloudPage && page === 'Models' ? 'chosen' : '')
            }
            accessibility-role="button"
            accessibility-label="Local models"
            bindtap={() => panel(true, false, 'Models')}
          >
            <Icon name="layers" color="#dedede" />
            <text className="rowTitle grow">Local models</text>
            {models.transfer?.phase === 'running' ? (
              <Activity />
            ) : locals.length > 1 ? (
              <text className="rowHint">{locals.length - 1}</text>
            ) : null}
          </view>
          {(archived || rows.current.some((t) => t.archived)) && (
            <view
              className="row libraryLink"
              accessibility-role="button"
              accessibility-label={archived ? 'Back to history' : 'View archive'}
              bindtap={() => showArchived(!archived)}
            >
              <Icon name="books" color="#dedede" />
              <text className="rowTitle">{archived ? 'Back to history' : 'Archived chats'}</text>
            </view>
          )}
          <SearchField
            rail
            value={query}
            change={search}
            color={dark ? '#bcbcbc' : '#adbace'}
            label={archived ? 'Search archive' : 'Search history'}
          />
          <scroll-view className="grow" scroll-orientation="vertical">
            {['Pinned', 'Today', 'Earlier'].map((group) => {
              const list = matches.filter(
                (t) =>
                  (t.pinned
                    ? 'Pinned'
                    : new Date(t.updated).toDateString() === new Date().toDateString()
                      ? 'Today'
                      : 'Earlier') === group,
              );
              return list.length ? (
                <view key={group}>
                  <text className="section">{group}</text>
                  {list.map((t) => (
                    <view
                      key={t.id}
                      className={
                        'row historyRow ' +
                        (active.id === t.id && !settings && !library ? 'chosen' : '')
                      }
                      bindtap={() => open(t)}
                    >
                      <Icon
                        name={glyph(destination(t))}
                        color={
                          dark
                            ? active.id === t.id && !settings && !library
                              ? accent
                              : '#c4c4c4'
                            : destination(t) === 'muse'
                              ? '#d9bce9'
                              : '#a3d8c6'
                        }
                      />
                      <view className="grow">
                        <text className="rowTitle" text-maxline="1">
                          {titleFor(t)}
                        </text>
                        <text className="rowHint">
                          {agents.find((a) => a.id === destination(t))?.name ?? 'Archive'}
                          {t.draft?.text || t.draft?.file ? '  ·  Draft' : ''}
                        </text>
                      </view>
                    </view>
                  ))}
                </view>
              ) : null;
            })}
            {!matches.length && (
              <view className="zero">
                <text className="section">{query ? 'No matches' : 'History'}</text>
                <text className="emptyHint">
                  {query
                    ? 'Try a different search.'
                    : 'Your drafts and conversations will appear here.'}
                </text>
              </view>
            )}
          </scroll-view>
          <view
            className={
              'row railFoot ' + (settings && !cloudPage && page !== 'Models' ? 'chosen' : '')
            }
            accessibility-role="button"
            accessibility-label="Accounts and settings"
            bindtap={() => {
              panel(!settings || cloudPage || page === 'Models');
              if (!settings || cloudPage || page === 'Models') detect();
            }}
          >
            <Icon name="accounts" />
            <text className="rowTitle grow">Accounts & settings</text>
          </view>
        </view>
      )}
      <view className={width < 700 ? 'main grow narrow' : 'main grow'}>
        <view className="row top" bindlayoutchange={(event) => setWidth(event.detail.width)}>
          {collapsed && control('sidebar', 'Show history', () => collapse(false))}
          {(library || settings) && (
            <view
              className="row backToChat"
              accessibility-role="button"
              accessibility-label="Back to chat"
              bindtap={() => panel(false)}
            >
              <Icon name="back" color={ink} size={18} />
              <text className="label">Back to chat</text>
            </view>
          )}
          <title-bar-view className="row dragTitle grow" moveable={true}>
            {!library && !settings && (
              <text className="barTitle grow" text-maxline="1">
                {active.turns.length || active.title ? titleFor(active) : (agent?.name ?? 'Agent Desktop')}
              </text>
            )}
          </title-bar-view>
          {isSaved &&
            !library &&
            !settings &&
            control(
              active.pinned ? 'pinned' : 'pin',
              active.pinned ? 'Unpin' : 'Pin',
              () => {
                active.pinned = !active.pinned;
                save();
              },
              active.pinned ? accent : ink,
            )}
          {isSaved &&
            !settings &&
            !library &&
            control('more', 'Chat actions', () => {
              expand(false);
              showPicker(false);
              showActions(!actions);
            })}
          {collapsed && control('pen', 'New chat', () => open(blank(agent?.id ?? 'pi')))}
          {control(dark ? 'sun' : 'moon', dark ? 'Light paper' : 'Charcoal and blue', () => {
            theme(!dark);
            void call('theme', { paper: dark }).catch(() => notify('Theme could not be saved.'));
          })}
          {collapsed && !library && control('books', 'Knowledge base', browse)}
          {collapsed && !settings && control('accounts', 'Accounts and settings', () => {
            panel(true);
            detect();
          })}
          <WindowControls ink={ink} width={width} />
        </view>
        {actions && isSaved && !library && !settings && (
          <ConversationTools
            thread={active}
            busy={busy}
            ink={ink}
            key={active.id}
            close={() => showActions(false)}
            remove={removeConversation}
            archive={archiveConversation}
            copy={() => {
              copy(transcript(active));
              showActions(false);
            }}
            rename={(name) => {
              active.title = name || undefined;
              save();
              showActions(false);
            }}
          />
        )}
        {library ? (
          <Library
            rag={rag}
            toggle={toggleRag}
            edit={editor}
            setEdit={setEditor}
            addToDraft={addToDraft}
            dark={dark}
          />
        ) : cloudPage ? (
          <scroll-view className="grow" scroll-orientation="vertical">
            <view className="column preferences">
              <view className="row">
                <Icon name="cloud" size={30} color={accent} />
                <text className="hero grow">Agent Cloud</text>
              </view>
              <text className="sub">Create a coding workspace or pick up a task on your hub.</text>
              <CloudPanel standalone state={cloud} change={setCloud} choose={choose} />
            </view>
          </scroll-view>
        ) : settings ? (
          <>
            <view className="column settingsNav">
              <view className="row settingsTabs">
                {['Models', 'Preferences', 'Accounts'].map((name) => (
                  <view
                    key={name}
                    className={'row settingsTab grow ' + (page === name ? 'selected' : '')}
                    bindtap={() => navigate(name)}
                    accessibility-role="button"
                    accessibility-label={name + (page === name ? ', selected' : '')}
                  >
                    <text className="label">{name}</text>
                  </view>
                ))}
              </view>
            </view>
            <scroll-view key={page} className="grow" scroll-orientation="vertical">
              <view className="column settingsContent">
                {page === 'Models' ? (
                  <ModelPanel models={models} choose={choose} compact={width < 700} accent={accent} />
                ) : page === 'Preferences' ? (
                  <>
                    <Preferences
                      models={models}
                      motion={motion}
                      toggle={() => {
                        void call('motion', { enabled: !motion })
                          .then(() => animate(!motion))
                          .catch(() => notify('Could not save motion preference.'));
                      }}
                    />
                    <Retrieval enabled={rag} toggle={toggleRag} />
                  </>
                ) : (
                  <view className="reveal">
                    <view className="row">
                      <text className="hero grow">Your agents</text>
                      <Button
                        label={checking ? 'Checking…' : 'Check again'}
                        click={() => {
                          if (!checking) detect();
                        }}
                      />
                    </view>
                    <text className="sub">
                      Desktop detection shows which apps are installed. To message a personal agent,
                      connect its email address below.
                    </text>
                    {personal.map((a) => (
                      <view className="row setting" key={a.id}>
                        <Icon name={glyph(a.id)} color={ink} />
                        <view className="grow">
                          <text className="heading">
                            {a.name} · {a.model}
                          </text>
                          <text className="hint">
                            {state(a.id)} ·{' '}
                            {(a.id === 'dot' ? mailbox?.dot : mailbox?.muse) || 'Email not set up'}
                          </text>
                        </view>
                        <Button label="Open desk" click={() => choose(a.id)} />
                      </view>
                    ))}
                    <MailSetup config={mailbox} change={setMailbox} />
                    <CloudPanel state={cloud} change={setCloud} choose={choose} />
                    <text className="heading headingGap">Privacy</text>
                    <text className="sub">
                      Drafts, attachments and history stay in a plain text file on this PC. Switching
                      agents keeps their drafts separate. Send emails the current message and its
                      attachment to the displayed agent. A short instruction requests a reply by
                      email.
                    </text>
                  </view>
                )}
              </view>
            </scroll-view>
          </>
        ) : (
          <>
            {active.archived && (
              <view className="row">
                <text className="hint grow">Archived chat</text>
                <Button label="Restore" click={archiveConversation} />
              </view>
            )}
            {active.turns.length || active.archived ? (
              <scroll-view className="grow" id="history" scroll-orientation="vertical">
                {active.turns.map((turn, i) => (
                  <view className="column turn" key={i}>
                    <view className="bubble">
                      {turn.file && <text className="hint">{turn.file.name}</text>}
                      <text className="body" text-selection={true}>
                        {turn.prompt}
                      </text>
                    </view>
                    {agent && !active.archived && (
                      <view className="end">
                        {control('copy', 'Copy message', () => copy(turn.prompt))}
                        {agent.local &&
                        turn.answers.some((a) => a.agent.local && a.agent.id === dest) ? (
                          <Button label="Edit in branch" click={() => branch(i, true)} />
                        ) : (
                          control('edit', 'Edit as new', () => {
                            draft.file = turn.file;
                            fill(turn.prompt);
                          })
                        )}
                      </view>
                    )}
                    {turn.answers.map((a) => (
                      <view key={a.agent.id} className="answer reveal">
                        <view className="row">
                          <Icon
                            name={glyph(a.agent.id)}
                            color={accent}
                            size={a.agent.id === 'pi' ? 26 : 20}
                          />
                          <text className="heading">{a.agent.name}</text>
                          {a.agent.id === 'pi' && (
                            <text className="hint grow" text-maxline="1">
                              {displayModel(a.agent.provider, a.agent.model)}
                              {!a.running && a.run?.elapsedMs
                                ? ' · ' + (a.run.elapsedMs / 1000).toFixed(1) + ' s'
                                : ''}
                              {!a.running && a.run?.usage
                                ? ' · ' +
                                  a.run.usage.input +
                                  ' in / ' +
                                  a.run.usage.output +
                                  ' out tokens'
                                : ''}
                            </text>
                          )}
                        </view>
                        {!!a.run?.tools?.length && (
                          <text className="hint">Tools: {a.run.tools.join(' / ')}</text>
                        )}
                        {!!a.run?.omitted && (
                          <text className="hint">
                            {a.run.omitted} older {a.run.omitted === 1 ? 'turn' : 'turns'} left out
                            of this reply.
                          </text>
                        )}
                        {!!a.files?.length && (
                          <text className="hint">Read: {a.files.join(', ')}</text>
                        )}
                        {a.created?.map((file) => (
                          <text key={file} className="hint" text-selection={true}>
                            Created: {file}
                          </text>
                        ))}
                        {a.links?.map((link, index) => (
                          <view key={index} className="row">
                            <view className="grow">
                              <text className="label" text-maxline="1">
                                {link.title}
                              </text>
                              <text className="hint" text-selection={true} text-maxline="1">
                                {link.url}
                              </text>
                            </view>
                            {control('copy', 'Copy source URL', () => copy(link.url))}
                          </view>
                        ))}
                        {!!a.sources?.length && (
                          <text className="hint">Knowledge · {a.sources.join(' · ')}</text>
                        )}
                        {!!a.text && <Body value={a.text} copy={copy} />}
                        {!!a.retryNotice && <text className="hint">{a.retryNotice}</text>}
                        {!!a.error && <text className="error">{a.error}</text>}
                        {a.running && (
                          <view className="row">
                            <Activity />
                            <text className="hint">
                              {a.run?.phase ||
                                (a.agent.cloud
                                  ? 'Running in Agent Cloud…'
                                  : a.agent.local
                                    ? 'Writing…'
                                    : 'Sending via Gmail…')}
                            </text>
                          </view>
                        )}
                        {a.receipt && !a.text && (
                          <view className="row">
                            <text className="hint grow">
                              Sent to {a.receipt.to} · Waiting for reply
                            </text>
                            <Button
                              label={mailbox ? 'Check now' : 'Reconnect'}
                              click={() => (mailbox ? void checkMail(true) : panel(true))}
                            />
                          </view>
                        )}
                        {a.receipt && !!a.text && (
                          <text className="hint">Received by email from {a.receipt.to}</text>
                        )}
                        <view className="row">
                          {!!a.text && !a.running && !speech && (
                            <Button icon="speaker" iconColor={ink} label="Read aloud" click={() => void talk(a.text)} />
                          )}
                          {!!a.text && control('copy', 'Copy response', () => copy(a.text))}
                          {!!a.text &&
                            !a.running &&
                            control('bookmark', 'Save to knowledge base', () => {
                              if (editor) {
                                notify('Finish editing your library item first.');
                                return;
                              }
                              setEditor({
                                id: uid(),
                                kind: 'note',
                                title: titleFor(active).slice(0, 120),
                                body: a.text,
                              });
                              browse();
                            })}
                          {agent?.local &&
                            a.agent.local &&
                            a.agent.id === dest &&
                            !a.running &&
                            !a.error &&
                            !!a.text && <Button icon="branch" iconColor={ink} label="Branch" click={() => branch(i, false)} />}
                          {!busy &&
                            !active.archived &&
                            agent?.local &&
                            a.agent.id === dest &&
                            !a.created?.length &&
                            i === active.turns.length - 1 &&
                            control('retry', a.error ? 'Retry' : 'Regenerate', () => {
                              if (agent.id === 'pi' && agent.note) {
                                notify(agent.note);
                                return;
                              }
                              const previous = a.text && !a.error ? { ...a } : undefined;
                              a.agent = agent;
                              a.run = undefined;
                              a.sources = undefined;
                              a.files = undefined;
                              a.created = undefined;
                              a.links = undefined;
                              a.retryNotice = undefined;
                              a.text = '';
                              a.error = undefined;
                              a.running = true;
                              update();
                              void generate(active, a, false, previous);
                            })}
                        </view>
                      </view>
                    ))}
                  </view>
                ))}
                {active.archived && writing && (
                  <view className="column turn">
                    <text className="hint">Unsent draft</text>
                    <view className="bubble">
                      {draft.file && <text className="hint">{draft.file.name}</text>}
                      <text className="body" text-selection={true}>
                        {draft.text}
                      </text>
                    </view>
                  </view>
                )}
                <view className="spacer" />
              </scroll-view>
            ) : (
              <view
                className="grow welcome reveal"
                bindlayoutchange={(event) => setWelcomeHeight(event.detail.height)}
              >
                {welcomeHeight >= 130 && <DeskArt muse={muse} dark={dark} helios={dest === 'pi'} />}
                {welcomeHeight >= 66 && (
                  <text className={width < 620 ? 'hero compactHero' : 'hero'}>
                    {agent?.id === 'pi'
                      ? 'What shall we work on?'
                      : agent?.local
                        ? 'How can I help?'
                        : 'What can ' + (agent?.name ?? 'I') + ' help with?'}
                  </text>
                )}
              </view>
            )}
            <view className={'column dock ' + (!active.turns.length ? 'startDock' : '')}>
              {!!speech && (
                <view className="row">
                  <text className="hint grow">
                    {speech === 'Listening'
                      ? 'Listening for one phrase. Review the draft before sending.'
                      : 'Reading aloud on this PC'}
                  </text>
                  <Button label="Stop voice" click={silence} />
                </view>
              )}
              {!!notice && (
                <view className="row">
                  <text className="hint grow">{notice}</text>
                  <Button label="Dismiss" click={() => notify('')} />
                </view>
              )}
              {picker && agent?.id === 'pi' && (
                <QuickPicker
                  models={models}
                  close={() => showPicker(false)}
                  manage={() => panel(true, false, 'Models')}
                />
              )}
              {agent?.id === 'pi' && loaded && !active.archived && !busy && confirmTools && (
                <view className="row threadTools">
                  <text className="hint grow">
                    Allow planning and saved note search? Helios can also read text files in a
                    folder you choose for one turn. File creation and online queries require
                    confirmation. Windows context and Freefall tasks also ask before running.
                  </text>
                  <Button label="Cancel" click={() => askTools(false)} />
                  <Button
                    label="Enable"
                    kind="primary"
                    click={() => {
                      if (active.turns.some((t) => t.answers.some((a) => a.running))) return;
                      active.agentMode = true;
                      askTools(false);
                      remember(active);
                    }}
                  />
                </view>
              )}
              {active.archived ? null : agent ? (
                <view className={'composer ' + (focused ? 'focused' : '')}>
                  {draft.file && (
                    <view className="row">
                      <text className="hint grow" text-maxline="1">
                        {draft.file.name}
                      </text>
                      {control('close', 'Remove attachment', () => {
                        draft.file = undefined;
                        remember(active);
                      })}
                    </view>
                  )}
                  <NativeText
                    key={active.id + seed}
                    className="compose"
                    disabled={!loaded}
                    bindfocus={() => {
                      focus(true);
                      expand(false);
                      showPicker(false);
                    }}
                    bindblur={() => focus(false)}
                    style={{
                      height:
                        Math.min(
                          126,
                          46 +
                            21 *
                              (draft.text.split('\n').length -
                                1 +
                                Math.floor(draft.text.length / 78)),
                        ) + 'px',
                    }}
                    default-value={draft.text}
                    placeholder={
                      agent.cloud
                        ? 'Message ' + agent.name
                        : agent.local
                          ? agent.note
                            ? 'Write a draft for Helios…'
                            : agent.id === 'pi'
                              ? 'Message Helios…'
                              : 'Message ' + displayModel(agent.provider, agent.model)
                          : (recipient ? 'Message ' : 'Write a draft for ') + agent.name + '…'
                    }
                    maxlength={24000}
                    bindinput={(e) => {
                      if (active.draft !== draft || draft.text === e.detail.value) return;
                      draft.text = e.detail.value;
                      remember(active);
                    }}
                  />
                  <view className={width < 710 ? 'row tools compact' : 'row tools'}>
                    {control('attach', 'Attach file', () => void attach())}
                    <view className="row switcher">
                      <view
                        className="row tab activeAgent"
                        bindtap={() => {
                          showPicker(false);
                          showActions(false);
                          expand(!expanded);
                        }}
                        accessibility-role="button"
                        accessibility-label={
                          expanded ? 'Close agent choices' : 'Switch agent, ' + agent.name
                        }
                      >
                        <Icon
                          name={glyph(agent.id)}
                          size={agent.id === 'pi' ? 22 : 18}
                          color={accent}
                        />
                        <text className="tabLabel" text-maxline="1" style={{ maxWidth: '90px' }}>
                          {agent.name}
                        </text>
                        <Icon name={expanded ? 'close' : 'caret'} size={13} color={ink} />
                      </view>
                      {expanded && (
                        <view className="row agentChoices">
                          {[...(harness ? [harness] : []), ...personal]
                            .filter((a) => a.id !== dest)
                            .map((a) => (
                              <view
                                key={a.id}
                                className="row tab"
                                accessibility-role="button"
                                accessibility-label={'Switch to ' + a.name}
                                bindtap={() => choose(a.id)}
                              >
                                <Icon
                                  name={glyph(a.id)}
                                  size={a.id === 'pi' ? 22 : 17}
                                  color={ink}
                                />
                                <text className="tabLabel">{a.name}</text>
                              </view>
                            ))}
                        </view>
                      )}
                    </view>
                    {!speech && !expanded && loaded && (
                      <Button icon="microphone" iconColor={ink} label="Dictate" click={() => void talk()} />
                    )}
                    {width >= 710 && control('books', 'Add from knowledge base', browse)}
                    <view className="grow" />
                    {(!expanded || width >= 760) &&
                      width >= 650 &&
                      !!draft.text.trim() &&
                      control('copy', 'Copy draft', () => copy(draft.text))}
                    {agent.id === 'pi' && !!agent.note && !busy ? (
                      <view
                        className="row connect"
                        accessibility-role="button"
                        accessibility-label="Choose model"
                        bindtap={() => {
                          expand(false);
                          if (locals.length > 1) showPicker(!picker);
                          else panel(true, false, 'Models');
                        }}
                      >
                        <text className="connectLabel">Choose model</text>
                      </view>
                    ) : !agent.local && !agent.cloud && !recipient ? (
                      <view
                        className="row connect"
                        accessibility-role="button"
                        accessibility-label="Set up Gmail"
                        bindtap={() => panel(true)}
                      >
                        {width >= 710 && <Icon name="mail" size={18} color="#ffffff" />}
                        <text className="connectLabel">Set up Gmail</text>
                      </view>
                    ) : (
                      <view
                        className={
                          'sendAction ' +
                          ((busy ? !(agent.local || agent.cloud) : !loaded || !draft.text.trim())
                            ? 'inactive'
                            : '')
                        }
                        accessibility-role="button"
                        accessibility-label={
                          busy ? (agent.local || agent.cloud ? 'Stop' : 'Sending') : 'Send'
                        }
                        bindtap={() => {
                          if (agent.local || agent.cloud) busy ? stop() : send();
                          else if (!busy) void sendMail();
                        }}
                      >
                        <Icon
                          name={busy ? (agent.local || agent.cloud ? 'stop' : 'mail') : 'arrow'}
                          size={21}
                          color="#ffffff"
                        />
                      </view>
                    )}
                  </view>
                </view>
              ) : (
                <text className="sub">Archived conversation · Read only</text>
              )}
              {!active.archived && (
                <view className="row status">
                  {agent?.id === 'pi' ? (
                    <view
                      className={'row modelToggle ' + (picker ? 'selected' : '')}
                      style={{ maxWidth: width > 730 ? '44%' : '48%', flexShrink: 1 }}
                      accessibility-role="button"
                      accessibility-label="Pick Helios model"
                      bindtap={() => {
                        expand(false);
                        showActions(false);
                        showPicker(!picker);
                      }}
                    >
                      <view className={'dotStatus ' + (!agent.note ? 'connected' : '')} />
                      <text className="hint" text-maxline="1" style={{ flexShrink: 1 }}>
                        {agent.provider && runtimes[agent.provider].name} ·{' '}
                        {displayModel(agent.provider, agent.model)}
                      </text>
                      <Icon name="caret" color={ink} size={13} />
                    </view>
                  ) : (
                    <text className="hint grow" text-maxline="1" bindtap={() => panel(true)}>
                      {info}
                    </text>
                  )}
                  {agent?.id === 'pi' && !active.archived && (
                    <view
                      className={'row modelToggle ' + (active.agentMode ? 'selected' : '')}
                      accessibility-role="button"
                      accessibility-label={
                        active.agentMode ? 'Disable agent tools' : 'Enable agent tools'
                      }
                      bindtap={() => {
                        if (busy) return;
                        if (!active.agentMode) askTools(!confirmTools);
                        else {
                          active.agentMode = false;
                          remember(active);
                        }
                      }}
                    >
                      <text className="hint">{active.agentMode ? 'Agent on' : 'Agent off'}</text>
                    </view>
                  )}
                  {agent?.local && width > 730 && (
                    <view
                      className={'row modelToggle ' + (rag ? 'selected' : '')}
                      accessibility-role="button"
                      accessibility-label={
                        rag ? 'Turn off knowledge retrieval' : 'Set up knowledge retrieval'
                      }
                      bindtap={() => (rag ? toggleRag() : panel(true, false, 'Preferences'))}
                    >
                      <Icon name="books" size={14} color={rag ? accent : ink} />
                      <text className="hint">{rag ? 'Knowledge on' : 'Knowledge off'}</text>
                    </view>
                  )}
                  {agent?.id === 'pi' && <view className="grow" />}
                  <text className="hint" style={{ flexShrink: 1 }} text-maxline="1">
                    {saveState || (writing ? 'On this PC' : '')}
                  </text>
                </view>
              )}
            </view>
            {!active.archived && !active.turns.length && (
              <view className="welcomeSpace">
                {dest === 'pi' ? (
                  <view className="row starters">
                    {(
                      [
                        ['pen', 'Write', 'Help me draft '],
                        ['note', 'Summarize', 'Summarize the key points of '],
                        ['code', 'Code', 'Help me write code that '],
                        ['books', 'Plan', 'Help me plan the following task: '],
                      ] as const
                    ).map(([icon, label, prefix]) => (
                      <view
                        className="row starter"
                        key={label}
                        accessibility-role="button"
                        accessibility-label={label}
                        bindtap={() => {
                          const next = (draft.text ? draft.text + '\n' : '') + prefix;
                          if (next.length > 24000)
                            return notify('Shorten the draft to add a starter.');
                          fill(next);
                        }}
                      >
                        <Icon name={icon} color={accent} size={17} />
                        <text className="label">{label}</text>
                      </view>
                    ))}
                  </view>
                ) : (
                  <view className="row starters">
                    <view
                      className="row starter"
                      accessibility-role="button"
                      accessibility-label="Use knowledge"
                      bindtap={browse}
                    >
                      <Icon name="books" color={ink} size={18} />
                      <text className="label">Knowledge</text>
                    </view>
                    <view
                      className="row starter"
                      accessibility-role="button"
                      accessibility-label="Plan a task"
                      bindtap={() =>
                        draft.text.length > 23960
                          ? notify('Shorten the draft to add a starter.')
                          : fill(
                              (draft.text ? draft.text + '\n' : '') +
                                'Help me plan the following task: ',
                            )
                      }
                    >
                      <Icon name="pen" color={ink} size={18} />
                      <text className="label">Plan a task</text>
                    </view>
                    <view
                      className="row starter"
                      accessibility-role="button"
                      accessibility-label="Set up agents"
                      bindtap={() => panel(true)}
                    >
                      <Icon name="cloud" color={ink} size={18} />
                      <text className="label">Set up agents</text>
                    </view>
                  </view>
                )}
              </view>
            )}
          </>
        )}
      </view>
    </view>
  );
}
