export type CodeLanguage = 'tsx' | 'ts' | 'json' | 'bash';

export type SyntaxTokenType =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'number'
  | 'type'
  | 'fn'
  | 'comment'
  | 'key'
  | 'punct'
  | 'special';

export interface SyntaxToken {
  type: SyntaxTokenType;
  value: string;
}

const TS_KEYWORDS = new Set([
  'abstract',
  'as',
  'asserts',
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'declare',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'from',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'infer',
  'instanceof',
  'interface',
  'is',
  'keyof',
  'let',
  'new',
  'null',
  'of',
  'override',
  'private',
  'protected',
  'public',
  'readonly',
  'return',
  'satisfies',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

const TS_BUILTIN_TYPES = new Set([
  'any',
  'bigint',
  'boolean',
  'never',
  'number',
  'object',
  'string',
  'symbol',
  'unknown',
]);

const SPECIAL_DIRECTIVES = new Set(['use client', 'use no memo']);

const BASH_COMMANDS = new Set([
  'bun',
  'cd',
  'echo',
  'export',
  'git',
  'node',
  'npm',
  'npx',
  'pnpm',
  'yarn',
]);

const BASH_SUBCOMMANDS = new Set([
  'add',
  'create',
  'dlx',
  'exec',
  'i',
  'install',
  'remove',
  'run',
  'skills',
  'uninstall',
  'upgrade',
]);

const pushToken = (tokens: SyntaxToken[], type: SyntaxTokenType, value: string) => {
  if (!value) return;
  const prev = tokens[tokens.length - 1];
  if (prev && prev.type === type && type === 'plain') {
    prev.value += value;
    return;
  }
  tokens.push({ type, value });
};

const isIdentStart = (ch: string) => /[A-Za-z_$]/.test(ch);
const isIdentPart = (ch: string) => /[A-Za-z0-9_$]/.test(ch);
const isDigit = (ch: string) => ch >= '0' && ch <= '9';

const readQuotedString = (code: string, start: number, quote: string): number => {
  let i = start + 1;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '\\') {
      i += i + 1 < code.length ? 2 : 1;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    if (ch === '\n' && quote !== '`') {
      return i;
    }
    i += 1;
  }
  return code.length;
};

const readTsNumber = (code: string, start: number): number => {
  const slice = code.slice(start);
  const match =
    /^(?:0[xX][0-9a-fA-F_]+n?|0[bB][01_]+n?|0[oO][0-7_]+n?|(?:0|[1-9][0-9_]*)(?:\.[0-9_]+)?(?:[eE][+-]?[0-9_]+)?n?|\.[0-9_]+(?:[eE][+-]?[0-9_]+)?)/.exec(
      slice
    );
  return match ? start + match[0].length : start;
};

const findNextNonSpace = (code: string, from: number): number => {
  let i = from;
  while (i < code.length && (code[i] === ' ' || code[i] === '\t')) {
    i += 1;
  }
  return i;
};

const prevNonPlainToken = (tokens: SyntaxToken[]): SyntaxToken | undefined => {
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    if (tokens[i].type !== 'plain' && tokens[i].type !== 'comment') {
      return tokens[i];
    }
  }
  return undefined;
};

