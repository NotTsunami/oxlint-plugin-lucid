import type { ESTree } from '@oxlint/plugins';
import {
  argumentText,
  enclosingFunction,
  type FunctionNode,
  hasComment,
  isBoolean,
  isFunction,
  isIdentifier,
  methodName,
  type Node,
  onlyExpression,
  receiver,
} from '../ast.js';
import { integerOption, optionsOf, rule } from '../rule.js';

const DEFAULT_MAX_OPERATORS = 3;

/** Parts of an expression that conditions can be chained through. */
function operands(node: Node): Node[] {
  switch (node.type) {
    case 'LogicalExpression':
    case 'BinaryExpression':
      return [node.left as Node, node.right];
    case 'ConditionalExpression':
      return [node.test, node.consequent, node.alternate];
    case 'UnaryExpression':
      return [node.argument];
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
      return [node.expression];
    default:
      return [];
  }
}

const isConditional = (node: Node): boolean =>
  node.type === 'ConditionalExpression' ||
  // `??` is nearly always a default value rather than a condition.
  (node.type === 'LogicalExpression' && node.operator !== '??');

function countConditions(node: Node): number {
  let count = isConditional(node) ? 1 : 0;
  for (const operand of operands(node)) count += countConditions(operand);
  return count;
}

export const expressionComplexity = rule({
  description: 'Limit the number of conditional operators in one expression',
  needle: /&&|\|\||\?/,
  schema: integerOption(
    'max',
    1,
    `Maximum number of \`&&\`, \`||\` and \`?:\` (default: ${DEFAULT_MAX_OPERATORS})`
  ),
  create(context) {
    function check(node: ESTree.LogicalExpression | ESTree.ConditionalExpression): void {
      if (!isConditional(node)) return;
      // Count once, from the outermost operator.
      for (let up = node.parent as Node; operands(up).length > 0; up = up.parent as Node) {
        if (isConditional(up)) return;
      }
      const max = optionsOf<{ max: number }>(context).max ?? DEFAULT_MAX_OPERATORS;
      const count = countConditions(node);
      if (count <= max) return;
      context.report({
        node,
        message: `This expression has ${count} conditional operators and the maximum is ${max}. Split it into named parts.`,
      });
    }
    return { LogicalExpression: check, ConditionalExpression: check };
  },
});

/** The boolean a branch returns if returning it is all it does, otherwise null. */
function returnedBoolean(node: Node | null | undefined): boolean | null {
  let only = node;
  if (only?.type === 'BlockStatement') only = only.body.length === 1 ? only.body[0] : null;
  return only?.type === 'ReturnStatement' && isBoolean(only.argument) ? only.argument.value : null;
}

