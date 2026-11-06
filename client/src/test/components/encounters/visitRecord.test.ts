import { describe, it, expect } from 'vitest';
import { missingForServices } from '../../../components/encounters/visitRecord';

/** v1.63.10 (MVP §9 rule 31): the page's mirror of the server's `missingForServices` - the same cases as `server/tests/encounters/record-before-services.test.ts`. */
describe('missingForServices', () => {
  it('names all three parts of an empty visit', () => {
    expect(missingForServices({ chief_complaint: null, diagnoses: [] })).toEqual(['complaint', 'signs_symptoms', 'diagnosis']);
  });

  it('is complete with a complaint, a sign and a diagnosis (spaces around the complaint do not matter)', () => {
    expect(missingForServices({ chief_complaint: ' pain ', diagnoses: [{ kind: 'sign' }, { kind: 'diagnosis' }] })).toEqual([]);
    expect(missingForServices({ chief_complaint: 'x', diagnoses: [{ kind: 'symptom' }, { kind: 'diagnosis' }] })).toEqual([]);
  });

  it('does not count a blank complaint, and a chronic condition is not a diagnosis', () => {
    expect(missingForServices({ chief_complaint: '   ', diagnoses: [{ kind: 'sign' }, { kind: 'chronic_condition' }] })).toEqual(['complaint', 'diagnosis']);
    expect(missingForServices({ chief_complaint: 'x', diagnoses: [{ kind: 'chronic_condition' }, { kind: 'symptom' }] })).toEqual(['diagnosis']);
  });
});
