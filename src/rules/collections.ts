import type { Context, ESTree } from '@oxlint/plugins';
import {
  inferKind,
  isFunction,
  isIdentifier,
  isNumber,
  methodName,
  type Node,
  propertyName,
  receiver,
} from '../ast.js';
import { rule } from '../rule.js';

interface Write {
  object: string;
  key: string;
  value: Node;
}

/** A statement that stores a value under a fixed key: `a[k] = v` or `map.set(k, v)`. */
function describeWrite(context: Context, statement: Node): Write | null {
  if (statement.type !== 'ExpressionStatement') return null;
  const { expression } = statement;
  let object: Node;
  let key: Node;
  let value: Node;
  if (expression.type === 'AssignmentExpression') {
    const { left } = expression;
    if (expression.operator !== '=' || left.type !== 'MemberExpression' || !left.computed) {
      return null;
    }
    object = left.object;
    key = left.property;
    value = expression.right;
  } else if (expression.type === 'CallExpression') {
    if (expression.arguments.length !== 2 || methodName(expression) !== 'set') return null;
    object = receiver(expression);
    [key, value] = expression.arguments as Node[];
  } else {
    return null;
  }
  if (key.type !== 'Literal' && key.type !== 'Identifier') return null;
  if (object.type !== 'Identifier' && object.type !== 'MemberExpression') return null;
  const { sourceCode } = context;
  return { object: sourceCode.getText(object), key: sourceCode.getText(key), value };
}

export const noElementOverwrite = rule({
  description: 'Disallow replacing a collection element right after setting it',
  type: 'problem',
  needle: /\]\s*=|\bset\b/,
  create(context) {
    function check(statements: readonly Node[]): void {
      let object = '';
      /** The statement that last wrote each key. Its line is only read for a report. */
      const writes = new Map<string, Node>();
      for (const statement of statements) {
        const write = describeWrite(context, statement);
        if (!write) {
          object = '';
          continue;
        }
        // A value that mentions the collection or calls something may read what was stored before.
        const text = context.sourceCode.getText(write.value);
        if (write.object !== object || text.includes(write.object) || text.includes('(')) {
          object = write.object;
          writes.clear();
        }
        const previous = writes.get(write.key);
        if (previous) {
          context.report({
            node: statement,
            message: `This replaces the value set for the same key on line ${previous.loc.start.line}, which was never read.`,
          });
        }
        writes.set(write.key, statement);
      }
    }
    return {
      Program: (node) => check(node.body),
      BlockStatement: (node) => check(node.body),
      StaticBlock: (node) => check(node.body),
      SwitchCase: (node) => check(node.consequent),
    };
  },
});

const WRITERS = new Set(
  'add clear copyWithin delete fill pop push reverse set shift sort splice unshift'.split(' ')
);

const READERS = new Set(
  (
    'at concat entries every filter find findIndex findLast findLastIndex flat flatMap forEach ' +
    'get has includes indexOf join keys lastIndexOf map reduce reduceRight slice some ' +
    'toReversed toSorted values'
  ).split(' ')
);

/** `[]`, `new Array()`, `new Map()` or `new Set()`. */
function isEmptyCollection(node: Node): boolean {
  if (node.type === 'ArrayExpression') return node.elements.length === 0;
  return (
    node.type === 'NewExpression' &&
    node.arguments.length === 0 &&
    (isIdentifier(node.callee, 'Array') ||
      isIdentifier(node.callee, 'Map') ||
      isIdentifier(node.callee, 'Set'))
  );
}

const isWordCharacter = (character: string | undefined): boolean =>
  character !== undefined && /[\w$]/.test(character);

/** The method called in text like `.push(`, or an empty string. */
function methodAt(text: string, dot: number): string {
  METHOD.lastIndex = dot;
  return METHOD.exec(text)?.[1] ?? '';
}

const METHOD = /\.\s*(\w+)/y;

/** Judges a mention of a variable by the text before it and the next character after it. */
type Mention = (text: string, start: number, next: number) => boolean;

const mayBeWrite: Mention = (text, _start, next) =>
  text[next] === '[' || (text[next] === '.' && WRITERS.has(methodAt(text, next)));

const mayBeRead: Mention = (text, start, next) =>
  text[next] === ')'
    ? /\bof\s+$/.test(text.slice(Math.max(0, start - 16), start))
    : text[next] === '.' && READERS.has(methodAt(text, next));

/**
 * Whether the text of every mention of `name` between `start` and `end` passes `accepts`.
 *
 * Looking up references makes oxlint build the scope tree of the whole file. `const list = []` is
 * in most files, and nearly always some mention like `return list` already settles it.
 */
function everyMention(
  text: string,
  name: string,
  start: number,
  end: number,
  accepts: Mention
): boolean {
  for (let i = text.indexOf(name, start); i !== -1 && i < end; i = text.indexOf(name, i + 1)) {
    let next = i + name.length;
    if (isWordCharacter(text[i - 1]) || isWordCharacter(text[next])) continue;
    while (text.charCodeAt(next) <= 32) next++;
    if (!accepts(text, i, next)) return false;
  }
  return true;
}

