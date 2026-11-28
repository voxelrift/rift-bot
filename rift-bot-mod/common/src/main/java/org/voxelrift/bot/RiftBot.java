package org.voxelrift.bot;

import com.mojang.logging.LogUtils;
import dev.architectury.event.events.common.LifecycleEvent;
import dev.architectury.event.events.common.TickEvent;
import org.slf4j.Logger;
import org.voxelrift.bot.api.ApiServer;
import org.voxelrift.bot.api.StatusTracker;

import java.nio.file.Path;

public final class RiftBot {
    public static final String MOD_ID = "rift_bot";
    public static final Logger LOGGER = LogUtils.getLogger();

    private static StatusTracker status;
    private static ApiServer api;

    private RiftBot() {}

    public static void init(Path configDir) {
        LifecycleEvent.SERVER_STARTED.register(server -> {
            if (!server.isDedicated()) return;

            RiftBotConfig config = RiftBotConfig.load(configDir);
            status = new StatusTracker();
            status.onServerTick(server);
            try {
                api = new ApiServer(server, status, config);
                api.start();
            } catch (Exception e) {
                LOGGER.error("Failed to start Rift Bot API on {}:{}", config.host, config.port, e);
                api = null;
            }
        });

        TickEvent.SERVER_POST.register(server -> {
            if (status != null) status.onServerTick(server);
        });

        LifecycleEvent.SERVER_STOPPING.register(server -> {
            if (api != null) {
                api.stop();
                api = null;
            }
            status = null;
        });
    }
}
