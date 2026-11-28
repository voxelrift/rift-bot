function env(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

function required(name: string): string {
  const value = env(name);
  if (!value) {
    console.error(`Missing required environment variable ${name} (see .env.example)`);
    process.exit(1);
  }
  return value;
}

const interval = Number.parseInt(env("STATUS_INTERVAL_SECONDS", "60"), 10);

export const config = {
  discordToken: required("DISCORD_TOKEN"),
  devGuildId: env("DEV_GUILD_ID") || undefined,
  encryptionKey: env("ENCRYPTION_KEY") || undefined,
  databasePath: env("DATABASE_PATH", "data/rift-bot.db"),
  allowPrivateHosts: env("ALLOW_PRIVATE_HOSTS", "false").toLowerCase() === "true",
  // floor of 30s keeps status edits well under Discord's rate limits.
  statusIntervalMs: Math.max(30, Number.isFinite(interval) ? interval : 60) * 1000,
} as const;
