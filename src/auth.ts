// ZenMux keys do not expire, so login is a key check plus a stored credential.
// The check is GET /models, which needs the same key and reaches no model.

import type {
    OAuthCredentials,
    OAuthLoginCallbacks,
} from "@earendil-works/pi-ai";
import { writeAccount } from "./account.ts";
import { modelsUrl } from "./providers.ts";

export type ZenMuxOAuth = {
    name: string;
    isSubscription: boolean;
    login(callbacks: OAuthLoginCallbacks): Promise<OAuthCredentials>;
    refreshToken(credentials: OAuthCredentials): Promise<OAuthCredentials>;
    getApiKey(credentials: OAuthCredentials): string;
};

const YEAR_MS = 365 * 86_400_000;
const CHECK_TIMEOUT_MS = 10_000;

function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
    const timeout = AbortSignal.timeout(ms);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function createZenMuxOAuth(
    getRoot: () => string,
    {
        fetchImpl = fetch,
        timeoutMs = CHECK_TIMEOUT_MS,
    }: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): ZenMuxOAuth {
    return {
        name: "ZenMux",
        isSubscription: false,

        async login(callbacks) {
            const answer = await callbacks.onPrompt({
                message: "Enter the ZenMux API key",
                placeholder: "sk-…",
            });
            const key = answer.trim();
            if (!key) throw new Error("API key is empty");

            const response = await fetchImpl(modelsUrl(getRoot()), {
                headers: {
                    authorization: `Bearer ${key}`,
                    accept: "application/json",
                },
                signal: withTimeout(callbacks.signal, timeoutMs),
            });
            if (response.status === 401 || response.status === 403)
                throw new Error(
                    "This key was rejected by ZenMux. Create one in the ZenMux console under API keys.",
                );
            if (!response.ok)
                throw new Error(
                    `ZenMux key check failed with HTTP ${response.status}`,
                );

            await writeAccount(key);
            return { access: key, refresh: key, expires: Date.now() + YEAR_MS };
        },

        async refreshToken(credentials) {
            return credentials;
        },

        getApiKey(credentials) {
            return credentials.access;
        },
    };
}
