declare const __DEV__: boolean | undefined;
declare const process: { env: { NODE_ENV?: string } };

const isDev = (): boolean => {
  try {
    if (typeof __DEV__ === 'boolean') {
      return __DEV__;
    }

    const nodeEnv = process.env.NODE_ENV;
    if (typeof nodeEnv === 'string' && nodeEnv.length > 0) {
      return nodeEnv === 'development';
    }

    return false;
  } catch {
    return false;
  }
};

export default isDev;
