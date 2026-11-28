package org.voxelrift.bot.neoforge;

import net.neoforged.fml.common.Mod;
import net.neoforged.fml.loading.FMLPaths;

import org.voxelrift.bot.RiftBot;

@Mod(RiftBot.MOD_ID)
public final class RiftBotNeoForge {
    public RiftBotNeoForge() {
        RiftBot.init(FMLPaths.CONFIGDIR.get());
    }
}
