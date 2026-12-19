import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import recommended from '../configs/recommended.json' with { type: 'json' };
import plugin from '../src/index.js';

const root = join(import.meta.dirname, '..');

const ruleNames = Object.keys(plugin.rules).sort();

describe('recommended config', () => {
  it('turns on every rule', () => {
    const names = Object.keys(recommended.rules).map((name) => name.replace('lucid/', ''));
    expect(names.sort()).toEqual(ruleNames);
  });
});

describe('README', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const rows = [...readme.matchAll(/^\| `([a-z-]+)` \| (.*) \|$/gm)].map(
    ([, name, description]) => ({ name, description })
  );

  it('lists every rule and counts them', () => {
    expect(rows.map((row) => row.name).sort()).toEqual(ruleNames);
    expect(readme).toContain(`set of ${ruleNames.length} rules`);
  });

  it('describes each rule as the rule does itself', () => {
    for (const { name, description } of rows) {
      const { docs } = plugin.rules[name as keyof typeof plugin.rules].meta!;
      // An option and its default follow the description, as in "(`max`: 15)".
      expect(description.replace(/ \(`\w+`: \d+\)$/, ''), name).toBe(docs!.description);
    }
  });

  it('names the rules that suggest a fix', () => {
    const [, sentence] = /^Options .*\. (.*) suggest a fix in the editor\.$/m.exec(readme)!;
    const named = [...sentence.matchAll(/`([a-z-]+)`/g)].map(([, name]) => name);
    const metaOf = (name: string) => plugin.rules[name as keyof typeof plugin.rules].meta!;
    expect(named).toEqual(ruleNames.filter((name) => metaOf(name).hasSuggestions));
  });
});

describe('rules', () => {
  it('never fix code automatically', () => {
    for (const rule of Object.values(plugin.rules)) expect(rule.meta!.fixable).toBeUndefined();
  });
});

// Needs `npm run build`.
describe('built plugin in oxlint', () => {
  let folder: string;

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'oxlint-plugin-lucid-'));
  });
  afterAll(() => rmSync(folder, { recursive: true }));

  function lint(config: object, files: Record<string, string>): string[] {
    const configPath = join(folder, 'config.json');
    writeFileSync(configPath, JSON.stringify(config));
    const paths = Object.entries(files).map(([name, code]) => {
      writeFileSync(join(folder, name), code);
      return join(folder, name);
    });
    const oxlint = join(root, 'node_modules/oxlint/bin/oxlint');
    const { stdout, stderr } = spawnSync(
      process.execPath,
      [oxlint, '-c', configPath, '-f', 'json', ...paths],
      { encoding: 'utf8' }
    );
    if (!stdout.startsWith('{')) throw new Error(stdout + stderr);
    const { diagnostics } = JSON.parse(stdout) as { diagnostics: { code: string }[] };
    return diagnostics.map(({ code }) => code).sort();
  }

  it('loads through the recommended config', () => {
    const config = { extends: [join(root, 'configs/recommended.json')] };
    const code = 'export const sum = (a) => a.reduce((x, y) => x + y);';
    expect(lint(config, { 'a.ts': code })).toContain('lucid(reduce-initial-value)');
  });

  it('keeps no state from one file to the next', () => {
    const config = {
      categories: { correctness: 'off' },
      jsPlugins: [join(root, 'dist/index.js')],
      rules: Object.fromEntries(Object.keys(plugin.rules).map((name) => [`lucid/${name}`, 'warn'])),
    };
    const copy = 'export function f(x) {\n  const y = x + 1;\n  g(y);\n  h(y);\n}\n';
    expect(lint(config, { 'a.ts': copy, 'b.ts': copy, 'c.ts': copy })).toEqual([]);
  });
});
