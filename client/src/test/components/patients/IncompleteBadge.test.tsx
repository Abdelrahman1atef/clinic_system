import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { IncompleteBadge } from '../../../components/patients/IncompleteBadge';
import { switchLanguage, t } from '../../setup';

describe('<IncompleteBadge>', () => {
  it('renders nothing for a complete patient', () => {
    render(<IncompleteBadge patient={{ date_of_birth: '1990-01-01', gender: 'male' }} />);
    expect(screen.queryByText(t('patients.incomplete'))).toBeNull();
  });

  it('renders the badge when date of birth is missing', () => {
    render(<IncompleteBadge patient={{ date_of_birth: null, gender: 'male' }} />);
    expect(screen.getByText(t('patients.incomplete'))).toBeInTheDocument();
  });

  it('renders the badge when gender is missing', () => {
    render(<IncompleteBadge patient={{ date_of_birth: '1990-01-01', gender: null }} />);
    expect(screen.getByText(t('patients.incomplete'))).toBeInTheDocument();
  });

  it('lists the missing fields in the tooltip', () => {
    render(<IncompleteBadge patient={{ date_of_birth: null, gender: null }} />);
    expect(screen.getByText(t('patients.incomplete'))).toHaveAttribute('title', `${t('add_patient.dob')}, ${t('add_patient.gender')}`);
  });

  it('trusts details_incomplete when the fields themselves are not carried (the Today board card)', () => {
    render(<IncompleteBadge patient={{ details_incomplete: true }} />);
    expect(screen.getByText(t('patients.incomplete'))).toBeInTheDocument();
  });

  it('renders nothing when details_incomplete is false, even without the fields', () => {
    render(<IncompleteBadge patient={{ details_incomplete: false }} />);
    expect(screen.queryByText(t('patients.incomplete'))).toBeNull();
  });

  // Live walk 2026-10-20: *Book follow-up* hands the booking dialog a patient with name and number only — a complete
  // patient was marked *Incomplete* because the two fields were simply not carried.
  it('renders nothing when neither the flag nor the fields are carried (unknown is not incomplete)', () => {
    render(<IncompleteBadge patient={{ id: 'p1', first_name: 'Yousef' } as never} />);
    expect(screen.queryByText(t('patients.incomplete'))).toBeNull();
  });

  it('is written in Arabic', async () => {
    await switchLanguage('ar');
    render(<IncompleteBadge patient={{ date_of_birth: null, gender: null }} />);
    expect(screen.getByText(t('patients.incomplete', undefined))).toBeInTheDocument();
  });
});
