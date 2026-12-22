import type { ConfigService } from '@nestjs/config';

export function scanSettings(config: ConfigService) {
  const enabled = config.get<string>('ALBUM_AI_ENABLED') === 'true';
  return {
    enabled,
    autoScan:
      enabled && config.get<string>('ALBUM_AI_AUTO_SCAN_ENABLED') === 'true',
  };
}

// A nested create commits the label and its job together, even if the API restarts.
export function automaticScan(
  config: ConfigService,
  label: string,
  meaning?: string | null,
) {
  return scanSettings(config).autoScan
    ? { create: { label, meaning: meaning?.trim() ?? '' } }
    : undefined;
}
