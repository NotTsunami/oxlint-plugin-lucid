const TOKENS =
  /\b(?:if|for|while|switch|catch|else|class|function)\b|\b(?:break|continue)[ \t]+[\w$]|=>|&&|\|\||\?|\)\s*[:{/]/g;

/**
 * Whether any function in `text` could score above `max`, from counting tokens alone.
 *
 * This is an upper bound. It assumes every branch in the file is in one function and nested as
 * deeply as possible, and it counts tokens inside strings and comments too. Files it rejects are
 * therefore certain to be fine, and oxlint never has to build a JS syntax tree for them.
 */
export function mayExceed(text: string, max: number): boolean {
  let structures = 0; // Cost 1 + their nesting level.
  let flat = 1; // Cost 1 each. Starts at 1 for recursion.
  let scopes = 0; // Nested functions and methods, which add nesting.

  TOKENS.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKENS.exec(text))) {
    switch (match[0]) {
      case 'if':
      case 'for':
      case 'while':
      case 'switch':
      case 'catch':
      case '?':
        structures++;
        break;
      case '=>':
      case 'class':
      case 'function':
        scopes++;
        break;
      default:
        if (match[0][0] === ')') scopes++;
        else flat++;
    }
    if (flat + (structures * (structures + 1)) / 2 + structures * scopes > max) return true;
  }
  return false;
}
