import { RuleTester } from 'oxlint/plugins-dev';
import { describe, it } from 'vitest';
import plugin from '../src/index.js';

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'tsx' } } });

type Cases = Parameters<RuleTester['run']>[2];
type Invalid = Cases['invalid'][number];

interface RuleTests {
  valid: Cases['valid'];
  /** Code with one violation, or a case as RuleTester takes it. */
  invalid: (string | (Omit<Invalid, 'errors'> & Partial<Invalid>))[];
}

export const testedRules = new Set<string>();

export function testRule(name: keyof typeof plugin.rules, { valid, invalid }: RuleTests): void {
  testedRules.add(name);
  tester.run(name, plugin.rules[name], {
    valid,
    invalid: invalid.map((entry): Invalid => {
      if (typeof entry === 'string') return { code: entry, errors: 1 };
      return { errors: 1, ...entry };
    }),
  });
}

/** One violation, with the description and result of each of its suggestions. */
export const suggests = (code: string, suggestions: Record<string, string>) => ({
  code,
  errors: [
    {
      message: /./,
      suggestions: Object.entries(suggestions).map(([desc, output]) => ({ desc, output })),
    },
  ],
});
