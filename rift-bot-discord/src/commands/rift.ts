import {
  escapeMarkdown,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import { RiftApiError } from "../api/client.ts";
import type { BotContext } from "../context.ts";
import { handleSetup } from "./setup.ts";

const USERNAME = /^[A-Za-z0-9_]{3,16}$/;
const WHITELIST_COOLDOWN_MS = 30_000;
const cooldowns = new Map<string, number>();

export const riftCommand = new SlashCommandBuilder()
  .setName("rift")
  .setDescription("Minecraft server tools")
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) => s.setName("setup").setDescription("Connect this Discord server to your Minecraft server (admins)"))
  .addSubcommand((s) => s.setName("status").setDescription("Post the live server status message in this channel (admins)"))
  .addSubcommand((s) =>
    s
      .setName("whitelist")
      .setDescription("Request to be whitelisted on the Minecraft server")
      .addStringOption((o) =>
        o.setName("name").setDescription("Minecraft username").setRequired(true).setMinLength(3).setMaxLength(16),
      ),
  );

export async function handleRift(interaction: ChatInputCommandInteraction, ctx: BotContext) {
  if (!interaction.inCachedGuild()) {
    await interaction.reply({ content: "This command only works in a server.", flags: MessageFlags.Ephemeral });
    return;
  }
  const sub = interaction.options.getSubcommand();

  if (sub !== "whitelist" && !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ content: "You need the **Manage Server** permission for this.", flags: MessageFlags.Ephemeral });
    return;
  }

  switch (sub) {
    case "setup":
      return handleSetup(interaction, ctx);
    case "status":
      return handleStatus(interaction, ctx);
    case "whitelist":
      return handleWhitelist(interaction, ctx);
  }
}

async function handleStatus(interaction: ChatInputCommandInteraction<"cached">, ctx: BotContext) {
  const cfg = ctx.store.get(interaction.guildId);
  if (!cfg) {
    await interaction.reply({ content: "Run `/rift setup` first.", flags: MessageFlags.Ephemeral });
    return;
  }
  const channel = interaction.channel;
  if (!channel?.isSendable()) {
    await interaction.reply({ content: "I can't post in this channel.", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const { embed, hash } = await ctx.widget.render(cfg);
  let message;
  try {
    message = await channel.send({ embeds: [embed.setTimestamp()] });
  } catch {
    await interaction.editReply("I couldn't post here. Check that I have **Send Messages** and **Embed Links** in this channel.");
    return;
  }

  if (cfg.statusChannelId && cfg.statusMessageId && cfg.statusMessageId !== message.id) {
    const old = interaction.guild.channels.cache.get(cfg.statusChannelId);
    if (old?.isTextBased()) await old.messages.delete(cfg.statusMessageId).catch(() => {});
  }
  ctx.store.setStatusMessage(interaction.guildId, channel.id, message.id);
  ctx.widget.remember(interaction.guildId, hash);

  await interaction.editReply(`Status message posted. It refreshes about every ${ctx.widget.intervalSeconds} seconds.`);
}

async function handleWhitelist(interaction: ChatInputCommandInteraction<"cached">, ctx: BotContext) {
  const ephemeral = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral });

  const cfg = ctx.store.get(interaction.guildId);
  if (!cfg) return ephemeral("This server hasn't been set up yet. Ask an admin to run `/rift setup`.");
  if (interaction.channelId !== cfg.channelId) return ephemeral(`Whitelist requests go in <#${cfg.channelId}>.`);

  const isAdmin = interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild);
  if (cfg.roleId && !isAdmin && !interaction.member.roles.cache.has(cfg.roleId)) {
    return ephemeral(`You need the <@&${cfg.roleId}> role to request a whitelist.`);
  }

  const name = interaction.options.getString("name", true).trim();
  if (!USERNAME.test(name)) {
    return ephemeral("Minecraft usernames are 3-16 characters: letters, numbers and underscores.");
  }

  const key = `${interaction.guildId}:${interaction.user.id}`;
  const until = cooldowns.get(key) ?? 0;
  if (!isAdmin && until > Date.now()) {
    return ephemeral(`Slow down! Try again <t:${Math.ceil(until / 1000)}:R>.`);
  }
  cooldowns.set(key, Date.now() + WHITELIST_COOLDOWN_MS);

  await interaction.deferReply();
  try {
    const result = await ctx.api.whitelist({ url: cfg.apiUrl, token: cfg.token }, name);
    let content = `✅ **${escapeMarkdown(result.name)}** is now whitelisted.`;
    if (!result.whitelistEnabled) content += "\n-# The server's whitelist is currently turned off.";
    await interaction.editReply(content);
  } catch (e) {
    const safe = escapeMarkdown(name);
    let content = "❌ Something went wrong while contacting the server.";
    if (e instanceof RiftApiError) {
      switch (e.code) {
        case "already_whitelisted":
          content = `**${escapeMarkdown(String(e.body?.name ?? name))}** is already whitelisted.`;
          break;
        case "unknown_player":
          content = `❌ There's no Minecraft account named **${safe}**. Check the spelling.`;
          cooldowns.delete(key); // typo: let them retry right away
          break;
        case "unauthorized":
          content = "❌ The Minecraft server rejected my token. An admin needs to run `/rift setup` again.";
          break;
        case "timeout":
        case "unreachable":
          content = "❌ I couldn't reach the Minecraft server. It might be offline; try again later.";
          break;
        default:
          content = `❌ Couldn't whitelist **${safe}**: ${e.message}`;
      }
    } else {
      console.error("Whitelist request failed:", e);
    }
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
  }
}
