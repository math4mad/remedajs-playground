export type LibraryId = 'remeda' | 'ramda' | 'fp-ts';

export interface Example {
  id: string;
  name: string;
  library: LibraryId;
  code: string;
}

export const examples: Example[] = [
  {
    id: 'pipe',
    name: 'Pipe basics',
    library: 'remeda',
    code: `// Every Remeda function lives on \`R\`.
// Data-first:  R.map([1, 2, 3], (n) => n * 2)
// Data-last:   R.pipe([1, 2, 3], R.map((n) => n * 2))

R.pipe(
  [1, 2, 3, 4, 5, 6, 7, 8],
  R.map((n) => n * n),
  R.filter((n) => n % 2 === 0),
  R.sum(),
)`,
  },
  {
    id: 'users',
    name: 'Sort, filter & pick',
    library: 'remeda',
    code: `const users = [
  { name: 'Alice', age: 31, city: 'Berlin' },
  { name: 'Bob', age: 24, city: 'Paris' },
  { name: 'Carol', age: 29, city: 'Berlin' },
  { name: 'Dave', age: 17, city: 'Paris' },
];

R.pipe(
  users,
  R.filter((user) => user.age >= 18),
  R.sortBy(R.prop('age')),
  R.map(R.pick(['name', 'age'])),
)`,
  },
  {
    id: 'lazy',
    name: 'Lazy pipe + console',
    library: 'remeda',
    code: `// Remeda detects lazy steps inside \`pipe\` and defers the work.
// Watch the console: only the values \`take\` needs are computed.

R.pipe(
  [1, 1, 2, 2, 3, 4, 5, 6],
  R.map((value) => {
    console.log('iterate', value);
    return value;
  }),
  R.unique(),
  R.take(3),
)`,
  },
  {
    id: 'group',
    name: 'Group & aggregate',
    library: 'remeda',
    code: `const orders = [
  { id: 1, customer: 'Ada', total: 42 },
  { id: 2, customer: 'Grace', total: 18 },
  { id: 3, customer: 'Ada', total: 7 },
  { id: 4, customer: 'Linus', total: 95 },
  { id: 5, customer: 'Grace', total: 61 },
];

R.pipe(
  orders,
  R.groupBy(R.prop('customer')),
  R.mapValues((items) => R.sumBy(items, R.prop('total'))),
)`,
  },
  {
    id: 'objects',
    name: 'Object toolbox',
    library: 'remeda',
    code: `const product = { id: 7, name: 'Keyboard', price: 129, stock: 3 };

({
  withoutStock: R.omit(product, ['stock']),
  keys: R.keys(product),
  values: R.values(product),
  priceLabel: \`\${R.prop(product, 'price')} EUR\`,
  partitioned: R.partition([1, 2, 3, 4, 5, 6], (n) => n % 2 === 0),
})`,
  },
  {
    id: 'chunk',
    name: 'Chunk, unique & count',
    library: 'remeda',
    code: `const readings = [
  { sensor: 'a', value: 12 },
  { sensor: 'b', value: 7 },
  { sensor: 'a', value: 15 },
  { sensor: 'c', value: 9 },
];

({
  chunks: R.chunk([1, 2, 3, 4, 5, 6, 7], 3),
  firstPerSensor: R.uniqueBy(readings, R.prop('sensor')),
  perSensor: R.countBy(readings, R.prop('sensor')),
})`,
  },
  {
    id: 'strings',
    name: 'String helpers',
    library: 'remeda',
    code: `const title = 'the quick brown fox';

({
  camelCase: R.toCamelCase(title),
  kebabCase: R.toKebabCase(title),
  titleCase: R.toTitleCase(title),
  capitalized: R.capitalize('remeda'),
})`,
  },
  {
    id: 'typescript',
    name: 'TypeScript annotations',
    library: 'remeda',
    code: `// TypeScript annotations are stripped before the snippet runs.
const isDivisibleBy3 = (x: number) => x % 3 === 0;
const isDivisibleBy4 = (x: number) => x % 4 === 0;
const fns = [isDivisibleBy3, isDivisibleBy4];

({
  twelve: R.allPass(12, fns),
  eight: R.allPass(8, fns),
})`,
  },
  {
    id: 'typed-users',
    name: 'Typed users (TS)',
    library: 'remeda',
    code: `// A type alias needs an equals sign: this is TypeScript, not JS.
type User = {
  name: string;
  age: number;
  city: string;
};

const users: User[] = [
  { name: 'Alice', age: 31, city: 'Berlin' },
  { name: 'Bob', age: 24, city: 'Paris' },
  { name: 'Carol', age: 29, city: 'Berlin' },
  { name: 'Dave', age: 17, city: 'Paris' },
];

R.pipe(
  users,
  R.filter((user) => user.age >= 18),
  R.sortBy(R.prop('age')),
  R.map(R.pick(['name', 'age'])),
)`,
  },
  {
    id: 'ramda',
    name: 'Ramda (point-free)',
    library: 'ramda',
    code: `// Ramda is available as \`Ramda\` (also \`ramda\`).
const people = [
  { name: 'Alice', age: 31 },
  { name: 'Bob', age: 17 },
  { name: 'Carol', age: 29 },
];

Ramda.pipe(
  Ramda.filter(Ramda.propSatisfies((age) => age >= 18, 'age')),
  Ramda.map(Ramda.pick(['name', 'age'])),
  Ramda.sortBy(Ramda.prop('age')),
)(people)`,
  },
  {
    id: 'ramda-lenses',
    name: 'Lenses & assoc',
    library: 'ramda',
    code: `// Ramda lenses update nested data without mutating it.
const product = { name: 'Keyboard', price: 120 };

({
  discounted: Ramda.over(Ramda.lensProp('price'), Ramda.multiply(0.8), product),
  renamed: Ramda.assoc('name', 'Mechanical Keyboard', product),
  price: Ramda.view(Ramda.lensProp('price'), product),
})`,
  },
  {
    id: 'ramda-group',
    name: 'Group & aggregate',
    library: 'ramda',
    code: `const orders = [
  { id: 1, customer: 'Ada', total: 42 },
  { id: 2, customer: 'Grace', total: 18 },
  { id: 3, customer: 'Ada', total: 7 },
  { id: 4, customer: 'Linus', total: 95 },
];

Ramda.pipe(
  Ramda.groupBy(Ramda.prop('customer')),
  Ramda.map(Ramda.pipe(Ramda.pluck('total'), Ramda.sum)),
)(orders)`,
  },
  {
    id: 'ramda-compose',
    name: 'Compose & currying',
    library: 'ramda',
    code: `const slugify = Ramda.compose(
  Ramda.join('-'),
  Ramda.map(Ramda.toLower),
  Ramda.split(' '),
);

slugify('Functional Programming With Ramda')`,
  },
  {
    id: 'fp-ts',
    name: 'fp-ts (Option & Array)',
    library: 'fp-ts',
    code: `// fp-ts modules live under \`fp\`: fp.A (Array), fp.O (Option),
// fp.E (Either), fp.T (Task), plus fp.pipe and fp.flow.

const double = (n) => n * 2;

const total = fp.pipe(
  [1, 2, 3, 4, 5],
  fp.A.map(double),
  fp.A.filter((n) => n > 4),
  fp.A.reduce(0, (sum, n) => sum + n),
);

const safeDivide = (a, b) => (b === 0 ? fp.O.none : fp.O.some(a / b));
const ratio = fp.pipe(
  safeDivide(10, 4),
  fp.O.map(double),
  fp.O.getOrElse(() => 0),
);

({ total, ratio })`,
  },
  {
    id: 'fp-ts-either',
    name: 'Validation with Either',
    library: 'fp-ts',
    code: `// Either carries the failure instead of throwing.
const parseAge = (raw) => {
  const age = Number(raw);
  return Number.isFinite(age) && age >= 0
    ? fp.E.right(age)
    : fp.E.left('Invalid age: ' + raw);
};

({
  valid: fp.pipe(parseAge('42'), fp.E.map((age) => age + 1), fp.E.getOrElse(() => 0)),
  invalid: fp.pipe(parseAge('nope'), fp.E.map((age) => age + 1), fp.E.getOrElse(() => 0)),
})`,
  },
  {
    id: 'fp-ts-option',
    name: 'Safe lookup with Option',
    library: 'fp-ts',
    code: `// Option models a value that may be missing — no null checks.
const users = [
  { name: 'Ada', age: 36 },
  { name: 'Grace', age: 45 },
];

const findAge = (name) =>
  fp.pipe(
    fp.O.fromNullable(users.find((user) => user.name === name)),
    fp.O.map((user) => user.age),
  );

({
  grace: fp.pipe(findAge('Grace'), fp.O.getOrElse(() => 0)),
  missing: fp.pipe(findAge('Linus'), fp.O.getOrElse(() => 0)),
})`,
  },
  {
    id: 'fp-ts-task',
    name: 'Lazy async with Task',
    library: 'fp-ts',
    code: `// Task is a lazy async computation: nothing runs until invoked.
const delayedValue = (value) =>
  fp.pipe(
    fp.T.of(value),
    fp.T.map((n) => n * 2),
    fp.T.delay(200),
  );

delayedValue(21)()`,
  },
];

export interface Library {
  id: LibraryId;
  name: string;
  defaultCode: string;
}

export const libraries: Library[] = [
  { id: 'remeda', name: 'Remeda', defaultCode: examples[0].code },
  { id: 'ramda', name: 'Ramda', defaultCode: byId('ramda') },
  { id: 'fp-ts', name: 'fp-ts', defaultCode: byId('fp-ts') },
];

function byId(id: string): string {
  return examples.find((example) => example.id === id)?.code ?? '';
}

export const DEFAULT_CODE = examples[0].code;
