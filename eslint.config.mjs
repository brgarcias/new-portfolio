import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';
import prettier from 'eslint-config-prettier/flat';

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  prettier,
  globalIgnores([
    '.next/**',
    'out/**',
    'playwright-report/**',
    'test-results/**',
    'next-env.d.ts',
    // Decap CMS, vendored as published.
    'public/admin/cms/**',
    // jsPDF, for the invoices, vendored as published.
    'public/admin/vendor/**',
  ]),
]);
