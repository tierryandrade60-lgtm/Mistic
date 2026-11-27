export type GraphicsMode = 'automatic' | 'custom';
export type QualityLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';
export type ShadowQuality = 'off' | 'low' | 'medium' | 'high' | 'ultra';
export type ResolutionScale =
  | 'very-low'
  | 'low'
  | 'low-med'
  | 'medium'
  | 'med-high'
  | 'high'
  | 'very-high'
  | 'native';
export type CloudQuality = 'off' | 'low' | 'medium' | 'high' | 'ultra';
export type LightingQuality = 'fast' | 'standard' | 'rich';
export type CrosshairStyle = 'circle-dot' | 'crosshair' | 'dot';

export interface QualityLevelProfile {
  level: QualityLevel;
  label: string;
  preset: QualityPreset;
  shadows: ShadowQuality;
  resolution: ResolutionScale;
  clouds: CloudQuality;
  distanceFog: boolean;
  windTrails: boolean;
  postProcessing: boolean;
  subtleBlur: boolean;
  anisotropy: number;
  lighting: LightingQuality;
  envIntensity: number;
  exposure: number;
}

export const QUALITY_LEVELS: readonly QualityLevel[] = [1, 2, 3, 4, 5, 6, 7, 8];

export const QUALITY_LEVEL_PROFILES: Record<QualityLevel, QualityLevelProfile> = {
  1: {
    level: 1,
    label: 'Very Low',
    preset: 'low',
    shadows: 'off',
    resolution: 'very-low',
    clouds: 'off',
    distanceFog: false,
    windTrails: false,
    postProcessing: false,
    subtleBlur: false,
    anisotropy: 1,
    lighting: 'fast',
    envIntensity: 0.44,
    exposure: 1.0,
  },
  2: {
    level: 2,
    label: 'Low',
    preset: 'low',
    shadows: 'off',
    resolution: 'low',
    clouds: 'low',
    distanceFog: true,
    windTrails: false,
    postProcessing: false,
    subtleBlur: false,
    anisotropy: 1,
    lighting: 'fast',
    envIntensity: 0.52,
    exposure: 0.99,
  },
  3: {
    level: 3,
    label: 'Low-Med',
    preset: 'low',
    shadows: 'low',
    resolution: 'low-med',
    clouds: 'low',
    distanceFog: true,
    windTrails: false,
    postProcessing: false,
    subtleBlur: false,
    anisotropy: 2,
    lighting: 'standard',
    envIntensity: 0.58,
    exposure: 0.98,
  },
  4: {
    level: 4,
    label: 'Medium',
    preset: 'medium',
    shadows: 'medium',
    resolution: 'medium',
    clouds: 'medium',
    distanceFog: true,
    windTrails: true,
    postProcessing: false,
    subtleBlur: false,
    anisotropy: 4,
    lighting: 'standard',
    envIntensity: 0.66,
    exposure: 0.98,
  },
  5: {
    level: 5,
    label: 'Med-High',
    preset: 'medium',
    shadows: 'medium',
    resolution: 'med-high',
    clouds: 'medium',
    distanceFog: true,
    windTrails: true,
    postProcessing: false,
    subtleBlur: false,
    anisotropy: 4,
    lighting: 'rich',
    envIntensity: 0.7,
    exposure: 0.98,
  },
  6: {
    level: 6,
    label: 'High',
    preset: 'high',
    shadows: 'high',
    resolution: 'high',
    clouds: 'high',
    distanceFog: true,
    windTrails: true,
    postProcessing: true,
    subtleBlur: true,
    anisotropy: 8,
    lighting: 'rich',
    envIntensity: 0.74,
    exposure: 0.98,
  },
  7: {
    level: 7,
    label: 'Very High',
    preset: 'high',
    shadows: 'high',
    resolution: 'very-high',
    clouds: 'high',
    distanceFog: true,
    windTrails: true,
    postProcessing: true,
    subtleBlur: true,
    anisotropy: 8,
    lighting: 'rich',
    envIntensity: 0.78,
    exposure: 0.98,
  },
  8: {
    level: 8,
    label: 'Ultra',
    preset: 'ultra',
    shadows: 'ultra',
    resolution: 'native',
    clouds: 'ultra',
    distanceFog: true,
    windTrails: true,
    postProcessing: true,
    subtleBlur: true,
    anisotropy: 8,
    lighting: 'rich',
    envIntensity: 0.82,
    exposure: 0.98,
  },
};

