# Local model setup — CampusForge Teams

This runbook uses Ollama for **local inference** through the OpenAI-compatible Chat Completions endpoint already implemented by the Rust API. It is intended for local development where Ollama and the CampusForge Rust API run on the same computer.

Local inference avoids a third-party model API key and per-request model API charges. It still uses the computer's RAM/CPU/GPU, disk space and electricity. Model speed and quality depend on the model and hardware.

## 1. Install Ollama and download a model

Install Ollama for your operating system from [ollama.com/download](https://ollama.com/download). The official documentation also describes supported GPU acceleration and hardware considerations.

For a modest local model, start with:

```bash
ollama pull qwen2.5:3b
```

The model library lists the approximate download size and supported context for each model. Check your available memory before selecting a larger model.

Ensure the Ollama service is running. On systems where it is not started automatically, run:

```bash
ollama serve
```

Ollama's OpenAI-compatible endpoint is available locally at `http://127.0.0.1:11434/v1`; its Chat Completions route is `/chat/completions`.

## 2. Configure the CampusForge Rust API

Run the Rust API on the **same computer** as Ollama. Configure these values in the local API process environment:

```bash
export CAMPUSFORGE_ENV=development
export CAMPUSFORGE_AI_ENABLED=true
export CAMPUSFORGE_AI_ALLOW_LOOPBACK_PROVIDER=true
export CAMPUSFORGE_AI_API_BASE_URL=http://127.0.0.1:11434/v1
export CAMPUSFORGE_AI_MODEL=qwen2.5:3b
unset CAMPUSFORGE_AI_API_KEY
```

Do not set `CAMPUSFORGE_AI_PREVIEW_MODE=true` at the same time. The live-provider flag and deterministic preview flag are mutually exclusive.

The Rust adapter appends `/chat/completions` to the base URL. For this explicit local-development path, the API permits HTTP loopback only when both `CAMPUSFORGE_ENV=development` and `CAMPUSFORGE_AI_ALLOW_LOOPBACK_PROVIDER=true` are set. It sends no bearer key to the local Ollama endpoint. The same HTTP/loopback configuration is rejected outside development.

Start the Rust API using the repository's normal development command and use a synthetic or isolated development database. **Do not point a local model experiment at production data.**

## 3. Verify

1. Confirm `ollama list` shows the downloaded model.
2. Confirm the local Ollama service responds on port `11434`.
3. Start CampusForge with the environment values above.
4. Sign in to the local CampusForge development app and open **AI workspace**.
5. Confirm the API status reports a configured provider, then acknowledge the data-processing notice before sending a synthetic prompt.
6. Try Ask, Agent, Research and Task Plan. Agent/Task Plan results are drafts; use the separate proposal review flow to approve any task creation.

Ollama is a local model runtime, not an API-billing provider. CampusForge's own request limits still apply. The generic adapter currently sends a Chat Completions request and expects `choices[0].message.content`; it does not currently send MCP tools or arbitrary function/tool definitions.

## 4. Important hosted-preview limitation

The deployed Render API runs on Render infrastructure. Its `127.0.0.1` is the Render API container, **not your laptop**. Therefore, adding the local Ollama URL to Render will not connect to Ollama running on your personal computer.

For the hosted preview to use a model running on your hardware, a separately reviewed private connectivity design is required: for example, a secured HTTPS gateway/tunnel with server-side authentication and strict access controls. Keep Ollama bound to loopback/private interfaces; never expose port `11434` directly to the public internet. A secure gateway credential is an access-control secret, not a model-vendor API credit, and must be stored only in the Rust API's protected server environment.

The alternative is to self-host the CampusForge API beside Ollama on the same machine/network. Do not route production or preview user data to a personal computer without an explicit privacy, availability and security review.

## 5. Current capability boundary

The Agent workflow is a bounded planner. It reviews only authorized CampusForge records supplied by the server and returns a validated task proposal. It does not run background jobs, invoke arbitrary shell commands, query arbitrary SQL, or write to the workspace. Research is internal workspace research, not public-web search. The deterministic preview simulator is not a generative model.

Persistent assistant memory, scheduled/background agents, public-web research, MCP integrations and autonomous tool execution require separate implementation, permission design, retention controls and acceptance tests.
