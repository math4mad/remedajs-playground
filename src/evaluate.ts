import * as R from 'remeda';
import * as Ramda from 'ramda';
import * as A from 'fp-ts/Array';
import * as E from 'fp-ts/Either';
import * as O from 'fp-ts/Option';
import * as T from 'fp-ts/Task';
import { flow, pipe } from 'fp-ts/function';
import { transform } from 'sucrase';

export type LogLevel = 'log' | 'info' | 'warn' | 'error' | 'debug';

export interface LogEntry {
  level: LogLevel;
  args: unknown[];
}

export type RunResult =
  | { ok: true; value: unknown; logs: LogEntry[]; duration: number }
  | { ok: false; error: unknown; logs: LogEntry[]; duration: number };

type AsyncFunctionConstructor = new (
  ...args: string[]
) => (...args: unknown[]) => Promise<unknown>;

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as
  AsyncFunctionConstructor;

// The evaluated snippet is compiled with `new Function`, which runs in global
// scope. Exposing the namespaces on `globalThis` keeps them available no matter
// how the bundler renames identifiers.
const fp = { A, E, O, T, pipe, flow };
const playgroundScope = globalThis as Record<string, unknown>;
playgroundScope.R = R;
playgroundScope.remeda = R;
playgroundScope.Ramda = Ramda;
playgroundScope.ramda = Ramda;
playgroundScope.fp = fp;

const originalConsole = {
  log: console.log,
  info: console.info,
  warn: console.warn,
  error: console.error,
  debug: console.debug,
};

// Collected logs are kept in a stack so two overlapping runs (possible when a
// snippet awaits) each get their own console output, and the real console is
// only restored once the last run finishes.
const activeRuns: LogEntry[][] = [];
let capturing = false;

function installConsoleCapture(): void {
  if (capturing) return;
  capturing = true;
  console.log = (...args: unknown[]) => emit('log', args);
  console.info = (...args: unknown[]) => emit('info', args);
  console.warn = (...args: unknown[]) => emit('warn', args);
  console.error = (...args: unknown[]) => emit('error', args);
  console.debug = (...args: unknown[]) => emit('debug', args);
}

function restoreConsole(): void {
  if (!capturing) return;
  capturing = false;
  console.log = originalConsole.log;
  console.info = originalConsole.info;
  console.warn = originalConsole.warn;
  console.error = originalConsole.error;
  console.debug = originalConsole.debug;
}

function emit(level: LogLevel, args: unknown[]): void {
  for (const logs of activeRuns) {
    logs.push({ level, args });
  }
}

/**
 * Runs a snippet and reports its value, console output and duration.
 *
 * Snippets are first TypeScript-stripped (type annotations are erased, not
 * checked), then evaluated through three paths: a single parenthesised
 * expression (supports object literals and `await`), a classic script whose
 * completion value is returned (mirrors browser consoles), and finally an
 * async function body so multi-statement snippets can use top-level `await`.
 */
export async function runCode(source: string): Promise<RunResult> {
  const logs: LogEntry[] = [];
  activeRuns.push(logs);
  installConsoleCapture();

  const started = performance.now();
  try {
    const value = await evaluate(source);
    return { ok: true, value, logs, duration: performance.now() - started };
  } catch (error) {
    return { ok: false, error, logs, duration: performance.now() - started };
  } finally {
    const index = activeRuns.indexOf(logs);
    if (index >= 0) activeRuns.splice(index, 1);
    if (activeRuns.length === 0) restoreConsole();
  }
}

/**
 * Erases TypeScript-only syntax so snippets can use annotations, generics and
 * interfaces. Types are stripped, not checked — runtime validation is still up
 * to the snippet (or to Fp-TS / Remeda helpers).
 */
function stripTypes(source: string): string {
  return transform(source, {
    transforms: ['typescript'],
    disableESTransforms: true,
  }).code;
}

async function evaluate(source: string): Promise<unknown> {
  const code = source.trim();
  if (code.length === 0) return undefined;

  const javascript = stripTypes(code);

  // 1. Single-expression path: object literals and awaits in one expression.
  const expression = compile(`"use strict";\nreturn (\n${javascript}\n);`);
  if (expression) return expression();

  // 2. Multi-statement path, evaluated as an async function body so top-level
  //    `await` works and declarations stay scoped between runs. The final
  //    expression is returned, mirroring the console's completion value.
  const trailing = lastExpressionLine(javascript);
  if (trailing) {
    const withReturn = compile(`"use strict";\n${javascript}\nreturn (\n${trailing}\n);`);
    if (withReturn) return withReturn();
  }

  // 3. Statements only (nothing to report as a value).
  const body = new AsyncFunction(`"use strict";\n${javascript}`);
  return (body as () => Promise<unknown>)();
}

/**
 * Compiles an async function body, returning null when it is not valid syntax.
 * Compilation never executes the snippet, so callers can probe freely.
 */
function compile(body: string): (() => Promise<unknown>) | null {
  try {
    return new AsyncFunction(body) as () => Promise<unknown>;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/** Returns the last non-empty, non-comment line, without a trailing semicolon. */
function lastExpressionLine(code: string): string | null {
  const lines = code.split('\n');
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].trim();
    if (line.length === 0 || line.startsWith('//')) continue;
    return line.replace(/;\s*$/, '');
  }
  return null;
}
