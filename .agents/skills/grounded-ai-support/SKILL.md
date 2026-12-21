---
name: grounded-ai-support
description: Use when implementing order-support answers or delay-reason classification using AI, tools, or model integrations.
---

# Grounded AI support

Support answers must be derived from live application data through explicit tool calls. The model must not invent order status, location, ETA, or delay reasons.

## Required behavior

- Resolve the caller's identity and authorize access to the requested order before retrieving order or rider data.
- Answer “where is my order?” and “why is it late?” from the current order, assignment, location, and timing records available to the application.
- Define narrow tools with typed inputs and outputs. The application, not the model, enforces authorization and data access.
- When source data is missing or stale, say so plainly and do not fabricate a status or precise ETA.
- Keep delay-reason classification separate from verified facts. Label classifications as estimates or categories and base them on recorded operational signals.
- Avoid exposing another customer's data, internal secrets, or unnecessary personal information in prompts, tool results, or logs.

## Workflow

1. Inspect existing AI integrations and order-data access patterns before introducing a provider or framework.
2. Define the minimum authorized data tools needed for the two support questions and ops classification.
3. Validate tool arguments, handle unavailable data explicitly, and return source-grounded results.
4. Test supported questions, unauthorized order access, missing/stale records, and prompts that request fabricated or unrelated information.
