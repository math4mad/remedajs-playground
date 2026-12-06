import './style.css';
import Prism from 'prismjs';
import { examples, libraries, type LibraryId } from './examples';
import { runCode, type LogEntry, type RunResult } from './evaluate';
import { inspect } from './inspect';

const STORAGE_KEY = 'remeda-playground:code';
const LIBRARY_KEY = 'remeda-playground:library';
const THEME_KEY = 'remeda-playground:theme';
const AUTO_RUN_DELAY = 350;

function query<T extends Element>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`Missing element: ${selector}`);
  return node;
}

const editor = query<HTMLTextAreaElement>('#editor');
const gutter = query<HTMLPreElement>('#gutter');
const highlightLayer = query<HTMLPreElement>('#highlight');
const resultNode = query<HTMLPreElement>('#result');
const resultDetails = query<HTMLDivElement>('#resultDetails');
const logsSection = query<HTMLElement>('#logsSection');
const logsList = query<HTMLDivElement>('#logs');
const statusNode = query<HTMLSpanElement>('#status');
const statusDot = query<HTMLSpanElement>('#statusDot');
const timingNode = query<HTMLSpanElement>('#timing');
const exampleSelect = query<HTMLSelectElement>('#examples');
const runButton = query<HTMLButtonElement>('#run');
const themeToggle = query<HTMLButtonElement>('#themeToggle');
const libraryTabs = query<HTMLDivElement>('#libraryTabs');

type StatusKind = 'idle' | 'running' | 'ok' | 'error';

let autoRunTimer: number | undefined;
let runToken = 0;
let activeLibrary: LibraryId = loadLibrary();

updateTabs();
buildExampleOptions();

editor.value = loadCode(activeLibrary);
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

themeToggle.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // Storage can be unavailable; the theme still applies for this session.
  }
});

runButton.addEventListener('click', () => {
  void runNow();
});

libraryTabs.addEventListener('click', (event) => {
  const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-library]');
  if (!button) return;
  const next = button.dataset.library;
  if (isLibraryId(next)) selectLibrary(next);
});

exampleSelect.addEventListener('change', () => {
  const example = examples.find(
    (candidate) => candidate.id === exampleSelect.value && candidate.library === activeLibrary,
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

function isLibraryId(value: string | null | undefined): value is LibraryId {
  return libraries.some((library) => library.id === value);
}

function loadLibrary(): LibraryId {
  try {
    const stored = localStorage.getItem(LIBRARY_KEY);
    if (isLibraryId(stored)) return stored;
  } catch {
    // Storage can be unavailable (private mode, disabled webview storage).
  }
  return 'remeda';
}

function selectLibrary(next: LibraryId): void {
  if (next === activeLibrary) return;

  persistCode();
  activeLibrary = next;
  try {
    localStorage.setItem(LIBRARY_KEY, next);
  } catch {
    // The tab still switches for this session.
  }

  updateTabs();
  buildExampleOptions();
  editor.value = loadCode(next);
  syncGutter();
  renderHighlight();
  editor.focus();
  void runNow();
}

function updateTabs(): void {
  for (const tab of libraryTabs.querySelectorAll<HTMLButtonElement>('[data-library]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.library === activeLibrary));
  }
}

function buildExampleOptions(): void {
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = 'Examples…';

  exampleSelect.replaceChildren(placeholder);
  for (const example of examples) {
    if (example.library !== activeLibrary) continue;
    const option = document.createElement('option');
    option.value = example.id;
    option.textContent = example.name;
    exampleSelect.append(option);
  }
  exampleSelect.value = '';
}

function codeStorageKey(library: LibraryId): string {
  return `${STORAGE_KEY}:${library}`;
}

function loadCode(library: LibraryId): string {
  try {
    const stored = localStorage.getItem(codeStorageKey(library));
    if (stored !== null) return stored;
    if (library === 'remeda') {
      const legacy = localStorage.getItem(STORAGE_KEY);
      if (legacy !== null) return legacy;
    }
  } catch {
    // Storage can be unavailable; use the starter snippet.
  }
  return libraries.find((candidate) => candidate.id === library)?.defaultCode ?? '';
}

function persistCode(): void {
  try {
    localStorage.setItem(codeStorageKey(activeLibrary), editor.value);
  } catch {
    // Storage can be unavailable (private mode, disabled webview storage).
  }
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
  highlightLayer.innerHTML = Prism.highlight(
    `${editor.value}\n`,
    Prism.languages.javascript,
    'javascript',
  );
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
  const error = result.error instanceof Error
    ? result.error
    : new Error(String(result.error));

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

function setStatus(kind: StatusKind, text: string): void {
  statusNode.textContent = text;
  statusDot.dataset.kind = kind;
}

function formatDuration(duration: number): string {
  if (duration < 10) return `${duration.toFixed(2)} ms`;
  return `${Math.round(duration)} ms`;
}

setStatus('idle', 'Ready');
editor.focus();
void runNow();
