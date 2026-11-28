package org.voxelrift.bot;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class RiftBotConfig {
    public static final String FILE_NAME = "rift-bot.toml";

    public String host = "127.0.0.1";
    public int port = 8765;
    public String token = "";
    public boolean publicStatus = false;

    public static RiftBotConfig load(Path configDir) {
        Path file = configDir.resolve(FILE_NAME);
        RiftBotConfig config = new RiftBotConfig();
        boolean dirty = !Files.exists(file);

        if (!dirty) {
            try {
                Map<String, String> values = parse(Files.readAllLines(file, StandardCharsets.UTF_8));
                config.host = values.getOrDefault("host", config.host);
                config.port = parseInt(values.get("port"), config.port);
                config.token = values.getOrDefault("token", "");
                config.publicStatus = Boolean.parseBoolean(values.getOrDefault("public_status", "false"));
                dirty = !values.keySet().containsAll(List.of("host", "port", "token", "public_status"));
            } catch (IOException e) {
                RiftBot.LOGGER.error("Failed to read {}, using defaults", file, e);
            }
        }

        if (config.token.isBlank()) {
            config.token = generateToken();
            dirty = true;
            RiftBot.LOGGER.info("Generated a new API token in {}", file);
        }

        if (dirty) {
            try {
                Files.createDirectories(configDir);
                Files.writeString(file, config.serialize(), StandardCharsets.UTF_8);
            } catch (IOException e) {
                RiftBot.LOGGER.error("Failed to write {}", file, e);
            }
        }
        return config;
    }

    private String serialize() {
        return """
                # Rift Bot HTTP API
                # Address to bind. Keep 127.0.0.1 unless another machine needs access,
                # and put a reverse proxy with HTTPS (e.g. Caddy) in front if you expose it.
                host = "%s"
                port = %d

                # Secret the Discord bot sends as "Authorization: Bearer <token>".
                # Delete this line and restart to generate a new one.
                # Never expose this token publicly. If a request from a user's browser, or non-serverside is required,
                # use "public_status" below.
                token = "%s"

                # Allow GET /api/v1/status without a token (e.g. for a status webpage).
                # Typically, I recommend just using the token on a serverside backend, instead of allowing public access.
               
                public_status = %s
                """.formatted(escape(host), port, escape(token), publicStatus);
    }

    private static Map<String, String> parse(List<String> lines) {
        Map<String, String> values = new HashMap<>();
        for (String raw : lines) {
            String line = raw.strip();
            if (line.isEmpty() || line.startsWith("#") || line.startsWith("[")) continue;
            int eq = line.indexOf('=');
            if (eq < 0) continue;
            String key = line.substring(0, eq).strip();
            String value = line.substring(eq + 1).strip();
            if (value.startsWith("\"")) {
                int end = value.lastIndexOf('"');
                value = end > 0 ? unescape(value.substring(1, end)) : value.substring(1);
            } else {
                int hash = value.indexOf('#');
                if (hash >= 0) value = value.substring(0, hash).strip();
            }
            values.put(key, value);
        }
        return values;
    }

    private static int parseInt(String value, int fallback) {
        if (value == null) return fallback;
        try {
            return Integer.parseInt(value);
        } catch (NumberFormatException e) {
            RiftBot.LOGGER.warn("Invalid number '{}' in {}, using {}", value, FILE_NAME, fallback);
            return fallback;
        }
    }

    private static String generateToken() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String escape(String s) {
        return s.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private static String unescape(String s) {
        return s.replace("\\\"", "\"").replace("\\\\", "\\");
    }
}
