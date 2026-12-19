import type { Context, Rule, RuleMeta, VisitorWithHooks } from '@oxlint/plugins';

/**
 * True while some rule of this plugin is going to visit the current file.
 *
 * The expensive part of an oxlint JS plugin is not the rules. It is turning the Rust AST into
 * JS objects and walking it, and oxlint only does that when at least one rule wants the file.
 * So every rule declares a cheap text test. Once one rule has asked for the AST, testing the text
 * again for the others costs more than just letting their handlers run, so they skip it.
 */
let astRequested = false;

export interface RuleSpec {
  description: string;
  type?: RuleMeta['type'];
  /** Rules never change code by themselves. A fix is always a suggestion to accept in the editor. */
  hasSuggestions?: boolean;
  schema?: RuleMeta['schema'];
  /**
   * Whether a file can possibly contain a violation, judged from its text alone.
   * It may say yes too often, but must never say no to a file with a violation.
   */
  needle: RegExp | ((text: string, context: Context) => boolean);
  create: (context: Context) => VisitorWithHooks;
}

export function rule(spec: RuleSpec): Rule {
  const { needle, create } = spec;
  const matches =
    typeof needle === 'function' ? needle : (text: string): boolean => needle.test(text);

  return {
    meta: {
      type: spec.type ?? 'suggestion',
      docs: { description: spec.description },
      ...(spec.hasSuggestions ? { hasSuggestions: true } : {}),
      schema: spec.schema ?? [],
    },
    createOnce(context) {
      const { before, after, ...visitor } = create(context);
      return {
        ...visitor,
        before() {
          if (!astRequested && !matches(context.sourceCode.text, context)) return false;
          if (before?.() === false) return false;
          astRequested = true;
        },
        // oxlint runs this even if a rule throws, so the flag cannot leak into the next file.
        after() {
          astRequested = false;
          after?.();
        },
      };
    },
  };
}

/** First rule option as a partial options object. */
export function optionsOf<T extends object>(context: Context): Partial<T> {
  return (context.options[0] ?? {}) as Partial<T>;
}

/** Schema for a rule whose only option is `{ [name]: integer }`. */
export function integerOption(name: string, minimum: number, description: string): RuleMeta['schema'] {
  return [
    {
      type: 'object',
      properties: { [name]: { type: 'integer', minimum, description } },
      additionalProperties: false,
    },
  ];
}

/**
 * A map that lives as long as one file.
 *
 * Reusing one map with `clear()` looks cheaper but is not. V8 links the old table of a cleared map
 * to its new one, so once an old table has been promoted, every later table stays reachable from
 * it until the next full garbage collection, along with the AST nodes it holds. On a project with
 * 460 files that kept 100 MB of finished files in memory.
 */
export class PerFile<K, V> {
  map = new Map<K, V>();

  reset(): void {
    if (this.map.size > 0) this.map = new Map();
  }
}
