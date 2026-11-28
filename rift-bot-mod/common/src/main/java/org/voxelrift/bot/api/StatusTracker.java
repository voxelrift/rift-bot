package org.voxelrift.bot.api;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.server.MinecraftServer;

public final class StatusTracker {
    private static final int UPDATE_INTERVAL_TICKS = 20;

    private final long startedAtMillis = System.currentTimeMillis();
    private volatile Snapshot latest;

    /** holds the public (possibly player-list-free) and full versions of the status JSON. */
    public record Snapshot(JsonObject full, JsonObject publicView) {}

    public void onServerTick(MinecraftServer server) {
        if (latest == null || server.getTicks() % UPDATE_INTERVAL_TICKS == 0) {
            latest = capture(server);
        }
    }

    public Snapshot latest() {
        return latest;
    }

    private Snapshot capture(MinecraftServer server) {
        double mspt = server.getAverageNanosPerTick() / 1_000_000.0;
        float tickRate = server.getTickManager().getTickRate();
        double tps = mspt <= 0 ? tickRate : Math.min(tickRate, 1000.0 / mspt);

        JsonObject performance = new JsonObject();
        performance.addProperty("tps", round(tps));
        performance.addProperty("mspt", round(mspt));
        performance.addProperty("targetTps", tickRate);

        JsonObject players = new JsonObject();
        players.addProperty("online", server.getCurrentPlayerCount());
        players.addProperty("max", server.getMaxPlayerCount());

        JsonObject base = new JsonObject();
        base.addProperty("version", server.getVersion());
        base.addProperty("motd", server.getServerMotd());
        base.add("players", players);
        base.add("performance", performance);
        base.addProperty("uptimeSeconds", (System.currentTimeMillis() - startedAtMillis) / 1000);
        base.addProperty("whitelistEnabled", server.getPlayerManager().isWhitelistEnabled());

        JsonObject publicView = base.deepCopy();

        JsonArray list = new JsonArray();
        for (String name : server.getPlayerNames()) list.add(name);
        base.getAsJsonObject("players").add("list", list);
        // hides online player names for unauthenticated requests
        if (!server.hideOnlinePlayers()) {
            publicView.getAsJsonObject("players").add("list", list.deepCopy());
        }

        return new Snapshot(base, publicView);
    }

    private static double round(double value) {
        return Math.round(value * 100.0) / 100.0;
    }
}
