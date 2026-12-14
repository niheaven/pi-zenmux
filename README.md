# pi-zenmux

ZenMux provider for [pi](https://github.com/earendil-works/pi). One account, both API surfaces, a live catalog with price tiers and pruning, quota and balance, and a settings menu.

## Why

ZenMux lists every model it still serves, so pi's picker fills with superseded generations, and models.dev's copy of the list lags behind the live API. This extension reads `GET /models` directly, maps what that list carries (context, output cap, modalities, reasoning, per-million prices with their context tiers) into pi's model shape, and folds the families ZenMux still serves to their newest member.

## Install

```bash
pi install git:github.com/niheaven/pi-zenmux
```

Run a checkout without installing it:

```bash
pi -ne -e ./extensions/index.ts
```

## Login

`/login` then **ZenMux**, or set `ZENMUX_API_KEY`. A key is checked against `GET /models` and stored in pi's `auth.json` as an `api_key` entry. ZenMux keys do not expire, so there is no refresh flow.

Quota needs a **Management API key** as well. Create one in the ZenMux console under **Management** and paste it into **Management API key** in `/zenmux-settings` (kept in this extension's own config file, since it is not a pi credential) or set `ZENMUX_MANAGEMENT_API_KEY`. A normal API key answers 401 there, and the footer stays hidden rather than showing an error. The Management API lives under the same root as the chat APIs, so one base URL covers both: `GET /api/v1/management/subscription/detail` for the plan and windows, `GET /api/v1/management/payg/balance` for the PAYG balance. A free account is Studio-only on the web and billed as PAYG, so it has no plan and no windows: `/zenmux-quota` lists the three credits from `/payg/balance` — Balance, Topped Up and Bonus — and the footer shows just the Balance. A paid plan instead draws its windows in the footer. Either way the footer needs the selected model to belong to this provider.

## Settings file

Everything `/zenmux-settings` writes goes to `zenmux-config.json` beside pi's other agent files — `~/.pi/agent/zenmux-config.json`, or under `PI_CODING_AGENT_DIR` when that is set:

```json
{
    "baseUrl": "https://zenmux.ai",
    "surface": "responses",
    "managementApiKey": "",
    "mergeFamilies": true,
    "modelSyncHours": 6,
    "maxAgeMonths": { "chat": 12 },
    "quota": { "show": true, "windows": 2, "refreshMinutes": 5 }
}
```

## Model refresh

`GET /models` is read at startup, at most once per `modelSyncHours` (6h by default; `every startup` also means every startup of a session). **Refresh models now** in `/zenmux-settings` forces one fetch immediately, and the **Model refresh** row picks the interval.

## Base URL

The default is `https://zenmux.ai`. **Base URL** in `/zenmux-settings` (or `ZENMUX_BASE_URL`) accepts an alternative host when the default does not reach the API from your network; the Management API follows the same root. A pasted value may include the API path (`/api/v1` or `/api/anthropic`); it is normalized back to the root.

## Chat surface

Every chat model uses one surface, picked in `/zenmux-settings`:

| Surface               | Endpoint               | pi api               |
| --------------------- | ---------------------- | -------------------- |
| `responses` (default) | `{root}/api/v1`        | `openai-responses`   |
| `messages`            | `{root}/api/anthropic` | `anthropic-messages` |

The Chat Completions surface is not offered: it carries neither a reasoning parameter ZenMux documents nor the request shape this extension fills.

## Catalog rules

1. **Family** — vendor plus name with version digits flattened and a snapshot tail dropped. `glm-5.4` and `glm-4.5` are one family; `gpt-5.4-mini` stays apart.
2. **Newest wins** — only the newest member of a family survives. On one date the rolling id (no snapshot tail) beats its dated snapshot. This rule is the **Merge model families** setting in `/zenmux-settings`, on by default; turn it off to list every generation ZenMux still serves.
3. **Age limit** — a kind listed in `maxAgeMonths` also drops models published longer ago than that. The default is `chat: 12`; every other kind has no limit, so a lone embedding or transcription model is never pruned.

A pruned model is not registered, so the picker never shows it. A session that already names one still runs: pi falls back to a sibling model of the same provider when the id is missing, and every ZenMux chat model shares one API surface and base URL, so only the price label of the fallback differs.

Only chat models are registered. Every other kind (image, video, speech, transcription, embedding, decision, rerank) needs an image or classifier API that ZenMux does not serve, so those entries stay out of the catalog.

## Commands

| Command                 | What it does                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------- |
| /zenmux-quota [refresh] | Quota windows, plan, account status and PAYG balance                                  |
| /zenmux-settings        | Management key, surface, base URL, cache key, merge, refresh, age limit, quota footer |
| /zenmux-tokens          | Context estimate and the last response's token usage                                  |

## Quota bar

Every quota figure — in the footer and in the `/zenmux-quota` panel — carries a ten-cell bar: green at 50%+ remaining, yellow at 20%+, red below. There is no switch. A terminal that takes no colours (`NO_COLOR` or `TERM=dumb`) gets the same cells without the colour escapes, so the columns never shift.

## Prompt cache

Responses models leave `promptCacheKeyMode` at pi's `auto`: pi fills `prompt_cache_key` from the request's session id, so one conversation keeps hitting the same cache-affinity route. ZenMux documents the field and lists cache-read prices for most models. There is no switch here — a model or plan that rejected it would need the flag changed in code.

## Not implemented

The catalog is read-only over `GET /models`; nothing here sends a model request of its own. Hosted tools (web search and the rest) are not injected: ZenMux documents them per model family, and this extension does not track that list.

## Development

```bash
npm install
npm test          # node --test tests/*.test.ts
npm run typecheck
npm run lint
```