export interface GraphicsSettings {
  graphicsMode: GraphicsMode;
  qualityLevel: QualityLevel;
  preset: QualityPreset;
  shadows: ShadowQuality;
  resolution: ResolutionScale;
  clouds: CloudQuality;
  distanceFog: boolean;
  windTrails: boolean;
  crosshairStyle: CrosshairStyle;
  masterVolume: number; // 0..100
  sensitivity: number; // 0..100
  cameraZoom: number; // 2.4..9.5 (default 4.65)
  cameraShake: boolean;
  screenEffects: boolean;
}

export const DEFAULT_CAMERA_ZOOM = 4.65;
export const MIN_CAMERA_ZOOM = 2.4;
export const MAX_CAMERA_ZOOM = 9.5;

export function clampQualityLevel(raw: unknown, fallback: QualityLevel = 6): QualityLevel {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const rounded = Math.round(raw);
    if (rounded >= 1 && rounded <= 8) {
      return rounded as QualityLevel;
    }
  }
  return fallback;
}

export function detectInitialAutoLevel(isPc = false): QualityLevel {
  if (typeof navigator === 'undefined') {
    return isPc ? 6 : 4;
  }
  const cores = navigator.hardwareConcurrency ?? (isPc ? 6 : 4);
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? (isPc ? 8 : 4);

  if (!isPc) {
    if (cores <= 4 || mem <= 3) return 3;
    if (cores >= 8 && mem >= 6) return 5;
    return 4;
  }

  if (cores <= 2 || mem <= 2) return 3;
  if (cores <= 4 || mem <= 4) return 4;
  return 6;
}

export const DEFAULT_GRAPHICS_SETTINGS: GraphicsSettings = {
  graphicsMode: 'automatic',
  qualityLevel: 6,
  preset: QUALITY_LEVEL_PROFILES[6].preset,
  shadows: QUALITY_LEVEL_PROFILES[6].shadows,
  resolution: QUALITY_LEVEL_PROFILES[6].resolution,
  clouds: QUALITY_LEVEL_PROFILES[6].clouds,
  distanceFog: QUALITY_LEVEL_PROFILES[6].distanceFog,
  windTrails: QUALITY_LEVEL_PROFILES[6].windTrails,
  crosshairStyle: 'dot',
  masterVolume: 75,
  sensitivity: 50,
  cameraZoom: DEFAULT_CAMERA_ZOOM,
  cameraShake: true,
  screenEffects: true,
};

const STORAGE_KEY_PC = 'pixel_stride_settings_pc_v3';
const STORAGE_KEY_MOBILE = 'pixel_stride_settings_mobile_v3';
const LEGACY_STORAGE_KEY_PC = 'pixel_stride_settings_pc_v2';
const LEGACY_STORAGE_KEY_MOBILE = 'pixel_stride_settings_mobile_v2';
const LEGACY_STORAGE_KEY = 'pixel_stride_settings_v2';

export function getDefaultGraphicsSettings(isPc = false): GraphicsSettings {
  const autoLevel = detectInitialAutoLevel(isPc);
  const profile = QUALITY_LEVEL_PROFILES[autoLevel];
  return {
    ...DEFAULT_GRAPHICS_SETTINGS,
    graphicsMode: 'automatic',
    qualityLevel: autoLevel,
    preset: profile.preset,
    shadows: profile.shadows,
    resolution: profile.resolution,
    clouds: profile.clouds,
    distanceFog: profile.distanceFog,
    windTrails: profile.windTrails,
    sensitivity: isPc ? 50 : 55,
  };
}

