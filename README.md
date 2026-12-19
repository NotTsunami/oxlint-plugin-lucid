# oxlint-plugin-lucid

An opinionated set of 41 rules for [oxlint](https://oxc.rs/docs/guide/usage/linter.html) that native rules do not cover. They look for real bugs, measurable slowdowns, and the kind of overcomplicated code that AI assistants like to write. This was created to be used in my codebases using oxlint to extend the default ruleset and assist in 'deslopping'.

Made for Node.js 24+, TypeScript 7.0.2+ and React 19+. Needs oxlint 1.73 or later, and 1.98 or later is recommended on Linux, as older versions can run out of memory with any JS plugin.

The name for the plugin is both inspired by the definition of lucid, as a synonym of clarity/rational, as well as the MapleStory boss, Lucid.

## Setup

```bash
npm install --save-dev oxlint-plugin-lucid
```

Extend the recommended config in `.oxlintrc.json` to turn on every rule as a warning:

```json
{
  "extends": ["./node_modules/oxlint-plugin-lucid/configs/recommended.json"]
}
```

Or choose rules yourself:

```json
{
  "jsPlugins": ["oxlint-plugin-lucid"],
  "rules": {
    "lucid/cognitive-complexity": ["error", { "max": 15 }],
    "lucid/require-effect-cleanup": "error"
  }
}
```

## Rules

Options are shown with their defaults. No rule changes code by itself. `no-context-provider`, `prefer-immediate-return`, `prefer-lazy-state-init` and `prefer-regexp-escape` suggest a fix in the editor.

### Readability

| Rule | Description |
|---|---|
| `cognitive-complexity` | Limit how hard a function is to follow (`max`: 15) |
| `expression-complexity` | Limit the number of conditional operators in one expression (`max`: 3) |
| `no-double-assertion` | Disallow `as unknown as T`, which turns type checking off |
| `no-duplicated-branches` | Disallow two branches of a conditional with the same multi-line body |
| `no-edit-comments` | Disallow comments about an edit, like "Updated to use X" or "... existing code ..." |
| `no-identical-functions` | Disallow functions with the same parameters and body (`minLines`: 5) |
| `no-inline-iife` | Disallow functions that are called on the spot in the middle of other code |
| `no-log-and-rethrow` | Disallow `catch` blocks that only log an error and throw it again |
| `no-obvious-comment` | Disallow comments that only repeat the line of code below them |
| `no-passthrough-function` | Disallow local functions that only call another one with the same arguments |
| `prefer-immediate-return` | Prefer returning a value directly over storing it in a variable first |
| `prefer-single-boolean-return` | Prefer returning a condition over an `if` that returns `true` or `false` |

### Likely bugs

| Rule | Description |
|---|---|
| `index-of-compare-to-positive-number` | Disallow `indexOf(x) > 0`, which ignores the first element |
| `no-all-duplicated-branches` | Disallow conditionals whose branches all do the same thing |
| `no-collection-size-mischeck` | Disallow `length` and `size` comparisons that are always true or always false |
| `no-element-overwrite` | Disallow replacing a collection element right after setting it |
| `no-empty-collection` | Disallow reading a collection that is always empty |
| `no-identical-expressions` | Disallow the same expression on both sides of `-`, `/`, `%`, `??` or a bitwise operator |
| `no-invariant-returns` | Disallow functions that return the same literal from every `return` |
| `no-unused-collection` | Disallow collections that are filled but never read |
| `reduce-initial-value` | Require an initial value for `reduce()`, which throws on empty arrays without one |
| `stateful-regex` | Disallow uses of `g` and `y` regular expressions that break because of `lastIndex` |

### React

| Rule | Description |
|---|---|
| `no-context-provider` | Prefer `<Context>` over `<Context.Provider>` |
| `no-forward-ref` | Disallow `forwardRef()`, as `ref` is a normal prop since React 19 |
| `no-function-component-statics` | Disallow `defaultProps` and `propTypes` on function components, which React 19 ignores |
| `no-transition-update-after-await` | Disallow setting state after `await` in a transition, which is no longer part of it |
| `no-uncached-promise-in-use` | Disallow passing `use()` a promise that is created while rendering |
| `no-useless-react-setstate` | Disallow setting React state to the value it already has |
| `prefer-lazy-state-init` | Prefer `useState(() => create())` over `useState(create())` |
| `require-effect-cleanup` | Require effects that add listeners, intervals or observers to clean them up |

### Node.js

| Rule | Description |
|---|---|
| `no-stream-pipe` | Disallow `pipe()` between Node.js streams, which ignores errors |
| `no-sync-in-async` | Disallow blocking Node.js calls inside async functions |
| `prefer-abort-signal-timeout` | Prefer `AbortSignal.timeout()` over aborting a controller from a timer |
| `prefer-regexp-escape` | Prefer `RegExp.escape()` over escaping regular expression syntax by hand |

### Performance

| Rule | Description |
|---|---|
| `hoist-intl-formatters` | Create `Intl` formatters once, not on every call |
| `no-copy-per-iteration` | Disallow growing an array or object by copying it on every iteration |
| `no-repeated-search` | Disallow searching the same list for every item of another one |
| `no-sort-for-one-item` | Disallow sorting a whole list to take its first or last item |
| `no-split-for-one-part` | Disallow splitting a whole string to take its first or last part |
| `no-url-in-try` | Prefer `URL.canParse()` and `URL.parse()` over catching errors from `new URL()` |
| `prefer-set-methods` | Prefer `union()`, `intersection()` and `difference()` over rebuilding a `Set` |

## Inspiration

Some rules are inspired by ideas from popular community plugins, including [SonarJS](https://github.com/SonarSource/SonarJS) and [e18e](https://github.com/e18e/eslint-plugin). All of them are implemented independently for this plugin.
