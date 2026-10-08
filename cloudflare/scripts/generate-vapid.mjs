import { webcrypto } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const pair = await webcrypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);
const publicBytes = new Uint8Array(await webcrypto.subtle.exportKey("raw", pair.publicKey));
const privateJwk = await webcrypto.subtle.exportKey("jwk", pair.privateKey);

if (!privateJwk.d) throw new Error("VAPID private key generation failed");

const target = fileURLToPath(new URL("../.dev.vars", import.meta.url));
let content = "";
try {
  content = await readFile(target, "utf8");
} catch (error) {
  if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
}

const values = {
  VAPID_PUBLIC_KEY: Buffer.from(publicBytes).toString("base64url"),
  VAPID_PRIVATE_KEY: privateJwk.d,
};

for (const name of Object.keys(values)) {
  const matches = [...content.matchAll(new RegExp(`^${name}=(.*)$`, "gm"))];
  if (matches.length > 1) throw new Error(`Duplicate ${name} entries exist in cloudflare/.dev.vars.`);
  if (matches.length === 1 && matches[0][1]?.trim()) {
    throw new Error(`A local ${name} value already exists; no values were changed.`);
  }
}

for (const [name, value] of Object.entries(values)) {
  const pattern = new RegExp(`^${name}=.*$`, "gm");
  if (pattern.test(content)) {
    content = content.replace(pattern, `${name}=${value}`);
  } else {
    if (content.length > 0 && !content.endsWith("\n")) content += "\r\n";
    content += `${name}=${value}\r\n`;
  }
}

await writeFile(target, content, { encoding: "utf8", mode: 0o600 });
console.log("Generated VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in ignored cloudflare/.dev.vars. Store them in Bitwarden and register the required Cloudflare bindings. Values were not printed.");
