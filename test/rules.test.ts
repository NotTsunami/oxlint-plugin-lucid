import { describe, expect, it } from 'vitest';
import plugin from '../src/index.js';
import { suggests, testedRules, testRule } from './tester.js';

// Performance

testRule('hoist-intl-formatters', {
  valid: [
    "const f = new Intl.NumberFormat('en');",
    'function f(locale) { return new Intl.NumberFormat(locale) }',
    "function f(o) { return new Intl.NumberFormat('en', { ...o }) }",
    "function f() { return new Intl.Locale('en') }",
    'function f() { return new Foo() }',
    // Created on first use
    "let c; function f() { return (c ??= new Intl.NumberFormat('en')) }",
    "class A { constructor() { this.f = new Intl.NumberFormat('en') } }",
  ],
  invalid: [
    "const f = (n) => new Intl.NumberFormat('en', { style: 'percent', digits: -1 }).format(n);",
    'function f(d) { return new Intl.DateTimeFormat(undefined, { month: `short` }).format(d) }',
    'function f(a) { return a.sort(new Intl.Collator().compare) }',
  ],
});

const sets = 'const a = new Set(x); const b = new Set(y);';
testRule('prefer-set-methods', {
  valid: [
    `${sets} new Set([...a, 1]);`,
    'new Set([...a, ...b]);',
    `${sets} new Set([...a].filter((v) => v > 1));`,
    `${sets} new Set([...a].filter((v) => b.has(v.id)));`,
    'new Set([...a].filter((v) => b.has(v)));',
  ],
  invalid: [
    { code: `${sets} new Set([...a, ...b]);`, errors: [{ message: /union/ }] },
    {
      code: `${sets} new Set([...a].filter((v) => b.has(v)));`,
      errors: [{ message: /intersection/ }],
    },
    {
      code: 'function f(a: ReadonlySet<A>) { return new Set(Array.from(a).filter((v) => !b.has(v))) }',
      errors: [{ message: /difference/ }],
    },
  ],
});

testRule('no-sync-in-async', {
  valid: [
    "import { readFileSync } from 'node:fs'; function f() { readFileSync(p) }",
    "import { readFileSync } from './mine'; async function f() { readFileSync(p) }",
    "import { readFileSync } from 'fs'; async function f() { g(() => readFileSync(p)) }",
    'async function f() { readFileSync(p) }',
  ],
  invalid: [
    "import { readFileSync } from 'node:fs'; async function f() { readFileSync(p) }",
    "import fs from 'fs'; const f = async () => fs.readFileSync(p);",
    "import * as cp from 'node:child_process'; const f = async () => cp.execSync(c);",
    {
      code: "import { existsSync } from 'node:fs'; async function f() { return existsSync(p) }",
      errors: [{ message: /access\(\)/ }],
    },
  ],
});

testRule('no-repeated-search', {
  valid: [
    'b.find((y) => y.id === 1);',
    'a.map((x) => x.tags.find((y) => y.id === id));',
    'a.map((x) => b.find((y) => y.size > x.size));',
    'for (const x of a) { f(x.tags.find((y) => y.id === id)) }',
    'a.map((x) => b.find(x.matches));',
    'a.map((x) => b.includes(x));',
    "const b = ['a', 'b']; a.filter((x) => b.includes(x));",
    'function f(b: string) { return a.filter((x) => b.includes(x)) }',
    'for (const x of b.find((y) => y.id === 1)) f(x);',
    'on(() => b.find((y) => y.id === 1));',
    'const b = c.map(f); a.map((x) => { on(() => b.includes(x)) });',
    // The closest declaration counts.
    'const b = c.map(f); function g(b: string) { a.map((x) => b.includes(x)) }',
    'const b = c.map(f); a.map((x) => { const b = h(x); return b.includes(x) });',
    'function b() {} a.map((x) => b.includes(x));',
    // A callback that does more than compare
    'function f(a, b) { return a.map((x) => b.find((y) => { g(y); return y.id === x.id })) }',
    'function f(a, b: keyof A[]) { return a.filter((x) => b.includes(x)) }',
  ],
  invalid: [
    'function f(a, b) { return a.map((x) => b.find((y) => y.id === x.id)) }',
    'function f(a, b) { return a.map((x) => b.find((y) => { return y.id === x.id })) }',
    'function f(a, b) { for (const x of a) g(b.findIndex(function (y) { return x === y })) }',
    'function f(a, props) { for (const x of a) { if (props.list.findIndex((y) => x === y) > 0) g(x) } }',
    'function f(a, b: string[]) { return a.filter((x) => !b.includes(x)) }',
    'const b = Object.keys(o); while (a) { g(b.indexOf(a)) }',
    'const seen: string[] = []; for (const x of a) { if (!seen.includes(x)) seen.push(x) }',
    // Each way to declare the list
    "import { b } from 'b'; a.map((x) => b.find((y) => y === x));",
    'export const b = c.split(d); a.map((x) => b.includes(x));',
    'function f({ b }) { a.map((x) => b.find((y) => y === x)) }',
    'function f([, ...b]) { a.map((x) => b.find((y) => y === x)) }',
    'function f(b: A[] = []) { a.map((x) => b.includes(x)) }',
    'class C { constructor(private b: A[]) { a.map((x) => b.includes(x)) } }',
    'try { f() } catch (b) { a.map((x) => b.find((y) => y === x)) }',
    'switch (c) { case 1: const b = [...d]; a.map((x) => b.includes(x)) }',
    'for (const b of c) { a.map((x) => b.find((y) => y === x)) }',
  ],
});

