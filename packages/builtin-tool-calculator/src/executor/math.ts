import { all, create, isMatrix, isUnit } from 'mathjs';

const MAX_MATRIX_CELLS = 10_000;

function checkShape(dimensions: unknown[], square: boolean) {
  if (dimensions.length > 32) throw new Error('Matrix exceeds 32 dimensions');
  const sizes = dimensions.map(Number);
  if (square && sizes.length === 1) sizes.push(sizes[0]);
  let cells = 1;
  for (const size of sizes) {
    cells *= size;
    if (size > MAX_MATRIX_CELLS || cells > MAX_MATRIX_CELLS) {
      throw new Error('Matrix exceeds 10,000 cells');
    }
  }
}

function checkRange(args: unknown[]) {
  let [start, end, step] = args;
  if (typeof start === 'string') {
    const parts = start.split(':');
    start = parts[0];
    end = parts.at(-1);
    step = parts.length === 3 ? parts[1] : undefined;
  }
  const unit = isUnit(start) ? start.formatUnits() : undefined;
  const value = (arg: unknown) => (isUnit(arg) ? arg.toNumber(unit) : Number(arg));
  const increment = step === undefined || typeof step === 'boolean' ? 1 : value(step);
  if (increment === 0) return; // mathjs rejects a zero step.
  // mathjs's expression parser includes the end by default.
  const inclusive = args.at(-1) === true;
  const first = value(start);
  const intervals = (value(end) - first) / increment;
  const count = inclusive ? Math.floor(intervals) + 1 : Math.ceil(intervals);
  if (!Number.isFinite(count) || count > MAX_MATRIX_CELLS) {
    throw new Error('Range exceeds 10,000 cells');
  }
  if (typeof start === 'number' && count > 0 && start + increment === start) {
    throw new Error('Range step is too small');
  }
}

export function createCalculatorMath() {
  const math = create(all);

  // Check evaluated dimensions immediately before an allocation. This covers
  // variables and computed shapes while leaving evaluation to mathjs.
  const constructors = (
    [
      'zeros',
      'ones',
      'identity',
      'resize',
      'reshape',
      'matrixFromFunction',
      'random',
      'randomInt',
    ] as const
  ).map((name) => {
    const original = math[name];
    const bounded = (...args: unknown[]) => {
      const shape = name === 'resize' || name === 'reshape' ? args[1] : args[0];
      if (isMatrix(shape) || Array.isArray(shape)) {
        checkShape(isMatrix(shape) ? shape.toArray() : shape, name === 'identity');
      } else if (name === 'zeros' || name === 'ones' || name === 'identity') {
        // Variadic dimensions can end in a storage format such as "sparse".
        checkShape(
          args.filter((dimension) => typeof dimension !== 'string'),
          name === 'identity',
        );
      }
      return Reflect.apply(original, math, args);
    };
    return [name, bounded];
  });

  const range = math.range;
  const boundedRange = (...args: unknown[]) => {
    checkRange(args);
    return Reflect.apply(range, math, args);
  };
  // Preserve mathjs's inclusive range transform for both range() and a:b.
  const transform = (...args: unknown[]) =>
    typeof args.at(-1) === 'boolean' ? boundedRange(...args) : boundedRange(...args, true);
  math.import(
    { ...Object.fromEntries(constructors), range: Object.assign(boundedRange, { transform }) },
    { override: true },
  );
  return math;
}
