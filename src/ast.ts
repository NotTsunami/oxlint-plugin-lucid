import type { Context, ESTree, Variable } from '@oxlint/plugins';

export type Node = ESTree.Node;
export type FunctionNode = ESTree.Function | ESTree.ArrowFunctionExpression;

export function isFunction(node: Node): node is FunctionNode {
  switch (node.type) {
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
    case 'FunctionDeclaration':
      return true;
    default:
      return false;
  }
}

export function isLoop(node: Node): boolean {
  switch (node.type) {
    case 'ForStatement':
    case 'ForOfStatement':
    case 'ForInStatement':
    case 'WhileStatement':
    case 'DoWhileStatement':
      return true;
    default:
      return false;
  }
}

/** Closest function around `node`, not counting `node` itself. */
export function enclosingFunction(node: Node): FunctionNode | null {
  let current = node.parent as Node | null;
  while (current) {
    if (isFunction(current)) return current;
    current = current.parent as Node | null;
  }
  return null;
}

export function isIdentifier(node: Node | null | undefined, name?: string): boolean {
  return node?.type === 'Identifier' && (name === undefined || node.name === name);
}

/** `name` of a non-computed `object.name`, otherwise null. */
export function propertyName(node: Node): string | null {
  if (node.type !== 'MemberExpression' || node.computed) return null;
  return node.property.type === 'Identifier' ? node.property.name : null;
}

/** Method name of `object.name(...)`, otherwise null. */
export function methodName(call: ESTree.CallExpression): string | null {
  return propertyName(call.callee);
}

/** Object of a call that `methodName` matched. */
export function receiver(call: ESTree.CallExpression): ESTree.Expression {
  return (call.callee as ESTree.MemberExpression).object as ESTree.Expression;
}

export function isNumber(node: Node, value: number): boolean {
  return node.type === 'Literal' && node.value === value;
}

export function isBoolean(node: Node | null | undefined): node is ESTree.BooleanLiteral {
  return node?.type === 'Literal' && typeof node.value === 'boolean';
}

/** Source of a node used as a call argument. The AST drops parentheses, so restore them. */
export function argumentText(context: Context, node: Node): string {
  const text = context.sourceCode.getText(node);
  return node.type === 'SequenceExpression' ? `(${text})` : text;
}

export function hasComment(text: string): boolean {
  return text.includes('//') || text.includes('/*');
}

/**
 * Find the variable an identifier refers to.
 *
 * The first call for a file makes oxlint build its whole scope tree, which is slow. Call this
 * only after every syntactic check has passed.
 */
export function resolve(context: Context, node: ESTree.Node & { name: string }): Variable | null {
  let scope = context.sourceCode.getScope(node) as ReturnType<
    Context['sourceCode']['getScope']
  > | null;
  while (scope) {
    const variable = scope.set.get(node.name);
    if (variable) return variable;
    scope = scope.upper;
  }
  return null;
}

type Name = Extract<Node, { type: 'Identifier' }> & {
  typeAnnotation?: { typeAnnotation: Node } | null;
};

/** The identifier that declares `name` in a parameter or a destructuring pattern. */
function nameIn(pattern: Node | null, name: string): Name | null {
  switch (pattern?.type) {
    case 'Identifier':
      return pattern.name === name ? (pattern as Name) : null;
    case 'AssignmentPattern':
      return nameIn(pattern.left as Node, name);
    case 'RestElement':
      return nameIn(pattern.argument as Node, name);
    case 'TSParameterProperty':
      return nameIn(pattern.parameter as Node, name);
    case 'ArrayPattern':
      return firstName(pattern.elements as (Node | null)[], name);
    case 'ObjectPattern':
      return firstName(
        pattern.properties.map((p) => (p.type === 'Property' ? p.value : p) as Node),
        name
      );
    default:
      return null;
  }
}

function firstName(patterns: readonly (Node | null)[], name: string): Name | null {
  for (const pattern of patterns) {
    const found = nameIn(pattern, name);
    if (found) return found;
  }
  return null;
}

export interface Binding {
  name: Name;
  /** The variable declarator, function, class or import that declares it. */
  declaration: Node;
}

