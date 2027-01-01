import type { Need, Tx } from "./change.ts";

/**
 * Whether a person has to agree to something serious: erasing for good, letting somebody in, giving a role, a blueprint that allows more.
 *
 * What counts is that somebody who may do it has seen that it happens. Who a change runs as says nothing about that: what it writes can come from several
 * people, and a job or an entry of `when` carries it out for somebody who knows nothing of it. So a part says two things, and this decides:
 *
 * - may: whoever does it may do this by themself. The workspace itself, as in a job, never does.
 * - said: it stands in what they sent, so they know of it.
 */
export function agree(tx: Pick<Tx, "asks" | "approver">, why: string, { may, said, by }: { may: boolean; said: boolean; by?: Need["by"] }) {
  if (tx.approver || (may && said)) return;
  if (!tx.asks.some((n) => n.why === why && String(n.by) === String(by))) tx.asks.push({ why, ...(by === undefined ? {} : { by }) });
}
