import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageSquare } from 'lucide-react';
import type * as patientsApi from '../../api/patients';
import { usePermissions } from '../../hooks/usePermissions';
import { personNames } from '../../utils/names';
import { Button } from '../ui';
import { ConsentCard } from './ConsentCard';
import { MessageHistory } from './MessageHistory';
import { SendMessageDialog } from './SendMessageDialog';
import { MessagesRefreshContext, useMessagesRefresh } from './messages-refresh';

export interface MessagesTabProps {
  patient: patientsApi.Patient;
}

/**
 * 023 contracts/ui.md *Hub tab*: the patient's communication — the preferences card, *Send message* (Messages Send, an
 * active patient) and the history. Granted by Messages Read; a doctor sees the history of their own patients only.
 */
export function MessagesTab({ patient }: MessagesTabProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const [sending, setSending] = useState(false);
  const maySend = can('messages', 'send') && patient.status === 'active';
  // The hub's signal when there is one; otherwise the tab's own, shared by its dialog and its history.
  const refresh = useMessagesRefresh();

  return (
    <MessagesRefreshContext.Provider value={refresh}>
      <div className="space-y-ds-5">
        <div className="flex flex-wrap items-center justify-between gap-ds-3">
          <h2 className="text-lg font-semibold text-text">{t('messages.title')}</h2>
          {maySend && (
            <Button size="sm" onClick={() => setSending(true)}>
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              {t('messages.send_message')}
            </Button>
          )}
        </div>

        <ConsentCard patientId={patient.id} />

        <section aria-labelledby="messages-history">
          <h3 id="messages-history" className="mb-ds-2 text-md font-semibold text-text">{t('messages.history')}</h3>
          <MessageHistory patientId={patient.id} />
        </section>

        {sending && (
          <SendMessageDialog open patient={{ id: patient.id, name: personNames(patient, i18n.language).primary }} onClose={() => setSending(false)} />
        )}
      </div>
    </MessagesRefreshContext.Provider>
  );
}

export default MessagesTab;
