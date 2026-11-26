import { useState } from "react";
import {
  Check,
  FileText,
  House,
  MessageCircle,
  Plus,
} from "lucide-react";
import { createDemoReply, scenarios } from "./demo.js";
import { BrandMark } from "./brand.js";
import { SiteFooter, SiteHeader, WhatsAppLink } from "./site.js";
import "./landing.css";

function ProductPreview() {
  const [selected, setSelected] = useState(0);
  const scenario = scenarios[selected]!;
  const reply = createDemoReply(scenario.prompt, []);
  const paragraphs = reply.text.split("\n\n");
  return (
    <div
      className="product-window"
      aria-label="Assistant conversation examples"
    >
      <div className="window-toolbar">
        <span className="window-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span>IDXExchange Assistant</span>
        <span className="window-label">EXAMPLE CONVERSATION</span>
      </div>
      <div
        className="preview-topic-switcher"
        role="group"
        aria-label="Conversation topics"
      >
        {scenarios.map((s, i) => (
          <button
            key={s.id}
            onClick={() => setSelected(i)}
            aria-pressed={i === selected}
          >
            {["Homes", "Market", "Terms"][i]}
          </button>
        ))}
      </div>
      <div className="preview-layout">
        <aside className="preview-sidebar" aria-label="Conversation topics">
          <div className="preview-mini-brand">
            <BrandMark size={19} />
            IDX EXCHANGE
          </div>
          <a className="preview-new-chat" href="/chat">
            <Plus size={13} />
            New chat
          </a>
          <span className="preview-sidebar-label">EXPLORE</span>
          {scenarios.map((s, i) => (
            <button
              key={s.id}
              className={i === selected ? "current" : ""}
              onClick={() => setSelected(i)}
              aria-pressed={i === selected}
            >
              {["Find a home", "Market insights", "Real estate terms"][i]}
            </button>
          ))}
          <small>Example conversations</small>
        </aside>
        <div
          className="preview-conversation"
          aria-live="polite"
          aria-atomic="true"
        >
          <div className="preview-question">{scenario.prompt}</div>
          <div className="preview-assistant-name">
            <span>
              <House size={12} />
            </span>
            IDXExchange
          </div>
          <h3>{paragraphs[0]}</h3>
          <p>{paragraphs[1]}</p>
          {reply.homes ? (
            <div className="preview-homes">
              {reply.homes.map((h) => (
                <div key={h.id}>
                  <div>
                    <strong>{h.name}</strong>
                    <small>
                      {h.beds} bd · {h.baths} ba ·{" "}
                      {(h.sqft ?? 0).toLocaleString("en-US")} sqft
                    </small>
                  </div>
                  <span>
                    ${h.askingPrice.toLocaleString("en-US")}
                    <small>sample asking</small>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p>{paragraphs[2]}</p>
          )}
          <div className="preview-source">
            <FileText size={13} />
            <span>{reply.sources?.[0]?.title}</span>
          </div>
          <div className="preview-caveat">
            Sample data · {reply.sources?.[0]?.geography}
          </div>
          <a className="preview-composer" href="/chat">
            Ask your own question
            <span>
              <Plus size={15} />
            </span>
          </a>
        </div>
      </div>
    </div>
  );
}

export function Landing() {
  return (
    <div className="landing">
      <a className="landing-skip" href="#landing-main">
        Skip to content
      </a>
      <SiteHeader onLanding />
      <main id="landing-main">
        <section
          className="landing-hero"
          id="assistant"
          aria-labelledby="hero-heading"
        >
          <div className="hero-intro">
            <span className="landing-eyebrow">
              REAL ESTATE, ONE CONVERSATION AT A TIME
            </span>
            <h1 id="hero-heading">
              Your next home.
              <br /> <span>A clearer way to get there.</span>
            </h1>
            <p>
              Find homes, make sense of the market, and ask the questions
              <br className="desktop-break" /> that matter. Meet your
              IDXExchange AI assistant.
            </p>
            <div className="landing-cta-row">
              <a className="landing-button landing-button-dark" href="/chat">
                Open web chat
              </a>
              <WhatsAppLink className="landing-button landing-button-light" />
            </div>
            <p className="hero-note">
              Explore homes and market insights in one conversation.
            </p>
          </div>
          <div className="hero-showcase">
            <div className="showcase-note note-top-left">
              <span className="note-rule" />
              <h2>
                Start with
                <br /> your own words.
              </h2>
              <p>
                A city, a budget, or
                <br /> a place you can picture.
              </p>
            </div>
            <div className="showcase-note note-bottom-left">
              <span className="note-rule" />
              <h2>
                See what’s behind
                <br /> the answer.
              </h2>
              <p>
                Sources, dates, and
                <br /> prices with context.
              </p>
            </div>
            <ProductPreview />
            <div className="showcase-note note-top-right">
              <span className="note-rule" />
              <h2>
                Keep the
                <br /> conversation going.
              </h2>
              <p>
                Ask “cheaper” or
                <br /> “tell me about #2.”
              </p>
            </div>
            <div className="showcase-note note-bottom-right">
              <span className="note-rule" />
              <h2>
                Choose how
                <br /> you chat.
              </h2>
              <p>
                Explore on the web.
                <br /> Reach out on WhatsApp.
              </p>
            </div>
          </div>
          <div className="showcase-caption">
            <span>ONE ASSISTANT. ROOM FOR EVERY QUESTION.</span>
            <span>Built around California real estate.</span>
          </div>
        </section>
        <section
          className="landing-explainer"
          id="how-it-works"
          aria-labelledby="explainer-heading"
        >
          <div className="explainer-heading">
            <span className="landing-eyebrow">
              FROM A FIRST QUESTION TO A NEXT STEP
            </span>
            <h2 id="explainer-heading">
              Less searching around.
              <br /> <span>More understanding.</span>
            </h2>
            <p>
              You don’t need to know every real estate term.
              <br /> You just need somewhere to start.
            </p>
          </div>
          <div className="explainer-items">
            <article>
              <span className="explainer-kicker">FIND YOUR OPTIONS</span>
              <h3>“A home with a little more space.”</h3>
              <p>
                Start with a location and a budget, or describe what you’re
                looking for. Explore a shortlist, then ask about a home that
                catches your eye.
              </p>
            </article>
            <article>
              <span className="explainer-kicker">UNDERSTAND THE NUMBERS</span>
              <h3>“How’s the market there?”</h3>
              <p>
                Get context from closed sales and market summaries. See asking
                prices and sale prices clearly distinguished, with the period
                behind the numbers.
              </p>
            </article>
            <article>
              <span className="explainer-kicker">ASK THE NEXT QUESTION</span>
              <h3>“What does that actually mean?”</h3>
              <p>
                Unpack real estate terminology and follow up on an answer. Look
                at its sources, and see when information is unavailable.
              </p>
            </article>
          </div>
        </section>
        <section
          className="landing-whatsapp"
          id="whatsapp"
          aria-labelledby="whatsapp-heading"
        >
          <div className="whatsapp-copy">
            <span className="landing-eyebrow">
              YOUR CONVERSATION. YOUR CHOICE.
            </span>
            <h2 id="whatsapp-heading">
              Already on WhatsApp?
              <br /> <span>Meet your agent there.</span>
            </h2>
            <p>
              No need to stay on this page. Open a conversation with IDXExchange
              on WhatsApp and ask about your next move.
            </p>
            <ol className="whatsapp-steps">
              <li>
                <Check size={16} />
                <div>
                  <strong>Open the conversation.</strong>
                  <span>Use the button below to open WhatsApp.</span>
                </div>
              </li>
              <li>
                <Check size={16} />
                <div>
                  <strong>Send your first question.</strong>
                  <span>Tell the agent what you’re looking for.</span>
                </div>
              </li>
              <li>
                <Check size={16} />
                <div>
                  <strong>Take it one question at a time.</strong>
                  <span>
                    Explore homes, ask about the market, or follow up.
                  </span>
                </div>
              </li>
              <li>
                <Check size={16} />
                <div>
                  <strong>Listen with the optional voice agent.</strong>
                  <span>
                    Get a short spoken summary of the agent’s reply. Send “audio
                    on” to enable voice summaries, or “audio off” for text only.
                  </span>
                </div>
              </li>
            </ol>
            <WhatsAppLink className="landing-button landing-button-dark">
              Talk to IDXExchange on WhatsApp
            </WhatsAppLink>
            <small className="whatsapp-link-note">
              Opens WhatsApp with a message ready for you to send.
            </small>
          </div>
          <div className="phone-scene">
            <div className="phone-outline">
              <div className="phone-status">
                <span>9:41</span>
                <span className="phone-camera" />
                <span className="phone-battery" aria-label="Battery" />
              </div>
              <div className="phone-chat-header">
                <span className="phone-agent-icon">
                  <BrandMark size={26} />
                </span>
                <div>
                  <strong>IDXExchange</strong>
                  <small>Real estate assistant</small>
                </div>
                <MessageCircle size={20} />
              </div>
              <div className="phone-chat-body">
                <span className="phone-day">EXAMPLE CONVERSATION</span>
                <div className="phone-bubble phone-bubble-sent">
                  Hi! I’m looking for a home in Pasadena under $1M.
                  <small>9:41</small>
                </div>
                <div className="phone-bubble phone-bubble-received">
                  Let’s find a place to start. What matters most to you: more
                  space, a quieter setting, or a shorter commute?
                  <small>9:41</small>
                </div>
                <div className="phone-bubble phone-bubble-sent">
                  Somewhere quiet with a garden.<small>9:42</small>
                </div>
                <div className="phone-bubble phone-bubble-received">
                  A quiet spot with outdoor space. We can use that to narrow the
                  search.<small>9:42</small>
                </div>
              </div>
              <div className="phone-composer" aria-hidden="true">
                <Plus size={19} />
                <span>Message</span>
                <MessageCircle size={17} />
              </div>
              <div className="phone-home-bar" />
            </div>
            <p className="phone-caption">Conversation example.</p>
          </div>
        </section>
        <section className="landing-closing" aria-labelledby="closing-heading">
          <span className="landing-eyebrow">
            START WITH WHAT’S ON YOUR MIND
          </span>
          <h2 id="closing-heading">
            A home search starts
            <br /> with a conversation.
          </h2>
          <div className="landing-cta-row">
            <a href="/chat" className="landing-button landing-button-dark">
              Open web chat
            </a>
            <WhatsAppLink className="landing-button landing-button-light" />
          </div>
          <p>
            Verify property availability and market information before making a
            decision.
          </p>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
