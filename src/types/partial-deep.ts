type BuiltIn =
  | Date
  | RegExp
  | ((...args: never[]) => unknown)
  | readonly unknown[]
  | ReadonlyMap<unknown, unknown>
  | ReadonlySet<unknown>;

export type PartialDeep<T> = T extends BuiltIn
  ? T
  : T extends object
    ? { [P in keyof T]?: PartialDeep<T[P]> }
    : T;
