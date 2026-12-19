import type { ESTree } from '@oxlint/plugins';
import { type Node, propertyName } from './ast.js';
import { PerFile } from './rule.js';

interface Binding {
  source: string;
  /** Imported name, or null for a default or namespace import. */
  name: string | null;
}

/**
 * Tracks what a file imports, from its import declarations alone.
 *
 * This ignores local variables that shadow an import. That is rare, and noticing it would make
 * oxlint build the scope tree of every file.
 */
export class Imports {
  private readonly bindings = new PerFile<string, Binding>();

  add(node: ESTree.ImportDeclaration): void {
    const source = node.source.value.replace(/^node:/, '');
    for (const specifier of node.specifiers) {
      const imported = specifier.type === 'ImportSpecifier' ? (specifier.imported as Node) : null;
      this.bindings.map.set(specifier.local.name, {
        source,
        name: imported?.type === 'Identifier' ? imported.name : null,
      });
    }
  }

  /** The export `node` refers to, as `useState` or `React.useState`. */
  find(node: Node): { source: string; name: string } | null {
    if (node.type === 'Identifier') {
      const binding = this.bindings.map.get(node.name);
      return binding?.name ? { source: binding.source, name: binding.name } : null;
    }
    const name = propertyName(node);
    if (!name || node.type !== 'MemberExpression' || node.object.type !== 'Identifier') return null;
    const binding = this.bindings.map.get(node.object.name);
    return binding?.name === null ? { source: binding.source, name } : null;
  }

  isFrom(node: Node, source: string, ...names: string[]): boolean {
    const found = this.find(node);
    return found?.source === source && names.includes(found.name);
  }

  reset(): void {
    this.bindings.reset();
  }
}
