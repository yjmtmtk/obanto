# People and keys

[日本語](ja/people.md)

Everyone in a workspace works through an AI of their own. That goes for whoever decides too: before saying yes, they ask it what the request means, what it costs and how it was last time.

There is no screen for people and keys. Say it to your AI, and approve on your device.

| Say | What happens |
|---|---|
| "Add Mr. Sato at the front desk" | One request to add and invite. After you approve, the page shows an invitation. Send it to Mr. Sato, who hands it to an AI of his own |
| "Invite Ms. Ota too. She approves expenses, so register her phone right away" | The invitation has a link for her phone instead |
| "I want to use my computer too" | A link for another device of yours |
| "Who can get in?" | People, AIs, their roles, devices, and when keys end |
| "Mr. Sato is a manager now" | The role changes after you approve |
| "Ms. Ito helps out until the end of March" | The role ends by itself after March 31. A role can also begin on a day, such as the first at work |
| "Team leaders may invite their own helpers, up to 10 each" | You approve once. After that they do it with their own AI, and you are not asked. See [Letting others invite](#letting-others-invite) |
| "Mr. Sato has left" | All devices and keys of Mr. Sato stop at once. The history stays |
| "Invitations should work for one day only" | New ones do. Without a word from you it is 7 days |
| "Cut off AIs that nobody has used for 30 days" | Counts for those connected now too. Without a word from you it is 90 days. "Never" works as well |
| "I lost my old phone" | That device stops. See [When a device is lost](pages.md#when-a-device-is-lost) |

## Who registers a device, and what for

| Who | When | What for |
|---|---|---|
| The owner | Right after `obanto deploy` | The AI asks there before it invites people, makes keys, erases records for good or gives itself more rights. No AI can say yes itself |
| Whoever decides requests, wants notices, or signs in to an app made outside | When it is first needed, or with the invitation | To answer what waits for them, get notices, sign in to apps, and connect further AIs without a code |
| Whoever only works through their own AIs | Never, if they like | The code of the invitation connects the first AI, which makes the code for the next. They do what the role allows |
| Whoever only gets requests, visits a public site or sends its form | Never | |

A phone is best, since it is always at hand and gets the notices. A computer with a screen lock works too, and so does [any device like that](pages.md#which-devices-work). It is one person's device: the owner does not register the phones of the others, each does it with their own link.

## The first person

The owner exists as soon as the workspace is made. `obanto init` and `obanto deploy` print a link. Open it on your device and register. It works once, within 7 days. After that, `obanto invite owner --owner` in the folder of a workspace on this computer makes another, or open `/join` and enter the owner's key.

## Everyone after that

First [put it online](../README.md#on-cloudflare). On this computer only, the link opens nowhere else, and an AI working in the folder acts for the owner, whoever sits there.

- **An invitation has a code or a link.** Either works once, within 7 days unless you set another time, and only the page of the person who approved shows it, in a text ready to send. Whoever uses it first works as that person, so send it only to them. If it went to the wrong place, stop the person.
  - **The code connects one AI.** It is what you get unless you say otherwise. The person hands the whole text to their AI, which reads how to connect at `https://your-workspace.example/llms.txt`. An AI may hold the code, because it can never register a device with it, and so never approve anything.
  - **The link registers a device.** You get it when you ask for one ("register their phone too"), and always for an owner, for somebody who has a device already, and for somebody who starts later. It is for the person, not for an AI.
- **A device can come later.** When something first waits for somebody without one, they tell their AI "register my phone". The owner approves and sends them the link. The AI that asked never sees it.
- **Notices come when somebody wants them.** Nothing asks for them after registering. When a person says "tell me when the payment comes in", or something did not reach them, their AI shows them once how to get notices on their phone.
- **With a device, no code is needed any more.** They connect any other AI, in any browser, by confirming on the page that it is them. Without one, they tell the AI they have connected "I want to use another AI too". It gives them a code at once, which works once, within an hour, and you are not asked. The next AI gets no more than their role allows.
- **A connection goes on while it is used.** It ends after 90 days without use unless you set another time, or when you stop it.
- **If an invitation was used already, whoever tries it again hears of it.** If they used it themselves, all is well. If not, somebody else was first, and they should tell you right away. The journal notes it, and the list of members says which connection came from the invitation, so that your AI can stop it.
- **Not every AI can connect.** Some plans, phone apps and company accounts allow no connectors of one's own. Then the same AI in a browser or on a computer may do, or another AI.
- **The role decides everything**: what they see, what they may change, what they may approve. Somebody who does several things, or belongs to a group such as a committee, has several. Roles are in the blueprint. Ask "what can the front desk do?" before you invite.
- **Inviting always needs your device**, also while you answer in the conversation. An AI must not let another person in. The one exception is what you allowed before, for [others who invite](#letting-others-invite).
- **Someone who starts later can be invited now.** They register their device with the link, and it lets them in from the first day of their role.
- The workspace needs an owner. The last one cannot be stopped or given another role, or one that ends. A second owner is wise.

## Letting others invite

A team leader knows better than the owner who helps out next week. Tell your AI "team leaders may invite helpers, up to 10 each" and approve it once. From then on a leader says "invite Ben as a helper" to their own AI and gets the invitation at once, in a text ready to send.

- **Nobody gives more than they have.** A role that may do anything its host may not cannot be given this way, and this holds when the roles change later too.
- **It goes one step.** Whoever was invited like this invites nobody.
- **They look after their own.** A leader changes and stops those they invited, and nobody else. You can change and stop everyone, and the list of members says who invited whom.
- **Three things still come to you:** a link that registers a device, a new code for somebody who was in before (whoever has it could pass for them), and letting back in who was stopped.
- **The code works once**, and as long as yours. The AI that connects with it gets a key of its own, so an invitation that gets around later is worth nothing. If a leader makes another one before the first was used, the first ends.
- **When a leader leaves**, those they invited stay. Your AI names them when you stop the leader, so that you can go through them.

## When the list of staff decides

A workspace often has a list of its people anyway: staff, teachers, volunteers. Tell your AI "whoever is on the staff list works here, until the day they leave", and that list decides who gets in. Write the last day next to a name, and that person is out the day after. Nobody has to remember it twice.

- **You invite somebody on the list** by saying "invite Mio". If you allowed it, a leader does that for the people of their own shop.
- **Nobody gives more than they have**, here too. If somebody changes the list so that a person could do more than they may themselves, it waits for you, and the page says which role it is.
- **Nobody gets a role by surprise.** If something you do would give somebody a role because of what another person wrote, your AI hears of it first and can tell you. The same holds for an invitation: it says which role it lets in with.
- **You stay the owner**, whatever the list says. So do the members you have already: both ways work side by side.

How it is written: [People who work here as records](blueprint.md#people-who-work-here-as-records-signin).

## People outside

Not everyone the work touches belongs in the workspace.

- **Whoever only gets a request and answers it**, such as a craftsman, needs no account. An AI takes the request out of the workspace, writes to them by mail or in a chat, and enters the answer, with the rights of the person it works for. The AI needs a way to send mail or messages. Or the workspace sends them through a service of your choice, with a [hook](blueprint.md#hooks-telling-the-outside).
- **Whoever needs a screen**, such as for counting stock or clocking in, gets a site or an app made outside and connected to the workspace. See [A page, chart or app for people](rest.md#a-page-chart-or-app-for-people).
- **Customers and club members** need no account either. They sign in to your website, and the workspace knows them by their record. See [A site people sign in to](rest.md#a-site-people-sign-in-to).

If such an app [signs people in with the workspace](rest.md#sign-in-for-your-own-app), they are members with a registered device: "invite Mr. Kato to the stock app, with a link for his phone". Before you send the invitation, put the address of the app in place of the step about the AI.

**One device, one account.** A tablet everybody uses is a member of its own, such as "Shop tablet", with a role that does what is done there. Invite it the same way and open the link on the tablet. The journal then says that the tablet did it. What must have a name, people do on their own phone.

## Someone who builds, but does not own

A person can have the role `banto`, the one of the AI that runs the workspace: "make Ms. Mori someone who may change how it works". They and their AI see all records and may change the blueprint. People, keys and wider rights still go to the owner, and so does whatever asks a person.

## Programs

A program gets a member of kind `agent` with a role of its own, and a key: "make a key for the till that may only add sales". The page shows the key once. See [Using a workspace from a program](rest.md).

For an AI: `invite` with `member`, `name` and `role` for someone new, `device: true` for a link that registers a device in place of a code, `member` alone for one who is there, nothing at all for one more AI of your own person, or `people` with up to 20 of these for one approval. `roles` in place of `role` gives several. `terms` says from when and until when a role holds. Whoever has `mayInvite` in `describe` under `you` does the same for the roles named there, without an approval. `save_member` changes roles or stops someone (`disabled`), `revoke_key` stops one device or key, `members` lists all.
