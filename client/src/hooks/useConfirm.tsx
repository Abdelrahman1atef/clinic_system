import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from '../components/ui';

/**
 * #443: `window.confirm` for the app's own dialog. The browser's box freezes the desktop shell while it is open and speaks
 * the operating system's language, not the clinic's.
 *
 *   const { confirm, confirmDialog } = useConfirm();
 *   if (!(await confirm(t('...')))) return;   // and render {confirmDialog} once
 *
 * The answer is given once: a second press of *Confirm* finds no question waiting. Closing the dialog is a no, and leaving
 * the page answers nothing, so nothing runs.
 */
export function useConfirm(): { confirm: (message: string) => Promise<boolean>; confirmDialog: ReactNode } {
  const { t } = useTranslation();
  const [question, setQuestion] = useState<string | null>(null);
  const waiting = useRef<((answer: boolean) => void) | null>(null);

  const answer = useCallback((value: boolean) => {
    const resolve = waiting.current;
    waiting.current = null;
    setQuestion(null);
    resolve?.(value);
  }, []);

  const confirm = useCallback((message: string) => {
    waiting.current?.(false);
    return new Promise<boolean>((resolve) => {
      waiting.current = resolve;
      setQuestion(message);
    });
  }, []);

  const confirmDialog = (
    <Modal
      open={question !== null}
      size="sm"
      onClose={() => answer(false)}
      title={t('common.confirm')}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={() => answer(false)}>{t('common.cancel')}</Button>
          <Button type="button" onClick={() => answer(true)}>{t('common.confirm')}</Button>
        </>
      }
    >
      <p className="text-md text-text-secondary">{question}</p>
    </Modal>
  );

  return { confirm, confirmDialog };
}
