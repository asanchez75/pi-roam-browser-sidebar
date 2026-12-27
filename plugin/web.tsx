import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	PageConnection,
	PublicIcon,
	pageHold,
	useAction,
	useHeld,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { signOut } from "@earendil-works/pi-roam/v1/web/sign-in";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useRef } from "react";
import { askExtension, cancelInExtension, framed, onDisconnect, tellConnected, tellWhere } from "./bridge.ts";
import { ACTIONS, Sidebar, SidebarActionsKind, SidebarToolsKind, TOOLS } from "./contract.ts";
import { messages } from "./messages.ts";
import { sidebarPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, Connected);
	// The composer is there whenever a chat shows, at every width: it draws nothing, and carries the chat's requests.
	composerPart(self, { slot: "below", part: sidebarPlugin.id("bridge"), component: Bridge });
	switchesPage(self, SidebarToolsKind, {
		makeRow: CheckRow,
		icon: PublicIcon,
		switches: TOOLS,
		labels: {
			tabs: { label: messages.message("tool", "List shared tabs") },
			read: { label: messages.message("tool", "Read a shared tab") },
		},
		title: messages.message("tools"),
		note: messages.message("note"),
		hiddenLine: messages.message("hidden"),
	});
	switchesPage(self, SidebarActionsKind, {
		makeRow: CheckRow,
		icon: PublicIcon,
		switches: ACTIONS,
		labels: {
			interact: { label: messages.message("tool", "Click, type and edit in a shared tab") },
			navigate: { label: messages.message("tool", "Open, move, switch and close tabs") },
		},
		title: messages.message("actions"),
		note: messages.message("actionsNote"),
		hiddenLine: messages.message("actionsHidden"),
	});
});

/** On every page inside the sidebar: its Connect button follows the connection, and its Disconnect signs out. */
function Connected() {
	return framed ? <Link /> : null;
}

function Link() {
	const state = useRegistry(PageConnection);
	const { overlap } = useAction(undefined);
	const leave = useEffectEvent(async () => {
		const left = await overlap((ctx) => signOut(ctx));
		return left.kind === "failed" ? "Pi couldn't sign it out" : undefined;
	});
	useEffect(() => tellConnected(state === "connected"), [state]);
	useEffect(() => onDisconnect(() => leave()), []);
	return null;
}

function Bridge({ where }: ComposerButtonProps) {
	// Only Pi inside the extension's sidebar can reach the tabs; a normal Pi tab leaves the requests to it.
	if (!framed || where.session === undefined) return null;
	return <Carrier key={where.session} session={where.session} />;
}

function Carrier({ session }: { readonly session: SessionId }) {
	const hold = useHeld(Sidebar, { session }, ["waiting"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const seen = useRef(new Set<string>());
	/** What the sidebar works on for this chat. */
	const running = useRef(new Set<string>());
	const waiting = held?.data.waiting;
	const carry = useEffectEvent(async (one: NonNullable<typeof waiting>[number]) => {
		if (held === undefined) return;
		running.current.add(one.id);
		const accepted = await overlap((ctx) => held.plain.accept({ id: one.id }, ctx));
		if (accepted.kind === "failed" || accepted.value !== true) {
			running.current.delete(one.id);
			return;
		}
		if (!running.current.has(one.id)) return; // over, or another chat, meanwhile
		const answer = await askExtension(one.id, one.request);
		if (!running.current.delete(one.id)) return;
		await overlap((ctx) => held.plain.answer({ id: one.id, ...answer }, ctx));
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: another session is another address.
	useEffect(tellWhere, [session]);
	useEffect(() => {
		if (waiting === undefined) return;
		for (const id of running.current) {
			if (waiting.some((one) => one.id === id)) continue;
			running.current.delete(id);
			cancelInExtension(id);
		}
		for (const one of waiting) {
			if (one.taken || seen.current.has(one.id)) continue;
			seen.current.add(one.id);
			void carry(one);
		}
	}, [waiting]);
	// Another chat, or none: what this one asked is over.
	useEffect(() => {
		const { current } = running;
		return () => {
			for (const id of current) cancelInExtension(id);
			current.clear();
		};
	}, []);
	return null;
}
