import type { Context, ESTree } from '@oxlint/plugins';
import { type Node, sameNode, spansLines } from '../ast.js';
import { rule } from '../rule.js';

type Keys = Context['sourceCode']['visitorKeys'];

interface Branch {
  node: Node;
  statements: readonly Node[];
}

const statementsOf = (node: Node): readonly Node[] =>
  node.type === 'BlockStatement' ? node.body : [node];

/** Branches of an if / else-if chain, and whether it ends in a plain else. */
function chainBranches(head: ESTree.IfStatement): { branches: Branch[]; hasElse: boolean } {
  const branches: Branch[] = [];
  let current: Node | null = head;
  while (current?.type === 'IfStatement') {
    branches.push({ node: current.consequent, statements: statementsOf(current.consequent) });
    current = current.alternate;
  }
  if (current) branches.push({ node: current, statements: statementsOf(current) });
  return { branches, hasElse: current !== null };
}

const isElseIf = (node: ESTree.IfStatement): boolean =>
  node.parent.type === 'IfStatement' && node.parent.alternate === node;

/** Non-empty cases without their final `break`. Empty cases fall through to the next one. */
function switchBranches(node: ESTree.SwitchStatement): Branch[] {
  const branches: Branch[] = [];
  for (const item of node.cases) {
    if (item.consequent.length === 0) continue;
    const only = item.consequent.length === 1 ? item.consequent[0] : null;
    const statements: readonly Node[] =
      only?.type === 'BlockStatement' ? only.body : item.consequent;
    const last = statements.at(-1);
    branches.push({
      node: item,
      statements:
        last?.type === 'BreakStatement' && !last.label ? statements.slice(0, -1) : statements,
    });
  }
  return branches;
}

function sameBranch(keys: Keys, a: Branch, b: Branch): boolean {
  return (
    a.statements.length === b.statements.length &&
    a.statements.every((statement, i) => sameNode(keys, statement, b.statements[i]))
  );
}

function allSame(keys: Keys, branches: Branch[]): boolean {
  return (
    branches.length > 1 &&
    branches[0].statements.length > 0 &&
    branches.every((branch, i) => i === 0 || sameBranch(keys, branches[0], branch))
  );
}

/** Whether a switch has a default and no case that silently does nothing. */
function coversEverything(node: ESTree.SwitchStatement): boolean {
  return node.cases.some((item) => !item.test) && node.cases.at(-1)!.consequent.length > 0;
}

export const noAllDuplicatedBranches = rule({
  description: 'Disallow conditionals whose branches all do the same thing',
  type: 'problem',
  needle: /\belse\b|\bswitch\b|\?/,
  create(context) {
    const message =
      'Every branch does the same thing. Remove the condition or fix the copied branch.';
    return {
      IfStatement(node) {
        if (!node.alternate || isElseIf(node)) return;
        const { branches, hasElse } = chainBranches(node);
        if (hasElse && allSame(context.sourceCode.visitorKeys, branches)) {
          context.report({ node, message });
        }
      },
      SwitchStatement(node) {
        if (!coversEverything(node)) return;
        if (allSame(context.sourceCode.visitorKeys, switchBranches(node))) {
          context.report({ node, message });
        }
      },
      ConditionalExpression(node) {
        if (sameNode(context.sourceCode.visitorKeys, node.consequent, node.alternate)) {
          context.report({ node, message: 'Both results of this condition are the same.' });
        }
      },
    };
  },
});

/** One-line branches are often repeated on purpose, so only longer ones count. */
function isMultiLine(text: string, { statements }: Branch): boolean {
  if (statements.length === 0) return false;
  return spansLines(text, statements[0].range[0], statements.at(-1)!.range[1], 2);
}

export const noDuplicatedBranches = rule({
  description: 'Disallow two branches of a conditional with the same multi-line body',
  needle: /\belse\b|\bswitch\b/,
  create(context) {
    function check(branches: Branch[], isExhaustive: boolean): void {
      const { text, visitorKeys: keys } = context.sourceCode;
      // no-all-duplicated-branches reports these.
      if (isExhaustive && allSame(keys, branches)) return;
      for (let i = 1; i < branches.length; i++) {
        if (!isMultiLine(text, branches[i])) continue;
        const original = branches.slice(0, i).find((other) => sameBranch(keys, other, branches[i]));
        if (!original) continue;
        context.report({
          node: branches[i].node,
          message: `This branch is the same as the one on line ${original.node.loc.start.line}. Combine their conditions or fix the copied code.`,
        });
      }
    }
    return {
      IfStatement(node) {
        if (!node.alternate || isElseIf(node)) return;
        const { branches, hasElse } = chainBranches(node);
        check(branches, hasElse);
      },
      SwitchStatement(node) {
        check(switchBranches(node), coversEverything(node));
      },
    };
  },
});
