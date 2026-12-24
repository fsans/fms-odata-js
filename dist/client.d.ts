import { Batch } from './batch.js';
import { type HttpClientContext, type HttpRequestOptions } from './http.js';
import { type MetadataOptions, type ODataMetadata } from './metadata.js';
import { Query } from './query.js';
import { SchemaEditor, type DeleteSchemaOptions, type SchemaOptions } from './schema.js';
import { type ScriptOptions, type ScriptResult } from './scripts.js';
import type { FMSODataOptions, RequestOptions } from './types.js';
import { WebhookManager, type WebhookOptions } from './webhooks.js';
import { type FMVersionMajor, type FMVersionInfo, type FMFeatureFlags, type FMServerVersion, type FMFeatureReleaseKey } from '@fms-odata/spec-ts';
/**
 * `FMSOData` is the entrypoint for all OData operations against a FileMaker
 * Server database. Covers query/CRUD, script invocation, container I/O,
 * `$metadata` introspection, and `$batch` operations.
 */
export declare class FMSOData {
    readonly host: string;
    readonly database: string;
    readonly baseUrl: string;
    readonly timeoutMs: number | undefined;
    /** @internal */ readonly _ctx: HttpClientContext;
    /** @internal */ private _metadataFetcher?;
    constructor(options: FMSODataOptions);
    /**
     * Start a query against the given entity set (FileMaker layout name).
     */
    from<T = Record<string, unknown>>(entitySet: string): Query<T>;
    /**
     * Low-level escape hatch: execute a raw request against a path relative to
     * the database base URL (or an absolute URL). Returns the parsed JSON body.
     *
     * @example
     * ```ts
     * const body = await db.request<{ value: unknown[] }>('/contact?$top=1')
     * ```
     */
    request<T = unknown>(pathOrUrl: string, opts?: HttpRequestOptions): Promise<T>;
    /**
     * Low-level escape hatch: execute a raw request and return the `Response`
     * object directly (useful for binary / streaming responses).
     */
    rawRequest(pathOrUrl: string, opts?: HttpRequestOptions): Promise<Response>;
    /**
     * Invoke a FileMaker script at database scope.
     *
     * ```ts
     * const result = await db.script('Ping', { parameter: 'hello' })
     * console.log(result.scriptResult) // => string value returned by the script
     * ```
     *
     * A non-zero `scriptError` is thrown as `FMScriptError`.
     */
    script(name: string, opts?: ScriptOptions): Promise<ScriptResult>;
    /**
     * Invoke a FileMaker script by its immutable FMSID.
     *
     * Requires FileMaker Server 2026+ (v26). Use `hasFeature('scriptsByFMSID')`
     * to check before calling. FMSID-based invocation is more stable than
     * name-based: it survives script renames and works across database
     * migrations.
     *
     * ```ts
     * const result = await db.scriptById(42, { parameter: 'hello' })
     * ```
     */
    scriptById(fmsid: number, opts?: ScriptOptions): Promise<ScriptResult>;
    /**
     * Fetch the OData CSDL `$metadata` XML and parse it into a typed structure.
     * Results are cached; pass `refresh: true` to force a refetch.
     *
     * ```ts
     * const meta = await db.metadata()
     * console.log(meta.entitySets.map(es => es.name))
     * ```
     */
    metadata(opts?: MetadataOptions): Promise<ODataMetadata>;
    /**
     * Fetch the raw `$metadata` XML (escape hatch for debugging or custom parsing).
     */
    metadataXml(opts?: RequestOptions): Promise<string>;
    /** @internal */ private _detectedVersion;
    /** @internal */ private _detectedServerVersion;
    /**
     * Detect the FileMaker Server major version by fetching `$metadata` and
     * parsing the version annotation using a multi-strategy approach (see
     * `@fms-odata/spec-ts` `parseServerVersion`). The result is cached for the
     * lifetime of this `FMSOData` instance.
     *
     * Returns the major version string (`'20'`, `'21'`, `'22'`, `'26'`) or
     * `'future'` if the version is newer than the spec knows about. Returns
     * `null` if the version cannot be determined (e.g. the metadata lacks the
     * annotation).
     *
     * ```ts
     * const v = await db.version()
     * if (v === '26') console.log('Server is FileMaker 2026')
     * ```
     */
    version(): Promise<FMVersionMajor | null>;
    /**
     * Get the full parsed FileMaker Server version (major, minor, patch, raw)
     * by fetching `$metadata` and parsing the version annotation. The result is
     * cached for the lifetime of this `FMSOData` instance.
     *
     * Returns `null` if the version cannot be determined.
     *
     * ```ts
     * const sv = await db.serverVersion()
     * if (sv) console.log(`Server is ${sv.raw} (major ${sv.major})`)
     * ```
     */
    serverVersion(): Promise<FMServerVersion | null>;
    /**
     * Get the full version info (feature flags + query option flags) for the
     * detected server version. Fetches metadata if not already cached.
     *
     * Returns `null` if the version cannot be determined.
     *
     * ```ts
     * const info = await db.versionInfo()
     * if (info?.features.applyAggregation) {
     *   // Server supports $apply
     * }
     * ```
     */
    versionInfo(): Promise<FMVersionInfo | null>;
    /**
     * Check if the server supports a specific feature. Fetches metadata (to
     * detect the version) on first call; subsequent calls use the cached result.
     *
     * Returns `false` if the version cannot be determined.
     *
     * ```ts
     * if (await db.hasFeature('applyAggregation')) {
     *   const result = await db.from('orders').apply(...)
     * }
     * ```
     */
    hasFeature(feature: keyof FMFeatureFlags): Promise<boolean>;
    /**
     * Check a capability introduced in an exact point release (major-version
     * flags cannot express these). Returns `false` if the version is unknown.
     *
     * ```ts
     * if (await db.hasFeatureRelease('applyCount')) { ... }
     * ```
     */
    hasFeatureRelease(key: FMFeatureReleaseKey): Promise<boolean>;
    /** @internal */ private _schemaEditor?;
    /**
     * Get a `SchemaEditor` handle for DDL operations (create/delete tables,
     * add/delete fields, create/delete indexes). Requires a FileMaker account
     * with full access privileges.
     *
     * ```ts
     * await db.schema().createTable({ tableName: 'Company', fields: [...] })
     * ```
     */
    schema(): SchemaEditor;
    /** Convenience: create a table. See {@link SchemaEditor#createTable}. */
    createTable(params: import('@fms-odata/spec-ts').CreateTableParams, opts?: SchemaOptions): Promise<unknown>;
    /** Convenience: add fields to a table. See {@link SchemaEditor#addFields}. */
    addFields(params: import('@fms-odata/spec-ts').AddFieldsParams, opts?: SchemaOptions): Promise<unknown>;
    /** Convenience: delete a table (requires `confirm: true`). See {@link SchemaEditor#deleteTable}. */
    deleteTable(tableName: string, opts: DeleteSchemaOptions): Promise<void>;
    /** Convenience: delete a field (requires `confirm: true`). See {@link SchemaEditor#deleteField}. */
    deleteField(tableName: string, fieldName: string, opts: DeleteSchemaOptions): Promise<void>;
    /** Convenience: create an index. See {@link SchemaEditor#createIndex}. */
    createIndex(tableName: string, fieldName: string, opts?: SchemaOptions): Promise<unknown>;
    /** Convenience: delete an index. See {@link SchemaEditor#deleteIndex}. */
    deleteIndex(tableName: string, fieldName: string, opts?: SchemaOptions): Promise<void>;
    /** @internal */ private _webhookManager?;
    /**
     * Get a `WebhookManager` handle for webhook CRUD operations (create, remove,
     * get, getAll, invoke). Requires FileMaker Server 2025+ (v22).
     *
     * ```ts
     * await db.webhooks().create({ webhook: 'https://...', tableName: 'contact' })
     * ```
     */
    webhooks(): WebhookManager;
    /** Convenience: create a webhook. See {@link WebhookManager#create}. */
    createWebhook(params: import('@fms-odata/spec-ts').WebhookCreateParams, opts?: WebhookOptions): Promise<unknown>;
    /** Convenience: delete a webhook by ID. See {@link WebhookManager#remove}. */
    removeWebhook(id: string | number, opts?: WebhookOptions): Promise<unknown>;
    /** Convenience: delete all webhooks (FMS 26.1.1+). See {@link WebhookManager#deleteAll}. */
    deleteAllWebhooks(opts: WebhookOptions & {
        confirm: true;
    }): Promise<unknown>;
    /** Convenience: get a webhook by ID. See {@link WebhookManager#get}. */
    getWebhook(id: string | number, opts?: WebhookOptions): Promise<unknown>;
    /** Convenience: list all webhooks. See {@link WebhookManager#getAll}. */
    getAllWebhooks(opts?: WebhookOptions): Promise<unknown>;
    /** Convenience: manually invoke a webhook by ID. See {@link WebhookManager#invoke}. */
    invokeWebhook(id: string | number, opts?: WebhookOptions): Promise<unknown>;
    /**
     * Create a new `$batch` builder for composing multiple OData operations
     * into a single HTTP round-trip.
     *
     * Read operations (`add`) are executed independently. Write operations
     * (`changeset`) are grouped atomically — all succeed or all fail.
     *
     * ```ts
     * const batch = db.batch()
     * const contacts = batch.add({ op: 'list', entitySet: 'contact', query: { $top: 5 } })
     * batch.changeset(cs => {
     *   cs.create('contact', { firstName: 'A', lastName: 'B' })
     *   cs.patch('contact', 123, { firstName: 'Updated' })
     * })
     * const result = await batch.send()
     * console.log(await contacts._promise) // First op result
     * ```
     */
    batch(): Batch;
    /** @internal */
    _resolveUrl(pathOrUrl: string): string;
}
export type { RequestOptions };
//# sourceMappingURL=client.d.ts.map