package org.voxelrift.bot.fabric;

import net.fabricmc.api.ModInitializer;
import net.fabricmc.loader.api.FabricLoader;

import org.voxelrift.bot.RiftBot;

public final class RiftBotFabric implements ModInitializer {
    @Override
    public void onInitialize() {
        RiftBot.init(FabricLoader.getInstance().getConfigDir());
    }
}
