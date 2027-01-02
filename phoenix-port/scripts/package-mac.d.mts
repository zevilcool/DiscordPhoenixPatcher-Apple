// SPDX-License-Identifier: GPL-3.0-or-later
export interface PackageOptions {
    runtimePath: string;
    runtimeSHA256: string;
    runtimeLicense: string;
    output: string;
    source?: string;
    identity?: string;
}
export function inspectRuntime(bytes: Buffer): string;
export function stageApp(options: PackageOptions): Promise<void>;
export function packageMac(options: PackageOptions): Promise<Record<string, unknown>>;
