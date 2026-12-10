import { autorun } from 'mobx';
import { getSnapshot, IAnyModelType, types } from 'mobx-state-tree';
import { describe, expect, it } from 'vitest';
import { hydrateStore } from '../hydrate-store';

describe('hydrateStore', () => {
  it('returns status "full" with empty recoveredPaths for a valid snapshot', () => {
    const Store = types.model('Store', {
      name: types.string,
      count: types.number,
      active: types.boolean,
    });

    const store = Store.create({ name: 'init', count: 0, active: false });
    const result = hydrateStore(Store, store, { name: 'loaded', count: 42, active: true });

    expect(result).toEqual({ status: 'full', recoveredPaths: [] });
    expect(getSnapshot(store)).toEqual({ name: 'loaded', count: 42, active: true });
  });

  it('rethrows when options.partialHydration is false', () => {
    const Store = types.model('Store', {
      name: types.string,
      count: types.number,
    });

    const store = Store.create({ name: 'init', count: 0 });
    expect(() =>
      hydrateStore(Store, store, { name: 123, count: 'bad' }, { partialHydration: false })
    ).toThrow(/mobx-state-tree/);
    expect(getSnapshot(store)).toEqual({ name: 'init', count: 0 });
  });

  it.each([
    {
      label: 'string',
      propType: types.string,
      initial: 'init',
      valid: 'ok',
      invalid: 123,
    },
    {
      label: 'number',
      propType: types.number,
      initial: 1,
      valid: 3.14,
      invalid: 'nan',
    },
    {
      label: 'integer',
      propType: types.integer,
      initial: 10,
      valid: 20,
      invalid: 3.5,
    },
    {
      label: 'float',
      propType: types.float,
      initial: 1.5,
      valid: 2.75,
      invalid: 'nope',
    },
    {
      label: 'finite',
      propType: types.finite,
      initial: 5,
      valid: 99.5,
      invalid: Infinity,
    },
    {
      label: 'boolean',
      propType: types.boolean,
      initial: false,
      valid: true,
      invalid: 'true',
    },
    {
      label: 'Date',
      propType: types.Date,
      initial: 1700000000000,
      valid: 1710000000000,
      invalid: 'not-a-date',
    },
    {
      label: 'null',
      propType: types.null,
      initial: null,
      valid: null,
      invalid: 'not-null',
    },
    {
      label: 'undefined',
      propType: types.undefined,
      initial: undefined,
      valid: undefined,
      invalid: null,
    },
    {
      label: 'literal',
      propType: types.literal('v4'),
      initial: 'v4' as const,
      valid: 'v4' as const,
      invalid: 'v3',
    },
    {
      label: 'enumeration',
      propType: types.enumeration('Theme', ['light', 'dark']),
      initial: 'light' as const,
      valid: 'dark' as const,
      invalid: 'sepia',
    },
  ])(
    'recovers invalid $label while preserving sibling valid fields',
    ({ propType, initial, valid, invalid }) => {
      const Store = types.model('PrimitiveStore', {
        target: propType,
        sibling: types.string,
      });

      const store = Store.create({ target: initial as never, sibling: 'init-sibling' });

      // Valid snapshot succeeds
      const fullRes = hydrateStore(Store, store, { target: valid, sibling: 'next-sibling' });
      expect(fullRes).toEqual({ status: 'full', recoveredPaths: [] });
      expect(getSnapshot(store)).toEqual({ target: valid, sibling: 'next-sibling' });

      // Reset and hydrate with invalid target
      const store2 = Store.create({ target: initial as never, sibling: 'init-sibling' });
      const partialRes = hydrateStore(Store, store2, {
        target: invalid,
        sibling: 'preserved-sibling',
      });
      expect(partialRes.status).toBe('partial');
      expect(partialRes.recoveredPaths).toEqual(['/target']);
      expect(getSnapshot(store2)).toEqual({ target: initial, sibling: 'preserved-sibling' });
    }
  );

  it('handles maybe and maybeNull types', () => {
    const Store = types.model('MaybeStore', {
      optUndef: types.maybe(types.string),
      optNull: types.maybeNull(types.number),
    });

    const store = Store.create({ optUndef: 'init', optNull: 10 });
    const res = hydrateStore(Store, store, { optUndef: 999, optNull: 'bad' });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toEqual(['/optUndef', '/optNull']);
    expect(getSnapshot(store)).toEqual({ optUndef: undefined, optNull: null });
  });

  it('handles optional primitive, model, and factory defaults', () => {
    const Sub = types.model('Sub', {
      a: types.string,
      b: types.number,
    });

    let factoryCalls = 0;
    const Store = types.model('OptionalStore', {
      label: types.optional(types.string, 'default-label'),
      sub: types.optional(Sub, { a: 'def-a', b: 1 }),
      fromFactory: types.optional(Sub, () => {
        factoryCalls += 1;
        return { a: `factory-${factoryCalls}`, b: 99 };
      }),
    });

    const store = Store.create({});
    const res = hydrateStore(Store, store, {
      label: 42,
      sub: { a: 'kept-a', b: 'bad-b' },
      fromFactory: 'not-an-object',
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toEqual(['/label', '/sub/b', '/fromFactory']);
    expect(store.label).toBe('default-label');
    expect(getSnapshot(store.sub)).toEqual({ a: 'kept-a', b: 1 });
    expect(store.fromFactory.b).toBe(99);
    expect(store.fromFactory.a).toMatch(/^factory-/);
  });

  it('recovers nested models while preserving valid sibling subtrees', () => {
    const Profile = types.model('Profile', {
      bio: types.string,
      age: types.optional(types.number, 18),
    });
    const Store = types.model('NestedStore', {
      user: types.model('User', {
        name: types.string,
        profile: Profile,
      }),
      theme: types.string,
    });

    const store = Store.create({
      user: { name: 'Init', profile: { bio: 'Init bio', age: 20 } },
      theme: 'light',
    });

    const res = hydrateStore(Store, store, {
      user: {
        name: 'Alice',
        profile: { bio: 123, age: 'invalid' },
      },
      theme: 'dark',
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toEqual(['/user/profile/bio', '/user/profile/age']);
    expect(getSnapshot(store)).toEqual({
      user: {
        name: 'Alice',
        profile: { bio: 'Init bio', age: 18 },
      },
      theme: 'dark',
    });
  });

  it('drops invalid array items without sparse holes and partially recovers model items', () => {
    const Todo = types.model('Todo', {
      id: types.string,
      done: types.optional(types.boolean, false),
    });
    const Store = types.model('ArrayStore', {
      numbers: types.array(types.number),
      todos: types.array(Todo),
    });

    const store = Store.create({ numbers: [0], todos: [] });
    const res = hydrateStore(Store, store, {
      numbers: [1, 'bad', 2, null, 3],
      todos: [
        { id: 't1', done: 'not-bool' },
        'completely-invalid',
        { id: 999, done: true },
        { id: 't2', done: true },
      ],
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toEqual([
      '/numbers/1',
      '/numbers/3',
      '/todos/0/done',
      '/todos/1',
      '/todos/2/id',
    ]);
    expect(getSnapshot(store)).toEqual({
      numbers: [1, 2, 3],
      todos: [
        { id: 't1', done: false },
        { id: 't2', done: true },
      ],
    });
  });

  it('handles map types including "/" and "~" keys natively', () => {
    const Entry = types.model('Entry', {
      count: types.number,
      note: types.optional(types.string, 'empty'),
    });
    const Store = types.model('MapStore', {
      entries: types.map(Entry),
      flags: types.map(types.boolean),
    });

    const store = Store.create({});
    const res = hydrateStore(Store, store, {
      entries: {
        'a/b': { count: 1, note: 123 },
        'c~d': { count: 'bad', note: 'drop-me' },
        'e~1/f': { count: 5, note: 'valid' },
      },
      flags: {
        'slash/key': true,
        'tilde~key': 'not-bool',
      },
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toEqual([
      '/entries/a~1b/note',
      '/entries/c~0d/count',
      '/flags/tilde~0key',
    ]);
    expect(getSnapshot(store)).toEqual({
      entries: {
        'a/b': { count: 1, note: 'empty' },
        'e~1/f': { count: 5, note: 'valid' },
      },
      flags: {
        'slash/key': true,
      },
    });
  });

  it('handles union types including complex object branches', () => {
    const TextBlock = types.model('TextBlock', {
      kind: types.literal('text'),
      body: types.string,
      align: types.optional(types.string, 'left'),
    });
    const CountBlock = types.model('CountBlock', {
      kind: types.literal('count'),
      value: types.number,
    });
    const Store = types.model('UnionStore', {
      primitiveUnion: types.union(types.string, types.number),
      block: types.union(TextBlock, CountBlock),
    });

    const store = Store.create({
      primitiveUnion: 'init',
      block: { kind: 'count', value: 0 },
    });

    const res = hydrateStore(Store, store, {
      primitiveUnion: false,
      block: { kind: 'text', body: 'hello', align: 42 },
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toEqual(['/primitiveUnion', '/block/align']);
    expect(getSnapshot(store)).toEqual({
      primitiveUnion: 'init',
      block: { kind: 'text', body: 'hello', align: 'left' },
    });
  });

  it('handles recursive late types', () => {
    const TreeNode: IAnyModelType = types.model('TreeNode', {
      label: types.string,
      children: types.array(types.late(() => TreeNode)),
    });
    const Store = types.model('LateStore', {
      root: TreeNode,
    });

    const store = Store.create({
      root: { label: 'root-init', children: [] },
    });

    const res = hydrateStore(Store, store, {
      root: {
        label: 'root',
        children: [
          { label: 'child-1', children: [{ label: 123, children: [] }] },
          { label: null, children: [] },
        ],
      },
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toEqual([
      '/root/children/0/children/0/label',
      '/root/children/1/label',
    ]);
    expect(getSnapshot(store)).toEqual({
      root: {
        label: 'root',
        children: [{ label: 'child-1', children: [] }],
      },
    });
  });

  it('handles refinement and frozen types', () => {
    const PositiveInt = types.refinement(
      'PositiveInt',
      types.integer,
      (v) => typeof v === 'number' && v > 0
    );
    const Store = types.model('RefinementFrozenStore', {
      positive: PositiveInt,
      meta: types.frozen({ version: 1 }),
    });

    const store = Store.create({
      positive: 1,
      meta: { version: 1 },
    });

    const res = hydrateStore(Store, store, {
      positive: -5,
      meta: () => 'functions-are-not-frozen-serializable',
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toEqual(['/positive', '/meta']);
    expect(getSnapshot(store)).toEqual({
      positive: 1,
      meta: { version: 1 },
    });
  });

  it('recovers dangling references when referenced items are dropped', () => {
    const Item = types.model('Item', {
      id: types.identifier,
      title: types.string,
    });
    const Store = types.model('RefStore', {
      items: types.array(Item),
      selected: types.maybe(types.reference(Item)),
      pinned: types.array(types.reference(Item)),
    });

    // Case 1: without active observer
    const store1 = Store.create({
      items: [{ id: '1', title: 'One' }],
      selected: '1',
      pinned: ['1'],
    });
    const res1 = hydrateStore(Store, store1, {
      items: [
        { id: '1', title: 123 }, // invalid title -> item '1' dropped
        { id: '2', title: 'Two' },
      ],
      selected: '1', // now dangling
      pinned: ['1', '2'], // '1' is dangling, '2' is valid
    });

    expect(res1.status).toBe('partial');
    expect(res1.recoveredPaths).toContain('/items/0/title');
    expect(res1.recoveredPaths).toContain('/selected');
    expect(res1.recoveredPaths).toContain('/pinned/0');
    expect(store1.selected).toBeUndefined();
    expect(store1.pinned.map((p) => p.id)).toEqual(['2']);

    // Case 2: with active MobX autorun observing store.selected
    const store2 = Store.create({
      items: [{ id: '1', title: 'One' }],
      selected: '1',
      pinned: [],
    });
    const dispose = autorun(() => {
      void store2.selected;
    });
    try {
      const res2 = hydrateStore(Store, store2, {
        items: [{ id: '1', title: false }],
        selected: '1',
        pinned: [],
      });
      expect(res2.status).toBe('partial');
      expect(res2.recoveredPaths).toContain('/items/0/title');
      expect(res2.recoveredPaths).toContain('/selected');
      expect(store2.selected).toBeUndefined();
    } finally {
      dispose();
    }
  });

  it('recovers from dangling references when store also has types.optional(NestedModel, {})', () => {
    const Item = types.model('Item', {
      id: types.identifier,
      title: types.string,
    });
    const NestedSettings = types.model('NestedSettings', {
      theme: types.optional(types.string, 'light'),
    });
    const Store = types.model('NestedOptionalRefStore', {
      items: types.array(Item),
      selected: types.maybe(types.reference(Item)),
      settings: types.optional(NestedSettings, {}),
    });

    const store = Store.create({
      items: [{ id: '1', title: 'One' }],
      selected: '1',
    });

    const res = hydrateStore(Store, store, {
      items: [
        { id: '1', title: 123 }, // invalid title -> item '1' dropped
        { id: '2', title: 'Two' },
      ],
      selected: '1', // now dangling
      settings: { theme: 'dark' },
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toContain('/items/0/title');
    expect(res.recoveredPaths).toContain('/selected');
    expect(store.selected).toBeUndefined();
    expect(store.settings.theme).toBe('dark');
  });

  it('cleans up dangling reference when types.maybeNull(types.reference(...)) is the only reference field', () => {
    const Item = types.model('Item', {
      id: types.identifier,
      title: types.string,
    });
    const Store = types.model('MaybeNullOnlyRefStore', {
      items: types.array(Item),
      selected: types.maybeNull(types.reference(Item)),
    });

    const store = Store.create({
      items: [{ id: '1', title: 'One' }],
      selected: '1',
    });

    const res = hydrateStore(Store, store, {
      items: [
        { id: '1', title: 123 }, // invalid title -> item '1' dropped
        { id: '2', title: 'Two' },
      ],
      selected: '1', // now dangling
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toContain('/items/0/title');
    expect(res.recoveredPaths).toContain('/selected');
    expect(store.selected).toBeNull();
  });

  it.each([null, undefined, 'corrupt', 123, []])(
    'recovers from corrupt non-object root snapshot: %p',
    (corruptRoot) => {
      const Store = types.model('RootStore', {
        name: types.string,
        count: types.number,
      });

      const store = Store.create({ name: 'initial', count: 7 });
      const res = hydrateStore(Store, store, corruptRoot);

      expect(res).toEqual({ status: 'partial', recoveredPaths: ['/'] });
      expect(getSnapshot(store)).toEqual({ name: 'initial', count: 7 });
    }
  );

  it('recovers deep invalid leaf inside types.late() recursive tree while preserving valid siblings', () => {
    interface TreeNodeModel {
      name: string;
      weight: number;
      children: TreeNodeModel[];
    }
    const TreeNode: IAnyModelType = types.model('TreeNode', {
      name: types.string,
      weight: types.optional(types.number, 1),
      children: types.optional(types.array(types.late((): typeof TreeNode => TreeNode)), []),
    });

    const store = TreeNode.create({
      name: 'root',
      weight: 10,
      children: [
        {
          name: 'branch-a',
          weight: 2,
          children: [{ name: 'leaf-a', weight: 3, children: [] }],
        },
      ],
    });

    const res = hydrateStore(TreeNode, store, {
      name: 'root-hydrated',
      weight: 20,
      children: [
        {
          name: 'branch-a',
          weight: 5,
          children: [
            {
              name: 'leaf-a',
              weight: 'bad-weight',
              children: [],
            },
          ],
        },
        {
          name: 'branch-b',
          weight: 8,
          children: [],
        },
      ],
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toContain('/children/0/children/0/weight');
    const snap = getSnapshot(store) as TreeNodeModel;
    expect(snap.name).toBe('root-hydrated');
    expect(snap.weight).toBe(20);
    expect(snap.children[0].weight).toBe(5);
    expect(snap.children[0].children[0].name).toBe('leaf-a');
    expect(snap.children[0].children[0].weight).toBe(1);
    expect(snap.children[1]).toEqual({ name: 'branch-b', weight: 8, children: [] });
  });

  it('preserves valid types.custom values and falls back cleanly on invalid types.custom values', () => {
    const IsoDate = types.custom<string, Date>({
      name: 'IsoDate',
      fromSnapshot(value) {
        if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
          throw new Error('Invalid ISO date');
        }
        return new Date(value);
      },
      toSnapshot(value) {
        return value.toISOString();
      },
      isTargetType(value): value is Date {
        return value instanceof Date;
      },
      getValidationMessage(value) {
        if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
          return '';
        }
        return 'Expected valid ISO date string';
      },
    });

    const EventStore = types.model('EventStore', {
      title: types.string,
      createdAt: IsoDate,
      updatedAt: IsoDate,
    });

    const initialCreated = '2025-01-01T00:00:00.000Z';
    const initialUpdated = '2025-01-02T00:00:00.000Z';
    const store = EventStore.create({
      title: 'Initial',
      createdAt: initialCreated,
      updatedAt: initialUpdated,
    });

    const res = hydrateStore(EventStore, store, {
      title: 'Hydrated',
      createdAt: '2026-06-15T12:00:00.000Z',
      updatedAt: 'not-a-date',
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toEqual(['/updatedAt']);
    expect(store.title).toBe('Hydrated');
    expect(store.createdAt.toISOString()).toBe('2026-06-15T12:00:00.000Z');
    expect(store.updatedAt.toISOString()).toBe(initialUpdated);
  });

  it('handles types.refinement inside types.union and types.optional cleanly', () => {
    const PositiveInt = types.refinement(
      'PositiveInt',
      types.number,
      (val) => Number.isInteger(val) && val > 0
    );
    const ConfigStore = types.model('ConfigStore', {
      retries: types.optional(PositiveInt, 3),
      portOrAuto: types.union(PositiveInt, types.literal('auto')),
    });

    const store = ConfigStore.create({
      retries: 3,
      portOrAuto: 'auto',
    });

    // Valid values kept
    const okRes = hydrateStore(ConfigStore, store, {
      retries: 5,
      portOrAuto: 8080,
    });
    expect(okRes).toEqual({ status: 'full', recoveredPaths: [] });
    expect(store.retries).toBe(5);
    expect(store.portOrAuto).toBe(8080);

    // Failing refinements recover cleanly
    const partialRes = hydrateStore(ConfigStore, store, {
      retries: -2,
      portOrAuto: 0,
    });
    expect(partialRes.status).toBe('partial');
    expect(partialRes.recoveredPaths).toEqual(expect.arrayContaining(['/retries', '/portOrAuto']));
    expect(store.retries).toBe(3);
    expect(store.portOrAuto).toBe(8080);
  });

  it('handles escaped / and ~ map keys with sibling corruption and valid/dangling references', () => {
    const Flag = types.model('Flag', {
      id: types.identifier,
      enabled: types.boolean,
    });
    const FlagStore = types.model('FlagStore', {
      flags: types.map(Flag),
      primary: types.maybe(types.reference(Flag)),
      secondary: types.maybe(types.reference(Flag)),
    });

    const store = FlagStore.create({
      flags: {
        'feature/beta': { id: 'feature/beta', enabled: true },
        'user~mode': { id: 'user~mode', enabled: false },
      },
      primary: 'feature/beta',
      secondary: 'user~mode',
    });

    const res = hydrateStore(FlagStore, store, {
      flags: {
        'feature/beta': { id: 'feature/beta', enabled: true },
        'user~mode': { id: 'user~mode', enabled: 'invalid-bool' },
      },
      primary: 'feature/beta',
      secondary: 'user~mode',
    });

    expect(res.status).toBe('partial');
    expect(res.recoveredPaths).toContain('/flags/user~0mode/enabled');
    expect(res.recoveredPaths).toContain('/secondary');
    expect(store.flags.get('feature/beta')?.enabled).toBe(true);
    expect(store.flags.get('user~mode')).toBeUndefined();
    expect(store.primary?.id).toBe('feature/beta');
    expect(store.secondary).toBeUndefined();
  });
});
