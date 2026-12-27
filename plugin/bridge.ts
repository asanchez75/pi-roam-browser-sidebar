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

/** Tells the sidebar which chat shows, so it opens there next time. */
export function tellWhere(): void {
	window.parent.postMessage({ type: "sidebar:at", path: location.pathname }, EXTENSION_ORIGIN);
}

/** Tells the sidebar the agent no longer waits for request `id`: it must not act on it any more. */
export function cancelInExtension(id: string): void {
	window.parent.postMessage({ type: "sidebar:cancel", id }, EXTENSION_ORIGIN);
}
