import type { Node } from '../ast.js';
import { integerOption, optionsOf, PerFile, rule } from '../rule.js';
import { costsOf, explain, type Increment, locate, nameOf } from './score.js';
import { mayExceed } from './prefilter.js';

const DEFAULT_MAX = 15;
/** How many of the most expensive lines a report lists. */
const LISTED = 4;

const cost = ({ depth }: Increment): number => 1 + depth;
const sum = (increments: Increment[]): number => increments.reduce((n, i) => n + cost(i), 0);

const EXTRACTABLE = new Set(['if', 'for', 'while', 'do', 'switch']);

/**
 * The smallest statement that brings a function within the limit when it becomes a function of
 * its own, without that new function breaking the limit in turn.
 */
function findExtraction(
  increments: Increment[],
  total: number,
  max: number
): { increment: Increment; remaining: number } | null {
  let best: { increment: Increment; remaining: number } | null = null;
  for (const increment of increments) {
    if (!EXTRACTABLE.has(increment.label)) continue;
    const [start, end] = increment.node.range;
    const inside = increments.filter(({ node }) => node.range[0] >= start && node.range[1] <= end);
    const remaining = total - sum(inside);
    // Moved out, everything inside loses the nesting that is around the statement now.
    const own = inside.reduce((n, i) => n + 1 + Math.max(0, i.depth - increment.depth), 0);
    if (remaining > max || own > max) continue;
    if (!best || remaining > best.remaining) best = { increment, remaining };
  }
  return best;
}

function describe(fn: Node, increments: Increment[], total: number, max: number): string {
  const name = nameOf(fn);
  const lines = increments
    .toSorted((a, b) => cost(b) - cost(a))
    .slice(0, LISTED)
    .map((increment) => {
      const nesting = increment.depth > 0 ? ` (nested ${increment.depth} deep)` : '';
      return `  line ${increment.node.loc.start.line}: ${increment.label} +${cost(increment)}${nesting}`;
    });
  const extraction = findExtraction(increments, total, max);
  const hint = extraction
    ? `\nMoving the \`${extraction.increment.label}\` on lines ${extraction.increment.node.loc.start.line}-${extraction.increment.node.loc.end.line} to its own function would leave ${extraction.remaining}.`
    : '';
  return `${name ? `\`${name}\`` : 'This function'} has a cognitive complexity of ${total}, and the maximum is ${max}. The most expensive parts are:\n${lines.join('\n')}${hint}`;
}

export const cognitiveComplexity = rule({
  description: 'Limit how hard a function is to follow',
  schema: integerOption('max', 1, `Highest complexity allowed (default: ${DEFAULT_MAX})`),
  needle: (text, context) =>
    mayExceed(text, optionsOf<{ max: number }>(context).max ?? DEFAULT_MAX),
  create(context) {
    /** Running totals. The details are only worked out for functions that break the limit. */
    const totals = new PerFile<Node, number>();

    function add(node: Node): void {
      const costs = costsOf(node);
      if (costs.length === 0) return;
      const { owner, depth } = locate(node);
      if (!owner) return;
      let total = totals.map.get(owner) ?? 0;
      for (const { nests } of costs) total += nests ? 1 + depth : 1;
      totals.map.set(owner, total);
    }

    return {
      IfStatement: add,
      ForStatement: add,
      ForInStatement: add,
      ForOfStatement: add,
      WhileStatement: add,
      DoWhileStatement: add,
      SwitchStatement: add,
      CatchClause: add,
      ConditionalExpression: add,
      LogicalExpression: add,
      BreakStatement: add,
      ContinueStatement: add,
      'Program:exit'() {
        const max = optionsOf<{ max: number }>(context).max ?? DEFAULT_MAX;
        for (const [fn, counted] of totals.map) {
          // Recursion is not counted yet and adds 1. On its own it can never reach the limit.
          if (counted + 1 <= max) continue;
          const increments = explain(fn, context.sourceCode.visitorKeys);
          const total = sum(increments);
          if (total <= max) continue;
          context.report({ node: fn, message: describe(fn, increments, total, max) });
        }
      },
      after: () => totals.reset(),
    };
  },
});
