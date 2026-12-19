import type { ESTree } from '@oxlint/plugins';
import {
  enclosingFunction,
  findBinding,
  findNode,
  type FunctionNode,
  isFunction,
  isIdentifier,
  methodName,
  type Node,
  propertyName,
  resolve,
} from '../ast.js';
import { Imports } from '../imports.js';
import { PerFile, rule } from '../rule.js';

function isUseState(node: Node | null): node is ESTree.CallExpression {
  if (node?.type !== 'CallExpression') return false;
  return isIdentifier(node.callee, 'useState') || propertyName(node.callee) === 'useState';
}

/** Names of state variables by the name of their setter. */
class StateSetters {
  private readonly states = new PerFile<string, Set<string>>();

  add(node: ESTree.VariableDeclarator): void {
    if (node.id.type !== 'ArrayPattern' || !isUseState(node.init)) return;
    const [state, setter] = node.id.elements as (Node | null)[];
    if (setter?.type !== 'Identifier') return;
    const names = this.states.map.get(setter.name) ?? new Set();
    if (state?.type === 'Identifier') names.add(state.name);
    this.states.map.set(setter.name, names);
  }

  has(setter: string): boolean {
    return this.states.map.has(setter);
  }

  matches(setter: string, state: string): boolean {
    return this.states.map.get(setter)?.has(state) ?? false;
  }

  reset(): void {
    this.states.reset();
  }
}

export const noUselessReactSetstate = rule({
  description: 'Disallow setting React state to the value it already has',
  type: 'problem',
  needle: /\buseState\b/,
  create(context) {
    const setters = new StateSetters();
    return {
      VariableDeclarator: (node) => setters.add(node),
      CallExpression(node) {
        const { callee } = node;
        if (callee.type !== 'Identifier' || node.arguments.length !== 1) return;
        const value = node.arguments[0] as Node;
        if (value.type !== 'Identifier' || !setters.matches(callee.name, value.name)) return;
        // A parameter or local variable can have the same name as the state or its setter.
        const declaration = resolve(context, callee)?.defs[0]?.node as Node | undefined;
        if (declaration?.type !== 'VariableDeclarator' || !isUseState(declaration.init)) return;
        if ((resolve(context, value)?.defs[0]?.node as Node | undefined) !== declaration) return;
        // After another update in the same handler, this puts the earlier value back.
        const isEarlierUpdate = (part: Node): boolean =>
          part.type === 'CallExpression' &&
          part.range[0] < node.range[0] &&
          isIdentifier(part.callee, callee.name);
        const component = enclosingFunction(declaration);
        const keys = context.sourceCode.visitorKeys;
        for (let fn = enclosingFunction(node); fn && fn !== component; fn = enclosingFunction(fn)) {
          if (findNode(keys, fn, isEarlierUpdate)) return;
        }
        context.report({
          node,
          message: `\`${value.name}\` is already the current state, so React does not render again. If it was changed in place, pass a changed copy instead.`,
        });
      },
      after: () => setters.reset(),
    };
  },
});

export const noForwardRef = rule({
  description: 'Disallow `forwardRef()`, as `ref` is a normal prop since React 19',
  needle: /\bforwardRef\b/,
  create(context) {
    const imports = new Imports();
    return {
      ImportDeclaration: (node) => imports.add(node),
      CallExpression(node) {
        if (!imports.isFrom(node.callee, 'react', 'forwardRef')) return;
        context.report({
          node: node.callee,
          message: 'Take `ref` from the props instead. React 19 passes it like any other prop.',
        });
      },
      after: () => imports.reset(),
    };
  },
});

export const noContextProvider = rule({
  description: 'Prefer `<Context>` over `<Context.Provider>`',
  hasSuggestions: true,
  needle: /\.Provider\b/,
  create(context) {
    /** Contexts created in this file. Component libraries have a `.Provider` as well. */
    const contexts = new PerFile<string, true>();
    return {
      VariableDeclarator({ id, init }) {
        if (id.type !== 'Identifier' || init?.type !== 'CallExpression') return;
        const name = init.callee.type === 'Identifier' ? init.callee.name : propertyName(init.callee);
        if (name === 'createContext') contexts.map.set(id.name, true);
      },
      JSXElement(node) {
        const { name } = node.openingElement;
        if (name.type !== 'JSXMemberExpression' || name.property.name !== 'Provider') return;
        if (name.object.type !== 'JSXIdentifier') return;
        const object = name.object.name;
        if (!contexts.map.has(object) && !object.endsWith('Context')) return;
        const tags = [name, node.closingElement?.name].filter((tag) => tag !== undefined);
        context.report({
          node: name,
          message: `Render \`<${object}>\` directly. React 19 made \`.Provider\` unnecessary.`,
          suggest: [
            {
              desc: `Render \`<${object}>\``,
              fix: (fixer) => tags.map((tag) => fixer.replaceText(tag as Node, object)),
            },
          ],
        });
      },
      after: () => contexts.reset(),
    };
  },
});

