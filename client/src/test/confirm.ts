import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';
import i18n from '../i18n';

/** Reads the question in the app's own confirmation (`useConfirm`, #443), then answers it the way a person does. */
export const answerConfirm = async (actor: UserEvent, question: string, answer: 'confirm' | 'cancel' = 'confirm') => {
  const dialog = await screen.findByRole('dialog', { name: i18n.t('common.confirm') });
  expect(within(dialog).getByText(question)).toBeInTheDocument();
  await actor.click(within(dialog).getByRole('button', { name: i18n.t(`common.${answer}`) }));
};
