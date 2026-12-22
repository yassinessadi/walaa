# Security

Please don't open a public issue for a security problem. Use GitHub's **Report a vulnerability**
(Security tab → Advisories) on this repository, with what you found and how to see it.

What Walaa is built to keep safe (see the README for details):

- Out of the box it answers only on localhost; on a server only on the names in
  `WALAA_PUBLIC_HOSTS`, and everyone signs in (owner, member, viewer).
- Passwords are kept only as scrypt hashes; sessions and access tokens only as SHA-256 hashes.
- Sending, paying, deleting, publishing and commands on a server wait for a person's yes.
  Commands on a server: only an owner may approve, with their password typed again.
- SSH uses Walaa's own key (never a password) and a fingerprint the owner confirmed.

Release images on ghcr.io are signed with cosign (keyless) and carry an SBOM and build
provenance; the release notes show how to check them.
