import { useState } from 'react';
import { generateDetailsPdf } from '../utils/detailsPdfGenerator';
import { generateDetailsDocx } from '../utils/detailsDocxGenerator';
import { buildReportContext } from '../utils/reportContext';

/**
 * PDF / DOCX generation for the Details panel, extracted out of the 3845-line
 * `Details.js` component.
 *
 * The two exports differ only in which generator they call and which flag they
 * toggle, so both build the same context via `buildReportContext` and then
 * dispatch. Behaviour is identical to the former inline `generatePdf` /
 * `generateDocx` in Details.js.
 *
 * `inputs` is a fresh object every render (intentional): the handlers read it by
 * closure, so they always see the latest props/state — no stale-closure trap and
 * no need for `useCallback` deps bookkeeping. Buttons recreated per render is
 * cheap; generation is a rare click.
 *
 * @param {object} inputs - the full report-context input bag (see buildReportContext).
 * @returns {{ generatePdf: Function, generateDocx: Function, pdfGenerating: boolean, docxGenerating: boolean }}
 */
export function useReportGeneration(inputs) {
  const [pdfGenerating, setPdfGenerating] = useState(false);
  const [docxGenerating, setDocxGenerating] = useState(false);

  const generatePdf = async () => {
    if (!inputs.selectedLocation) return;
    setPdfGenerating(true);
    try {
      const ctx = await buildReportContext(inputs);
      await generateDetailsPdf(ctx.generatorArgs);
    } finally {
      setPdfGenerating(false);
    }
  };

  const generateDocx = async () => {
    if (!inputs.selectedLocation) return;
    setDocxGenerating(true);
    try {
      const ctx = await buildReportContext(inputs);
      await generateDetailsDocx(ctx.generatorArgs);
    } finally {
      setDocxGenerating(false);
    }
  };

  return { generatePdf, generateDocx, pdfGenerating, docxGenerating };
}
