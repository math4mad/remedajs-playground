/**
 * Lightweight code intelligence for the textarea editors: an autocomplete
 * popup driven by the libraries exposed by the evaluation engine (`R`,
 * `Ramda`, `fp`, …), names declared in the current snippet, and JS/TS
 * keywords. Completions are resolved against the live runtime objects, so
 * members always match what the snippet can actually call.
 */

type SuggestionKind = 'fn' | 'prop' | 'var' | 'kw';

interface Suggestion {
  label: string;
  kind: SuggestionKind;
}

interface CompletionContext {
  /** Dotted path before the caret, e.g. `fp.O`; null for plain identifiers. */
  path: string | null;
  /** Text already typed for this completion. */
  prefix: string;
  /** Index where the inserted label replaces existing text. */
  start: number;
}

const KEYWORDS = [
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'false',
  'finally', 'for', 'function', 'if', 'implements', 'import', 'in',
  'instanceof', 'interface', 'let', 'new', 'null', 'of', 'private',
  'protected', 'public', 'readonly', 'return', 'static', 'super', 'switch',
  'this', 'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'var',
  'void', 'while', 'yield',
];

const GLOBAL_NAMES = [
  'console', 'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean',
  'Promise', 'Set', 'Map', 'Date', 'RegExp', 'Intl', 'Reflect', 'Symbol',
  'performance', 'localStorage', 'setTimeout', 'clearTimeout', 'setInterval',
  'clearInterval', 'structuredClone', 'fetch',
];

/** Runtime namespaces published on globalThis by evaluate.ts. */
const LIBRARY_ROOTS = ['R', 'remeda', 'Ramda', 'ramda', 'fp'];

const DECLARATION_RE = /\b(?:const|let|var|function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g;
const MEMBER_RE = /((?:[A-Za-z_$][\w$]*\.)+)([A-Za-z_$][\w$]*)?$/;
const IDENTIFIER_RE = /([A-Za-z_$][\w$]*)$/;
const TRIGGER_RE = /[\w$.]/;
const MAX_ITEMS = 60;
const MAX_PROTOTYPE_DEPTH = 4;

export function attachCodeIntelligence(editor: HTMLTextAreaElement): void {
  const shell = editor.closest<HTMLElement>('.editor-shell');
  if (!shell) return;
  const container: HTMLElement = shell;

  const popup = document.createElement('div');
  popup.className = 'code-complete';
  popup.hidden = true;
  popup.setAttribute('role', 'listbox');
  popup.setAttribute('aria-label', 'Suggestions');
  container.append(popup);

  let items: Suggestion[] = [];
  let activeIndex = 0;
  let suppressInput = false;

  function hide(): void {
    if (popup.hidden) return;
    popup.hidden = true;
    items = [];
    activeIndex = 0;
  }

  function contextAt(value: string, caret: number): CompletionContext | null {
    const before = value.slice(0, caret);
    const member = MEMBER_RE.exec(before);
    if (member) {
      const prefix = member[2] ?? '';
      return { path: member[1].slice(0, -1), prefix, start: caret - prefix.length };
    }
    const identifier = IDENTIFIER_RE.exec(before);
    if (identifier) {
      return { path: null, prefix: identifier[1], start: caret - identifier[1].length };
    }
    return null;
  }

  function update(force = false): void {
    if (document.activeElement !== editor) return hide();
    if (container.offsetParent === null) return hide();

    const value = editor.value;
    const caret = editor.selectionStart ?? value.length;
    const context = contextAt(value, caret);

    if (!context && !force) return hide();

    let suggestions: Suggestion[];
    if (context?.path) {
      const resolved = resolvePath(context.path);
      if (resolved === undefined) return hide();
      suggestions = memberSuggestions(resolved, context.prefix);
    } else {
      suggestions = nameSuggestions(value, context?.prefix ?? '');
      if (!force && (context?.prefix.length ?? 0) === 0) return hide();
    }

    if (suggestions.length === 0) return hide();

    items = suggestions.slice(0, MAX_ITEMS);
    if (activeIndex >= items.length) activeIndex = 0;
    render();
    popup.hidden = false;
    place();
  }

  function render(): void {
    popup.replaceChildren();
    items.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'code-complete-item';
      row.dataset.index = String(index);
      row.setAttribute('role', 'option');
      row.classList.toggle('is-active', index === activeIndex);

      const label = document.createElement('span');
      label.className = 'code-complete-label';
      label.textContent = item.label;

      const kind = document.createElement('span');
      kind.className = 'code-complete-kind';
      kind.textContent = item.kind;

      row.append(label, kind);
      popup.append(row);
    });
  }

  function paintActive(): void {
    for (const row of popup.children) {
      const element = row as HTMLElement;
      element.classList.toggle('is-active', Number(element.dataset.index) === activeIndex);
    }
    const current = popup.children[activeIndex] as HTMLElement | undefined;
    current?.scrollIntoView({ block: 'nearest' });
  }

  function place(): void {
    const caret = editor.selectionStart ?? editor.value.length;
    const before = editor.value.slice(0, caret);
    const line = before.split('\n').length - 1;
    const column = caret - (before.lastIndexOf('\n') + 1);

    const style = getComputedStyle(editor);
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    const paddingTop = parseFloat(style.paddingTop) || 0;
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.65;
    const charWidth = measureCharWidth(style);

    const editorRect = editor.getBoundingClientRect();
    const containerRect = container.getBoundingClientRect();

    const caretLeft = editorRect.left - containerRect.left + paddingLeft + column * charWidth - editor.scrollLeft;
    const caretTop = editorRect.top - containerRect.top + paddingTop + line * lineHeight - editor.scrollTop;

    const maxLeft = Math.max(4, container.clientWidth - popup.offsetWidth - 8);
    popup.style.left = `${Math.max(4, Math.min(caretLeft, maxLeft))}px`;

    const below = caretTop + lineHeight + 4;
    const fitsBelow = below + popup.offsetHeight <= container.clientHeight - 4;
    popup.style.top = `${fitsBelow ? below : Math.max(4, caretTop - popup.offsetHeight - 4)}px`;
  }

  function accept(): void {
    const item = items[activeIndex];
    if (!item) return;

    const value = editor.value;
    const caret = editor.selectionStart ?? value.length;
    const context = contextAt(value, caret);
    if (!context) return hide();

    editor.setRangeText(item.label, context.start, caret, 'end');
    // setRangeText does not emit `input`; replay it so highlighting, gutter
    // and auto-run update exactly as they do for typed text. The flag keeps
    // the popup from reopening for the accepted name.
    suppressInput = true;
    try {
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    } finally {
      suppressInput = false;
    }
    hide();
  }

  editor.addEventListener('input', () => {
    if (suppressInput) return;
    const caret = editor.selectionStart ?? 0;
    const typed = editor.value[caret - 1] ?? '';
    if (!TRIGGER_RE.test(typed)) return hide();
    update();
  });

  editor.addEventListener('keydown', (event) => {
    if (!popup.hidden) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopImmediatePropagation();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        activeIndex = (activeIndex + delta + items.length) % items.length;
        paintActive();
        return;
      }
      if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        accept();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        event.stopImmediatePropagation();
        accept();
        return;
      }
      if (event.key === 'Escape') {
        hide();
        return;
      }
    }

    if (event.key === ' ' && event.ctrlKey) {
      event.preventDefault();
      update(true);
    }
  }, true);

  popup.addEventListener('mousedown', (event) => {
    // Keep focus (and the popup) alive while clicking an entry.
    event.preventDefault();
  });

  popup.addEventListener('click', (event) => {
    const row = (event.target as Element | null)?.closest<HTMLElement>('.code-complete-item');
    if (!row) return;
    activeIndex = Number(row.dataset.index) || 0;
    accept();
  });

  editor.addEventListener('scroll', hide, { passive: true });
  editor.addEventListener('blur', hide);
  window.addEventListener('resize', hide);
}

