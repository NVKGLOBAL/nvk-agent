/**
 * NVK Agent — 20-avatar library tests (v2, Dec 8, 2026).
 *
 * Run: npm test
 *
 * Proves the shared avatar library (src/experience/avatar/avatarLibrary.ts,
 * copied verbatim from ~/workspace/avatar-library/manifest.json v1):
 *
 * 1. Exactly 20 entries, ids 1–20, unique, exactly one default (#1 Armor NVK).
 * 2. Every entry's file exists in public/avatar/library/ with the
 *    manifest's sha256 and byte size — the data file and the files on
 *    disk cannot drift apart silently.
 * 3. URLs are base-relative and point into avatar/library/.
 * 4. Save/load round-trips through a storage object; unknown, corrupt,
 *    or out-of-range stored values fall back to the default (#1).
 * 5. The picker renders all 20 faces as radio buttons with the default
 *    selected, and never renders a <video>.
 * 6. No entry is a video: every file is .webp, no .mp4 anywhere.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToString } from 'react-dom/server';

import {
  AVATAR_LIBRARY,
  AVATAR_STORAGE_KEY,
  DEFAULT_AVATAR_ID,
  avatarEntryForId,
  avatarFileForId,
  avatarLibraryUrlForId,
  loadSelectedAvatarId,
  parseStoredAvatarId,
  saveSelectedAvatarId,
  type AvatarStorage,
} from '../src/experience/avatar/avatarLibrary';
import { AvatarPicker } from '../src/experience/avatar/AvatarPicker';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const LIBRARY_DIR = join(ROOT, 'public', 'avatar', 'library');

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

class MemoryStorage implements AvatarStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

test('library has exactly 20 entries, ids 1-20, unique, one default (#1 Armor NVK)', () => {
  assert.equal(AVATAR_LIBRARY.length, 20);
  const ids = AVATAR_LIBRARY.map((e) => e.id);
  assert.deepEqual(ids, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  assert.equal(new Set(ids).size, 20);
  const defaults = AVATAR_LIBRARY.filter((e) => e.isDefault);
  assert.equal(defaults.length, 1);
  assert.equal(defaults[0].id, 1);
  assert.equal(defaults[0].name, 'Armor NVK');
  assert.equal(DEFAULT_AVATAR_ID, 1);
  assert.equal(AVATAR_STORAGE_KEY, 'nvk-agent-avatar-id');
});

test('library lists all 20 expected faces in order', () => {
  assert.deepEqual(
    AVATAR_LIBRARY.map((e) => e.name),
    [
      'Armor NVK',
      'Crimson Samurai',
      'Emerald Oracle',
      'Lunar Astronaut',
      'Orb Android',
      'Magenta DJ',
      'Phoenix Mecha',
      'Cyber Wolf',
      'Shadow Ninja',
      'Visor Pilot',
      'Solar Knight',
      'Tree Guardian',
      'Velocity Racer',
      'Medic Android',
      'Stealth Drone',
      'Wave Surfer',
      'Lunar Guardian',
      'Void Reaper',
      'Abyss Diver',
      'Arcade Bot',
    ],
  );
});

test('every entry file exists on disk with matching sha256 and byte size', () => {
  for (const entry of AVATAR_LIBRARY) {
    assert.ok(entry.file.endsWith('.webp'), `${entry.name} must be a .webp still, not a video`);
    assert.ok(!entry.file.includes('.mp4'), entry.file);
    const path = join(LIBRARY_DIR, entry.file);
    assert.ok(existsSync(path), `missing library file: ${path}`);
    assert.equal(statSync(path).size, entry.bytes, `${entry.file} byte size mismatch`);
    assert.equal(sha256File(path), entry.sha256, `${entry.file} sha256 mismatch`);
  }
});

test('library files total ~10.6 MB and the default matches the v1 default still', () => {
  const total = AVATAR_LIBRARY.reduce((sum, e) => sum + e.bytes, 0);
  assert.equal(total, 10637906);
  // #1 Armor NVK is the same file as the v1 default public/avatar/nvk-avatar.webp.
  const v1 = join(ROOT, 'public', 'avatar', 'nvk-avatar.webp');
  assert.ok(existsSync(v1), 'v1 default still missing');
  assert.equal(sha256File(v1), AVATAR_LIBRARY[0].sha256);
});

test('file + URL helpers are base-relative and fall back to the default', () => {
  assert.equal(avatarFileForId(1), 'avatar/library/avatar-01-armor-nvk.webp');
  assert.equal(avatarFileForId(20), 'avatar/library/avatar-20-arcade-bot.webp');
  assert.ok(avatarLibraryUrlForId(2).endsWith('avatar/library/avatar-02-crimson-samurai.webp'));
  assert.ok(!avatarLibraryUrlForId(2).startsWith('/avatar/'), avatarLibraryUrlForId(2));
  // Unknown ids fall back to #1 Armor NVK, never throw.
  assert.equal(avatarEntryForId(99).id, 1);
  assert.equal(avatarEntryForId(0).id, 1);
  assert.equal(avatarEntryForId(-3).id, 1);
  assert.equal(avatarFileForId(99), 'avatar/library/avatar-01-armor-nvk.webp');
});

test('stored values parse honestly: valid ids pass, anything else falls back to default', () => {
  assert.equal(parseStoredAvatarId(null), 1);
  assert.equal(parseStoredAvatarId('7'), 7);
  assert.equal(parseStoredAvatarId('20'), 20);
  assert.equal(parseStoredAvatarId('1'), 1);
  assert.equal(parseStoredAvatarId('0'), 1);
  assert.equal(parseStoredAvatarId('21'), 1);
  assert.equal(parseStoredAvatarId('99'), 1);
  assert.equal(parseStoredAvatarId('abc'), 1);
  assert.equal(parseStoredAvatarId(''), 1);
  assert.equal(parseStoredAvatarId('7.5'), 7, 'parseInt truncates, 7 is a valid id');
});

test('save/load round-trips the choice and invalid saves store the default', () => {
  const storage = new MemoryStorage();
  assert.equal(loadSelectedAvatarId(storage), 1, 'empty storage -> default');
  saveSelectedAvatarId(12, storage);
  assert.equal(storage.getItem(AVATAR_STORAGE_KEY), '12');
  assert.equal(loadSelectedAvatarId(storage), 12);
  saveSelectedAvatarId(20, storage);
  assert.equal(loadSelectedAvatarId(storage), 20);
  saveSelectedAvatarId(99, storage);
  assert.equal(storage.getItem(AVATAR_STORAGE_KEY), '1', 'invalid id saves the default');
  assert.equal(loadSelectedAvatarId(storage), 1);
  // A null storage (no localStorage, e.g. server render) loads the default.
  assert.equal(loadSelectedAvatarId(null), 1);
  saveSelectedAvatarId(5, null); // must not throw
});

test('picker server-render: all 20 faces as radios, default selected, no video', () => {
  const html = renderToString(React.createElement(AvatarPicker));
  assert.ok(!html.includes('<video'), 'picker must not render a video');
  assert.ok(html.includes('Agent face'), html.slice(0, 300));
  const radios = (html.match(/role="radio"/g) ?? []).length;
  assert.equal(radios, 20, `expected 20 radio buttons, got ${radios}`);
  for (const entry of AVATAR_LIBRARY) {
    assert.ok(html.includes(entry.name), `picker missing face: ${entry.name}`);
    assert.ok(html.includes(`avatar/library/${entry.file}`), `picker missing file: ${entry.file}`);
  }
  assert.ok(html.includes('aria-checked="true"'), 'no face marked selected');
  assert.ok(html.includes('Armor NVK — selected'), 'default #1 must be the selected face');
  assert.ok(html.includes('still images'), 'picker must say the faces are stills, not video');
});
