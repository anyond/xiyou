import { _decorator, Button, Component, Node } from 'cc';
import { EquipDetailPopup } from './EquipDetailPopup';
const { ccclass } = _decorator;

type SlotBind = { nodeName: string; slotId: string; title: string };

/**
 * 挂在 `FightEquipStatusPanel`：按槽位名查找节点（EquipGrid / EquipRow / 子树），用已有 `cc.Button` 打开 `EquipDetailPopup`。
 * `findDeep` 跳过 `ActionButtons`，避免误绑。
 */
@ccclass('FightEquipSlotBinder')
export class FightEquipSlotBinder extends Component {
    private readonly slots: SlotBind[] = [
        { nodeName: 'WeaponSlot', slotId: 'weapon', title: '武器' },
        { nodeName: 'SlotChest', slotId: 'chest', title: '胸甲' },
        { nodeName: 'SlotHead', slotId: 'head', title: '头盔' },
        { nodeName: 'SlotLegs', slotId: 'legs', title: '护腿' },
        { nodeName: 'SlotBack', slotId: 'back', title: '背饰' },
        { nodeName: 'SlotNecklace', slotId: 'necklace', title: '项链' },
        { nodeName: 'SlotWaist', slotId: 'waist', title: '腰带' },
        { nodeName: 'SlotHands', slotId: 'hands', title: '护手' },
        { nodeName: 'SlotFeet', slotId: 'feet', title: '战靴' },
        { nodeName: 'SlotAccessory', slotId: 'accessory', title: '饰品' },
        { nodeName: 'SlotRing', slotId: 'ring', title: '戒指' },
    ];

    private _popup: EquipDetailPopup | null = null;
    private readonly _slotClicks: { target: Node; handler: () => void }[] = [];

    onLoad() {
        this._slotClicks.length = 0;
        this._popup = this.findDetailPopup();
        if (!this._popup) {
            console.warn('[EquipSlot] 未在 Canvas/EquipDetailLayer 上找到 EquipDetailPopup');
            return;
        }

        for (const s of this.slots) {
            const n = this.findSlotNode(s.nodeName);
            if (!n) {
                console.warn(`[EquipSlot] 未找到槽位节点：${s.nodeName}`);
                continue;
            }

            const btn = n.getComponent(Button) ?? n.getComponentInChildren(Button);
            if (!btn) {
                console.warn(`[EquipSlot] 槽位「${s.nodeName}」节点「${n.name}」无 Button，已跳过`);
                continue;
            }
            if (!btn.target) btn.target = btn.node;
            btn.interactable = true;

            const target = btn.node;
            const handler = () => this._popup?.show(s.slotId, s.title);
            target.off(Button.EventType.CLICK, handler, this);
            target.on(Button.EventType.CLICK, handler, this);
            this._slotClicks.push({ target, handler });
        }
    }

    onDestroy() {
        for (const { target, handler } of this._slotClicks) {
            if (target.isValid) target.off(Button.EventType.CLICK, handler, this);
        }
        this._slotClicks.length = 0;
    }

    private findDetailPopup(): EquipDetailPopup | null {
        let p: Node | null = this.node;
        while (p && p.name !== 'Canvas') {
            p = p.parent;
        }
        if (!p) return null;
        const layer = p.getChildByName('EquipDetailLayer');
        if (!layer) return null;
        return layer.getComponent(EquipDetailPopup) ?? layer.getComponentInChildren(EquipDetailPopup);
    }

    private findSlotNode(slotName: string): Node | null {
        const direct = this.node.getChildByName(slotName);
        if (direct) return direct;

        const grid = this.node.getChildByName('EquipGrid') ?? this.findDeep(this.node, 'EquipGrid');
        if (grid) {
            const inGrid = this.findDeep(grid, slotName);
            if (inGrid) return inGrid;
        }

        const row =
            this.node.getChildByName('EquipRow') ??
            this.node.getChildByPath?.('CenterColumn/EquipRow') ??
            this.findDeep(this.node, 'EquipRow');
        if (row) {
            const inRow = row.getChildByName(slotName) ?? this.findDeep(row, slotName);
            if (inRow) return inRow;
        }

        return this.findDeep(this.node, slotName);
    }

    private findDeep(root: Node, name: string): Node | null {
        if (root.name === name) return root;
        for (const c of root.children) {
            if (c.name === 'ActionButtons') continue;
            const hit = this.findDeep(c, name);
            if (hit) return hit;
        }
        return null;
    }
}
