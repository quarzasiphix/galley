/** The golden-hash cases shared by the render test and scripts/update-fixtures.ts. */
import { fileURLToPath } from 'node:url';
import { exportPdf, loadPackage } from '../src/node.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const load = (p: string) => loadPackage(root + p).pkg;

export const FIXTURE_CASES: Record<string, () => Uint8Array> = {
  'funeral-announcement:print': () => exportPdf(load('examples/funeral-announcement'), { profile: 'print' }).bytes,
  'invoice:pdf': () => exportPdf(load('examples/invoice'), { profile: 'pdf' }).bytes,
  'invoice:pdf-pl': () => exportPdf(load('examples/invoice'), { profile: 'pdf-pl' }).bytes,
  'invoice-elegant:pdf': () => exportPdf(load('examples/invoice-elegant'), { profile: 'pdf' }).bytes,
  'invoice-nekrolog:pdf': () => exportPdf(load('examples/invoice-nekrolog'), { profile: 'pdf' }).bytes,
};
