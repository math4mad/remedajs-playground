import Prism from 'prismjs';
import 'prismjs/components/prism-typescript';
import { runCode, type LogEntry, type RunResult } from './evaluate';
import { inspect } from './inspect';
import { attachCodeIntelligence } from './autocomplete';
import { attachAssistant } from './assistant';

const AUTO_RUN_DELAY = 350;
const LANG_KEY = 'remeda-playground:playground-lang';
const CODE_KEY = 'remeda-playground:playground-code';

type PlaygroundLang = 'javascript' | 'typescript';

interface PlaygroundExample {
  id: string;
  name: string;
  lang: PlaygroundLang;
  code: string;
}

const examples: PlaygroundExample[] = [
  {
    id: 'js-async',
    name: 'Async / await',
    lang: 'javascript',
    code: `// Top-level await works, and console output is captured.
console.log('Fetching…');

const users = [
  { id: 1, name: 'Ada', admin: true },
  { id: 2, name: 'Grace', admin: false },
];

await new Promise((resolve) => setTimeout(resolve, 100));

const adminNames = users
  .filter((user) => user.admin)
  .map((user) => user.name);

console.log('admins:', adminNames);
adminNames`,
  },
  {
    id: 'js-generators',
    name: 'Generators & iterators',
    lang: 'javascript',
    code: `function* fibonacci() {
  let [a, b] = [0, 1];
  while (true) {
    yield a;
    [a, b] = [b, a + b];
  }
}

const first = (iterator, count) =>
  Array.from({ length: count }, () => iterator.next().value);

const fibs = first(fibonacci(), 10);

console.log(fibs);
fibs`,
  },
  {
    id: 'js-map-set',
    name: 'Map, Set & destructuring',
    lang: 'javascript',
    code: `const scores = new Map([
  ['ada', 98],
  ['grace', 91],
]);

const unique = new Set(['js', 'ts', 'js', 're', 'ts']);

const { ada, ...others } = Object.fromEntries(scores);

({ ada, others, unique: [...unique] })`,
  },
  {
    id: 'ts-generics',
    name: 'Interfaces & generics',
    lang: 'typescript',
    code: `// Types are erased before running — annotations never throw.
interface User {
  name: string;
  age: number;
}

function pick<T, K extends keyof T>(items: T[], key: K): T[K][] {
  return items.map((item) => item[key]);
}

const users: User[] = [
  { name: 'Ada', age: 36 },
  { name: 'Grace', age: 45 },
];

const names: string[] = pick(users, 'name');

names`,
  },
  {
    id: 'ts-enums',
    name: 'Enums & utility types',
    lang: 'typescript',
    code: `enum Role { Admin, Member, Guest }

interface Account {
  id: number;
  role: Role;
  email?: string;
}

type PublicAccount = Omit<Account, 'id'>;

const account: Account = { id: 7, role: Role.Admin, email: 'ada@example.com' };

const toPublic = ({ id, ...rest }: Account): PublicAccount => rest;

({ label: Role[account.role], public: toPublic(account) })`,
  },
  {
    id: 'ts-classes',
    name: 'Classes & accessors',
    lang: 'typescript',
    code: `class Stack<T> {
  #items: T[] = [];

  push(item: T): this {
    this.#items.push(item);
    return this;
  }

  pop(): T | undefined {
    return this.#items.pop();
  }

  get size(): number {
    return this.#items.length;
  }
}

const stack = new Stack<number>();
stack.push(1).push(2).push(3);

({ popped: stack.pop(), size: stack.size })`,
  },
];

function query<T extends Element>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`Missing element: ${selector}`);
  return node;
}

const editor = query<HTMLTextAreaElement>('#pgEditor');
const gutter = query<HTMLPreElement>('#pgGutter');
const highlightLayer = query<HTMLPreElement>('#pgHighlight');
const resultNode = query<HTMLPreElement>('#pgResult');
const resultDetails = query<HTMLDivElement>('#pgResultDetails');
const logsSection = query<HTMLElement>('#pgLogsSection');
const logsList = query<HTMLDivElement>('#pgLogs');
const timingNode = query<HTMLSpanElement>('#pgTiming');
const exampleSelect = query<HTMLSelectElement>('#pgExamples');
const runButton = query<HTMLButtonElement>('#pgRun');
const copyResultButton = query<HTMLButtonElement>('#pgCopyResult');
const languageTabs = query<HTMLDivElement>('#pgLanguageTabs');
const statusNode = query<HTMLSpanElement>('#status');
const statusDot = query<HTMLSpanElement>('#statusDot');

