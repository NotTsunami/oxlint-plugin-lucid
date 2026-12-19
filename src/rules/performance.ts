import type { ESTree } from '@oxlint/plugins';
import {
  enclosingFunction,
  inferKind,
  isIdentifier,
  methodName,
  type Node,
  propertyName,
  receiver,
} from '../ast.js';
import { Imports } from '../imports.js';
import { rule } from '../rule.js';

/** Whether an expression always has the same value, whatever function it is in. */
function isConstant(node: Node | null): boolean {
  switch (node?.type) {
    case 'Literal':
      return true;
    case 'Identifier':
      return node.name === 'undefined';
    case 'UnaryExpression':
      return isConstant(node.argument);
    case 'TemplateLiteral':
      return node.expressions.length === 0;
    case 'ArrayExpression':
      return node.elements.every(isConstant);
    case 'ObjectExpression':
      return node.properties.every(
        (property) => property.type === 'Property' && !property.computed && isConstant(property.value)
      );
    default:
      return false;
  }
}

export const hoistIntlFormatters = rule({
  description: 'Create `Intl` formatters once, not on every call',
  needle: /\bIntl\b/,
  create: (context) => ({
    NewExpression(node) {
      const { callee } = node;
      if (callee.type !== 'MemberExpression' || !isIdentifier(callee.object, 'Intl')) return;
      const name = propertyName(callee);
      // A Locale only parses a tag. The others load locale data.
      if (!name || name === 'Locale' || !node.arguments.every(isConstant)) return;
      if (!enclosingFunction(node)) return;
      // Assigning to a variable that exists already is how a formatter is created on first use.
      if (node.parent.type === 'AssignmentExpression') return;
      context.report({
        node,
        message: `Move this out of the function and reuse it. Creating an \`Intl.${name}\` takes many times longer than using it.`,
      });
    },
  }),
});

/** The value that `[...value]` or `Array.from(value)` copies. */
function copiedValue(node: Node): ESTree.Expression | null {
  let value: Node | null | undefined;
  if (node.type === 'ArrayExpression' && node.elements.length === 1) {
    const only = node.elements[0];
    value = only?.type === 'SpreadElement' ? only.argument : null;
  } else if (node.type === 'CallExpression' && node.arguments.length === 1) {
    const isArrayFrom = methodName(node) === 'from' && isIdentifier(receiver(node), 'Array');
    value = isArrayFrom ? node.arguments[0] : null;
  }
  return value && value.type !== 'SpreadElement' ? (value as ESTree.Expression) : null;
}

/** The set in `value => set.has(value)`, and whether the result is negated. */
function membershipTest(callback: Node | undefined): { negated: boolean } | null {
  if (callback?.type !== 'ArrowFunctionExpression' || callback.params.length !== 1) return null;
  const [param] = callback.params;
  let body = callback.body as Node;
  const negated = body.type === 'UnaryExpression' && body.operator === '!';
  if (negated) body = (body as ESTree.UnaryExpression).argument;
  if (param.type !== 'Identifier' || body.type !== 'CallExpression') return null;
  if (methodName(body) !== 'has' || !isIdentifier(body.arguments[0] as Node, param.name)) return null;
  return receiver(body).type === 'Identifier' ? { negated } : null;
}

export const preferSetMethods = rule({
  description: 'Prefer `union()`, `intersection()` and `difference()` over rebuilding a `Set`',
  needle: /\bnew\s+Set\b/,
  create: (context) => ({
    NewExpression(node) {
      if (!isIdentifier(node.callee, 'Set') || node.arguments.length !== 1) return;
      const value = node.arguments[0] as Node;
      const isSet = (part: Node): boolean => inferKind(part) === 'set';

      let method: string | null = null;
      if (value.type === 'ArrayExpression' && value.elements.length === 2) {
        const sets = value.elements.map((e) => (e?.type === 'SpreadElement' ? e.argument : null));
        if (sets.every((set) => set && isSet(set))) method = 'union';
      } else if (value.type === 'CallExpression' && methodName(value) === 'filter') {
        const source = copiedValue(receiver(value));
        const test = membershipTest(value.arguments[0] as Node | undefined);
        if (source && test && isSet(source)) method = test.negated ? 'difference' : 'intersection';
      }
      if (!method) return;
      context.report({ node, message: `\`Set.prototype.${method}()\` does this directly.` });
    },
  }),
});

const BLOCKING_MODULES = new Set(['fs', 'child_process', 'crypto', 'zlib']);

export const noSyncInAsync = rule({
  description: 'Disallow blocking Node.js calls inside async functions',
  needle: /Sync\b/,
  create(context) {
    const imports = new Imports();
    return {
      ImportDeclaration: (node) => imports.add(node),
      CallExpression(node) {
        const found = imports.find(node.callee);
        if (!found?.name.endsWith('Sync') || !BLOCKING_MODULES.has(found.source)) return;
        if (!enclosingFunction(node)?.async) return;
        // `exists()` is deprecated and has no promise version.
        const instead =
          found.name === 'existsSync'
            ? 'Await `access()` from `node:fs/promises`, or try the operation and handle its error'
            : 'Await the async version';
        context.report({
          node,
          message: `\`${found.name}()\` blocks every other request and timer until it finishes. ${instead}, as this function is async already.`,
        });
      },
      after: () => imports.reset(),
    };
  },
});
