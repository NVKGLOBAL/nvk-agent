/**
 * NVK Agent — the NVK avatar as the agent's face.
 *
 * The current NVK avatar (logo face, dark NVK jacket/hoodie, over-ear
 * headphones) is the DEFAULT agent avatar. Assets live in public/avatar/:
 * nvk-avatar.webp (still), nvk-avatar-working.mp4 (working state),
 * nvk-avatar-idle.mp4 (idle state).
 *
 * STATE DISCIPLINE (same rule as the orb, Phase A): the clip shown is
 * driven ONLY by the real pipeline activity state passed in as a prop —
 * never by a timer, never by a scripted sequence, never by guessing.
 * Active pipeline states (listening / thinking / planning / executing /
 * verifying) show the working clip; idle / complete show the idle clip;
 * blocked (halted, waiting on approval) shows the still image, because
 * the agent is not working. If a video cannot play, the still image is
 * the fallback; if even the still fails to load, a plain NVK lettermark
 * renders so the face slot is never a broken image.
 *
 * Reduced motion: users who prefer reduced motion always get the still
 * image, never a looping video.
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

const AVATAR_FILES: Record<AvatarClip, string> = {
  working: 'avatar/nvk-avatar-working.mp4',
  idle: 'avatar/nvk-avatar-idle.mp4',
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
  const [videoFailed, setVideoFailed] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const clip = avatarClipForState(state);
  // A clip change is a new asset, not a retry of a failed one: a video
  // that failed in one state must not poison the other state's clip.
  useEffect(() => {
    setVideoFailed(false);
  }, [clip]);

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

  if (reducedMotion || videoFailed || clip === 'still') {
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

  const videoUrl = avatarAssetUrl(clip);
  return (
    <video
      key={videoUrl}
      src={videoUrl}
      poster={stillUrl}
      autoPlay
      loop
      muted
      playsInline
      width={size}
      height={size}
      aria-label={label}
      style={frame}
      onError={() => setVideoFailed(true)}
    />
  );
}
