// Re-exports for the knowledge tests, so the agent's formatting helpers and the bridge parser are tested through one import.
export { companionOf, formatKnowledgeReply, NOT_COVERED } from "../../src/agents/knowledge/agent.js";
export { parseKnowledgeJson as parseKnowledgeJsonForTests } from "../../src/agents/knowledge/python-bridge.js";
