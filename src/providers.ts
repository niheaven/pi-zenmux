// ZenMux is one account and one key. The two API surfaces differ only by path:
// OpenAI-compatible under `/api/v1`, Anthropic Messages under `/api/anthropic`.
// pi registers one provider id; each model picks its surface with `api`.

export type Surface = "responses" | "messages";

export const PROVIDER_ID = "zenmux";
export const PROVIDER_NAME = "ZenMux";

/** The public host; `ZENMUX_BASE_URL` or the Base URL setting replaces it. */
export const DEFAULT_ROOT = "https://zenmux.ai";
export const ENV_KEYS = [
    "ZENMUX_API_KEY",
    "ZENMUX_MANAGEMENT_API_KEY",
] as const;
export const ROOT_ENV = "ZENMUX_BASE_URL";

const TRAILING_SLASH = /\/+$/;
const API_SUFFIX = /\/api\/(?:v1|anthropic)$/i;

/**
 * The OpenAI-compatible base is the root plus a fixed path. A user may paste
 * either the root or the full API base, so both are accepted and normalized to
 * `<root>`.
 */
export function normalizeRoot(value: string | undefined): string {
    const trimmed = (value ?? "").trim().replace(TRAILING_SLASH, "");
    if (!trimmed) return DEFAULT_ROOT;
    const withoutApi = trimmed.replace(API_SUFFIX, "");
    try {
        const parsed = new URL(withoutApi);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
            return DEFAULT_ROOT;
    } catch {
        return DEFAULT_ROOT;
    }
    return withoutApi;
}

export function responsesBase(root: string): string {
    return `${normalizeRoot(root)}/api/v1`;
}

export function messagesBase(root: string): string {
    return `${normalizeRoot(root)}/api/anthropic`;
}

/** `GET /models` lives on the OpenAI-compatible base. */
export function modelsUrl(root: string): string {
    return `${responsesBase(root)}/models`;
}

/**
 * ZenMux's Management API shares the same `/api/v1` prefix and needs a separate
 * Management key; a normal key answers 401/403 there.
 */
export function managementUrl(root: string, path: string): string {
    return `${responsesBase(root)}/management${path}`;
}