let autoRunTimer: number | undefined;
let runToken = 0;
let activeLang: PlaygroundLang = loadLang();

function isLang(value: string | null | undefined): value is PlaygroundLang {
  return value === 'javascript' || value === 'typescript';
}

function loadLang(): PlaygroundLang {
  try {
    const stored = localStorage.getItem(LANG_KEY);
    if (isLang(stored)) return stored;
  } catch {
    // Storage can be unavailable; fall back to JavaScript.
  }
  return 'javascript';
}

function codeKey(lang: PlaygroundLang): string {
  return `${CODE_KEY}:${lang}`;
}

function loadCode(lang: PlaygroundLang): string {
  try {
    const stored = localStorage.getItem(codeKey(lang));
    if (stored !== null) return stored;
  } catch {
    // Storage can be unavailable; use the starter snippet.
  }
  return lang === 'typescript' ? examples[3].code : examples[0].code;
}

function persistCode(): void {
  try {
    localStorage.setItem(codeKey(activeLang), editor.value);
  } catch {
    // Storage can be unavailable (private mode, disabled webview storage).
  }
}

function prismGrammar(lang: PlaygroundLang): Prism.Grammar {
  return lang === 'typescript' ? Prism.languages.typescript : Prism.languages.javascript;
}

/**
 * Boots the Playground view: wires the editor, language tabs, examples and
 * result rendering. Called once from main.ts on startup.
 */
export function initPlayground(): void {
  updateLangTabs();
  buildExampleOptions();

  editor.value = loadCode(activeLang);
  syncGutter();
  renderHighlight();

  editor.addEventListener('input', () => {
    syncGutter();
    renderHighlight();
    persistCode();
    scheduleRun();
  });

  editor.addEventListener('scroll', () => {
    gutter.scrollTop = editor.scrollTop;
    highlightLayer.scrollTop = editor.scrollTop;
    highlightLayer.scrollLeft = editor.scrollLeft;
  });

  editor.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      const { selectionStart, selectionEnd } = editor;
      editor.setRangeText('  ', selectionStart, selectionEnd, 'end');
      syncGutter();
      renderHighlight();
      persistCode();
      scheduleRun();
      return;
    }

    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void runNow();
    }
  });

  languageTabs.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-lang]');
    if (!button) return;
    const next = button.dataset.lang;
    if (isLang(next)) selectLang(next);
  });

  exampleSelect.addEventListener('change', () => {
    const example = examples.find(
      (candidate) => candidate.id === exampleSelect.value && candidate.lang === activeLang,
    );
    if (!example) return;

    editor.value = example.code;
    syncGutter();
    renderHighlight();
    persistCode();
    exampleSelect.value = '';
    editor.focus();
    void runNow();
  });

  runButton.addEventListener('click', () => {
    void runNow();
  });

  copyResultButton.addEventListener('click', () => {
    void copyResult();
  });

  attachCodeIntelligence(editor);

  const view = document.querySelector<HTMLElement>('#playgroundView');
  const codePane = view?.querySelector<HTMLElement>('.pane');
  if (codePane) {
    attachAssistant({
      editor,
      codePane,
      getContext: () => ({ tab: activeLang, language: activeLang }),
    });
  }

  // Match the REPL behaviour: evaluate the restored snippet once on load.
  void runNow();
}

function selectLang(next: PlaygroundLang): void {
  if (next === activeLang) return;

  persistCode();
  activeLang = next;
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {
    // The tab still switches for this session.
  }

  updateLangTabs();
  buildExampleOptions();
  editor.value = loadCode(next);
  syncGutter();
  renderHighlight();
  editor.focus();
  void runNow();
}

