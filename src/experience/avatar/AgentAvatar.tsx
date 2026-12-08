/**
 * NVK Agent — the NVK avatar as the agent's face.
 *
 * The current NVK avatar (Dec 8, 2026, NvK-approved armor look: chibi
 * armored robot, large circular light-blue face with black NVK text,
 * oversized black/light-blue headphones, black armored bodysuit with
 * glowing cyan/green lines, gold chest plate, tattered black cape with
 * red interior) is the DEFAULT agent avatar (#1 Armor NVK in the
 * 20-avatar library, src/experience/avatar/avatarLibrary.ts). The user
 * can pick any of the 20 faces in Settings → Agent face; the choice is
 * saved in localStorage and shared by every AgentAvatar on the page
 * (header, orb footer, chat turns).
 *
 * ANIMATION — HONEST PROCEDURAL MOTION (v2, Dec 8, 2026; supersedes the
 * v1 still-image swap per NvK: "just use the animated one"). There are
 * NO video files for any avatar in the library (0 videos; the old
 * knitted working/idle mp4s are deleted and must never return), so
 * working/idle motion is real CSS keyframe animation applied to the
 * still image — NOT a still relabeled as animated:
 *   - idle:    `nvk-avatar--idle` — gentle bob + breathe (translateY
 *              ±3px, scale 1↔1.02) with a slow glow pulse, 4s loop.
 *   - working: `nvk-avatar--working` — faster bounce + glow pulse
 *              (0.9s loop) PLUS a spinning accent ring around the face
 *              (`.nvk-avatar-ring`, 1.2s linear spin).
 *   - still (blocked, halted): `nvk-avatar--still` — no motion at all.
 * Keyframes live in src/index.css; `prefers-reduced-motion: reduce`
 * disables all three. The classes are asserted in
 * tests/agent-avatar.test.ts.
 *
 * STATE DISCIPLINE (same rule as the orb, Phase A): the clip shown is
 * driven ONLY by the real pipeline activity state passed in as a prop —
 * never by a timer, never by a scripted sequence, never by guessing.
 * Active pipeline states (listening / thinking / planning / executing /
 * verifying) map to the working clip; idle / complete map to the idle
 * clip; blocked (halted, waiting on approval) maps to the still clip.
 * If the still fails to load, a plain NVK lettermark renders so the
 * face slot is never a broken image.
 */
import { useEffect, useState } from 'react';
import { subscribeToStages } from '../../intelligence/pipeline';
import {
  orbStateForStageEvent,
  type OrbActivityState,
} from '../orb/orb-state';
import {
  avatarEntryForId,
  avatarLibraryUrlForId,
  DEFAULT_AVATAR_ID,
} from './avatarLibrary';

export type AvatarClip = 'working' | 'idle' | 'still';

/**
 * Pure mapping: pipeline activity state -> avatar clip. Unit-tested in
 * tests/agent-avatar.test.ts. Every one of the 8 orb states maps to
 * exactly one clip; there is no unmapped state.
 */
export function avatarClipForState(state: OrbActivityState): AvatarClip {
  switch (state) {
    case 'listening':
    case 'thinking':
    case 'planning':
    case 'executing':
    case 'verifying':
      return 'working';
    case 'blocked':
      return 'still';
    case 'idle':
    case 'complete':
      return 'idle';
  }
}

/**
 * Avatar still per clip + face. There are no video variants for any
 * avatar in the library (Dec 8, 2026), so every clip resolves to the
 * selected face's still image; motion comes from the CSS animation
 * classes, never from a video file. Do NOT point at MP4 files.
 */
export function avatarAssetUrl(clip: AvatarClip, avatarId: number = DEFAULT_AVATAR_ID): string {
  void clip; // All clips resolve to the same still for a given face.
  return avatarLibraryUrlForId(avatarId);
}

/** Live pipeline activity state, from the same stage bus the orb reads. Initial 'idle' until the first real stage event arrives. */
export function useAgentActivityState(): OrbActivityState {
  const [state, setState] = useState<OrbActivityState>('idle');
  useEffect(
    () => subscribeToStages((event) => setState(orbStateForStageEvent(event))),
    [],
  );
  return state;
}

function clipLabel(clip: AvatarClip): string {
  return clip === 'working' ? 'working' : clip === 'idle' ? 'idle' : 'blocked — waiting';
}

export function AgentAvatar({
  state,
  size = 64,
  avatarId = DEFAULT_AVATAR_ID,
}: {
  /** Real pipeline activity state — the ONLY input that picks the clip. */
  state: OrbActivityState;
  size?: number;
  /** Face from the 20-avatar library; unknown ids fall back to #1 Armor NVK. */
  avatarId?: number;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  const clip = avatarClipForState(state);
  const entry = avatarEntryForId(avatarId);
  const stillUrl = avatarAssetUrl(clip, entry.id);
  const label = `NVK Agent avatar — ${entry.name} — ${clipLabel(clip)}`;
  // Procedural motion is keyed ONLY on the clip (see header comment):
  // idle = slow bob/breathe + glow, working = fast pulse + spinning
  // ring, still = no motion. The class names are the animation contract
  // tested in tests/agent-avatar.test.ts.
  const motionClass =
    clip === 'working'
      ? 'nvk-avatar nvk-avatar--working'
      : clip === 'idle'
        ? 'nvk-avatar nvk-avatar--idle'
        : 'nvk-avatar nvk-avatar--still';
  const frame: React.CSSProperties = {
    width: size,
    height: size,
    borderRadius: '50%',
    flexShrink: 0,
    display: 'block',
    position: 'relative',
  };
  const imgStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    borderRadius: '50%',
    objectFit: 'cover',
    border: '1px solid #2a3b4d',
    background: '#050608',
    display: 'block',
  };

  if (imgFailed) {
    // Last resort: never a broken-image icon where the agent's face goes.
    return (
      <span
        role="img"
        aria-label={label}
        className={motionClass}
        style={{
          ...frame,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#00e5ff',
          fontWeight: 800,
          fontSize: Math.max(10, Math.round(size / 3)),
          letterSpacing: 1,
          border: '1px solid #2a3b4d',
          background: '#050608',
        }}
      >
        NVK
      </span>
    );
  }

  // Still image + CSS keyframe motion only. No <video>: no video
  // variants exist for any avatar in the library, and the old knitted
  // mp4s are deleted. The spinning ring renders only while working.
  return (
    <span className={motionClass} style={frame} role="img" aria-label={label}>
      {clip === 'working' && <span className="nvk-avatar-ring" aria-hidden="true" />}
      <img
        src={stillUrl}
        alt=""
        width={size}
        height={size}
        style={imgStyle}
        onError={() => setImgFailed(true)}
      />
    </span>
  );
}
