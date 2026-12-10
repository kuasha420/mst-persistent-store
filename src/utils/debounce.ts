/**
 * A function that emits a side effect and does not return anything.
 */
export type Procedure = (...args: unknown[]) => void;

export type Options = {
  isImmediate: boolean;
};

export type DebouncedFunction<F extends Procedure> = ((
  this: ThisParameterType<F>,
  ...args: Parameters<F>
) => void) & {
  cancel: () => void;
  flush: () => void;
  isPending: () => boolean;
};

export function debounce<F extends Procedure>(
  func: F,
  waitMilliseconds = 50,
  options: Options = {
    isImmediate: false,
  }
): DebouncedFunction<F> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let pendingInvoke: (() => void) | undefined;

  const invokePending = () => {
    const invoke = pendingInvoke;
    pendingInvoke = undefined;
    invoke?.();
  };

  const debounced = function (this: ThisParameterType<F>, ...args: Parameters<F>) {
    const shouldCallNow = options.isImmediate && timeoutId === undefined;

    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }

    if (options.isImmediate) {
      timeoutId = setTimeout(() => {
        timeoutId = undefined;
      }, waitMilliseconds);

      if (shouldCallNow) {
        func.apply(this, args);
      }
      return;
    }

    pendingInvoke = () => {
      func.apply(this, args);
    };

    timeoutId = setTimeout(() => {
      timeoutId = undefined;
      invokePending();
    }, waitMilliseconds);
  } as DebouncedFunction<F>;

  debounced.cancel = () => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
    pendingInvoke = undefined;
  };

  debounced.flush = () => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
      timeoutId = undefined;
    }
    invokePending();
  };

  debounced.isPending = () => timeoutId !== undefined;

  return debounced;
}
