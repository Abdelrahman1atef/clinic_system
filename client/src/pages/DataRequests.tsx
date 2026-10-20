import { FileLock2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PageHeader } from '../components/ui';

/** 034 (MVP v1.30 §25 part 4): completed in its user story (tasks.md). */
export default function DataRequests() {
  const { t } = useTranslation();
  return <PageHeader title={t('nav.data_requests')} icon={<FileLock2 />} />;
}
