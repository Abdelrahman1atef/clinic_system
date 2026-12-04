import { lazy, Suspense } from 'react';
import { BookMarked } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import type { CatalogKind } from '../api/clinical-catalog';
import { PageHeader, Skeleton, TabPanel, Tabs } from '../components/ui';
import { usePermissions } from '../hooks/usePermissions';

const ClinicalCatalog = lazy(() => import('./AdminClinicalCatalog'));
const TextSuggestions = lazy(() => import('./AdminTextSuggestions'));
const Services = lazy(() => import('./AdminServices'));
const Drugs = lazy(() => import('./AdminDrugs'));
const PrescriptionSets = lazy(() => import('./AdminPrescriptionSets'));
const DocumentWording = lazy(() => import('./AdminDocumentWording'));

const catalogTabs: { id: CatalogKind; label: string }[] = [
  { id: 'sign', label: 'encounter.findings.kind.sign' },
  { id: 'symptom', label: 'encounter.findings.kind.symptom' },
  { id: 'diagnosis', label: 'encounter.findings.kind.diagnosis' },
  { id: 'chronic_condition', label: 'add_patient.chronic_conditions' },
  { id: 'allergy', label: 'add_patient.allergies' },
];

const editors = [
  { id: 'chief-complaint', label: 'encounter.chief_complaint', permissions: ['text_suggestions:write'], content: <TextSuggestions /> },
  ...catalogTabs.map(({ id, label }) => ({
    id, label, permissions: ['clinical_catalog:read'], content: <ClinicalCatalog fixedKind={id} />,
  })),
  { id: 'services', label: 'nav.services', permissions: ['services:write'], content: <Services /> },
  { id: 'drugs', label: 'nav.drug_catalog', permissions: ['drug_catalog:write'], content: <Drugs /> },
  { id: 'prescription-sets', label: 'nav.prescription_sets', permissions: ['drug_catalog:write'], content: <PrescriptionSets /> },
  { id: 'document-wording', label: 'nav.document_wording', permissions: ['visit_documents:wording'], content: <DocumentWording /> },
];

export default function AdminClinicalContent() {
  const { t } = useTranslation();
  const { canAny } = usePermissions();
  const [params, setParams] = useSearchParams();
  const title = t('nav.manage_clinical_options');
  const available = editors.filter(({ permissions }) => canAny(permissions));
  const active = available.find(({ id }) => id === params.get('tab')) ?? available[0];
  const tabsId = 'clinical-content';

  return (
    <div className="min-w-0">
      <PageHeader title={title} icon={<BookMarked />} />
      {active && (
        <>
          <Tabs
            id={tabsId}
            label={title}
            items={available.map(({ id, label }) => ({ id, label: t(label) }))}
            value={active.id}
            onChange={(id) => setParams({ tab: id })}
          />
          {available.map(({ id, content }) => (
            <TabPanel key={id} tabsId={tabsId} id={id} active={id === active.id} className="pt-ds-4">
              {id === active.id && <Suspense fallback={<Skeleton />}>{content}</Suspense>}
            </TabPanel>
          ))}
        </>
      )}
    </div>
  );
}
