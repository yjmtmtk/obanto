import { fail } from "../common/errors.ts";

/** What the tools of an AI show of one answer without cutting it, in characters. Some stop at 30,000. */
export const PART_MAX = 27_000;

/**
 * A long guide in parts, because a tool that cuts a long answer leaves out its middle, and the AI does not know what it missed. Each part is whole
 * sections, and names the next. The first says what stands where.
 */
export function inParts(text: string, asked: unknown): string {
  const parts: string[] = [];
  for (const section of text.split(/^(?=## )/m)) {
    if (parts.length && parts.at(-1)!.length + section.length <= PART_MAX) parts[parts.length - 1] += section;
    else parts.push(section);
  }
  const n = Number(asked ?? 1);
  const body = parts[n - 1] ?? fail("not_found", `There is no part ${n}`, `This guide has ${parts.length === 1 ? "one part" : `${parts.length} parts`}.`);
  if (parts.length === 1) return body;
  const holds = (one: string) => [...one.matchAll(/^## (.+)/gm)].map(([, name]) => name).join("; ");
  const all = parts.map((one, i) => `- ${i + 1}: ${holds(one)}`).join("\n");
  return `${n === 1 ? `This guide has ${parts.length} parts. Read all of them, with part: 2 and so on (--part 2 on the command line).\n${all}\n\n` : ""}${body.trimEnd()}\n\n(${n < parts.length ? `Part ${n} of ${parts.length}. Read on with part: ${n + 1}.` : `Part ${n} of ${parts.length}, the last.`})\n`;
}
