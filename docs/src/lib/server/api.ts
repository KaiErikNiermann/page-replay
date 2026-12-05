/**
 * The API reference, generated from the library itself: TypeDoc's JSON
 * (`pnpm run api`, over the entry points in `typedoc.config.mjs`) for
 * functions, interfaces, constants and type aliases.
 *
 * It is read at build time; pages get plain data with HTML already
 * rendered.
 */

import {marked} from 'marked';
import type {JSONOutput} from 'typedoc';

import typedocJson from '../api/typedoc.json';
import {highlight} from '../../../highlight.ts';
import {signatureText, typeText} from './types.ts';
import {anchorFor} from '../anchors.ts';
import type {ApiEntry, ApiMember, ApiModule, ApiReference} from '../api.ts';

const project = typedocJson as unknown as JSONOutput.ProjectReflection;

if (!project.schemaVersion) {
  throw new Error('typedoc.json is not what it seems');
}

/** TypeDoc reflection kinds this page reads (typedoc's ReflectionKind). */
const Kind = {
  Variable: 32,
  Function: 64,
  Interface: 256,
  TypeAlias: 2_097_152,
} as const;

const markdown = (text: string | undefined): string =>
  text ? marked.parse(text, {async: false, gfm: true}) : '';

const commentText = (comment: JSONOutput.Comment | undefined): string =>
  (comment?.summary ?? []).map((part) => part.text).join('');

/** Markdown as both fields an entry carries: rendered and as written. */
const prose = (source: string) => ({
  description: markdown(source),
  descriptionSource: source,
});

/** A TypeDoc comment's summary, then any `@example` blocks, as prose. */
function commentProse(comment: JSONOutput.Comment | undefined) {
  const examples = (comment?.blockTags ?? [])
    .filter((tag) => tag.tag === '@example')
    .map((tag) => tag.content.map((part) => part.text).join(''));
  return prose([commentText(comment), ...examples].join('\n\n'));
}

/** A signature as both fields an entry carries: highlighted and plain. */
const code = async (source: string) => ({
  signature: await highlight(source, 'ts', {meta: 'notwoslash', copy: false}),
  signatureSource: source,
});

/**
 * The import specifier each TypeDoc module is published under, in the order
 * the page lists them (the `exports` map of the library's package.json).
 */
const SPECIFIERS: Readonly<Record<string, string>> = {
  src: '@appulsauce/page-replay',
  'src/format': '@appulsauce/page-replay/format',
  'src/recorder': '@appulsauce/page-replay/recorder',
  'src/perf-hud': '@appulsauce/page-replay/perf-hud',
};

async function interfaceMembers(
  declaration: JSONOutput.DeclarationReflection
): Promise<ApiMember[]> {
  return Promise.all(
    (declaration.children ?? []).map(async (child) => {
      const optional = child.flags.isOptional ? '?' : '';
      const readonly = child.flags.isReadonly ? 'readonly ' : '';
      // A method has signatures instead of a type: `now(): number`.
      const [method] = child.signatures ?? [];
      const type = child.type ? typeText(child.type) : 'unknown';
      return {
        name: child.name,
        anchor: anchorFor(`${declaration.name}-`, child.name),
        ...(await code(
          method
            ? `${child.name}${optional}${signatureText(method, ': ')}`
            : `${readonly}${child.name}${optional}: ${type}`
        )),
        ...commentProse(method?.comment ?? child.comment),
      };
    })
  );
}

async function entry(
  declaration: JSONOutput.DeclarationReflection
): Promise<ApiEntry | undefined> {
  const {name} = declaration;
  const source = declaration.sources?.[0]?.url;
  // The symbol's own name, case and all: `/api#createRecorder`.
  const base = {name, anchor: name, source: source ?? ''};

  switch (declaration.kind) {
    case Kind.Function: {
      const [signature] = declaration.signatures ?? [];
      if (!signature) return undefined;
      return {
        ...base,
        kind: 'function',
        ...(await code(`function ${name}${signatureText(signature, ': ')}`)),
        ...commentProse(signature.comment),
        members: [],
      };
    }
    case Kind.Variable: {
      const type = declaration.type ? typeText(declaration.type) : 'unknown';
      return {
        ...base,
        kind: 'const',
        ...(await code(`const ${name}: ${type}`)),
        ...commentProse(declaration.comment),
        members: [],
      };
    }
    case Kind.Interface: {
      const generics = declaration.typeParameters?.length
        ? `<${declaration.typeParameters
            .map((p) => p.name + (p.type ? ` extends ${typeText(p.type)}` : ''))
            .join(', ')}>`
        : '';
      return {
        ...base,
        kind: 'interface',
        ...(await code(`interface ${name}${generics}`)),
        ...commentProse(declaration.comment),
        members: await interfaceMembers(declaration),
      };
    }
    case Kind.TypeAlias: {
      const type = declaration.type ? typeText(declaration.type) : 'unknown';
      return {
        ...base,
        kind: 'type',
        ...(await code(`type ${name} = ${type}`)),
        ...commentProse(declaration.comment),
        members: [],
      };
    }
    default: {
      return undefined;
    }
  }
}

async function modules(): Promise<ApiModule[]> {
  return Promise.all(
    (project.children ?? []).map(async (module) => {
      const specifier = SPECIFIERS[module.name];
      if (!specifier) {
        throw new Error(
          `no import specifier for TypeDoc module ${module.name}`
        );
      }
      const entries = await Promise.all(
        (module.children ?? []).map((child) => entry(child))
      );
      const found = entries.filter((e): e is ApiEntry => e !== undefined);
      return {specifier, entries: found};
    })
  );
}

async function build(): Promise<ApiReference> {
  const order = Object.values(SPECIFIERS);
  const all = await modules();
  all.sort((a, b) => order.indexOf(a.specifier) - order.indexOf(b.specifier));
  return {modules: all};
}

/** The whole reference, built once per build. */
export const apiReference = (() => {
  let built: Promise<ApiReference> | undefined;
  return () => (built ??= build());
})();
