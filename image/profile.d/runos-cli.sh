# Gives the RunOS CLI the passphrase of the file in which it keeps the sign-in of this user.
# A passphrase that is set already stays.
if [ -z "${RUNOS_CREDENTIAL_PASSPHRASE:-}" ] && [ -s "$HOME/.config/runos/credential-passphrase" ]; then
    RUNOS_CREDENTIAL_PASSPHRASE="$(cat "$HOME/.config/runos/credential-passphrase")"
    export RUNOS_CREDENTIAL_PASSPHRASE
fi