testRule('no-copy-per-iteration', {
  valid: [
    'let r = []; r = r.concat(x);',
    "let r = ''; for (const x of a) r = r.concat(x);",
    'for (const x of a) { let r = []; r = r.concat(x); }',
    'let r = []; for (const x of a) r = other.concat(x);',
    'a.reduce((m, x) => m.concat(x), "");',
    'a.reduce((m, x) => Object.assign(m, x), {});',
  ],
  invalid: [
    'let r = []; for (const x of a) r = r.concat(x);',
    'let r = []; a.forEach((x) => { r = r.concat(f(x)); });',
    'a.reduce((m, x) => m.concat(f(x)), []);',
    'a.reduce((m, x) => { g(); return Object.assign({}, m, { [x]: 1 }); }, {});',
  ],
});

testRule('no-sort-for-one-item', {
  valid: [
    'a.sort()[0];',
    'a.toSorted()[1];',
    'const [x, y] = a.toSorted();',
    'const [...x] = a.toSorted();',
    'a.toSorted().at(i);',
    'a.toSorted().map(f);',
    '[a, b, c].sort().at(-1);',
    '[a, b].toSorted(f)[0];',
  ],
  invalid: [
    'a.toSorted(f)[0];',
    '[...a].sort(f).at(-1);',
    'Object.entries(a).sort(f)?.[0];',
    'a.toSorted(f).at(0);',
    'a.toSorted(f).pop();',
    'const [first] = a.toSorted(f);',
  ],
});

testRule('no-split-for-one-part', {
  valid: [
    "s.split('/')[1];",
    "s.split('', 1)[0];",
    "s.split('')[0];",
    's.split(/a/)[0];',
    "s.split('/', 1)[0];",
    "const [a, b] = s.split('/');",
  ],
  invalid: [
    { code: "s.split('/')[0];", errors: [{ message: /limit/ }] },
    { code: "s.split('/').pop();", errors: [{ message: /lastIndexOf/ }] },
    "s.split('/').at(-1);",
    "s.split('/').shift();",
    "const [first] = s.split('/');",
  ],
});

testRule('no-url-in-try', {
  valid: [
    'try { new URL(x) } catch (error) { log(error) }',
    'try { new URL(x); f(); return true } catch { return false }',
    'try { return f(new URL(x)) } catch { return null }',
    'try { return new URL(x) } finally { f() }',
    'URL.canParse(x);',
  ].map((code) => `function g() { ${code} }`),
  invalid: [
    {
      code: 'function g(x) { try { new URL(x); return true } catch { return false } }',
      errors: [{ message: /canParse/ }],
    },
    {
      code: 'function g(x) { try { return new URL(x) } catch { return null } }',
      errors: [{ message: /URL\.parse/ }],
    },
    {
      code: 'function g(x) { let u; try { u = new URL(x) } catch { u = null } return u }',
      errors: [{ message: /URL\.parse/ }],
    },
    {
      code: 'let u; function g(x) { try { u = new URL(x); return true } catch { return false } }',
      errors: [{ message: /URL\.parse/ }],
    },
  ],
});

