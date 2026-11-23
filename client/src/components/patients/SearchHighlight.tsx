/** Owner's request 2026-11-23: the part of a search result that matches the typed text, marked. */
/** The text with the first case-insensitive occurrence of the search term marked; the text as it is otherwise. */
export function Highlight({ text, term }: { text: string | null | undefined; term: string }) {
  if (!text) return null;
  const q = term.trim();
  const at = q.length >= 2 ? text.toLocaleLowerCase().indexOf(q.toLocaleLowerCase()) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-warning-bg text-text">{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}
