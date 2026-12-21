import { testRule } from './tester.js';

/**
 * Function bodies with their score. Each has to pass at its score and fail one below, which also
 * proves that the text prefilter never drops a file that has a violation.
 */
const scores: [body: string, score: number][] = [
  ['if (a) f();', 1],
  ['if (a) f(); else if (b) g(); else h();', 3],
  ['for (const x of a) { if (x) f(); }', 3],
  ['for (const x in a) for (;;) while (b) f();', 6],
  ['do { if (a) f(); } while (b);', 3],
  ['switch (a) { case 1: if (b) f(); break; case 2: default: }', 3],
  ['try { f() } catch { if (a) g() }', 3],
  ['return a ? (b ? 1 : 2) : 3;', 3],
  ['x: for (;;) { for (;;) { if (a) continue x; } }', 7],
  // Each run of one operator counts once.
  ['return a && b && c || d;', 2],
  ['return a || b || c;', 1],
  // Recursion
  ['return subject(a - 1);', 1],
  ['subject(subject(a));', 1],
];

/** Code that only supplies a default or renders something is not a decision. */
const free = [
  "const x = a || 'none';",
  'const x = a || -1;',
  'const x = a || undefined;',
  'const x = a || `none`;',
  'const x = a || [] || {};',
  'const x = a ?? b;',
  'return a && <B />;',
  'return a && <><B /></>;',
  'return a?.b?.(c);',
  'const { x = 1 } = a;',
];

/** The extra `if` adds 1, as the lowest limit is 1. */
const inFunction = (body: string) => `function subject(a) { if (z) f(); ${body} }`;

/** Code in a nested function starts one level deeper, and counts only for that function. */
const nested = [
  'function o() { const i = () => { if (a) f(); }; }',
  'function o() { return { m() { if (a) f(); } }; }',
  'function o() { class C { m(): void { if (a) f(); } } }',
];

const report = (code: string, max: number, message: RegExp) => ({
  code,
  options: [{ max }],
  errors: [{ message }],
});

testRule('cognitive-complexity', {
  valid: [
    ...scores.map(([body, max]) => ({ code: inFunction(body), options: [{ max: max + 1 }] })),
    ...free.map((body) => ({ code: inFunction(body), options: [{ max: 1 }] })),
    { code: 'if (a) f(); if (b) f();', options: [{ max: 1 }] },
    { code: 'const o = { m() { if (a) m(); } };', options: [{ max: 1 }] },
  ],
  invalid: [
    ...scores.map(([body, score]) =>
      report(inFunction(body), score, new RegExp(`complexity of ${score + 1},`))
    ),
    ...nested.map((code) => report(code, 1, /complexity of 2,/)),
    report('const o = { m() { if (a) this.m(); } };', 1, /`m` has[^]*recursion \+1/),
    report('const f = () => { if (a) f(); };', 1, /`f` has a cognitive complexity of 2/),
    report('f(() => { if (a) g(); if (b) g(); });', 1, /This function has/),
    report(
      'function f() {\nif (a) {\nfor (const x of a) {\nif (x) g();\n}\n}\nif (b) g();\n}',
      5,
      /line 4: if \+3 \(nested 2 deep\)\n.*line 3: for \+2 \(nested 1 deep\)/
    ),
    // An array too long to pass to a function as separate arguments
    report(`function f(a) { const big = [${'0,'.repeat(300_000)}]; if (a) { if (big) g(); } }`, 2, /complexity of 3,/),
    // The hint names the smallest statement that is enough to move.
    report(
      'function f() {\nif (a) {\nfor (const x of a) {\nif (x) g();\n}\n}\nif (b) g();\n}',
      5,
      /Moving the `if` on lines 4-4 to its own function would leave 4\./
    ),
  ],
});