const tokenizeTsChunk = (
  code: string,
  start: number,
  end: number,
  isTsx: boolean,
  tokens: SyntaxToken[],
  stopOnBraceClose: boolean
): number => {
  let i = start;
  let braceDepth = 0;

  while (i < end) {
    const ch = code[i];

    if (stopOnBraceClose && ch === '}' && braceDepth === 0) {
      return i;
    }

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      let j = i + 1;
      while (
        j < end &&
        (code[j] === ' ' || code[j] === '\t' || code[j] === '\n' || code[j] === '\r')
      ) {
        j += 1;
      }
      pushToken(tokens, 'plain', code.slice(i, j));
      i = j;
      continue;
    }

    // Line comment
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      const stop = nl === -1 || nl > end ? end : nl;
      pushToken(tokens, 'comment', code.slice(i, stop));
      i = stop;
      continue;
    }

    // Block comment
    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      const stop = close === -1 || close + 2 > end ? end : close + 2;
      pushToken(tokens, 'comment', code.slice(i, stop));
      i = stop;
      continue;
    }

    // Single or double quoted string
    if (ch === '\'' || ch === '"') {
      const stop = Math.min(end, readQuotedString(code, i, ch));
      const raw = code.slice(i, stop);
      const inner =
        raw.length >= 2 && raw[raw.length - 1] === ch ? raw.slice(1, -1) : '';
      pushToken(tokens, SPECIAL_DIRECTIVES.has(inner) ? 'special' : 'string', raw);
      i = stop;
      continue;
    }

    // Template literal with ${...} support
    if (ch === '`') {
      let segStart = i;
      i += 1;
      while (i < end) {
        const tc = code[i];
        if (tc === '\\') {
          i += i + 1 < end ? 2 : 1;
          continue;
        }
        if (tc === '`') {
          i += 1;
          pushToken(tokens, 'string', code.slice(segStart, i));
          segStart = i;
          break;
        }
        if (tc === '$' && code[i + 1] === '{') {
          pushToken(tokens, 'string', code.slice(segStart, i));
          pushToken(tokens, 'punct', '${');
          i += 2;
          i = tokenizeTsChunk(code, i, end, isTsx, tokens, true);
          if (i < end && code[i] === '}') {
            pushToken(tokens, 'punct', '}');
            i += 1;
          }
          segStart = i;
          continue;
        }
        i += 1;
      }
      if (segStart < i) {
        pushToken(tokens, 'string', code.slice(segStart, i));
      }
      continue;
    }

    // Numbers
    if (isDigit(ch) || (ch === '.' && i + 1 < end && isDigit(code[i + 1]))) {
      const stop = Math.min(end, readTsNumber(code, i));
      if (stop > i) {
        pushToken(tokens, 'number', code.slice(i, stop));
        i = stop;
        continue;
      }
    }

    // JSX opening / closing tags in TSX (e.g., <CodeEditorStage, </div, </>)
    if (isTsx && ch === '<') {
      if (code[i + 1] === '/' && isIdentStart(code[i + 2] ?? '')) {
        pushToken(tokens, 'punct', '</');
        i += 2;
        let j = i + 1;
        while (j < end && (isIdentPart(code[j]) || code[j] === '.')) {
          j += 1;
        }
        pushToken(tokens, 'type', code.slice(i, j));
        i = j;
        continue;
      }
      if (code[i + 1] === '>') {
        pushToken(tokens, 'punct', '<>');
        i += 2;
        continue;
      }
      if (code[i + 1] === '/' && code[i + 2] === '>') {
        pushToken(tokens, 'punct', '</>');
        i += 3;
        continue;
      }
      if (isIdentStart(code[i + 1] ?? '')) {
        const prev = prevNonPlainToken(tokens);
        const likelyTag =
          !prev ||
          prev.type === 'punct' ||
          prev.type === 'keyword' ||
          prev.value === '=>' ||
          prev.value === 'return';
        if (likelyTag) {
          pushToken(tokens, 'punct', '<');
          i += 1;
          let j = i + 1;
          while (j < end && (isIdentPart(code[j]) || code[j] === '.')) {
            j += 1;
          }
          pushToken(tokens, 'type', code.slice(i, j));
          i = j;
          continue;
        }
      }
    }

    // Identifiers, keywords, types, functions
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < end && isIdentPart(code[j])) {
        j += 1;
      }
      const word = code.slice(i, j);
      const prev = prevNonPlainToken(tokens);
      const afterDot = prev?.type === 'punct' && prev.value === '.';
      const nextIdx = findNextNonSpace(code, j);
      const nextChar = code[nextIdx];
      const isCall = nextChar === '(' || (nextChar === '?' && code[nextIdx + 1] === '.' && code[nextIdx + 2] === '(');

      if (TS_KEYWORDS.has(word) && !afterDot) {
        pushToken(tokens, 'keyword', word);
      } else if (word === 'NaN' || word === 'Infinity') {
        pushToken(tokens, 'number', word);
      } else if (/^[A-Z]/.test(word)) {
        pushToken(tokens, 'type', word);
      } else if (TS_BUILTIN_TYPES.has(word) && !afterDot && !isCall) {
        pushToken(tokens, 'type', word);
      } else if (isCall) {
        pushToken(tokens, 'fn', word);
      } else {
        pushToken(tokens, 'plain', word);
      }
      i = j;
      continue;
    }

    // Multi-character operators and punctuation
    const rest = code.slice(i, Math.min(end, i + 3));
    if (
      rest === '...' ||
      rest === '===' ||
      rest === '!==' ||
      rest === '??=' ||
      rest === '&&=' ||
      rest === '||='
    ) {
      pushToken(tokens, 'punct', rest);
      i += 3;
      continue;
    }

    const two = code.slice(i, Math.min(end, i + 2));
    if (
      two === '=>' ||
      two === '==' ||
      two === '!=' ||
      two === '<=' ||
      two === '>=' ||
      two === '&&' ||
      two === '||' ||
      two === '??' ||
      two === '?.' ||
      two === '++' ||
      two === '--' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/=' ||
      two === '/>'
    ) {
      pushToken(tokens, 'punct', two);
      i += 2;
      continue;
    }

    if (stopOnBraceClose) {
      if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth -= 1;
    }

    if ('{}()[].,:;+-*/%<>=&|^~!@#?'.includes(ch)) {
      pushToken(tokens, 'punct', ch);
    } else {
      pushToken(tokens, 'plain', ch);
    }
    i += 1;
  }

  return i;
};