function bindingInStatement(statement: Node | null, name: string): Binding | null {
  switch (statement?.type) {
    case 'ExportNamedDeclaration':
      return bindingInStatement(statement.declaration as Node | null, name);
    case 'VariableDeclaration':
      for (const declaration of statement.declarations) {
        const found = nameIn(declaration.id as Node, name);
        if (found) return { name: found, declaration };
      }
      return null;
    case 'ImportDeclaration': {
      const found = firstName(statement.specifiers.map((specifier) => specifier.local), name);
      return found && { name: found, declaration: statement };
    }
    case 'FunctionDeclaration':
    case 'ClassDeclaration': {
      const found = nameIn(statement.id as Node | null, name);
      return found && { name: found, declaration: statement };
    }
    default:
      return null;
  }
}

/**
 * Find where a variable is declared by looking through the blocks and functions around it.
 *
 * Unlike `resolve`, this does not make oxlint build the scope tree of the whole file. It does not
 * know about references, and misses a `var` that is declared in a nested block.
 */
export function findBinding(node: Node & { name: string }): Binding | null {
  for (let scope = node.parent as Node | null; scope; scope = scope.parent as Node | null) {
    let statements: readonly (Node | null)[] = [];
    switch (scope.type) {
      case 'Program':
      case 'BlockStatement':
      case 'StaticBlock':
        statements = scope.body as readonly Node[];
        break;
      case 'SwitchStatement':
        statements = scope.cases.flatMap((item) => item.consequent);
        break;
      case 'ForStatement':
        statements = [scope.init as Node | null];
        break;
      case 'ForOfStatement':
      case 'ForInStatement':
        statements = [scope.left as Node];
        break;
      case 'CatchClause':
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        const params = scope.type === 'CatchClause' ? [scope.param] : scope.params;
        const found = firstName(params as (Node | null)[], node.name);
        if (found) return { name: found, declaration: scope };
        break;
      }
    }
    for (const statement of statements) {
      const found = bindingInStatement(statement, node.name);
      if (found) return found;
    }
  }
  return null;
}

const STRING_METHODS = new Set([
  'toLowerCase',
  'toUpperCase',
  'trim',
  'trimStart',
  'trimEnd',
  'padStart',
  'padEnd',
]);

const REFERENCED_KINDS: Partial<Record<string, Kind>> = {
  Array: 'array',
  ReadonlyArray: 'array',
  Set: 'set',
  ReadonlySet: 'set',
};

type Kind = 'string' | 'array' | 'set';

function annotatedKind(type: Node | null | undefined): Kind | null {
  switch (type?.type) {
    case 'TSStringKeyword':
      return 'string';
    case 'TSArrayType':
    case 'TSTupleType':
      return 'array';
    case 'TSTypeOperator':
      // `keyof string[]` is not an array.
      return type.operator === 'readonly' ? annotatedKind(type.typeAnnotation) : null;
    case 'TSTypeReference':
      if (type.typeName.type !== 'Identifier') return null;
      return REFERENCED_KINDS[type.typeName.name] ?? null;
    default:
      return null;
  }
}

const ARRAY_METHODS = new Set(['filter', 'flat', 'flatMap', 'map', 'split', 'toSorted']);

function resultKind(call: ESTree.CallExpression): Kind | null {
  const name = methodName(call);
  if (!name) return null;
  if (STRING_METHODS.has(name)) return 'string';
  if (ARRAY_METHODS.has(name)) return 'array';
  const object = receiver(call);
  const createsArray =
    (isIdentifier(object, 'Object') && ['entries', 'keys', 'values'].includes(name)) ||
    (isIdentifier(object, 'Array') && name === 'from');
  return createsArray ? 'array' : null;
}

/**
 * Whether an expression is certainly a string, an array or a set, from literals, `const` initialisers and
 * type annotations. JS plugins get no type information, so anything else is `null`.
 */
export function inferKind(node: Node, depth = 0): Kind | null {
  switch (node.type) {
    case 'Literal':
      return typeof node.value === 'string' ? 'string' : null;
    case 'TemplateLiteral':
      return 'string';
    case 'ArrayExpression':
      return 'array';
    case 'NewExpression':
      return isIdentifier(node.callee, 'Set') ? 'set' : null;
    case 'CallExpression':
      return resultKind(node);
    case 'Identifier': {
      const binding = depth > 3 ? null : findBinding(node);
      if (!binding) return null;
      const { name, declaration } = binding;
      if (name.typeAnnotation) return annotatedKind(name.typeAnnotation.typeAnnotation);
      const isConstant =
        declaration.type === 'VariableDeclarator' &&
        declaration.id === name &&
        (declaration.parent as ESTree.VariableDeclaration).kind === 'const';
      return isConstant && declaration.init ? inferKind(declaration.init, depth + 1) : null;
    }
    default:
      return null;
  }
}

