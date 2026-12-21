import type { Comment } from '@oxlint/plugins';
import { rule } from '../rule.js';

const HAS_COMMENT = /\/\/|\/\*/;

/** Comments that talk to whoever asked for a change, not to whoever reads the code later. */
const EDIT_COMMENTS = [
  // "... existing code ...", "rest of the component stays the same"
  /^(?:\.{3}|…)\s*(?:\(?)(?:existing|rest|remaining|other|previous|same|keep)\b/i,
  /\b(?:rest|remainder) of (?:the |your )?\w+ (?:stays|remains|is|goes)?\s*(?:the same|unchanged|here)\b/i,
  // "NEW: ...", "Changed: ..."
  /^(?:new|added|changed|updated|modified|removed|fixed)\s*:/i,
  // "Updated to use the new API", "Removed the old handler"
  /^(?:changed|converted|moved|refactored|switched|updated) (?:to|from)\b/i,
  /^(?:added|removed|replaced) (?:the |this )?(?:old|new|unused|missing|previous|unnecessary)\b/i,
  /\b(?:as|per) (?:you )?(?:requested|your (?:request|instructions))\b/i,
  // "In a real application, ...", "your logic here"
  /\bin a (?:real|real-world|production) (?:app|application|implementation|project|scenario|system)\b/i,
  /\byour (?:code|logic|implementation) (?:goes )?here\b/i,
  /\bfor (?:demonstration|demo|illustration) purposes\b/i,
];

/** One pass over a comment for all of them is faster than nine. */
const EDIT_COMMENT = new RegExp(EDIT_COMMENTS.map(({ source }) => `(?:${source})`).join('|'), 'i');

/** Text of a comment without `*` line starts. */
function textOf({ value }: Comment): string {
  return (value.includes('*') ? value.replace(/^\s*\*+/gm, '') : value).trim();
}

export const noEditComments = rule({
  description: 'Disallow comments about an edit, like "Updated to use X" or "... existing code ..."',
  needle: HAS_COMMENT,
  create: (context) => ({
    Program() {
      for (const comment of context.sourceCode.getAllComments()) {
        if (!EDIT_COMMENT.test(textOf(comment))) continue;
        context.report({
          node: comment,
          message:
            'This describes a change or a gap, which means nothing to a later reader. Say what the code does now, or remove it.',
        });
      }
    },
  }),
});

const FILLER = new Set(
  'a an all and any are as at be by each for from if in into is it its new of on or our that the then this to up we when whether with'.split(
    ' '
  )
);

/** Ways to say in words what a piece of syntax does. */
const SPOKEN_SYNTAX: [RegExp, string][] = [
  [/^import\b/, 'import'],
  [/^(?:export\s+)?(?:const|let|var)\b/, 'create declare define get initialize set setup store variable constant'],
  [/\breturn\b/, 'return'],
  [/\bthrow\b/, 'throw raise error'],
  [/\bif\s*\(/, 'check verify ensure validate'],
  [/\b(?:for|while)\s*\(|\.(?:forEach|map)\(/, 'iterate loop through over'],
  [/\bnew\b/, 'create instantiate instance'],
  [/\bawait\b/, 'await wait'],
  [/\bfunction\b|=>/, 'define create function helper'],
  [/\bclass\b/, 'define class'],
  [/\binterface\b|\btype\b/, 'define type interface'],
  [/\+\+|\+=/, 'add increase increment'],
  [/--|-=/, 'decrease decrement subtract'],
  [/[^=!<>]=[^=>]/, 'assign set update'],
  [/\w\(/, 'call execute invoke run'],
  [/\buse[A-Z]\w*\(/, 'hook use'],
];

/** Rough stem, so that "returns", "returning" and "return" are the same word. */
const stem = (word: string): string => word.replace(/(?:ing|ed|es|s|e)$/, '');

const wordsIn = (text: string): string[] =>
  text
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .match(/[a-z]+/g) ?? [];

/** Whether every word of a comment is already in the line of code below it. */
function restates(comment: string, code: string): boolean {
  const words = wordsIn(comment).filter((word) => !FILLER.has(word));
  if (words.length < 2) return false;
  const known = new Set(wordsIn(code).map(stem));
  for (const [syntax, spoken] of SPOKEN_SYNTAX) {
    if (syntax.test(code)) for (const word of spoken.split(' ')) known.add(stem(word));
  }
  return words.every((word) => known.has(stem(word)));
}

const MAX_WORDS = 8;

/** Narration starts with what the code does. `// Dialog state` is a heading for what follows. */
const NARRATION =
  /^(?:add|assign|await|call|check|create|declare|decrement|define|ensure|execute|export|fetch|find|get|handle|import|increment|initiali[sz]e|invoke|iterate|load|log|loop|map|parse|print|remove|render|reset|return|run|save|send|set|setup|sort|start|stop|store|throw|update|use|validate|verify|wait)(?:s|es|ing)?\b/i;

export const noObviousComment = rule({
  description: 'Disallow comments that only repeat the line of code below them',
  needle: /\/\//,
  create: (context) => ({
    Program() {
      const comments = context.sourceCode.getAllComments();
      for (const [i, comment] of comments.entries()) {
        if (comment.type !== 'Line') continue;
        const text = comment.value.trim();
        if (!NARRATION.test(text)) continue;
        // Numbers, names in quotes and links tell more than the code does.
        if (!/^[A-Za-z][\w\s,.'-]*$/.test(text) || text.split(/\s+/).length > MAX_WORDS) continue;
        // The tests of the text come first, as few comments pass them. Reading `lines` or `loc`
        // makes oxlint split the whole file into lines.
        const { lines } = context.sourceCode;
        const { line, column } = comment.loc.start;
        // Only comments on a line of their own, and not part of a longer text.
        if (lines[line - 1].slice(0, column).trim() !== '') continue;
        if (comments[i - 1]?.loc.end.line === line - 1) continue;
        if (comments[i + 1]?.loc.start.line === line + 1) continue;
        const code = lines[line]?.trim();
        if (!code || !restates(text, code)) continue;
        context.report({
          node: comment,
          message:
            'The next line already says this. Remove the comment, or explain why the code is needed.',
        });
      }
    },
  }),
});