function measureCharWidth(style: CSSStyleDeclaration): number {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return 7.8;
  context.font = `${style.fontSize} ${style.fontFamily}`;
  return context.measureText('M').width || 7.8;
}

function resolvePath(path: string): unknown {
  const [root, ...rest] = path.split('.');
  let current: unknown = (globalThis as Record<string, unknown>)[root];
  if (current === undefined) return undefined;

  for (const segment of rest) {
    if (current === null || current === undefined) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function memberSuggestions(value: unknown, prefix: string): Suggestion[] {
  if (value === null || value === undefined) return [];

  const seen = new Set<string>();
  const found: Suggestion[] = [];
  let current: unknown = value;

  for (let depth = 0; depth < MAX_PROTOTYPE_DEPTH && current !== null && current !== undefined; depth += 1) {
    for (const key of Object.getOwnPropertyNames(current)) {
      if (key === 'constructor' || seen.has(key)) continue;
      seen.add(key);

      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      const raw = descriptor && 'value' in descriptor ? descriptor.value : undefined;
      found.push({ label: key, kind: typeof raw === 'function' ? 'fn' : 'prop' });
    }
    current = Object.getPrototypeOf(current as object);
  }

  return sortAndFilter(found, prefix);
}

function nameSuggestions(source: string, prefix: string): Suggestion[] {
  const seen = new Set<string>();
  const found: Suggestion[] = [];

  const push = (label: string, kind: SuggestionKind): void => {
    if (seen.has(label)) return;
    seen.add(label);
    found.push({ label, kind });
  };

  for (const match of source.matchAll(DECLARATION_RE)) push(match[1], 'var');
  for (const name of LIBRARY_ROOTS) {
    if ((globalThis as Record<string, unknown>)[name] !== undefined) push(name, 'var');
  }
  for (const name of GLOBAL_NAMES) push(name, 'var');
  for (const name of KEYWORDS) push(name, 'kw');

  return sortAndFilter(found, prefix);
}

function sortAndFilter(candidates: Suggestion[], prefix: string): Suggestion[] {
  const lower = prefix.toLowerCase();
  return candidates
    .filter((item) => item.label.toLowerCase().startsWith(lower))
    .sort((a, b) => a.label.localeCompare(b.label));
}
