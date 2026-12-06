const MAX_DEPTH = 6;
const MAX_ITEMS = 100;
const MAX_STRING_LENGTH = 2000;

/**
 * Turns an arbitrary runtime value into a readable, console-like string.
 * Never throws: getters that blow up, circular objects and exotic values
 * all degrade to a placeholder.
 */
export function inspect(value: unknown): string {
  return formatValue(value, 0, new WeakSet<object>());
}

function formatValue(value: unknown, depth: number, seen: WeakSet<object>): string {
  if (value === null) return 'null';

  switch (typeof value) {
    case 'undefined':
      return 'undefined';
    case 'string':
      return formatString(value);
    case 'number':
      return Object.is(value, -0) ? '-0' : String(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'bigint':
      return `${value}n`;
    case 'symbol':
      return value.toString();
    case 'function':
      return formatFunction(value);
    default:
      break;
  }

  const object = value as object;
  if (seen.has(object)) return '[Circular]';
  if (depth >= MAX_DEPTH) return Array.isArray(object) ? '[Array]' : '[Object]';

  seen.add(object);
  try {
    if (object instanceof Error) return String(object);
    if (object instanceof Date) return formatDate(object);
    if (object instanceof RegExp) return String(object);
    if (object instanceof Promise) return '[Promise]';
    if (object instanceof Map) return formatMap(object, depth, seen);
    if (object instanceof Set) return formatSet(object, depth, seen);
    if (ArrayBuffer.isView(object)) return formatTypedArray(object);
    if (Array.isArray(object)) return formatArray(object, depth, seen);
    return formatObject(object, depth, seen);
  } catch {
    return '[Unserializable]';
  } finally {
    seen.delete(object);
  }
}

function formatString(value: string): string {
  const text =
    value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
  return JSON.stringify(text);
}

function formatFunction(value: Function): string {
  const source = Function.prototype.toString.call(value);
  const name = value.name;
  if (/^\s*class[\s{]/.test(source)) {
    return name ? `[class ${name}]` : '[class (anonymous)]';
  }
  return name ? `[Function: ${name}]` : '[Function (anonymous)]';
}

function formatDate(value: Date): string {
  const time = value.getTime();
  return Number.isNaN(time) ? 'Invalid Date' : `Date(${value.toISOString()})`;
}

function formatArray(
  value: readonly unknown[],
  depth: number,
  seen: WeakSet<object>,
): string {
  const items = value
    .slice(0, MAX_ITEMS)
    .map((item) => formatValue(item, depth + 1, seen));
  const hidden = value.length - items.length;
  if (hidden > 0) items.push(`… ${hidden} more`);
  return formatEntries('[', items, ']', depth);
}

function formatMap(
  value: Map<unknown, unknown>,
  depth: number,
  seen: WeakSet<object>,
): string {
  if (value.size === 0) return 'Map(0) {}';
  const entries: string[] = [];
  for (const [key, item] of value) {
    if (entries.length >= MAX_ITEMS) {
      entries.push(`… ${value.size - entries.length} more`);
      break;
    }
    entries.push(
      `${formatValue(key, depth + 1, seen)} => ${formatValue(item, depth + 1, seen)}`,
    );
  }
  return `Map(${value.size}) ${formatEntries('{', entries, '}', depth)}`;
}

function formatSet(
  value: Set<unknown>,
  depth: number,
  seen: WeakSet<object>,
): string {
  if (value.size === 0) return 'Set(0) {}';
  const entries: string[] = [];
  for (const item of value) {
    if (entries.length >= MAX_ITEMS) {
      entries.push(`… ${value.size - entries.length} more`);
      break;
    }
    entries.push(formatValue(item, depth + 1, seen));
  }
  return `Set(${value.size}) ${formatEntries('{', entries, '}', depth)}`;
}

function formatTypedArray(value: ArrayBufferView): string {
  const name = value.constructor.name || 'TypedArray';
  const length = (value as unknown as { length?: number }).length;
  if (typeof length !== 'number') return `${name} {}`;
  const items = Array.from(value as unknown as ArrayLike<number>)
    .slice(0, MAX_ITEMS)
    .map((item) => String(item));
  if (length > MAX_ITEMS) items.push(`… ${length - MAX_ITEMS} more`);
  return `${name}(${length}) [${items.join(', ')}]`;
}

function formatObject(
  value: object,
  depth: number,
  seen: WeakSet<object>,
): string {
  const keys = Object.keys(value);
  const constructor = constructorName(value);

  if (keys.length === 0) {
    return constructor !== 'Object' ? `${constructor} {}` : '{}';
  }

  const entries = keys.map((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    const entryValue =
      descriptor && 'value' in descriptor
        ? descriptor.value
        : (value as Record<string, unknown>)[key];
    return `${formatKey(key)}: ${formatValue(entryValue, depth + 1, seen)}`;
  });

  const body = formatEntries('{', entries, '}', depth);
  return constructor !== 'Object' ? `${constructor} ${body}` : body;
}

function constructorName(value: object): string {
  const prototype = Object.getPrototypeOf(value) as {
    constructor?: { name?: string };
  } | null;
  const name = prototype?.constructor?.name;
  return name || 'Object';
}

function formatKey(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

/**
 * Renders `[a, b, c]`-style collections, switching to one item per line when
 * a child is already multi-line or the inline form gets too wide.
 */
function formatEntries(
  open: string,
  entries: string[],
  close: string,
  depth: number,
): string {
  if (entries.length === 0) return `${open}${close}`;

  const inline = `${open}${entries.join(', ')}${close}`;
  const shouldWrap = entries.some((entry) => entry.includes('\n')) || inline.length > 76;
  if (!shouldWrap) return inline;

  const indent = '  '.repeat(depth + 1);
  const closingIndent = '  '.repeat(depth);
  // Children already indent their own continuation lines using absolute depth,
  // so only the first line of each entry needs the extra indent here.
  const lines = entries.map((entry) => indent + entry);
  return `${open}\n${lines.join(',\n')}\n${closingIndent}${close}`;
}