// Modern JavaScript and Node.js

testRule('prefer-regexp-escape', {
  valid: [
    "s.replace(/[.*+?]/g, '');",
    "s.replace(/[&]/g, '\\\\$&');",
    "s.replace(x, '\\\\$&');",
    'RegExp.escape(s);',
  ],
  invalid: [
    suggests("s.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');", {
      'Use `RegExp.escape()`': 'RegExp.escape(s);',
    }),
    suggests("(a, b).replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');", {
      'Use `RegExp.escape()`': 'RegExp.escape((a, b));',
    }),
    // `RegExp.escape()` throws for a missing value, so there is nothing to suggest.
    { code: "s?.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');", errors: [/RegExp\.escape/] },
    { code: "a?.b.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');", errors: [/RegExp\.escape/] },
  ],
});

const controller = 'const c = new AbortController();';
testRule('prefer-abort-signal-timeout', {
  valid: [
    `${controller} setTimeout(() => c.abort(), 1); onCancel(() => c.abort()); f(c.signal);`,
    `${controller} setTimeout(() => c.abort(), 1); f(c);`,
    `${controller} setTimeout(() => { g(); c.abort() }, 1); f(c.signal);`,
    'const c = other(new AbortController()); setTimeout(() => c.abort(), 1);',
  ],
  invalid: [
    {
      code: `${controller} setTimeout(() => c.abort(), 1); f(c.signal);`,
      errors: [{ message: /TimeoutError/ }],
    },
    `${controller} const t = setTimeout(() => { c.abort(); }, 1); f({ signal: c.signal });`,
  ],
});

testRule('no-stream-pipe', {
  valid: [
    'source$.pipe(map(f));',
    "import { createReadStream } from './mine'; createReadStream(p).pipe(res);",
    'schema.pipe(z.string());',
    // Declarations that refer to themselves or each other
    'var s = s.pipe(x); s.pipe(y);',
    'var s = t.pipe(x); var t = s.pipe(y); t.pipe(z);',
  ],
  invalid: [
    "import { createReadStream } from 'node:fs'; createReadStream(p).pipe(res);",
    "import fs from 'fs'; import zlib from 'zlib'; fs.createReadStream(p).pipe(zlib.createGzip()).pipe(res);",
    "import { createReadStream } from 'fs'; const s = createReadStream(p); s.pipe(res);",
    'child.stdout.pipe(process.stdout);',
  ],
});

// React

testRule('no-forward-ref', {
  valid: ["import { forwardRef } from 'other'; forwardRef(f);", 'forwardRef(f);'],
  invalid: [
    "import { forwardRef } from 'react'; forwardRef((p, ref) => <a ref={ref} />);",
    "import * as React from 'react'; React.forwardRef(f);",
    "import { forwardRef as fr } from 'react'; fr(f);",
  ],
});

testRule('no-context-provider', {
  valid: ['<Theme.Provider value={1} />;', '<ThemeContext value={1} />;', '<ThemeContext.Consumer />;'],
  invalid: [
    suggests('<ThemeContext.Provider value={1} />;', {
      'Render `<ThemeContext>`': '<ThemeContext value={1} />;',
    }),
    suggests('const C = React.createContext(0); <C.Provider value={1}><a /></C.Provider>;', {
      'Render `<C>`': 'const C = React.createContext(0); <C value={1}><a /></C>;',
    }),
  ],
});

testRule('no-function-component-statics', {
  valid: ['class A {} A.defaultProps = {};', 'A.defaultProps = {};', 'function A() {} A.other = {};'],
  invalid: ['function A() {} A.defaultProps = {};', 'const A = () => null; A.propTypes = {};'],
});

