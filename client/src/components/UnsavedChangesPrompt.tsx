import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard';
import { Button, Modal } from './ui';

export interface UnsavedChangesPromptProps {
  /** Unsaved work exists — arm the guard. */
  when: boolean;
  bypassRef?: RefObject<boolean>;
  title?: string;
  message?: string;
}

/** "Leave without saving?" — shown when navigation is blocked by `useUnsavedChangesGuard` (013 R1). */
export default function UnsavedChangesPrompt({ when, bypassRef, title, message }: UnsavedChangesPromptProps) {
  const { t } = useTranslation();
  const blocker = useUnsavedChangesGuard(when, bypassRef);
  const blocked = blocker.state === 'blocked';

  return (
    <Modal
      open={blocked}
      size="sm"
      onClose={() => blocker.reset?.()}
      title={title ?? t('common.unsaved_title')}
      footer={
        <>
          <Button variant="secondary" onClick={() => blocker.reset?.()}>
            {t('common.stay')}
          </Button>
          <Button variant="danger" onClick={() => blocker.proceed?.()}>
            {t('common.leave')}
          </Button>
        </>
      }
    >
      <p className="text-md text-text-secondary">{message ?? t('common.unsaved_message')}</p>
    </Modal>
  );
}
