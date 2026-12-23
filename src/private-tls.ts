import { createHash, createPrivateKey, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  linkSync,
  lstatSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

// A phone pins the exact leaf. Keep it across restarts and port changes, but
// never reuse a certificate (or key) for a different IP SAN.
async function generate(host: string) {
  await import("reflect-metadata");
  const x509 = await import("@peculiar/x509");
  const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  const keys = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
  const leaf = await x509.X509CertificateGenerator.createSelfSigned({
    name: "CN=Apple Pi",
    serialNumber: randomBytes(16).toString("hex"),
    keys,
    signingAlgorithm: algorithm,
    notBefore: new Date(Date.now() - 300_000),
    notAfter: new Date(Date.now() + 3650 * 86_400_000),
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
      new x509.SubjectAlternativeNameExtension([{ type: "ip", value: host }]),
    ],
  });
  const der = await crypto.subtle.exportKey("pkcs8", keys.privateKey);
  const key = createPrivateKey({ key: Buffer.from(der), format: "der", type: "pkcs8" });
  return `${leaf.toString("pem")}\n${key.export({ format: "pem", type: "pkcs8" })}`;
}

// Publish key and certificate as one complete, owner-only file, never replacing
// an existing identity. Corruption or expiry requires explicit re-pairing.
async function publish(file: string, host: string) {
  const temporary = `${file}.${randomUUID()}`;
  writeFileSync(temporary, await generate(host), { flag: "wx", mode: 0o600 });
  try {
    linkSync(temporary, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    unlinkSync(temporary);
  }
}

export async function privateTLS(stateDir: string, host: string) {
  const file = join(stateDir, `private-tls-${host.replaceAll(":", "_")}.pem`);
  if (!lstatSync(file, { throwIfNoEntry: false })) await publish(file, host);
  const pem = readIdentity(file);
  const leaf = new X509Certificate(pem);
  const key = createPrivateKey(pem);
  if (!leaf.checkIP(host) || !leaf.checkPrivateKey(key) || !leaf.verify(leaf.publicKey))
    throw new Error(`Invalid private TLS identity at ${file}.`);
  if (Date.now() < Date.parse(leaf.validFrom) || Date.now() >= Date.parse(leaf.validTo))
    throw new Error(`Check your clock. If the TLS identity expired, remove ${file} and pair again.`);
  const pin = createHash("sha256").update(leaf.raw).digest("base64url");
  return { cert: leaf.toString(), key: key.export({ format: "pem", type: "pkcs8" }), pin };
}

function readIdentity(file: string) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || (process.getuid && (info.uid !== process.getuid() || info.mode & 0o077)))
      throw new Error(`Expected a private TLS identity owned by you at ${file} (chmod 600).`);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
