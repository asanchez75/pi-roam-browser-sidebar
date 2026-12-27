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
import { ACTIONS, Requests, SidebarActionsKind, SidebarToolsKind, TOOLS } from "./contract.ts";
import { messages } from "./messages.ts";
import { sidebarPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	pageHold(self, Connected);
	// The composer is there whenever a chat shows, at every width: it draws nothing, and tells the sidebar which.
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

/** On every page inside the sidebar (a normal Pi tab can't reach the tabs): the Connect button, and the requests. */
function Connected() {
	if (!framed) return null;
	return (
		<>
			<Link />
			<Carrier />
		</>
	);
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

/** The session whose chat shows on this page. */
let shown: SessionId | undefined;

/** Tells the sidebar which chat shows. */
function Bridge({ where }: ComposerButtonProps) {
	const { session } = where;
	useEffect(() => {
		if (!framed || session === undefined) return;
		shown = session;
		const left = tellWhere(session);
		return () => {
			if (shown === session) shown = undefined;
			left();
		};
	}, [session]);
	return null;
}

/** Carries every session's requests to the sidebar for as long as the page lives, whichever chat it shows. */
function Carrier() {
	const hold = useHeld(Requests, {}, ["waiting"]);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const seen = useRef(new Set<string>());
	/** What the sidebar works on. */
	const running = useRef(new Set<string>());
	const waiting = held?.data.waiting;
	const carry = useEffectEvent(async ({ id, session, request }: NonNullable<typeof waiting>[number]) => {
		if (held === undefined) return;
		running.current.add(id);
		// With a sidebar in several windows, the one showing the chat goes first: it knows which tab is meant.
		if (session !== shown) await new Promise((resolve) => setTimeout(resolve, 300));
		const accepted = await overlap((ctx) => held.plain.accept({ id, session }, ctx));
		if (accepted.kind === "failed" || accepted.value === null) {
			running.current.delete(id);
			return;
		}
		if (!running.current.has(id)) return; // over meanwhile
		const answer = await askExtension({ id, session, chat: accepted.value, request });
		if (!running.current.delete(id)) return;
		await overlap((ctx) => held.plain.answer({ id, session, ...answer }, ctx));
	});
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
	useEffect(() => {
		const { current } = running;
		return () => {
			for (const id of current) cancelInExtension(id);
			current.clear();
		};
	}, []);
	return null;
}
