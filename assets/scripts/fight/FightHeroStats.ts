import { _decorator, Component, Node } from 'cc';
import { FightDamageNumbers } from './FightDamageNumbers';
import { hpPreviewLog } from './FightHpPreviewLog';
import { fightLevelMul, getHeroBattleDefaults } from './FightStatTables';

const { ccclass, property } = _decorator;

/** `FightHeroResourceBars` 等在主角节点上监听 HP/MP 等变化 */
export const FIGHT_HERO_RESOURCE_CHANGED = 'fight-hero-resource-changed';

/** HP 首次扣至 0 时派发（`FightStageController` 等监听） */
export const FIGHT_HERO_DIED_EVENT = 'fight-hero-died';

/**
 * 挂在**主角根节点**（与 Sprite、FightHeroSkills 同节点）。须在预制体或场景中**手动添加**，不再由 `FightStageController` 自动挂载。
 *
 * **Inspector 各字段怎么填**
 * - **Level**：主角等级，≥1。最终生命/攻击 = 本面板基础值 × 等级曲线 L(level)（见 FightStatTables）。
 * - **Base Max Hp / Base Atk**：未乘 L 前的「白板」最大生命与攻击；乘算后用于战斗内当前值。
 * - **Haste Percent**：额外急速（%），与 `fight_combat_config.json` 里 `heroBattle.baseHastePercent` **相加**。技能施法时间 ≈ 配置时间 ÷ (1 + 总急速%/100)。
 * - **Max Mp Override**：填 0 表示 MP 上限完全用配置表 `heroBattle.maxMp`；填 >0 则用该数覆盖上限。
 * - **Damage Float Anchor**：可选。在主角下建**空子节点**放到头顶（或模型血条上方），拖到这里；受伤飘字从该节点世界坐标出生。留空则飘字用 `FightDamageNumbers` 的「未锚点上移」从主角根算位置。
 * - **Damage Float Extra Y**：仅当上面锚点已拖时生效：在锚点世界 Y 上再往上加这么多像素（微调用，可正可负）。
 *
 * MP 与急速表：`FightCombatConfigLoader` 加载配置后 `onLoad` 会 `applyBattleFromConfig()`；`FightStageController` 在配置就绪后也会再调一次，保证异步加载后数值正确。
 */
@ccclass('FightHeroStats')
export class FightHeroStats extends Component {
    @property({
        tooltip:
            '主角等级，≥1。最大生命与攻击 =（本组件 Base Max Hp / Base Atk）× 等级倍率 L(level)，具体曲线在 FightStatTables。',
    })
    level = 1;

    @property({ tooltip: '未乘等级前的「白板」最大生命；进战斗或改等级后会按 L(level) 乘算并夹紧当前 HP。' })
    baseMaxHp = 500;

    @property({ tooltip: '未乘等级前的「白板」攻击；最终攻击 = baseAtk × L(level)。' })
    baseAtk = 50;

    @property({
        tooltip:
            '额外急速（百分比）。与 fight_combat_config.json → heroBattle.baseHastePercent 相加得到总急速，影响技能读条时间（读条变短）。',
    })
    hastePercent = 0;

    @property({
        tooltip:
            'MP 上限：填 0 表示使用配置表 heroBattle.maxMp；填正整数则强制使用该值作为 MP 上限（调试用或特殊关卡）。',
    })
    maxMpOverride = 0;

    @property({
        type: Node,
        tooltip:
            '伤害飘字出生锚点（可选）：拖主角子层级里的空节点，放在头顶。留空则飘字位置由同舞台根上的 FightDamageNumbers.fallbackWorldOffsetY 决定。',
    })
    damageFloatAnchor: Node | null = null;

    @property({
        tooltip:
            '仅在已拖「Damage Float Anchor」时生效：在锚点世界坐标的 Y 上再增加本值（像素）。用于比锚点再高一点或略低。',
    })
    damageFloatExtraY = 10;

    private _maxHp = 0;
    private _atk = 0;
    private _mp = 0;
    private _maxMpCap = 100;
    private _currentHp = 0;
    private _dead = false;
    /** 总急速 % = heroBattle.baseHastePercent + hastePercent */
    private _hasteTotalPercent = 0;

