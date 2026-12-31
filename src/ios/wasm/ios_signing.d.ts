/* tslint:disable */
/* eslint-disable */

export class Executable {
    free(): void;
    [Symbol.dispose](): void;
    address(): number;
    append(chunk: Uint8Array): void;
    entitlements(offset: number): Uint8Array;
    constructor(size: number);
    seal(parent: Resources, name: string): void;
    sign(identity: Identity, id: string, info: Uint8Array, resources: Uint8Array, xml: Uint8Array): number;
}

export class Identity {
    free(): void;
    [Symbol.dispose](): void;
    certificate(): Uint8Array;
    constructor(p12: Uint8Array, password: string);
    readonly development: boolean;
    readonly expires: number;
    readonly team: string;
}

export class Resources {
    free(): void;
    [Symbol.dispose](): void;
    build(): Uint8Array;
    finish_file(name: string): void;
    constructor();
    update(chunk: Uint8Array): void;
}

export function verify_profile(bytes: Uint8Array): Uint8Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_executable_free: (a: number, b: number) => void;
    readonly __wbg_get_identity_development: (a: number) => number;
    readonly __wbg_identity_free: (a: number, b: number) => void;
    readonly __wbg_resources_free: (a: number, b: number) => void;
    readonly executable_address: (a: number) => number;
    readonly executable_append: (a: number, b: number, c: number, d: number) => void;
    readonly executable_entitlements: (a: number, b: number, c: number) => void;
    readonly executable_new: (a: number, b: number) => void;
    readonly executable_seal: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly executable_sign: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => void;
    readonly identity_certificate: (a: number, b: number) => void;
    readonly identity_expires: (a: number) => number;
    readonly identity_new: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly identity_team: (a: number, b: number) => void;
    readonly resources_build: (a: number, b: number) => void;
    readonly resources_finish_file: (a: number, b: number, c: number, d: number) => void;
    readonly resources_new: () => number;
    readonly resources_update: (a: number, b: number, c: number) => void;
    readonly verify_profile: (a: number, b: number, c: number) => void;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export3: (a: number, b: number, c: number, d: number) => number;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
