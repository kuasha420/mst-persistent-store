import { describe, expect, it } from 'vitest';
import isDev from '../is-dev';

describe('isDev', () => {
  it('returns boolean __DEV__ when defined on globalThis', () => {
    const g = globalThis as { __DEV__?: unknown };
    const original = g.__DEV__;
    try {
      g.__DEV__ = true;
      expect(isDev()).toBe(true);
      g.__DEV__ = false;
      expect(isDev()).toBe(false);
    } finally {
      if (original === undefined) {
        delete g.__DEV__;
      } else {
        g.__DEV__ = original;
      }
    }
  });

  it('falls back to process.env.NODE_ENV when __DEV__ is not boolean', () => {
    const g = globalThis as { __DEV__?: unknown; process?: { env?: { NODE_ENV?: string } } };
    const origDev = g.__DEV__;
    const origEnv = g.process?.env?.NODE_ENV;
    try {
      delete g.__DEV__;
      if (g.process?.env) {
        g.process.env.NODE_ENV = 'development';
        expect(isDev()).toBe(true);

        g.process.env.NODE_ENV = 'production';
        expect(isDev()).toBe(false);

        g.process.env.NODE_ENV = '';
        expect(isDev()).toBe(false);
      }
    } finally {
      if (origDev !== undefined) {
        g.__DEV__ = origDev;
      }
      if (g.process?.env) {
        g.process.env.NODE_ENV = origEnv;
      }
    }
  });

  it('returns false when neither __DEV__ nor process.env.NODE_ENV is set', () => {
    const g = globalThis as { __DEV__?: unknown; process?: { env?: { NODE_ENV?: string } } };
    const origDev = g.__DEV__;
    const origEnv = g.process?.env?.NODE_ENV;
    try {
      delete g.__DEV__;
      if (g.process?.env) {
        delete g.process.env.NODE_ENV;
      }
      expect(isDev()).toBe(false);
    } finally {
      if (origDev !== undefined) {
        g.__DEV__ = origDev;
      }
      if (g.process?.env && origEnv !== undefined) {
        g.process.env.NODE_ENV = origEnv;
      }
    }
  });
});
