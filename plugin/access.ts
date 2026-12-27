import {
	type Ctx,
	forbidden,
	NO_THING,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	ShareList,
	until,
} from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess, type Things } from "@earendil-works/pi-roam/v1/server";
import { messages } from "./messages.ts";

function denied() {
	return forbidden("sidebar.tabs: reading tabs needs a session that only the owner can open.", {
		message: messages.message("denied"),
	});
}

/**
 * Refuses unless the caller is `as` (the session's own worker, or the machine's owner) and nobody but the owner and the
 * session's own agents can open the session: whoever else reads the chat would read the owner's tabs. Checked per call.
 */
export async function onlyOwners(
	things: Reference<typeof Things>,
	session: SessionId,
	as: "worker" | "person",
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const principal = ctx.principal;
	if (principal?.kind !== as) throw denied();
	const owner = await things.owner({}, ctx);
	if (principal.kind === "worker" && principal.session !== session) throw denied();
	if (principal.kind === "person" && principal.person !== owner) throw denied();
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKey(principal) });
	const answer = await until(access.answer, (value) => value !== undefined, ctx);
	if (!answer?.ticks.includes("read")) throw denied();
	for (const thing of [NO_THING, answer.agentThing]) {
		const share = await ctx.get(ShareList, { workspace: session, thing });
		const { rows } = await until(share.list, (value) => value !== undefined, ctx);
		for (const { party } of rows) {
			const allowed =
				(party.kind === "person" && party.person === owner) ||
				(party.kind === "agent" && party.session === session);
			if (!allowed) throw denied();
		}
	}
}
