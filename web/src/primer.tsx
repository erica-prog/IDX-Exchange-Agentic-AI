// The primer overview and its lesson pages (Figma "Primer overview" and "MLS fundamentals"; D88, D89, D94, D95).

import { Fragment } from "react";
import { GROUPS, LESSONS, PRIMER_TITLE, TRESTLE_TITLE, groupOf, lessonBySlug, pad, type Block, type Lesson } from "./content/primer.js";
import { chatLink } from "./routes.js";
import { SitePage } from "./site.js";

export function PrimerOverview() {
  const first = LESSONS[0]!;
  return (
    <SitePage>
      <section className="guide-intro" aria-labelledby="primer-heading">
        <div className="guide-intro-text">
          <span className="guide-eyebrow">LEARN WITH IDX EXCHANGE</span>
          <h1 id="primer-heading">
            Real estate data.
            <br /> A clearer place to start.
          </h1>
          <p>Understand MLS data, the transaction behind each record, and the analytics workflow. A primer for data analysts entering real estate.</p>
          <div className="guide-actions">
            <a className="guide-button guide-button-dark" href={`/primer/${first.slug}`}>
              Start with {first.title}
            </a>
          </div>
        </div>
        <aside className="guide-glance" aria-label="The primer at a glance">
          <span className="guide-eyebrow">THE REAL ESTATE DATA ANALYST PRIMER</span>
          <strong className="glance-number">{LESSONS.length}</strong>
          <span className="glance-caption">topics. One connected picture.</span>
          <hr />
          <span className="glance-path">MLS data → Transactions → Analysis</span>
          <small>Read in order or jump to a concept.</small>
        </aside>
      </section>
      <section className="learning-path" aria-labelledby="path-heading">
        <span className="guide-eyebrow">THE LEARNING PATH</span>
        <h2 id="path-heading">Build context, one topic at a time.</h2>
        <p className="path-lead">Start at the source or find the concept you need.</p>
        <div className="path-grid">
          {GROUPS.map((group) => (
            <section className="path-group" key={group.id} aria-labelledby={`group-${group.id}`}>
              <span className="path-group-label">
                {group.number} / {group.label}
              </span>
              <h3 id={`group-${group.id}`}>{group.heading}</h3>
              <ol className="path-lessons">
                {LESSONS.filter((l) => l.group === group.id).map((lesson) => (
                  <li key={lesson.slug}>
                    <a className="path-lesson" href={`/primer/${lesson.slug}`}>
                      <span className="path-lesson-number">{pad(lesson.number)}</span>
                      <span className="path-lesson-text">
                        <strong>{lesson.title}</strong>
                        <small>{lesson.summary}</small>
                      </span>
                      <span className="path-lesson-arrow" aria-hidden="true">
                        →
                      </span>
                    </a>
                  </li>
                ))}
              </ol>
              {group.id === "foundations" && <p className="path-hint">New here? This is the best place to begin.</p>}
              {group.id === "toolkit" && (
                <a className="path-ask" href={chatLink({ primer: true })}>
                  <strong>Have a question as you learn?</strong>
                  <span>Open the assistant and choose “Ask the primer”.</span>
                </a>
              )}
            </section>
          ))}
        </div>
        <p className="guide-source">
          Source: {PRIMER_TITLE} · {LESSONS.length} topics
        </p>
      </section>
    </SitePage>
  );
}

/** One lesson block. The chat's lesson card draws its stepper, table and list with this too (Issues-2 R3), marking
 * the stage an answer is about with `current`. */
