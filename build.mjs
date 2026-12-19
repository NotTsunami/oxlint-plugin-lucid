// Everything goes into one file: oxlint then loads a single module instead of ~40.
import { rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2023',
});
writeFileSync(
  'dist/index.d.ts',
  `declare const plugin: {
  meta: { name: string };
  rules: Record<string, object>;
};
export default plugin;
`
);
