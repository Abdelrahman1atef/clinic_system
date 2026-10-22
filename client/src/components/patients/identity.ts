import type { NationalIdType } from '../../api/patients';

/**
 * 037 (MVP v1.33 §7 rule 13; owner decision D3): the documents a patient's ID number comes from, in the order the forms offer
 * them. Kept out of the API module so a test that mocks the API still renders the choice.
 */
export const NATIONAL_ID_TYPES: readonly NationalIdType[] = ['national_id', 'iqama', 'passport', 'border_number'];
