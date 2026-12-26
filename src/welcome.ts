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

## First: your person is registered

An invitation is a link, ${origin}/join#… . Your person opens it on their own device, best their phone, and confirms with Face ID, a fingerprint or a PIN. It works once, within 3 days. That is how the workspace knows them.

- Only the person can do this. Never register for them, and do not use or repeat the part after the #. You do not need it.
- Ask whether they have done it. If not, they do that first. If the link has ended, whoever invited them makes a new one.

## Then: connect, in the way that fits you

Each way leads to a page where the person confirms that it is them, on a device they registered. Never ask them for a key, a PIN or a code.

- **You are an app that takes connectors (remote MCP servers).** The address is ${origin}/mcp (streamable HTTP, OAuth; there is no key or client id to enter). You probably cannot add it yourself, so lead the person through the settings of your app, one step at a time. Look up how it goes today: menus move, and some plans, phone apps and company accounts do not allow it, or only an administrator may.
  - Claude has a link that opens the filled-in form in a browser: https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=${encodeURIComponent(title).replace(/[()*'!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}&connectorUrl=${encodeURIComponent(`${origin}/mcp`)}
- **You run on their computer and can add MCP servers**, such as Claude Code or Codex. Add ${origin}/mcp as a streamable HTTP server and start its sign-in.
- **You can run commands, but not add MCP servers.** Use the command line of Obanto, with git and Node.js 22.18 or later: \`git clone https://github.com/yjmtmtk/obanto ~/obanto\`, then \`node ~/obanto/src/cli.ts login ${host} --wait\`. It prints a link and a code for the person.
- **None of these.** Say so plainly, and name what would work, such as the same AI in a browser or on a computer. Without an AI the person can still answer what waits for them and get notices at ${origin}/notify .

A program or an app of its own uses REST, with a key or a sign-in that the owner of the workspace sets up: https://github.com/yjmtmtk/obanto/blob/main/docs/rest.md

## Once you are connected

Call describe first. It says what is here and what your person may do.
`;
}
