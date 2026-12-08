/**
 * NVK Agent — Agent face picker (v2, Dec 8, 2026).
 *
 * A simple grid of the 20 still faces in the shared avatar library
 * (src/experience/avatar/avatarLibrary.ts). Picking a face saves the
 * choice in localStorage (key `nvk-agent-avatar-id`) via
 * useSelectedAvatar, so every AgentAvatar on the page (header, orb
 * footer, chat turns) switches immediately and the choice survives
 * reloads. Default is #1 Armor NVK. All 20 are still images — the
 * motion is procedural CSS on the still (see AgentAvatar.tsx); the
 * picker never claims any face is a video.
 */
import { AVATAR_LIBRARY, avatarLibraryUrlForId, useSelectedAvatar } from './avatarLibrary';

export function AvatarPicker() {
  const { avatarId, selectAvatar } = useSelectedAvatar();

  return (
    <section aria-label="Agent face">
      <h3 style={styles.heading}>Agent face</h3>
      <p style={styles.note}>
        Pick the agent&apos;s face. All 20 are still images — the idle bob
        and working pulse are procedural motion on the still, not video.
      </p>
      <div role="radiogroup" aria-label="Choose the agent face" style={styles.grid}>
        {AVATAR_LIBRARY.map((entry) => {
          const selected = entry.id === avatarId;
          return (
            <button
              key={entry.id}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={`${entry.name}${selected ? ' — selected' : ''}`}
              title={entry.description}
              onClick={() => selectAvatar(entry.id)}
              style={{
                ...styles.cell,
                ...(selected ? styles.cellSelected : {}),
              }}
            >
              <img
                src={avatarLibraryUrlForId(entry.id)}
                alt=""
                width={56}
                height={56}
                style={styles.thumb}
                loading="lazy"
              />
              <span style={styles.name}>
                {entry.id}. {entry.name}
              </span>
              {selected && <span style={styles.badge}>Selected</span>}
            </button>
          );
        })}
      </div>
    </section>
  );
}

const styles: Record<string, React.CSSProperties> = {
  heading: { margin: '0 0 6px', fontSize: 16 },
  note: { margin: '0 0 12px', fontSize: 13, color: '#8fa3b8' },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))',
    gap: 8,
  },
  cell: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 6,
    padding: '10px 6px',
    background: '#050608',
    color: '#e8eef4',
    border: '1px solid #2a3b4d',
    borderRadius: 12,
    cursor: 'pointer',
    fontSize: 12,
  },
  cellSelected: {
    borderColor: '#00e5ff',
    outline: '2px solid #00e5ff',
    outlineOffset: -2,
  },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: '50%',
    objectFit: 'cover',
    display: 'block',
  },
  name: { textAlign: 'center', lineHeight: 1.3 },
  badge: { fontSize: 11, color: '#00e5ff', fontWeight: 700 },
};
