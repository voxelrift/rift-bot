# Rift Bot
This is a small Discord bot I created to use with small servers with friends. It has the following features
- Whitelist management: Users can type a command in specified channels to request a whitelist on the server
- Performance / status widget: A small persistent chat widget that shows the status of the server, along with the IP, and player count.

### Mod
The mod is built on Architectury (Fabric / NeoForge) for version 1.21.1. I will update it when I find I need it for another version personally. Please don't create a ton of issues asking for updates.
It works using a small off-thread HTTP server accepting a POST request for the whitelist, and a GET request for stats. You can also use this to get data for a status webpage as well.
> [!WARNING]
> Exposing the mod's HTTP server directly to the internet can be potentially dangerous! Please use a reverse-proxy with HTTPS such as Caddy to protect your token, rate limit, and prevent unauthorized access.

### Setup
1. Install the mod and view the config file (config/rift-bot.toml) and find your token. By default the mod listens only on the localhost (127.0.0.1). If you would like to use this with other services, you can adjust this accordingly. Keep in mind the warning above.
2. Add the Discord bot to your server. You can choose to run the bot yourself, or use the public one. 
3. Choose a channel for the Discord bot to use, make sure it has read and write permissions. 
4. Run `/rift setup`, for an interactive setup. This will require your server's IP (127.0.0.1 if the bot is on the same machine as the server, or your public IP if using the public bot, be sure the port is open), and the token from the config file from before. You may also optionally choose a role that has permission to request whitelist.
5. Run `/rift status` to create the status message.
6. Run `/rift whitelist <name>` to whitelist an account as a test. Any user with the specified role can request. You can also just restrict the channel's permissions.