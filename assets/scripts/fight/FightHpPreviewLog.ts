import type { Node } from 'cc';

/**
 * 预扣血条 / 血条绑定排查：设为 `true` 时在控制台输出 `[FightHpPreview:…]` 日志。
 * 问题定位完后请改回 `false`，避免刷屏。
 */
export const FIGHT_HP_PREVIEW_LOG = true;

export function hpPreviewLog(scope: string, msg: string, ...args: unknown[]) {
    if (!FIGHT_HP_PREVIEW_LOG) return;
    console.log(`[FightHpPreview:${scope}] ${msg}`, ...args);
}

/** 从根到叶打印节点链，便于确认 FightBattleStage 与 FightActionZone 的层级关系 */
export function hpPreviewNodePath(n: Node | null, maxParts = 14): string {
    if (!n?.isValid) return '(null)';
    const parts: string[] = [];
    let x: Node | null = n;
    while (x?.isValid && parts.length < maxParts) {
        parts.unshift(x.name);
        x = x.parent;
    }
    const more = x?.isValid ? '/…' : '';
    return parts.join('/') + more;
}
