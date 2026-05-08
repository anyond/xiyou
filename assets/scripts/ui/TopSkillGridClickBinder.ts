import { _decorator, Button, Component, Node } from 'cc';
const { ccclass, property } = _decorator;

type SkillEntry = {
    nodeName: string;
    displayName: string;
};

/** 挂在 `TopSkillGrid`，为子格子绑定 Button → 占位日志。改 `skills` 增删格子。 */
@ccclass('TopSkillGridClickBinder')
export class TopSkillGridClickBinder extends Component {
    @property({ tooltip: '是否在找不到格子或无 Button 时打印日志' })
    logMissingCells = false;

    private readonly skills: SkillEntry[] = [
        { nodeName: 'SkillBasic', displayName: '基础' },
        { nodeName: 'SkillDamage', displayName: '伤害' },
        { nodeName: 'SkillMove', displayName: '位移' },
        { nodeName: 'SkillDefense', displayName: '防御' },
        { nodeName: 'SkillUltimate', displayName: '终极' },
        { nodeName: 'SkillTransform', displayName: '变身' },
    ];

    onLoad() {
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
            btnAnywhere.interactable = true;
            const btnNode = btnAnywhere.node;

            btnNode.on(Button.EventType.CLICK, () => this.onSkillClicked(skill.displayName), this);
        }
    }

    private onSkillClicked(skillDisplayName: string) {
        console.log(`[FightSkill] 释放${skillDisplayName}技能（效果待开发）`);
    }
}
