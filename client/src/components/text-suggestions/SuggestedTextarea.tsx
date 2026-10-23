import { useContext, useRef, type Ref } from 'react';
import { Textarea, type TextareaProps } from '../ui';
import { AuthContext } from '../../context/AuthContext';
import type { TextSuggestionContext } from '../../api/text-suggestions';
import { insertText, type TextSelection } from './insertText';
import { SuggestionsButton } from './SuggestionsButton';

export interface SuggestedTextareaProps extends Omit<TextareaProps, 'value' | 'onChange' | 'labelAction'> {
  /** The kind of field (MVP v1.36 §3 S1) — which suggestions the button offers. */
  suggestions: TextSuggestionContext;
  value: string;
  /** The field's whole text, after typing or after an inserted suggestion. */
  onValueChange: (value: string) => void;
  ref?: Ref<HTMLTextAreaElement>;
}

/**
 * 040 (MVP v1.36 §3 S2, S5): the kit Textarea with the *Suggestions* button on its label row — the one way a long
 * free-text field of the clinic app offers ready sentences (plan.md *Field → context*). It remembers where the user left
 * the cursor, so a suggestion goes in there (otherwise on a new line), each next one after the last; never past the
 * field's maximum length. A disabled or read-only field, or a user without Text Suggestions Read, has no button.
 */
export function SuggestedTextarea({ suggestions, value, onValueChange, onSelect, ...props }: SuggestedTextareaProps) {
  // `useContext` (not `useAuth`, as DictationControl): outside an AuthProvider the field degrades to a plain textarea
  // instead of throwing (dialogs holding these fields are rendered in isolation in tests).
  const canRead = !!useContext(AuthContext)?.user?.permissions?.includes('text_suggestions:read');
  const selection = useRef<TextSelection | null>(null);
  const offered = !props.disabled && !props.readOnly && canRead;

  const insert = (text: string) => {
    const result = insertText(value, text, selection.current, props.maxLength);
    if (!result) return false;
    onValueChange(result.value);
    selection.current = { start: result.caret, end: result.caret };
    return true;
  };

  return (
    <Textarea
      {...props}
      value={value}
      onChange={(e) => {
        onValueChange(e.target.value);
        selection.current = { start: e.target.selectionStart, end: e.target.selectionEnd };
      }}
      onSelect={(e) => {
        selection.current = { start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd };
        onSelect?.(e);
      }}
      labelAction={
        offered ? (
          <SuggestionsButton context={suggestions} value={value} fieldLabel={props.label ?? props['aria-label'] ?? ''} onInsert={insert} />
        ) : undefined
      }
    />
  );
}
