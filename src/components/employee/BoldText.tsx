/** Texten med det mellan ** ** i fet stil. Varje språk bestämmer själv var i meningen det står. */
export default function BoldText({ text }: { text: string }) {
  return <>{text.split('**').map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))}</>
}
