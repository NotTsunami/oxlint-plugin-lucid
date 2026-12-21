import { cognitiveComplexity } from './cognitive-complexity/rule.js';
import * as algorithms from './rules/algorithms.js';
import * as branches from './rules/branches.js';
import * as clarity from './rules/clarity.js';
import * as collections from './rules/collections.js';
import * as comments from './rules/comments.js';
import * as expressions from './rules/expressions.js';
import * as functions from './rules/functions.js';
import * as modern from './rules/modern.js';
import * as performance from './rules/performance.js';
import * as react from './rules/react.js';

const plugin = {
  meta: { name: 'lucid' },
  // oxlint asks the rules in this order whether they want a file, and after the first yes the
  // others skip their test of the text. See `astRequested` in rule.ts.
  rules: {
    // First, as its test passes within the first few characters of nearly every file.
    'no-identical-expressions': expressions.noIdenticalExpressions,

    'expression-complexity': clarity.expressionComplexity,
    'no-double-assertion': clarity.noDoubleAssertion,
    'no-edit-comments': comments.noEditComments,
    'no-inline-iife': clarity.noInlineIife,
    'no-log-and-rethrow': clarity.noLogAndRethrow,
    'no-obvious-comment': comments.noObviousComment,
    'no-passthrough-function': clarity.noPassthroughFunction,
    'prefer-immediate-return': clarity.preferImmediateReturn,
    'prefer-single-boolean-return': clarity.preferSingleBooleanReturn,

    'no-copy-per-iteration': algorithms.noCopyPerIteration,
    'no-repeated-search': algorithms.noRepeatedSearch,
    'no-sort-for-one-item': algorithms.noSortForOneItem,
    'no-split-for-one-part': algorithms.noSplitForOnePart,
    'no-url-in-try': algorithms.noUrlInTry,

    'hoist-intl-formatters': performance.hoistIntlFormatters,
    'no-sync-in-async': performance.noSyncInAsync,
    'prefer-set-methods': performance.preferSetMethods,

    'no-stream-pipe': modern.noStreamPipe,
    'prefer-abort-signal-timeout': modern.preferAbortSignalTimeout,
    'prefer-regexp-escape': modern.preferRegexpEscape,

    'no-context-provider': react.noContextProvider,
    'no-forward-ref': react.noForwardRef,
    'no-function-component-statics': react.noFunctionComponentStatics,
    'no-transition-update-after-await': react.noTransitionUpdateAfterAwait,
    'no-uncached-promise-in-use': react.noUncachedPromiseInUse,
    'no-useless-react-setstate': react.noUselessReactSetstate,
    'prefer-lazy-state-init': react.preferLazyStateInit,
    'require-effect-cleanup': react.requireEffectCleanup,

    'no-all-duplicated-branches': branches.noAllDuplicatedBranches,
    'no-duplicated-branches': branches.noDuplicatedBranches,

    'index-of-compare-to-positive-number': collections.indexOfCompareToPositiveNumber,
    'no-collection-size-mischeck': collections.noCollectionSizeMischeck,
    'no-element-overwrite': collections.noElementOverwrite,
    'no-empty-collection': collections.noEmptyCollection,
    'no-unused-collection': collections.noUnusedCollection,
    'reduce-initial-value': collections.reduceInitialValue,

    'stateful-regex': expressions.statefulRegex,

    'no-identical-functions': functions.noIdenticalFunctions,
    'no-invariant-returns': functions.noInvariantReturns,

    // Last, as its test reads the whole text and is the slowest. It only runs if no rule
    // before it wants the file.
    'cognitive-complexity': cognitiveComplexity,
  },
};

export default plugin;
