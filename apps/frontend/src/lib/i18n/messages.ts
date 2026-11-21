export type Messages = Readonly<Record<string, string>>
export type Translate = (source: string, values?: Readonly<Record<string, string | number>>) => string

export const sourceText: Translate = (source, values) => {
  if (!values) return source
  return source.replace(/\{(\w+)\}/g, (placeholder, name) => Object.hasOwn(values, name) ? String(values[name]) : placeholder)
}

export function createTranslator(messages: Messages): Translate {
  return (source, values) => sourceText(Object.hasOwn(messages, source) ? messages[source] : source, values)
}
