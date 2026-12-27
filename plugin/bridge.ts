import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { Request } from "./contract.ts";
import { EXTENSION_ORIGIN } from "./plugin.ts";

/** Whether this page is framed (the server's `frame-ancestors` lets only the extension do it). */
export const framed = typeof window !== "undefined" && window.parent !== window;

/** Asks the sidebar around this page; the browser delivers the message to the extension's origin alone. */
export function askExtension(one: {
	readonly id: string;
	readonly session: SessionId;
	readonly chat: string;
	readonly request: Request;
}): Promise<{ readonly ok: boolean; readonly body: string }> {
	const { id, request } = one;
	return new Promise((resolve) => {
		const finish = (answer: { readonly ok: boolean; readonly body: string }) => {
			clearTimeout(timer);
			window.removeEventListener("message", heard);
			resolve(answer);
		};
		const heard = (event: MessageEvent) => {
			if (event.source !== window.parent || event.origin !== EXTENSION_ORIGIN) return;
			if (event.data?.type !== "sidebar:answer" || event.data.id !== id) return;
			const { answer } = event.data;
			finish(
				answer.ok ? { ok: true, body: JSON.stringify(answer.value) } : { ok: false, body: String(answer.error) },
			);
		};
		const timer = setTimeout(
			() => {
				// The agent is told it failed: a question still waiting for its turn must not be acted on later.
				cancelInExtension(id);
				finish({ ok: false, body: "Nobody answered in the sidebar in time." });
			},
			request.action === "read" || request.action === "tabs" ? 25_000 : 135_000,
		);
		window.addEventListener("message", heard);
		window.parent.postMessage({ type: "sidebar:ask", ...one }, EXTENSION_ORIGIN);
	});
}

/** Tells the sidebar whether this page is signed in and connected, now and when it asks; returns the stop. */
export function tellConnected(connected: boolean): () => void {
	const tell = () => window.parent.postMessage({ type: "sidebar:connected", connected }, EXTENSION_ORIGIN);
	const heard = (event: MessageEvent) => {
		if (event.source !== window.parent || event.origin !== EXTENSION_ORIGIN) return;
		if (event.data?.type === "sidebar:hello") tell();
	};
	window.addEventListener("message", heard);
	tell();
	return () => window.removeEventListener("message", heard);
}

/** Calls `leave` when the person presses Disconnect in the sidebar, and tells it if that fails; returns the stop. */
export function onDisconnect(leave: () => Promise<string | undefined>): () => void {
	const heard = async (event: MessageEvent) => {
		if (event.source !== window.parent || event.origin !== EXTENSION_ORIGIN) return;
		if (event.data?.type !== "sidebar:sign-out") return;
		const error = await leave();
		if (error !== undefined) window.parent.postMessage({ type: "sidebar:sign-out-failed", error }, EXTENSION_ORIGIN);
	};
	window.addEventListener("message", heard);
	return () => window.removeEventListener("message", heard);
}

/** Tells the sidebar which chat shows, so it opens there next time and knows whose tab is the one in front. */
export function tellWhere(session: SessionId): () => void {
	const at = { type: "sidebar:at", session, path: location.pathname };
	window.parent.postMessage(at, EXTENSION_ORIGIN);
	return () => window.parent.postMessage({ type: "sidebar:left", session }, EXTENSION_ORIGIN);
}

/** Tells the sidebar the agent no longer waits for request `id`: it must not act on it any more. */
export function cancelInExtension(id: string): void {
	window.parent.postMessage({ type: "sidebar:cancel", id }, EXTENSION_ORIGIN);
}