const effect = (body: string) => `import { useEffect } from 'react'; useEffect(() => { ${body} }, []);`;
testRule('require-effect-cleanup', {
  valid: [
    effect("addEventListener('x', f); return () => removeEventListener('x', f);"),
    effect("addEventListener('x', f, { signal });"),
    effect('const t = setInterval(() => { if (done()) clearInterval(t) }, 1);'),
    effect('g(() => setInterval(f, 1));'),
    effect('setTimeout(f, 1);'),
    "useEffect(() => { setInterval(f, 1) }, []);",
    // The listener goes away together with the object it is on.
    effect("const img = new Image(); img.addEventListener('load', f); img.src = src;"),
    effect("const s = document.createElement('script'); s.addEventListener('load', f);"),
    "import { useEffect } from 'react'; useEffect(() => subscribe(f), []);",
  ],
  invalid: [
    effect("window.addEventListener('x', f);"),
    effect("el.addEventListener('x', f, true);"),
    effect('if (a) { setInterval(f, 1) }'),
    effect('const o = new ResizeObserver(f); o.observe(el);'),
    effect("addEventListener('x', f); g(() => { return 1 });"),
    effect("const el = ref.current; el.addEventListener('x', f);"),
    effect("const m = matchMedia(q); m.addEventListener('change', f);"),
    effect("const s = new WebSocket(u); s.addEventListener('message', f);"),
  ],
});

testRule('no-uncached-promise-in-use', {
  valid: [
    "import { use } from 'react'; function A({ data }) { use(data) }",
    "import { use } from 'react'; function A() { use(getCached(1)) }",
    'app.use(fetch(x)); use(fetch(x));',
  ],
  invalid: [
    "import { use } from 'react'; function A() { use(fetch(x)) }",
    "import { use } from 'react'; function A() { use(new Promise(f)) }",
    "import { use } from 'react'; function A() { use(Promise.all(x)) }",
    "import * as React from 'react'; function A() { React.use(load().then(f)) }",
    "import { use } from 'react'; function A() { use((async () => 1)()) }",
  ],
});

const transition = (body: string) =>
  `import { startTransition, useState, useTransition } from 'react';
  function A() { const [a, setA] = useState(0); const [p, start] = useTransition(); ${body} }`;
testRule('no-transition-update-after-await', {
  valid: [
    transition('start(async () => { setA(1); await f(); });'),
    transition('start(async () => { await f(); startTransition(() => setA(1)); });'),
    transition('start(() => { setA(1) });'),
    transition('other(async () => { await f(); setA(1); });'),
    transition('start(async () => { await f(); log(1); });'),
  ],
  invalid: [
    transition('start(async () => { const r = await f(); setA(r); });'),
    transition('startTransition(async () => { setA(0); await f(); if (a) { setA(1) } });'),
    transition('start(async () => setA(await f()));'),
  ],
});

testRule('no-useless-react-setstate', {
  valid: [
    transition('setA(b)'),
    transition('g((a) => setA(a))'),
    transition('g((setA) => setA(a))'),
    'function C() { const [a, setA] = other(); setA(a) }',
    // Putting the old value back after an update that failed
    transition('g(async () => { setA(a + 1); try { await f() } catch { setA(a) } })'),
    transition('g(() => { setA(a + 1); f().catch(() => setA(a)) })'),
  ],
  invalid: [
    transition('g(() => setA(a))'),
    transition('g(() => { a.push(1); setA(a) }); g(() => setA([]))'),
    transition('g(() => setA([])); g(() => { setA(a); setA(b) })'),
  ],
});

testRule('prefer-lazy-state-init', {
  valid: [
    'useState(() => f());',
    'useState(0);',
    'useState(Number(a));',
    'useState(useId());',
    'useState(use(p));',
    'other(f());',
  ],
  invalid: [
    suggests('useState(f(a));', { 'Pass a function': 'useState(() => f(a));' }),
    suggests('React.useState<A>(new Map());', {
      'Pass a function': 'React.useState<A>(() => new Map());',
    }),
  ],
});

// Clarity

testRule('expression-complexity', {
  valid: ['x = a && b && c && d;', 'x = a ?? b ?? c ?? d ?? e;', 'x = (a && b) || f(c && d);'],
  invalid: [
    'x = a && b && c && d && e;',
    'x = a ? b : c ? d : e || f || g;',
    { code: 'x = a && b && c;', options: [{ max: 1 }] },
  ],
});

testRule('no-double-assertion', {
  valid: ['a as unknown;', 'a as B;', '(a as B) as C;'],
  invalid: ['a as unknown as B;', '(a as any) as B;'],
});

