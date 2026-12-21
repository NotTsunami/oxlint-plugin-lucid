import type { ESTree } from '@oxlint/plugins';
import {
  argumentText,
  isFunction,
  isIdentifier,
  methodName,
  type Node,
  onlyExpression,
  propertyName,
  receiver,
  resolve,
} from '../ast.js';
import { Imports } from '../imports.js';
import { rule } from '../rule.js';

export const preferRegexpEscape = rule({
  description: 'Prefer `RegExp.escape()` over escaping regular expression syntax by hand',
  hasSuggestions: true,
  needle: /\\\\\$&/,
  create: (context) => ({
    CallExpression(node) {
      const name = methodName(node);
      if ((name !== 'replace' && name !== 'replaceAll') || node.arguments.length !== 2) return;
      const [search, replacement] = node.arguments;
      if (search.type !== 'Literal' || !('regex' in search)) return;
      if (replacement.type !== 'Literal' || replacement.value !== '\\$&') return;
      const { pattern } = search.regex;
      // One character class that has at least the quantifiers is meant to escape a pattern.
      if (!/^\[.*\]$/.test(pattern) || !pattern.includes('*') || !pattern.includes('+')) return;
      const text = argumentText(context, receiver(node));
      // `a?.replace()` gives undefined for a missing `a`, where `RegExp.escape(a)` throws.
      const isOptional = (node.callee as ESTree.MemberExpression).optional || text.includes('?.');
      context.report({
        node,
        message: '`RegExp.escape()` does this, and covers cases that are easy to miss.',
        ...(!isOptional && {
          suggest: [
            {
              desc: 'Use `RegExp.escape()`',
              fix: (fixer) => fixer.replaceText(node, `RegExp.escape(${text})`),
            },
          ],
        }),
      });
    },
  }),
});

export const preferAbortSignalTimeout = rule({
  description: 'Prefer `AbortSignal.timeout()` over aborting a controller from a timer',
  needle: /\bAbortController\b/,
  create: (context) => ({
    CallExpression(node) {
      if (!isIdentifier(node.callee, 'setTimeout')) return;
      const callback = node.arguments[0] as Node | undefined;
      if (!callback || !isFunction(callback) || !callback.body) return;
      const abort = onlyExpression(callback.body);
      if (abort?.type !== 'CallExpression' || methodName(abort) !== 'abort') return;
      const controller = receiver(abort);
      if (controller.type !== 'Identifier') return;
      const variable = resolve(context, controller);
      const declaration = variable?.defs[0]?.node as Node | undefined;
      if (declaration?.type !== 'VariableDeclarator') return;
      const { init } = declaration;
      if (init?.type !== 'NewExpression' || !isIdentifier(init.callee, 'AbortController')) return;
      // Something else that aborts it needs the controller.
      const isOnlyTimer = variable!.references.every((ref) => {
        const use = ref.identifier as Node;
        return ref.init || use === controller || propertyName(use.parent as Node) === 'signal';
      });
      if (!isOnlyTimer) return;
      context.report({
        node,
        message:
          'Use `AbortSignal.timeout(ms)`. It needs no controller, and does not keep the process running like this timer does. The error is then a `TimeoutError` instead of an `AbortError`.',
      });
    },
  }),
});

export const noStreamPipe = rule({
  description: 'Disallow `pipe()` between Node.js streams, which ignores errors',
  type: 'problem',
  needle: /\bpipe\b/,
  create(context) {
    const imports = new Imports();

    /**
     * Whether an expression is certainly a Node.js stream. Other libraries have `pipe()` too.
     * `seen` has the declarations looked at so far, as `var a = a.pipe(b)` refers to itself.
     */
    function isStream(node: Node | undefined, seen = new Set<Node>()): boolean {
      if (node?.type === 'MemberExpression') {
        return isIdentifier(node.object, 'process') && /^std(?:in|out|err)$/.test(propertyName(node) ?? '');
      }
      if (node?.type === 'CallExpression') {
        if (methodName(node) === 'pipe') {
          return isStream(receiver(node), seen) || isStream(node.arguments[0], seen);
        }
        const found = imports.find(node.callee);
        return (
          (found?.source === 'fs' && /^create(?:Read|Write)Stream$/.test(found.name)) ||
          (found?.source === 'zlib' && found.name.startsWith('create'))
        );
      }
      if (node?.type !== 'Identifier') return false;
      const declaration = resolve(context, node)?.defs[0]?.node as Node | undefined;
      if (declaration?.type !== 'VariableDeclarator' || seen.has(declaration)) return false;
      seen.add(declaration);
      return declaration.init?.type === 'CallExpression' && isStream(declaration.init, seen);
    }

    return {
      ImportDeclaration: (node) => imports.add(node),
      CallExpression(node) {
        if (methodName(node) !== 'pipe' || node.arguments.length === 0 || !isStream(node)) return;
        // Report a chain once, at its last call.
        if (propertyName(node.parent as Node) === 'pipe') return;
        context.report({
          node: (node.callee as ESTree.MemberExpression).property,
          message:
            'If one of these streams fails, `pipe()` leaves the others open. Use `pipeline()` from `node:stream/promises`.',
        });
      },
      after: () => imports.reset(),
    };
  },
});
