// Issues-3 D197: a definition asked after a city snapshot is only the definition. The city's figure for that metric is
// offered instead: a button on the web, and the closing line on WhatsApp, both sending a message the router reads as a
// market question for that one metric in that city (IDX-RTR-279 checks every metric).

import { METRICS, type MetricId } from "../market-analytics/metrics.js";
import type { FollowUp, ReplyAction } from "../../presentation/follow-up.js";

/** Labels that read as another request ("Irvine closed sales" is a recent-sales list), so they ask in other words. */
const ASK: Partial<Record<MetricId, (city: string) => string>> = {
  sold_count: (city) => `how many homes sold in ${city}?`,
  price_bands: (city) => `${city} market price bands`,
};

/** Review M3: metrics with no figure to give (supply is not measured: the listing feed is a small sample). */
const NO_FIGURE: ReadonlySet<string> = new Set<MetricId>(["inventory"]);

/** Whether a city's figure exists to offer for this metric. */
export function hasFigure(metric: string): boolean {
  return metric in METRICS && !NO_FIGURE.has(metric);
}

/** "Irvine days on market": the button that gives the city's figure for the metric. */
export function figureAction(metric: string, city: string): ReplyAction {
  const id = metric as MetricId;
  const label = `${city} ${METRICS[id].label}`;
  return { label, message: ASK[id]?.(city) ?? label };
}

const WHY = /(?:,\s*)?(?:or\s+)?"why\?" for where it came from\.$/;

/**
 * The definition's closing line with the figure in it, one line still (AC-C7): 'Say "Irvine days on market" for the
 * figure in Irvine, or "why?" for where it came from.' The figure's button follows the definition's own buttons.
 */
export function withFigureOffer(next: FollowUp | undefined, metric: string, city: string): FollowUp {
  const action = figureAction(metric, city);
  const offer = `"${action.message}" for the figure in ${city}`;
  const text = next?.text ?? "";
  const line = !text
    ? `Say ${offer}.`
    : WHY.test(text)
      ? text.startsWith('Say "why?"')
        ? `Say ${offer}, or "why?" for where it came from.`
        : text.replace(WHY, `, ${offer}, or "why?" for where it came from.`)
      : `${text} Say ${offer}.`;
  return { ...(next ?? { actions: [] }), text: line, actions: [...(next?.actions ?? []), action] };
}
