import { describe, expect, it } from 'vitest';
import deepObjectOverride, {
  applyDisallowListForWrite,
  deepMergeSnapshot,
} from '../deep-object-override';

describe('deepObjectOverride', () => {
  const original = {
    string: 'string',
    number: 1,
    boolean: true,
    object: {
      keyOne: 'value',
      keyTwo: 2,
      keyThree: ['one', 'two', 'three'],
    },
    deeplyNested: {
      keyOne: {
        keyTwo: {
          keyThree: {
            keyFour: 'value',
          },
        },
      },
    },
    array: [1, 2, 3],
  };

  it('should return the original object if no overrides are provided', () => {
    const result = deepObjectOverride(original);
    expect(result).toBe(original); // It should be the same object reference
  });

  it('should override simple properties', () => {
    const overrides = {
      string: 'new string',
      number: 2,
      boolean: false,
    };
    const expected = {
      string: 'new string',
      number: 2,
      boolean: false,
      object: {
        keyOne: 'value',
        keyTwo: 2,
        keyThree: ['one', 'two', 'three'],
      },
      deeplyNested: {
        keyOne: {
          keyTwo: {
            keyThree: {
              keyFour: 'value',
            },
          },
        },
      },
      array: [1, 2, 3],
    };
    const result = deepObjectOverride(original, overrides);
    expect(result).toEqual(expected);
  });

  it('should deeply override nested objects', () => {
    const overrides = {
      object: {
        keyOne: 'new value',
        keyTwo: 3,
        keyThree: ['four', 'five'],
      },
    };
    const expected = {
      string: 'string',
      number: 1,
      boolean: true,
      object: {
        keyOne: 'new value',
        keyTwo: 3,
        keyThree: ['four', 'five'],
      },
      deeplyNested: {
        keyOne: {
          keyTwo: {
            keyThree: {
              keyFour: 'value',
            },
          },
        },
      },
      array: [1, 2, 3],
    };
    const result = deepObjectOverride(original, overrides);
    expect(result).toEqual(expected);
  });

  it('should handle arrays within objects', () => {
    const overrides = {
      object: {
        keyThree: ['four', 'five'],
      },
    };
    const expected = {
      string: 'string',
      number: 1,
      boolean: true,
      object: {
        keyOne: 'value',
        keyTwo: 2,
        keyThree: ['four', 'five'],
      },
      deeplyNested: {
        keyOne: {
          keyTwo: {
            keyThree: {
              keyFour: 'value',
            },
          },
        },
      },
      array: [1, 2, 3],
    };
    const result = deepObjectOverride(original, overrides);
    expect(result).toEqual(expected);
  });

  it('should handle deeply nested arrays and objects', () => {
    const overrides = {
      deeplyNested: {
        keyOne: {
          keyTwo: {
            keyThree: {
              keyFour: 'new value',
            },
          },
        },
      },
    };
    const expected = {
      string: 'string',
      number: 1,
      boolean: true,
      object: {
        keyOne: 'value',
        keyTwo: 2,
        keyThree: ['one', 'two', 'three'],
      },
      deeplyNested: {
        keyOne: {
          keyTwo: {
            keyThree: {
              keyFour: 'new value',
            },
          },
        },
      },
      array: [1, 2, 3],
    };
    const result = deepObjectOverride(original, overrides);
    expect(result).toEqual(expected);
  });

  it('should replace the original value with an empty object if the override value is an empty object', () => {
    const overrides = {
      object: {},
      deeplyNested: {
        keyOne: {
          keyTwo: {
            keyThree: {},
          },
        },
      },
    };
    const expected = {
      string: 'string',
      number: 1,
      boolean: true,
      object: {},
      deeplyNested: {
        keyOne: {
          keyTwo: {
            keyThree: {},
          },
        },
      },
      array: [1, 2, 3],
    };
    const result = deepObjectOverride(original, overrides);
    expect(result).toEqual(expected);
  });

  it('should replace the original value with an empty array if the override value is an empty array', () => {
    const overrides = {
      object: {
        keyThree: [],
      },
      array: [],
    };
    const expected = {
      string: 'string',
      number: 1,
      boolean: true,
      object: {
        keyOne: 'value',
        keyTwo: 2,
        keyThree: [],
      },
      deeplyNested: {
        keyOne: {
          keyTwo: {
            keyThree: {
              keyFour: 'value',
            },
          },
        },
      },
      array: [],
    };
    const result = deepObjectOverride(original, overrides);
    expect(result).toEqual(expected);
  });

  it('applies disallowed keys even when missing or undefined on original without mutating original', () => {
    const partialOriginal: Record<string, unknown> = {
      string: 'keep',
      missingUndefined: undefined,
    };
    const overrides = {
      missingUndefined: 'default',
      addedNested: { flag: false },
    };

    const result = deepObjectOverride(partialOriginal, overrides);
    expect(result).toEqual({
      string: 'keep',
      missingUndefined: 'default',
      addedNested: { flag: false },
    });
    expect(partialOriginal).toEqual({
      string: 'keep',
      missingUndefined: undefined,
    });
    expect('addedNested' in partialOriginal).toBe(false);
  });
});

describe('applyDisallowListForWrite', () => {
  it('returns the snapshot as-is when disallowList is omitted', () => {
    const snapshot = { a: 1, b: { c: 2 } };
    expect(applyDisallowListForWrite(snapshot)).toBe(snapshot);
  });

  it('strips disallowed leaf keys and empty-object subtrees without mutating snapshot', () => {
    const snapshot = {
      user: { name: 'Alice', token: 'secret-jwt' },
      transient: { loading: true, error: 'boom' },
      count: 10,
    };

    const result = applyDisallowListForWrite(snapshot, {
      user: { token: '' },
      transient: {},
    });

    expect(result).toEqual({
      user: { name: 'Alice' },
      count: 10,
    });
    expect(snapshot).toEqual({
      user: { name: 'Alice', token: 'secret-jwt' },
      transient: { loading: true, error: 'boom' },
      count: 10,
    });
  });
});

describe('deepMergeSnapshot', () => {
  it('merges partial snapshot over base without mutating either input', () => {
    const base = {
      user: { name: 'Default', role: 'guest' },
      settings: { theme: 'light', notifications: true },
      count: 0,
    };
    const partial = {
      user: { name: 'Alice' },
      settings: {},
      count: 5,
    };

    const result = deepMergeSnapshot(base, partial);

    expect(result).toEqual({
      user: { name: 'Alice', role: 'guest' },
      settings: { theme: 'light', notifications: true },
      count: 5,
    });
    expect(base.user.name).toBe('Default');
    expect(base.count).toBe(0);
  });

  it('adds nested objects from partial when missing on base', () => {
    const base: Record<string, unknown> = { count: 1 };
    const partial = { extra: { enabled: true } };

    const result = deepMergeSnapshot(base, partial);
    expect(result).toEqual({ count: 1, extra: { enabled: true } });
    expect('extra' in base).toBe(false);
  });
});
