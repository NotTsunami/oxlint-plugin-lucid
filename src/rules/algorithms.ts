import type { Context, ESTree } from '@oxlint/plugins';
import {
  findBinding,
  findNode,
  type FunctionNode,
  inferKind,
  isFunction,
  isIdentifier,
  isLoop,
  isNumber,
  methodName,
  type Node,
  onlyExpression,
  propertyName,
  receiver,
} from '../ast.js';
import { rule } from '../rule.js';

const ITERATION_METHODS = new Set([
  'every',
  'filter',
  'find',
  'findIndex',
  'flatMap',
  'forEach',
  'map',
  'reduce',
  'some',
]);

/** Whether a function is the callback of an array method, so it runs once per element. */
function isIterationCallback(fn: Node): boolean {
  const call = fn.parent as Node;
  return (
    call.type === 'CallExpression' &&
    call.arguments[0] === fn &&
    ITERATION_METHODS.has(methodName(call) ?? '')
  );
}

/**
 * The closest loop or array callback that runs `node` again and again.
 * For a loop this includes its header, as `for (const item of list)` declares a new `item` each time.
 */
function repeatedCode(node: Node): Node | null {
  let child = node;
  for (let parent = node.parent as Node | null; parent; parent = parent.parent as Node | null) {
    if (isLoop(parent) && 'body' in parent && parent.body === child) return parent;
    if (isFunction(parent)) return isIterationCallback(parent) ? parent : null;
    child = parent;
  }
  return null;
}

/** The variable that `a`, `a.b` and `a.b.c` start from. */
function rootVariable(node: Node): (Node & { type: 'Identifier'; name: string }) | null {
  let root = node;
  while (root.type === 'MemberExpression' && !root.computed) root = root.object as Node;
  return root.type === 'Identifier' ? (root as Node & { type: 'Identifier'; name: string }) : null;
}

/** Where a variable is declared, if that is outside `code`. */
function declarationOutside(name: Node, code: Node): Node | null {
  const binding = name.type === 'Identifier' ? findBinding(name) : null;
  if (!binding) return null;
  const at = binding.name.range[0];
  return at < code.range[0] || at >= code.range[1] ? binding.declaration : null;
}

/** Whether a callback only compares its element with a value, like `(item) => item.id === id`. */
function isLookup(context: Context, callback: Node | undefined): boolean {
  if (!callback || !isFunction(callback) || callback.params.length !== 1 || !callback.body) {
    return false;
  }
  const [param] = callback.params;
  const body = onlyExpression(callback.body as Node);
  if (param.type !== 'Identifier' || body?.type !== 'BinaryExpression') return false;
  if (body.operator !== '===') return false;
  const usesElement = (side: Node): boolean =>
    findNode(context.sourceCode.visitorKeys, side, (part) => isIdentifier(part, param.name)) !==
    null;
  return usesElement(body.left as Node) !== usesElement(body.right);
}

/** A list this short is searched faster than a `Set` or `Map` can be built. */
const SHORT_LIST = 20;

function isShortList(declaration: Node): boolean {
  if (declaration.type !== 'VariableDeclarator') return false;
  let { init } = declaration;
  if (init?.type === 'TSAsExpression') init = init.expression;
  return (
    init?.type === 'ArrayExpression' &&
    init.elements.length > 0 &&
    init.elements.length <= SHORT_LIST &&
    init.elements.every((element) => element?.type !== 'SpreadElement')
  );
}

export const noRepeatedSearch = rule({
  description: 'Disallow searching the same list for every item of another one',
  needle: /\b(?:find|findIndex|includes|indexOf)\b/,
  create: (context) => ({
    CallExpression(node) {
      const name = methodName(node);
      const isValueSearch = name === 'includes' || name === 'indexOf';
      if (!isValueSearch && name !== 'find' && name !== 'findIndex') return;
      if (node.arguments.length !== 1) return;
      if (!isValueSearch && !isLookup(context, node.arguments[0] as Node)) return;
      const code = repeatedCode(node);
      if (!code) return;
      const list = receiver(node);
      const root = rootVariable(list);
      const declaration = root && declarationOutside(root, code);
      if (!declaration || (list === root && isShortList(declaration))) return;
      // Strings have these two methods as well.
      if (isValueSearch && inferKind(list) !== 'array') return;
      context.report({
        node,
        message: `This goes through \`${context.sourceCode.getText(list)}\` again for every item. If it can have more than about 100 entries, build a \`${isValueSearch ? 'Set' : 'Map'}\` from it once and look items up there.`,
      });
    },
  }),
});

/** Whether a variable starts as an array, so `concat` on it copies an array. */
function startsAsArray(declaration: Node): boolean {
  if (declaration.type !== 'VariableDeclarator') return false;
  return declaration.init?.type === 'ArrayExpression';
}

/** The value a reducer returns at its end. */
function returnedValue(fn: FunctionNode): Node | null {
  const body = fn.body as Node | null;
  if (body?.type !== 'BlockStatement') return body;
  const last = body.body.at(-1);
  return last?.type === 'ReturnStatement' ? last.argument : null;
}

