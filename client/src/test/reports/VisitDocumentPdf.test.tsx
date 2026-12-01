// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Font } from '@react-pdf/renderer';
import { beforeAll, describe, expect, it } from 'vitest';
import api from '../../api/client';
import { visitDocumentsApi } from '../../api/visit-documents';
import { detailedReportPdf, medicalReportPdf, reviewNoticePdf } from '../../components/visit-documents/print';
import { FONT_FAMILY, registerReportFonts } from '../../reports/fonts';
import { switchLanguage } from '../setup';
import { detailedReport, medicalDocument, reviewNotice } from './visitDocumentFixtures';

const signature = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC';

describe('visit document PDF generation', () => {
  beforeAll(async () => {
    // Load the shipped fonts directly so the renderer can run without a Vite server.
    registerReportFonts();
    const { sources } = Font.getRegisteredFonts()[FONT_FAMILY];
    await Promise.all(sources.map(async (source) => {
      const file = await readFile(resolve('public', source.src.slice(1)));
      source.src = `data:font/ttf;base64,${file.toString('base64')}`;
    }));
  });

  it.each(['en', 'ar'] as const)('generates the selected bilingual rest template in %s', async (language) => {
    await switchLanguage(language);
    const base = medicalDocument();
    const blob = await medicalReportPdf({
      ...base,
      kind: 'medical_rest_recommendation',
      number: 'RR-2026-00001',
      rest_start: '2026-11-19',
      rest_end: '2026-11-20',
      rest_letterhead: { clinic: base.letterhead.clinic, branch: base.letterhead.branch, patient_name: base.patient.name, patient_name_ar: base.patient.name_ar ?? base.patient.name },
      rest_template: {
        id: 'SA_MEDICAL_REST_PATIENT_COPY_V1', country: 'SA', document_type: 'medical_rest_recommendation', layout: 'compact',
        title_en: 'Saudi Arabia · Patient copy', title_ar: 'السعودية · نسخة المريض',
        purpose_en: 'Patient handover.', purpose_ar: 'نسخة المريض.', required_fields_en: [], required_fields_ar: [],
        use_notes_en: 'Not statutory.', use_notes_ar: 'ليست قانونية.', wording_en: 'This patient copy records the recommendation.', wording_ar: 'تسجل نسخة المريض التوصية.',
        disclaimer_en: 'This document does not grant statutory sick leave.', disclaimer_ar: 'هذه الوثيقة لا تمنح إجازة مرضية قانونية.',
        sections: { patient: true, recommendation_period: true, treating_clinician: true },
      },
      body_ar: null,
      body_en: null,
      fixed_line: { en: 'This document does not grant statutory sick leave.', ar: 'هذه الوثيقة لا تمنح إجازة مرضية قانونية.' },
    }, false);
    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBeGreaterThan(1000);
  });

  it.each(['en', 'ar'] as const)('turns document API responses into three PDF files in %s', async (language) => {
    await switchLanguage(language);
    const payloads = new Map<string, unknown>([
      ['/encounters/e1/visit-documents/review-notice', reviewNotice()],
      ['/visit-documents/vd1', medicalDocument({ provider_assets: { signature, stamp: null } })],
      ['/encounters/e1/detailed-report', detailedReport()],
    ]);
    const previousAdapter = api.defaults.adapter;
    api.defaults.adapter = async (config) => ({
      data: { status: 'success', data: payloads.get(config.url ?? '') },
      status: 200, statusText: 'OK', headers: {}, config,
    });
    try {
      const notice = await visitDocumentsApi.reviewNotice('e1');
      const medical = await visitDocumentsApi.get('vd1');
      const detailed = await visitDocumentsApi.detailedReport('e1');
      const blobs = await Promise.all([
        reviewNoticePdf(notice, 'p1'), medicalReportPdf(medical, false), detailedReportPdf(detailed, 'p1', []),
      ]);
      for (const blob of blobs) {
        expect(blob.type).toBe('application/pdf');
        expect(blob.size).toBeGreaterThan(1000);
      }
    } finally {
      api.defaults.adapter = previousAdapter;
    }
  });
});
