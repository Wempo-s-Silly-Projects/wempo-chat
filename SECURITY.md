# Security policy

## Reporting a vulnerability

Please report it privately, not in a public issue, pull request or forum post:

- **GitHub private reporting:** open
  <https://github.com/Wempo-s-Silly-Projects/Wempo-chat/security/advisories/new>
  (or the **Security** tab, then **Report a vulnerability**). Only I see it.
- **Email:** itswempo@wempos-forum.com

Helpful to include: what the problem is and what someone could do with it,
where it is (the page, the `/api/...` route or the file in this repo), steps to reproduce, and any proof of concept made with
your own test account. You don't need all of that; if you're unsure whether
it's a vulnerability, report it anyway.

## What happens next

1. **Acknowledge** within 14 days, usually much sooner.
2. **Triage:** I reproduce it and rate its severity from its real impact.
3. **Fix privately** in a private advisory or branch, with a test that fails
   without the fix.
4. **Release** the fix. Critical problems are fixed as fast as reasonably
   possible; the target for medium and high severity is 60 days.
5. **Disclose and credit:** a GitHub security advisory (with a CVE when it's
   warranted), crediting you unless you'd rather stay anonymous.

This is a small project, so there's no bug bounty, but the help is truly
appreciated.

## Supported versions

Only the latest commit on `main` gets security fixes.

Wempo Chat is part of the same family as
[Wempo's Forum](https://github.com/Wempo-s-Silly-Projects/wempos-forum), whose
[SECURITY.md](https://github.com/Wempo-s-Silly-Projects/wempos-forum/blob/main/SECURITY.md)
has the full policy.
