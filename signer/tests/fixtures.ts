import { execFileSync } from "node:child_process";
import { X509Certificate, createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { build, type PlistValue } from "plist";

export const team = "EXAMPLE123";
export const device = "AAAAAAAA-BBBBBBBBBBBBBBBB";

export function openssl(cwd: string, args: string[], input?: Uint8Array | string) {
    return execFileSync("openssl", args, { cwd, input, stdio: ["pipe", "pipe", "pipe"] });
}

export function tlv(tag: number, bytes: Uint8Array): Buffer {
    const length = bytes.length;
    let header: number[];
    if (length < 128) header = [tag, length];
    else {
        const size = Math.ceil(Math.log2(length + 1) / 8);
        header = [tag, 0x80 | size];
        for (let i = size - 1; i >= 0; i--) header.push((length >>> (i * 8)) & 255);
    }
    return Buffer.concat([Buffer.from(header), bytes]);
}

export function der(value: PlistValue, tagged = false): Buffer {
    if (typeof value === "boolean") return tlv(1, Buffer.from([value ? 255 : 0]));
    if (typeof value === "number") {
        if (!Number.isSafeInteger(value) || value < 0) throw new Error("Unsupported fixture integer.");
        let hex = value.toString(16);
        if (hex.length % 2) hex = "0" + hex;
        const bytes = Buffer.from(hex, "hex");
        return tlv(2, bytes[0] & 128 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes);
    }
    if (typeof value === "string") return tlv(12, Buffer.from(value));
    if (value instanceof Uint8Array) return tlv(4, value);
    if (value instanceof Date) {
        return tlv(
            24,
            Buffer.from(
                value
                    .toISOString()
                    .replace(/[-:T]/g, "")
                    .replace(/\.000Z$/, "Z")
            )
        );
    }
    if (Array.isArray(value)) return tlv(48, Buffer.concat(value.map(item => der(item, tagged))));
    if (!value || typeof value !== "object") throw new Error("Unsupported fixture property list value.");
    const pairs = Object.entries(value)
        .sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
        .map(([key, item]) => tlv(48, Buffer.concat([der(key), der(item, tagged)])));
    if (!tagged) pairs.sort(Buffer.compare);
    return tlv(tagged ? 176 : 49, Buffer.concat(pairs));
}

export function entitlementDer(value: Record<string, PlistValue>) {
    return tlv(112, Buffer.concat([der(1), der(value, true)]));
}

export interface Certificate {
    name: string;
    key: string;
    pem: string;
    der: Buffer;
}

export function certificate(
    cwd: string,
    name: string,
    cn: string,
    options: { parent?: Certificate; ca?: boolean; curve?: string; markers?: string[]; expired?: boolean } = {}
): Certificate {
    const key = name + ".key";
    const pem = name + ".crt";
    openssl(cwd, [
        "genpkey",
        "-algorithm",
        options.curve ? "EC" : "RSA",
        "-pkeyopt",
        options.curve ? "ec_paramgen_curve:" + options.curve : "rsa_keygen_bits:2048",
        "-out",
        key
    ]);
    const subject = `/O=Phoenix signing test/OU=${team}/CN=${cn}`;
    const extensions = [
        `basicConstraints=critical,CA:${options.ca ? "TRUE" : "FALSE"}`,
        "keyUsage=critical," + (options.ca ? "keyCertSign,cRLSign" : "digitalSignature"),
        "subjectKeyIdentifier=hash",
        ...(!options.ca && options.markers?.length ? ["extendedKeyUsage=critical,codeSigning"] : []),
        ...(options.markers ?? []).map(oid => `${oid}=${options.ca ? "" : "critical,"}DER:05:00`)
    ];
    writeFileSync(join(cwd, name + ".ext"), extensions.join("\n"));
    const digest = options.parent?.name === "root384" || options.curve === "P-384" ? "-sha384" : "-sha256";
    if (options.parent) {
        openssl(cwd, ["req", "-new", "-key", key, "-subj", subject, "-out", name + ".csr"]);
        openssl(cwd, [
            "x509",
            "-req",
            "-in",
            name + ".csr",
            "-CA",
            options.parent.pem,
            "-CAkey",
            options.parent.key,
            "-set_serial",
            "0x" + createHash("sha256").update(name).digest("hex").slice(0, 32),
            "-days",
            options.expired ? "-1" : "30",
            digest,
            "-extfile",
            name + ".ext",
            "-out",
            pem
        ]);
    } else {
        openssl(cwd, [
            "req",
            "-new",
            "-x509",
            "-key",
            key,
            "-subj",
            subject,
            "-days",
            "30",
            digest,
            ...extensions.flatMap(extension => ["-addext", extension]),
            "-out",
            pem
        ]);
    }
    return { name, key, pem, der: new X509Certificate(readFileSync(join(cwd, pem))).raw };
}

export function p12(
    cwd: string,
    name: string,
    leaf: Certificate,
    chain: Certificate[],
    password = "demo",
    legacy = false
) {
    writeFileSync(join(cwd, name + "-chain.crt"), chain.map(cert => readFileSync(join(cwd, cert.pem))).join("\n"));
    openssl(
        cwd,
        [
            "pkcs12",
            "-export",
            "-inkey",
            leaf.key,
            "-in",
            leaf.pem,
            "-certfile",
            name + "-chain.crt",
            "-passout",
            "stdin",
            "-out",
            name + ".p12",
            ...(legacy ? ["-legacy"] : [])
        ],
        password + "\n"
    );
}

export function cms(cwd: string, bytes: Uint8Array, signer: Certificate, chain: Certificate[], digest = "sha256") {
    writeFileSync(join(cwd, "cms-chain.crt"), chain.map(cert => readFileSync(join(cwd, cert.pem))).join("\n"));
    return openssl(
        cwd,
        [
            "cms",
            "-sign",
            "-binary",
            "-nodetach",
            "-nosmimecap",
            "-outform",
            "DER",
            "-md",
            digest,
            "-signer",
            signer.pem,
            "-inkey",
            signer.key,
            "-certfile",
            "cms-chain.crt"
        ],
        bytes
    );
}

export function profile(
    cwd: string,
    name: string,
    identity: Certificate,
    signing: { leaf: Certificate; chain: Certificate[]; digest?: string },
    options: {
        bundle?: string;
        distribution?: boolean;
        enterprise?: boolean;
        changes?: Record<string, PlistValue>;
        inner?: Record<string, PlistValue>;
        omitDer?: boolean;
        corruptDer?: boolean;
    } = {}
) {
    const created = new Date(Math.floor(Date.now() / 1000) * 1000);
    const data: Record<string, PlistValue> = {
        Name: name,
        UUID: "00000000-0000-4000-8000-" + createHash("sha256").update(name).digest("hex").slice(0, 12),
        Version: 1,
        CreationDate: created,
        ExpirationDate: new Date(created.getTime() + 7 * 86400_000),
        Platform: ["iOS"],
        ApplicationIdentifierPrefix: [team],
        TeamIdentifier: [team],
        DeveloperCertificates: [identity.der],
        ProvisionedDevices: [device, "CCCCCCCC-DDDDDDDDDDDDDDDD"],
        Entitlements: {
            "application-identifier": `${team}.${options.bundle ?? "org.example.*"}`,
            "com.apple.developer.team-identifier": team,
            "get-task-allow": !options.distribution,
            "keychain-access-groups": [team + ".*"],
            "aps-environment": options.distribution ? "production" : "development",
            "com.apple.security.application-groups": ["group.org.example.Test"]
        },
        ...options.changes
    };
    if (options.enterprise) {
        delete data.ProvisionedDevices;
        data.ProvisionsAllDevices = true;
    }
    if (!options.omitDer) {
        const inner = {
            ...data,
            DeveloperCertificates: [createHash("sha256").update(identity.der).digest()],
            ...options.inner
        };
        const embedded = cms(cwd, der(inner), signing.leaf, signing.chain, signing.digest);
        if (options.corruptDer) embedded[embedded.length - 1] ^= 1;
        data["DER-Encoded-Profile"] = embedded;
    }
    const bytes = cms(cwd, Buffer.from(build(data)), signing.leaf, signing.chain, signing.digest);
    writeFileSync(join(cwd, name + ".mobileprovision"), bytes);
    return bytes;
}

export function executable(library = false, large = false) {
    const textSize = large ? 0x4000 : 0x800;
    const bytes = Buffer.alloc(textSize + 0x103);
    const u32 = (offset: number, value: number) => bytes.writeUInt32LE(value, offset);
    const u64 = (offset: number, value: number) => bytes.writeBigUInt64LE(BigInt(value), offset);
    [0xfeedfacf, 0x0100000c, 0, library ? 6 : 2, 3, 248, 0, 0].forEach((word, i) => u32(i * 4, word));
    let pos = 32;
    u32(pos, 0x19);
    u32(pos + 4, 152);
    bytes.write("__TEXT", pos + 8);
    u64(pos + 24, 0x100000000);
    u64(pos + 32, 0x4000);
    u64(pos + 48, textSize);
    u32(pos + 56, 5);
    u32(pos + 60, 5);
    u32(pos + 64, 1);
    bytes.write("__text", pos + 72);
    bytes.write("__TEXT", pos + 88);
    u64(pos + 104, 0x100000200);
    u64(pos + 112, 4);
    u32(pos + 120, 0x200);
    u32(pos + 124, 2);
    u32(pos + 136, 0x80000400);
    pos += 152;
    u32(pos, 0x19);
    u32(pos + 4, 72);
    bytes.write("__LINKEDIT", pos + 8);
    u64(pos + 24, 0x100000000 + textSize);
    u64(pos + 32, 0x4000);
    u64(pos + 40, textSize);
    u64(pos + 48, bytes.length - textSize);
    u32(pos + 56, 1);
    u32(pos + 60, 1);
    pos += 72;
    u32(pos, 0x32);
    u32(pos + 4, 24);
    u32(pos + 8, 2);
    u32(pos + 12, 0x00110000);
    u32(pos + 16, 0x00120000);
    u32(0x200, 0xd65f03c0);
    return bytes;
}

export function oldEntitlements(bytes: Buffer, entitlements: Record<string, PlistValue>) {
    const xml = Buffer.from(build(entitlements));
    const encoded = entitlementDer(entitlements);
    const blob = Buffer.alloc(28 + 8 + xml.length + 8 + encoded.length);
    [0xfade0cc0, blob.length, 2, 5, 28, 7, 36 + xml.length].forEach((value, i) => blob.writeUInt32BE(value, i * 4));
    blob.writeUInt32BE(0xfade7171, 28);
    blob.writeUInt32BE(8 + xml.length, 32);
    xml.copy(blob, 36);
    const offset = 36 + xml.length;
    blob.writeUInt32BE(0xfade7172, offset);
    blob.writeUInt32BE(8 + encoded.length, offset + 4);
    encoded.copy(blob, offset + 8);
    const signature = Math.ceil(bytes.length / 16) * 16;
    const output = Buffer.alloc(signature + blob.length);
    bytes.copy(output);
    blob.copy(output, signature);
    const command = 32 + output.readUInt32LE(20);
    output.writeUInt32LE(output.readUInt32LE(16) + 1, 16);
    output.writeUInt32LE(output.readUInt32LE(20) + 16, 20);
    [0x1d, 16, signature, blob.length].forEach((value, i) => output.writeUInt32LE(value, command + i * 4));
    let link = 32;
    while (link < command) {
        if (output.readUInt32LE(link) === 0x19 && output.subarray(link + 8, link + 18).toString() === "__LINKEDIT") {
            output.writeBigUInt64LE(BigInt(output.length - Number(output.readBigUInt64LE(link + 40))), link + 48);
            break;
        }
        link += output.readUInt32LE(link + 4);
    }
    return output;
}
