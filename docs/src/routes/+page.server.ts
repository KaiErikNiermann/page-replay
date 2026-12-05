import library from '../../../package.json';
import {highlight} from '../../highlight.ts';

/** The package's name, description and install command, read at build time. */
export async function load() {
  return {
    name: library.name,
    description: library.description,
    install: await highlight(`pnpm add -D ${library.name}`, 'sh', {
      meta: 'notwoslash',
    }),
  };
}
