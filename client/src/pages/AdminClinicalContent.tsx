import { lazy, Suspense } from 'react';
import { BookMarked } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import type { CatalogKind } from '../api/clinical-catalog';
import { usePermissions } from '../hooks/usePermissions';
import { PageHeader, Skeleton, TabPanel, Tabs } from '../components/ui';
import ContentUpdatesCard from '../components/content-updates/ContentUpdatesCard';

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
  { id: 'chief-complaint', label: 'encounter.chief_complaint', content: <TextSuggestions /> },
  ...catalogTabs.map(({ id, label }) => ({
    id, label, content: <ClinicalCatalog fixedKind={id} />,
  })),
  { id: 'services', label: 'nav.services', content: <Services /> },
  { id: 'drugs', label: 'nav.drug_catalog', content: <Drugs /> },
  { id: 'prescription-sets', label: 'nav.prescription_sets', content: <PrescriptionSets /> },
  { id: 'document-wording', label: 'nav.document_wording', content: <DocumentWording /> },
];

export default function AdminClinicalContent() {
  const { t } = useTranslation();
  const { canAny } = usePermissions();
  const [params, setParams] = useSearchParams();
  const title = t('nav.manage_clinical_options');
  const available = editors.filter(({ id }) => {
    const permission = id === 'chief-complaint' ? 'text_suggestions:write'
      : catalogTabs.some((tab) => tab.id === id) ? 'clinical_catalog:read'
        : id === 'services' ? 'services:read'
          : id === 'drugs' || id === 'prescription-sets' ? 'drug_catalog:read'
            : 'visit_documents:wording';
    return canAny([permission]);
  });
  const active = available.find(({ id }) => id === params.get('tab')) ?? available[0];
  const tabsId = 'clinical-content';

  return (
    <div className="min-w-0">
      <PageHeader title={title} icon={<BookMarked />} />
      {/* #604: what this version ships and the clinic changed too - nothing is overwritten, so it is decided here. */}
      <ContentUpdatesCard />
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
