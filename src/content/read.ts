// NODE
import fs from 'node:fs';
import path from 'node:path';
// I18N
import { defaultLocale, type Locale } from '@/src/i18n/config';
// CONTENT
import type { ListEntry } from './types';

// The tests build with a fixed copy, in tests/fixtures/content, so edits
// made in the panel do not change what they check (TEST_CONTENT=1). Both
// folders are written out: from a path the build cannot read, Next.js would
// copy the whole project, .git included, into the server function.
const contentDir = path.join(
  process.cwd(),
  process.env.TEST_CONTENT ? 'tests/fixtures/content' : 'content',
);

// A content file holds a block per language, as the panel (Decap CMS) saves
// it with the single_file structure.
type Localized<T> = Record<string, unknown> & Record<typeof defaultLocale, T>;

const isEmpty = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// What a translation leaves empty comes from English, field by field. Lists
// are translated as a whole.
function merge(base: unknown, translated: unknown): unknown {
  if (isEmpty(translated)) return base;
  if (isObject(base) && isObject(translated)) {
    const result: Record<string, unknown> = { ...base };
    for (const key of Object.keys(translated)) {
      result[key] = merge(base[key], translated[key]);
    }
    return result;
  }
  return translated;
}

const readFile = <T>(file: string) =>
  JSON.parse(fs.readFileSync(file, 'utf8')) as Localized<T>;

const localize = <T>(data: Localized<T>, locale: Locale) =>
  merge(data[defaultLocale], data[locale]) as T;

// One of the files in content/site, such as the texts of the top.
export function readSingleton<T>(name: string, locale: Locale): T {
  return localize(
    readFile<T>(path.join(contentDir, 'site', `${name}.json`)),
    locale,
  );
}

// Every entry of a folder in content/, such as the experiences, with the
// file name as its slug. An entry the panel took off the site is left out
// here, before anything reads its texts or its images. `hidden` is the same
// in every language, so the default one decides, even in a file edited by
// hand that says otherwise in a translation.
export function readCollection<T extends ListEntry>(
  name: string,
  locale: Locale,
): (T & { slug: string })[] {
  const folder = path.join(contentDir, name);
  return fs
    .readdirSync(folder)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => ({ file, data: readFile<T>(path.join(folder, file)) }))
    .filter(({ data }) => !data[defaultLocale].hidden)
    .map(({ file, data }) => ({
      ...localize(data, locale),
      slug: file.replace(/\.json$/, ''),
    }));
}
