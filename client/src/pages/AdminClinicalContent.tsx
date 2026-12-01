import { BookMarked } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components/ui';
import { usePermissions } from '../hooks/usePermissions';

const editors = [
  { label: 'encounter.chief_complaint', to: '/admin/text-suggestions', permissions: ['text_suggestions:write'] },
  { label: 'encounter.findings.kind.sign', to: '/admin/clinical-catalog?kind=sign', permissions: ['clinical_catalog:read'] },
  { label: 'encounter.findings.kind.symptom', to: '/admin/clinical-catalog?kind=symptom', permissions: ['clinical_catalog:read'] },
  { label: 'encounter.findings.kind.diagnosis', to: '/admin/clinical-catalog?kind=diagnosis', permissions: ['clinical_catalog:read'] },
  { label: 'add_patient.chronic_conditions', to: '/admin/clinical-catalog?kind=chronic_condition', permissions: ['clinical_catalog:read'] },
  { label: 'add_patient.allergies', to: '/admin/clinical-catalog?kind=allergy', permissions: ['clinical_catalog:read'] },
  { label: 'nav.services', to: '/admin/services', permissions: ['services:write'] },
  { label: 'nav.drug_catalog', to: '/admin/drugs', permissions: ['drug_catalog:write'] },
  { label: 'nav.prescription_sets', to: '/admin/prescription-sets', permissions: ['drug_catalog:write'] },
  { label: 'nav.document_wording', to: '/admin/document-wording', permissions: ['visit_documents:wording'] },
];

export default function AdminClinicalContent() {
  const { t } = useTranslation();
  const { canAny } = usePermissions();

  return (
    <>
      <PageHeader title={t('nav.manage_clinical_options')} icon={<BookMarked />} />
      <ul className="grid grid-cols-1 gap-ds-3 md:grid-cols-2">
        {editors.filter(({ permissions }) => canAny(permissions)).map(({ label, to }) => (
          <li key={to}>
            <Link to={to} className="block rounded-md border border-border bg-surface p-ds-3 text-text hover:border-primary hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {t(label)}
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
