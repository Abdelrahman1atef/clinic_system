/**
 * C3-12 (finish plan B3): structured data is written into a `<script type="application/ld+json">` with `set:html`. `JSON.stringify`
 * does not escape `</script>`, so every `<` (and the two line separators JavaScript treats as newlines) becomes a unicode escape -
 * the JSON means the same and can never close the tag.
 */
export const jsonLd = (data: unknown): string =>
  JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
