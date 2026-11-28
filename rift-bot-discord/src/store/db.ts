import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TokenCipher } from "./crypto.ts";

export interface GuildConfig {
  guildId: string;
  apiUrl: string;
  token: string;
  /** Channel where /rift whitelist is allowed. */
  channelId: string;
  /** Role required to request a whitelist; null means anyone in the channel. */
  roleId: string | null;
  /** Address shown to players in the status message, e.g. "play.example.com". */
  displayAddress: string | null;
  statusChannelId: string | null;
  statusMessageId: string | null;
}

interface Row {
  guild_id: string;
  api_url: string;
  token_enc: string;
  channel_id: string;
  role_id: string | null;
  display_address: string | null;
  status_channel_id: string | null;
  status_message_id: string | null;
}

export class GuildStore {
  private readonly db: DatabaseSync;
  private readonly cipher: TokenCipher;

  constructor(databasePath: string, cipher: TokenCipher) {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.db = new DatabaseSync(databasePath);
    this.cipher = cipher;
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS guilds (
        guild_id          TEXT PRIMARY KEY,
        api_url           TEXT NOT NULL,
        token_enc         TEXT NOT NULL,
        channel_id        TEXT NOT NULL,
        role_id           TEXT,
        display_address   TEXT,
        status_channel_id TEXT,
        status_message_id TEXT,
        updated_at        INTEGER NOT NULL
      );
    `);
  }

  get(guildId: string): GuildConfig | undefined {
    const row = this.db.prepare("SELECT * FROM guilds WHERE guild_id = ?").get(guildId) as Row | undefined;
    return row && this.fromRow(row);
  }

  /** Guilds that have a status message to keep updated. */
  withStatusMessage(): GuildConfig[] {
    const rows = this.db
      .prepare("SELECT * FROM guilds WHERE status_message_id IS NOT NULL")
      .all() as unknown as Row[];
    return rows.flatMap((row) => {
      const config = this.fromRow(row);
      return config ? [config] : [];
    });
  }

  /** Saves connection + permissions, keeping any existing status message. */
  saveSetup(c: Omit<GuildConfig, "statusChannelId" | "statusMessageId">): void {
    this.db
      .prepare(
        `INSERT INTO guilds (guild_id, api_url, token_enc, channel_id, role_id, display_address, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (guild_id) DO UPDATE SET
           api_url = excluded.api_url, token_enc = excluded.token_enc, channel_id = excluded.channel_id,
           role_id = excluded.role_id, display_address = excluded.display_address, updated_at = excluded.updated_at`,
      )
      .run(c.guildId, c.apiUrl, this.cipher.encrypt(c.token), c.channelId, c.roleId, c.displayAddress, Date.now());
  }

  setStatusMessage(guildId: string, channelId: string | null, messageId: string | null): void {
    this.db
      .prepare("UPDATE guilds SET status_channel_id = ?, status_message_id = ?, updated_at = ? WHERE guild_id = ?")
      .run(channelId, messageId, Date.now(), guildId);
  }

  delete(guildId: string): void {
    this.db.prepare("DELETE FROM guilds WHERE guild_id = ?").run(guildId);
  }

  private fromRow(row: Row): GuildConfig | undefined {
    let token: string;
    try {
      token = this.cipher.decrypt(row.token_enc);
    } catch {
      console.error(`Can't decrypt the token for guild ${row.guild_id} (wrong ENCRYPTION_KEY?); run /rift setup again.`);
      return undefined;
    }
    return {
      guildId: row.guild_id,
      apiUrl: row.api_url,
      token,
      channelId: row.channel_id,
      roleId: row.role_id,
      displayAddress: row.display_address,
      statusChannelId: row.status_channel_id,
      statusMessageId: row.status_message_id,
    };
  }
}
