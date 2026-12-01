import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText } from 'lucide-react';
import { isApiError } from '../api/client';
import { visitDocumentsApi, type MedicalRestTemplateCatalog, type VisitDocumentTemplate } from '../api/visit-documents';
import { usePermissions } from '../hooks/usePermissions';
import { WordingCard } from '../components/visit-documents/WordingCard';
import { Alert, Button, PageHeader, Skeleton } from '../components/ui';

const KINDS = ['medical_report', 'review_notice'] as const;

/**
 * v1.63.14 (MVP §29 VD7, VD8): Administration > *Document wording* - the clinic's two templates (medical report, review notice), edited in both languages with a live preview
 * (Visit Documents Wording: Owner, Admin) and confirmed by the Owner (Visit Documents Confirm). The sick leave is not offered: it waits for counsel.
 */
export default function AdminDocumentWording() {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const [templates, setTemplates] = useState<VisitDocumentTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restCatalog, setRestCatalog] = useState<MedicalRestTemplateCatalog | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [restError, setRestError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    visitDocumentsApi
      .templates()
      .then((list) => live && setTemplates(list))
      .catch((err: unknown) => live && setError(isApiError(err) ? err.message : t('errors.unexpected')));
    visitDocumentsApi.medicalRestCatalog()
      .then((catalog) => live && setRestCatalog(catalog))
      .catch((err: unknown) => live && setRestError(isApiError(err) ? err.message : t('errors.unexpected')));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const replace = (next: VisitDocumentTemplate) => setTemplates((list) => list && list.map((tpl) => (tpl.kind === next.kind ? next : tpl)));
  const countries = useMemo(() => [...new Set(restCatalog?.templates.map((template) => template.country) ?? [])], [restCatalog]);
  const selectRestTemplate = async (id: string) => {
    setSelecting(true);
    setRestError(null);
    try {
      setRestCatalog(await visitDocumentsApi.selectMedicalRestTemplate(id));
    } catch (err) {
      setRestError(isApiError(err) ? err.message : t('errors.unexpected'));
    } finally {
      setSelecting(false);
    }
  };

  const arabic = i18n.language?.startsWith('ar');

  return (
    <div>
      <PageHeader title={t('visitDocuments.wording.title')} icon={<FileText />} subtitle={t('visitDocuments.wording.subtitle')} />
      <Alert variant="info" className="mb-ds-4">
        <p>{t('visitDocuments.wording.counsel_notice')}</p>
        <p className="mt-ds-1">{t('visitDocuments.wording.no_sick_leave')}</p>
      </Alert>
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {restError && <Alert variant="error" className="mb-ds-4">{restError}</Alert>}
      {restCatalog && restCatalog.templates.length === 0 && (
        <Alert variant="info" className="mb-ds-4">{t('visitDocuments.rest.no_country_template', { country: restCatalog.country ?? '—' })}</Alert>
      )}
      {!templates && !error && (
        <div>
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
        </div>
      )}
      {templates && (
        <div className="space-y-ds-5">
          {restCatalog && restCatalog.templates.length > 0 && (
            <section className="space-y-ds-3 rounded-lg border border-border p-ds-4" aria-labelledby="medical-rest-template-title">
              <div>
                <h2 id="medical-rest-template-title" className="text-lg font-semibold">{t('visitDocuments.rest.template_library')}</h2>
                <p className="mt-ds-1 text-sm text-text-secondary">{t('visitDocuments.rest.template_library_help')}</p>
              </div>
              {countries.map((country) => (
                <div key={country} className="space-y-ds-2">
                  <h3 className="font-semibold">{country === 'EG' ? t('visitDocuments.rest.country_eg') : t('visitDocuments.rest.country_sa')}</h3>
                  <h4 className="text-sm font-medium text-text-secondary">{t('visitDocuments.rest.document_type_medical_rest')}</h4>
                  {restCatalog.templates.filter((template) => template.country === country).map((template) => {
                    const title = arabic ? template.title_ar : template.title_en;
                    const purpose = arabic ? template.purpose_ar : template.purpose_en;
                    const required = arabic ? template.required_fields_ar : template.required_fields_en;
                    const useNotes = arabic ? template.use_notes_ar : template.use_notes_en;
                    const selected = restCatalog.selected_id === template.id;
                    return (
                      <article key={template.id} className="space-y-ds-2 rounded-md bg-surface-subtle p-ds-3">
                        <div className="flex flex-wrap items-start justify-between gap-ds-3">
                          <div>
                            <h4 className="font-semibold">{title}</h4>
                            <p className="mt-ds-1 text-sm">{purpose}</p>
                          </div>
                          {can('visit_documents', 'confirm') && (
                            <Button variant={selected ? 'secondary' : 'primary'} disabled={selected || selecting} isLoading={selecting && !selected} onClick={() => void selectRestTemplate(template.id)}>
                              {selected ? t('visitDocuments.rest.selected_template') : t('visitDocuments.rest.select_template')}
                            </Button>
                          )}
                        </div>
                        <p className="text-sm"><strong>{t('visitDocuments.rest.required_fields')}:</strong> {required.join(' · ')}</p>
                        <p className="text-sm text-text-secondary"><strong>{t('visitDocuments.rest.use_notes')}:</strong> {useNotes}</p>
                      </article>
                    );
                  })}
                </div>
              ))}
            </section>
          )}
          {KINDS.map((kind) => templates.find((tpl) => tpl.kind === kind))
            .filter((tpl): tpl is VisitDocumentTemplate => !!tpl)
            .map((tpl) => (
              <WordingCard key={tpl.kind} template={tpl} canConfirm={can('visit_documents', 'confirm')} onChange={replace} />
            ))}
        </div>
      )}
    </div>
  );
}