/** The expression that is all a statement, block or arrow function body does, or null. */
export function onlyExpression(body: Node): Node | null {
  if (body.type === 'BlockStatement') {
    return body.body.length === 1 ? onlyExpression(body.body[0]) : null;
  }
  if (body.type === 'ExpressionStatement') return body.expression;
  return body.type.endsWith('Statement') ? null : body;
}

/** The expression a function returns, if returning it is all the function does. */
export function onlyReturn(fn: FunctionNode): Node | null {
  const body = fn.body as Node | null;
  if (body?.type !== 'BlockStatement') return body;
  const only = body.body.length === 1 ? body.body[0] : null;
  return only?.type === 'ReturnStatement' ? only.argument : null;
}

/**
 * Whether the text from `start` to `end` is on at least `count` lines.
 *
 * `node.loc` can answer this as well, but the first use of it makes oxlint split the whole file
 * into lines. Use `loc` only for a report.
 */
export function spansLines(text: string, start: number, end: number, count: number): boolean {
  let lines = 1;
  for (let i = start; i < end && lines < count; i++) {
    const code = text.charCodeAt(i);
    // The same line breaks as oxlint counts, with `\r\n` as one.
    if (code === 10 || code === 0x2028 || code === 0x2029) lines++;
    else if (code === 13 && text.charCodeAt(i + 1) !== 10) lines++;
  }
  return lines >= count;
}

type Keys = Readonly<Record<string, readonly string[]>>;
type Fields = Record<string, unknown>;

/** Non-node fields that change what a node means. */
const MEANINGFUL_FIELDS = [
  'name',
  'operator',
  'raw',
  'computed',
  'optional',
  'kind',
  'async',
  'generator',
  'static',
  'prefix',
  'shorthand',
  'delegate',
  'await',
] as const;

/** Whether two nodes are the same code, ignoring formatting and comments. */
export function sameNode(keys: Keys, a: Node | null, b: Node | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.type !== b.type) return false;
  const left = a as unknown as Fields;
  const right = b as unknown as Fields;

  for (const field of MEANINGFUL_FIELDS) {
    if (left[field] !== right[field]) return false;
  }
  if (a.type === 'TemplateElement') {
    return a.value.raw === (b as ESTree.TemplateElement).value.raw;
  }
  if (a.type === 'JSXText') return a.value === (b as ESTree.JSXText).value;

  for (const key of keys[a.type] ?? []) {
    const x = left[key];
    const y = right[key];
    if (Array.isArray(x)) {
      if (!Array.isArray(y) || x.length !== y.length) return false;
      for (let i = 0; i < x.length; i++) {
        if (!sameNode(keys, x[i] as Node | null, y[i] as Node | null)) return false;
      }
    } else if (!sameNode(keys, (x ?? null) as Node | null, (y ?? null) as Node | null)) {
      return false;
    }
  }
  return true;
}

/** Child nodes in source order. */
export function childrenOf(keys: Keys, node: Node): Node[] {
  const children: Node[] = [];
  for (const key of keys[node.type] ?? []) {
    const value = (node as unknown as Fields)[key] as Node | (Node | null)[] | null | undefined;
    if (Array.isArray(value)) {
      // Not `push(...value)`, which overflows the stack for a very long array literal.
      for (const child of value) if (child) children.push(child);
    } else if (value) children.push(value);
  }
  return children;
}

/**
 * The first node in a subtree that `test` accepts, parents before children.
 * Subtrees that `skip` accepts are left out.
 */
export function findNode(
  keys: Keys,
  root: Node,
  test: (node: Node) => boolean,
  skip?: (node: Node) => boolean
): Node | null {
  if (skip?.(root)) return null;
  if (test(root)) return root;
  for (const child of childrenOf(keys, root)) {
    const found = findNode(keys, child, test, skip);
    if (found) return found;
  }
  return null;
}
