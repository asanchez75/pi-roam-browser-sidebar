import {
	arr,
	bool,
	int,
	method,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { sidebarPlugin } from "./plugin.ts";

export const TOOLS = ["tabs", "read"] as const;
export const ACTIONS = ["interact", "navigate"] as const;
export const SidebarToolsKind = sidebarPlugin.thing("tools", toolSwitches(TOOLS, "Chrome sidebar tools"));
/** Acting has switches of its own, apart from reading. */
export const SidebarActionsKind = sidebarPlugin.thing("act", toolSwitches(ACTIONS, "Chrome sidebar actions"));

export const INTERACT = [
	"click",
	"fill",
	"press",
	"scroll",
	"set_text",
	"set_html",
	"set_attribute",
	"remove",
] as const;
export const NAVIGATE = ["open", "go", "back", "forward", "reload", "activate", "close"] as const;

/** What the agent asks of the browser; the extension decides, by the person's switches and yes, whether it happens. */
export const Request = obj({
	action: oneOf(...TOOLS, ...ACTIONS),
	op: opt(oneOf(...INTERACT, ...NAVIGATE)),
	tab: opt(int()),
	format: opt(oneOf("text", "html", "controls")),
	selector: opt(str({ max: 1_000 })),
	value: opt(str({ max: 50_000 })),
	attribute: opt(str({ max: 100 })),
	url: opt(str({ max: 4_000 })),
});
export type Request = Static<typeof Request>;

/** The requests the agent waits for; `taken` once a sidebar works on it. One that leaves the list is over. */
export const Waiting = arr(obj({ id: str(), request: Request, taken: bool() }));

/** A session's way to the sidebar showing it: its worker asks, the owner's page there accepts and answers. */
export const Sidebar = sidebarPlugin.remote("sidebar", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { waiting: Waiting },
	methods: {
		/** The agent's request, answered as JSON. */
		ask: method(Request, str()),
		/** True for the one page that takes the request. */
		accept: method(obj({ id: str() }), bool()),
		answer: method(obj({ id: str(), ok: bool(), body: str() })),
	},
});
