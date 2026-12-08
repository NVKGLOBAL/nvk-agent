/**
 * NVK Agent — shared 20-avatar library (Dec 8, 2026).
 *
 * Source of truth: ~/workspace/avatar-library/manifest.json (v1). The 20
 * entries below are copied from that manifest verbatim (id, name, file,
 * sha256, bytes, lead colors, description). All 20 are STILL images
 * (WebP) — 0 videos. Nothing here is a video and nothing here claims to
 * be one: the agent animates the stills with honest procedural CSS
 * motion in AgentAvatar.tsx (idle bob/breathe, working pulse + spinning
 * ring). See tests/avatar-library.test.ts, which re-verifies every entry
 * against the files in public/avatar/library/ (sha256 + byte size).
 *
 * Files: public/avatar/library/avatar-01-*.webp … avatar-20-*.webp.
 * The default face (#1 Armor NVK) is the same file as the v1 default
 * public/avatar/nvk-avatar.webp (sha256 identical, verified) — the
 * library copy is the canonical one going forward.
 *
 * Style rules (verified for all 20): NVK Hyper-Signal anime; lettering
 * reads N-V-K exactly, NVK is the only text; Flower of Life / Buga
 * sphere geometry only — never Star of David / six-pointed star /
 * hexagram; never the triangle-infinity-in-circle mark; never knitted /
 * crochet / fluffy.
 */
import { useCallback, useEffect, useState } from 'react';

export interface AvatarLibraryEntry {
  id: number;
  name: string;
  file: string;
  description: string;
  leadColors: string[];
  isDefault: boolean;
  sha256: string;
  bytes: number;
}

