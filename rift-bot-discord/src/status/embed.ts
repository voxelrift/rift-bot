import { EmbedBuilder, escapeMarkdown, time, TimestampStyles } from "discord.js";
import type { ServerStatus } from "../api/client.ts";
import type { GuildConfig } from "../store/db.ts";

const GREEN = 0x57f287;
const YELLOW = 0xfee75c;
const RED = 0xed4245;

/** Strips Minecraft formatting codes from the MOTD. */
function cleanMotd(motd: string): string {
  return motd.replace(/§[0-9a-fk-orx]/gi, "").trim();
}

export function statusEmbed(cfg: GuildConfig, status: ServerStatus | null, lastOnline?: Date): EmbedBuilder {
  const embed = new EmbedBuilder().setTitle("Minecraft Server");
  if (cfg.displayAddress) embed.addFields({ name: "Address", value: `\`${cfg.displayAddress}\``, inline: true });

  if (!status) {
    embed.setColor(RED).setDescription("🔴 **Offline**");
    if (lastOnline) {
      embed.addFields({ name: "Last online", value: time(lastOnline, TimestampStyles.RelativeTime), inline: true });
    }
    return embed;
  }

  const { players, performance } = status;
  const lagging = performance.tps < performance.targetTps * 0.75;
  const motd = cleanMotd(status.motd);

  embed
    .setColor(lagging ? YELLOW : GREEN)
    .setDescription(`🟢 **Online**${motd ? `\n${escapeMarkdown(motd)}` : ""}`)
    .addFields(
      { name: "Players", value: `${players.online} / ${players.max}`, inline: true },
      { name: "Version", value: status.version, inline: true },
      {
        name: "Performance",
        value: `${performance.tps.toFixed(1)} TPS · ${performance.mspt.toFixed(1)} ms/tick`,
        inline: true,
      },
      {
        name: "Online since",
        value: time(Math.floor((Date.now() / 1000 - status.uptimeSeconds) / 60) * 60, TimestampStyles.RelativeTime),
        inline: true,
      },
    );

  if (players.list && players.list.length > 0) {
    let names = players.list.map((n) => escapeMarkdown(n)).join(", ");
    if (names.length > 1000) names = `${names.slice(0, 1000)}…`;
    embed.addFields({ name: "Online now", value: names });
  }
  return embed;
}
