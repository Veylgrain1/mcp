# Veylgrain MCP

Connect MCP-compatible clients to Veylgrain’s image generation, video generation and media tools. An agent can inspect model inputs and quote a job, submit it with a credit ceiling, poll the task and retrieve the result.

[Website](https://veylgrain.com/) · [MCP docs](https://veylgrain.com/docs/mcp) · [中文文档](https://veylgrain.com/zh/docs/mcp) · [API keys](https://veylgrain.com/console/api-keys)

## Hosted MCP

Use the following values in a client that supports Streamable HTTP and a custom authorization header.

| Setting | Value |
| --- | --- |
| URL | `https://veylgrain.com/mcp` |
| Transport | Streamable HTTP |
| Authorization | `Bearer <your Veylgrain API key>` |

Keep the header value in your client’s secret store. For clients that require a programmatic connection, see the [MCP JavaScript example](https://veylgrain.com/docs/mcp#remote).

## Local stdio MCP

Use Node.js 22 or later. Run the source from this repository or install the [official tarball](https://veylgrain.com/info/veylgrain-mcp.tgz) with npm.

```sh
git clone https://github.com/Veylgrain1/mcp.git
cd mcp
npm install
```

A common stdio client configuration is shown below. Replace the script path with the absolute path to the checkout. Set `VEYLGRAIN_KEY` in the client’s secret configuration when you need private calls.

```json
{
  "mcpServers": {
    "veylgrain": {
      "command": "node",
      "args": ["/absolute/path/to/mcp/server.mjs"],
      "env": { "VEYLGRAIN_URL": "https://veylgrain.com" }
    }
  }
}
```

| Environment variable | Purpose |
| --- | --- |
| `VEYLGRAIN_URL` | Site origin, usually `https://veylgrain.com` |
| `VEYLGRAIN_KEY` | Account API key for private operations |
| `VEYLGRAIN_ALLOW_GENERATION` | Set to `1` to enable billable submissions locally |
| `VEYLGRAIN_MAX_CREDITS` | Optional per-job cap for the local process |
| `VEYLGRAIN_INPUT_DIR` | Existing local directory for user-selected uploads |
| `VEYLGRAIN_OUTPUT_DIR` | Existing local directory for result files |

## Tools

| Tools | Workflow |
| --- | --- |
| `list_models`, `get_model`, `quote_generation` | Discover models and operations, inspect the schema and quote the chosen settings. |
| `get_credits`, `get_generation` | Read the authenticated balance or check a task ID. |
| `create_generation` | Submit one billable task with `max_credits` and a unique `idempotency_key`. Retry the same intended job with its original key and payload. |
| `upload_media` | Local adapter reads a chosen file from the input directory. Hosted MCP accepts up to 2 MiB of inline base64. Use [multipart uploads](https://veylgrain.com/docs/uploads) for larger inputs. |
| `save_asset` | Local adapter saves an owned asset to a new file within the output directory. Hosted clients can use authenticated asset URLs returned by the task API. |

Start with a quote. Use the same model, operation and parameters when submitting. Save the task ID and call `get_generation` while the task is `queued` or `processing`. If the client stops waiting, resume with that ID. A task ends with `succeeded` or `failed`.

The server sets `deadline_at` at acceptance. Images have 10 minutes and videos, including video tools, have 15 minutes. This includes queueing, safety checks, generation and delivery. Failed and timed-out tasks receive an automatic credit refund. The receipt shows `error_code`, `refunded_credits` and `net_credits`.

## Related projects

[Agent Skill and CLI](https://github.com/Veylgrain1/skill) · [REST API and JS/TS SDK](https://github.com/Veylgrain1/api) · [Support](https://veylgrain.com/support)