export const noFunctionComponentStatics = rule({
  description: 'Disallow `defaultProps` and `propTypes` on function components, which React 19 ignores',
  type: 'problem',
  needle: /\.(?:defaultProps|propTypes)\b/,
  create: (context) => ({
    AssignmentExpression(node) {
      const name = propertyName(node.left as Node);
      if (name !== 'defaultProps' && name !== 'propTypes') return;
      const component = (node.left as ESTree.MemberExpression).object as Node;
      if (component.type !== 'Identifier') return;
      let definition = resolve(context, component)?.defs[0]?.node as Node | null | undefined;
      if (definition?.type === 'VariableDeclarator') definition = definition.init;
      if (!definition || !isFunction(definition)) return;
      context.report({
        node,
        message:
          name === 'defaultProps'
            ? 'React 19 ignores `defaultProps` on function components. Use default values in the parameters.'
            : 'React 19 ignores `propTypes`. Use TypeScript types instead.',
      });
    },
  }),
});

/** Like `findNode`, but stays out of nested functions, which run at another time. */
function findOwn(
  keys: Readonly<Record<string, readonly string[]>>,
  fn: FunctionNode,
  test: (node: Node) => boolean
): Node | null {
  return fn.body ? findNode(keys, fn.body as Node, test, isFunction) : null;
}

const LASTING_OBJECTS = new Set([
  'EventSource',
  'IntersectionObserver',
  'MutationObserver',
  'ResizeObserver',
  'WebSocket',
]);

/** Whether a listener is added to an object that the same function creates, like `new Image()`. */
function isOnOwnObject(call: ESTree.CallExpression): boolean {
  let target = call.callee as Node;
  while (target.type === 'MemberExpression') target = target.object;
  const declaration = target.type === 'Identifier' ? findBinding(target)?.declaration : null;
  if (declaration?.type !== 'VariableDeclarator' || !declaration.init) return false;
  if (enclosingFunction(declaration) !== enclosingFunction(call)) return false;
  const { init } = declaration;
  return (
    (init.type === 'NewExpression' && lastingWork(init) === null) ||
    (init.type === 'CallExpression' && methodName(init) === 'createElement')
  );
}

/** What an effect starts that goes on until something stops it. */
function lastingWork(node: Node): string | null {
  if (node.type === 'NewExpression') {
    const { callee } = node;
    return callee.type === 'Identifier' && LASTING_OBJECTS.has(callee.name) ? callee.name : null;
  }
  if (node.type !== 'CallExpression') return null;
  const { callee } = node;
  const name = callee.type === 'Identifier' ? callee.name : propertyName(callee);
  if (name === 'setInterval') return name;
  if (name !== 'addEventListener') return null;
  // `once` and `signal` remove the listener without a cleanup function.
  const options = node.arguments[2] as Node | undefined;
  if (options && options.type !== 'Literal') return null;
  return isOnOwnObject(node) ? null : name;
}

export const requireEffectCleanup = rule({
  description: 'Require effects that add listeners, intervals or observers to clean them up',
  type: 'problem',
  needle: /\buse(?:Layout|Insertion)?Effect\b/,
  create(context) {
    const imports = new Imports();
    return {
      ImportDeclaration: (node) => imports.add(node),
      CallExpression(node) {
        const { callee } = node;
        if (!imports.isFrom(callee, 'react', 'useEffect', 'useLayoutEffect', 'useInsertionEffect')) {
          return;
        }
        const effect = node.arguments[0] as Node | undefined;
        if (!effect || !isFunction(effect) || effect.body?.type !== 'BlockStatement') return;
        const { text, visitorKeys } = context.sourceCode;
        const work = findOwn(visitorKeys, effect, (part) => lastingWork(part) !== null);
        if (!work) return;
        const cleansUp = findOwn(
          visitorKeys,
          effect,
          (part) => part.type === 'ReturnStatement' && part.argument !== null
        );
        // Work can also stop itself, like an interval that ends after a number of steps.
        const source = text.slice(effect.range[0], effect.range[1]);
        if (cleansUp || /\b(?:clearInterval|removeEventListener|disconnect|close)\b/.test(source)) {
          return;
        }
        context.report({
          node: work,
          message: `Return a function that stops this \`${lastingWork(work)}\`. Without one, another is added each time the effect runs.`,
        });
      },
      after: () => imports.reset(),
    };
  },
});

