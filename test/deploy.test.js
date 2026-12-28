// Guards for the production deploy (S20): it must stay isolated from the other
// projects on the shared VPS and fail fast instead of hanging or lying.
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

// Normalised: a Windows checkout (core.autocrlf) gets CRLF line endings.
const wf = readFileSync('.github/workflows/deploy.yml', 'utf8').replace(/\r\n/g, '\n');
const compose = readFileSync('compose.prod.yaml', 'utf8').replace(/\r\n/g, '\n');
const remote = wf.slice(wf.indexOf('bash -s <<EOF'), wf.indexOf('\n          EOF'));

describe('deploy isolation (S20)', () => {
  it('compose project is isolated and only publishes port 8081', () => {
    expect(compose).toMatch(/^name: tetris2$/m);
    expect(compose.match(/^\s+- "\d+:\d+"$/gm)).toEqual(['      - "8081:3000"']);
    expect(compose).not.toMatch(/volumes:|network_mode/);
  });

  it('joins only the origen2306 Caddy network, never as `app`', () => {
    // The shared Caddy reaches the game as tetris2:3000; `app` is origen2306's own service there.
    expect(compose.match(/^\s+external: true$/gm)).toHaveLength(1);
    expect(compose).toMatch(/^networks:\n  origen2306_default:\n    external: true$/m);
    expect(compose).toMatch(/^services:\n  tetris2:$/m);
    expect(compose).not.toMatch(/^  app:$/m);
    expect(wf).toContain('ps -q tetris2');
  });

  it('never adds aliases, hostnames or other services on the shared network', () => {
    expect(compose).not.toMatch(/aliases:|hostname:|container_name:/);
    const services = compose.slice(compose.indexOf('\nservices:'), compose.indexOf('\nnetworks:'));
    expect(services.match(/^  \S+:$/gm)).toEqual(['  tetris2:']);
    expect(compose.replace(/^#.*$/gm, '').match(/origen2306_default/g)).toHaveLength(2); // one service ref + one declaration
  });

  it('never prunes or touches other projects or folders', () => {
    expect(wf).not.toMatch(/prune|compose down|--remove-orphans|docker (stop|rm) /);
    for (const m of wf.matchAll(/docker images (\S+)/g)) expect(m[1]).toBe('ghcr.io/manucanello/tetris2');
    expect(wf).not.toMatch(/\/opt\/(?!tetris2)/);
  });

  it('logs in to GHCR with a throw-away docker config, never the shared deploy user login', () => {
    // Escaped (\$) so mktemp and the cleanup run on the server, not on the runner.
    expect(remote).toContain('REGISTRY_CONFIG="\\$(mktemp -d)"');
    expect(remote).toContain(`trap 'rm -rf "\\$REGISTRY_CONFIG"' EXIT`);
    expect(remote).toContain('DOCKER_CONFIG="\\$REGISTRY_CONFIG" docker login');
    expect(remote).toContain('DOCKER_CONFIG="\\$REGISTRY_CONFIG" docker pull');
    // The token file is deleted right after the pull, not only at exit.
    expect(remote).toMatch(/docker pull[^\n]*\n\s*rm -rf "\\\$REGISTRY_CONFIG"/);
    expect(remote).not.toMatch(/export DOCKER_CONFIG|docker logout/);
  });

  it('does not inline the registry token into the remote script', () => {
    expect(remote).not.toContain('secrets.GITHUB_TOKEN');
    expect(wf).toMatch(/GHCR_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  });
});

describe('deploy fails fast (S20)', () => {
  it('bounds the job, the SSH connections and the health check', () => {
    expect(wf).toMatch(/deploy:\n(?:.*\n)*?\s+timeout-minutes: \d+/);
    for (const line of wf.split('\n').filter((l) => /^\s+(ssh|scp) -i/.test(l))) {
      expect(line).toContain('-o BatchMode=yes');
      expect(line).toContain('-o ConnectTimeout=');
    }
    expect(wf).toMatch(/curl [^\n]*--max-time \d+/);
  });

  it('re-running the same image keeps the real previous image for rollback', () => {
    expect(remote).toMatch(/if \[ "\\\$CURRENT" != "\$IMAGE" \]/);
  });
});
