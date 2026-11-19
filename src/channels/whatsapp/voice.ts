// The voice-note side of a WhatsApp reply (plan D31-A, D33). IDX decides per
// user whether a reply is also spoken, and supplies the spoken text itself in
// a `[[tts:text]]` block at the end of its output. The gateway runs Auto-TTS
// in "tagged" mode: it strips the block from the visible text and synthesizes
// only the block, so there is no audio without it and nothing is summarized.

/** `IDX_VOICE=off` disables the offer and the spoken block everywhere. */
export function voiceEnabled(): boolean {
  return (process.env.IDX_VOICE ?? "on").toLowerCase() !== "off";
}

export const AUDIO_OFFER = 'Want these answers as voice notes too? Reply "audio on" or "audio off". You can change it any time.';

/** Directive brackets from data (a listing's remarks, say) must never reach the gateway's directive parser. */
export function neutralizeDirectives(text: string): string {
  return text.replace(/\[\[/g, "[ [").replace(/\]\]/g, "] ]");
}

export interface OutputParts {
  welcome?: string | null;
  reply: string;
  audioOffer?: string | null;
  /** The script to speak; absent means text only. */
  spoken?: string | null;
}

/** What the CLI prints: the written reply in full, then the spoken block when there is one. */
export function composeOutput(parts: OutputParts): string {
  const written = neutralizeDirectives([parts.welcome, parts.reply, parts.audioOffer].filter(Boolean).join("\n\n"));
  const spoken = parts.spoken ? neutralizeDirectives(parts.spoken).replace(/\s+/g, " ").trim() : "";
  return spoken ? `${written}\n\n[[tts:text]]${spoken}[[/tts:text]]` : written;
}
