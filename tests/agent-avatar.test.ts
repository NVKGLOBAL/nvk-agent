/**
 * NVK Agent — NVK avatar tests.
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
 *    /nvk-agent/, so an absolute /avatar/... path would 404).
 * 4. The avatar asset actually exists in public/avatar/ — and the old
 *    knitted working/idle mp4s are gone (no video variants exist for the
 *    Dec 8, 2026 armor avatar yet; working/idle both use the still).
 * 5. No timer drives the avatar: AgentAvatar source contains no
 *    setTimeout / setInterval.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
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

test('asset URLs are base-relative and name the right files', () => {
  // Dec 8, 2026: no video variants exist for the armor avatar, so every
  // clip resolves to the still image.
  const expected: Record<AvatarClip, string> = {
    working: 'avatar/nvk-avatar.webp',
    idle: 'avatar/nvk-avatar.webp',
    still: 'avatar/nvk-avatar.webp',
  };
  for (const [clip, file] of Object.entries(expected) as [AvatarClip, string][]) {
    const url = avatarAssetUrl(clip);
    assert.ok(!url.startsWith('/avatar/'), `${clip} URL must not be root-absolute: ${url}`);
    assert.ok(url.endsWith(file), `${clip} URL must end with ${file}: ${url}`);
  }
});

test('avatar asset exists in public/avatar/ and old mp4s are gone', () => {
  const path = join(ROOT, 'public', 'avatar/nvk-avatar.webp');
  assert.ok(existsSync(path), `missing ${path}`);
  assert.ok(statSync(path).size > 0, `empty ${path}`);
  for (const dead of [
    'avatar/nvk-avatar-working.mp4',
    'avatar/nvk-avatar-idle.mp4',
  ]) {
    assert.ok(!existsSync(join(ROOT, 'public', dead)), `old file still present: ${dead}`);
  }
  // No mp4 references anywhere in the avatar component.
  const src = readFileSync(
    join(ROOT, 'src/experience/avatar/AgentAvatar.tsx'),
    'utf8',
  );
  assert.ok(!src.includes('.mp4'), 'AgentAvatar must not reference any .mp4');
});

test('server render: executing state renders the still image, not a video', () => {
  const html = renderToString(
    React.createElement(AgentAvatar, { state: 'executing', size: 64 }),
  );
  assert.ok(!html.includes('<video'), `executing must not render a video: ${html.slice(0, 200)}`);
  assert.ok(html.includes('<img'), `expected an <img> tag: ${html.slice(0, 200)}`);
  assert.ok(html.includes('nvk-avatar.webp'), html.slice(0, 300));
});

test('server render: idle state renders the still image, not a video', () => {
  const html = renderToString(
    React.createElement(AgentAvatar, { state: 'idle', size: 64 }),
  );
  assert.ok(!html.includes('<video'), `idle must not render a video: ${html.slice(0, 200)}`);
  assert.ok(html.includes('<img'), `expected an <img> tag: ${html.slice(0, 200)}`);
  assert.ok(html.includes('nvk-avatar.webp'), html.slice(0, 300));
});

test('server render: blocked state renders the still image, not a video', () => {
  const html = renderToString(
    React.createElement(AgentAvatar, { state: 'blocked', size: 64 }),
  );
  assert.ok(!html.includes('<video'), `blocked must not render a video: ${html.slice(0, 200)}`);
  assert.ok(html.includes('<img'), `expected an <img> tag: ${html.slice(0, 200)}`);
  assert.ok(html.includes('nvk-avatar.webp'), html.slice(0, 300));
});

test('no timer drives the avatar (state discipline)', () => {
  const src = readFileSync(
    join(ROOT, 'src/experience/avatar/AgentAvatar.tsx'),
    'utf8',
  );
  assert.ok(!src.includes('setTimeout'), 'AgentAvatar must not use setTimeout');
  assert.ok(!src.includes('setInterval'), 'AgentAvatar must not use setInterval');
  assert.ok(
    src.includes('avatarClipForState(state)'),
    'the clip must come from the passed pipeline state',
  );
});
