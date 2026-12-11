import './style.css';
import Prism from 'prismjs';
import { examples, libraries, type LibraryId } from './examples';
import { runCode, type LogEntry, type RunResult } from './evaluate';
import { inspect } from './inspect';
import { initPlayground } from './playground';
import { attachCodeIntelligence } from './autocomplete';

const STORAGE_KEY = 'remeda-playground:code';
const LIBRARY_KEY = 'remeda-playground:library';
const THEME_KEY = 'remeda-playground:theme';
const HISTORY_KEY = 'remeda-playground:history';
const VIEW_KEY = 'remeda-playground:view';
const AUTO_RUN_DELAY = 350;
const HISTORY_IDLE_DELAY = 2000;
const HISTORY_LIMIT = 30;
const historyTimeFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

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
const copyCodeButton = query<HTMLButtonElement>('#copyCode');
const copyResultButton = query<HTMLButtonElement>('#copyResult');
const themeToggle = query<HTMLButtonElement>('#themeToggle');
const libraryTabs = query<HTMLDivElement>('#libraryTabs');
const historyButton = query<HTMLButtonElement>('#historyButton');
const historyCount = query<HTMLSpanElement>('#historyCount');
const historyOverlay = query<HTMLDivElement>('#historyOverlay');
const historyBody = query<HTMLDivElement>('#historyBody');
const historyClose = query<HTMLButtonElement>('#closeHistory');
const historyClear = query<HTMLButtonElement>('#clearHistory');
const viewTabs = query<HTMLDivElement>('#viewTabs');
const replView = query<HTMLElement>('#replView');
const playgroundView = query<HTMLElement>('#playgroundView');

type StatusKind = 'idle' | 'running' | 'ok' | 'error';

interface HistoryEntry {
  code: string;
  library: LibraryId;
  createdAt: number;
}

type HistoryMap = Record<LibraryId, HistoryEntry[]>;

let autoRunTimer: number | undefined;
let historyIdleTimer: number | undefined;
let lastSuccess: { code: string; library: LibraryId } | null = null;
let runToken = 0;
let activeLibrary: LibraryId = loadLibrary();
const history = loadHistory();

updateTabs();
buildExampleOptions();
updateHistoryCount();

editor.value = loadCode(activeLibrary);
syncGutter();
renderHighlight();

editor.addEventListener('input', () => {
  syncGutter();
  renderHighlight();
  persistCode();
  scheduleRun();
  scheduleHistoryRecord();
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
    scheduleHistoryRecord();
    return;
  }

  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    void runNow(true);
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
  void runNow(true);
});

copyCodeButton.addEventListener('click', () => {
  if (editor.value.trim().length === 0) return;
  void copyToClipboard(editor.value, copyCodeButton);
});

copyResultButton.addEventListener('click', () => {
  void copyToClipboard(resultNode.textContent ?? '', copyResultButton);
});

historyButton.addEventListener('click', openHistory);
historyClose.addEventListener('click', closeHistory);
historyOverlay.addEventListener('click', (event) => {
  if (event.target === historyOverlay) closeHistory();
});
historyClear.addEventListener('click', () => {
  if (!window.confirm('Clear all run history?')) return;
  for (const library of libraries) history[library.id] = [];
  saveHistory();
  updateHistoryCount();
  renderHistory();
});

historyBody.addEventListener('click', (event) => {
  const item = (event.target as Element | null)?.closest<HTMLButtonElement>('.history-item');
  if (!item) return;
  const group = item.closest<HTMLElement>('.history-group');
  const library = group?.dataset.library;
  const index = Number(item.dataset.index);
  if (!isLibraryId(library) || !Number.isInteger(index)) return;
  const entry = history[library][index];
  if (entry) loadHistoryEntry(entry);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !historyOverlay.hidden) closeHistory();
});

viewTabs.addEventListener('click', (event) => {
  const button = (event.target as Element | null)?.closest<HTMLButtonElement>('[data-view]');
  if (!button?.dataset.view) return;
  selectView(button.dataset.view === 'playground' ? 'playground' : 'repl');
});

/**
 * Switches between the library REPL and the standalone Playground view.
 * The inactive view is hidden (not destroyed), so both keep their state.
 */
