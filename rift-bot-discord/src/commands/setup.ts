import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  ComponentType,
  escapeMarkdown,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  RoleSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ChatInputCommandInteraction,
} from "discord.js";
import { normalizeBaseUrl, RiftApiError } from "../api/client.ts";
import { isBlockedAddress } from "../api/guard.ts";
import type { BotContext } from "../context.ts";

const TIMEOUT_MS = 10 * 60_000;

/**
 * /rift setup: a modal for the connection details, a live connection test, then channel/role pickers.
 */
export async function handleSetup(interaction: ChatInputCommandInteraction<"cached">, ctx: BotContext) {
  const existing = ctx.store.get(interaction.guildId);
  const modalId = `rift-setup:${interaction.id}`;

  const urlInput = new TextInputBuilder()
    .setCustomId("url")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("http://127.0.0.1:8765 or https://mc-api.example.com")
    .setMaxLength(200)
    .setRequired(true);
  if (existing) urlInput.setValue(existing.apiUrl);

  const tokenInput = new TextInputBuilder()
    .setCustomId("token")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(existing ? "Leave blank to keep the current token" : "From config/rift-bot.toml")
    .setMaxLength(200)
    .setRequired(!existing);

  const addressInput = new TextInputBuilder()
    .setCustomId("address")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("play.example.com")
    .setMaxLength(100)
    .setRequired(false);
  if (existing?.displayAddress) addressInput.setValue(existing.displayAddress);

  const modal = new ModalBuilder()
    .setCustomId(modalId)
    .setTitle("Rift Bot setup")
    .addLabelComponents(
      new LabelBuilder().setLabel("Mod API URL").setTextInputComponent(urlInput),
      new LabelBuilder().setLabel("API token").setTextInputComponent(tokenInput),
      new LabelBuilder()
        .setLabel("Server address shown to players")
        .setDescription("Optional. Shown in the status message.")
        .setTextInputComponent(addressInput),
    );

  await interaction.showModal(modal);
  const submit = await interaction
    .awaitModalSubmit({ time: TIMEOUT_MS, filter: (i) => i.customId === modalId && i.user.id === interaction.user.id })
    .catch(() => null);
  if (!submit || !submit.inCachedGuild()) return;

  await submit.deferReply({ flags: MessageFlags.Ephemeral });

  let apiUrl: string;
  try {
    apiUrl = normalizeBaseUrl(submit.fields.getTextInputValue("url"));
  } catch (e) {
    await submit.editReply(e instanceof RiftApiError ? e.message : "Invalid URL.");
    return;
  }
  const token = submit.fields.getTextInputValue("token").trim() || existing?.token;
  if (!token) {
    await submit.editReply("A token is required. Find it in `config/rift-bot.toml` on the Minecraft server.");
    return;
  }
  const displayAddress = submit.fields.getTextInputValue("address").trim() || null;

  let summary: string;
  try {
    const status = await ctx.api.getStatus({ url: apiUrl, token });
    summary = `✅ Connected to a **${escapeMarkdown(status.version)}** server (${status.players.online}/${status.players.max} players).`;
    if (!status.whitelistEnabled) {
      summary += "\n⚠️ The server's whitelist is turned off, so whitelisting won't restrict who can join. Enable it with `/whitelist on`.";
    }
  } catch (e) {
    await submit.editReply(`❌ ${describeConnectionError(e)}\nRun \`/rift setup\` again to retry.`);
    return;
  }

  const host = new URL(apiUrl).hostname.replace(/^\[|\]$/g, "");
  if (apiUrl.startsWith("http://") && host !== "localhost" && !isBlockedAddress(host)) {
    summary +=
      "\n⚠️ This URL uses plain `http://` over the internet, so the token is sent unencrypted. " +
      "Put an HTTPS reverse proxy (like Caddy) in front of the mod.";
  }

  let channelId = existing?.channelId ?? submit.channelId;
  let roleId = existing?.roleId ?? null;

  const channelSelect = new ChannelSelectMenuBuilder()
    .setCustomId("channel")
    .setPlaceholder("Channel for whitelist requests")
    .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    .setMinValues(1)
    .setMaxValues(1);
  if (channelId) channelSelect.setDefaultChannels(channelId);

  const roleSelect = new RoleSelectMenuBuilder()
    .setCustomId("role")
    .setPlaceholder("Role allowed to request (optional: anyone in the channel)")
    .setMinValues(0)
    .setMaxValues(1);
  if (roleId) roleSelect.setDefaultRoles(roleId);

  const reply = await submit.editReply({
    content: `${summary}\n\nPick where whitelist requests are allowed, and optionally who can make them:`,
    components: [
      new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(channelSelect),
      new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(roleSelect),
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId("save").setLabel("Save").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary),
      ),
    ],
  });

  const collector = reply.createMessageComponentCollector({
    time: TIMEOUT_MS,
    filter: (i) => i.user.id === interaction.user.id,
  });

  collector.on("collect", async (i) => {
    if (i.componentType === ComponentType.ChannelSelect) {
      channelId = i.values[0] ?? channelId;
      await i.deferUpdate();
    } else if (i.componentType === ComponentType.RoleSelect) {
      roleId = i.values[0] ?? null;
      await i.deferUpdate();
    } else if (i.customId === "cancel") {
      collector.stop("cancelled");
      await i.update({ content: "Setup cancelled. Nothing was saved.", components: [] });
    } else if (i.customId === "save") {
      if (!channelId) {
        await i.reply({ content: "Pick a channel first.", flags: MessageFlags.Ephemeral });
        return;
      }
      ctx.store.saveSetup({ guildId: interaction.guildId, apiUrl, token, channelId, roleId, displayAddress });
      ctx.widget.forget(interaction.guildId);
      collector.stop("saved");

      const lines = [
        "✅ **Saved.**",
        `Whitelist requests: <#${channelId}>${roleId ? ` by members with <@&${roleId}>` : " by anyone who can use that channel"}.`,
      ];
      const channel = interaction.guild.channels.cache.get(channelId);
      const me = interaction.guild.members.me;
      if (channel && me && !channel.permissionsFor(me).has(PermissionFlagsBits.ViewChannel)) {
        lines.push(`⚠️ I can't see <#${channelId}>. Give me View Channel there.`);
      }
      if (!existing?.statusMessageId) lines.push("Next: run `/rift status` in the channel where the status message should live.");
      await i.update({ content: lines.join("\n"), components: [], allowedMentions: { parse: [] } });
    }
  });

  collector.on("end", async (_collected, reason) => {
    if (reason === "time") {
      await submit.editReply({ content: "Setup timed out. Nothing was saved.", components: [] }).catch(() => {});
    }
  });
}

function describeConnectionError(e: unknown): string {
  if (!(e instanceof RiftApiError)) return "Unexpected error while contacting the server.";
  switch (e.code) {
    case "unauthorized":
      return "The server rejected the token. Copy it again from `config/rift-bot.toml`.";
    case "not_found":
      return "That address responded, but it doesn't look like the Rift Bot API. Check the URL and port.";
    default:
      return e.message;
  }
}
