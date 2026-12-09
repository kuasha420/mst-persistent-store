const isDev = (): boolean => {
  try {
    const devFlag = (globalThis as { __DEV__?: unknown }).__DEV__;
    if (typeof devFlag === 'boolean') {
      return devFlag;
    }

    const nodeEnv = (globalThis as { process?: { env?: { NODE_ENV?: unknown } } }).process?.env
      ?.NODE_ENV;
    if (typeof nodeEnv === 'string' && nodeEnv.length > 0) {
      return nodeEnv === 'development';
    }

    const mode = (import.meta as { env?: { MODE?: unknown } }).env?.MODE;
    if (typeof mode === 'string' && mode.length > 0) {
      return mode === 'development';
    }

    return false;
  } catch {
    return false;
  }
};

export default isDev;
