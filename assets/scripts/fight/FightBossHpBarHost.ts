import { _decorator, Component, Node } from 'cc';

const { ccclass, property } = _decorator;

/**
 * Boss 顶栏血条占位：与小怪头顶 `FightMobHpBar` 分离，后续在战斗 UI 顶层挂条 + 技能名等。
 * 当前仅占位，不创建节点。实现时请复用 `FightHpBarColors` 以保持与主角/小怪血条同色板。
 */
@ccclass('FightBossHpBarHost')
export class FightBossHpBarHost extends Component {
    @property({ type: Node, tooltip: 'Boss 血条 UI 根节点（后续接 Prefab）' })
    bossHpBarRoot: Node | null = null;
}
