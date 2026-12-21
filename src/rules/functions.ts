import { enclosingFunction, type FunctionNode, sameNode } from '../ast.js';
import { integerOption, optionsOf, PerFile, rule } from '../rule.js';

const HAS_FUNCTION = /=>|\bfunction\b|\)\s*[:{/]/;

const DEFAULT_MIN_LINES = 5;

/** FNV-1a hash of a piece of source, ignoring whitespace. */
function hashSource(text: string, start: number, end: number): number {
  let hash = 0x811c9dc5;
  for (let i = start; i < end; i++) {
    const code = text.charCodeAt(i);
    if (code > 32) hash = Math.imul(hash ^ code, 0x01000193);
  }
  return hash;
}

interface Copy {
  node: FunctionNode;
  original: FunctionNode;
}

export const noIdenticalFunctions = rule({
  description: 'Disallow functions with the same parameters and body',
  needle: HAS_FUNCTION,
  schema: integerOption('minLines', 1, `Ignore shorter functions (default: ${DEFAULT_MIN_LINES})`),
  create(context) {
    /** Functions by rough shape. Only shapes that occur twice are worth hashing. */
    const shapes = new PerFile<string, FunctionNode[]>();

    function add(node: FunctionNode): void {
      const { body } = node;
      if (body?.type !== 'BlockStatement' || body.body.length === 0) return;
      const shape = `${node.params.length} ${body.body.length} ${body.body[0].type}`;
      const list = shapes.map.get(shape);
      if (list) list.push(node);
      else shapes.map.set(shape, [node]);
    }

    function isCopy(node: FunctionNode, original: FunctionNode): boolean {
      const keys = context.sourceCode.visitorKeys;
      return (
        node.async === original.async &&
        node.generator === original.generator &&
        node.params.every((param, i) => sameNode(keys, param, original.params[i])) &&
        sameNode(keys, node.body, original.body)
      );
    }

    /** Adds the functions among `nodes` that repeat an earlier one to `copies`. */
    function findCopies(nodes: FunctionNode[], minLines: number, copies: Copy[]): void {
      const { text } = context.sourceCode;
      /** Distinct functions by the hash of their body. Their parameters can still differ. */
      const distinct = new Map<number, FunctionNode[]>();
      for (const node of nodes) {
        const body = node.body!;
        if (body.loc.end.line - body.loc.start.line + 1 < minLines) continue;
        const hash = hashSource(text, body.range[0], body.range[1]);
        const earlier = distinct.get(hash);
        const original = earlier?.find((other) => isCopy(node, other));
        if (original) copies.push({ node, original });
        else if (earlier) earlier.push(node);
        else distinct.set(hash, [node]);
      }
    }

    return {
      FunctionDeclaration: add,
      FunctionExpression: add,
      ArrowFunctionExpression: add,
      'Program:exit'() {
        const { minLines = DEFAULT_MIN_LINES } = optionsOf<{ minLines: number }>(context);
        const copies: Copy[] = [];
        for (const nodes of shapes.map.values()) {
          if (nodes.length > 1) findCopies(nodes, minLines, copies);
        }
        copies.sort((a, b) => a.node.range[0] - b.node.range[0]);
        let reportedTo = 0;
        for (const { node, original } of copies) {
          // The functions inside a copy are copies too, and the report for it covers them.
          if (node.range[1] <= reportedTo) continue;
          reportedTo = node.range[1];
          context.report({
            node,
            message: `This function is the same as the one on line ${original.loc.start.line}. Share one implementation.`,
          });
        }
      },
      after: () => shapes.reset(),
    };
  },
});

interface Returns {
  raw: string | null;
  count: number;
}

export const noInvariantReturns = rule({
  description: 'Disallow functions that return the same literal from every `return`',
  type: 'problem',
  needle: /\breturn\b/,
  create(context) {
    const functions = new PerFile<FunctionNode, Returns>();
    return {
      ReturnStatement(node) {
        const fn = enclosingFunction(node);
        if (!fn) return;
        const { argument } = node;
        // Always returning null is normal, for example in a component that renders nothing.
        const raw = argument?.type === 'Literal' && argument.raw !== 'null' ? argument.raw : null;
        const seen = functions.map.get(fn);
        if (!seen) functions.map.set(fn, { raw, count: 1 });
        else if (seen.raw === raw) seen.count++;
        else seen.raw = null;
      },
      'Program:exit'() {
        for (const [node, { raw, count }] of functions.map) {
          if (raw === null || count < 2) continue;
          // Without a final return, the function can also return undefined.
          const { body } = node;
          if (body?.type !== 'BlockStatement') continue;
          if (body.body.at(-1)?.type !== 'ReturnStatement') continue;
          context.report({ node, message: `Every \`return\` in this function returns ${raw}.` });
        }
      },
      after: () => functions.reset(),
    };
  },
});