export const AVATAR_LIBRARY: AvatarLibraryEntry[] = [
  {
    id: 1,
    name: 'Armor NVK',
    file: 'avatar-01-armor-nvk.webp',
    description:
      'Chibi armored robot, large circular light-blue face with black NVK text, oversized black/light-blue headphones, black armored bodysuit with glowing cyan/green lines, gold chest plate, tattered black cape with red interior.',
    leadColors: ['black', 'light-blue', 'gold'],
    isDefault: true,
    sha256: 'b240f6f6b81a7bb9aa35acd2fd1302bfdf4e17ad52bed6492ca3f3309b18f446',
    bytes: 1296924,
  },
  {
    id: 2,
    name: 'Crimson Samurai',
    file: 'avatar-02-crimson-samurai.webp',
    description:
      'Samurai mecha warrior with a red/black kabuto helmet, golden horns, glowing green visor eyes, red wave-pattern armor, gold NVK chest emblem.',
    leadColors: ['red', 'black', 'gold'],
    isDefault: false,
    sha256: '9a9937fe90e129522c339788b938c7f7eba3105c39315e70b35a6fd29e6624f7',
    bytes: 624212,
  },
  {
    id: 3,
    name: 'Emerald Oracle',
    file: 'avatar-03-emerald-oracle.webp',
    description:
      'Mysterious hooded oracle in a deep-green cloak, glowing white eyes, glowing cyan Flower of Life on the chest, NVK lettering on the hood edge.',
    leadColors: ['green', 'black', 'red'],
    isDefault: false,
    sha256: '404041e188df0d2511cf1274818230817ba37a03c7506d99a1e8d95122931646',
    bytes: 428664,
  },
  {
    id: 4,
    name: 'Lunar Astronaut',
    file: 'avatar-04-lunar-astronaut.webp',
    description:
      'Friendly white/green astronaut android in a round helmet, glowing cyan eyes, NVK on the chest; NVK is the only text in the image.',
    leadColors: ['white', 'green', 'red'],
    isDefault: false,
    sha256: 'f240b02b504b87491916b5d60375672cb9383ff45c3a6a4c7a8463145d16c6f1',
    bytes: 451436,
  },
  {
    id: 5,
    name: 'Orb Android',
    file: 'avatar-05-orb-android.webp',
    description:
      'Glossy black spherical-headed android with a green circular face screen, glowing green NVK on the forehead, black armor with cyan circuit lines and a gold collar ring.',
    leadColors: ['black', 'green', 'cyan'],
    isDefault: false,
    sha256: '73ed99a6b3efaeba07558468aa06c5e1d5ea912757e128f5e758188f1c1540f2',
    bytes: 447294,
  },
  {
    id: 6,
    name: 'Magenta DJ',
    file: 'avatar-06-magenta-dj.webp',
    description:
      'Black DJ robot with oversized magenta headphones, magenta glowing visor face, white sound-wave stripes and red/green equalizer bars, NVK on the headphone band.',
    leadColors: ['black', 'magenta', 'white'],
    isDefault: false,
    sha256: '9380b27cdaf0f8ba56d3a652db276553c8918f279fe5a624f300994cdcb1a492',
    bytes: 473180,
  },
  {
    id: 7,
    name: 'Phoenix Mecha',
    file: 'avatar-07-phoenix-mecha.webp',
    description:
      'Red/white phoenix mecha bird with a golden beak, glowing green eyes, sweeping red feather armor plates, NVK on a white chest plate.',
    leadColors: ['red', 'white', 'gold'],
    isDefault: false,
    sha256: '1188b6036dd0647a9ef82fd0a75f845487ce6ea4d1040107456ca91dbe930a64',
    bytes: 489804,
  },
  {
    id: 8,
    name: 'Cyber Wolf',
    file: 'avatar-08-cyber-wolf.webp',
    description:
      'Green/black cyber wolf mecha with pointed metal ears, glowing cyan eyes, angular armor plates and a red chest stripe, NVK on the forehead plate.',
    leadColors: ['green', 'black', 'red'],
    isDefault: false,
    sha256: '96ee58fe5a252e9d902b40a3b97c8cc32d5a03ae92f5639526a5da522b8b3ee7',
    bytes: 622912,
  },
  {
    id: 9,
    name: 'Shadow Ninja',
    file: 'avatar-09-shadow-ninja.webp',
    description:
      'Black/red ninja android with a sleek metal mask and narrow glowing green visor slit, red cloth wrap, red wave-pattern shoulders, gold NVK badge.',
    leadColors: ['black', 'red', 'green'],
    isDefault: false,
    sha256: '6f59023cac2cb6fd30b8324a7f63f4f84c6b22f7248f792f471cab8329e29530',
    bytes: 491682,
  },
  {
    id: 10,
    name: 'Visor Pilot',
    file: 'avatar-10-visor-pilot.webp',
    description:
      'White/blue fighter pilot android with a smooth white helmet, wide blue-tinted visor, glowing white eyes, green center stripe, blue NVK on the chest.',
    leadColors: ['white', 'blue', 'red'],
    isDefault: false,
    sha256: 'f56158e6ef0e23371571bd2959203478660875e9902ad1f26385f9885c016231',
    bytes: 331342,
  },
  {
    id: 11,
    name: 'Solar Knight',
    file: 'avatar-11-solar-knight.webp',
    description:
      'White/gold solar knight robot with a radiant gold sunburst crest, glowing green eyes, black under-suit, red cape edges, gold NVK on the chest plate.',
    leadColors: ['white', 'gold', 'red'],
    isDefault: false,
    sha256: 'e3f83e88423e7a97782629181394760f106ee44dbfecba1a222f612ad97426ff',
    bytes: 591324,
  },
  {
    id: 12,
    name: 'Tree Guardian',
    file: 'avatar-12-tree-guardian.webp',
    description:
      'Green/black tree guardian android with bark-textured armor, glowing green leaf-circuit veins, branching metal antler crown, glowing cyan Flower of Life and white NVK on a bark chest plate.',
    leadColors: ['green', 'black', 'cyan'],
    isDefault: false,
    sha256: '762cd482e60d02008b47d3abd7a4d60c45c266e027fb5f394584e0b73f8d4554',
    bytes: 724532,
  },
  {
    id: 13,
    name: 'Velocity Racer',
    file: 'avatar-13-velocity-racer.webp',
    description:
      'Red/white racing speed mecha with an aerodynamic finned helmet, glowing green visor, black wave stripes, gold NVK on the chest.',
    leadColors: ['red', 'white', 'black'],
    isDefault: false,
    sha256: 'c4b94a92ede166d0533bb500cc828570a714dfd06bee345b66f681e8762cf639',
    bytes: 631094,
  },
  {
    id: 14,
    name: 'Medic Android',
    file: 'avatar-14-medic-android.webp',
    description:
      'Friendly white/green medic android with soft glowing cyan eyes, green visor band, glowing green chest pulse light, red shoulder patch, green NVK on the chest.',
    leadColors: ['white', 'green', 'red'],
    isDefault: false,
    sha256: '29da5cd792a98169e5dd775d082b5d82dda1c78d0f6da40e044c5c7d76299c73',
    bytes: 379486,
  },
  {
    id: 15,
    name: 'Stealth Drone',
    file: 'avatar-15-stealth-drone.webp',
    description:
      'Black/cyan stealth drone android with a faceted drone head, wide cyan sensor visor, antenna with green light, glowing cyan edge lines, cyan NVK on the forehead.',
    leadColors: ['black', 'cyan', 'red'],
    isDefault: false,
    sha256: '958573c5a2e8f22bfe24b918eb0baed4417b3cd68725d281cb143eb5f22451fb',
    bytes: 405916,
  },
  {
    id: 16,
    name: 'Wave Surfer',
    file: 'avatar-16-wave-surfer.webp',
    description:
      'Red/white wave surfer robot with a rounded white helmet and red wave-crest fins, cheerful glowing green eyes, black armor with bold red/white wave patterns, gold NVK on the chest.',
    leadColors: ['red', 'white', 'black'],
    isDefault: false,
    sha256: '6409bd930c6efd4c0983e94f2d1e8dae0b9dc0a1a8846df842742eae1bf939b7',
    bytes: 393864,
  },
  {
    id: 17,
    name: 'Lunar Guardian',
    file: 'avatar-17-lunar-guardian.webp',
    description:
      'Silver/white lunar guardian robot with a crescent-moon helmet, single glowing green circular face visor, white armor with silver trim, red chest stripe, silver NVK on the chest.',
    leadColors: ['white', 'silver', 'red'],
    isDefault: false,
    sha256: '946366b3c4d934e443c24b9c61ce63823b841cb6242a4c7393af71ebf82b814a',
    bytes: 397274,
  },
  {
    id: 18,
    name: 'Void Reaper',
    file: 'avatar-18-void-reaper.webp',
    description:
      'Black/red void reaper android with a tall pointed hood, dark metal skull-like mask, glowing red eyes, tattered black cloak with red interior, green glowing runes, red NVK on the chest plate.',
    leadColors: ['black', 'red', 'green'],
    isDefault: false,
    sha256: '73f9b8d7ad16264967afe6c81ff5c2ea7c121bd7cb707b54483d0f418ed968eb',
    bytes: 463124,
  },
  {
    id: 19,
    name: 'Abyss Diver',
    file: 'avatar-19-abyss-diver.webp',
    description:
      'Blue/white deep-sea diver mecha with a round blue diving helmet and large circular glass porthole showing glowing cyan eyes, white pressure suit with green stripes, NVK on the helmet ring.',
    leadColors: ['blue', 'white', 'green'],
    isDefault: false,
    sha256: '29c7132e6341d3d36f1321cac94be558cea54043a8c88a6e14eeff6a72c6075d',
    bytes: 578644,
  },
  {
    id: 20,
    name: 'Arcade Bot',
    file: 'avatar-20-arcade-bot.webp',
    description:
      'White/red retro arcade robot with a boxy CRT-monitor head, green screen face with pixel eyes and smile, antenna with a green ball, black body with green/white pixel waves, red NVK chest plate.',
    leadColors: ['white', 'red', 'green'],
    isDefault: false,
    sha256: '302e6984ec576118609bba276f1c49c1b3080416a7b9ea1576539c8666b451af',
    bytes: 415198,
  },
];