function selectView(next: 'repl' | 'playground'): void {
  const replActive = next === 'repl';
  replView.hidden = !replActive;
  playgroundView.hidden = replActive;
  for (const tab of viewTabs.querySelectorAll<HTMLButtonElement>('[data-view]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.view === next));
  }
  try {
    localStorage.setItem(VIEW_KEY, next);
  } catch {
    // The view still switches for this session.
  }
  if (replActive) {
    editor.focus();
  } else {
    document.querySelector<HTMLTextAreaElement>('#pgEditor')?.focus();
  }
}

function loadView(): 'repl' | 'playground' {
  try {
    return localStorage.getItem(VIEW_KEY) === 'playground' ? 'playground' : 'repl';
  } catch {
    return 'repl';
  }
}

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
    // Code saved before the Fp-TS rename lived under the old id.
    if (library === 'Fp-TS') {
      const legacy = localStorage.getItem(`${STORAGE_KEY}:fp-ts`);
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

function emptyHistory(): HistoryMap {
  const map = {} as HistoryMap;
  for (const library of libraries) map[library.id] = [];
  return map;
}

function loadHistory(): HistoryMap {
  const empty = emptyHistory();
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return empty;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;

    for (const library of libraries) {
      // History saved before the Fp-TS rename was keyed by the old id.
      const rawEntries =
        (parsed as Record<string, unknown>)[library.id] ??
        (library.id === 'Fp-TS' ? (parsed as Record<string, unknown>)['fp-ts'] : undefined);
      const entries = rawEntries;
      if (!Array.isArray(entries)) continue;
      empty[library.id] = entries
        .filter((entry): entry is HistoryEntry => {
          if (!entry || typeof entry !== 'object') return false;
          const candidate = entry as Partial<HistoryEntry>;
          return typeof candidate.code === 'string' && typeof candidate.createdAt === 'number';
        })
        .slice(0, HISTORY_LIMIT)
        .map((entry) => ({ code: entry.code, library: library.id, createdAt: entry.createdAt }));
    }
    return empty;
  } catch {
    return empty;
  }
}

function saveHistory(): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch {
    // History still lives in memory for this session.
  }
}

function recordHistoryEntry(library: LibraryId, code: string): void {
  if (code.trim().length === 0) return;

  const entries = history[library];
  const existing = entries.findIndex((entry) => entry.code === code);
  if (existing >= 0) entries.splice(existing, 1);
  entries.unshift({ code, library, createdAt: Date.now() });
  if (entries.length > HISTORY_LIMIT) entries.length = HISTORY_LIMIT;

  saveHistory();
  updateHistoryCount();
  if (!historyOverlay.hidden) renderHistory();
}

function updateHistoryCount(): void {
  const total = libraries.reduce((sum, library) => sum + history[library.id].length, 0);
  historyCount.textContent = String(total);
  historyCount.hidden = total === 0;
}

function openHistory(): void {
  renderHistory();
  historyOverlay.hidden = false;
  historyClose.focus();
}

function closeHistory(): void {
  historyOverlay.hidden = true;
  historyButton.focus();
}

function renderHistory(): void {
  historyBody.replaceChildren();
  let total = 0;

  for (const library of libraries) {
    const entries = history[library.id];
    total += entries.length;
    if (entries.length === 0) continue;

    const section = document.createElement('section');
    section.className = 'history-group';
    section.dataset.library = library.id;

    const heading = document.createElement('h3');
    const dot = document.createElement('span');
    dot.className = 'tab-dot';
    const name = document.createElement('span');
    name.textContent = library.name;
    const count = document.createElement('span');
    count.className = 'history-group-count';
    count.textContent = String(entries.length);
    heading.append(dot, name, count);

    const list = document.createElement('div');
    entries.forEach((entry, index) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'history-item';
      item.dataset.index = String(index);

      const preview = document.createElement('code');
      preview.textContent = summarizeCode(entry.code);

      const time = document.createElement('time');
      time.dateTime = new Date(entry.createdAt).toISOString();
      time.textContent = formatHistoryTime(entry.createdAt);

      item.append(preview, time);
      list.append(item);
    });

    section.append(heading, list);
    historyBody.append(section);
  }

  if (total === 0) {
    const empty = document.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = 'Run a snippet with ⌘↵ or the Run button to build history.';
    historyBody.append(empty);
  }
}

function summarizeCode(code: string): string {
  const lines = code
    .split('\n')
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !part.startsWith('//'));

  let typeDepth = 0;
  for (const line of lines) {
    if (typeDepth > 0) {
      typeDepth += braceDelta(line);
      continue;
    }
    if (/^(type|interface)\b/.test(line)) {
      typeDepth = Math.max(0, braceDelta(line));
      continue;
    }
    if (/^(import|export)\b/.test(line)) continue;
    return line.slice(0, 90);
  }
  return (lines[0] ?? code.trim()).slice(0, 90);
}

