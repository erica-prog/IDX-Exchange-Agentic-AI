// The User prompt guide page (Figma "User prompt guide"; D90).

import { useEffect, useRef, useState } from "react";
import { BEFORE_RELYING, GUIDE_SECTIONS, GUIDE_UPDATED, type GuideBlock } from "./content/prompt-guide.js";
import { pad } from "./content/primer.js";
import { SitePage, WhatsAppLink } from "./site.js";

/** Copies a prompt; says so for screen readers, and says how to copy by hand when the browser refuses. */
function PromptCard({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    window.setTimeout(() => setState("idle"), 2000);
  }
  return (
    <div className="prompt-card">
      <q>{text}</q>
      <button className="prompt-copy" onClick={() => void copy()} aria-label={`Copy “${text}”`}>
        {state === "copied" ? "Copied" : "Copy"}
      </button>
      <span className="sr-only" role="status">
        {state === "copied" ? "Prompt copied." : state === "failed" ? "Copy is unavailable here. Select the prompt text to copy it." : ""}
      </span>
    </div>
  );
}

function GuideBlockView({ block }: { block: GuideBlock }) {
  switch (block.kind) {
    case "prompt":
      return <PromptCard text={block.text} />;
    case "follow":
      return (
        <dl className={`guide-follow ${block.boxed ? "is-boxed" : ""}`}>
          {block.items.map((item) => (
            <div key={item.say}>
              <dt>{block.buttons ? <span className="guide-chip">{item.say}</span> : `“${item.say}”`}</dt>
              <dd>{item.does}</dd>
            </div>
          ))}
        </dl>
      );
    case "context":
      return <p className="guide-context">{block.text}</p>;
    case "p":
      return <p className="guide-p">{block.text}</p>;
    case "panel":
      return (
        <div className="guide-panel">
          <span>{block.label.toUpperCase()}</span>
          {block.steps && (
            <ol>
              {block.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          )}
          {block.text && <p className="guide-panel-text">{block.text}</p>}
          {block.chip && <p className="guide-panel-chip">{block.chip}</p>}
          {block.note && <p className="guide-panel-note">{block.note}</p>}
        </div>
      );
    case "steps":
      return (
        <ol className="guide-steps">
          {block.items.map((item, i) => (
            <li key={item.title}>
              <strong>
                {pad(i + 1)}&nbsp;&nbsp;{item.title}
              </strong>
              <span>{item.text}</span>
            </li>
          ))}
        </ol>
      );
    case "example":
      return (
        <div className="guide-example">
          <span>EXAMPLE {pad(block.number)}</span>
          <h3>{block.title}</h3>
          <ol>
            {block.steps.map((step, i) => (
              <li key={step}>
                <small>{pad(i + 1)}</small>
                {step}
              </li>
            ))}
          </ol>
          <p>{block.note}</p>
        </div>
      );
  }
}

const SECTION_IDS = GUIDE_SECTIONS.map((section) => section.id);

/**
 * The section being read (D117): the last one whose top has passed the top third of the screen, or none in the
 * intro. A clicked section is current at once, and stays current at the bottom of the page, where a short last
 * section cannot scroll up to that line.
 */
function useCurrentSection(ids: readonly string[]) {
  const [current, setCurrent] = useState<string | null>(null);
  const clicked = useRef<string | null>(null);
  useEffect(() => {
    // A link to a section (/guides/prompts#compare) opens at that section: the page is drawn after the browser
    // looked for it, so it is scrolled to here.
    const fromAddress = decodeURIComponent(window.location.hash.slice(1));
    if (ids.includes(fromAddress)) {
      clicked.current = fromAddress;
      document.getElementById(fromAddress)?.scrollIntoView();
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = window.innerHeight / 3;
      let reading: string | null = null;
      for (const id of ids) {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        if (top != null && top <= line) reading = id;
      }
      const choice = clicked.current;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      const shown = choice ? document.getElementById(choice)?.getBoundingClientRect() : undefined;
      if (choice && atBottom && shown && shown.top < window.innerHeight && shown.bottom > 0) {
        setCurrent(choice);
        return;
      }
      clicked.current = null;
      setCurrent(reading);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [ids]);
  const choose = (id: string) => {
    clicked.current = id;
    setCurrent(id);
  };
  return { current, choose };
}

export function PromptGuide() {
  const { current, choose } = useCurrentSection(SECTION_IDS);
  return (
    <SitePage>
      <section className="guide-intro" aria-labelledby="guide-heading">
        <div className="guide-intro-text">
          <span className="guide-eyebrow">THE IDX EXCHANGE PROMPT GUIDE</span>
          <h1 id="guide-heading">
            Better questions.
            <br /> Clearer next steps.
          </h1>
          <p>Find homes, understand a market, and keep your conversation moving. Copy an example and make it your own.</p>
          <div className="guide-actions">
            <a className="guide-button guide-button-dark" href="/chat">
              Open web chat
            </a>
            <WhatsAppLink className="guide-button guide-button-light" />
          </div>
        </div>
        <aside className="guide-glance guide-recipe" aria-label="A good place to start">
          <span className="guide-eyebrow">A GOOD PLACE TO START</span>
          <strong className="recipe-title">
            A goal. A place.
            <br /> A detail that matters.
          </strong>
          <q className="recipe-prompt">Find three-bedroom homes in Irvine under $1.2 million.</q>
          <small>Replace the city, budget, and features with your preferences.</small>
        </aside>
      </section>
      <div className="guide-layout">
        <nav className="guide-nav" aria-label="Guides">
          <span className="guide-nav-label">GUIDES</span>
          <div className="guide-nav-guides">
            <a className="guide-nav-link" href="/guides/prompts" aria-current="page">
              User prompt guide
            </a>
            <a className="guide-nav-link" href="/primer">
              Real estate data primer →
            </a>
          </div>
          <hr />
          <span className="guide-nav-label">IN THIS GUIDE</span>
          <ol>
            {GUIDE_SECTIONS.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  aria-current={current === section.id ? "location" : undefined}
                  onClick={() => choose(section.id)}
                >
                  {pad(section.number)}&nbsp;&nbsp;{section.navTitle}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        <div className="guide-topics">
          {GUIDE_SECTIONS.map((section) => (
            <section className="guide-topic" id={section.id} key={section.id} aria-labelledby={`${section.id}-title`}>
              <h2 id={`${section.id}-title`}>
                {pad(section.number)} / {section.title}
              </h2>
              <p className="guide-lead">{section.lead}</p>
              {section.blocks.map((block, i) => (
                <GuideBlockView key={i} block={block} />
              ))}
            </section>
          ))}
          <section className="guide-relying" aria-labelledby="relying-title">
            <h2 id="relying-title">Before relying on an answer</h2>
            {BEFORE_RELYING.map((text) => (
              <p key={text}>{text}</p>
            ))}
          </section>
          <section className="guide-continue" aria-labelledby="continue-title">
            <h2 id="continue-title">Ready to ask your next question?</h2>
            <p>
              <a href="/chat">Open web chat →</a>
              <span aria-hidden="true">·</span>
              <a href="/primer">Read the real estate data primer →</a>
            </p>
            <small>Updated {GUIDE_UPDATED}</small>
          </section>
        </div>
      </div>
    </SitePage>
  );
}
