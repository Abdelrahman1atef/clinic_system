import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { useConfirm } from '../../hooks/useConfirm';
import { answerConfirm } from '../confirm';
import { switchLanguage } from '../setup';

const Page = ({ onAnswer }: { onAnswer: (answer: boolean) => void }) => {
  const { confirm, confirmDialog } = useConfirm();
  return <>
    <button type="button" onClick={async () => onAnswer(await confirm('Send it?'))}>Send</button>
    {confirmDialog}
  </>;
};
const ask = async () => {
  const onAnswer = vi.fn();
  const actor = userEvent.setup();
  const view = render(<Page onAnswer={onAnswer} />);
  await actor.click(screen.getByRole('button', { name: 'Send' }));
  return { onAnswer, actor, ...view };
};

it('says nothing until the person answers, then says yes and closes', async () => {
  await switchLanguage('en');
  const { onAnswer, actor } = await ask();
  expect(onAnswer).not.toHaveBeenCalled();
  await answerConfirm(actor, 'Send it?');
  expect(onAnswer.mock.calls).toEqual([[true]]);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it.each(['Cancel', 'Close'])('takes %s as a no', async (name) => {
  await switchLanguage('en');
  const { onAnswer, actor } = await ask();
  await actor.click(screen.getByRole('button', { name }));
  expect(onAnswer.mock.calls).toEqual([[false]]);
});

it('answers a double press of Confirm once', async () => {
  await switchLanguage('en');
  const { onAnswer } = await ask();
  const button = screen.getByRole('button', { name: 'Confirm' });
  // Two presses before React has drawn the closed dialog, which is what a fast double click is.
  fireEvent.click(button);
  fireEvent.click(button);
  await vi.waitFor(() => expect(onAnswer).toHaveBeenCalled());
  expect(onAnswer.mock.calls).toEqual([[true]]);
});

it('answers nothing when the page goes away with the question open', async () => {
  await switchLanguage('en');
  const { onAnswer, unmount } = await ask();
  unmount();
  await Promise.resolve();
  expect(onAnswer).not.toHaveBeenCalled();
});

it('asks in the language of the screen', async () => {
  await switchLanguage('ar');
  await ask();
  expect(await screen.findByRole('button', { name: 'إلغاء' })).toBeInTheDocument();
});
