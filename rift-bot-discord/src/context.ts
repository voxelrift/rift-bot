import type { RiftApi } from "./api/client.ts";
import type { StatusWidget } from "./status/widget.ts";
import type { GuildStore } from "./store/db.ts";

export interface BotContext {
  api: RiftApi;
  store: GuildStore;
  widget: StatusWidget;
}
