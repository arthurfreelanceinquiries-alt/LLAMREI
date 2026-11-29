import assert from 'node:assert/strict';
import test from 'node:test';
import { proposeWorkspaceNavigation } from '../../shared/workspace-navigation.ts';

test('workspace navigation accepts only exact commands for internal views', () => {
  assert.deepEqual(proposeWorkspaceNavigation(' Buka Kalender '), { tab: 'calendar', title: 'Kalender & Alarm' });
  assert.deepEqual(proposeWorkspaceNavigation('BUKA inbox'), { tab: 'inbox', title: 'Inbox' });
  assert.deepEqual(proposeWorkspaceNavigation('buka vault'), { tab: 'knowledge', title: 'Knowledge Vault' });
  for (const input of [
    'buka https://example.invalid', 'buka ./inbox', 'buka kalender besok', 'buka misi lalu batalkan', 'contoh: buka tugas',
  ]) {
    assert.equal(proposeWorkspaceNavigation(input), null);
  }
});
