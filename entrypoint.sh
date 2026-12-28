#!/bin/bash
set -e

# The home is an emptyDir, so it starts empty on every pod (re)start. Restore from skeleton.
if [ ! -f /home/dev/.bashrc ]; then
    echo "Fresh home detected, setting up /home/dev from skeleton..."
    cp -a /opt/runostty-skel/. /home/dev/
    chown -R dev:dev /home/dev
fi

# Always sync CLI tools from skeleton (handles image upgrades)
cp -an /opt/runostty-skel/.local/. /home/dev/.local/ 2>/dev/null || true
cp -an /opt/runostty-skel/.opencode/. /home/dev/.opencode/ 2>/dev/null || true
chown -R dev:dev /home/dev/.local /home/dev/.opencode 2>/dev/null || true

# devops user — same skeleton pattern as dev
if [ ! -f /home/devops/.bashrc ]; then
    echo "Fresh devops home detected, setting up /home/devops from skeleton..."
    cp -a /opt/runostty-skel-devops/. /home/devops/
    chown -R devops:devops /home/devops
fi

# Always sync runos CLI from dev skeleton (handles image upgrades)
mkdir -p /home/devops/.local/bin
cp -an /opt/runostty-skel/.local/bin/runos /home/devops/.local/bin/runos 2>/dev/null || true
chown -R devops:devops /home/devops/.local

# The RunOS CLI. Nobody is signed in by the container: each user runs `runos login`.
for user in dev devops; do
    # On every start: a home can be older than its passphrase file. Without the file only
    # `runos login` stops working, so a failure here does not stop the terminal.
    su - "$user" -c /usr/local/lib/runostty/cli-passphrase.sh > /dev/null 2>&1 \
        || echo "Could not make the passphrase file of the RunOS CLI for $user"

    if [ "$RUNOS_ENV" = "dev" ] && [ ! -d "/home/$user/.runos" ]; then
        su - "$user" -c "runos config env dev" 2>/dev/null || true
    fi
done

# Generate kubeconfig from in-cluster service account (k9s needs an explicit context)
SA_DIR="/var/run/secrets/kubernetes.io/serviceaccount"
if [ -f "$SA_DIR/token" ]; then
    mkdir -p /home/devops/.kube
    cat > /home/devops/.kube/config <<KUBEEOF
apiVersion: v1
kind: Config
clusters:
  - name: cluster
    cluster:
      server: https://kubernetes.default.svc
      certificate-authority: ${SA_DIR}/ca.crt
users:
  - name: sa
    user:
      tokenFile: ${SA_DIR}/token
contexts:
  - name: default
    context:
      cluster: cluster
      user: sa
current-context: default
KUBEEOF
    chown -R devops:devops /home/devops/.kube
fi

exec node /app/dist/server.js
