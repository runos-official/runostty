#!/bin/sh
# Makes the passphrase of the encrypted file in which the RunOS CLI keeps its sign-in, for the
# user that runs this script. A container has no credential store of an operating system, so
# without a passphrase `runos login` stops. image/profile.d/runos-cli.sh gives it to each shell.
#
# It runs when the container starts and never in the image build: the image is the same for
# everybody. It never replaces a file that has content, because the CLI could then not open the
# sign-in that it saved with the old passphrase. It prints nothing.
set -eu
umask 077

folder="$HOME/.config/runos"
file="$folder/credential-passphrase"
[ ! -s "$file" ] || exit 0

mkdir -p "$folder"
chmod 700 "$folder"
new="$(mktemp "$folder/.credential-passphrase.XXXXXX")"
trap 'rm -f "$new"' EXIT
head -c 32 /dev/urandom | od -An -v -tx1 | tr -d ' \n' > "$new"
# A pipe hides the exit code of its first commands, so the length says whether they worked.
[ "$(wc -c < "$new")" -eq 64 ]
mv -f "$new" "$file"
