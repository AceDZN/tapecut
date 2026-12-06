import type { ReactNode } from 'react'
import { ChevronDownIcon, InfoIcon } from '../Icons'

export interface LegalSection {
  id: string
  title: string
  body: ReactNode
}

interface LegalPageProps {
  title: string
  draft?: boolean
  /** Human-readable, e.g. "December 4, 2026". */
  updated: string
  /** ISO date for the <time> element. */
  updatedIso: string
  summary: ReactNode[]
  sections: LegalSection[]
}

function Toc({ sections }: { sections: LegalSection[] }) {
  return (
    <ol className="st-toc__list">
      {sections.map((s, i) => (
        <li key={s.id}>
          <a href={`#${s.id}`} className="st-toc__link">
            <span className="st-toc__num">{i + 1}.</span>
            <span>{s.title}</span>
          </a>
        </li>
      ))}
    </ol>
  )
}

export function LegalPage({ title, draft = false, updated, updatedIso, summary, sections }: LegalPageProps) {
  return (
    <article className="st-legal">
      <div className="st-container">
        <header className="st-legal__head">
          <p className="st-eyebrow">Legal</p>
          <h1 className="st-h1">{title}</h1>
          <p className="st-legal__updated">
            Last updated <time dateTime={updatedIso}>{updated}</time>
          </p>
          {draft && <div className="st-draft" role="note">
            <InfoIcon size={18} />
            <p>
              <strong>Draft — pending legal review.</strong> This text is a working draft and may change before it
              is final. Bracketed items such as [Company name] are still to be filled in.
            </p>
          </div>}
        </header>

        <div className="st-legal__grid">
          <aside className="st-legal__aside">
            <nav className="st-toc st-toc--sidebar" aria-label="On this page">
              <p className="st-toc__title">On this page</p>
              <Toc sections={sections} />
            </nav>
          </aside>

          <div className="st-legal__body">
            <section className="st-summary" aria-labelledby="summary-title">
              <h2 id="summary-title" className="st-summary__title">The short version</h2>
              <ul className="st-summary__list">
                {summary.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
              <p className="st-summary__foot">This summary is for convenience. The full text below is what applies.</p>
            </section>

            <details className="st-toc st-toc--inline">
              <summary className="st-toc__summary">
                <span>On this page</span>
                <ChevronDownIcon size={18} />
              </summary>
              <nav aria-label="On this page">
                <Toc sections={sections} />
              </nav>
            </details>

            <div className="st-prose">
              {sections.map((s, i) => (
                <section key={s.id} id={s.id} className="st-legal__section st-anchor-target" aria-labelledby={`${s.id}-title`}>
                  <div className="st-legal__hrow">
                    <h2 id={`${s.id}-title`} className="st-legal__h2">
                      <span className="st-legal__num">{i + 1}.</span> {s.title}
                    </h2>
                    <a href={`#${s.id}`} className="st-legal__anchor" aria-label={`Link to section ${i + 1}, ${s.title}`}>
                      #
                    </a>
                  </div>
                  {s.body}
                </section>
              ))}
            </div>
          </div>
        </div>
      </div>
    </article>
  )
}