function braceDelta(line: string): number {
  return (line.match(/\{/g)?.length ?? 0) - (line.match(/\}/g)?.length ?? 0);
}

function formatHistoryTime(timestamp: number): string {
  return historyTimeFormatter.format(new Date(timestamp));
}

function loadHistoryEntry(entry: HistoryEntry): void {
  if (entry.library !== activeLibrary) {
    persistCode();
    activeLibrary = entry.library;
    try {
      localStorage.setItem(LIBRARY_KEY, activeLibrary);
    } catch {
      // The tab still switches for this session.
    }
    updateTabs();
    buildExampleOptions();
  }

  editor.value = entry.code;
  syncGutter();
  renderHighlight();
  persistCode();
  closeHistory();
  editor.focus();
  void runNow(true);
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

function scheduleHistoryRecord(): void {
  cancelHistoryRecord();
  historyIdleTimer = window.setTimeout(() => {
    historyIdleTimer = undefined;
    if (!lastSuccess) return;
    if (lastSuccess.library !== activeLibrary) return;
    if (lastSuccess.code !== editor.value) return;
    recordHistoryEntry(activeLibrary, editor.value);
  }, HISTORY_IDLE_DELAY);
}

function cancelHistoryRecord(): void {
  if (historyIdleTimer !== undefined) {
    window.clearTimeout(historyIdleTimer);
    historyIdleTimer = undefined;
  }
}

async function runNow(recordHistory = false): Promise<void> {
  if (autoRunTimer !== undefined) {
    window.clearTimeout(autoRunTimer);
    autoRunTimer = undefined;
  }

  const token = ++runToken;
  const source = editor.value;
  const library = activeLibrary;
  runButton.disabled = true;
  setStatus('running', 'Running…');

  const result = await runCode(source);
  if (token !== runToken) return;

  if (result.ok) {
    renderResult(result);
    setStatus('ok', `Ran in ${formatDuration(result.duration)}`);
    lastSuccess = { code: source, library };
    if (recordHistory) {
      cancelHistoryRecord();
      recordHistoryEntry(library, source);
    } else {
      scheduleHistoryRecord();
    }
  } else {
    lastSuccess = null;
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

async function copyToClipboard(text: string, button: HTMLButtonElement): Promise<void> {
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    copied = copyWithSelection(text);
  }
  flashCopyButton(button, copied);
}

function copyWithSelection(text: string): boolean {
  const previousFocus = document.activeElement as HTMLElement | null;
  const helper = document.createElement('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  helper.style.position = 'fixed';
  helper.style.opacity = '0';
  document.body.append(helper);
  helper.select();

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  helper.remove();
  previousFocus?.focus();
  return copied;
}

const copyTimers = new WeakMap<HTMLButtonElement, number>();

function flashCopyButton(button: HTMLButtonElement, copied: boolean): void {
  const previous = copyTimers.get(button);
  if (previous !== undefined) window.clearTimeout(previous);

  button.textContent = copied ? 'Copied' : 'Failed';
  button.classList.toggle('is-copied', copied);
  button.classList.toggle('is-error', !copied);

  const timer = window.setTimeout(() => {
    button.textContent = 'Copy';
    button.classList.remove('is-copied', 'is-error');
    copyTimers.delete(button);
  }, 1200);
  copyTimers.set(button, timer);
}

setStatus('idle', 'Ready');
initPlayground();
attachCodeIntelligence(editor);
selectView(loadView());
setupEdgeDock();
if (loadView() === 'repl') editor.focus();
void runNow();

/** Attaches a click-to-activate edge dock that stays on screen edges and shows when fullscreen. */
function setupEdgeDock(): void {
  const dock = document.getElementById('edge-dock') as HTMLDivElement | null;
  if (!dock) return;

  dock.hidden = true;

  // 默认打开为全屏显示
  tiny.win.getState?.().then(state => {
    if (!state?.fullscreen) {
      tiny.win.setFullscreen(true);
      dock.hidden = false;
      dock.classList.add('show');
    }
  });

  /** Click-to-activate: toggle fullscreen when the edge dock is clicked. */
  dock.addEventListener('click', () => {
    tiny.win.getState?.().then(state => {
      const isFullscreen = state?.fullscreen ?? false;
      tiny.win.setFullscreen(!isFullscreen);
      dock.classList.toggle('show');
    });
  });

  const updateVisibility = () => {
    tiny.win.getState?.().then(state => {
      if (state) {
        dock.hidden = !state.fullscreen;
        dock.classList.toggle('show', state.fullscreen);
      }
    });
  };

  updateVisibility();

  tiny.win.onState?.(() => {
    updateVisibility();
  });
}
