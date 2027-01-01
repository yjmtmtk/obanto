import { EMPTY } from "../blueprint/blueprint.ts";
import { lasting, type Voice, voice } from "../common/messages.ts";
import { UNNAMED } from "../core/people.ts";
import type { Actor, Data } from "../common/types.ts";
import type { Workspace } from "../core/workspace.ts";

/**
 * How somebody who is invited, and their AI, find the way in.
 *
 * What an AI reads is public, so it says how to connect and nothing of what is here. It comes from the engine that runs, so it always fits it.
 * It names what each kind of AI needs, not the menus of one app: those move, and an AI can look them up.
 */
export function forAi(name: string, origin: string): string {
  const title = name.replace(/\s+/g, " ").trim();
  const host = new URL(origin).host;
  return `# ${title}

> A workspace that runs on Obanto. People use it by talking to an AI of their own. This page is for that AI and says how to connect. What is in the workspace, and what your person may do there, you learn once you are connected.

## What your person has

- **An invitation code**, obnt_… . It connects one AI, once, and only for a time, which the message with it says. Connecting is all it does. Use it for nothing but the ways below, and do not repeat it in your answers.
- **Or a registered device.** Then they need no code: the page that opens asks the device, with Face ID, a fingerprint or a PIN. They can connect as many AIs as they like that way, in any browser.
- **Or a link ${origin}/join#… .** It registers a device and is for the person alone. Never open it for them or use what stands after the #. Ask whether they have opened it on their phone and registered. If not, they do that first.
- **Or another AI of theirs that is connected here.** Asked for a code for one more AI, it makes one at once, which works for an hour.
- None of these, or it has ended: whoever invited them makes a new one.

## Connect, in the way that fits you

- **You are an app that takes connectors (remote MCP servers).** The address is ${origin}/mcp (streamable HTTP, OAuth; there is no key or client id to enter). A page opens where the person pastes the code or uses their device. You probably cannot add it yourself, so lead the person through the settings of your app, one step at a time. Look up how it goes today: menus move, and some plans, phone apps and company accounts do not allow it, or only an administrator may.
  - Claude has a link that opens the filled-in form in a browser: https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=${encodeURIComponent(title).replace(/[()*'!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}&connectorUrl=${encodeURIComponent(`${origin}/mcp`)}
- **You run on their computer and can add MCP servers**, such as Claude Code or Codex. Add ${origin}/mcp as a streamable HTTP server and start its sign-in. The person does the rest on the page that opens.
- **You can run commands.** This needs no page. Use the command line of Obanto, with git and Node.js 22.18 or later: \`git clone https://github.com/yjmtmtk/obanto ~/obanto\`, then \`node ~/obanto/src/cli.ts login ${host} --code obnt_…\`. It keeps the key where only the user of the computer can read it. Without a code, \`--wait\` in its place prints a link for the person.
- **None of these.** Say so plainly, and name what would work, such as the same AI in a browser or on a computer, or another AI.

A program or an app of its own uses REST, with a key or a sign-in that the owner of the workspace sets up: https://github.com/yjmtmtk/obanto/blob/main/docs/rest.md

## Once you are connected

Call describe right away, without waiting to be asked. It says what is here, what your person may do, and how to begin.
`;
}

/**
 * The first word in a workspace that keeps nothing yet, for the AI of whoever may set it up. Nobody else is asked to: null.
 * Whoever sees empty land does not know what to ask for, so the AI asks. It says what the first word is for, not how it reads: an AI finds better words for its person.
 */
export function opening(workspace: Workspace, actor: Actor): string | null {
  const { name, collections } = workspace.blueprint;
  if (actor.kind !== "agent" || !["owner", "banto"].includes(actor.role) || Object.keys(collections).length) return null;
  return `This workspace keeps nothing yet, and your person may not know what to ask for. So the first word is yours, as soon as they turn to it or have just connected it, and have not said what they want to keep track of. In two or three short sentences: ${name === EMPTY.name ? "it is ready and still empty (it has no name yet; use the name of their business if you know it, and set it with the first apply)" : `"${name}" is ready and still empty`}; which of the things they now keep on paper, in Excel or in their head is the most trouble; and one word, a file or a photo of a note is enough for an answer. Ask only that. No list of what could be made, and nothing about how Obanto works. If they have already said it, begin with that instead, and if they are talking about something else, leave it. With their answer, read the guide start and make it at once.`;
}

/** An invitation as it is sent. Whoever adds another device of their own, or has one already, needs just the link. */
function invitation(workspace: Workspace, invited: Data, by: Actor, speak: Voice): Data {
  if (!invited.invite || invited.member === by.id || workspace.people.hasDevice(String(invited.member))) return invited;
  const { name } = workspace.blueprint;
  const from = by.name === UNNAMED ? name : speak.t("inviteFrom", { workspace: name, name: by.name });
  const letter = invited.invite === "ai" ? "inviteText" : invited.added || !workspace.persons.entered(String(invited.member)) ? "inviteDevice" : "inviteLater";
  // A letter in Japanese has no spaces around numbers, as people write one.
  const time = lasting(workspace.people.invitedMs, speak).replace(/(\d) (?=\p{Script=Han})/u, "$1");
  return { ...invited, text: speak.t(letter, { name: String(invited.name), from, workspace: name, url: String(invited.url), code: String(invited.code), time }) };
}

/** To each invitation in an answer, the words to send it with. */
export function greeting(workspace: Workspace, result: Data, by: Actor, speak = voice(workspace.people.speaks(by.id))): Data {
  if (Array.isArray(result.people)) return { ...result, people: (result.people as Data[]).map((p) => invitation(workspace, p, by, speak)) };
  return invitation(workspace, result, by, speak);
}
