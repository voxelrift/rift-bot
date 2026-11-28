import { Client, Events, GatewayIntentBits, MessageFlags } from "discord.js";
import { RiftApi } from "./api/client.ts";
import { handleRift, riftCommand } from "./commands/rift.ts";
import { config } from "./config.ts";
import type { BotContext } from "./context.ts";
import { StatusWidget } from "./status/widget.ts";
import { TokenCipher } from "./store/crypto.ts";
import { GuildStore } from "./store/db.ts";

const store = new GuildStore(config.databasePath, TokenCipher.load(config.encryptionKey, config.databasePath));
const api = new RiftApi({ allowPrivateHosts: config.allowPrivateHosts });
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const widget = new StatusWidget(client, store, api, config.statusIntervalMs);
const ctx: BotContext = { api, store, widget };

client.once(Events.ClientReady, async (ready) => {
  const commands = [riftCommand.toJSON()];
  if (config.devGuildId) {
    await ready.application.commands.set(commands, config.devGuildId);
    console.log(`Registered commands in dev guild ${config.devGuildId}`);
  } else {
    await ready.application.commands.set(commands);
    console.log("Registered global commands (may take a few minutes to appear)");
  }
  if (config.allowPrivateHosts) console.log("ALLOW_PRIVATE_HOSTS is on: private/local server addresses are allowed");

  widget.start();
  console.log(`Logged in as ${ready.user.tag} in ${ready.guilds.cache.size} server(s)`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== "rift") return;
  try {
    await handleRift(interaction, ctx);
  } catch (e) {
    console.error(`/rift ${interaction.options.getSubcommand(false) ?? ""} failed:`, e);
    const reply = { content: "Something went wrong. Please try again.", flags: MessageFlags.Ephemeral } as const;
    if (interaction.deferred || interaction.replied) await interaction.followUp(reply).catch(() => {});
    else await interaction.reply(reply).catch(() => {});
  }
});

// bot removed so we drop its config and stored token.
client.on(Events.GuildDelete, (guild) => {
  store.delete(guild.id);
  widget.forget(guild.id);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    widget.stop();
    await client.destroy();
    process.exit(0);
  });
}

await client.login(config.discordToken);
