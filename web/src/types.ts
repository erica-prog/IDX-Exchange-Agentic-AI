export interface SourceCard {
  id: string;
  title: string;
  kind: "listings" | "sales" | "reference";
  geography: string;
  period: string;
  freshness: string;
  priceType: string;
  detail: string;
}
export interface Home {
  id: string;
  name: string;
  city: string;
  /** The price shown: an asking price unless `priceLabel` says otherwise. */
  askingPrice: number;
  /** Null means the listing does not report it, which is not the same as zero. */
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  description: string;
  /** Live replies: the home's number in the agent's list, so a click asks for "#2". */
  position?: number;
  /** Live replies: "asking price" or "sale price". */
  priceLabel?: string;
  /** Live replies: the home's first MLS photo. */
  photoUrl?: string;
}
export interface ListingPhotoData {
  url: string;
  alt: string;
  count: number;
  /** Optional for older saved conversations, which only kept the first photo. */
  urls?: string[];
  title?: string;
}
export interface ListingDescriptionData {
  preview: string;
  full: string;
}
/** A button under an answer that sends `message` as the next turn (D139). */
export interface ReplyAction {
  label: string;
  message: string;
}
export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  sources?: SourceCard[];
  homes?: Home[];
  suggestions?: string[];
  activity?: string[];
  /** Live replies: the opened home's first MLS photo. */
  photo?: ListingPhotoData;
  description?: ListingDescriptionData;
  /** Live replies: what the assistant wrote below its list of homes. */
  after?: string;
  /** Live replies: the agent's own source lines for this answer. */
  sourceLines?: string[];
  /** True when the reply came from the real assistant, not the scripted demo. */
  live?: boolean;
  /** Live replies: follow-up buttons in place of the typed hints a text channel shows. */
  actions?: ReplyAction[];
}
export interface Conversation {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
  /** "Ask the primer" is selected for this conversation until Clear (D84). */
  primer?: boolean;
}
export interface DemoScenario {
  id: "search" | "market" | "term" | "detail" | "unsupported";
  title: string;
  prompt: string;
}
export interface ChatClient {
  /** True for the server-backed client; the scripted demo labels its data as samples. */
  readonly live: boolean;
  reply(
    message: string,
    history: readonly ChatMessage[],
    conversationId: string,
    options?: { source?: "primer" },
  ): Promise<Omit<ChatMessage, "id" | "role">>;
  /** Tells the server to forget a deleted chat. Best effort: the chat is gone from this browser either way. */
  forget?(conversationId: string): Promise<void>;
}
