import type { ProviderConfig } from "./data-types";

export async function reserveProviderCall(_config: ProviderConfig, _now = Date.now()): Promise<void> {
  void _config;
  void _now;
}

export async function recordProviderBackoff(_config: ProviderConfig, _error: unknown): Promise<void> {
  void _config;
  void _error;
}
