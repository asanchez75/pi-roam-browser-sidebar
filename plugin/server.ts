import { allow, contribute, defineFacet, deny, until, Workspace } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { admitOwner, callerOfPrincipal, givesTo, Http, Things } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { onlyOwners } from "./access.ts";
import { ACTIONS, Requests, Sidebar, SidebarActionsKind, SidebarToolsKind, TOOLS } from "./contract.ts";
import { messages } from "./messages.ts";
import { EXTENSION_ORIGIN, sidebarPlugin } from "./plugin.ts";
import { Queue, serveQueue } from "./queue.ts";

const switches = sidebarPlugin.thingValue(SidebarToolsKind, "switches", switchesValue(TOOLS));
const actions = sidebarPlugin.thingValue(SidebarActionsKind, "action-switches", switchesValue(ACTIONS));
const present = allow({});
const absent = deny("sidebar.tabs: access denied", messages.message("denied"));

export default defineFacet((host) => {
	serveToolSwitches(host, SidebarToolsKind, TOOLS, switches);
	serveToolSwitches(host, SidebarActionsKind, ACTIONS, actions);
	// Pi refuses every frame; this one extension's pages may show it.
	contribute(host, sidebarPlugin.id("framer"), (self) => self.contribute(Http, { framers: [EXTENSION_ORIGIN] }));
	serveQueue(host);
	host.serve(
		Sidebar,
		({ session }, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			const queue = self.get(Queue, {});
			return {
				ask: async (request, ctx) => {
					await onlyOwners(things, session, "worker", ctx);
					return queue.ask({ session, request }, ctx);
				},
			};
		},
		{
			admit: ({ session }, principal, self) => {
				const answers = givesTo(self, session, callerOfPrincipal(principal));
				return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? present : absent));
			},
		},
	);
	host.serve(
		Requests,
		(_params, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			const queue = self.get(Queue, {});
			return {
				waiting: queue.waiting,
				accept: async ({ id, session }, ctx) => {
					await onlyOwners(things, session, "person", ctx);
					const workspace = await ctx.get(Workspace, { workspace: session });
					const info = await until(workspace.info, (value) => value !== undefined, ctx);
					if (!(await queue.accept({ id, session }, ctx))) return null;
					return info.present ? info.name : "";
				},
				answer: async (answer, ctx) => {
					// Again: the session may have been shared while the page was read.
					await onlyOwners(things, answer.session, "person", ctx);
					return queue.answer(answer, ctx);
				},
			};
		},
		{ admit: admitOwner },
	);
});