export const preferSingleBooleanReturn = rule({
  description: 'Prefer returning a condition over an `if` that returns `true` or `false`',
  // The syntax tree has no parentheses, so `return (true)` counts as well.
  needle: /\breturn[\s(]*(?:true|false)\b/,
  create: (context) => ({
    IfStatement(node) {
      const value = returnedBoolean(node.consequent);
      const parent = node.parent as Node;
      if (value === null || (parent.type === 'IfStatement' && parent.alternate === node)) return;
      let other: Node | null | undefined = node.alternate;
      if (!other && parent.type === 'BlockStatement') {
        const index = parent.body.indexOf(node);
        // In a list of guard clauses the last one reads better in the same form as the others.
        const previous = parent.body[index - 1] as Node | undefined;
        if (previous?.type === 'IfStatement' && returnedBoolean(previous.consequent) !== null) {
          return;
        }
        other = parent.body[index + 1];
      }
      const otherValue = returnedBoolean(other);
      if (otherValue === null || otherValue === value) return;
      context.report({
        node,
        message: `Return the ${value ? '' : 'negated '}condition directly instead of choosing between \`true\` and \`false\`.`,
      });
    },
  }),
});

export const preferImmediateReturn = rule({
  description: 'Prefer returning a value directly over storing it in a variable first',
  hasSuggestions: true,
  needle: /\b(?:return|throw)\b/,
  create(context) {
    function check(node: ESTree.ReturnStatement | ESTree.ThrowStatement): void {
      const { argument, parent } = node;
      if (argument?.type !== 'Identifier' || parent.type !== 'BlockStatement') return;
      const { name } = argument;
      const declaration = parent.body[parent.body.indexOf(node) - 1] as Node | undefined;
      if (declaration?.type !== 'VariableDeclaration') return;
      // A `using` variable is disposed of when the function returns, so it has to stay.
      if (declaration.declarations.length !== 1 || declaration.kind.endsWith('using')) return;
      const { id, init } = declaration.declarations[0];
      // With a type annotation, the variable also checks or widens the type.
      if (id.type !== 'Identifier' || id.name !== name || id.typeAnnotation || !init) return;

      // A function can still read the variable, even one that is declared before it.
      const { sourceCode } = context;
      const variable = sourceCode.getDeclaredVariables(declaration.declarations[0])[0];
      if (variable?.references.filter((ref) => !ref.init).length !== 1) return;
      const { text } = sourceCode;

      const start = declaration.range[0];
      const end = node.range[1];
      const around = text.slice(start, init.range[0]) + text.slice(init.range[1], end);
      const keyword = node.type === 'ReturnStatement' ? 'return' : 'throw';
      const semicolon = text[end - 1] === ';' ? ';' : '';
      context.report({
        node: declaration,
        message: `\`${keyword}\` this value directly. \`${name}\` is not used for anything else.`,
        ...(!hasComment(around) && {
          suggest: [
            {
              desc: `Remove \`${name}\``,
              fix: (fixer) =>
                fixer.replaceTextRange(
                  [start, end],
                  `${keyword} ${argumentText(context, init)}${semicolon}`
                ),
            },
          ],
        }),
      });
    }
    return { ReturnStatement: check, ThrowStatement: check };
  },
});

export const noDoubleAssertion = rule({
  description: 'Disallow `as unknown as T`, which turns type checking off',
  needle: /\bas\s+(?:unknown|any)\b/,
  create: (context) => ({
    TSAsExpression(node) {
      const inner = node.expression;
      if (inner.type !== 'TSAsExpression') return;
      const { type } = inner.typeAnnotation;
      if (type !== 'TSUnknownKeyword' && type !== 'TSAnyKeyword') return;
      context.report({
        node,
        message:
          'TypeScript cannot check this assertion at all. Narrow the value with a type guard, or fix the type where it comes from.',
      });
    },
  }),
});

/** Whether a statement only writes to a log. */
function isLogging(statement: Node): boolean {
  if (statement.type !== 'ExpressionStatement') return false;
  const call = statement.expression;
  if (call.type !== 'CallExpression' || !methodName(call)) return false;
  const object = receiver(call);
  return object.type === 'Identifier' && /^(?:console|log|logger)$/.test(object.name);
}

export const noLogAndRethrow = rule({
  description: 'Disallow `catch` blocks that only log an error and throw it again',
  needle: /\bcatch\b/,
  create: (context) => ({
    CatchClause(node) {
      if (node.param?.type !== 'Identifier') return;
      const statements = node.body.body as readonly Node[];
      const last = statements.at(-1);
      if (last?.type !== 'ThrowStatement' || !isIdentifier(last.argument, node.param.name)) return;
      if (statements.length < 2 || !statements.slice(0, -1).every(isLogging)) return;
      context.report({
        node,
        message:
          'Whoever handles this error will log it again. Let it pass through, or handle it here.',
      });
    },
  }),
});

/** Whether a function has the same parameters as the arguments of the call it consists of. */
function forwardsTo(fn: FunctionNode): string | null {
  if (fn.async || fn.generator || fn.params.length === 0 || fn.typeParameters || !fn.body) {
    return null;
  }
  let body = fn.body as Node;
  if (body.type === 'BlockStatement') {
    const only = body.body.length === 1 ? (body.body[0] as Node) : null;
    if (only?.type !== 'ReturnStatement' || !only.argument) return null;
    body = only.argument;
  }
  if (body.type !== 'CallExpression' || body.callee.type !== 'Identifier') return null;
  const args = body.arguments as Node[];
  const isSame =
    args.length === fn.params.length &&
    fn.params.every((param, i) => param.type === 'Identifier' && isIdentifier(args[i], param.name));
  const { name } = body.callee;
  return isSame && !fn.params.some((param) => isIdentifier(param as Node, name)) ? name : null;
}

export const noPassthroughFunction = rule({
  description: 'Disallow local functions that only call another one with the same arguments',
  needle: /=>|\bfunction\b/,
  create(context) {
    function check(node: FunctionNode, statement: Node): void {
      // An exported function can be a deliberate public name.
      if ((statement.parent as Node).type.startsWith('Export')) return;
      const target = forwardsTo(node);
      // `Number(value)` and other built-ins are often wrapped to give them a type or a name.
      if (!target || /^[A-Z]/.test(target)) return;
      context.report({
        node,
        message: `This only passes its arguments on. Use \`${target}\` directly.`,
      });
    }
    return {
      FunctionDeclaration: (node) => check(node, node),
      VariableDeclarator(node) {
        if (node.init && isFunction(node.init)) check(node.init, node.parent as Node);
      },
    };
  },
});

export const noInlineIife = rule({
  description: 'Disallow functions that are called on the spot in the middle of other code',
  needle: /[)}]\s*\(/,
  create: (context) => ({
    CallExpression(node) {
      const callee = node.callee as Node;
      if (!isFunction(callee) || callee.async || callee.generator) return;
      if (callee.body?.type !== 'BlockStatement') return;
      // A statement of its own only creates a scope. At the top level there is no function to move
      // the code out of.
      if (node.parent.type === 'ExpressionStatement' || !enclosingFunction(node)) return;
      if (onlyExpression(callee.body as Node)) return;
      context.report({
        node: callee,
        message:
          'Give this a name and move it out, or compute the value in the statements before this one.',
      });
    },
  }),
});
