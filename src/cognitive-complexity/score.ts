import { childrenOf, isFunction, isIdentifier, type Node } from '../ast.js';

/** One thing that makes a function harder to follow. */
export interface Increment {
  node: Node;
  label: string;
  /** Extra cost for the levels of nesting around it. Zero for increments nesting does not affect. */
  depth: number;
}

interface Cost {
  label: string;
  /** Whether nesting makes it more expensive. */
  nests: boolean;
}

const STRUCTURES: Partial<Record<Node['type'], string>> = {
  ForStatement: 'for',
  ForInStatement: 'for',
  ForOfStatement: 'for',
  WhileStatement: 'while',
  DoWhileStatement: 'do',
  SwitchStatement: 'switch',
  CatchClause: 'catch',
  ConditionalExpression: '?:',
};

const isElseIf = (node: Node): boolean => {
  const parent = node.parent as Node;
  return parent.type === 'IfStatement' && parent.alternate === node;
};

/** Values that say "nothing here" rather than ask the reader to evaluate something. */
function isPlainValue(node: Node): boolean {
  switch (node.type) {
    case 'Literal':
      return true;
    case 'Identifier':
      return node.name === 'undefined';
    case 'UnaryExpression':
      return node.argument.type === 'Literal';
    case 'TemplateLiteral':
      return node.expressions.length === 0;
    case 'ArrayExpression':
      return node.elements.length === 0;
    case 'ObjectExpression':
      return node.properties.length === 0;
    default:
      return false;
  }
}

/** Whether an operator starts a new run of logic, such as the `||` in `a && b && c || d`. */
function startsLogic(node: Extract<Node, { type: 'LogicalExpression' }>): boolean {
  const { operator, right } = node;
  // `a ?? b` and `a || 'none'` supply a default, and `a && <B />` is how JSX spells "if".
  if (operator === '??') return false;
  if (operator === '||' && isPlainValue(right)) return false;
  if (operator === '&&' && (right.type === 'JSXElement' || right.type === 'JSXFragment')) {
    return false;
  }
  const parent = node.parent as Node;
  return parent.type !== 'LogicalExpression' || parent.operator !== operator;
}

/** What a node adds to its function, before nesting. */
export function costsOf(node: Node): Cost[] {
  switch (node.type) {
    case 'IfStatement': {
      const costs = [
        isElseIf(node) ? { label: 'else if', nests: false } : { label: 'if', nests: true },
      ];
      if (node.alternate && node.alternate.type !== 'IfStatement') {
        costs.push({ label: 'else', nests: false });
      }
      return costs;
    }
    case 'LogicalExpression':
      return startsLogic(node) ? [{ label: node.operator, nests: false }] : [];
    case 'BreakStatement':
    case 'ContinueStatement':
      return node.label ? [{ label: `jump to ${node.label.name}`, nests: false }] : [];
    default: {
      const label = STRUCTURES[node.type];
      return label ? [{ label, nests: true }] : [];
    }
  }
}

/** Whether moving from `parent` into `child` goes one level deeper. */
function deepens(parent: Node, child: Node): boolean {
  switch (parent.type) {
    case 'IfStatement':
      return child !== parent.test && !(child.type === 'IfStatement' && child === parent.alternate);
    case 'ConditionalExpression':
      return child !== parent.test;
    case 'SwitchStatement':
      return child !== parent.discriminant;
    case 'CatchClause':
    case 'ForStatement':
    case 'ForInStatement':
    case 'ForOfStatement':
    case 'WhileStatement':
    case 'DoWhileStatement':
      return child === parent.body;
    default:
      // A function inside another one starts a level deeper than the code around it.
      return isFunction(parent);
  }
}

/** The function a node is in and how deeply it is nested, counting through outer functions. */
export function locate(node: Node): { owner: Node | null; depth: number } {
  let owner: Node | null = null;
  let depth = -1;
  let child = node;
  for (let parent = node.parent as Node | null; parent; parent = parent.parent as Node | null) {
    if (deepens(parent, child)) depth++;
    if (!owner && isFunction(parent)) owner = parent;
    child = parent;
  }
  return { owner, depth };
}

/** Name a function can be called by from its own body, for finding recursion. */
export function nameOf(fn: Node): string | null {
  if ('id' in fn && fn.id && isIdentifier(fn.id as Node)) return (fn.id as { name: string }).name;
  const parent = fn.parent as Node;
  const key =
    parent.type === 'VariableDeclarator'
      ? parent.id
      : parent.type === 'Property' ||
          parent.type === 'MethodDefinition' ||
          parent.type === 'PropertyDefinition'
        ? parent.key
        : null;
  return key?.type === 'Identifier' ? key.name : null;
}

function isSelfCall(node: Node, name: string, isMember: boolean): boolean {
  if (node.type !== 'CallExpression') return false;
  const { callee } = node;
  if (!isMember) return isIdentifier(callee, name);
  return (
    callee.type === 'MemberExpression' &&
    callee.object.type === 'ThisExpression' &&
    !callee.computed &&
    isIdentifier(callee.property as Node, name)
  );
}

/** Every increment in a function, in source order, including recursion. */
export function explain(
  fn: Node,
  keys: Readonly<Record<string, readonly string[]>>
): Increment[] {
  const increments: Increment[] = [];
  const name = nameOf(fn);
  const isMember = ['Property', 'MethodDefinition', 'PropertyDefinition'].includes(
    (fn.parent as Node).type
  );
  let recursive = false;

  const walk = (node: Node, depth: number): void => {
    for (const { label, nests } of costsOf(node)) {
      increments.push({ node, label, depth: nests ? depth : 0 });
    }
    if (name && !recursive && isSelfCall(node, name, isMember)) {
      recursive = true;
      increments.push({ node, label: 'recursion', depth: 0 });
    }
    for (const child of childrenOf(keys, node)) {
      if (!isFunction(child)) walk(child, depth + (deepens(node, child) ? 1 : 0));
    }
  };
  walk(fn, locate(fn).depth);
  return increments;
}
