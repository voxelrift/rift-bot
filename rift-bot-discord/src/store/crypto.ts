import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export class TokenCipher {
  private readonly key: Buffer;

  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error("ENCRYPTION_KEY must be 32 bytes (base64-encoded)");
    this.key = key;
  }

  /** uses the configured key, or loads/creates `encryption.key` next to the database. */
  static load(configuredKey: string | undefined, databasePath: string): TokenCipher {
    if (configuredKey) return new TokenCipher(Buffer.from(configuredKey, "base64"));

    const keyFile = path.join(path.dirname(databasePath), "encryption.key");
    if (fs.existsSync(keyFile)) {
      return new TokenCipher(Buffer.from(fs.readFileSync(keyFile, "utf8").trim(), "base64"));
    }
    const key = randomBytes(32);
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    fs.writeFileSync(keyFile, key.toString("base64"), { mode: 0o600 });
    console.warn(`No ENCRYPTION_KEY set; generated ${keyFile}. Back it up, or stored tokens can't be read.`);
    return new TokenCipher(key);
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return ["v1", iv, cipher.getAuthTag(), data].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
  }

  decrypt(stored: string): string {
    const [version, iv, tag, data] = stored.split(".");
    if (version !== "v1" || !iv || !tag || !data) throw new Error("Unrecognised token format");
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  }
}
