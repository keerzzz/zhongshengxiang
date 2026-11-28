export interface LifecycleStore {
  markAssetTakedown(assetId: string): Promise<void>;
  invalidateAssetCache(assetId: string): Promise<void>;
  findExpiredPrivateAssets(cutoffIso: string): Promise<string[]>;
  deletePrivateAsset(assetId: string): Promise<void>;
}

export async function handleComplaintDecision(
  complaint: { target_asset_id: string; status: string },
  store: LifecycleStore,
): Promise<{ took_down: boolean }> {
  if (complaint.status === "upheld_takedown") {
    await store.markAssetTakedown(complaint.target_asset_id);
    await store.invalidateAssetCache(complaint.target_asset_id);
    return { took_down: true };
  }
  return { took_down: false };
}

export async function cleanupExpiredPrivateDecomposeAssets(
  now: Date,
  store: LifecycleStore,
  retentionDays = 30,
): Promise<{ purged_ids: string[] }> {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000).toISOString();
  const expiredIds = await store.findExpiredPrivateAssets(cutoff);
  for (const id of expiredIds) {
    await store.deletePrivateAsset(id);
  }
  return { purged_ids: expiredIds };
}

export default function registerAssetLifecycleHook(): void {
  // Directus 12 action/schedule adapter binds handleComplaintDecision & cleanupExpiredPrivateDecomposeAssets
}
