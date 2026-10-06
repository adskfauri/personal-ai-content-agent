import { webcrypto } from "node:crypto";

const pair = await webcrypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);
const publicBytes = new Uint8Array(await webcrypto.subtle.exportKey("raw", pair.publicKey));
const privateJwk = await webcrypto.subtle.exportKey("jwk", pair.privateKey);

if (!privateJwk.d) throw new Error("VAPID private key generation failed");

console.log(`VAPID_PUBLIC_KEY=${Buffer.from(publicBytes).toString("base64url")}`);
console.log(`VAPID_PRIVATE_KEY=${privateJwk.d}`);
console.error("Keep the private key outside Git and register it with: npx wrangler secret put VAPID_PRIVATE_KEY");