export const DEFAULT_AVATAR_ID = 1;

export const AVATAR_STORAGE_KEY = 'nvk-agent-avatar-id';

/** Custom event fired on window whenever the selection changes in this tab. */
export const AVATAR_CHANGED_EVENT = 'nvk-agent-avatar-changed';

export function avatarEntryForId(id: number): AvatarLibraryEntry {
  return AVATAR_LIBRARY.find((e) => e.id === id) ?? AVATAR_LIBRARY[0];
}

export function avatarFileForId(id: number): string {
  return `avatar/library/${avatarEntryForId(id).file}`;
}

/** Base-relative URL for an avatar still. Works under Vite (BASE_URL './') and under tsx tests (no Vite env -> './'). */
export function avatarLibraryUrlForId(id: number): string {
  const env = (import.meta as unknown as { env?: { BASE_URL?: string } }).env;
  const base = env?.BASE_URL ?? './';
  const rooted = base.endsWith('/') ? base : `${base}/`;
  return `${rooted}${avatarFileForId(id)}`;
}

export interface AvatarStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): AvatarStorage | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  return window.localStorage;
}

/** Parse a stored value; anything unknown, non-numeric, or out of range falls back to the default (#1 Armor NVK). */
export function parseStoredAvatarId(raw: string | null): number {
  if (raw == null) return DEFAULT_AVATAR_ID;
  const id = Number.parseInt(raw, 10);
  if (!Number.isInteger(id)) return DEFAULT_AVATAR_ID;
  return AVATAR_LIBRARY.some((e) => e.id === id) ? id : DEFAULT_AVATAR_ID;
}