    get isDead(): boolean {
        return this._dead;
    }

    get maxHp(): number {
        return this._maxHp;
    }

    get currentHp(): number {
        return this._currentHp;
    }

    get atk(): number {
        return this._atk;
    }

    get mp(): number {
        return this._mp;
    }

    get maxMp(): number {
        return this._maxMpCap;
    }

    /** 用于技能施法时间：实际时间 = 配置时间 / (1 + 急速%/100) */
    get hasteTotalPercent(): number {
        return this._hasteTotalPercent;
    }

    onLoad() {
        this.applyBattleFromConfig();
        this.applyStats();
    }

    applyStats() {
        const L = fightLevelMul(this.level);
        this._maxHp = Math.max(1, Math.round(this.baseMaxHp * L));
        this._atk = Math.max(0, Math.round(this.baseAtk * L));
        this._mp = Math.min(this._mp, this._maxMpCap);
        if (this._dead) {
            this._currentHp = 0;
        } else if (this._currentHp <= 0 || this._currentHp > this._maxHp) {
            this._currentHp = this._maxHp;
        } else {
            this._currentHp = Math.min(this._currentHp, this._maxHp);
        }
        this.emitResourceChanged();
    }

    /** 受击（小怪技能等）；死亡后不再扣血、不飘字。 */
    takeDamage(amount: number, opts?: { displayAmount?: number }) {
        if (this._dead || amount <= 0 || this._currentHp <= 0) return;
        const raw = Math.floor(amount);
        const dealt = Math.min(raw, this._currentHp);
        this._currentHp = Math.max(0, this._currentHp - raw);
        const shown = opts?.displayAmount ?? dealt;
        hpPreviewLog('HeroStats', `takeDamage dealt=${dealt} raw=${raw} hp→${this._currentHp}/${this._maxHp}`);
        FightDamageNumbers.tryShow(this.node, shown, 'toHero');
        this.emitResourceChanged('takeDamage');
        if (this._currentHp <= 0) {
            this._dead = true;
            this.node.emit(FIGHT_HERO_DIED_EVENT);
        }
    }

    /**
     * 在 `ensureFightCombatConfigLoaded()` 完成后调用，同步 MP 上限与急速。
     * 首次会把 MP 夹到上限内；若希望完全重置 MP 需在别处显式 `setMp`。
     */
    applyBattleFromConfig() {
        const b = getHeroBattleDefaults();
        this._maxMpCap = this.maxMpOverride > 0 ? this.maxMpOverride : b.maxMp;
        this._hasteTotalPercent = b.baseHastePercent + this.hastePercent;
        this._mp = Math.min(Math.max(0, this._mp), this._maxMpCap);
        this.emitResourceChanged();
    }

    addMp(amount: number) {
        if (amount <= 0) return;
        this._mp = Math.min(this._maxMpCap, this._mp + Math.floor(amount));
        this.emitResourceChanged();
    }

    /** 扣除 MP；不足则 false 且不改 */
    trySpendMp(amount: number): boolean {
        if (amount <= 0) return true;
        if (this._mp < amount) return false;
        this._mp -= amount;
        this.emitResourceChanged();
        return true;
    }

    setMpForDebug(value: number) {
        this._mp = Math.min(this._maxMpCap, Math.max(0, Math.floor(value)));
        this.emitResourceChanged();
    }

    /** 战败回到入口：清除死亡并回满血，MP 按配置 initialMp */
    reviveForEntry() {
        this._dead = false;
        this.applyBattleFromConfig();
        this.applyStats();
        const b = getHeroBattleDefaults();
        this._currentHp = this._maxHp;
        this._mp = Math.min(this._maxMpCap, Math.max(0, Math.floor(b.initialMp)));
        this.emitResourceChanged('reviveForEntry');
    }

    private emitResourceChanged(reason?: string) {
        if (reason) {
            hpPreviewLog(
                'HeroStats',
                `emit ${FIGHT_HERO_RESOURCE_CHANGED} (${reason}) hp=${this._currentHp}/${this._maxHp} mp=${this._mp}/${this._maxMpCap}`,
            );
        }
        if (this.node?.isValid) this.node.emit(FIGHT_HERO_RESOURCE_CHANGED);
    }
}
