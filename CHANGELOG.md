# Changelog

All notable changes to the RunOS terminal server (runostty) are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
the project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The release workflow takes the GitHub release notes from the section whose
heading is exactly the pushed tag (`## vX.Y.Z` for a final, `## vX.Y.Z-rc.N` for a
candidate), so every released version needs a section here. `package.json` holds
the version of the next final, and a candidate of it shares that number.

## v0.1.2

You now sign in to the RunOS CLI in the terminal yourself. The same commit shipped as the release candidate v0.1.2-rc.1.

### Changed
- The terminal no longer signs in the RunOS CLI by itself. Run `runos login` once as `dev`, and once as `devops` if you use it. Open the address that it shows in your browser, and approve the code.
- The CLI keeps the sign-in in an encrypted file in the home directory of that user. It stays when only the container restarts. A new pod starts without it, so sign in again there. `runos status` shows when the sign-in expires.
- The container makes the passphrase of that file for each user when it starts. The README says how to use your own.
- `GET /files` and `GET /files/content` read with the permissions of the target user, like the terminal and the download. A path that this user may not read answers 403, and a named pipe or another special file 400.
- The README says when the files in the home directories are lost. Push the work that you want to keep to git.

## v0.1.2-rc.1

Release candidate of v0.1.2: sign in to the RunOS CLI with `runos login`, and file reads with the permissions of the target user. It moves the `dev` image tag.

## v0.1.1

A maintenance release of the terminal server. The same commit shipped as the release candidate v0.1.1-rc.1.

### Changed
- The image installs the server's packages from the lock file, so it holds exactly the versions that were tested.

### Fixed
- The log entry of a refused terminal connection holds the path and the reason, without the query of the address.
- The server handles the errors of each terminal connection and logs their code.

## v0.1.1-rc.1

Release candidate of v0.1.1: packages from the lock file, a shorter log entry for a refused connection, and error handling for each terminal connection. It moves the `dev` image tag.

## v0.1.0

First versioned release of the terminal server. New terminal pods use it as the `latest` image. The same commit shipped as the release candidate v0.1.0-rc.1.

### Changed
- Node.js moves from the 22.x line, installed from the NodeSource script at build time, to Node.js 24.22.1 from the official image, pinned by digest, so every build gets the same runtime.
- The image is built from a version tag by the release workflow, with a provenance attestation and a release page. A candidate moves the `dev` image tag and a final moves `latest`. A push to main no longer builds an image.
- A pre-push hook stops a push that adds an internal identifier or a credential, and the release script runs the leak gate of a public repo.

## v0.1.0-rc.1

Release candidate of v0.1.0: Node.js 24.22.1 pinned by digest, a versioned and attested image built from the tag, and the release tooling. It moves the `dev` image tag.
