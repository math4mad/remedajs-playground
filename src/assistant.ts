import { renderMarkdown } from './markdown';

/**
 * Prompt-driven assistant for the code editors: generate code, explain the
 * current snippet, or review it. Requests go through the tinyjs backend
 * (backend/main.ts), which owns the API key and streams deltas back as
 * `assistant` events, so keys never reach the page and there is no CORS.
 */

type AssistantMode = 'generate' | 'explain' | 'review';

interface AssistantContext {
  /** Library tab or language, e.g. 'remeda', 'Fp-TS', 'typescript'. */
  tab: string;
  language: 'javascript' | 'typescript';
}

export interface AssistantOptions {
  editor: HTMLTextAreaElement;
  /** Pane that holds the editor; the reply panel and prompt bar live at its bottom. */
  codePane: HTMLElement;
  getContext: () => AssistantContext;
}

interface AssistantEvent {
  id: string;
  type: 'delta' | 'done' | 'error';
  text?: string;
  message?: string;
  cancelled?: boolean;
}

interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

const MODES: { id: AssistantMode; label: string }[] = [
  { id: 'generate', label: 'Generate' },
  { id: 'explain', label: 'Explain' },
  { id: 'review', label: 'Review' },
];

const BASE_PROMPTS: Record<string, string> = {
  remeda:
    'You help inside a Remeda playground. Remeda is exposed as `R`, with both data-first and data-last styles; prefer R.pipe for pipelines.',
  ramda:
    'You help inside a Ramda playground. Ramda is exposed as `Ramda`, curried and point-free; prefer Ramda.pipe / Ramda.compose.',
  'Fp-TS':
    'You help inside an Fp-TS playground. Fp-TS modules are exposed as `fp`: fp.A (Array), fp.O (Option), fp.E (Either), fp.T (Task), plus fp.pipe and fp.flow.',
  javascript:
    'You help inside a plain JavaScript playground running in a browser; top-level await is allowed.',
  typescript:
    'You help inside a TypeScript playground; type annotations are stripped before the snippet runs, so runtime-only helpers are available.',
  default: 'You help inside a functional-programming code playground.',
};

const MODE_PROMPTS: Record<AssistantMode, string> = {
  generate:
    'Write code for the request. Reply with a single fenced code block and no prose.',
  explain:
    'Explain the code: what it does, and the functional concepts or library functions it uses. Reply in Markdown.',
  review:
    'Review the code for bugs, edge cases and style. Give concrete, prioritized suggestions. Reply in Markdown.',
};

const MAX_CODE_CHARS = 12000;

