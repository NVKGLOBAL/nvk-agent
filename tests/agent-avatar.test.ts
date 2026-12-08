/**
 * NVK Agent — NVK avatar tests (v2, Dec 8, 2026).
 *
 * Run: npm test
 *
 * The NVK avatar is the agent's face (header, orb footer, chat turns).
 * Its clip is driven ONLY by the real pipeline activity state — the
 * same state discipline as the orb (Phase A). These tests prove:
 *
 * 1. Every one of the 8 orb states maps to exactly one clip.
 * 2. Active pipeline states show the working clip; idle/complete show
 *    the idle clip; blocked (halted) shows the still image, never a
 *    working clip for a stopped agent.
 * 3. Asset URLs are base-relative (GitHub Pages serves under
 *    /nvk-agent/, so an absolute /avatar/... path would 404) and resolve
 *    to the selected face in the 20-avatar library (default #1 Armor NVK).
 * 4. The avatar assets actually exist in public/avatar/library/ — and
 *    the old knitted working/idle mp4s are gone (no video variants exist
 *    for ANY avatar in the library; motion is procedural CSS).
 * 5. ANIMATION IS REAL: the working clip renders the
 *    `nvk-avatar--working` class + the spinning ring element; idle
 *    renders `nvk-avatar--idle`; blocked renders `nvk-avatar--still`
 *    with no ring. The keyframes exist in src/index.css, including the
 *    prefers-reduced-motion override. A still relabeled as animated
 *    would fail these tests.
 * 6. No timer drives the avatar: AgentAvatar source contains no
 *    setTimeout / setInterval.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToString } from 'react-dom/server';

import {
  AgentAvatar,
  avatarAssetUrl,
  avatarClipForState,
  type AvatarClip,
} from '../src/experience/avatar/AgentAvatar';
import { AVATAR_LIBRARY, DEFAULT_AVATAR_ID } from '../src/experience/avatar/avatarLibrary';
import { ORB_STATES, type OrbActivityState } from '../src/experience/orb/orb-state';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

const WORKING_STATES: OrbActivityState[] = [
  'listening',
  'thinking',
  'planning',
  'executing',
  'verifying',
];

test('every orb state maps to exactly one clip', () => {
  assert.equal(ORB_STATES.length, 8);
  for (const state of ORB_STATES) {
    const clip = avatarClipForState(state);
    assert.ok(
      clip === 'working' || clip === 'idle' || clip === 'still',
      `${state} -> ${clip}`,
    );
  }
});

test('active pipeline states show the working clip', () => {
  for (const state of WORKING_STATES) {
    assert.equal(avatarClipForState(state), 'working', state);
  }
});

test('idle and complete show the idle clip', () => {
  assert.equal(avatarClipForState('idle'), 'idle');
  assert.equal(avatarClipForState('complete'), 'idle');
});

test('blocked shows the still image, never a working clip', () => {
  assert.equal(avatarClipForState('blocked'), 'still');
});

test('asset URLs are base-relative and name the right library files', () => {
  // v2: every clip resolves to the selected face's still in the library.
  const expected: Record<AvatarClip, string> = {
    working: 'avatar/library/avatar-01-armor-nvk.webp',
    idle: 'avatar/library/avatar-01-armor-nvk.webp',
    still: 'avatar/library/avatar-01-armor-nvk.webp',
  };
  for (const [clip, file] of Object.entries(expected) as [AvatarClip, string][]) {
    const url = avatarAssetUrl(clip);
    assert.ok(!url.startsWith('/avatar/'), `${clip} URL must not be root-absolute: ${url}`);
    assert.ok(url.endsWith(file), `${clip} URL must end with ${file}: ${url}`);
  }
  // A picked face resolves to its own file.
  assert.ok(
    avatarAssetUrl('idle', 20).endsWith('avatar/library/avatar-20-arcade-bot.webp'),
    avatarAssetUrl('idle', 20),
  );
  assert.ok(
    avatarAssetUrl('working', 7).endsWith('avatar/library/avatar-07-phoenix-mecha.webp'),
    avatarAssetUrl('working', 7),
  );
  // Unknown face id falls back to the default (#1 Armor NVK).
  assert.ok(
    avatarAssetUrl('idle', 99).endsWith('avatar/library/avatar-01-armor-nvk.webp'),
    avatarAssetUrl('idle', 99),
  );
  assert.equal(DEFAULT_AVATAR_ID, 1);
  assert.equal(AVATAR_LIBRARY.length, 20);
});

test('avatar assets exist in public/avatar/library/ and old mp4s are gone', () => {
  const path = join(ROOT, 'public', 'avatar', 'library', 'avatar-01-armor-nvk.webp');
  assert.ok(existsSync(path), `missing ${path}`);
  assert.ok(statSync(path).size > 0, `empty ${path}`);
  for (const dead of [
    'avatar/nvk-avatar-working.mp4',
    'avatar/nvk-avatar-idle.mp4',
  ]) {
    assert.ok(!existsSync(join(ROOT, 'public', dead)), `old file still present: ${dead}`);
  }
  // No .mp4 file anywhere under public/avatar/.
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)],
    );
  for (const file of walk(join(ROOT, 'public', 'avatar'))) {
    assert.ok(!file.endsWith('.mp4'), `video file present: ${file}`);
    assert.ok(!file.toLowerCase().includes('knitted'), `knitted file present: ${file}`);
  }
  // No mp4 references anywhere in the avatar components.
  for (const srcFile of [
    'src/experience/avatar/AgentAvatar.tsx',
    'src/experience/avatar/avatarLibrary.ts',
    'src/experience/avatar/AvatarPicker.tsx',
  ]) {
    const src = readFileSync(join(ROOT, srcFile), 'utf8');
    assert.ok(!src.includes('.mp4'), `${srcFile} must not reference any .mp4`);
  }
});

test('server render: executing state renders the still image with working motion, not a video', () => {
  const html = renderToString(
    React.createElement(AgentAvatar, { state: 'executing', size: 64 }),
  );
  assert.ok(!html.includes('<video'), `executing must not render a video: ${html.slice(0, 200)}`);
  assert.ok(html.includes('<img'), `expected an <img> tag: ${html.slice(0, 200)}`);
  assert.ok(html.includes('avatar/library/avatar-01-armor-nvk.webp'), html.slice(0, 400));
  // Real procedural motion: working class + spinning ring element.
  assert.ok(html.includes('nvk-avatar--working'), `working class missing: ${html.slice(0, 400)}`);
  assert.ok(html.includes('nvk-avatar-ring'), `spinning ring missing: ${html.slice(0, 400)}`);
});

test('server render: idle state renders the still image with idle motion, no ring', () => {
  const html = renderToString(
    React.createElement(AgentAvatar, { state: 'idle', size: 64 }),
  );
  assert.ok(!html.includes('<video'), `idle must not render a video: ${html.slice(0, 200)}`);
  assert.ok(html.includes('<img'), `expected an <img> tag: ${html.slice(0, 200)}`);
  assert.ok(html.includes('avatar/library/avatar-01-armor-nvk.webp'), html.slice(0, 400));
  assert.ok(html.includes('nvk-avatar--idle'), `idle class missing: ${html.slice(0, 400)}`);
  assert.ok(!html.includes('nvk-avatar-ring'), `idle must not render the ring: ${html.slice(0, 400)}`);
});

test('server render: blocked state renders the still image with NO motion and no ring', () => {
  const html = renderToString(
    React.createElement(AgentAvatar, { state: 'blocked', size: 64 }),
  );
  assert.ok(!html.includes('<video'), `blocked must not render a video: ${html.slice(0, 200)}`);
  assert.ok(html.includes('<img'), `expected an <img> tag: ${html.slice(0, 200)}`);
  assert.ok(html.includes('avatar/library/avatar-01-armor-nvk.webp'), html.slice(0, 400));
  assert.ok(html.includes('nvk-avatar--still'), `still class missing: ${html.slice(0, 400)}`);
  assert.ok(!html.includes('nvk-avatar-ring'), `blocked must not render the ring: ${html.slice(0, 400)}`);
});

test('server render: a picked face renders that face', () => {
  const html = renderToString(
    React.createElement(AgentAvatar, { state: 'idle', size: 64, avatarId: 20 }),
  );
  assert.ok(html.includes('avatar/library/avatar-20-arcade-bot.webp'), html.slice(0, 400));
  assert.ok(html.includes('Arcade Bot'), html.slice(0, 400));
});

test('animation keyframes exist in index.css, with a reduced-motion override', () => {
  const css = readFileSync(join(ROOT, 'src', 'index.css'), 'utf8');
  for (const keyframe of ['nvk-avatar-idle', 'nvk-avatar-working', 'nvk-avatar-ring-spin']) {
    assert.ok(css.includes(`@keyframes ${keyframe}`), `missing @keyframes ${keyframe}`);
  }
  for (const cls of ['.nvk-avatar--idle', '.nvk-avatar--working', '.nvk-avatar--still', '.nvk-avatar-ring']) {
    assert.ok(css.includes(cls), `missing ${cls} rule`);
  }
  assert.ok(
    css.includes('prefers-reduced-motion: reduce'),
    'missing reduced-motion override for avatar motion',
  );
});

test('no timer drives the avatar (state discipline)', () => {
  for (const srcFile of [
    'src/experience/avatar/AgentAvatar.tsx',
    'src/experience/avatar/avatarLibrary.ts',
    'src/experience/avatar/AvatarPicker.tsx',
  ]) {
    const src = readFileSync(join(ROOT, srcFile), 'utf8');
    assert.ok(!src.includes('setTimeout'), `${srcFile} must not use setTimeout`);
    assert.ok(!src.includes('setInterval'), `${srcFile} must not use setInterval`);
  }
  const src = readFileSync(
    join(ROOT, 'src/experience/avatar/AgentAvatar.tsx'),
    'utf8',
  );
  assert.ok(
    src.includes('avatarClipForState(state)'),
    'the clip must come from the passed pipeline state',
  );
});
