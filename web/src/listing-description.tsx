import { useId, useState } from "react";
import type { ListingDescriptionData } from "./types.js";

/** MLS remarks remain literal text, including paragraph breaks and punctuation. */
export function ListingDescription({ description }: { description: ListingDescriptionData }) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  const shortened = description.preview !== description.full;
  return (
    <section className="listing-description answer-text" aria-label="Listing description">
      <div id={contentId}>
        {(expanded ? description.full : description.preview).split(/\n\s*\n/).map((paragraph, i) => <p key={i}>{paragraph}</p>)}
      </div>
      {shortened ? (
        <button className="listing-description-toggle" type="button" aria-expanded={expanded} aria-controls={contentId} onClick={() => setExpanded((value) => !value)}>
          {expanded ? "Show less" : "Read full description"}
        </button>
      ) : null}
    </section>
  );
}
