import {
	bool,
	type FacetHost,
	invalid,
	method,
	obj,
	type PiRoamPrincipal,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { Request, Waiting } from "./contract.ts";
import { messages } from "./messages.ts";
import { sidebarPlugin } from "./plugin.ts";

const ACCEPT_MS = 8_000;
const READ_MS = 30_000;
/** A person may have to say yes first (the extension waits two minutes for it), then the page loads. */
const WRITE_MS = 140_000;

/** Every session's requests, shared by the workers' and the pages' objects. In memory only: page content is never stored here. */
export const Queue = sidebarPlugin.local("queue", {
	version: 1,
	params: {},
	members: {
		waiting: Waiting,
		ask: method(obj({ session: SessionId, request: Request }), str()),
		accept: method(obj({ id: str(), session: SessionId }), bool()),
		answer: method(obj({ id: str(), session: SessionId, ok: bool(), body: str() })),
	},
});

type Pending = { readonly done: PromiseWithResolvers<string>; timer: NodeJS.Timeout };

function failure(reason: string) {
	return invalid("args", `sidebar.tabs: ${reason}`, { message: messages.message("error", reason) });
}

export function serveQueue(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Queue, (_params, self) => {
		const waiting = self.writable<Static<typeof Waiting>>([]);
		const pending = new Map<string, Pending>();
		let ended = false;
		const over = (id: string) => {
			if (!ended) waiting.set(waiting.value.filter((one) => one.id !== id));
		};
		const failLater = (id: string, ms: number, reason: string) =>
			setTimeout(() => pending.get(id)?.done.reject(failure(reason)), ms);
		self.open(
			async () => null,
			() => {
				ended = true;
				for (const { done } of pending.values())
					done.reject(failure("The sidebar plugin was reloaded. Try again."));
			},
		);
		return {
			waiting: self.derive([waiting], ([rows]) => rows),
			ask: async ({ session, request }, ctx) => {
				const id = crypto.randomUUID();
				const done = Promise.withResolvers<string>();
				const closed = "Chrome's sidebar isn't open and connected. Ask the person to open it, on any chat.";
				const entry: Pending = { done, timer: failLater(id, ACCEPT_MS, closed) };
				const stop = () => done.reject(failure("Stopped."));
				pending.set(id, entry);
				ctx.abortSignal?.addEventListener("abort", stop, { once: true });
				waiting.set([...waiting.value, { id, session, request, taken: false }]);
				try {
					return await done.promise;
				} finally {
					clearTimeout(entry.timer);
					ctx.abortSignal?.removeEventListener("abort", stop);
					pending.delete(id);
					over(id);
				}
			},
			accept: async ({ id, session }) => {
				const entry = pending.get(id);
				const one = waiting.value.find((each) => each.id === id && each.session === session);
				if (entry === undefined || one === undefined || one.taken) return false;
				clearTimeout(entry.timer);
				const reads = one.request.action === "tabs" || one.request.action === "read";
				entry.timer = failLater(id, reads ? READ_MS : WRITE_MS, "The browser took too long.");
				waiting.set(waiting.value.map((each) => (each.id === id ? { ...each, taken: true } : each)));
				return true;
			},
			answer: async ({ id, session, ok, body }) => {
				if (!waiting.value.some((one) => one.id === id && one.session === session)) return null;
				const done = pending.get(id)?.done;
				if (ok) done?.resolve(body);
				else done?.reject(failure(body));
				return null;
			},
		};
	});
}
