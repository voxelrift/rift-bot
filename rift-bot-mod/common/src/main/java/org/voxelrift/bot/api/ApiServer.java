package org.voxelrift.bot.api;

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;
import com.mojang.authlib.GameProfile;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.Whitelist;
import net.minecraft.server.WhitelistEntry;
import org.voxelrift.bot.RiftBot;
import org.voxelrift.bot.RiftBotConfig;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Optional;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

public final class ApiServer {
    private static final Gson GSON = new Gson();
    private static final Pattern USERNAME = Pattern.compile("^[A-Za-z0-9_]{3,16}$");
    private static final int MAX_BODY_BYTES = 1024;
    private static final long SERVER_THREAD_TIMEOUT_SECONDS = 5;

    private final MinecraftServer server;
    private final StatusTracker status;
    private final byte[] token;
    private final boolean publicStatus;
    private final HttpServer http;
    private final ExecutorService executor;

    public ApiServer(MinecraftServer server, StatusTracker status, RiftBotConfig config) throws IOException {
        this.server = server;
        this.status = status;
        this.token = config.token.getBytes(StandardCharsets.UTF_8);
        this.publicStatus = config.publicStatus;

        AtomicInteger threadId = new AtomicInteger();
        this.executor = Executors.newFixedThreadPool(2, r -> {
            Thread t = new Thread(r, "RiftBot-HTTP-" + threadId.incrementAndGet());
            t.setDaemon(true);
            return t;
        });

        this.http = HttpServer.create(new InetSocketAddress(config.host, config.port), 0);
        this.http.setExecutor(executor);
        this.http.createContext("/api/v1/status", ex -> handle(ex, this::status));
        this.http.createContext("/api/v1/whitelist", ex -> handle(ex, this::whitelist));
        this.http.createContext("/", ex -> handle(ex, e -> error(e, 404, "not_found", "Unknown endpoint")));
    }

    public void start() {
        http.start();
        RiftBot.LOGGER.info("Rift Bot API listening on {}", http.getAddress());
    }

    public void stop() {
        http.stop(0);
        executor.shutdownNow();
    }

    @FunctionalInterface
    private interface Handler {
        void handle(HttpExchange exchange) throws IOException;
    }

    private void handle(HttpExchange exchange, Handler handler) {
        try (exchange) {
            handler.handle(exchange);
        } catch (Exception e) {
            RiftBot.LOGGER.error("Rift Bot API request failed", e);
            try {
                error(exchange, 500, "internal_error", "Internal server error");
            } catch (IOException ignored) {
                // Response may already be committed.
            }
        }
    }

    // GET /api/v1/status
    private void status(HttpExchange exchange) throws IOException {
        if (!exactPath(exchange, "/api/v1/status")) return;
        if (!method(exchange, "GET")) return;

        boolean authorized = isAuthorized(exchange);
        if (!authorized && !publicStatus) {
            error(exchange, 401, "unauthorized", "Missing or invalid token");
            return;
        }

        StatusTracker.Snapshot snapshot = status.latest();
        if (snapshot == null) {
            error(exchange, 503, "starting", "Server is still starting");
            return;
        }
        send(exchange, 200, authorized ? snapshot.full() : snapshot.publicView());
    }

    // POST /api/v1/whitelist {"name": "Steve"}
    private void whitelist(HttpExchange exchange) throws IOException {
        if (!exactPath(exchange, "/api/v1/whitelist")) return;
        if (!method(exchange, "POST")) return;
        if (!isAuthorized(exchange)) {
            error(exchange, 401, "unauthorized", "Missing or invalid token");
            return;
        }

        String name = readName(exchange);
        if (name == null) {
            error(exchange, 400, "invalid_body", "Expected JSON body {\"name\": \"<username>\"}");
            return;
        }
        if (!USERNAME.matcher(name).matches()) {
            error(exchange, 400, "invalid_name", "Usernames are 3-16 characters: letters, numbers, underscore");
            return;
        }

        Optional<GameProfile> lookup = server.getUserCache() == null
                ? Optional.empty()
                : server.getUserCache().findByName(name);
        if (lookup.isEmpty()) {
            error(exchange, 404, "unknown_player", "No Minecraft account named " + name);
            return;
        }
        GameProfile profile = lookup.get();

        boolean added;
        try {
            added = server.submit(() -> {
                Whitelist list = server.getPlayerManager().getWhitelist();
                if (list.isAllowed(profile)) return false;
                list.add(new WhitelistEntry(profile));
                return true;
            }).get(SERVER_THREAD_TIMEOUT_SECONDS, TimeUnit.SECONDS);
        } catch (Exception e) {
            RiftBot.LOGGER.error("Failed to whitelist {}", profile.getName(), e);
            error(exchange, 503, "server_busy", "Server did not respond in time");
            return;
        }

        JsonObject body = new JsonObject();
        body.addProperty("name", profile.getName());
        body.addProperty("uuid", profile.getId().toString());
        body.addProperty("whitelistEnabled", server.getPlayerManager().isWhitelistEnabled());

        if (!added) {
            body.addProperty("error", "already_whitelisted");
            body.addProperty("message", profile.getName() + " is already whitelisted");
            send(exchange, 409, body);
            return;
        }
        RiftBot.LOGGER.info("Whitelisted {} ({}) via Rift Bot API from {}",
                profile.getName(), profile.getId(), exchange.getRemoteAddress());
        send(exchange, 200, body);
    }

    private String readName(HttpExchange exchange) throws IOException {
        byte[] raw;
        try (InputStream in = exchange.getRequestBody()) {
            raw = in.readNBytes(MAX_BODY_BYTES + 1);
        }
        if (raw.length > MAX_BODY_BYTES) return null;
        try {
            JsonElement json = JsonParser.parseString(new String(raw, StandardCharsets.UTF_8));
            if (!json.isJsonObject()) return null;
            JsonElement name = json.getAsJsonObject().get("name");
            return name != null && name.isJsonPrimitive() && name.getAsJsonPrimitive().isString()
                    ? name.getAsString().strip()
                    : null;
        } catch (JsonParseException | IllegalStateException e) {
            return null;
        }
    }

    private boolean isAuthorized(HttpExchange exchange) {
        String header = exchange.getRequestHeaders().getFirst("Authorization");
        if (header == null || !header.startsWith("Bearer ")) return false;
        byte[] given = header.substring("Bearer ".length()).strip().getBytes(StandardCharsets.UTF_8);
        return MessageDigest.isEqual(given, token);
    }

    private static boolean exactPath(HttpExchange exchange, String path) throws IOException {
        String requested = exchange.getRequestURI().getPath();
        if (requested.equals(path) || requested.equals(path + "/")) return true;
        error(exchange, 404, "not_found", "Unknown endpoint");
        return false;
    }

    private static boolean method(HttpExchange exchange, String expected) throws IOException {
        if (exchange.getRequestMethod().equalsIgnoreCase(expected)) return true;
        exchange.getResponseHeaders().set("Allow", expected);
        error(exchange, 405, "method_not_allowed", "Use " + expected);
        return false;
    }

    private static void error(HttpExchange exchange, int status, String code, String message) throws IOException {
        JsonObject body = new JsonObject();
        body.addProperty("error", code);
        body.addProperty("message", message);
        send(exchange, status, body);
    }

    private static void send(HttpExchange exchange, int status, JsonObject body) throws IOException {
        byte[] bytes = GSON.toJson(body).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(status, bytes.length);
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }
}
