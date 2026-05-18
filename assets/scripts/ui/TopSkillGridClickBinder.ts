import { _decorator, Button, Color, Component, director, Label, Node, Sprite } from 'cc';
import { ensureFightCombatConfigLoaded } from '../fight/FightCombatConfigLoader';
import { FightHeroSkills } from '../fight/FightHeroSkills';
import { FightSkillCooldownOverlay } from '../fight/FightSkillCooldownOverlay';

const { ccclass, property } = _decorator;

type SkillEntry = {
    nodeName: string;
    displayName: string;
};

type SlotBinding = {
    skill: SkillEntry;
    button: Button;
    btnNode: Node;
    iconSprite: Sprite | null;
    iconOrigColor: Color | null;
    label: Label | null;
    labelOrigColor: Color | null;
    cooldownOverlay: FightSkillCooldownOverlay | null;
    /** `0` 基础 / `1` 伤害 / `2` 位移；`null` 为占位槽 */
    slot: number | null;
    onClick: () => void;
    lastEnabled: boolean | undefined;
};

/**
 * 挂在 `TopSkillGrid`：为子格子绑定 Button。
 * `SkillBasic` / `SkillDamage` / `SkillMove` → `FightHeroSkills.requestCast(0|1|2)`；其余槽位占位。
 *
 * 未开始荡妖时不可点；开战后按 `canCast` 灰化；技能 CD / GCD 显示扫掠（专属 CD 带秒数）。
 */
@ccclass('TopSkillGridClickBinder')
export class TopSkillGridClickBinder extends Component {
    @property({ type: FightHeroSkills, tooltip: '留空则从运行中的场景里查找 Hero 上的 FightHeroSkills' })
    heroSkills: FightHeroSkills | null = null;

    @property({ tooltip: '是否在找不到格子或无 Button 时打印日志' })
    logMissingCells = false;

    @property({ tooltip: '不可施法时图标与文字 RGB 相对原色的乘子（0~1）' })
    disabledTintMul = 0.45;

    private readonly skills: SkillEntry[] = [
        { nodeName: 'SkillBasic', displayName: '基础' },
        { nodeName: 'SkillDamage', displayName: '伤害' },
        { nodeName: 'SkillMove', displayName: '位移' },
        { nodeName: 'SkillDefense', displayName: '防御' },
        { nodeName: 'SkillUltimate', displayName: '终极' },
        { nodeName: 'SkillTransform', displayName: '变身' },
    ];

    private readonly slotBindings: SlotBinding[] = [];

    onLoad() {
        void ensureFightCombatConfigLoaded();
        this.slotBindings.length = 0;

        for (const skill of this.skills) {
            const cell = this.node.getChildByName(skill.nodeName);
            if (!cell) {
                if (this.logMissingCells) {
                    console.log(`[FightSkill] 跳过未挂载的格子：${skill.nodeName}`);
                }
                continue;
            }

            const btnOnSelf = cell.getComponent(Button);
            const btnAnywhere = btnOnSelf ?? cell.getComponentInChildren(Button);
            if (!btnAnywhere) {
                if (this.logMissingCells) {
                    console.log(`[FightSkill] 跳过（无 Button）：${skill.nodeName}`);
                }
                continue;
            }

            if (!btnAnywhere.target) {
                btnAnywhere.target = btnAnywhere.node;
            }

            const btnNode = btnAnywhere.node;
            const iconSprite = cell.getComponent(Sprite);
            const iconOrigColor = iconSprite ? iconSprite.color.clone() : null;
            const label = cell.getComponentInChildren(Label);
            const labelOrigColor = label ? label.color.clone() : null;

            let slot: number | null = null;
            if (skill.nodeName === 'SkillBasic') slot = 0;
            else if (skill.nodeName === 'SkillDamage') slot = 1;
            else if (skill.nodeName === 'SkillMove') slot = 2;

            const cooldownOverlay =
                cell.getComponent(FightSkillCooldownOverlay) ??
                cell.addComponent(FightSkillCooldownOverlay);

            const onClick = () => this.handleSkillCellClicked(skill, btnAnywhere);
            btnNode.on(Button.EventType.CLICK, onClick, this);

            this.slotBindings.push({
                skill,
                button: btnAnywhere,
                btnNode,
                iconSprite,
                iconOrigColor,
                label,
                labelOrigColor,
                cooldownOverlay,
                slot,
                onClick,
                lastEnabled: undefined,
            });
        }
    }

