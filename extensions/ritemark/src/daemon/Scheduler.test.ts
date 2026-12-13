import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { mockCloudFiles } from '../testing/cloudFile';
import { makeTempDir } from '../testing/tempDir';

const host = Module as unknown as { _load: (name: string, ...args: unknown[]) => unknown };
const load = host._load;
host._load = (name, ...args) => {
  if (name === 'vscode') return {
    RelativePattern: class {},
    workspace: {
      createFileSystemWatcher: () => ({ onDidChange() {}, onDidCreate() {}, onDidDelete() {}, dispose() {} }),
    },
  };
  if (name === './handlers/AgentTaskHandler') return {
    AgentTaskHandler: class { constructor(readonly id: string, readonly schedule: unknown) {} },
  };
  return load(name, ...args);
};
const { Scheduler } = require('./Scheduler') as typeof import('./Scheduler');
host._load = load;

test('startup registers the local schedule and leaves an online-only schedule unread', t => {
  const root = fs.realpathSync(makeTempDir('cloud-scheduler-'));
  const dir = path.join(root, '.claude', 'agents');
  fs.mkdirSync(dir, { recursive: true });
  const content = '---\nschedule:\n  cron: "0 9 * * *"\n---\n';
  const online = path.join(dir, 'online.md');
  fs.writeFileSync(online, content);
  fs.writeFileSync(path.join(dir, 'local.md'), content);
  mockCloudFiles(t, 'darwin', [online]);

  type Args = ConstructorParameters<typeof Scheduler>;
  const scheduler = new Scheduler({ subscriptions: [] } as unknown as Args[0], {} as Args[1],
    { setScheduledCount() {} } as Args[2], root, undefined, () => false);
  try {
    scheduler.start();
    assert.deepEqual(fs.readdirSync(dir).sort(), ['local.md', 'online.md']);
    assert.ok(scheduler.getEntry('local'));
    assert.equal(scheduler.getEntry('online'), undefined);
  } finally {
    scheduler.stop();
  }
});