export function BlockView({ block, current }: { block: Block; current?: number }) {
  switch (block.kind) {
    case "p":
      return <p className="lesson-p">{block.text}</p>;
    case "flow":
      return (
        <ol className="lesson-flow" id={block.id}>
          {block.steps.map((step, i) => (
            <Fragment key={step}>
              {i > 0 && (
                <li className="lesson-flow-arrow" aria-hidden="true">
                  →
                </li>
              )}
              <li className={i === current ? "lesson-flow-step is-current" : "lesson-flow-step"} aria-current={i === current ? "step" : undefined}>
                <small>{pad(i + 1)}</small>
                <strong>{step}</strong>
              </li>
            </Fragment>
          ))}
        </ol>
      );
    case "note":
      return (
        <aside className="lesson-note">
          <span>{block.label.toUpperCase()}</span>
          <p>{block.text}</p>
        </aside>
      );
    case "assistant":
      return (
        <aside className="lesson-note lesson-assistant">
          <span>IN THIS ASSISTANT’S NUMBERS</span>
          <p>{block.text}</p>
        </aside>
      );
    case "table":
      return (
        <figure className="lesson-table" id={block.id}>
          <div className="lesson-table-scroll">
            <table>
              <thead>
                <tr>
                  {block.columns.map((c) => (
                    <th key={c} scope="col">
                      {c.toUpperCase()}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row) => (
                  <tr key={row[0]}>
                    <th scope="row">{row[0]}</th>
                    <td data-label={block.columns[1]}>{row[1]}</td>
                    <td data-label={block.columns[2]}>{row[2]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {block.caption && <figcaption>{block.caption}</figcaption>}
        </figure>
      );
    case "list":
      return (
        <dl className="lesson-list">
          {block.items.map((item) => (
            <div key={item.term}>
              <dt>{item.term}</dt>
              <dd>{item.text}</dd>
            </div>
          ))}
        </dl>
      );
    case "example":
      return (
        <aside className="lesson-example">
          <span>{block.label.toUpperCase()}</span>
          {block.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </aside>
      );
    case "field":
      return (
        <aside className="lesson-field" id={block.id}>
          <h3>{block.title}</h3>
          <p>{block.text}</p>
          <small>
            Source: {TRESTLE_TITLE} · {block.field}, page {block.page}
          </small>
        </aside>
      );
  }
}

/** "On this page": every section, plus blocks that carry their own anchor. */
function contents(lesson: Lesson) {
  const items: { id: string; label: string }[] = [];
  for (const section of lesson.sections) {
    items.push({ id: section.id, label: section.nav ?? section.title });
    for (const block of section.blocks)
      if ("id" in block && block.id && "nav" in block && block.nav) items.push({ id: block.id, label: block.nav });
  }
  items.push({ id: "key-takeaway", label: "Key takeaways" });
  return items;
}

function LessonNav({ current }: { current: Lesson }) {
  return (
    <nav className="lesson-nav" aria-label="Primer lessons">
      <a className="lesson-back" href="/primer">
        ← Primer overview
      </a>
      <span className="lesson-nav-title">REAL ESTATE DATA PRIMER</span>
      {GROUPS.map((group) => (
        <div className="lesson-nav-group" key={group.id}>
          <span>{group.label.toUpperCase()}</span>
          <ol>
            {LESSONS.filter((l) => l.group === group.id).map((lesson) => (
              <li key={lesson.slug}>
                <a href={`/primer/${lesson.slug}`} aria-current={lesson.slug === current.slug ? "page" : undefined}>
                  {pad(lesson.number)}&nbsp;&nbsp;{lesson.navTitle}
                </a>
              </li>
            ))}
          </ol>
        </div>
      ))}
      <a className="lesson-ask" href={chatLink({ primer: true, ask: current.ask })}>
        <strong>Need a clearer explanation?</strong>
        <span>Keep reading, or ask a question grounded in the primer.</span>
        <em>Ask the primer →</em>
      </a>
    </nav>
  );
}

export function PrimerLesson({ slug }: { slug: string }) {
  const lesson = lessonBySlug(slug);
  if (!lesson) return <NotFound kind="lesson" />;
  const group = groupOf(lesson);
  const next = LESSONS[lesson.number];
  const toc = contents(lesson);
  return (
    <SitePage>
      <div className="lesson-layout">
        <LessonNav current={lesson} />
        <article className="lesson-article" aria-labelledby="lesson-title">
          <nav className="lesson-breadcrumb" aria-label="Breadcrumb">
            <a href="/primer">Data primer</a>
            <span aria-hidden="true">/</span>
            <span>{group.label}</span>
            <span aria-hidden="true">/</span>
            <span aria-current="page">Lesson {pad(lesson.number)}</span>
          </nav>
          <h1 id="lesson-title">{lesson.title}</h1>
          <p className="lesson-intro">{lesson.intro}</p>
          <div className="lesson-meta">
            <span>
              LESSON {pad(lesson.number)} OF {LESSONS.length}
            </span>
            <small>
              Source: {PRIMER_TITLE} · Section {lesson.primerSection}
            </small>
          </div>
          {lesson.sections.map((section) => (
            <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`}>
              <h2 id={`${section.id}-title`}>{section.title}</h2>
              {section.blocks.map((block, i) => (
                <BlockView key={i} block={block} />
              ))}
            </section>
          ))}
          <section id="key-takeaway" aria-labelledby="key-takeaway-title">
            <h2 id="key-takeaway-title" className="lesson-takeaway-title">
              The key takeaway
            </h2>
            <p className="lesson-p">{lesson.takeaway}</p>
          </section>
          {next ? (
            <a className="lesson-next" href={`/primer/${next.slug}`}>
              <small>UP NEXT · LESSON {pad(next.number)}</small>
              <strong>{next.title}</strong>
              <span aria-hidden="true">→</span>
            </a>
          ) : (
            <a className="lesson-next" href="/primer">
              <small>YOU HAVE READ ALL {LESSONS.length} LESSONS</small>
              <strong>Back to the primer overview</strong>
              <span aria-hidden="true">→</span>
            </a>
          )}
        </article>
        <nav className="lesson-toc" aria-label="On this page">
          <span>ON THIS PAGE</span>
          <ol>
            {toc.map((item) => (
              <li key={item.id}>
                <a href={`#${item.id}`}>{item.label}</a>
              </li>
            ))}
          </ol>
        </nav>
      </div>
    </SitePage>
  );
}

export function NotFound({ kind = "page" }: { kind?: "page" | "lesson" }) {
  return (
    <SitePage>
      <section className="guide-missing" aria-labelledby="missing-heading">
        <span className="guide-eyebrow">{kind === "lesson" ? "LESSON NOT FOUND" : "PAGE NOT FOUND"}</span>
        <h1 id="missing-heading">{kind === "lesson" ? "That lesson isn’t in the primer." : "That page doesn’t exist."}</h1>
        <p>
          {kind === "lesson"
            ? `The primer has ${LESSONS.length} lessons. Pick one from the overview.`
            : "Try the home page, one of the guides, or the web chat."}
        </p>
        <div className="guide-actions">
          <a className="guide-button guide-button-dark" href={kind === "lesson" ? "/primer" : "/"}>
            {kind === "lesson" ? "Primer overview" : "Home"}
          </a>
          <a className="guide-button guide-button-light" href="/guides/prompts">
            User prompt guide
          </a>
        </div>
      </section>
    </SitePage>
  );
}
