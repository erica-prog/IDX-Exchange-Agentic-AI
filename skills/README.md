# skills/

This folder holds the **OpenClaw** skill that the WhatsApp gateway runs:
`idx-assistant/SKILL.md` tells the gateway when to call the assistant and
how (`scripts/run.sh --user <id>` with the message on stdin). It is loaded by
OpenClaw, not by Claude Code.

Skills for working **on** this repository with Claude Code live in
`.claude/skills/` (`/verify-agent`, `/live-conversation-check`,
`/add-test-case`, `/debug-turn`, `/write-adr`), with the reviewer and
verifier agents in `.claude/agents/` and the routing in `.claude/workflow.md`.
