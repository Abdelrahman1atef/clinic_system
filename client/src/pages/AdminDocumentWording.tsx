import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText } from 'lucide-react';
import { isApiError } from '../api/client';
import { visitDocumentsApi, type VisitDocumentTemplate } from '../api/visit-documents';
import { usePermissions } from '../hooks/usePermissions';
import { WordingCard } from '../components/visit-documents/WordingCard';
import { Alert, PageHeader, Skeleton } from '../components/ui';

const KINDS = ['medical_report', 'review_notice'] as const;

/**
 * v1.63.14 (MVP §29 VD7, VD8): Administration > *Document wording* - the clinic's two templates (medical report, review notice), edited in both languages with a live preview
 * (Visit Documents Wording: Owner, Admin) and confirmed by the Owner (Visit Documents Confirm). The sick leave is not offered: it waits for counsel.
 */
export default function AdminDocumentWording() {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const [templates, setTemplates] = useState<VisitDocumentTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    visitDocumentsApi
      .templates()
      .then((list) => live && setTemplates(list))
      .catch((err: unknown) => live && setError(isApiError(err) ? err.message : t('errors.unexpected')));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const replace = (next: VisitDocumentTemplate) => setTemplates((list) => list && list.map((tpl) => (tpl.kind === next.kind ? next : tpl)));

  return (
    <div>
      <PageHeader title={t('visitDocuments.wording.title')} icon={<FileText />} subtitle={t('visitDocuments.wording.subtitle')} />
      <Alert variant="info" className="mb-ds-4">
        <p>{t('visitDocuments.wording.counsel_notice')}</p>
        <p className="mt-ds-1">{t('visitDocuments.wording.no_sick_leave')}</p>
      </Alert>
      {error && <Alert variant="error" className="mb-ds-4">{error}</Alert>}
      {!templates && !error && (
        <div>
          <span className="sr-only">{t('common.loading')}</span>
          <Skeleton variant="block" />
        </div>
      )}
      {templates && (
        <div className="space-y-ds-5">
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
