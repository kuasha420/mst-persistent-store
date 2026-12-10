import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { debounce } from '../debounce';

describe('debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('delays execution until waitMilliseconds have elapsed and forwards latest args/this', () => {
    const fn = vi.fn(function (this: { prefix: string }, ...args: unknown[]) {
      return `${this.prefix}:${String(args[0])}`;
    });
    const debounced = debounce(fn, 100);
    const ctx = { prefix: 'ctx' };

    debounced.call(ctx, 'first');
    expect(debounced.isPending()).toBe(true);
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(50);
    debounced.call(ctx, 'second');
    expect(debounced.isPending()).toBe(true);

    vi.advanceTimersByTime(99);
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(debounced.isPending()).toBe(false);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.instances[0]).toBe(ctx);
    expect(fn).toHaveBeenCalledWith('second');
  });

  it('cancels pending invocation without calling func', () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 100);

    debounced('a');
    expect(debounced.isPending()).toBe(true);

    debounced.cancel();
    expect(debounced.isPending()).toBe(false);

    vi.advanceTimersByTime(200);
    expect(fn).not.toHaveBeenCalled();
  });

  it('flushes pending invocation immediately and clears timer', () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 100);
    const ctx = { id: 1 };

    debounced.call(ctx, 'flushed');
    expect(debounced.isPending()).toBe(true);

    debounced.flush();
    expect(debounced.isPending()).toBe(false);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.instances[0]).toBe(ctx);
    expect(fn).toHaveBeenCalledWith('flushed');

    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('flush is a no-op when nothing is pending', () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 100);

    expect(debounced.isPending()).toBe(false);
    debounced.flush();
    expect(fn).not.toHaveBeenCalled();
  });

  it('supports isImmediate: true without double-invoking on flush', () => {
    const fn = vi.fn();
    const debounced = debounce(fn, 100, { isImmediate: true });

    debounced('now');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('now');
    expect(debounced.isPending()).toBe(true);

    debounced('ignored-during-cooldown');
    debounced.flush();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(debounced.isPending()).toBe(false);

    debounced('after-flush');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith('after-flush');
  });
});
