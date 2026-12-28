#!/usr/bin/env bash
#
# Runs entrypoint.sh the way the image does, and checks what it leaves in the two homes.
#
# It makes users and writes to /home, /opt, /etc and /app, so it runs only as root in a
# container that is thrown away afterwards. The integration tests start it in one:
#   RUNOSTTY_DISPOSABLE=1 bash scripts/entrypoint_test.sh
#
# Two things are stand-ins: `runos` writes down how it was called, and `node` writes down that
# the server was started.
set -u

if [ "${RUNOSTTY_DISPOSABLE:-}" != "1" ] || [ "$(id -u)" != "0" ]; then
    echo "entrypoint_test.sh changes the system: run it as root in a disposable container, with RUNOSTTY_DISPOSABLE=1" >&2
    exit 64
fi

repo="$(cd "$(dirname "$0")/.." && pwd)"
bash_bin="$(command -v bash)"
failed=0

check() { # check <what> <command...>
    local what="$1"
    shift
    if "$@"; then
        echo "ok    $what"
    else
        echo "FAIL  $what"
        failed=1
    fi
}

phrase_file() { echo "/home/$1/.config/runos/credential-passphrase"; }
same() { [ "$1" = "$2" ]; }
differs() { [ "$1" != "$2" ]; }
lacks() { ! grep -qF -- "$2" "$1"; }

# --- what the image holds before the first start ---------------------------------------------
for user in dev devops; do
    getent passwd "$user" > /dev/null || useradd -m -s /bin/bash "$user"
done
mkdir -p /opt/runostty-skel/.local/bin /opt/runostty-skel/.opencode /opt/runostty-skel-devops \
    /app/dist /usr/local/lib/runostty /tmp/stubs
touch /opt/runostty-skel/.bashrc /opt/runostty-skel-devops/.bashrc
cat > /opt/runostty-skel/.local/bin/runos <<'STUB'
#!/bin/sh
mkdir -p "$HOME/.runos"
echo "$*" >> "$HOME/.runos/calls"
STUB
chmod 755 /opt/runostty-skel/.local/bin/runos
cat > /tmp/stubs/node <<'STUB'
#!/bin/sh
echo started > /tmp/server-started
STUB
chmod 755 /tmp/stubs/node
echo 'export PATH="$HOME/.local/bin:$PATH"' > /etc/profile.d/runostty-path.sh
[ ! -d "$repo/image/lib" ] || install -m 755 "$repo"/image/lib/* /usr/local/lib/runostty/
[ ! -d "$repo/image/profile.d" ] || install -m 644 "$repo"/image/profile.d/* /etc/profile.d/

new_homes() {
    find /home/dev /home/devops -mindepth 1 -delete
    chown dev:dev /home/dev
    chown devops:devops /home/devops
}

start() { # start <file for the output> [VARIABLE=value...]
    local out="$1"
    shift
    rm -f /tmp/server-started
    env "$@" PATH="/tmp/stubs:$PATH" "$bash_bin" "$repo/entrypoint.sh" > "$out" 2>&1
}

# --- a new pod ---------------------------------------------------------------------------------
new_homes
start /tmp/first.log RUNOS_ENV=beta RUNOS_DEVICE_ID=device-example RUNOS_CLI_TOKEN=token-example
check "a new pod: the server starts" test -f /tmp/server-started
for user in dev devops; do
    file="$(phrase_file "$user")"
    check "a new pod: $user has a passphrase file" test -s "$file"
    check "a new pod: only $user can read the file" same "$(stat -c '%a %U' "$file" 2> /dev/null)" "600 $user"
    check "a new pod: only $user can open the folder" same "$(stat -c '%a %U' "$(dirname "$file")" 2> /dev/null)" "700 $user"
    check "a new pod: $user is not signed in by the container" test ! -e "/home/$user/.runos"
done
first_dev="$(cat "$(phrase_file dev)" 2> /dev/null)"
first_devops="$(cat "$(phrase_file devops)" 2> /dev/null)"
check "a new pod: dev and devops have different passphrases" differs "$first_dev" "$first_devops"
check "a new pod: the output does not hold the passphrase of dev" lacks /tmp/first.log "${first_dev:-no passphrase}"
check "a new pod: the output does not hold the passphrase of devops" lacks /tmp/first.log "${first_devops:-no passphrase}"

# --- what a terminal sees ------------------------------------------------------------------------
in_login_shell() { # in_login_shell <user> <command> [VARIABLE=value...], with the environment of a terminal session
    local user="$1" command="$2"
    shift 2
    su -s "$bash_bin" -c 'exec env -i "$@"' -- "$user" _ HOME="/home/$user" USER="$user" TERM=xterm-256color "$@" bash --login -c "$command"
}
show='printf %s "${RUNOS_CREDENTIAL_PASSPHRASE:-}"'
check "a terminal of dev has its passphrase" same "$(in_login_shell dev "$show")" "${first_dev:-missing}"
check "a terminal of devops has its passphrase" same "$(in_login_shell devops "$show")" "${first_devops:-missing}"
check "a passphrase that is set already stays" same "$(in_login_shell dev "$show" RUNOS_CREDENTIAL_PASSPHRASE=mine)" "mine"

# --- the container restarts in the same pod --------------------------------------------------------
start /tmp/second.log RUNOS_ENV=beta
check "a restart: the server starts" test -f /tmp/server-started
check "a restart: dev keeps the passphrase" same "$(cat "$(phrase_file dev)" 2> /dev/null)" "${first_dev:-missing}"
check "a restart: devops keeps the passphrase" same "$(cat "$(phrase_file devops)" 2> /dev/null)" "${first_devops:-missing}"

# --- a home from before the passphrase files: it holds CLI settings and no passphrase ---------------
new_homes
mkdir -p /home/dev/.runos /home/dev/.config/runos
touch /home/dev/.bashrc
: > "$(phrase_file dev)"
chown -R dev:dev /home/dev
start /tmp/older.log RUNOS_ENV=beta
check "an older home: dev gets a passphrase" test -s "$(phrase_file dev)"
check "an older home: devops gets a passphrase" test -s "$(phrase_file devops)"

# --- a home where the file cannot be written ---------------------------------------------------------
new_homes
touch /home/dev/.bashrc /home/dev/.config
chown -R dev:dev /home/dev
start /tmp/blocked.log RUNOS_ENV=beta
check "no place for the file: the server starts" test -f /tmp/server-started
check "no place for the file: one line names the user" same "$(grep -c "passphrase file .* for dev\$" /tmp/blocked.log)" "1"
check "no place for the file: devops gets a passphrase" test -s "$(phrase_file devops)"

# --- an image for the development environment -----------------------------------------------------------
new_homes
start /tmp/dev-env.log RUNOS_ENV=dev RUNOS_DEVICE_ID=device-example RUNOS_CLI_TOKEN=token-example
for user in dev devops; do
    check "development image: the CLI of $user is set to that environment, once, and nothing else" \
        same "$(cat "/home/$user/.runos/calls" 2> /dev/null)" "config env dev"
done
start /tmp/dev-env-again.log RUNOS_ENV=dev
check "development image: a restart leaves the settings alone" same "$(cat /home/dev/.runos/calls 2> /dev/null)" "config env dev"

[ "$failed" = "0" ] && echo "entrypoint_test.sh: all checks passed"
exit "$failed"
