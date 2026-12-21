import type { ESTree } from '@oxlint/plugins';
import {
  enclosingFunction,
  findNode,
  isFunction,
  isLoop,
  methodName,
  type Node,
  propertyName,
  sameNode,
} from '../ast.js';
import { rule } from '../rule.js';

/**
 * Comparisons, `&&` and `||` are left out, because oxlint's own `no-self-compare` and
 * `const-comparisons` cover them.
 */
const SUSPICIOUS_TWICE = new Set(['??', '-', '/', '%', '&', '|', '^']);

/** Whether evaluating an expression twice can give two different values. */
function isVolatile(node: Node): boolean {
  switch (node.type) {
    case 'CallExpression':
    case 'NewExpression':
    case 'TaggedTemplateExpression':
    case 'UpdateExpression':
    case 'AssignmentExpression':
    case 'AwaitExpression':
    case 'YieldExpression':
      return true;
    default:
      return false;
  }
}

export const noIdenticalExpressions = rule({
  description: 'Disallow the same expression on both sides of `-`, `/`, `%`, `??` or a bitwise operator',
  type: 'problem',
  needle: /\?\?|[-/%&|^]/,
  create(context) {
    function check(node: ESTree.BinaryExpression | ESTree.LogicalExpression): void {
      const { left, right, operator } = node;
      if (left.type !== right.type || left.type === 'Literal') return;
      if (!SUSPICIOUS_TWICE.has(operator)) return;
      const keys = context.sourceCode.visitorKeys;
      if (!sameNode(keys, left as Node, right) || findNode(keys, right, isVolatile)) return;
      context.report({ node, message: `Both sides of \`${operator}\` are the same.` });
    }
    return { BinaryExpression: check, LogicalExpression: check };
  },
});

/** Whether `node` is in the condition of a loop in the same function. */
function isInLoopTest(node: Node): boolean {
  let child = node;
  let parent = node.parent as Node | null;
  while (parent && !isFunction(parent)) {
    if (isLoop(parent)) return 'test' in parent && parent.test === child;
    child = parent;
    parent = parent.parent as Node | null;
  }
  return false;
}

/** Whether a loop in the same function runs `node` again without creating `regex` again. */
function isRepeatedWithout(node: Node, regex: Node): boolean {
  for (let parent = node.parent as Node | null; parent; parent = parent.parent as Node | null) {
    if (isFunction(parent)) return false;
    if (isLoop(parent) && (regex.range[0] < parent.range[0] || regex.range[1] > parent.range[1])) {
      return true;
    }
  }
  return false;
}

/** A regular expression literal with the `g` or `y` flag, which keeps a `lastIndex` between calls. */
function isStateful(node: Node | null | undefined): node is ESTree.RegExpLiteral {
  return node?.type === 'Literal' && 'regex' in node && !!node.regex && /[gy]/.test(node.regex.flags);
}

// The two handlers look at the places where such an expression matters. Visiting every `Literal`
// to find them would be several times as many calls.
export const statefulRegex = rule({
  description: 'Disallow uses of `g` and `y` regular expressions that break because of `lastIndex`',
  type: 'problem',
  needle: /\/[a-z]*[gy]/,
  create: (context) => ({
    CallExpression({ callee }) {
      if (callee.type !== 'MemberExpression' || !isStateful(callee.object)) return;
      // With `test()` the flag changes nothing here, as every iteration starts at 0 anyway.
      if (propertyName(callee) !== 'exec' || !isInLoopTest(callee)) return;
      context.report({
        node: callee.object,
        message:
          'This regular expression is created again for each iteration, so the loop may never end. Store it in a variable first.',
      });
    },
    VariableDeclarator(declarator) {
      const node = declarator.init;
      if (!isStateful(node)) return;
      const uses =
        context.sourceCode
          .getDeclaredVariables(declarator)[0]
          ?.references.filter((ref) => !ref.init)
          .map((ref) => ref.identifier as Node) ?? [];
      // Code that handles lastIndex itself knows about it.
      if (uses.some((use) => propertyName(use.parent as Node) === 'lastIndex')) return;
      const home = enclosingFunction(node);
      for (const use of uses) {
        const call = (use.parent as Node).parent as Node | null;
        if (call?.type !== 'CallExpression' || call.callee !== use.parent) continue;
        if (methodName(call) !== 'test' || isInLoopTest(call)) continue;
        // A single call right where the expression is created is safe, unless a loop repeats it.
        const isOnlyCall = uses.length === 1 && enclosingFunction(use) === home;
        if (isOnlyCall && !isRepeatedWithout(call, node)) continue;
        const flag = node.regex.flags.includes('g') ? 'g' : 'y';
        context.report({
          node: call,
          message: `With the \`${flag}\` flag, \`test()\` continues after the previous match, so the same input can give different results. Remove the flag.`,
        });
      }
    },
  }),
});
