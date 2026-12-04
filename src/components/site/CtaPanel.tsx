import Link from 'next/link'
import { ArrowRightIcon } from './Icons'
import { EDITOR_HREF } from './links'

export function CtaPanel({ id, title, body }: { id: string; title: string; body: string }) {
  return (
    <section className="st-section st-section--tight-top" aria-labelledby={id}>
      <div className="st-container">
        <div className="st-cta">
          <h2 id={id} className="st-h2">{title}</h2>
          <p className="st-cta__body">{body}</p>
          <Link href={EDITOR_HREF} className="btn btn--primary btn--lg">
            Open the editor
            <ArrowRightIcon size={17} />
          </Link>
        </div>
      </div>
    </section>
  )
}
