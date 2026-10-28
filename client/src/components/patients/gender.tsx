import type { TFunction } from 'i18next';
import { PersonFigure, type SegmentedOption } from '../ui';

/** The genders the forms offer (MVP v1.13: male and female only; the API still accepts `other`). */
export const GENDERS = ['male', 'female'] as const;

export type FormGender = (typeof GENDERS)[number];

/**
 * 048 (MVP v1.46 §7 `gender` row, owner decision D1): the Male / Female choice with a man / woman figure before its label
 * (the label stays the radio's name, «ذكر» / «أنثى» in Arabic) — the same figure the patient's picture shows without a photo.
 */
export const genderOptions = (t: TFunction): SegmentedOption<FormGender>[] =>
  GENDERS.map((g) => ({ value: g, label: t(`add_patient.${g}`), icon: <PersonFigure gender={g} className="h-5 w-5" /> }));