const tokenizeJson = (code: string): SyntaxToken[] => {
  const tokens: SyntaxToken[] = [];
  let i = 0;

  while (i < code.length) {
    const ch = code[i];

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      let j = i + 1;
      while (
        j < code.length &&
        (code[j] === ' ' || code[j] === '\t' || code[j] === '\n' || code[j] === '\r')
      ) {
        j += 1;
      }
      pushToken(tokens, 'plain', code.slice(i, j));
      i = j;
      continue;
    }

    if (ch === '"') {
      const stop = readQuotedString(code, i, '"');
      const raw = code.slice(i, stop);
      let after = stop;
      while (
        after < code.length &&
        (code[after] === ' ' || code[after] === '\t' || code[after] === '\r' || code[after] === '\n')
      ) {
        after += 1;
      }
      const isKey = code[after] === ':';
      if (isKey) {
        const inner =
          raw.length >= 2 && raw[raw.length - 1] === '"' ? raw.slice(1, -1) : '';
        pushToken(
          tokens,
          inner === '__mstPersistentStoreVersion' ? 'special' : 'key',
          raw
        );
      } else {
        pushToken(tokens, 'string', raw);
      }
      i = stop;
      continue;
    }

    if (ch === '-' || isDigit(ch)) {
      const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(
        code.slice(i)
      );
      if (match) {
        pushToken(tokens, 'number', match[0]);
        i += match[0].length;
        continue;
      }
    }

    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < code.length && isIdentPart(code[j])) {
        j += 1;
      }
      const word = code.slice(i, j);
      if (word === 'true' || word === 'false' || word === 'null') {
        pushToken(tokens, 'keyword', word);
      } else {
        pushToken(tokens, 'plain', word);
      }
      i = j;
      continue;
    }

    if ('{}[]:,'.includes(ch)) {
      pushToken(tokens, 'punct', ch);
    } else {
      pushToken(tokens, 'plain', ch);
    }
    i += 1;
  }

  return tokens;
};

