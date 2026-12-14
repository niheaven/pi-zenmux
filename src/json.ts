export type JsonValue =
    | string
    | number
    | boolean
    | null
    | JsonValue[]
    | JsonObject;

export type JsonObject = { [key: string]: JsonValue };

export function asObject(value: unknown): JsonObject | undefined {
    if (value === null || typeof value !== "object" || Array.isArray(value))
        return undefined;
    return value as JsonObject;
}

export function asString(value: unknown): string | undefined {
    return typeof value === "string" ? value : undefined;
}

export function asNumber(value: unknown): number | undefined {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value !== "string" || value.trim() === "") return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
}

export function asBoolean(value: unknown): boolean | undefined {
    return typeof value === "boolean" ? value : undefined;
}

/** Records only: an array is not an object for our purposes. */
export function asArray(value: unknown): unknown[] | undefined {
    return Array.isArray(value) ? value : undefined;
}
