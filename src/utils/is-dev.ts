declare const __DEV__: boolean | undefined;
declare const process: { env?: { NODE_ENV?: string } } | undefined;

const isDev = (): boolean => {
  try {
    if (typeof __DEV__ === 'boolean') {
      return __DEV__;
    }

    if (
      typeof process !== 'undefined' &&
      typeof process?.env?.NODE_ENV === 'string' &&
      process.env.NODE_ENV.length > 0
    ) {
      return process.env.NODE_ENV === 'development';
    }

    return false;
  } catch {
    return false;
  }
};

export default isDev;
