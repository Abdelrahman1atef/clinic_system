import { describe, it, expect } from 'vitest';
import { parseUtterance } from '../../../../components/perio/dictation/parseUtterance';

/** Spec §10 FR-070 (021 US10, research R24, T099): English and Arabic words, Western and Arabic-Indic digits,
 * minus, commands, out-of-range. */
describe('parseUtterance', () => {
  it('reads English number words 0-15', () => {
    expect(parseUtterance('three', 'en')).toEqual({ type: 'value', value: 3, negative: false });
    expect(parseUtterance('fifteen', 'en')).toEqual({ type: 'value', value: 15, negative: false });
    expect(parseUtterance('zero', 'en')).toEqual({ type: 'value', value: 0, negative: false });
  });

  it('reads Arabic number words 0-15, including the compound teens', () => {
    expect(parseUtterance('ثلاثة', 'ar')).toEqual({ type: 'value', value: 3, negative: false });
    expect(parseUtterance('خمسة عشر', 'ar')).toEqual({ type: 'value', value: 15, negative: false });
    expect(parseUtterance('صفر', 'ar')).toEqual({ type: 'value', value: 0, negative: false });
  });

  it('reads Western and Arabic-Indic digits', () => {
    expect(parseUtterance('7', 'en')).toEqual({ type: 'value', value: 7, negative: false });
    expect(parseUtterance('٧', 'ar')).toEqual({ type: 'value', value: 7, negative: false });
    expect(parseUtterance('١٢', 'ar')).toEqual({ type: 'value', value: 12, negative: false });
  });

  it('reads minus / ناقص for a negative margin', () => {
    expect(parseUtterance('minus 2', 'en')).toEqual({ type: 'value', value: 2, negative: true });
    expect(parseUtterance('ناقص اثنين', 'ar')).toEqual({ type: 'value', value: 2, negative: true });
  });

  it('reads the command words in both languages', () => {
    expect(parseUtterance('bleeding', 'en')).toEqual({ type: 'command', command: 'bleeding' });
    expect(parseUtterance('نزيف', 'ar')).toEqual({ type: 'command', command: 'bleeding' });
    expect(parseUtterance('pus', 'en')).toEqual({ type: 'command', command: 'pus' });
    expect(parseUtterance('صديد', 'ar')).toEqual({ type: 'command', command: 'pus' });
    expect(parseUtterance('plaque', 'en')).toEqual({ type: 'command', command: 'plaque' });
    expect(parseUtterance('skip', 'en')).toEqual({ type: 'command', command: 'skip' });
    expect(parseUtterance('next tooth', 'en')).toEqual({ type: 'command', command: 'next_tooth' });
    expect(parseUtterance('السن التالي', 'ar')).toEqual({ type: 'command', command: 'next_tooth' });
    expect(parseUtterance('undo', 'en')).toEqual({ type: 'command', command: 'undo' });
    expect(parseUtterance('تراجع', 'ar')).toEqual({ type: 'command', command: 'undo' });
    expect(parseUtterance('stop', 'en')).toEqual({ type: 'command', command: 'stop' });
    expect(parseUtterance('توقف', 'ar')).toEqual({ type: 'command', command: 'stop' });
  });

  it('recognises English commands even in an Arabic session (no on-device Arabic recognition)', () => {
    expect(parseUtterance('skip', 'ar')).toEqual({ type: 'command', command: 'skip' });
  });

  it('reads "tooth NN [site]" / "السن NN [site]"', () => {
    expect(parseUtterance('tooth 14 mesial', 'en')).toEqual({ type: 'tooth', tooth: 14, site: 'mesial' });
    expect(parseUtterance('tooth 8', 'en')).toEqual({ type: 'tooth', tooth: 8, site: null });
    expect(parseUtterance('السن 3 دهليزي', 'ar')).toEqual({ type: 'tooth', tooth: 3, site: 'دهليزي' });
  });

  it('refuses an out-of-range value or tooth number', () => {
    expect(parseUtterance('20', 'en')).toEqual({ type: 'out_of_range' });
    expect(parseUtterance('tooth 40', 'en')).toEqual({ type: 'out_of_range' });
    expect(parseUtterance('minus 20', 'en')).toEqual({ type: 'out_of_range' });
  });

  it('returns null for an unrecognised utterance', () => {
    expect(parseUtterance('banana', 'en')).toBeNull();
    expect(parseUtterance('', 'en')).toBeNull();
  });
});