export const noCopyPerIteration = rule({
  description: 'Disallow growing an array or object by copying it on every iteration',
  needle: /\bconcat\b|\bassign\b/,
  create(context) {
    const message =
      'This copies everything collected so far for each item, so the time grows with the square of the length. Add to one array or object instead.';
    return {
      AssignmentExpression(node) {
        const { left, right } = node;
        if (node.operator !== '=' || left.type !== 'Identifier') return;
        if (right.type !== 'CallExpression' || methodName(right) !== 'concat') return;
        if (!isIdentifier(receiver(right), left.name)) return;
        const code = repeatedCode(node);
        const declaration = code && declarationOutside(left as Node, code);
        if (declaration && startsAsArray(declaration)) context.report({ node, message });
      },
      CallExpression(node) {
        if (methodName(node) !== 'reduce' || node.arguments.length !== 2) return;
        const [reducer, initial] = node.arguments as Node[];
        if (!isFunction(reducer) || reducer.params[0]?.type !== 'Identifier') return;
        const result = reducer.params[0].name;
        const value = returnedValue(reducer);
        if (value?.type !== 'CallExpression') return;
        const growsArray =
          methodName(value) === 'concat' &&
          isIdentifier(receiver(value), result) &&
          initial.type === 'ArrayExpression';
        const [target, source] = value.arguments as Node[];
        const growsObject =
          methodName(value) === 'assign' &&
          isIdentifier(receiver(value), 'Object') &&
          target?.type === 'ObjectExpression' &&
          isIdentifier(source, result);
        if (growsArray || growsObject) context.report({ node: value, message });
      },
    };
  },
});

/** Which single element of a new array is used, if the rest is thrown away. */
function onlyElement(node: Node): 'first' | 'last' | null {
  const parent = node.parent as Node;
  if (parent.type === 'VariableDeclarator' && parent.id.type === 'ArrayPattern') {
    const { elements } = parent.id;
    return elements.length === 1 && elements[0]?.type !== 'RestElement' ? 'first' : null;
  }
  if (parent.type !== 'MemberExpression' || parent.object !== node) return null;
  if (parent.computed) return isNumber(parent.property as Node, 0) ? 'first' : null;

  const call = parent.parent as Node;
  if (call.type !== 'CallExpression' || call.callee !== parent) return null;
  const argument = call.arguments[0] as Node | undefined;
  switch (propertyName(parent)) {
    case 'shift':
      return 'first';
    case 'pop':
      return 'last';
    case 'at':
      if (argument && isNumber(argument, 0)) return 'first';
      return argument?.type === 'UnaryExpression' &&
        argument.operator === '-' &&
        isNumber(argument.argument, 1)
        ? 'last'
        : null;
    default:
      return null;
  }
}

export const noSortForOneItem = rule({
  description: 'Disallow sorting a whole list to take its first or last item',
  needle: /\bsort\b|\btoSorted\b/,
  create: (context) => ({
    CallExpression(node) {
      const name = methodName(node);
      if (name !== 'sort' && name !== 'toSorted') return;
      const which = onlyElement(node);
      if (!which) return;
      // Sorting a variable in place can be wanted for later. A new array is only used here.
      const list = receiver(node);
      if (name === 'sort' && list.type !== 'ArrayExpression' && list.type !== 'CallExpression') {
        return;
      }
      // `[a, b, c].sort()[0]` has a few items at most, and is the short way to compare strings.
      if (list.type === 'ArrayExpression' && list.elements.every((e) => e?.type !== 'SpreadElement')) {
        return;
      }
      context.report({
        node: (node.callee as ESTree.MemberExpression).property,
        message: `Only the ${which} item is used, so sorting the rest is wasted work. Find it in one pass with a loop or \`reduce()\`, or with \`Math.min()\` or \`Math.max()\` if these are plain numbers.`,
      });
    },
  }),
});

export const noSplitForOnePart = rule({
  description: 'Disallow splitting a whole string to take its first or last part',
  needle: /\bsplit\b/,
  create: (context) => ({
    CallExpression(node) {
      // With a limit, split() stops early by itself.
      if (methodName(node) !== 'split' || node.arguments.length !== 1) return;
      const [separator] = node.arguments;
      if (separator.type !== 'Literal' || typeof separator.value !== 'string') return;
      if (separator.value === '') return;
      const which = onlyElement(node);
      if (!which) return;
      context.report({
        node: (node.callee as ESTree.MemberExpression).property,
        message:
          which === 'first'
            ? 'This creates every part to use only the first one. Pass 1 as the limit, so that `split()` stops there.'
            : 'This creates every part to use only the last one. Find the separator with `lastIndexOf()` and use `slice()`. Handle the case where there is no separator.',
      });
    },
  }),
});

/** The `new URL()` that a `try` block consists of, apart from returning a result. */
function onlyUrl(block: ESTree.BlockStatement): ESTree.NewExpression | null {
  const [first, second, ...others] = block.body;
  if (!first || others.length > 0) return null;
  if (second && !(second.type === 'ReturnStatement' && second.argument?.type === 'Literal')) {
    return null;
  }
  let value: Node | null = null;
  if (first.type === 'ReturnStatement') value = first.argument;
  else if (first.type === 'ExpressionStatement') value = first.expression;
  if (value?.type === 'AssignmentExpression') value = value.right;
  return value?.type === 'NewExpression' && isIdentifier(value.callee, 'URL') ? value : null;
}

export const noUrlInTry = rule({
  description: 'Prefer `URL.canParse()` and `URL.parse()` over catching errors from `new URL()`',
  needle: /\bnew\s+URL\b/,
  create: (context) => ({
    TryStatement(node) {
      const url = onlyUrl(node.block);
      // A handler that looks at the error needs it to be thrown.
      if (!url || !node.handler || node.handler.param) return;
      // An assigned or returned URL is used afterwards, so only a discarded one is a check.
      const isCheck = url.parent.type === 'ExpressionStatement';
      context.report({
        node: url,
        message: isCheck
          ? '`URL.canParse()` checks this without creating an error, which is slow for invalid URLs.'
          : '`URL.parse()` returns `null` for an invalid URL, without creating a slow error to catch.',
      });
    },
  }),
});
