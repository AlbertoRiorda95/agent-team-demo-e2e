# docs/context: documents the agents read for context

Documents the project depends on that are not specs: requirements from a
client, regulations, a standard, the manual of a system to integrate, notes of
the domain. They are versioned with the code, so every agent reads the same
version, in a local session and in CI, with no credential.

- One file per document, named after it (`gdpr-retention.md`,
  `payment-provider-api.md`). Each is listed in `docs/general/knowledge.md`.
- Markdown when you can: convert a PDF or a Word file to text, so that an
  agent can search it and read it by parts. Keep the original next to it only
  when its layout matters (a form, a diagram).
- At the top of each file: where it comes from, its version or date, and who
  keeps it current.
- Nothing secret or personal: what is here is read by every agent and every
  person with access to the repository. A confidential document stays in the
  knowledge base it comes from, read through its MCP server.
- Large documents: split them by chapter, so that an agent opens only the
  part it needs.