testRule('prefer-immediate-return', {
  valid: [
    'function f() { const a = 1; g(); return a }',
    'function f() { const a: A = g(); return a }',
    'function f() { const a = () => a(); return a }',
    'function f() { const h = () => a; const a = g(h); return a }',
    'function f() { const a = g(h); return a; function h() { return a } }',
    'function f() { const a = 1, b = 2; return b }',
    'function f() { const { a } = b; return a }',
  ],
  invalid: [
    suggests('function f() { const a = g(); return a; }', {
      'Remove `a`': 'function f() { return g(); }',
    }),
    suggests('function f() { const a = (b, c); throw a }', {
      'Remove `a`': 'function f() { throw (b, c) }',
    }),
    // Another variable with the same name
    suggests('function f() { const a = b.map((a) => a + 1); return a }', {
      'Remove `a`': 'function f() { return b.map((a) => a + 1) }',
    }),
    {
      code: 'function f(x) { if (x) { const a = g(); return a; } const a = h(); return a; }',
      errors: [
        'function f(x) { if (x) { return g(); } const a = h(); return a; }',
        'function f(x) { if (x) { const a = g(); return a; } return h(); }',
      ].map((output) => ({ message: /./, suggestions: [{ desc: 'Remove `a`', output }] })),
    },
    // A comment would be lost, so there is nothing to suggest.
    { code: 'function f() { const a = g(); /* why */ return a; }', errors: [/directly/] },
  ],
});

testRule('prefer-single-boolean-return', {
  valid: [
    'function f() { if (a) return true; g(); return false }',
    'function f() { if (a) return true; if (b) return true; return false }',
    'function f() { if (a) return true; else return x }',
  ],
  invalid: [
    'function f() { if (a) return true; else return false }',
    'function f() { if (a) { return false } return true }',
    'function f() { if (a) return (true); return(false) }',
  ],
});

testRule('no-edit-comments', {
  valid: [
    '// Added by the server when the request is stored',
    '// Updated every 5 minutes',
    '// The rest of the list is sorted already',
    '// Keeps the existing code path for old clients',
    '// New users see this first',
    '// Removed items stay in the cache',
    'const a = "// NEW: x";',
  ],
  invalid: [
    '// ... existing code ...',
    '// … rest of the component',
    '// The rest of the function stays the same',
    '// NEW: handle retries',
    '/* Updated to use the new client */',
    '/**\n * Refactored from a class\n */',
    '// Removed the old handler',
    '// Validates input as requested',
    '// In a real application, this would call the API',
    '// Your logic here',
  ],
});

testRule('no-obvious-comment', {
  valid: [
    '// Skip the header row\nrows.shift();',
    '// Return early, as the cache is warm\nreturn2(result);',
    '// Result\nconst result = f();',
    '// Dialog state\nconst [dialogState, setDialogState] = useState(0);',
    '// Set user name\n// before the first render\nsetUserName(name);',
    'f(); // Call f\nf();',
    '// Set timeout to 30 seconds\nsetTimeout(f, 30000);',
    '// Set the user name\n\nsetUserName(name);',
    '/* Set the user name */\nsetUserName(name);',
  ],
  invalid: [
    '// Set the user name\nsetUserName(name);',
    '// Increment the counter\ncounter++;',
    '// Import React hooks\nimport { useState } from "react/hooks";',
    '// Loop through the items\nfor (const item of items) f(item);',
    '// Check if user is valid\nif (user.isValid) f();',
    '// Create a new map\nconst map = new Map();',
    'function f() {\n  // Return the result\n  return result;\n}',
  ],
});

testRule('no-log-and-rethrow', {
  valid: [
    'try { f() } catch (e) { throw e }',
    'try { f() } catch (e) { console.error(e) }',
    'try { f() } catch (e) { console.error(e); throw new Error("x", { cause: e }) }',
    'try { f() } catch (e) { rollback(); throw e }',
  ],
  invalid: [
    'try { f() } catch (e) { console.error("failed", e); throw e }',
    'try { f() } catch (e) { logger.error(e); console.log(1); throw e; }',
  ],
});