export function applyQualityLevelToSettings(
  current: GraphicsSettings,
  level: QualityLevel,
  mode: GraphicsMode = current.graphicsMode,
): GraphicsSettings {
  const profile = QUALITY_LEVEL_PROFILES[level];
  return {
    ...current,
    graphicsMode: mode,
    qualityLevel: level,
    preset: profile.preset,
    shadows: profile.shadows,
    resolution: profile.resolution,
    clouds: profile.clouds,
    distanceFog: profile.distanceFog,
    windTrails: profile.windTrails,
  };
}

function mapLegacyPresetToLevel(preset: unknown): QualityLevel | null {
  switch (preset) {
    case 'low':
      return 2;
    case 'medium':
      return 4;
    case 'high':
      return 6;
    case 'ultra':
      return 8;
    default:
      return null;
  }
}

export function loadGraphicsSettings(isPc = false): GraphicsSettings {
  const defaults = getDefaultGraphicsSettings(isPc);
  try {
    const key = isPc ? STORAGE_KEY_PC : STORAGE_KEY_MOBILE;
    const legacyKey = isPc ? LEGACY_STORAGE_KEY_PC : LEGACY_STORAGE_KEY_MOBILE;
    const raw =
      localStorage.getItem(key) ??
      localStorage.getItem(legacyKey) ??
      localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GraphicsSettings>;

    const graphicsMode: GraphicsMode =
      parsed.graphicsMode === 'custom' || parsed.graphicsMode === 'automatic'
        ? parsed.graphicsMode
        : parsed.preset
          ? 'custom'
          : defaults.graphicsMode;

    const legacyLevel = mapLegacyPresetToLevel(parsed.preset);
    const qualityLevel: QualityLevel =
      typeof parsed.qualityLevel === 'number'
        ? clampQualityLevel(parsed.qualityLevel, defaults.qualityLevel)
        : legacyLevel ?? defaults.qualityLevel;

    const effectiveLevel =
      graphicsMode === 'automatic' ? defaults.qualityLevel : qualityLevel;
    const profile = QUALITY_LEVEL_PROFILES[effectiveLevel];

    const crosshairStyle: CrosshairStyle =
      parsed.crosshairStyle === 'circle-dot' ||
      parsed.crosshairStyle === 'crosshair' ||
      parsed.crosshairStyle === 'dot'
        ? parsed.crosshairStyle
        : defaults.crosshairStyle;

    const masterVolume =
      typeof parsed.masterVolume === 'number' && Number.isFinite(parsed.masterVolume)
        ? Math.min(100, Math.max(0, Math.round(parsed.masterVolume)))
        : defaults.masterVolume;

    const sensitivity =
      typeof parsed.sensitivity === 'number' && Number.isFinite(parsed.sensitivity)
        ? Math.min(100, Math.max(0, Math.round(parsed.sensitivity)))
        : defaults.sensitivity;

    const cameraZoom =
      typeof parsed.cameraZoom === 'number' && Number.isFinite(parsed.cameraZoom)
        ? Math.min(MAX_CAMERA_ZOOM, Math.max(MIN_CAMERA_ZOOM, parsed.cameraZoom))
        : DEFAULT_CAMERA_ZOOM;

    const cameraShake =
      typeof parsed.cameraShake === 'boolean'
        ? parsed.cameraShake
        : defaults.cameraShake;

    const screenEffects =
      typeof parsed.screenEffects === 'boolean'
        ? parsed.screenEffects
        : defaults.screenEffects;

    return {
      graphicsMode,
      qualityLevel: effectiveLevel,
      preset: profile.preset,
      shadows: profile.shadows,
      resolution: profile.resolution,
      clouds: profile.clouds,
      distanceFog: profile.distanceFog,
      windTrails: profile.windTrails,
      crosshairStyle,
      masterVolume,
      sensitivity,
      cameraZoom,
      cameraShake,
      screenEffects,
    };
  } catch {
    return defaults;
  }
}

export function saveGraphicsSettings(settings: GraphicsSettings, isPc = false): void {
  try {
    const key = isPc ? STORAGE_KEY_PC : STORAGE_KEY_MOBILE;
    localStorage.setItem(key, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}
