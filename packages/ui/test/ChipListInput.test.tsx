import { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChipListInput } from '../src';

const OPTIONS = ['Penicillin / البنسلين', 'Latex / اللاتكس', 'Nuts / المكسرات'];

function Harness({ initial = [] as string[], onValue }: { initial?: string[]; onValue?: (v: string[]) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <ChipListInput
      name="allergies"
      label="Allergies"
      value={value}
      options={OPTIONS}
      onChange={(next) => {
        setValue(next);
        onValue?.(next);
      }}
    />
  );
}

describe('<ChipListInput>', () => {
  it('offers the suggestions on focus, leaving out the ones already chosen', async () => {
    const user = userEvent.setup();
    render(<Harness initial={['Latex / اللاتكس']} />);
    await user.click(screen.getByRole('combobox', { name: 'Allergies' }));
    expect(await screen.findByRole('option', { name: /Penicillin/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /^Latex/ })).toBeNull();
  });

  it('adds a picked suggestion as a chip and removes it on click', async () => {
    const user = userEvent.setup();
    const seen: string[][] = [];
    render(<Harness onValue={(v) => seen.push(v)} />);
    await user.click(screen.getByRole('combobox', { name: 'Allergies' }));
    await user.click(await screen.findByRole('option', { name: /Nuts/ }));
    expect(screen.getByRole('button', { name: 'Remove Nuts / المكسرات' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove Nuts / المكسرات' }));
    expect(screen.queryByRole('button', { name: /Remove Nuts/ })).toBeNull();
    expect(seen).toEqual([['Nuts / المكسرات'], []]);
  });

  it('adds typed text as its own entry, without commas, and never twice', async () => {
    const user = userEvent.setup();
    const seen: string[][] = [];
    render(<Harness onValue={(v) => seen.push(v)} />);
    const box = screen.getByRole('combobox', { name: 'Allergies' });
    await user.click(box);
    await user.type(box, 'Cat, dander');
    await user.click(await screen.findByRole('option', { name: 'Add "Cat dander"' }));
    await user.click(box);
    await user.type(box, 'cat dander');
    expect(screen.queryByRole('option', { name: /Add/ })).toBeNull();
    expect(seen).toEqual([['Cat dander']]);
  });

  // Live walk 2026-10-20: an allergy typed and left in the field (Enter pressed while the list was still loading) was
  // dropped without a word when the form was saved — a medical alert lost. Leaving the field keeps what was typed.
  it('keeps text left in the field as an entry when focus moves on', async () => {
    const user = userEvent.setup();
    const seen: string[][] = [];
    render(
      <>
        <Harness onValue={(v) => seen.push(v)} />
        <button type="button">Next</button>
      </>
    );
    const box = screen.getByRole('combobox', { name: 'Allergies' });
    await user.click(box);
    await user.type(box, 'Bee, stings{Enter}');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(seen).toEqual([['Bee stings']]);
    expect(box).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Remove Bee stings' })).toBeInTheDocument();
  });

  it('adds only the picked suggestion when an option is clicked after typing', async () => {
    const user = userEvent.setup();
    const seen: string[][] = [];
    render(<Harness onValue={(v) => seen.push(v)} />);
    const box = screen.getByRole('combobox', { name: 'Allergies' });
    await user.click(box);
    await user.type(box, 'Pen');
    await user.click(await screen.findByRole('option', { name: /Penicillin/ }));
    await user.tab();
    expect(seen).toEqual([['Penicillin / البنسلين']]);
  });
});
