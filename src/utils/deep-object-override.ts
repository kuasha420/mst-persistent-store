import { PartialDeep } from '../types/partial-deep';
import isObjectLike from './is-object-like';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  isObjectLike(value) &&
  !(value instanceof Date) &&
  !(value instanceof RegExp) &&
  !(value instanceof Map) &&
  !(value instanceof Set);

export default function deepObjectOverride<T extends Record<string, unknown>>(
  original: T,
  overrides?: PartialDeep<T>
): T {
  if (!overrides) {
    return original;
  }

  const result: Record<string, unknown> = { ...original };
  const overrideRecord = overrides as Record<string, unknown>;

  Object.keys(overrideRecord).forEach((key) => {
    const originalValue = original[key];
    const overrideValue = overrideRecord[key];

    if (overrideValue === undefined) {
      return;
    }

    if (isPlainObject(overrideValue)) {
      if (Object.keys(overrideValue).length === 0) {
        result[key] = {};
      } else if (isPlainObject(originalValue)) {
        result[key] = deepObjectOverride(
          originalValue,
          overrideValue as PartialDeep<Record<string, unknown>>
        );
      } else {
        result[key] = deepObjectOverride({}, overrideValue as PartialDeep<Record<string, unknown>>);
      }
    } else {
      result[key] = overrideValue;
    }
  });

  return result as T;
}

/**
 * Strips disallowed keys/subtrees from a snapshot before persistence so
 * transient state is never written to disk.
 */
export function applyDisallowListForWrite<T extends Record<string, unknown>>(
  snapshot: T,
  disallowList?: PartialDeep<T>
): T {
  if (!disallowList) {
    return snapshot;
  }

  const result: Record<string, unknown> = { ...snapshot };
  const disallowRecord = disallowList as Record<string, unknown>;

  Object.keys(disallowRecord).forEach((key) => {
    const disallowValue = disallowRecord[key];

    if (disallowValue === undefined) {
      return;
    }

    const snapshotValue = snapshot[key];

    if (isPlainObject(disallowValue)) {
      if (Object.keys(disallowValue).length === 0 || !isPlainObject(snapshotValue)) {
        delete result[key];
      } else {
        result[key] = applyDisallowListForWrite(
          snapshotValue,
          disallowValue as PartialDeep<Record<string, unknown>>
        );
      }
    } else {
      delete result[key];
    }
  });

  return result as T;
}

/**
 * Deeply merges a partial snapshot (e.g. from storage) over a base snapshot
 * (e.g. `init`) without mutating either input.
 */
export function deepMergeSnapshot<T extends Record<string, unknown>>(
  base: T,
  partial: PartialDeep<T>
): T {
  if (!partial) {
    return { ...base };
  }

  const result: Record<string, unknown> = { ...base };
  const partialRecord = partial as Record<string, unknown>;

  Object.keys(partialRecord).forEach((key) => {
    const partialValue = partialRecord[key];

    if (partialValue === undefined) {
      return;
    }

    const baseValue = base[key];

    if (isPlainObject(partialValue)) {
      if (isPlainObject(baseValue)) {
        result[key] = deepMergeSnapshot(
          baseValue,
          partialValue as PartialDeep<Record<string, unknown>>
        );
      } else {
        result[key] = deepMergeSnapshot({}, partialValue as PartialDeep<Record<string, unknown>>);
      }
    } else {
      result[key] = partialValue;
    }
  });

  return result as T;
}
