import type { Request } from "./contract.ts";
import { EXTENSION_ORIGIN } from "./plugin.ts";

/** Whether this page is framed (the server's `frame-ancestors` lets only the extension do it). */
export const framed = typeof window !== "undefined" && window.parent !== window;

/** Asks the sidebar around this page; the browser delivers the message to the extension's origin alone. */
export function askExtension(id: string, request: Request): Promise<{ readonly ok: boolean; readonly body: string }> {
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
			() => finish({ ok: false, body: "The sidebar didn't answer." }),
			request.action === "read" || request.action === "tabs" ? 25_000 : 135_000,
		);
		window.addEventListener("message", heard);
		window.parent.postMessage({ type: "sidebar:ask", id, request }, EXTENSION_ORIGIN);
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

/** Tells the sidebar which chat shows, so it opens there next time. */
export function tellWhere(): void {
	window.parent.postMessage({ type: "sidebar:at", path: location.pathname }, EXTENSION_ORIGIN);
}

/** Tells the sidebar the agent no longer waits for request `id`: it must not act on it any more. */
export function cancelInExtension(id: string): void {
	window.parent.postMessage({ type: "sidebar:cancel", id }, EXTENSION_ORIGIN);
}