/** Uses of a local collection that starts empty, or null if it is something else. */
function localUses(
  context: Context,
  node: ESTree.VariableDeclarator,
  accepts: Mention
): { name: string; uses: Node[] } | null {
  const { id, init } = node;
  if (id.type !== 'Identifier' || !init || !isEmptyCollection(init)) return null;
  const block = (node.parent as Node).parent as Node;
  if (block.type === 'ExportNamedDeclaration') return null;
  const { sourceCode } = context;
  if (!everyMention(sourceCode.text, id.name, init.range[1], block.range[1], accepts)) return null;

  const uses =
    sourceCode
      .getDeclaredVariables(node)[0]
      ?.references.filter((ref) => !ref.init)
      .map((ref) => ref.identifier as Node) ?? [];
  return uses.length > 0 ? { name: id.name, uses } : null;
}

/** Whether a use only changes the collection and ignores the result. */
function isWriteOnly(use: Node): boolean {
  const member = use.parent as Node;
  if (member.type !== 'MemberExpression' || member.object !== use) return false;
  const parent = member.parent as Node;
  if (parent.parent?.type !== 'ExpressionStatement') return false;
  if (parent.type === 'AssignmentExpression') {
    return parent.left === member && parent.operator === '=';
  }
  return (
    parent.type === 'CallExpression' &&
    parent.callee === member &&
    WRITERS.has(propertyName(member) ?? '')
  );
}

export const noUnusedCollection = rule({
  description: 'Disallow collections that are filled but never read',
  type: 'problem',
  needle: /\[\s*\]|\bnew\b/,
  create: (context) => ({
    VariableDeclarator(node) {
      const local = localUses(context, node, mayBeWrite);
      if (!local?.uses.every(isWriteOnly)) return;
      context.report({
        node: node.id,
        message: `\`${local.name}\` is filled, but its contents are never read.`,
      });
    },
  }),
});

/** Whether a use only reads the contents of the collection. */
function isReadOnly(use: Node): boolean {
  const member = use.parent as Node;
  if (member.type === 'ForOfStatement') return member.right === use;
  if (member.type !== 'MemberExpression' || member.object !== use) return false;
  const parent = member.parent as Node;
  return (
    parent.type === 'CallExpression' &&
    parent.callee === member &&
    READERS.has(propertyName(member) ?? '')
  );
}

export const noEmptyCollection = rule({
  description: 'Disallow reading a collection that is always empty',
  type: 'problem',
  needle: /\[\s*\]|\bnew\b/,
  create: (context) => ({
    VariableDeclarator(node) {
      const local = localUses(context, node, mayBeRead);
      if (!local?.uses.every(isReadOnly)) return;
      context.report({
        node: node.id,
        message: `\`${local.name}\` is always empty. Nothing is ever added to it.`,
      });
    },
  }),
});

const FLIPPED: Partial<Record<string, string>> = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' };

/** Reads `a < 0` and `0 > a` as the same comparison. */
function comparedWithZero(node: ESTree.BinaryExpression): { value: Node; operator: string } | null {
  if (isNumber(node.right, 0)) return { value: node.left as Node, operator: node.operator };
  const operator = FLIPPED[node.operator];
  return operator && isNumber(node.left as Node, 0) ? { value: node.right, operator } : null;
}

export const noCollectionSizeMischeck = rule({
  description: 'Disallow `length` and `size` comparisons that are always true or always false',
  type: 'problem',
  needle: /\b(?:length|size)\b/,
  create: (context) => ({
    BinaryExpression(node) {
      const comparison = comparedWithZero(node);
      if (comparison?.operator !== '<' && comparison?.operator !== '>=') return;
      // `a?.length >= 0` is a ChainExpression and false when `a` is missing, so it does something.
      const name = propertyName(comparison.value);
      if (name !== 'length' && name !== 'size') return;
      context.report({
        node,
        message: `\`${name}\` is never negative, so this is always ${comparison.operator === '>='}.`,
      });
    },
  }),
});

export const indexOfCompareToPositiveNumber = rule({
  description: 'Disallow `indexOf(x) > 0`, which ignores the first element',
  type: 'problem',
  needle: /\bindexOf\b/,
  create: (context) => ({
    BinaryExpression(node) {
      const comparison = comparedWithZero(node);
      if (comparison?.operator !== '>') return;
      const { value } = comparison;
      if (value.type !== 'CallExpression' || methodName(value) !== 'indexOf') return;
      // For strings this is often deliberate, like looking for an `@` that is not at the start.
      if (inferKind(receiver(value)) === 'string') return;
      context.report({
        node,
        message: 'This ignores a match at index 0. Use `includes()`, or `>= 1` if that is intended.',
      });
    },
  }),
});

export const reduceInitialValue = rule({
  description: 'Require an initial value for `reduce()`, which throws on empty arrays without one',
  type: 'problem',
  needle: /\breduce(?:Right)?\b/,
  create: (context) => ({
    CallExpression(node) {
      const name = methodName(node);
      if ((name !== 'reduce' && name !== 'reduceRight') || node.arguments.length !== 1) return;
      if (!isFunction(node.arguments[0])) return;
      const array = receiver(node);
      const isFilled =
        array.type === 'ArrayExpression' &&
        array.elements.some((element) => element && element.type !== 'SpreadElement');
      if (isFilled) return;
      context.report({
        node: (node.callee as ESTree.MemberExpression).property,
        message: `Pass an initial value. Without one, \`${name}()\` throws if the array is empty.`,
      });
    },
  }),
});