export function loadSelectedAvatarId(storage: AvatarStorage | null = defaultStorage()): number {
  if (!storage) return DEFAULT_AVATAR_ID;
  try {
    return parseStoredAvatarId(storage.getItem(AVATAR_STORAGE_KEY));
  } catch {
    return DEFAULT_AVATAR_ID;
  }
}

export function saveSelectedAvatarId(id: number, storage: AvatarStorage | null = defaultStorage()): void {
  const valid = AVATAR_LIBRARY.some((e) => e.id === id) ? id : DEFAULT_AVATAR_ID;
  try {
    storage?.setItem(AVATAR_STORAGE_KEY, String(valid));
  } catch {
    // Storage unavailable (private mode, quota) — the in-memory state
    // still updates via the hook; the choice just does not persist.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AVATAR_CHANGED_EVENT, { detail: { id: valid } }));
  }
}

/**
 * The user's chosen face, shared by every AgentAvatar on the page
 * (header, orb footer, chat turns). Reads localStorage on mount and
 * stays in sync when the picker saves a new choice — in this tab via
 * the custom event, across tabs via the storage event. Defaults to
 * #1 Armor NVK. No timers; the state changes only when the user picks.
 */
export function useSelectedAvatar(): {
  avatarId: number;
  selectAvatar: (id: number) => void;
} {
  const [avatarId, setAvatarId] = useState<number>(() => loadSelectedAvatarId());
  useEffect(() => {
    const sync = () => setAvatarId(loadSelectedAvatarId());
    const onCustom = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: number }>).detail;
      if (typeof detail?.id === 'number') setAvatarId(avatarEntryForId(detail.id).id);
    };
    window.addEventListener('storage', sync);
    window.addEventListener(AVATAR_CHANGED_EVENT, onCustom);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener(AVATAR_CHANGED_EVENT, onCustom);
    };
  }, []);
  const selectAvatar = useCallback((id: number) => {
    saveSelectedAvatarId(id);
    setAvatarId(avatarEntryForId(id).id);
  }, []);
  return { avatarId, selectAvatar };
}