export function attachAssistant(options: AssistantOptions): void {
  const { editor, codePane } = options;

  let mode: AssistantMode = 'generate';
  let pendingMode: AssistantMode = 'generate';
  let state: 'idle' | 'streaming' = 'idle';
  let activeId: string | null = null;
  let reply = '';
  let errorText = '';
  let frame = 0;

  // ---------- Prompt bar ----------

  const bar = document.createElement('div');
  bar.className = 'assistant-bar';

  const modeTabs = document.createElement('div');
  modeTabs.className = 'lang-tabs';
  modeTabs.setAttribute('role', 'tablist');
  modeTabs.setAttribute('aria-label', 'Assistant task');

  const modeButtons = new Map<AssistantMode, HTMLButtonElement>();
  for (const item of MODES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lang-tab';
    button.dataset.mode = item.id;
    button.textContent = item.label;
    button.setAttribute('role', 'tab');
    button.addEventListener('click', () => selectMode(item.id));
    modeButtons.set(item.id, button);
    modeTabs.append(button);
  }
  updateModeTabs();

  const input = document.createElement('input');
  input.className = 'assistant-input';
  input.type = 'text';
  input.placeholder = 'Ask for code, an explanation or a review…';
  input.setAttribute('aria-label', 'Assistant prompt');
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  });

  const settingsButton = document.createElement('button');
  settingsButton.type = 'button';
  settingsButton.className = 'ghost-button';
  settingsButton.textContent = 'Settings';
  settingsButton.title = 'Configure the model and API key';
  settingsButton.addEventListener('click', () => void openSettings());

  const sendButton = document.createElement('button');
  sendButton.type = 'button';
  sendButton.className = 'run-button';
  sendButton.textContent = 'Ask';
  sendButton.addEventListener('click', () => void send());

  // Lives in the bar, not the reply panel: Generate streams with the panel hidden.
  const stopButton = document.createElement('button');
  stopButton.type = 'button';
  stopButton.className = 'ghost-button';
  stopButton.textContent = 'Stop';
  stopButton.hidden = true;
  stopButton.addEventListener('click', () => void stop());

  bar.append(modeTabs, input, settingsButton, stopButton, sendButton);
  // Sit at the bottom of the left pane, below the editor.
  codePane.append(bar);

  // ---------- Reply panel ----------

  const panel = document.createElement('section');
  panel.className = 'assistant-response';
  panel.hidden = true;

  const head = document.createElement('div');
  head.className = 'assistant-head';

  const title = document.createElement('span');
  title.className = 'assistant-title';
  title.textContent = 'Assistant';

  const status = document.createElement('span');
  status.className = 'assistant-status';

  const actions = document.createElement('div');
  actions.className = 'assistant-actions';

  const clearButton = document.createElement('button');
  clearButton.type = 'button';
  clearButton.className = 'ghost-button';
  clearButton.textContent = 'Clear';
  clearButton.addEventListener('click', clear);

  actions.append(clearButton);
  head.append(title, status, actions);

  const body = document.createElement('div');
  body.className = 'assistant-body';

  panel.append(head, body);
  // Replies stay on the left, directly above the prompt bar.
  codePane.insertBefore(panel, bar);

  // ---------- Behaviour ----------

  function selectMode(next: AssistantMode): void {
    if (next === mode) return;
    mode = next;
    updateModeTabs();
  }

  function updateModeTabs(): void {
    for (const [id, button] of modeButtons) {
      button.setAttribute('aria-selected', String(id === mode));
    }
  }

  function tinyApi(): {
    call(method: string, params?: unknown): Promise<unknown>;
    on(event: string, fn: (data: unknown) => void): () => void;
  } | null {
    return window.tiny?.api ?? null;
  }

  function selectedCode(): string {
    const { selectionStart, selectionEnd, value } = editor;
    return selectionEnd > selectionStart ? value.slice(selectionStart, selectionEnd) : '';
  }

  function buildMessages(context: AssistantContext, prompt: string): ChatMessage[] {
    const system = `${BASE_PROMPTS[context.tab] ?? BASE_PROMPTS.default} ${MODE_PROMPTS[mode]}`;
    const code = selectedCode() || editor.value;
    const trimmed = code.length > MAX_CODE_CHARS ? `${code.slice(0, MAX_CODE_CHARS)}\n// … truncated` : code;

    const user = [
      `Library: ${context.tab}`,
      trimmed.trim()
        ? `Code:\n\`\`\`${context.language}\n${trimmed}\n\`\`\``
        : 'The editor is empty.',
      prompt ? `Request: ${prompt}` : '',
    ]
      .filter((part) => part.length > 0)
      .join('\n\n');

    return [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ];
  }

  async function send(): Promise<void> {
    if (state === 'streaming') return;

    const api = tinyApi();
    if (!api) {
      showPanel();
      setStatus('Unavailable', 'error');
      errorText = 'The assistant needs the tinyjs desktop app.';
      reply = '';
      renderReply();
      return;
    }

    const prompt = input.value.trim();
    const context = options.getContext();
    const code = selectedCode() || editor.value;

    if (mode === 'generate' && prompt.length === 0) {
      input.focus();
      return;
    }
    if (prompt.length === 0 && code.trim().length === 0) {
      input.focus();
      return;
    }

    const id = createId();
    activeId = id;
    pendingMode = mode;
    state = 'streaming';
    reply = '';
    errorText = '';
    input.value = '';
    if (pendingMode === 'generate') {
      // Generated code goes straight into the editor, so no reply panel.
      panel.hidden = true;
      body.replaceChildren();
    } else {
      showPanel();
      renderReply();
    }
    setStatus('Thinking…', 'busy');
    sendButton.disabled = true;
    sendButton.textContent = 'Generating…';
    stopButton.hidden = false;

    const unsubscribe = api.on('assistant', (payload) => {
      const event = payload as AssistantEvent | null;
      if (!event || event.id !== id) return;

      if (event.type === 'delta') {
        reply += event.text ?? '';
        scheduleRender();
        return;
      }
      if (event.type === 'error') {
        errorText = event.message ?? 'Request failed.';
        finish();
        return;
      }
      finish(event.cancelled ? 'Stopped' : 'Done');
    });

    try {
      const result = (await api.call('assistant.start', {
        id,
        messages: buildMessages(context, prompt),
      })) as { ok?: boolean; error?: string } | null;

      if (result && result.ok === false && result.error) {
        errorText = result.error;
      }
    } catch (error) {
      errorText = error instanceof Error ? error.message : String(error);
    } finally {
      unsubscribe();
      finish();
    }
  }

  function finish(label?: string): void {
    if (state !== 'streaming') return;
    state = 'idle';
    activeId = null;
    sendButton.disabled = false;
    sendButton.textContent = 'Ask';
    stopButton.hidden = true;
    setStatus(label ?? (errorText ? 'Error' : 'Done'), errorText ? 'error' : 'ok');

    const generated = pendingMode === 'generate' && !errorText && label !== 'Stopped';
    if (generated) {
      const code = extractCode(reply);
      panel.hidden = true;
      body.replaceChildren();
      if (code.length > 0) applyGenerated(code);
      return;
    }

    if (errorText) showPanel();
    renderReply();
  }

  /** Prefer the first fenced block; models sometimes wrap code in prose. */
  function extractCode(text: string): string {
    const fenced = /```[^\n]*\n([\s\S]*?)```/.exec(text);
    return (fenced ? fenced[1] : text).trim();
  }

  async function stop(): Promise<void> {
    const api = tinyApi();
    if (!api || !activeId) return;
    try {
      await api.call('assistant.cancel', { id: activeId });
    } catch {
      // The stream may already be closed; finish() below still resets the UI.
    }
  }

  function clear(): void {
    if (state === 'streaming') return;
    reply = '';
    errorText = '';
    panel.hidden = true;
    body.replaceChildren();
    setStatus('');
  }

  function showPanel(): void {
    panel.hidden = false;
  }

  function setStatus(text: string, kind?: 'busy' | 'ok' | 'error'): void {
    status.textContent = text;
    if (kind) status.dataset.kind = kind;
    else delete status.dataset.kind;
  }

  function scheduleRender(): void {
    // Coalesce deltas with a timer instead of rAF: rAF is paused while the
    // window is occluded, which made a live stream look like one big chunk.
    if (frame) return;
    frame = window.setTimeout(() => {
      frame = 0;
      renderReply();
    }, 32);
  }

  function renderReply(): void {
    body.replaceChildren();

    if (errorText) {
      const paragraph = document.createElement('p');
      paragraph.className = 'assistant-error';
      paragraph.textContent = errorText;
      body.append(paragraph);
      return;
    }

    if (reply.length === 0) {
      const paragraph = document.createElement('p');
      paragraph.className = 'assistant-empty';
      paragraph.textContent = 'Waiting for the model…';
      body.append(paragraph);
      return;
    }

    body.append(renderMarkdown(reply, { onInsertCode: insertCode }));
    body.scrollTop = body.scrollHeight;
  }

  function insertCode(code: string): void {
    editor.focus();
    // execCommand keeps the native undo stack (⌘Z) working; setRangeText is
    // the fallback for engines that reject it.
    const inserted = document.execCommand('insertText', false, code);
    if (!inserted) {
      const { selectionStart, selectionEnd } = editor;
      editor.setRangeText(code, selectionStart, selectionEnd, 'end');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  /** Generated snippets replace the selection, or the whole buffer when nothing is selected. */
  function applyGenerated(code: string): void {
    const hasSelection = editor.selectionEnd > editor.selectionStart;
    editor.focus();
    if (!hasSelection) editor.select();
    const inserted = document.execCommand('insertText', false, code);
    if (!inserted) {
      const start = hasSelection ? editor.selectionStart : 0;
      const end = hasSelection ? editor.selectionEnd : editor.value.length;
      editor.setRangeText(code, start, end, 'end');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  // ---------- Settings ----------

  async function openSettings(): Promise<void> {
    const api = tinyApi();
    const overlay = document.createElement('div');
    overlay.className = 'assistant-overlay';

    const dialog = document.createElement('form');
    dialog.className = 'assistant-dialog';
    dialog.addEventListener('submit', (event) => event.preventDefault());

    const heading = document.createElement('h2');
    heading.textContent = 'Assistant settings';

    const note = document.createElement('p');
    note.className = 'assistant-note';
    note.textContent =
      'OpenAI-compatible endpoint — hosted, Ollama (:11434), or oMLX (:8000). The key is optional for local models and never exposed to the page.';

    const providers = [
      { id: 'ollama', label: 'Ollama · localhost:11434', baseURL: 'http://127.0.0.1:11434/v1' },
      { id: 'omlx', label: 'oMLX · localhost:8000', baseURL: 'http://127.0.0.1:8000/v1' },
      { id: 'custom', label: 'Custom endpoint', baseURL: '' },
    ];
    const providerField = selectField(
      'Provider',
      providers.map((provider) => ({ value: provider.id, text: provider.label })),
    );

    const baseField = field('API base URL', 'text', 'http://127.0.0.1:11434/v1');
    const modelField = field('Model', 'text', 'qwen2.5-coder:7b');
    const keyField = field('API key', 'password', 'optional for local models');

    const modelList = document.createElement('datalist');
    modelList.id = 'assistant-model-list';
    modelField.input.setAttribute('list', modelList.id);

    const feedback = document.createElement('p');
    feedback.className = 'assistant-note';

    const actions = document.createElement('div');
    actions.className = 'assistant-dialog-actions';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ghost-button';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => overlay.remove());

    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'run-button';
    save.textContent = 'Save';
    save.addEventListener('click', () => void persist());

    actions.append(cancel, save);
    dialog.append(
      heading,
      note,
      providerField.wrapper,
      baseField.wrapper,
      modelField.wrapper,
      modelList,
      keyField.wrapper,
      feedback,
      actions,
    );
    overlay.append(dialog);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) overlay.remove();
    });
    document.body.append(overlay);
    baseField.input.focus();

    if (!api) {
      feedback.textContent = 'The assistant backend is only available in the desktop app.';
      return;
    }

    await loadConfig();

    providerField.select.addEventListener('change', () => {
      const preset = providers.find((provider) => provider.id === providerField.select.value);
      if (preset?.baseURL) baseField.input.value = preset.baseURL;
      // Switching provider should land on one of its models immediately.
      void pickModels(true);
    });

    async function loadConfig(): Promise<void> {
      try {
        const config = (await api!.call('assistant.config')) as {
          baseURL?: string;
          model?: string;
          hasKey?: boolean;
        } | null;
        if (config?.baseURL) {
          baseField.input.value = config.baseURL;
          const normalized = config.baseURL.replace(/\/+$/, '');
          const match = providers.find(
            (provider) => provider.baseURL.replace(/\/+$/, '') === normalized,
          );
          providerField.select.value = match?.id ?? 'custom';
        }
        if (config?.model) modelField.input.value = config.model;
        keyField.input.placeholder = config?.hasKey
          ? 'Saved — leave empty to keep it'
          : 'optional for local models';
      } catch {
        feedback.textContent = 'Could not read the current configuration.';
      }
      await pickModels(false);
    }

    async function loadModels(): Promise<string[]> {
      modelList.replaceChildren();
      try {
        // Pass the dialog's current endpoint so unsaved switches still list models.
        const list = (await api!.call('assistant.models', {
          baseURL: baseField.input.value.trim(),
          apiKey: keyField.input.value.trim(),
        })) as { ok?: boolean; models?: string[] } | null;
        const models = list?.ok ? (list.models ?? []) : [];
        for (const name of models) {
          const option = document.createElement('option');
          option.value = name;
          modelList.append(option);
        }
        return models;
      } catch {
        return [];
      }
    }

    async function pickModels(force: boolean): Promise<void> {
      const models = await loadModels();
      if (models.length > 0 && (force || !modelField.input.value.trim())) {
        modelField.input.value = models[0];
      }
      if (models.length > 0) feedback.textContent = `${models.length} model(s) available.`;
    }

    async function persist(): Promise<void> {
      save.disabled = true;
      feedback.textContent = '';
      try {
        const result = (await api!.call('assistant.saveConfig', {
          baseURL: baseField.input.value.trim(),
          model: modelField.input.value.trim(),
          apiKey: keyField.input.value.trim(),
        })) as { ok?: boolean; error?: string } | null;

        if (result?.ok) {
          overlay.remove();
          setStatus('Settings saved', 'ok');
          return;
        }
        feedback.textContent = result?.error ?? 'Could not save the configuration.';
      } catch (error) {
        feedback.textContent = error instanceof Error ? error.message : String(error);
      } finally {
        save.disabled = false;
      }
    }

    function field(labelText: string, type: string, placeholder: string) {
      const wrapper = document.createElement('label');
      wrapper.className = 'assistant-field';
      const span = document.createElement('span');
      span.textContent = labelText;
      const element = document.createElement('input');
      element.type = type;
      element.placeholder = placeholder;
      element.autocomplete = 'off';
      wrapper.append(span, element);
      return { wrapper, input: element };
    }

    function selectField(labelText: string, options: { value: string; text: string }[]) {
      const wrapper = document.createElement('label');
      wrapper.className = 'assistant-field';
      const span = document.createElement('span');
      span.textContent = labelText;
      const select = document.createElement('select');
      for (const option of options) {
        const element = document.createElement('option');
        element.value = option.value;
        element.textContent = option.text;
        select.append(element);
      }
      wrapper.append(span, select);
      return { wrapper, select };
    }
  }

  function createId(): string {
    return typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
}
