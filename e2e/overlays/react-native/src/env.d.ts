declare module 'react-test-renderer' {
  import type { ReactElement } from 'react';
  export interface ReactTestNode {
    props: Record<string, unknown>;
    children: unknown[];
  }
  export interface ReactTestInstance {
    props: Record<string, unknown>;
    findByProps(props: Record<string, unknown>): ReactTestInstance;
  }
  export interface ReactTestRenderer {
    root: ReactTestInstance;
    unmount(): void;
  }
  export function create(element: ReactElement): ReactTestRenderer;
  export function act(callback: () => void | Promise<void>): Promise<void>;
  const TestRenderer: {
    create: typeof create;
    act: typeof act;
  };
  export default TestRenderer;
}

declare var global: typeof globalThis & Record<string, unknown>;

interface NodeRequire {
  (id: string): unknown;
  resolve(id: string): string;
}
declare var require: NodeRequire;