testRule('no-passthrough-function', {
  valid: [
    'export const f = (x) => g(x);',
    'export function f(x) { return g(x) }',
    'export default function f(x) { return g(x) }',
    'export default function (x) { return g(x) }',
    'const f = () => g();',
    'const f = (x, y) => g(y, x);',
    'const f = (x) => g(x, 1);',
    'const f = (x) => o.g(x);',
    'const f = async (x) => g(x);',
    'const f = (x) => x(x);',
    'const toNumber = (x: unknown): number => Number(x);',
    'a.map((x) => g(x));',
    'function f(x) { g(x) }',
  ],
  invalid: ['const f = (x) => g(x);', 'function f(a: A, b: B) { return g(a, b) }'],
});

testRule('no-inline-iife', {
  valid: [
    'const a = (() => { f(); return 1 })();',
    'function f() { (() => { g(); h() })() }',
    'function f() { const a = (async () => { g(); h() })() }',
    'function f() { return (() => g())() }',
  ],
  invalid: [
    'function f() { const a = (() => { if (b) return 1; return 2 })(); }',
    'function f() { const a = (function () { if (b) return 1; return 2 }()); }',
    'const A = () => <i>{(() => { const a = g(); return a + 1 })()}</i>;',
  ],
});

// Likely bugs

testRule('index-of-compare-to-positive-number', {
  valid: ['a.indexOf(x) >= 0;', 'a.indexOf(x) > -1;', "'a@b'.indexOf('@') > 0;", 'a.indexOf(x) >= 1;'],
  invalid: ['a.indexOf(x) > 0;', '0 < a.indexOf(x);'],
});

testRule('no-all-duplicated-branches', {
  valid: [
    'if (a) f(); else g();',
    'if (a) f(); else if (b) f();',
    'if (a) {} else {}',
    'switch (a) { case 1: f(); break; case 2: f(); }',
    'x = a ? b : c;',
  ],
  invalid: [
    'if (a) { f() } else { f(); }',
    'if (a) f(1); else if (b) f(1); else { f(1) }',
    'switch (a) { case 1: f(); break; default: f(); }',
    'x = a ? b.c : b.c;',
  ],
});

testRule('no-collection-size-mischeck', {
  valid: ['a.length > 0;', 'a?.length >= 0;', 'a.length <= 0;', 'a.width >= 0;'],
  invalid: ['a.length >= 0;', 's.size < 0;', '0 <= a.length;'],
});

testRule('no-duplicated-branches', {
  valid: [
    'if (a) { f() } else if (b) { g() } else { f() }',
    'if (a) {\nf();\ng();\n} else {\nf();\ng();\n}',
    'if (a) {\nf();\ng();\n} else if (b) {\nf();\nh();\n}',
  ],
  invalid: [
    'if (a) {\nf();\ng();\n} else if (b) {\nh();\n} else {\n  f();\n  g()\n}',
    'switch (a) {\ncase 1:\nf();\ng();\nbreak;\ncase 2:\nh();\nbreak;\ncase 3:\nf();\ng();\n}',
  ],
});

testRule('no-element-overwrite', {
  valid: [
    'a[0] = 1; a[1] = 2;',
    'a[0] = 1; f(); a[0] = 2;',
    'a[0] = 1; a[0] = a[0] + 1;',
    'a[0] = 1; a[0] = read();',
    'a[0] = 1; b[0] = 1;',
    'a[f()] = 1; a[f()] = 2;',
  ],
  invalid: [
    'a[0] = 1; a[0] = 2;',
    "m.set('a', 1); m.set('b', 1); m.set('a', 2);",
    { code: 'f();\na[k] = 1;\na[k] = 2;', errors: [{ message: /on line 2,/ }] },
  ],
});

testRule('no-empty-collection', {
  valid: [
    'function f() { const a = []; a.push(1); return a.map(g) }',
    'function f() { const a = []; return a }',
    'function f() { const a = []; g(a); return a.map(h) }',
    'function f() { const a = [1]; return a.map(g) }',
    'function f() { const a = []; a[0] = 1; a.map(g) }',
    'function f() { const a = []; a.push(...b); for (const x of a) g(x) }',
    'export const a = []; a.map(g);',
  ],
  invalid: ['function f() { const a = []; return a.map(g) }', 'const m = new Map(); for (const x of m) f(x);'],
});