/** Whether an expression creates a new promise each time it is evaluated. */
function createsPromise(node: Node | undefined): boolean {
  if (node?.type === 'NewExpression') return isIdentifier(node.callee, 'Promise');
  if (node?.type !== 'CallExpression') return false;
  if (isIdentifier(node.callee, 'fetch') || isFunction(node.callee as Node)) return true;
  if (node.callee.type !== 'MemberExpression') return false;
  return isIdentifier(node.callee.object, 'Promise') || methodName(node) === 'then';
}

export const noUncachedPromiseInUse = rule({
  description: 'Disallow passing `use()` a promise that is created while rendering',
  type: 'problem',
  needle: /\buse\b/,
  create(context) {
    const imports = new Imports();
    return {
      ImportDeclaration: (node) => imports.add(node),
      CallExpression(node) {
        if (!imports.isFrom(node.callee, 'react', 'use')) return;
        const promise = node.arguments[0] as Node | undefined;
        if (!createsPromise(promise)) return;
        context.report({
          node: promise!,
          message:
            'Each render creates a new promise here, so the component suspends again every time. Create it outside, in a parent or in a cache.',
        });
      },
      after: () => imports.reset(),
    };
  },
});

export const noTransitionUpdateAfterAwait = rule({
  description: 'Disallow setting state after `await` in a transition, which is no longer part of it',
  type: 'problem',
  needle: /\b(?:start|use)Transition\b/,
  create(context) {
    const imports = new Imports();
    const setters = new StateSetters();
    const starters = new PerFile<string, true>();
    return {
      ImportDeclaration: (node) => imports.add(node),
      VariableDeclarator(node) {
        setters.add(node);
        const { id, init } = node;
        if (id.type !== 'ArrayPattern' || init?.type !== 'CallExpression') return;
        const start = id.elements[1] as Node | null | undefined;
        if (start?.type === 'Identifier' && imports.isFrom(init.callee, 'react', 'useTransition')) {
          starters.map.set(start.name, true);
        }
      },
      CallExpression(node) {
        const { callee } = node;
        const isStart =
          (callee.type === 'Identifier' && starters.map.has(callee.name)) ||
          imports.isFrom(callee, 'react', 'startTransition');
        const action = node.arguments[0] as Node | undefined;
        if (!isStart || !action || !isFunction(action) || !action.async) return;
        const keys = context.sourceCode.visitorKeys;
        const pause = findOwn(keys, action, (part) => part.type === 'AwaitExpression');
        if (!pause) return;
        const update = findOwn(
          keys,
          action,
          (part) =>
            part.type === 'CallExpression' &&
            part.callee.type === 'Identifier' &&
            setters.has(part.callee.name) &&
            // An await in the argument itself also comes first.
            part.range[1] > pause.range[1]
        );
        if (!update) return;
        context.report({
          node: update,
          message:
            'React does not treat updates after `await` as part of the transition. Wrap this one in another `startTransition()`.',
        });
      },
      after() {
        imports.reset();
        setters.reset();
        starters.reset();
      },
    };
  },
});

const CHEAP_CALLS = new Set(['Boolean', 'Number', 'String', 'BigInt', 'Symbol']);

export const preferLazyStateInit = rule({
  description: 'Prefer `useState(() => create())` over `useState(create())`',
  hasSuggestions: true,
  needle: /\buseState\b/,
  create: (context) => ({
    CallExpression(node) {
      if (!isUseState(node)) return;
      const value = node.arguments[0] as Node | undefined;
      if (value?.type !== 'CallExpression' && value?.type !== 'NewExpression') return;
      const { callee } = value;
      const name = callee.type === 'Identifier' ? callee.name : propertyName(callee as Node);
      // Hooks have to run on every render.
      if (name && (CHEAP_CALLS.has(name) || /^use(?![a-z])/.test(name))) return;
      const isAsync = findNode(
        context.sourceCode.visitorKeys,
        value,
        (part) => part.type === 'AwaitExpression'
      );
      if (isAsync) return;
      context.report({
        node: value,
        message: 'This runs on every render, but only the first result is used. Pass a function.',
        suggest: [{ desc: 'Pass a function', fix: (fixer) => fixer.insertTextBefore(value, '() => ') }],
      });
    },
  }),
});