const tokenizeBash = (code: string): SyntaxToken[] => {
  const tokens: SyntaxToken[] = [];
  let i = 0;
  let expectingCommand = true;
  let sawCommand = false;

  while (i < code.length) {
    const ch = code[i];

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      let j = i + 1;
      let hasNewline = ch === '\n';
      while (
        j < code.length &&
        (code[j] === ' ' || code[j] === '\t' || code[j] === '\n' || code[j] === '\r')
      ) {
        if (code[j] === '\n') hasNewline = true;
        j += 1;
      }
      const prev = prevNonPlainToken(tokens);
      const lineContinued = prev?.type === 'punct' && prev.value === '\\';
      if (hasNewline && !lineContinued) {
        expectingCommand = true;
        sawCommand = false;
      }
      pushToken(tokens, 'plain', code.slice(i, j));
      i = j;
      continue;
    }

    if (ch === '#') {
      const nl = code.indexOf('\n', i);
      const stop = nl === -1 ? code.length : nl;
      pushToken(tokens, 'comment', code.slice(i, stop));
      i = stop;
      continue;
    }

    if (ch === '\'' || ch === '"') {
      const stop = readQuotedString(code, i, ch);
      pushToken(tokens, 'string', code.slice(i, stop));
      expectingCommand = false;
      i = stop;
      continue;
    }

    // Command chaining operators reset command position
    const two = code.slice(i, i + 2);
    if (two === '&&' || two === '||') {
      pushToken(tokens, 'punct', two);
      expectingCommand = true;
      sawCommand = false;
      i += 2;
      continue;
    }

    if (ch === ';' || ch === '|' || ch === '\\' || ch === '=') {
      pushToken(tokens, 'punct', ch);
      if (ch === ';' || ch === '|') {
        expectingCommand = true;
        sawCommand = false;
      }
      i += 1;
      continue;
    }

    // Read bare word / flag / package name
    let j = i;
    while (
      j < code.length &&
      !/[\s'"`;|&=]/.test(code[j]) &&
      !(code[j] === '\\' && (code[j + 1] === '\n' || code[j + 1] === '\r'))
    ) {
      j += 1;
    }
    const word = code.slice(i, j);

    if (word.startsWith('-')) {
      const eqIdx = word.indexOf('=');
      if (eqIdx > 0) {
        pushToken(tokens, 'type', word.slice(0, eqIdx));
        pushToken(tokens, 'punct', '=');
        pushToken(tokens, 'string', word.slice(eqIdx + 1));
      } else {
        pushToken(tokens, 'type', word);
      }
    } else if (expectingCommand && BASH_COMMANDS.has(word)) {
      pushToken(tokens, 'fn', word);
      expectingCommand = false;
      sawCommand = true;
    } else if (sawCommand && BASH_SUBCOMMANDS.has(word)) {
      pushToken(tokens, 'keyword', word);
      expectingCommand = false;
    } else if (expectingCommand) {
      pushToken(tokens, 'fn', word);
      expectingCommand = false;
      sawCommand = true;
    } else if (word === 'mst-persistent-store' || word.endsWith('/mst-persistent-store')) {
      pushToken(tokens, 'special', word);
    } else {
      pushToken(tokens, 'string', word);
    }

    i = j;
  }

  return tokens;
};

export const tokenizeCode = (code: string, language: CodeLanguage): SyntaxToken[] => {
  if (!code) return [];
  if (language === 'json') return tokenizeJson(code);
  if (language === 'bash') return tokenizeBash(code);
  const tokens: SyntaxToken[] = [];
  tokenizeTsChunk(code, 0, code.length, language === 'tsx', tokens, false);
  return tokens;
};

export const tokenizeLines = (code: string, language: CodeLanguage): SyntaxToken[][] => {
  const normalized = code.replace(/\r\n?/g, '\n');
  const tokens = tokenizeCode(normalized, language);
  const lines: SyntaxToken[][] = [[]];

  for (const token of tokens) {
    if (!token.value.includes('\n')) {
      lines[lines.length - 1].push(token);
      continue;
    }
    const parts = token.value.split('\n');
    if (parts[0].length > 0) {
      lines[lines.length - 1].push({ type: token.type, value: parts[0] });
    }
    for (let idx = 1; idx < parts.length; idx += 1) {
      const nextLine: SyntaxToken[] = [];
      if (parts[idx].length > 0) {
        nextLine.push({ type: token.type, value: parts[idx] });
      }
      lines.push(nextLine);
    }
  }

  return lines;
};
