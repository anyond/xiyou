import { _decorator, Component, Node } from 'cc';
const { ccclass, property } = _decorator;

/**
 * 挂在小怪根节点：追击参数 + **战斗用 X 体积**（用于停火、进攻击范围判定）。
 *
 * **体积**：`hitBoundsNode` 指定子节点（推荐：空节点 `Hitbox` + UITransform 对齐身体）时，用该节点与一层子节点的 UIT 世界外包盒；留空则若存在名为 `Hitbox` 的子节点会优先用它；再否则用**怪根 + 直接子节点**的 UIT 并集。（主角侧在 `FightStageController` 里同样优先子节点 `Hitbox`，否则只用 Hero 根 UIT。）
 *
 * 若预制体未挂本组件，FightStageController 生成怪时会自动补一份（使用下方默认值）。
 */
@ccclass('FightMobChase')
export class FightMobChase extends Component {
    @property({
        type: Node,
        tooltip:
            '可选。指定时用该节点（及直接子节点）的 UITransform 世界外包盒作为本怪 X 体积；不指定则用根+直接子节点 UIT 并集。需要不对称或精确受击区时用子节点 Hitbox 最稳妥',
    })
    hitBoundsNode: Node | null = null;

    @property({ tooltip: '追主角时世界坐标 X 方向速度（像素/秒）' })
    chaseSpeed = 200;

    @property({
        tooltip:
            '停火距离：主角与本怪「战斗 X 外包盒」最近边距 ≤ 此值时不再靠近；外包盒见本组件类注释',
    })
    chaseStopDistance = 200;
}
