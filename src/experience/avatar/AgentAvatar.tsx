/**
 * NVK Agent — the NVK avatar as the agent's face.
 *
 * The current NVK avatar (Dec 8, 2026, NvK-approved armor look: chibi
 * armored robot, large circular light-blue face with black NVK text,
 * oversized black/light-blue headphones, black armored bodysuit with
 * glowing cyan/green lines, gold chest plate, tattered black cape with
 * red interior) is the DEFAULT agent avatar. Asset lives in
 * public/avatar/: nvk-avatar.webp (still). There are NO video variants
 * yet — working and idle states both use the still image until new
 * working/idle videos are made. Do NOT point at the old knitted
 * working/idle video files; those files are deleted.
 *
 * STATE DISCIPLINE (same rule as the orb, Phase A): the clip shown is
 * driven ONLY by the real pipeline activity state passed in as a prop —
 * never by a timer, never by a scripted sequence, never by guessing.
 * Active pipeline states (listening / thinking / planning / executing /
 * verifying) map to the working clip; idle / complete map to the idle
 * clip; blocked (halted, waiting on approval) maps to the still clip.
 * All three clips currently resolve to the same still image. If the
 * still fails to load, a plain NVK lettermark renders so the face slot
 * is never a broken image.
 */
import { useEffect, useState } from 'react';
import { subscribeToStages } from '../../intelligence/pipeline';
import {
  orbStateForStageEvent,
  type OrbActivityState,
} from '../orb/orb-state';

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
 * Avatar asset per clip. Dec 8, 2026: no video variants exist for the
 * new armor avatar, so every clip resolves to the still image.
 * When new working/idle videos are made, point working/idle at them.
 */
const AVATAR_FILES: Record<AvatarClip, string> = {
  working: 'avatar/nvk-avatar.webp',
  idle: 'avatar/nvk-avatar.webp',
  still: 'avatar/nvk-avatar.webp',
};

/** Base-relative URL for an avatar asset. Works under Vite (BASE_URL './') and under tsx tests (no Vite env -> './'). */
export function avatarAssetUrl(clip: AvatarClip): string {
  const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env;
  const base = env?.BASE_URL ?? './';
  const rooted = base.endsWith('/') ? base : `${base}/`;
  return `${rooted}${AVATAR_FILES[clip]}`;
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
}: {
  /** Real pipeline activity state — the ONLY input that picks the clip. */
  state: OrbActivityState;
  size?: number;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  const clip = avatarClipForState(state);
  const stillUrl = avatarAssetUrl('still');
  const label = `NVK Agent avatar — ${clipLabel(clip)}`;
  const frame: React.CSSProperties = {
    width: size,
    height: size,
    borderRadius: '50%',
    objectFit: 'cover',
    border: '1px solid #2a3b4d',
    background: '#050608',
    flexShrink: 0,
    display: 'block',
  };

  if (imgFailed) {
    // Last resort: never a broken-image icon where the agent's face goes.
    return (
      <span
        role="img"
        aria-label={label}
        style={{
          ...frame,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#00e5ff',
          fontWeight: 800,
          fontSize: Math.max(10, Math.round(size / 3)),
          letterSpacing: 1,
        }}
      >
        NVK
      </span>
    );
  }

  // No video variants exist for the current armor avatar (Dec 8, 2026),
  // so every clip renders the still image. When new working/idle videos
  // are made, restore a <video> branch keyed on the clip.
  return (
    <img
      src={stillUrl}
      alt={label}
      width={size}
      height={size}
      style={frame}
      onError={() => setImgFailed(true)}
    />
  );
}