testRule('no-identical-expressions', {
  valid: [
    'a - b;',
    'f() - f();',
    '1 - 1;',
    'a + a;',
    'a.b ?? a.c;',
    'i++ - i++;',
    // oxlint reports these itself.
    'a === a;',
    'a.b && a.b;',
    'a || a;',
  ],
  invalid: ['a.b ?? a.b;', 'x - x;', 'a[0] / a [0];', 'a.b | a.b;'],
});

const body = '{\nconst y = x + 1;\nf(y);\nreturn y;\n}';
testRule('no-identical-functions', {
  valid: [
    `function a(x) ${body} function b(z) ${body}`,
    `function a(x) ${body} async function b(x) ${body}`,
    'function a(x) { return x } function b(x) { return x }',
    "function a() {\nconst y = 'a b';\nf(y);\n} function b() {\nconst y = 'ab';\nf(y);\n}",
    // Four lines each, and Windows line endings do not count twice.
    'function a(x) {\r\nconst y = x + 1;\r\nf(y);\r\n} function b(x) {\r\nconst y = x + 1;\r\nf(y);\r\n}',
  ],
  invalid: [
    `function a(x) ${body} const b = (x) => ${body};`,
    `function a(x) ${body} function b(x) ${body}`.replaceAll('\n', '\r\n'),
    // The first function with this body has another parameter, so the third repeats the second.
    {
      code: `function a(x) ${body}\nfunction b(z) ${body}\nfunction c(z) ${body}`,
      errors: [{ message: /on line 6\./, line: 11 }],
    },
    // One report for a copy, not one more for each function inside it.
    {
      code: `function a() {\nreturn g((x) => ${body});\n}\nfunction b() {\nreturn g((x) => ${body});\n}`,
      errors: [{ message: /on line 1\./, line: 8 }],
    },
  ],
});

testRule('no-invariant-returns', {
  valid: [
    'function f() { if (a) return 1; return 2 }',
    'function f() { return 1 }',
    'function f() { if (a) return null; return null }',
    'function f() { if (a) return 1; if (b) return 1 }',
    'function f() { if (a) return 1; g(() => { return 2 }); return x }',
  ],
  invalid: ['function f() { if (a) return 1; return 1 }'],
});

testRule('no-unused-collection', {
  valid: [
    'function f() { const a = []; a.push(1); return a }',
    'function f() { const a = []; return a.push(1) }',
    'function f() { const a = []; a.push(1); return a.length }',
    'function f() { const a = []; a.push(1); g({ a }) }',
    'function f() { const a = []; a[0] = 1; g(() => a[0]) }',
  ],
  invalid: [
    'function f() { const a = []; a.push(1) }',
    'function f() { const a = []; a.push(1) } function g(a) { return a }',
    "const m = new Map(); m.set('a', 1); m['b'] = 2;",
  ],
});

testRule('reduce-initial-value', {
  valid: ['a.reduce((x, y) => x + y, 0);', '[1, 2].reduce((x, y) => x + y);', 'store.reduce(reducer);'],
  invalid: ['a.reduce((x, y) => x + y);', '[...a].reduceRight((x, y) => x + y);'],
});

testRule('stateful-regex', {
  valid: [
    'const r = /a/; function f(s) { return r.test(s) }',
    'function f(s) { const r = /a/g; return r.test(s) }',
    'const r = /a/g; function f(s) { r.lastIndex = 0; return r.test(s) }',
    'const r = /a/g; let m; while ((m = r.exec(s))) f(m);',
    "const r = /a/g; const f = (s) => s.replace(r, '');",
    "while (/  /g.test(s)) s = s.replace(/  /g, ' ');",
    'for (const s of a) { const r = /a/g; if (r.test(s)) f(s) }',
  ],
  invalid: [
    'const r = /a/g; function f(s) { return r.test(s) }',
    'while (/a/g.exec(s)) f();',
    { code: 'const r = /a/y; r.test(a); r.test(b);', errors: 2 },
    'const r = /a/g; for (const s of a) { if (r.test(s)) f(s) }',
    'function g(a) { const r = /a/g; let i = 0; do { f(r.test(a[i])) } while (++i < 3) }',
  ],
});

describe('test files', () => {
  it('cover every rule', () => {
    // cognitive-complexity.test.ts covers this one.
    testedRules.add('cognitive-complexity');
    expect([...testedRules].sort()).toEqual(Object.keys(plugin.rules).sort());
  });
});
