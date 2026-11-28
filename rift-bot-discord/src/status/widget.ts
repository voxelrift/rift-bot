import { DiscordAPIError, RESTJSONErrorCodes, type Client } from "discord.js";
import type { RiftApi, ServerStatus } from "../api/client.ts";
import type { GuildConfig, GuildStore } from "../store/db.ts";
import { statusEmbed } from "./embed.ts";

/** Force an edit this often even if nothing changed, so "last updated" stays fresh. */
const FORCE_REFRESH_MS = 5 * 60_000;
const CONCURRENCY = 5;

/** Discord errors that mean the status message is gone for good. */
const GONE = new Set<number>([
  RESTJSONErrorCodes.UnknownMessage,
  RESTJSONErrorCodes.UnknownChannel,
  RESTJSONErrorCodes.MissingAccess,
  RESTJSONErrorCodes.UnknownGuild,
]);

export class StatusWidget {
  private readonly client: Client;
  private readonly store: GuildStore;
  private readonly api: RiftApi;
  private readonly intervalMs: number;
  private readonly lastEdit = new Map<string, { hash: string; at: number }>();
  private readonly lastOnline = new Map<string, Date>();
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(client: Client, store: GuildStore, api: RiftApi, intervalMs: number) {
    this.client = client;
    this.store = store;
    this.api = api;
    this.intervalMs = intervalMs;
  }

  get intervalSeconds(): number {
    return Math.round(this.intervalMs / 1000);
  }

  start(): void {
    this.stop();
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Fetches status for one guild and builds its embed (also used by /rift status). */
  async render(cfg: GuildConfig) {
    let status: ServerStatus | null = null;
    try {
      status = await this.api.getStatus({ url: cfg.apiUrl, token: cfg.token });
      this.lastOnline.set(cfg.guildId, new Date());
    } catch {
      status = null;
    }
    const embed = statusEmbed(cfg, status, this.lastOnline.get(cfg.guildId));
    return { status, embed, hash: JSON.stringify(embed.toJSON()) };
  }

  /** Records that a message was just posted with this content. */
  remember(guildId: string, hash: string): void {
    this.lastEdit.set(guildId, { hash, at: Date.now() });
  }

  forget(guildId: string): void {
    this.lastEdit.delete(guildId);
    this.lastOnline.delete(guildId);
  }

  private async tick(): Promise<void> {
    if (this.running) return; // previous round still going (slow servers)
    this.running = true;
    try {
      const configs = this.store.withStatusMessage();
      for (let i = 0; i < configs.length; i += CONCURRENCY) {
        await Promise.allSettled(configs.slice(i, i + CONCURRENCY).map((cfg) => this.update(cfg)));
      }
    } finally {
      this.running = false;
    }
  }

  private async update(cfg: GuildConfig): Promise<void> {
    if (!cfg.statusChannelId || !cfg.statusMessageId) return;
    const { embed, hash } = await this.render(cfg);

    const prev = this.lastEdit.get(cfg.guildId);
    if (prev && prev.hash === hash && Date.now() - prev.at < FORCE_REFRESH_MS) return;

    try {
      const channel = await this.client.channels.fetch(cfg.statusChannelId);
      if (!channel?.isTextBased()) throw new Error("Status channel is not a text channel");
      await channel.messages.edit(cfg.statusMessageId, { embeds: [embed.setTimestamp()] });
      this.remember(cfg.guildId, hash);
    } catch (e) {
      if (e instanceof DiscordAPIError && typeof e.code === "number" && GONE.has(e.code)) {
        console.warn(`Status message for guild ${cfg.guildId} is gone (${e.message}); run /rift status to recreate it.`);
        this.store.setStatusMessage(cfg.guildId, null, null);
        this.forget(cfg.guildId);
      } else {
        console.error(`Failed to update status message for guild ${cfg.guildId}:`, e);
      }
    }
  }
}
