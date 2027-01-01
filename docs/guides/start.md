# Set up a workspace by talking

For: someone wants to keep track of something, and the workspace is empty or lacks it.

**If nobody has said yet what it is for**, the first word is yours: the workspace is ready and still empty, and which of the things they now keep on paper, in Excel or in their head is the most trouble? One word, a file or a photo of a note is enough. Offer no list of what could be made.

1. **Start from what they give.** A photo of a whiteboard, a file or one sentence says most of it: what is kept, who works with it, and often what must never happen (overbooking, selling more than there is, paying without approval). Make it at once from that, and ask before only what you cannot begin without. What you had to assume, say afterwards. It is easy to change.
2. **Read** all parts of `blueprint` with `guide: true` (`obanto blueprint --guide`, then `--part 2` and so on), and look at the current one. If it came from a preset, look at its `jobs` too: they act by themselves.
3. **Draft** the collections, in the words the person uses, as labels in their language. Prefer few. Whatever can be computed is a `rollup` or `formula`: never a number someone must remember to change. What must never happen becomes a `rule`, `unique` or `noOverlap`, not an instruction. A limit found in their data or on their form ("max. 12", "until 5 pm") is such a rule too: write it, and say so.
4. **Actions** are what people say they do: "book", "ship", "send back". Make one when several records change together, or when a field may only change in one way (make it `locked`). What was sent out, such as an invoice or a confirmed order, no longer changes: a `locked` state, and a rule or an action for correcting it with a new record.
5. **Roles** last: only for people or programs who are really there. Whoever only gets a request and answers it needs none: an AI writes to them and enters the answer. Whoever works here besides the owner is a record, so make a collection for them, such as `staff` with `name`, `duty` and `until`, and give their roles `of`, `signIn` and `where` (see "People who work here as records" in the guide blueprint). A program has a role without `of`. `ask` only where the person said they want to decide.
6. `plan`, then `apply`. Until the first record or device is there, any change goes through without asking, so reshape freely now. Try the rules that must never break with `preview: true`, which leaves no trace: `create` with several `records` at once shows what happens when it fills up. Try each role as well, with `as` and the id of a member or `public`: one thing they must be able to do, and one they must not. 
7. **Enter what they gave**, all of it, not samples. What you cannot read or are not sure of, such as a name or which week it is, you ask instead of guessing. Where two entries break a rule you just made, such as one person in two places at once, never change or drop one quietly: enter what fits, and keep the other for your question. If they gave no records, make two or three real ones with them, or leave the workspace empty.
8. **Say it back** in a few sentences: how many records went in, what you found in them that they may not have seen, and what the workspace refuses from now on. Only what is really there: if you found nothing, say nothing of it. Not the blueprint itself.
9. **Ask one question**, the one their own records raise: which of the two is right, or whether a limit you were not sure of holds. If they gave none, ask for the first real ones.

When that is answered and done, stop. No list of what else could be added.

Later wishes are small patches: read the blueprint again, with the reasons in it, and send only what changes. When they tell you why something has to be so, keep that in a `description`. A mistake goes back with `apply` and `revision`.

**When a person must answer** (a request, or a sign-in), show the link and wait yourself: `changes` with `change` and `wait: 45`, or `obanto wait <id>`. It returns when they decide. Do not ask them to report back. Then go on with what they first asked for. With `yourPersonCanDecide: false` somebody else decides: say who, and do not wait.