    update() {
        this.refreshSkillSlotInteractableAndVisual();
        this.refreshSkillCooldownOverlays();
    }

    onDestroy() {
        for (const b of this.slotBindings) {
            if (b.btnNode?.isValid) {
                b.btnNode.off(Button.EventType.CLICK, b.onClick, this);
            }
        }
        this.slotBindings.length = 0;
    }

    private resolveFightHeroSkills(): FightHeroSkills | null {
        if (this.heroSkills?.isValid) return this.heroSkills;
        const scene = director.getScene();
        if (!scene?.isValid) return null;
        return TopSkillGridClickBinder.findFightHeroSkillsInTree(scene);
    }

    private static findFightHeroSkillsInTree(root: Node): FightHeroSkills | null {
        const c = root.getComponent(FightHeroSkills);
        if (c) return c;
        for (const ch of root.children) {
            const hit = TopSkillGridClickBinder.findFightHeroSkillsInTree(ch);
            if (hit) return hit;
        }
        return null;
    }

    private refreshSkillSlotInteractableAndVisual() {
        const runner = this.resolveFightHeroSkills();

        for (const b of this.slotBindings) {
            const enabled =
                b.slot !== null && runner?.isValid === true && runner.canCast(b.slot);

            if (b.lastEnabled === enabled) continue;
            b.lastEnabled = enabled;

            b.button.interactable = enabled;

            const mul = Math.min(1, Math.max(0, this.disabledTintMul));
            if (b.iconSprite && b.iconOrigColor) {
                if (enabled) {
                    b.iconSprite.color = b.iconOrigColor.clone();
                } else {
                    const dim = b.iconOrigColor.clone();
                    dim.r = Math.round(dim.r * mul);
                    dim.g = Math.round(dim.g * mul);
                    dim.b = Math.round(dim.b * mul);
                    b.iconSprite.color = dim;
                }
            }

            if (b.label && b.labelOrigColor) {
                if (enabled) {
                    b.label.color = b.labelOrigColor.clone();
                } else {
                    const dim = b.labelOrigColor.clone();
                    dim.r = Math.round(dim.r * mul);
                    dim.g = Math.round(dim.g * mul);
                    dim.b = Math.round(dim.b * mul);
                    b.label.color = dim;
                }
            }
        }
    }

    private refreshSkillCooldownOverlays() {
        const runner = this.resolveFightHeroSkills();

        for (const b of this.slotBindings) {
            if (b.slot === null || !b.cooldownOverlay?.isValid) continue;

            const cd = runner?.getSlotCooldownUi(b.slot) ?? null;
            if (cd) {
                b.cooldownOverlay.setCooldown(cd.remainSec, cd.totalSec, cd.kind === 'skill');
            } else {
                b.cooldownOverlay.clearCooldown();
            }
        }
    }

    private handleSkillCellClicked(skill: SkillEntry, button: Button) {
        if (!button.interactable) return;

        void ensureFightCombatConfigLoaded().then(() => {
            if (!button.isValid || !button.interactable) return;

            const runner = this.resolveFightHeroSkills();
            if (!runner?.isValid) {
                console.warn('[FightSkill] 未找到 FightHeroSkills：请在战斗 Hero 上挂该组件，或在 TopSkillGridClickBinder 上拖引用');
                return;
            }

            if (skill.nodeName === 'SkillBasic') {
                runner.requestCast(0);
                return;
            }
            if (skill.nodeName === 'SkillDamage') {
                runner.requestCast(1);
                return;
            }
            if (skill.nodeName === 'SkillMove') {
                runner.requestCast(2);
                return;
            }
        });
    }
}
