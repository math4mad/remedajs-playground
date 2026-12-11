// tinyjs backend — full system access via txiki.js (the 'tjs' global).
// Every api method is callable from the page: await tiny.api.call('hello', {...})

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface AssistantConfig {
  baseURL: string;
  model: string;
  apiKey: string;
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';
const CONFIG_DIR = `${tjs.env.HOME ?? '.'}/.remedajs-playground`;
const CONFIG_FILE = `${CONFIG_DIR}/assistant.json`;

const controllers = new Map<string, AbortController>();

/** Handlers are awaited by the page, so streaming progress goes through app.push. */
export const api: Record<string, TinyApiHandler> = {
  hello: async ({ name }: { name: string }) => 'hi ' + name + ' — from the backend',

  'assistant.config': async () => {
    const config = await loadConfig();
    return {
      baseURL: config?.baseURL ?? DEFAULT_BASE_URL,
      model: config?.model ?? DEFAULT_MODEL,
      // The key itself never leaves the backend.
      hasKey: Boolean(config?.apiKey),
    };
  },

  'assistant.models': async (params?: { baseURL?: string; apiKey?: string }) => {
    const config = await loadConfig();
    // Unsaved edits in the settings dialog pass their own endpoint.
    const baseURL = (params?.baseURL ?? config?.baseURL ?? '').trim().replace(/\/+$/, '');
    const apiKey = (params?.apiKey ?? config?.apiKey ?? '').trim();
    if (!baseURL) return { ok: false, models: [] as string[] };
    try {
      const response = await fetch(`${baseURL}/models`, {
        headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
      });
      if (!response.ok) return { ok: false, models: [] as string[], error: `HTTP ${response.status}` };
      const payload = (await response.json()) as {
        data?: { id?: string }[];
        models?: { name?: string; model?: string }[];
      };
      const models = [
        ...(payload.data ?? []).map((item) => item.id ?? ''),
        ...(payload.models ?? []).map((item) => item.name ?? item.model ?? ''),
      ].filter((name) => name.length > 0);
      return { ok: true, models: [...new Set(models)].sort() };
    } catch (error) {
      return { ok: false, models: [] as string[], error: describeError(error) };
    }
  },

  'assistant.saveConfig': async (params: {
    baseURL?: string;
    model?: string;
    apiKey?: string;
  }) => {
    const existing = await loadConfig();
    const next: AssistantConfig = {
      baseURL: (params.baseURL ?? '').trim(),
      model: (params.model ?? '').trim(),
      // Local endpoints such as Ollama need no key, so it stays optional.
      apiKey: (params.apiKey ?? '').trim() || existing?.apiKey || '',
    };
    if (!next.baseURL || !next.model) {
      return { ok: false, error: 'Base URL and model are required.' };
    }
    try {
      await tjs.makeDir(CONFIG_DIR, { recursive: true });
      await tjs.writeFile(CONFIG_FILE, JSON.stringify(next, null, 2));
      return { ok: true };
    } catch (error) {
      return { ok: false, error: describeError(error) };
    }
  },

  'assistant.start': async (
    params: { id: string; messages: ChatMessage[] },
    app: TinyApp,
  ) => startChat(params, app),

  'assistant.cancel': async ({ id }: { id: string }) => {
    controllers.get(id)?.abort();
    return { ok: true };
  },
};

export function init(app: TinyApp) {
  // window is up; push events with app.push('event', data)
}

async function loadConfig(): Promise<AssistantConfig | null> {
  try {
    const raw = await tjs.readFile(CONFIG_FILE);
    const parsed = JSON.parse(new TextDecoder().decode(raw)) as Partial<AssistantConfig>;
    if (!parsed.baseURL || !parsed.model) return null;
    return { baseURL: parsed.baseURL, model: parsed.model, apiKey: parsed.apiKey ?? '' };
  } catch {
    return null;
  }
}

async function startChat(params: { id: string; messages: ChatMessage[] }, app: TinyApp) {
  const { id, messages } = params;
  const config = await loadConfig();
  if (!config) {
    return fail(app, id, 'No API key configured yet. Open Settings in the assistant bar.');
  }

  const controller = new AbortController();
  controllers.set(id, controller);

  try {
    const response = await fetch(`${config.baseURL.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({ model: config.model, messages, stream: true }),
      signal: controller.signal,
    });

    if (!response.ok || !response.body) {
      const detail = await response.text().catch(() => '');
      return fail(app, id, `HTTP ${response.status}${detail ? ` — ${detail.slice(0, 300)}` : ''}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;

    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '').trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');

        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') {
          finished = true;
          break;
        }

        const delta = readDelta(payload);
        if (delta) app.push('assistant', { id, type: 'delta', text: delta });
      }
    }

    app.push('assistant', { id, type: 'done' });
    return { ok: true };
  } catch (error) {
    if (controller.signal.aborted) {
      app.push('assistant', { id, type: 'done', cancelled: true });
      return { ok: true, cancelled: true };
    }
    return fail(app, id, describeError(error));
  } finally {
    controllers.delete(id);
  }
}

/** Pulls `choices[0].delta.content` out of one SSE data line. */
function readDelta(payload: string): string {
  try {
    const chunk = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[] };
    return chunk.choices?.[0]?.delta?.content ?? '';
  } catch {
    // Keep-alive comments and partial chunks are expected while streaming.
    return '';
  }
}

function fail(app: TinyApp, id: string, message: string) {
  app.push('assistant', { id, type: 'error', message });
  return { ok: false, error: message };
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
