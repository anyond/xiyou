/** 仅作兜底：预制体 `FightMobRuntime.baseDisplayName` 未填且刷怪未传 `displayName` 时使用（与数值 archetype 解耦，后续可改读表） */
export function mobDisplayNameForSpawn(prefabKey: string, archetypeId: string): string {
    const id = archetypeId || prefabKey;
    const map: Record<string, string> = {
        melee: '铁牙小妖',
        ranged: '投石小妖',
    };
    return map[id] ?? '小妖';
}