function updateLangTabs(): void {
  for (const tab of languageTabs.querySelectorAll<HTMLButtonElement>('[data-lang]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.lang === activeLang));
  }
}

function buildExampleOptions(): void {
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = 'Examples…';

  exampleSelect.replaceChildren(placeholder);
  for (const example of examples) {
    if (example.lang !== activeLang) continue;
    const option = document.createElement('option');
    option.value = example.id;
    option.textContent = example.name;
    exampleSelect.append(option);
  }
  exampleSelect.value = '';
}

function syncGutter(): void {
  const lineCount = editor.value.split('\n').length;
  let text = '';
  for (let line = 1; line <= lineCount; line += 1) {
    text += `${line}\n`;
  }
  gutter.textContent = text;
  gutter.scrollTop = editor.scrollTop;
}

function renderHighlight(): void {
  // Prism escapes the source, so the highlighted HTML is safe to inject.
  highlightLayer.innerHTML = Prism.highlight(`${editor.value}\n`, prismGrammar(activeLang), activeLang);
  highlightLayer.scrollTop = editor.scrollTop;
  highlightLayer.scrollLeft = editor.scrollLeft;
}

function scheduleRun(): void {
  if (autoRunTimer !== undefined) window.clearTimeout(autoRunTimer);
  autoRunTimer = window.setTimeout(() => {
    autoRunTimer = undefined;
    void runNow();
  }, AUTO_RUN_DELAY);
}

async function runNow(): Promise<void> {
  if (autoRunTimer !== undefined) {
    window.clearTimeout(autoRunTimer);
    autoRunTimer = undefined;
  }

  const token = ++runToken;
  runButton.disabled = true;
  setStatus('running', 'Running…');

  const result = await runCode(editor.value);
  if (token !== runToken) return;

  if (result.ok) {
    renderResult(result);
    setStatus('ok', `Ran in ${formatDuration(result.duration)}`);
  } else {
    renderError(result);
    setStatus('error', 'Error');
  }

  timingNode.textContent = formatDuration(result.duration);
  runButton.disabled = false;
}

function renderResult(result: Extract<RunResult, { ok: true }>): void {
  resultNode.classList.remove('is-error');
  resultNode.dataset.placeholder = result.value === undefined ? 'true' : 'false';
  resultNode.textContent = inspect(result.value);
  resultDetails.replaceChildren();
  renderLogs(result.logs);
}

function renderError(result: Extract<RunResult, { ok: false }>): void {
  const error = result.error instanceof Error ? result.error : new Error(String(result.error));

  resultNode.classList.add('is-error');
  resultNode.dataset.placeholder = 'false';
  resultNode.textContent = `${error.name}: ${error.message}`;
  resultDetails.replaceChildren();

  const stack = error.stack
    ?.split('\n')
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('at <anonymous>'))
    .slice(0, 8)
    .join('\n');

  if (stack) {
    const details = document.createElement('details');
    details.className = 'stack-details';
    const summary = document.createElement('summary');
    summary.textContent = 'Stack trace';
    const pre = document.createElement('pre');
    pre.className = 'stack';
    pre.textContent = stack;
    details.append(summary, pre);
    resultDetails.append(details);
  }

  renderLogs(result.logs);
}

function renderLogs(logs: LogEntry[]): void {
  logsList.replaceChildren();
  logsSection.hidden = logs.length === 0;

  for (const entry of logs) {
    const row = document.createElement('div');
    row.className = `log-entry log-${entry.level}`;

    const badge = document.createElement('span');
    badge.className = 'log-level';
    badge.textContent = entry.level;

    const message = document.createElement('span');
    message.className = 'log-message';
    message.textContent = entry.args.map(describeLogArg).join(' ');

    row.append(badge, message);
    logsList.append(row);
  }
}

function describeLogArg(value: unknown): string {
  return typeof value === 'string' ? value : inspect(value);
}

function setStatus(kind: 'idle' | 'running' | 'ok' | 'error', text: string): void {
  statusNode.textContent = text;
  statusDot.dataset.kind = kind;
}

function formatDuration(duration: number): string {
  if (duration < 10) return `${duration.toFixed(2)} ms`;
  return `${Math.round(duration)} ms`;
}

async function copyResult(): Promise<void> {
  const text = resultNode.textContent ?? '';
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    copied = false;
  }
  flashCopyButton(copyResultButton, copied);
}

function flashCopyButton(button: HTMLButtonElement, copied: boolean): void {
  button.textContent = copied ? 'Copied' : 'Failed';
  button.classList.toggle('is-copied', copied);
  button.classList.toggle('is-error', !copied);

  window.setTimeout(() => {
    button.textContent = 'Copy';
    button.classList.remove('is-copied', 'is-error');
  }, 1200);
}
